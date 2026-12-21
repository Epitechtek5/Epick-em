//! Tournois internes joués de bout en bout : ronde suisse, double élimination et FFA.
//!
//! Tout passe par l'API ordinaire : création, barème, inscription des joueurs, lancement et
//! génération de l'étape, puis, vague après vague (les matchs prêts de la plus petite ronde),
//! l'organisateur fixe l'heure de chaque match, les spectateurs pronostiquent avant cette
//! échéance, une écriture tardive vérifie que le serveur la refuse, et les résultats sont saisis
//! avec des statistiques par joueur. Le serveur ferme les pronostics à l'heure prévue.

use crate::client::{SimError, SimResult, id_of};
use crate::rng::Rng;
use crate::world::{World, rfc3339};
use domain::pickem::{MatchScoring, MatchState, score_ranking_weighted};
use reqwest::{Method, StatusCode};
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashMap};
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime};
use tokio::sync::Semaphore;

/// Borne la boucle de jeu. Une poule de n équipes joue n - 1 rondes (n pour un nombre impair).
const MAX_WAVES: usize = 64;
const DUO_SIZE: usize = 2;

pub(crate) fn validate_team_count(players: usize) -> SimResult<()> {
    let maximum = DUO_SIZE * MAX_WAVES;
    if !(2 * DUO_SIZE..=maximum).contains(&players) || !players.is_multiple_of(DUO_SIZE) {
        return Err(SimError(format!(
            "--players : entre 4 et {maximum} joueurs par équipes de deux"
        )));
    }
    Ok(())
}

/// Jeu et statistiques des tournois simulés.
#[derive(Debug, Clone)]
pub struct Arena {
    pub game_id: String,
    pub kills: (String, String),
    pub deaths: (String, String),
}

/// Formats internes exigés pour la démonstration.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Format {
    Swiss,
    DoubleElim,
    Ffa,
    Teams,
}

impl Format {
    pub fn name(self) -> &'static str {
        match self {
            Format::Swiss => "swiss",
            Format::DoubleElim => "double-elim",
            Format::Ffa => "ffa",
            Format::Teams => "teams",
        }
    }

    fn title(self) -> &'static str {
        match self {
            Format::Swiss => "Ronde suisse",
            Format::DoubleElim => "Double élimination",
            Format::Ffa => "FFA",
            Format::Teams => "Poules par équipes",
        }
    }

    fn step(self, players: usize) -> Value {
        let (format, match_type, rounds) = match self {
            Format::Swiss => ("swiss", "duel", 3),
            Format::DoubleElim => ("double_elim", "duel", 1),
            Format::Ffa => ("pool", "ffa", 3),
            Format::Teams => ("pool", "duel", 1),
        };
        json!({
            "position": 1, "format": format, "match_type": match_type, "group_count": 1,
            "group_size": players, "matches_per_group": rounds, "advance_per_group": 1,
        })
    }
}

/// Résultat d'un tournoi joué.
#[derive(Debug, Clone, PartialEq)]
pub struct TournamentSummary {
    pub format: Format,
    pub name: String,
    pub tournament_id: String,
    pub matches: usize,
    pub waves: usize,
    /// Pronostics acceptés avant la fermeture.
    pub predictions: usize,
    /// Écritures tardives refusées par le serveur (une par vague).
    pub late_rejected: usize,
    /// Joueurs ou équipes, par rang : (nom, points).
    pub standings: Vec<(String, f64)>,
    /// Spectateurs, par pseudo : (pseudo, points).
    pub spectators: Vec<(String, f64)>,
    /// Spectateurs dont le total n'est pas celui attendu.
    pub wrong_points: usize,
}

async fn find_or_create(
    world: &World,
    list: &str,
    create: &str,
    field: &str,
    value: &str,
    body: Value,
) -> SimResult<String> {
    let admin = &world.admin.token;
    let reply = world
        .api
        .call(Method::POST, create, Some(admin), Some(&body))
        .await?;
    if reply.status.is_success() {
        return id_of(&reply.body);
    }
    if reply.status != StatusCode::CONFLICT {
        return reply.ok(create).and_then(|v| id_of(&v));
    }
    for page in 0..50 {
        let found = world
            .api
            .get(&format!("{list}?limit=100&offset={}", page * 100), admin)
            .await?;
        let items = found.as_array().cloned().unwrap_or_default();
        if let Some(item) = items.iter().find(|i| i[field] == value) {
            return id_of(item);
        }
        if items.len() < 100 {
            break;
        }
    }
    Err(SimError(format!("{value} existe mais reste introuvable")))
}

