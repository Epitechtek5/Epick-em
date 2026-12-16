//! Tournois importés, joués en deux temps comme une source qui avance : un instantané d'avant
//! le verrouillage (matchs à venir), sur lequel les spectateurs pronostiquent et répondent à une
//! question Pick'em, puis l'instantané final ; une synchronisation l'importe, la résolution
//! règle les points, et le simulateur compare chaque total à celui qu'il attend.
//!
//! Deux sources :
//! - la **ligue simulée hors ligne** : deux fixtures du dépôt (`fixtures/league-*.json`), pour
//!   des tests reproductibles sans réseau ;
//! - le **rejeu d'un vrai tournoi start.gg** terminé : lu chez start.gg par le connecteur du
//!   dépôt (`STARTGG_TOKEN`), remis à zéro pour l'instantané d'avant le verrouillage, puis
//!   rendu tel quel. Un tournoi start.gg terminé s'importe verrouillé (matchs joués, Pick'em
//!   fermé) : seul ce rejeu permet des réponses avant le verrouillage et un résultat qui les
//!   règle ensuite.
//!
//! Les instantanés sont écrits dans le répertoire `EXTERNAL_JSON_DIR` du serveur et importés par
//! le connecteur jsonfile, avec un identifiant propre à l'exécution.

use crate::client::{SimError, SimResult, id_of};
use crate::tournament::{match_scoring, settled_points};
use crate::world::{World, rfc3339};
use connectors::TournamentConnector;
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::Path;
use std::time::SystemTime;

const ONGOING: &str = include_str!("../fixtures/league-ongoing.json");
const FINAL: &str = include_str!("../fixtures/league-final.json");
/// Taille au-delà de laquelle un rejeu est refusé : une démonstration, pas un import massif.
const MAX_ENTRANTS: usize = 64;

/// Résultat d'un import joué.
#[derive(Debug, Clone, PartialEq)]
pub struct ImportSummary {
    /// Source d'origine : `jsonfile://…` ou l'URL start.gg et l'épreuve.
    pub source: String,
    pub slug: String,
    pub tournament_id: String,
    /// Matchs ouverts aux pronostics avant le verrouillage.
    pub open_matches: usize,
    pub predictions: usize,
    pub answers: usize,
    /// Points des spectateurs par pseudo, après la résolution.
    pub spectators: Vec<(String, f64)>,
    /// Spectateurs dont le total n'est pas celui attendu.
    pub wrong_points: usize,
}

/// Deux instantanés d'une même source, et l'épreuve à importer.
#[derive(Debug, Clone)]
pub struct Staged {
    pub source: String,
    pub slug: String,
    pub event_id: String,
    pub ongoing: Value,
    pub done: Value,
}

/// Slug jsonfile : minuscules, chiffres et tirets.
pub fn slug(parts: &[&str]) -> String {
    let joined = parts.join("-").to_lowercase();
    let cleaned: String = joined
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect();
    let mut out = String::new();
    for c in cleaned.chars() {
        if !(c == '-' && out.ends_with('-')) {
            out.push(c);
        }
    }
    out.trim_matches('-').chars().take(60).collect()
}

/// Donne à l'instantané l'identité de l'exécution.
fn identify(doc: &mut Value, slug: &str, name: &str) {
    doc["external_id"] = json!(slug);
    doc["name"] = json!(name.chars().take(100).collect::<String>());
}

