//! Charge de pronostics sur un seul match ouvert, avec des milliers de comptes.
//!
//! La mise en place (comptes, connexions, tournoi) n'est pas mesurée. Mesuré : chaque écriture
//! de pronostic (acceptée ou refusée, doublon, changement d'avis, reprise après une erreur
//! transitoire), les latences p50/p95/p99, le nombre d'auteurs distincts relu sur le serveur,
//! les écritures tardives refusées après la fermeture, l'exactitude des points de chacun et le
//! délai entre la fin du match et un classement qui en tient compte.

use crate::client::{Api, SimError, SimResult, id_of};
use crate::tournament::{Arena, leaderboard};
use crate::world::{World, rfc3339};
use reqwest::{Method, StatusCode};
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime};
use tokio::sync::Semaphore;

/// Reprises au plus d'une écriture après une erreur transitoire (5xx, réseau).
const RETRIES: u32 = 3;

/// Mesures d'une charge.
#[derive(Debug, Clone, PartialEq)]
pub struct LoadReport {
    pub accounts: usize,
    pub concurrency: usize,
    /// Écritures envoyées (doublons et changements compris, reprises non comptées).
    pub writes: usize,
    pub accepted: usize,
    /// Refus attendus : pronostics invalides envoyés exprès.
    pub rejected_invalid: usize,
    /// Refus inattendus (statut autre que 2xx ou 400 sur une écriture valide).
    pub rejected_other: usize,
    pub duplicates: usize,
    pub changes: usize,
    pub retries: usize,
    pub p50_ms: f64,
    pub p95_ms: f64,
    pub p99_ms: f64,
    pub max_ms: f64,
    pub duration_s: f64,
    pub throughput: f64,
    /// Auteurs distincts relus sur le serveur, et attendus.
    pub server_writers: u64,
    pub expected_writers: usize,
    pub late_rejected: usize,
    pub late_sent: usize,
    /// Comptes dont les points ne sont pas ceux attendus.
    pub wrong_points: usize,
    /// Fin du match → classement à jour.
    pub propagation_ms: f64,
}

impl LoadReport {
    /// Tout ce qui doit tenir pour que la charge soit réussie.
    pub fn failures(&self) -> Vec<String> {
        let mut failures = Vec::new();
        if self.rejected_other > 0 {
            failures.push(format!("{} écritures refusées à tort", self.rejected_other));
        }
        if self.server_writers != self.expected_writers as u64 {
            failures.push(format!(
                "{} auteurs sur le serveur, {} attendus",
                self.server_writers, self.expected_writers
            ));
        }
        if self.late_rejected != self.late_sent {
            failures.push(format!(
                "{} écritures tardives acceptées",
                self.late_sent - self.late_rejected
            ));
        }
        if self.wrong_points > 0 {
            failures.push(format!("{} comptes aux points faux", self.wrong_points));
        }
        failures
    }

    /// Tableau Markdown des mesures.
    pub fn markdown(&self) -> String {
        let rows = [
            ("Comptes", self.accounts.to_string()),
            (
                "Écritures simultanées au plus",
                self.concurrency.to_string(),
            ),
            (
                "Écritures envoyées",
                format!(
                    "{} (dont {} doublons, {} changements d'avis)",
                    self.writes, self.duplicates, self.changes
                ),
            ),
            ("Acceptées", self.accepted.to_string()),
            (
                "Refusées (invalides exprès / autres)",
                format!("{} / {}", self.rejected_invalid, self.rejected_other),
            ),
            (
                "Reprises après erreur transitoire",
                self.retries.to_string(),
            ),
            (
                "Latence p50 / p95 / p99 / max",
                format!(
                    "{:.1} / {:.1} / {:.1} / {:.1} ms",
                    self.p50_ms, self.p95_ms, self.p99_ms, self.max_ms
                ),
            ),
            (
                "Débit",
                format!(
                    "{:.0} écritures/s sur {:.1} s",
                    self.throughput, self.duration_s
                ),
            ),
            (
                "Auteurs distincts (serveur / attendus)",
                format!("{} / {}", self.server_writers, self.expected_writers),
            ),
            (
                "Écritures tardives refusées",
                format!("{} / {}", self.late_rejected, self.late_sent),
            ),
            ("Comptes aux points faux", self.wrong_points.to_string()),
            (
                "Fin du match → classement à jour",
                format!("{:.0} ms", self.propagation_ms),
            ),
        ];
        let mut out = String::from("| Mesure | Valeur |\n|---|---|\n");
        for (label, value) in rows {
            out.push_str(&format!("| {label} | {value} |\n"));
        }
        out
    }
}