/// Jeu « Simulated Arena » et ses statistiques, créés une fois par exécution.
pub async fn arena(world: &World) -> SimResult<Arena> {
    let name = format!("Simulated Arena {}", world.tag);
    let game_id = find_or_create(
        world,
        "/games",
        "/games",
        "name",
        &name,
        json!({ "name": name, "description": "Jeu fictif du simulateur" }),
    )
    .await?;
    let mut stats = Vec::new();
    for (label, suffix) in [("Kills", "kills"), ("Deaths", "deaths")] {
        let tag: String = world
            .tag
            .to_lowercase()
            .chars()
            .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
            .collect();
        let key = format!("{tag}_{suffix}");
        let id = find_or_create(
            world,
            "/stats",
            "/stats",
            "key",
            &key,
            json!({ "name": format!("{label} {}", world.tag), "key": key, "type": "flat" }),
        )
        .await?;
        let link = world
            .api
            .call(
                Method::PUT,
                &format!("/games/{game_id}/stats/{id}"),
                Some(&world.admin.token),
                None,
            )
            .await?;
        if !link.status.is_success() {
            return Err(SimError(format!("lien jeu-statistique : {}", link.status)));
        }
        stats.push((id, key));
    }
    let deaths = stats.pop().unwrap_or_default();
    let kills = stats.pop().unwrap_or_default();
    Ok(Arena {
        game_id,
        kills,
        deaths,
    })
}

/// Participants d'un match, dans l'ordre de l'API.
fn members(found: &Value) -> Vec<String> {
    found["participants"]
        .as_array()
        .map(|list| {
            list.iter()
                .filter_map(|p| p["participant_id"].as_str().map(str::to_string))
                .collect()
        })
        .unwrap_or_default()
}

/// Niveau caché d'un inscrit et son rang stable (ordre des noms d'acteurs) : les tirages ne
/// dépendent ni des identifiants ni de l'ordre des réponses de l'API.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Skill {
    pub level: f64,
    pub order: usize,
}