/// Instantané d'avant le verrouillage tiré du résultat final : tout est à venir, sans score ni
/// classement, et chaque inscrit n'apparaît qu'à son premier match de chaque groupe (rien ne
/// dit qui a gagné).
pub fn rewind(done: &Value) -> Value {
    let mut doc = done.clone();
    doc["state"] = json!("active");
    doc["ends_at"] = Value::Null;
    for event in doc["events"].as_array_mut().into_iter().flatten() {
        event["state"] = json!("active");
        event["standings"] = json!([]);
        for phase in event["phases"].as_array_mut().into_iter().flatten() {
            phase["state"] = json!("active");
            for group in phase["groups"].as_array_mut().into_iter().flatten() {
                group["state"] = json!("active");
            }
        }
        let Some(matches) = event["matches"].as_array_mut() else {
            continue;
        };
        // Ordre de jeu par groupe : tableau principal d'abord, puis repêchage (rondes négatives).
        let mut order: Vec<usize> = (0..matches.len()).collect();
        let key = |m: &Value| {
            let round = m["round"].as_i64().unwrap_or(0);
            (
                m["phase_id"].as_str().unwrap_or_default().to_string(),
                m["group_id"].as_str().unwrap_or_default().to_string(),
                round < 0,
                round.abs(),
            )
        };
        order.sort_by_key(|&i| key(&matches[i]));
        let mut seen: HashSet<(String, String, String)> = HashSet::new();
        for i in order {
            let m = &mut matches[i];
            let (phase, group, _, _) = key(m);
            m["state"] = json!("pending");
            for field in [
                "started_at",
                "completed_at",
                "updated_at",
                "winner_entrant_id",
            ] {
                m[field] = Value::Null;
            }
            m["forfeit"] = json!(false);
            m["games"] = json!([]);
            for slot in m["slots"].as_array_mut().into_iter().flatten() {
                slot["score"] = Value::Null;
                let first = slot["entrant_id"]
                    .as_str()
                    .is_some_and(|e| seen.insert((phase.clone(), group.clone(), e.to_string())));
                if !first {
                    slot["entrant_id"] = Value::Null;
                }
            }
        }
    }
    doc
}

/// La ligue simulée, depuis les fixtures du dépôt.
pub fn offline_league(tag: &str) -> SimResult<Staged> {
    let parse = |text: &str| {
        serde_json::from_str::<Value>(text)
            .map_err(|err| SimError(format!("fixture illisible : {err}")))
    };
    let slug = slug(&["sim", tag]);
    let name = format!("Ligue simulée {tag}");
    let (mut ongoing, mut done) = (parse(ONGOING)?, parse(FINAL)?);
    identify(&mut ongoing, &slug, &name);
    identify(&mut done, &slug, &name);
    Ok(Staged {
        source: "fixtures/league-ongoing.json → fixtures/league-final.json".into(),
        slug,
        event_id: "principal".into(),
        ongoing,
        done,
    })
}

/// Rejeu d'un tournoi terminé lu chez `source` ; `spec` vaut `URL` ou `URL#épreuve`
/// (première épreuve par défaut).
pub async fn replay(source: &dyn TournamentConnector, spec: &str, tag: &str) -> SimResult<Staged> {
    let (url, wanted) = match spec.split_once('#') {
        Some((url, event)) => (url, Some(event)),
        None => (spec, None),
    };
    let failed = |err: connectors::ConnectorError| SimError(format!("{url} : {err}"));
    let reference = source.resolve_url(url).await.map_err(failed)?;
    let events = source.list_events(&reference).await.map_err(failed)?;
    let event = events
        .iter()
        .find(|e| wanted.is_none_or(|w| e.external_id == w))
        .ok_or_else(|| {
            SimError(format!(
                "{url} : épreuve {} introuvable",
                wanted.unwrap_or("?")
            ))
        })?
        .clone();
    let fetched = source
        .fetch(&reference, std::slice::from_ref(&event.external_id))
        .await
        .map_err(failed)?;
    let entrants = fetched.events.first().map_or(0, |e| e.entrants.len());
    if entrants > MAX_ENTRANTS {
        return Err(SimError(format!(
            "{url} : {entrants} inscrits, {MAX_ENTRANTS} au plus pour un rejeu"
        )));
    }
    let mut done = serde_json::to_value(&fetched).map_err(|err| SimError(err.to_string()))?;
    let origin = reference
        .slug
        .clone()
        .unwrap_or(reference.external_id.clone());
    let slug = slug(&["replay", &origin, tag]);
    let name = format!("{} · {} (rejeu {tag})", reference.name, event.name);
    identify(&mut done, &slug, &name);
    Ok(Staged {
        source: format!("{url} · épreuve {} ({})", event.name, event.external_id),
        slug,
        event_id: event.external_id,
        ongoing: rewind(&done),
        done,
    })
}