/// Centile `q` (0–1) de valeurs triées.
pub fn percentile(sorted: &[f64], q: f64) -> f64 {
    if sorted.is_empty() {
        return 0.0;
    }
    let rank = (q * sorted.len() as f64).ceil() as usize;
    sorted[rank.clamp(1, sorted.len()) - 1]
}

/// Issue d'une écriture.
struct Outcome {
    status: StatusCode,
    elapsed: Duration,
    retries: u32,
}

async fn write(api: &Api, path: &str, token: &str, body: &Value) -> SimResult<Outcome> {
    let mut retries = 0;
    loop {
        let reply = api.call(Method::PUT, path, Some(token), Some(body)).await;
        match reply {
            Ok(reply) if !reply.status.is_server_error() || retries == RETRIES => {
                return Ok(Outcome {
                    status: reply.status,
                    elapsed: reply.elapsed,
                    retries,
                });
            }
            Err(err) if retries == RETRIES => return Err(err),
            _ => {
                retries += 1;
                tokio::time::sleep(Duration::from_millis(50 * u64::from(retries))).await;
            }
        }
    }
}

/// Plan d'écritures d'un compte : (corps, invalide exprès), et son dernier choix valide.
fn plan(
    world: &World,
    username: &str,
    players: &[String],
) -> (Vec<(Value, bool)>, Option<String>, bool, bool) {
    let mut rng = world
        .rng
        .fork(&format!("load:{}", crate::actors::local(username)));
    let mut writes = Vec::new();
    if rng.chance(0.05) {
        let bogus = format!("00000000-0000-4000-8000-{:012x}", rng.next_u64() >> 16);
        writes.push((json!({ "winner_id": bogus }), true));
    }
    let mut pick = players[usize::from(rng.chance(0.5))].clone();
    writes.push((json!({ "winner_id": pick }), false));
    let duplicate = rng.chance(0.2);
    if duplicate {
        writes.push((json!({ "winner_id": pick }), false));
    }
    let change = rng.chance(0.1);
    if change {
        pick = players
            .iter()
            .find(|p| **p != pick)
            .cloned()
            .unwrap_or(pick);
        writes.push((json!({ "winner_id": pick }), false));
    }
    (writes, Some(pick), duplicate, change)
}