/// Ordre de jeu : les plus forts devant, bruité par le tirage.
fn played_order(players: &[String], skill: &HashMap<String, Skill>, rng: &mut Rng) -> Vec<String> {
    let unknown = Skill {
        level: 0.5,
        order: usize::MAX,
    };
    let mut stable: Vec<(&String, Skill)> = players
        .iter()
        .map(|p| (p, skill.get(p).copied().unwrap_or(unknown)))
        .collect();
    stable.sort_by(|a, b| a.1.order.cmp(&b.1.order).then_with(|| a.0.cmp(b.0)));
    let mut scored: Vec<(f64, usize, &String)> = stable
        .into_iter()
        .map(|(p, s)| (s.level + rng.unit() * 0.6, s.order, p))
        .collect();
    scored.sort_by(|a, b| b.0.total_cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
    scored.into_iter().map(|(_, _, p)| p.clone()).collect()
}

/// Résultats d'un match : rangs dans `order` et statistiques réalistes par rang.
fn results(order: &[String], duel: bool, arena: &Arena, rng: &mut Rng) -> Value {
    let size = i64::try_from(order.len()).unwrap_or(1);
    let entries: Vec<Value> = order
        .iter()
        .enumerate()
        .map(|(index, participant)| {
            let rank = i64::try_from(index).unwrap_or(0) + 1;
            let kills = rng.range(2, 8) + (size - rank) * rng.range(2, 5);
            let deaths = rng.range(2, 6) + (rank - 1) * rng.range(1, 3);
            let mut entry = json!({
                "participant_id": participant,
                "stats": { arena.kills.1.clone(): kills, arena.deaths.1.clone(): deaths },
                "rank": rank,
            });
            if duel {
                entry["result"] = json!(if rank == 1 { "win" } else { "loss" });
            }
            entry
        })
        .collect();
    json!({ "results": entries })
}

/// Écrit les pronostics de la vague, `concurrency` à la fois ; renvoie le nombre d'acceptés.
async fn predict_wave(
    world: &World,
    tid: &str,
    wave: &[(String, Vec<String>)],
    duel: bool,
    skill: &HashMap<String, Skill>,
    seed: &Rng,
) -> SimResult<Vec<(String, usize, Vec<String>)>> {
    let gate = Arc::new(Semaphore::new(world.concurrency.max(1)));
    let mut tasks = Vec::new();
    for (slot, (match_id, players)) in wave.iter().enumerate() {
        for spectator in &world.spectators {
            let mut rng = seed.fork(&format!(
                "{slot}:{}",
                crate::actors::local(&spectator.username)
            ));
            if !rng.chance(0.85) {
                continue;
            }
            let mut order = played_order(players, skill, &mut rng);
            let body = if duel {
                order.truncate(1);
                json!({ "winner_id": order[0] })
            } else {
                json!({ "ranking": order })
            };
            let path = format!("/tournaments/{tid}/matches/{match_id}/prediction");
            let (api, gate, token) = (world.api.clone(), gate.clone(), spectator.token.clone());
            let pick = (spectator.username.clone(), slot, order);
            tasks.push(tokio::spawn(async move {
                let _permit = gate.acquire_owned().await;
                api.put(&path, &token, &body).await.map(|_| pick)
            }));
        }
    }
    let mut accepted = Vec::new();
    for task in tasks {
        accepted.push(
            task.await
                .map_err(|err| SimError(format!("pronostic : {err}")))??,
        );
    }
    Ok(accepted)
}

/// Barème des pronostics du tournoi (réglage commun, sinon celui par défaut).
pub async fn match_scoring(world: &World, tid: &str) -> SimResult<MatchScoring> {
    let configs = world
        .api
        .get(
            &format!("/tournaments/{tid}/prediction-config"),
            &world.admin.token,
        )
        .await?;
    let common = configs
        .as_array()
        .and_then(|list| list.iter().find(|c| c["step_id"].is_null()))
        .cloned()
        .unwrap_or_default();
    let default = MatchScoring::default();
    Ok(MatchScoring {
        winner_points: common["winner_points"]
            .as_f64()
            .unwrap_or(default.winner_points),
        exact_score_bonus: common["exact_score_bonus"]
            .as_f64()
            .unwrap_or(default.exact_score_bonus),
        round_weights: common["round_weights"]
            .as_array()
            .map(|w| w.iter().filter_map(Value::as_f64).collect())
            .unwrap_or_default(),
    })
}

/// Points attendus d'un pronostic, d'après le résultat que le simulateur a saisi.
fn expected_points(
    pick: &[String],
    order: &[String],
    duel: bool,
    scoring: &MatchScoring,
    round: Option<i32>,
) -> f64 {
    let weight = scoring.weight(round);
    if duel {
        if pick.first() == order.first() {
            scoring.winner_points * weight
        } else {
            0.0
        }
    } else {
        let ranks = order
            .iter()
            .enumerate()
            .map(|(i, p)| (p.clone(), i32::try_from(i + 1).ok()))
            .collect();
        let state = MatchState::Finished {
            ranks,
            winner: order.first().cloned(),
        };
        score_ranking_weighted(pick, &state, weight).points
    }
}

/// Spectateurs dont les points relus sur le serveur diffèrent des points attendus.
pub fn mismatches(server: &[(String, f64)], expected: &BTreeMap<String, f64>) -> usize {
    let got: BTreeMap<&str, f64> = server.iter().map(|(n, p)| (n.as_str(), *p)).collect();
    let names: std::collections::BTreeSet<&str> = got
        .keys()
        .copied()
        .chain(expected.keys().map(String::as_str))
        .collect();
    names
        .into_iter()
        .filter(|name| {
            let (a, b) = (
                got.get(name).copied().unwrap_or(0.0),
                expected.get(*name).copied().unwrap_or(0.0),
            );
            (a - b).abs() > 1e-6
        })
        .count()
}

/// Attend que la résolution ait tranché `expected` pronostics du tournoi ; renvoie les points
/// des spectateurs par pseudo.
pub async fn settled_points(
    world: &World,
    tid: &str,
    expected: usize,
) -> SimResult<Vec<(String, f64)>> {
    let started = Instant::now();
    loop {
        let rows = leaderboard(world, tid).await?;
        let resolved: u64 = rows
            .iter()
            .map(|r| r["resolved"].as_u64().unwrap_or(0))
            .sum();
        if resolved >= expected as u64 {
            let mut points: Vec<(String, f64)> = rows
                .iter()
                .map(|r| {
                    (
                        r["username"].as_str().unwrap_or_default().to_string(),
                        r["points"].as_f64().unwrap_or(0.0),
                    )
                })
                .collect();
            points.sort_by(|a, b| a.0.cmp(&b.0));
            return Ok(points);
        }
        if started.elapsed() > world.settle_timeout {
            return Err(SimError(format!(
                "résolution incomplète après {:?} : {resolved}/{expected} pronostics tranchés \
                 (api-internal tourne-t-il ?)",
                world.settle_timeout
            )));
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
}

/// Classement complet des spectateurs du tournoi, page par page.
pub async fn leaderboard(world: &World, tid: &str) -> SimResult<Vec<Value>> {
    let mut rows = Vec::new();
    for page in 0.. {
        let found = world
            .api
            .get(
                &format!(
                    "/tournaments/{tid}/leaderboard?limit=100&offset={}",
                    page * 100
                ),
                &world.admin.token,
            )
            .await?;
        let items = found.as_array().cloned().unwrap_or_default();
        let done = items.len() < 100;
        rows.extend(items);
        if done {
            break;
        }
    }
    Ok(rows)
}

/// Le capitaine crée l’équipe globale, puis en copie l’effectif dans le tournoi.
async fn create_team(
    world: &World,
    arena: &Arena,
    tid: &str,
    captain: &crate::actors::Session,
    partner: &crate::actors::Session,
    number: usize,
) -> SimResult<String> {
    let team = world
        .api
        .post(
            "/teams",
            &captain.token,
            &json!({
                "game_id": arena.game_id,
                "name": format!("{} · Duo {number}", world.tag),
                "tag": format!("D{number}"),
            }),
        )
        .await?;
    world
        .api
        .post(
            &format!("/teams/{}/members", id_of(&team)?),
            &world.admin.token,
            &json!({"user_id": partner.user_id, "role": "member"}),
        )
        .await?;
    let entry = world
        .api
        .post(
            &format!("/tournaments/{tid}/teams"),
            &captain.token,
            &json!({"team_id": id_of(&team)?}),
        )
        .await?;
    id_of(&entry)
}

/// Crée, joue et règle un tournoi du format donné avec les joueurs du monde.
pub async fn play(world: &World, arena: &Arena, format: Format) -> SimResult<TournamentSummary> {
    let admin = &world.admin.token;
    let api = &world.api;
    let seed = world.rng.fork(format.name());
    let now = SystemTime::now();
    let name = format!("{} {}", format.title(), world.tag);
    let teams = format == Format::Teams;
    let size = if teams {
        validate_team_count(world.players.len())?;
        DUO_SIZE
    } else {
        1
    };
    let entrants = world.players.len() / size;
    let tournament = api
        .post(
            "/tournaments",
            admin,
            &json!({
                "game_id": arena.game_id, "name": name,
                "description": "Tournoi simulé : joueurs, statistiques et pronostics fictifs",
                "start_date": rfc3339(now), "end_date": rfc3339(now + Duration::from_secs(86_400)),
                "participant_type": if teams { "team" } else { "solo" }, "max_participants": entrants,
                "team_size": teams.then_some(size),
                "visibility": "public",
            }),
        )
        .await?;
    let tid = id_of(&tournament)?;
    api.post(
        &format!("/tournaments/{tid}/scoring-rules"),
        admin,
        &json!({ "stat_id": arena.kills.0, "mode": "linear", "coefficient": 1 }),
    )
    .await?;
    let step = api
        .post(
            &format!("/tournaments/{tid}/steps"),
            admin,
            &format.step(entrants),
        )
        .await?;
    let base = format!("/tournaments/{tid}/steps/{}", id_of(&step)?);
    let status = format!("/tournaments/{tid}/status");
    api.post(&status, admin, &json!({ "status": "registration" }))
        .await?;
    let mut skill = HashMap::new();
    for (order, roster) in world.players.chunks_exact(size).enumerate() {
        let captain = &roster[0];
        let body = if let [captain, partner] = roster {
            let team = create_team(world, arena, &tid, captain, partner, order + 1).await?;
            json!({"tournament_team_id": team})
        } else {
            json!({})
        };
        let participant = api
            .post(
                &format!("/tournaments/{tid}/participants"),
                &captain.token,
                &body,
            )
            .await?;
        let level = roster
            .iter()
            .map(|player| seed.fork(crate::actors::local(&player.username)).unit())
            .sum::<f64>()
            / size as f64;
        skill.insert(id_of(&participant)?, Skill { level, order });
    }
    api.post(&status, admin, &json!({ "status": "ongoing" }))
        .await?;
    api.post(&format!("{base}/start"), admin, &json!({}))
        .await?;
    api.post(&format!("{base}/generate"), admin, &json!({}))
        .await?;
    let duel = format != Format::Ffa;
    let scoring = match_scoring(world, &tid).await?;
    let mut expected: BTreeMap<String, f64> = BTreeMap::new();
    let (mut played, mut waves, mut predictions, mut late_rejected) = (0, 0, 0, 0);
    for _ in 0..MAX_WAVES {
        let list = api.get(&format!("{base}/matches"), admin).await?;
        let mut ready: Vec<Value> = list
            .as_array()
            .cloned()
            .unwrap_or_default()
            .into_iter()
            .filter(|m| m["status"] == "scheduled" && members(m).len() >= 2)
            .filter(|m| {
                m["participants"]
                    .as_array()
                    .is_some_and(|ps| ps.iter().all(|p| p["participant_id"].is_string()))
            })
            .collect();
        let Some(round) = ready.iter().filter_map(|m| m["round"].as_i64()).min() else {
            break;
        };
        ready.retain(|m| m["round"].as_i64() == Some(round));
        ready.sort_by_key(|m| {
            (
                m["bracket"].as_str().map(str::to_string),
                m["number"].as_i64(),
            )
        });
        let wave_seed = seed.fork(&format!("wave{waves}"));
        // L'heure de chaque match ferme ses pronostics côté serveur.
        let closes = SystemTime::now() + world.speed.window();
        for found in &ready {
            api.patch(
                &format!("{base}/matches/{}", id_of(found)?),
                admin,
                &json!({ "scheduled_at": rfc3339(closes) }),
            )
            .await?;
        }
        let rounds: Vec<Option<i32>> = ready
            .iter()
            .map(|m| m["round"].as_i64().and_then(|r| i32::try_from(r).ok()))
            .collect();
        let wave: Vec<(String, Vec<String>)> = ready
            .iter()
            .map(|m| Ok((id_of(m)?, members(m))))
            .collect::<SimResult<_>>()?;
        let picks = predict_wave(world, &tid, &wave, duel, &skill, &wave_seed).await?;
        predictions += picks.len();
        if let Ok(wait) = closes.duration_since(SystemTime::now()) {
            tokio::time::sleep(wait + Duration::from_millis(50)).await;
        }
        // Une écriture après l'heure : le serveur doit la refuser.
        if let (Some(late), Some((match_id, players))) = (world.spectators.first(), wave.first()) {
            let body = if duel {
                json!({ "winner_id": players[0] })
            } else {
                json!({ "ranking": players })
            };
            let reply = api
                .call(
                    Method::PUT,
                    &format!("/tournaments/{tid}/matches/{match_id}/prediction"),
                    Some(&late.token),
                    Some(&body),
                )
                .await?;
            if reply.status == StatusCode::CONFLICT {
                late_rejected += 1;
            } else {
                return Err(SimError(format!(
                    "pronostic tardif accepté ({}) sur le match {match_id}",
                    reply.status
                )));
            }
        }
        for (slot, (match_id, players)) in wave.iter().enumerate() {
            let mut rng = wave_seed.fork(&format!("result{slot}"));
            let order = played_order(players, &skill, &mut rng);
            for (user, _, pick) in picks.iter().filter(|(_, s, _)| *s == slot) {
                *expected.entry(user.clone()).or_default() +=
                    expected_points(pick, &order, duel, &scoring, rounds[slot]);
            }
            let path = format!("{base}/matches/{match_id}");
            api.put(
                &format!("{path}/results"),
                admin,
                &results(&order, duel, arena, &mut rng),
            )
            .await?;
            api.post(
                &format!("{path}/status"),
                admin,
                &json!({ "status": "finished" }),
            )
            .await?;
            played += 1;
        }
        waves += 1;
    }
    let step_state = api.get(&base, admin).await?;
    if step_state["status"] != "finished" {
        return Err(SimError(format!(
            "{name} : l'étape n'est pas terminée ({})",
            step_state["status"]
        )));
    }
    api.post(&status, admin, &json!({ "status": "finished" }))
        .await?;
    let (ranking_path, name_field) = if teams {
        ("team-ranking", "name")
    } else {
        ("ranking", "username")
    };
    let ranking = api
        .get(&format!("/public/tournaments/{tid}/{ranking_path}"), admin)
        .await?;
    let standings = ranking
        .as_array()
        .cloned()
        .unwrap_or_default()
        .iter()
        .map(|r| {
            (
                r[name_field].as_str().unwrap_or_default().to_string(),
                r["points"].as_f64().unwrap_or(0.0),
            )
        })
        .collect();
    let spectators = settled_points(world, &tid, predictions).await?;
    Ok(TournamentSummary {
        format,
        name,
        tournament_id: tid,
        matches: played,
        waves,
        predictions,
        late_rejected,
        standings,
        wrong_points: mismatches(&spectators, &expected),
        spectators,
    })
}

/// Points des spectateurs cumulés sur plusieurs tournois, par pseudo.
pub fn totals(summaries: &[TournamentSummary]) -> BTreeMap<String, f64> {
    let mut totals = BTreeMap::new();
    for summary in summaries {
        for (name, points) in &summary.spectators {
            *totals.entry(name.clone()).or_default() += points;
        }
    }
    totals
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stronger_players_win_more_often_and_stats_follow_the_rank() {
        let players: Vec<String> = vec!["strong".into(), "weak".into()];
        let skill = HashMap::from([
            (
                "strong".to_string(),
                Skill {
                    level: 1.0,
                    order: 1,
                },
            ),
            (
                "weak".to_string(),
                Skill {
                    level: 0.0,
                    order: 0,
                },
            ),
        ]);
        let mut rng = Rng::new(3);
        let wins = (0..200)
            .filter(|_| played_order(&players, &skill, &mut rng)[0] == "strong")
            .count();
        assert!(wins > 150, "{wins}");
        let arena = Arena {
            game_id: String::new(),
            kills: ("k".into(), "t_kills".into()),
            deaths: ("d".into(), "t_deaths".into()),
        };
        let out = results(&players, true, &arena, &mut rng);
        assert_eq!(out["results"][0]["result"], "win");
        assert_eq!(out["results"][1]["rank"], 2);
        assert!(out["results"][0]["stats"]["t_kills"].as_i64().unwrap() >= 2);
        let ffa = results(&players, false, &arena, &mut rng);
        assert!(ffa["results"][0].get("result").is_none());
        assert_eq!(Format::DoubleElim.step(8)["format"], "double_elim");
        let summary = TournamentSummary {
            format: Format::Ffa,
            name: String::new(),
            tournament_id: String::new(),
            matches: 0,
            waves: 0,
            predictions: 0,
            late_rejected: 0,
            standings: Vec::new(),
            spectators: vec![("a".into(), 10.0), ("b".into(), 0.0)],
            wrong_points: 0,
        };
        let expected = BTreeMap::from([("a".to_string(), 10.0), ("c".to_string(), 1.0)]);
        assert_eq!(
            mismatches(&summary.spectators, &expected),
            1,
            "c attendu, absent"
        );
        let scoring = MatchScoring::default();
        let order: Vec<String> = vec!["x".into(), "y".into()];
        assert_eq!(
            expected_points(&order[..1], &order, true, &scoring, Some(1)),
            scoring.winner_points
        );
        assert_eq!(
            expected_points(&order[1..], &order, true, &scoring, None),
            0.0
        );
        assert!(expected_points(&order, &order, false, &scoring, None) > 0.0);
        assert_eq!(
            totals(&[summary.clone(), summary]),
            BTreeMap::from([("a".to_string(), 20.0), ("b".to_string(), 0.0)])
        );
    }
}