async fn write(dir: &Path, slug: &str, doc: &Value) -> SimResult<()> {
    tokio::fs::create_dir_all(dir)
        .await
        .map_err(|err| SimError(format!("{} : {err}", dir.display())))?;
    let path = dir.join(format!("{slug}.json"));
    let body = serde_json::to_string_pretty(doc).map_err(|err| SimError(err.to_string()))?;
    tokio::fs::write(&path, body)
        .await
        .map_err(|err| SimError(format!("{} : {err}", path.display())))
}

/// Pronostic d'import : (pseudo, paire d'inscrits triée, ronde, choix).
type Pick = (String, (String, String), Option<i32>, String);

/// Match local ouvert aux pronostics.
struct Open {
    id: String,
    round: Option<i32>,
    players: Vec<String>,
}

async fn open_matches(world: &World, tid: &str) -> SimResult<Vec<Open>> {
    let admin = &world.admin.token;
    let steps = world
        .api
        .get(&format!("/tournaments/{tid}/steps"), admin)
        .await?;
    let mut open = Vec::new();
    for step in steps.as_array().cloned().unwrap_or_default() {
        let matches = world
            .api
            .get(
                &format!("/tournaments/{tid}/steps/{}/matches", id_of(&step)?),
                admin,
            )
            .await?;
        for found in matches.as_array().cloned().unwrap_or_default() {
            let players: Vec<String> = found["participants"]
                .as_array()
                .cloned()
                .unwrap_or_default()
                .iter()
                .filter_map(|p| p["participant_id"].as_str().map(str::to_string))
                .collect();
            if found["status"] == "scheduled" && players.len() == 2 {
                open.push(Open {
                    id: id_of(&found)?,
                    round: found["round"].as_i64().and_then(|r| i32::try_from(r).ok()),
                    players,
                });
            }
        }
    }
    Ok(open)
}

/// Résultats de l'instantané final, en identifiants locaux : vainqueur de chaque paire de
/// premier match, et champions (première place).
fn outcomes(
    staged: &Staged,
    local: &HashMap<String, String>,
) -> (HashMap<(String, String), String>, Vec<String>) {
    let event = |doc: &Value| {
        doc["events"]
            .as_array()
            .and_then(|events| {
                events
                    .iter()
                    .find(|e| e["external_id"] == staged.event_id.as_str())
            })
            .cloned()
            .unwrap_or_default()
    };
    let (before, after) = (event(&staged.ongoing), event(&staged.done));
    let pid = |entrant: &str| local.get(entrant).cloned();
    let winners_by_id: HashMap<&str, &str> = after["matches"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|m| Some((m["external_id"].as_str()?, m["winner_entrant_id"].as_str()?)))
        .collect();
    let mut winners = HashMap::new();
    for m in before["matches"].as_array().into_iter().flatten() {
        let entrants: Vec<&str> = m["slots"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|s| s["entrant_id"].as_str())
            .collect();
        if let ([a, b], Some(won)) = (
            entrants.as_slice(),
            m["external_id"]
                .as_str()
                .and_then(|id| winners_by_id.get(id)),
        ) && let (Some(a), Some(b), Some(won)) = (pid(a), pid(b), pid(won))
        {
            let pair = if a < b { (a, b) } else { (b, a) };
            winners.insert(pair, won);
        }
    }
    let champions = after["standings"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|s| s["placement"] == 1)
        .filter_map(|s| pid(s["entrant_id"].as_str()?))
        .collect();
    (winners, champions)
}