/// Lance la charge : un duel entre deux joueurs du monde, pronostiqué par tous les spectateurs.
pub async fn run(world: &World, arena: &Arena) -> SimResult<LoadReport> {
    let api = &world.api;
    let admin = &world.admin.token;
    if world.players.len() < 2 {
        return Err(SimError("la charge demande au moins deux joueurs".into()));
    }
    // Mise en place, non mesurée.
    let now = SystemTime::now();
    let tournament = api
        .post(
            "/tournaments",
            admin,
            &json!({
                "game_id": arena.game_id, "name": format!("Charge {}", world.tag),
                "start_date": rfc3339(now), "end_date": rfc3339(now + Duration::from_secs(86_400)),
                "participant_type": "solo", "max_participants": 2, "visibility": "public",
            }),
        )
        .await?;
    let tid = id_of(&tournament)?;
    let step = api
        .post(
            &format!("/tournaments/{tid}/steps"),
            admin,
            &json!({
                "position": 1, "format": "single_elim", "match_type": "duel", "group_count": 1,
                "group_size": 2, "matches_per_group": 1, "advance_per_group": 1,
            }),
        )
        .await?;
    let base = format!("/tournaments/{tid}/steps/{}", id_of(&step)?);
    let status = format!("/tournaments/{tid}/status");
    api.post(&status, admin, &json!({ "status": "registration" }))
        .await?;
    for player in &world.players[..2] {
        api.post(
            &format!("/tournaments/{tid}/participants"),
            &player.token,
            &json!({}),
        )
        .await?;
    }
    api.post(&status, admin, &json!({ "status": "ongoing" }))
        .await?;
    api.post(&format!("{base}/start"), admin, &json!({}))
        .await?;
    api.post(&format!("{base}/generate"), admin, &json!({}))
        .await?;
    let matches = api.get(&format!("{base}/matches"), admin).await?;
    let found = matches
        .as_array()
        .and_then(|list| list.first())
        .cloned()
        .ok_or_else(|| SimError("aucun match généré".into()))?;
    let match_id = id_of(&found)?;
    let players: Vec<String> = found["participants"]
        .as_array()
        .cloned()
        .unwrap_or_default()
        .iter()
        .filter_map(|p| p["participant_id"].as_str().map(str::to_string))
        .collect();
    let prediction = format!("/tournaments/{tid}/matches/{match_id}/prediction");
    let scoring = crate::tournament::match_scoring(world, &tid).await?;

    // Mesure : toutes les écritures, `concurrency` à la fois.
    let gate = Arc::new(Semaphore::new(world.concurrency.max(1)));
    let mut tasks = Vec::new();
    let (mut duplicates, mut changes) = (0, 0);
    let mut finals = BTreeMap::new();
    for spectator in &world.spectators {
        let (writes, pick, duplicate, change) = plan(world, &spectator.username, &players);
        duplicates += usize::from(duplicate);
        changes += usize::from(change);
        if let Some(pick) = pick {
            finals.insert(spectator.username.clone(), pick);
        }
        let (api, gate, token, path) = (
            api.clone(),
            gate.clone(),
            spectator.token.clone(),
            prediction.clone(),
        );
        tasks.push(tokio::spawn(async move {
            let _permit = gate.acquire_owned().await;
            let mut outcomes = Vec::new();
            for (body, invalid) in writes {
                outcomes.push((write(&api, &path, &token, &body).await?, invalid));
            }
            SimResult::Ok(outcomes)
        }));
    }
    let started = Instant::now();
    let mut latencies = Vec::new();
    let (mut accepted, mut rejected_invalid, mut rejected_other, mut retries) = (0, 0, 0, 0);
    for task in tasks {
        let outcomes = task
            .await
            .map_err(|err| SimError(format!("charge : {err}")))??;
        for (outcome, invalid) in outcomes {
            latencies.push(outcome.elapsed.as_secs_f64() * 1000.0);
            retries += outcome.retries as usize;
            match (outcome.status.is_success(), invalid) {
                (true, false) => accepted += 1,
                (false, true) if outcome.status == StatusCode::BAD_REQUEST => {
                    rejected_invalid += 1;
                }
                _ => rejected_other += 1,
            }
        }
    }
    let duration = started.elapsed().as_secs_f64();
    latencies.sort_by(f64::total_cmp);
    let writes = latencies.len();

    let view = api
        .get(
            &format!("/tournaments/{tid}/matches/{match_id}/predictions"),
            admin,
        )
        .await?;
    let server_writers = view["count"].as_u64().unwrap_or(0);

    // Fermeture à l'heure du match, puis écritures tardives : toutes refusées.
    api.patch(
        &format!("{base}/matches/{match_id}"),
        admin,
        &json!({ "scheduled_at": rfc3339(SystemTime::now()) }),
    )
    .await?;
    let late: Vec<_> = world.spectators.iter().take(50).collect();
    let mut late_rejected = 0;
    for spectator in &late {
        let reply = api
            .call(
                Method::PUT,
                &prediction,
                Some(&spectator.token),
                Some(&json!({ "winner_id": players[0] })),
            )
            .await?;
        late_rejected += usize::from(reply.status == StatusCode::CONFLICT);
    }

    // Fin du match : délai avant un classement qui compte chaque auteur.
    let winner = players[0].clone();
    let finished = Instant::now();
    let path = format!("{base}/matches/{match_id}");
    api.put(
        &format!("{path}/results"),
        admin,
        &json!({ "results": [
            { "participant_id": winner, "stats": { arena.kills.1.clone(): 9 }, "rank": 1, "result": "win" },
            { "participant_id": players[1], "stats": { arena.kills.1.clone(): 3 }, "rank": 2, "result": "loss" },
        ]}),
    )
    .await?;
    api.post(
        &format!("{path}/status"),
        admin,
        &json!({ "status": "finished" }),
    )
    .await?;
    // La résolution s'écrit en une transaction : la tête du classement suffit à la voir.
    let top = format!("/tournaments/{tid}/leaderboard?limit=1");
    loop {
        let head = api.get(&top, admin).await?;
        if head[0]["resolved"].as_u64().unwrap_or(0) > 0 {
            break;
        }
        if finished.elapsed() > world.settle_timeout {
            return Err(SimError(format!(
                "classement non résolu après {:?} (api-internal tourne-t-il ?)",
                world.settle_timeout
            )));
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    let propagation_ms = finished.elapsed().as_secs_f64() * 1000.0;
    let rows = leaderboard(world, &tid).await?;
    let resolved: u64 = rows
        .iter()
        .map(|r| r["resolved"].as_u64().unwrap_or(0))
        .sum();
    if resolved < server_writers {
        return Err(SimError(format!(
            "{resolved}/{server_writers} pronostics tranchés après la résolution"
        )));
    }

    // Points : chaque total relu sur le serveur est celui du barème, compte par compte.
    let reward = scoring.winner_points
        * scoring.weight(found["round"].as_i64().and_then(|r| i32::try_from(r).ok()));
    let server: Vec<(String, f64)> = rows
        .iter()
        .map(|r| {
            (
                r["username"].as_str().unwrap_or_default().to_string(),
                r["points"].as_f64().unwrap_or(0.0),
            )
        })
        .collect();
    let expected: BTreeMap<String, f64> = finals
        .iter()
        .map(|(name, pick)| (name.clone(), if *pick == winner { reward } else { 0.0 }))
        .collect();
    let wrong_points = crate::tournament::mismatches(&server, &expected);
    Ok(LoadReport {
        accounts: world.spectators.len(),
        concurrency: world.concurrency,
        writes,
        accepted,
        rejected_invalid,
        rejected_other,
        duplicates,
        changes,
        retries,
        p50_ms: percentile(&latencies, 0.50),
        p95_ms: percentile(&latencies, 0.95),
        p99_ms: percentile(&latencies, 0.99),
        max_ms: latencies.last().copied().unwrap_or(0.0),
        duration_s: duration,
        throughput: if duration > 0.0 {
            writes as f64 / duration
        } else {
            0.0
        },
        server_writers,
        expected_writers: finals.len(),
        late_rejected,
        late_sent: late.len(),
        wrong_points,
        propagation_ms,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn percentiles_use_the_nearest_rank() {
        let values: Vec<f64> = (1..=100).map(f64::from).collect();
        assert_eq!(percentile(&values, 0.50), 50.0);
        assert_eq!(percentile(&values, 0.99), 99.0);
        assert_eq!(percentile(&values, 0.0), 1.0);
        assert_eq!(percentile(&[], 0.5), 0.0);
    }

    #[test]
    fn a_report_lists_what_failed() {
        let mut report = LoadReport {
            accounts: 2,
            concurrency: 1,
            writes: 2,
            accepted: 2,
            rejected_invalid: 0,
            rejected_other: 0,
            duplicates: 0,
            changes: 0,
            retries: 0,
            p50_ms: 1.0,
            p95_ms: 1.0,
            p99_ms: 1.0,
            max_ms: 1.0,
            duration_s: 1.0,
            throughput: 2.0,
            server_writers: 2,
            expected_writers: 2,
            late_rejected: 2,
            late_sent: 2,
            wrong_points: 0,
            propagation_ms: 5.0,
        };
        assert!(report.failures().is_empty());
        assert!(report.markdown().contains("| Comptes | 2 |"));
        report.rejected_other = 1;
        report.server_writers = 1;
        report.late_rejected = 1;
        report.wrong_points = 1;
        assert_eq!(report.failures().len(), 4);
    }
}