/// Joue les deux temps d'une source : import, pronostics et réponses avant la fermeture,
/// instantané final, synchronisation, résolution et contrôle des totaux.
pub async fn play(
    world: &World,
    arena: &crate::tournament::Arena,
    dir: &Path,
    staged: &Staged,
) -> SimResult<ImportSummary> {
    let admin = &world.admin.token;
    let api = &world.api;
    write(dir, &staged.slug, &staged.ongoing).await?;
    let url = format!("jsonfile://{}", staged.slug);
    let source = api
        .post(
            "/external-tournaments",
            admin,
            &json!({ "url": url, "event_ids": [staged.event_id], "game_id": arena.game_id }),
        )
        .await?;
    let tid = source["tournament_id"]
        .as_str()
        .ok_or_else(|| SimError(format!("import sans tournoi local : {source}")))?
        .to_string();
    let participants = api
        .get(&format!("/tournaments/{tid}/participants"), admin)
        .await?;
    let prefix = format!("{}:", staged.event_id);
    let mut local = HashMap::new();
    let mut ids = Vec::new();
    for p in participants.as_array().cloned().unwrap_or_default() {
        let (Some(id), Some(key)) = (p["id"].as_str(), p["external_id"].as_str()) else {
            continue;
        };
        local.insert(
            key.strip_prefix(&prefix).unwrap_or(key).to_string(),
            id.to_string(),
        );
        ids.push(id.to_string());
    }
    ids.sort();
    let open = open_matches(world, &tid).await?;
    let scoring = match_scoring(world, &tid).await?;

    // Pronostics de chaque spectateur sur chaque match ouvert.
    let mut picks: Vec<Pick> = Vec::new();
    for (slot, found) in open.iter().enumerate() {
        let mut players = found.players.clone();
        players.sort();
        for spectator in &world.spectators {
            let mut rng = world.rng.fork(&format!(
                "import:{}:{slot}:{}",
                staged.event_id,
                crate::actors::local(&spectator.username)
            ));
            let pick = players[usize::from(rng.chance(0.5))].clone();
            api.put(
                &format!("/tournaments/{tid}/matches/{}/prediction", found.id),
                &spectator.token,
                &json!({ "winner_id": pick }),
            )
            .await?;
            picks.push((
                spectator.username.clone(),
                (players[0].clone(), players[1].clone()),
                found.round,
                pick,
            ));
        }
    }

    // Question « vainqueur du tournoi », fermée après la fenêtre.
    let closes = SystemTime::now() + world.speed.window();
    let pickem = format!("/tournaments/{tid}/pickem");
    let question = api
        .post(
            &format!("{pickem}/questions"),
            admin,
            &json!({ "kind": "tournament_winner", "locks_at": rfc3339(closes) }),
        )
        .await?;
    let question_points = question["points"].as_f64().unwrap_or(0.0);
    let question = id_of(&question)?;
    let mut answers = Vec::new();
    for spectator in &world.spectators {
        let mut rng = world.rng.fork(&format!(
            "winner:{}:{}",
            staged.event_id,
            crate::actors::local(&spectator.username)
        ));
        let pick = ids[usize::try_from(rng.range(0, ids.len() as i64 - 1)).unwrap_or(0)].clone();
        api.put(
            &format!("{pickem}/questions/{question}/answer"),
            &spectator.token,
            &json!({ "participant_id": pick }),
        )
        .await?;
        answers.push((spectator.username.clone(), pick));
    }
    if let Ok(wait) = closes.duration_since(SystemTime::now()) {
        tokio::time::sleep(wait).await;
    }

    // Le résultat arrive de la source.
    write(dir, &staged.slug, &staged.done).await?;
    api.post(
        &format!("/external-tournaments/{}/sync", id_of(&source)?),
        admin,
        &json!({}),
    )
    .await?;
    let spectators = settled_points(world, &tid, picks.len() + answers.len()).await?;

    // Totaux attendus, d'après les choix et l'instantané final.
    let (winners, champions) = outcomes(staged, &local);
    let mut expected: BTreeMap<String, f64> = BTreeMap::new();
    for (user, pair, round, pick) in &picks {
        let won = winners.get(pair) == Some(pick);
        *expected.entry(user.clone()).or_default() += if won {
            scoring.winner_points * scoring.weight(*round)
        } else {
            0.0
        };
    }
    for (user, pick) in &answers {
        *expected.entry(user.clone()).or_default() += if champions.contains(pick) {
            question_points
        } else {
            0.0
        };
    }
    Ok(ImportSummary {
        source: staged.source.clone(),
        slug: staged.slug.clone(),
        tournament_id: tid,
        open_matches: open.len(),
        predictions: picks.len(),
        answers: answers.len(),
        wrong_points: crate::tournament::mismatches(&spectators, &expected),
        spectators,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slugs_are_jsonfile_safe() {
        assert_eq!(slug(&["sim", "S42.demo"]), "sim-s42-demo");
        assert_eq!(slug(&["replay", "--a__b--", "t"]), "replay-a-b-t");
        assert!(slug(&["x"; 80]).len() <= 60);
    }

    #[test]
    fn the_league_fixtures_take_the_run_identity() {
        let staged = offline_league("x").unwrap();
        assert_eq!(staged.ongoing["external_id"], "sim-x");
        assert_eq!(staged.ongoing["state"], "active");
        assert_eq!(staged.done["state"], "completed");
        assert_eq!(staged.done["name"], "Ligue simulée x");
    }

    #[test]
    fn rewinding_hides_every_result_and_who_advanced() {
        let done = json!({
            "state": "completed", "ends_at": 5,
            "events": [{
                "external_id": "e", "state": "completed",
                "standings": [{ "entrant_id": "a", "placement": 1 }],
                "phases": [{ "state": "completed", "groups": [{ "state": "completed" }] }],
                "matches": [
                    { "external_id": "gf", "phase_id": "p", "group_id": "g", "round": 3,
                      "state": "completed", "started_at": 9, "completed_at": 10,
                      "winner_entrant_id": "a", "forfeit": true, "games": [{}],
                      "slots": [{ "entrant_id": "a", "score": 3 }, { "entrant_id": "c", "score": 1 }] },
                    { "external_id": "l1", "phase_id": "p", "group_id": "g", "round": -1,
                      "state": "completed", "slots": [{ "entrant_id": "b", "score": 2 },
                                                     { "entrant_id": "d", "score": 0 }] },
                    { "external_id": "w1", "phase_id": "p", "group_id": "g", "round": 1,
                      "state": "completed", "slots": [{ "entrant_id": "a", "score": 2 },
                                                     { "entrant_id": "b", "score": 0 }] },
                    { "external_id": "w2", "phase_id": "p", "group_id": "g", "round": 1,
                      "state": "completed", "slots": [{ "entrant_id": "c", "score": 2 },
                                                     { "entrant_id": "d", "score": 1 }] },
                    { "external_id": "x", "phase_id": "q", "group_id": "h", "round": null,
                      "state": "completed", "slots": [{ "entrant_id": "a", "score": 1 }] },
                ],
            }],
        });
        let ongoing = rewind(&done);
        assert_eq!(ongoing["state"], "active");
        assert!(ongoing["ends_at"].is_null());
        let event = &ongoing["events"][0];
        assert_eq!(event["standings"], json!([]));
        assert_eq!(event["phases"][0]["groups"][0]["state"], "active");
        let entrants = |id: &str| -> Vec<Value> {
            let m = event["matches"]
                .as_array()
                .unwrap()
                .iter()
                .find(|m| m["external_id"] == id)
                .unwrap();
            assert_eq!(m["state"], "pending");
            assert!(m["winner_entrant_id"].is_null() && m["started_at"].is_null());
            assert_eq!(m["forfeit"], false);
            m["slots"]
                .as_array()
                .unwrap()
                .iter()
                .map(|s| {
                    assert!(s["score"].is_null());
                    s["entrant_id"].clone()
                })
                .collect()
        };
        assert_eq!(entrants("w1"), [json!("a"), json!("b")]);
        assert_eq!(entrants("w2"), [json!("c"), json!("d")]);
        assert_eq!(
            entrants("l1"),
            [Value::Null, Value::Null],
            "repêchage caché"
        );
        assert_eq!(entrants("gf"), [Value::Null, Value::Null], "finale cachée");
        assert_eq!(entrants("x"), [json!("a")], "autre groupe : premier match");
        assert_eq!(rewind(&json!({}))["state"], "active");
    }
}
