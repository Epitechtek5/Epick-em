//! Atomic phase picks for elimination brackets.

use crate::auth::{AppState, Claims};
use crate::error::{ApiError, ErrorResponse};
use crate::external::external_capabilities;
use crate::predictions::{is_locked, write_error};
use crate::resolution::effective_config;
use crate::store::{
    Bracket, BracketPredictionInput, Match, MatchParticipant, MatchResult, MatchStatus, MatchType,
    PickOutcome, Prediction, PredictionConfig, PredictionMode, Step, StepFormat, StepStatus,
    Tournament, TournamentStatus, now_rfc3339,
};
use crate::tournaments::find_tournament;
use actix_web::{HttpResponse, get, put, web};
use domain::pickem::MatchScoring;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};
use utoipa::ToSchema;
use utoipa_actix_web::service_config::ServiceConfig;
use uuid::Uuid;

pub(crate) fn routes(cfg: &mut ServiceConfig) {
    cfg.service(list_brackets)
        .service(get_bracket)
        .service(put_bracket);
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
enum FeederResult {
    Winner,
    Loser,
}

#[derive(Clone, Copy, Serialize, ToSchema)]
#[serde(untagged)]
enum Slot {
    Entrant {
        participant_id: Uuid,
    },
    Feeder {
        match_id: Uuid,
        result: FeederResult,
    },
}

#[derive(Clone, Copy, Deserialize, ToSchema)]
struct Pick {
    match_id: Uuid,
    winner_id: Uuid,
}

#[derive(Deserialize, ToSchema)]
struct BracketRequest {
    picks: Vec<Pick>,
}

#[derive(Serialize, ToSchema)]
struct RoundScoring {
    bracket: Option<Bracket>,
    round: Option<i32>,
    points: f64,
}

#[derive(Serialize, ToSchema)]
struct BracketSummary {
    step_id: Uuid,
    step_position: i32,
    locked: bool,
    locks_at: Option<String>,
    picked: usize,
    total: usize,
    /// Sum of the weighted points of all competitive matches, excluding byes.
    possible_points: f64,
    rounds: Vec<RoundScoring>,
}

#[derive(Serialize, ToSchema)]
struct BracketMatch {
    id: Uuid,
    round: Option<i32>,
    number: Option<i32>,
    bracket: Option<Bracket>,
    slots: Vec<Option<Slot>>,
    /// The second grand-final match may be cancelled if the bracket does not reset.
    conditional: bool,
    points: f64,
    winner_id: Option<Uuid>,
    outcome: Option<PickOutcome>,
    awarded_points: Option<f64>,
}

#[derive(Serialize, ToSchema)]
struct BracketView {
    step_id: Uuid,
    step_position: i32,
    locked: bool,
    locks_at: Option<String>,
    matches: Vec<BracketMatch>,
}

struct Node {
    found: Match,
    slots: [Option<Slot>; 2],
}

impl Node {
    fn competitive(&self) -> bool {
        self.slots.iter().all(Option::is_some)
    }

    fn points(&self, scoring: &MatchScoring) -> f64 {
        if self.competitive() {
            scoring.winner_points * scoring.weight(self.found.round)
        } else {
            0.0
        }
    }
}

struct Board {
    nodes: Vec<Node>,
    scoring: MatchScoring,
    locks_at: Option<String>,
    locked: bool,
}

fn bracket_order(bracket: Option<Bracket>) -> u8 {
    match bracket {
        Some(Bracket::Losers) => 1,
        Some(Bracket::GrandFinal) => 2,
        _ => 0,
    }
}

fn slot_index(slot: Option<i32>) -> Option<usize> {
    match slot {
        Some(1) => Some(0),
        Some(2) => Some(1),
        _ => None,
    }
}

fn match_key(found: &Match) -> (u8, Option<i32>, Option<i32>, Uuid) {
    (
        bracket_order(found.bracket),
        found.round,
        found.number,
        found.id,
    )
}

fn actual_feeder(
    entries: &HashMap<Uuid, Vec<MatchParticipant>>,
    match_id: Uuid,
    result: FeederResult,
) -> Option<Uuid> {
    let want = match result {
        FeederResult::Winner => MatchResult::Win,
        FeederResult::Loser => MatchResult::Loss,
    };
    entries
        .get(&match_id)?
        .iter()
        .find(|entry| entry.result == Some(want))
        .map(|entry| entry.participant_id)
}

/// Build the same deterministic graph before and after results populate downstream slots.
fn build_graph(mut matches: Vec<Match>, entries: Vec<MatchParticipant>) -> Option<Vec<Node>> {
    matches.sort_by_key(match_key);
    let mut participants: HashMap<Uuid, Vec<MatchParticipant>> = HashMap::new();
    for entry in entries {
        participants.entry(entry.match_id).or_default().push(entry);
    }
    let indices: HashMap<_, _> = matches
        .iter()
        .enumerate()
        .map(|(index, found)| (found.id, index))
        .collect();
    let mut slots = vec![[None; 2]; matches.len()];
    let mut implicit = Vec::new();
    let mut terminals = HashSet::new();
    for found in &matches {
        let edges = [
            (found.next_match_id, found.next_slot, FeederResult::Winner),
            (
                found.loser_next_match_id,
                found.loser_next_slot,
                FeederResult::Loser,
            ),
        ];
        if edges
            .iter()
            .all(|(destination, _, _)| destination.is_none())
            && !terminals.insert(found.group_id)
        {
            // Multiple disconnected matches in one group do not establish a complete bracket.
            return None;
        }
        for (destination, slot, result) in edges {
            let Some(destination) = destination else {
                continue;
            };
            let index = *indices.get(&destination)?;
            let slot = slot_index(slot);
            let source = Slot::Feeder {
                match_id: found.id,
                result,
            };
            if let Some(slot) = slot {
                if slots[index][slot].replace(source).is_some() {
                    return None;
                }
            } else {
                implicit.push((
                    index,
                    source,
                    actual_feeder(&participants, found.id, result),
                ));
            }
        }
    }
    // Legacy linked matches have no destination slot. Prefer the actual propagated slot
    // when it exists and otherwise leave any directly seeded entrant in their own slot.
    for (index, source, actual) in &implicit {
        let found = &matches[*index];
        let position = actual.and_then(|id| {
            participants
                .get(&found.id)?
                .iter()
                .find(|entry| entry.participant_id == id)
                .and_then(|entry| slot_index(entry.slot))
        });
        if let Some(position) = position
            && slots[*index][position].replace(*source).is_some()
        {
            return None;
        }
    }
    for (index, found) in matches.iter().enumerate() {
        let mut propagated = HashSet::new();
        for source in slots[index].iter().flatten().copied().chain(
            implicit
                .iter()
                .filter(|(target, _, _)| *target == index)
                .map(|(_, source, _)| *source),
        ) {
            if let Slot::Feeder { match_id, result } = source
                && let Some(participant) = actual_feeder(&participants, match_id, result)
            {
                propagated.insert(participant);
            }
        }
        let mut seeds: Vec<_> = participants
            .get(&found.id)
            .into_iter()
            .flatten()
            .filter(|entry| !propagated.contains(&entry.participant_id))
            .collect();
        seeds.sort_by_key(|entry| (entry.slot.is_none(), entry.slot, entry.participant_id));
        for seed in seeds {
            if let Some(position) = slot_index(seed.slot)
                && slots[index][position].is_some()
            {
                // A provider may expose a later-round lineup along with explicit
                // feeder slots even where actual feeder results were not supplied.
                continue;
            }
            let position =
                slot_index(seed.slot).or_else(|| slots[index].iter().position(Option::is_none))?;
            slots[index][position] = Some(Slot::Entrant {
                participant_id: seed.participant_id,
            });
        }
    }
    for (index, source, actual) in implicit {
        let occupied = actual.and_then(|id| {
            participants
                .get(&matches[index].id)?
                .iter()
                .find(|entry| entry.participant_id == id)
                .and_then(|entry| slot_index(entry.slot))
        });
        if occupied.is_none() {
            let free = slots[index].iter().position(Option::is_none)?;
            slots[index][free] = Some(source);
        }
    }

    // Topological order makes both server validation and the client editor deterministic.
    let mut pending: Vec<_> = matches.into_iter().zip(slots).collect();
    let mut seen = HashSet::new();
    let mut nodes = Vec::new();
    while !pending.is_empty() {
        let index = pending.iter().position(|(_, slots)| {
            slots.iter().flatten().all(|slot| match slot {
                Slot::Entrant { .. } => true,
                Slot::Feeder { match_id, .. } => seen.contains(match_id),
            })
        })?;
        let (found, slots) = pending.remove(index);
        let count = slots.iter().flatten().count();
        if count == 0 || (count == 1 && found.status != MatchStatus::Finished) {
            return None;
        }
        for slot in slots.iter().flatten() {
            if let Slot::Feeder {
                match_id,
                result: FeederResult::Loser,
            } = slot
                && !nodes
                    .iter()
                    .any(|node: &Node| node.found.id == *match_id && node.competitive())
            {
                return None;
            }
        }
        seen.insert(found.id);
        nodes.push(Node { found, slots });
    }
    nodes.iter().any(Node::competitive).then_some(nodes)
}

fn validate_picks(nodes: &[Node], picks: &[Pick]) -> Result<(), ApiError> {
    let error = || {
        ApiError::Validation(vec![(
            "picks",
            "Choose an eligible winner for every bracket match.".into(),
        )])
    };
    let requested: HashMap<_, _> = picks
        .iter()
        .map(|pick| (pick.match_id, pick.winner_id))
        .collect();
    if requested.len() != picks.len()
        || nodes.iter().filter(|node| node.competitive()).count() != picks.len()
    {
        return Err(error());
    }
    let mut results: HashMap<Uuid, (Uuid, Option<Uuid>)> = HashMap::new();
    for node in nodes {
        let candidates: Vec<Uuid> = node
            .slots
            .iter()
            .flatten()
            .filter_map(|slot| match slot {
                Slot::Entrant { participant_id } => Some(*participant_id),
                Slot::Feeder { match_id, result } => {
                    results
                        .get(match_id)
                        .and_then(|(winner, loser)| match result {
                            FeederResult::Winner => Some(*winner),
                            FeederResult::Loser => *loser,
                        })
                }
            })
            .collect();
        let winner = if node.competitive() {
            let winner = requested.get(&node.found.id).copied().ok_or_else(error)?;
            if candidates.len() != 2
                || candidates[0] == candidates[1]
                || !candidates.contains(&winner)
            {
                return Err(error());
            }
            winner
        } else {
            if requested.contains_key(&node.found.id) {
                return Err(error());
            }
            *candidates.first().ok_or_else(error)?
        };
        let loser = candidates
            .into_iter()
            .find(|&candidate| candidate != winner);
        results.insert(node.found.id, (winner, loser));
    }
    Ok(())
}

async fn load_board(
    state: &AppState,
    tournament: &Tournament,
    step: &Step,
    config: &PredictionConfig,
) -> Result<Option<Board>, ApiError> {
    if config.mode == PredictionMode::Match
        || step.match_type != MatchType::Duel
        || !matches!(step.format, StepFormat::SingleElim | StepFormat::DoubleElim)
    {
        return Ok(None);
    }
    let matches = state
        .store
        .list_matches(step.id, None, None)
        .await
        .map_err(write_error)?;
    let participants = state
        .store
        .list_step_match_participants(step.id)
        .await
        .map_err(write_error)?;
    let Some(nodes) = build_graph(matches, participants) else {
        return Ok(None);
    };
    let locks_at = config
        .locks_at
        .clone()
        .into_iter()
        .chain(
            nodes
                .iter()
                .filter(|node| node.competitive())
                .filter_map(|node| node.found.scheduled_at.clone()),
        )
        .min();
    let now = now_rfc3339();
    let mut locked = step.status == StepStatus::Finished
        || matches!(
            tournament.status,
            TournamentStatus::Finished | TournamentStatus::Cancelled
        )
        || locks_at.as_ref().is_some_and(|deadline| deadline <= &now);
    if !locked {
        for node in nodes.iter().filter(|node| node.competitive()) {
            if is_locked(&node.found, tournament, &now)
                || state
                    .store
                    .match_prediction_locked(node.found.id)
                    .await
                    .map_err(write_error)?
            {
                locked = true;
                break;
            }
        }
    }
    Ok(Some(Board {
        nodes,
        scoring: config.scoring(),
        locks_at,
        locked,
    }))
}

impl Board {
    fn summary(&self, step: &Step, saved: &[Prediction]) -> BracketSummary {
        let mut rounds = BTreeMap::new();
        let mut total = 0;
        let mut picked = 0;
        let mut possible_points = 0.0;
        let saved_ids: HashSet<_> = saved.iter().map(|row| row.match_id).collect();
        for node in self.nodes.iter().filter(|node| node.competitive()) {
            total += 1;
            let points = node.points(&self.scoring);
            possible_points += points;
            picked += usize::from(saved_ids.contains(&node.found.id));
            rounds
                .entry((bracket_order(node.found.bracket), node.found.round))
                .or_insert(RoundScoring {
                    bracket: node.found.bracket,
                    round: node.found.round,
                    points,
                });
        }
        BracketSummary {
            step_id: step.id,
            step_position: step.position,
            locked: self.locked,
            locks_at: self.locks_at.clone(),
            picked,
            total,
            possible_points,
            rounds: rounds.into_values().collect(),
        }
    }

    fn view(self, step: &Step, saved: Vec<Prediction>) -> BracketView {
        let mut saved: HashMap<_, _> = saved.into_iter().map(|row| (row.match_id, row)).collect();
        BracketView {
            step_id: step.id,
            step_position: step.position,
            locked: self.locked,
            locks_at: self.locks_at,
            matches: self
                .nodes
                .into_iter()
                .map(|node| {
                    let prediction = saved.remove(&node.found.id);
                    BracketMatch {
                        id: node.found.id,
                        round: node.found.round,
                        number: node.found.number,
                        bracket: node.found.bracket,
                        slots: node.slots.to_vec(),
                        conditional: node.found.bracket == Some(Bracket::GrandFinal)
                            && node.found.round == Some(2),
                        points: node.points(&self.scoring),
                        winner_id: prediction.as_ref().and_then(|row| row.winner_id),
                        outcome: prediction.as_ref().map(|row| row.outcome),
                        awarded_points: prediction.as_ref().map(|row| row.points),
                    }
                })
                .collect(),
        }
    }
}

#[utoipa::path(
    get,
    path = "/tournaments/{id}/bracket-predictions",
    tag = "predictions",
    security(("bearer" = [])),
    params(("id" = Uuid, Path)),
    responses(
        (status = 200, description = "Available phase brackets", body = Vec<BracketSummary>),
        (status = 404, description = "Tournament unavailable", body = ErrorResponse),
    ),
)]
#[get("/tournaments/{id}/bracket-predictions")]
async fn list_brackets(
    state: web::Data<AppState>,
    claims: web::ReqData<Claims>,
    id: web::Path<Uuid>,
) -> Result<HttpResponse, ApiError> {
    let tournament = find_tournament(&state, *id).await?;
    let configs = state
        .store
        .pickem()
        .list_prediction_configs(*id)
        .await
        .map_err(write_error)?;
    if !configs
        .iter()
        .any(|config| config.mode != PredictionMode::Match)
    {
        return Ok(HttpResponse::Ok().json(Vec::<BracketSummary>::new()));
    }
    let steps = state.store.list_steps(*id).await.map_err(write_error)?;
    let mut summaries = Vec::new();
    for step in steps {
        if let Some(config) = effective_config(&configs, step.id)
            && let Some(board) = load_board(&state, &tournament, &step, config).await?
        {
            let saved = state
                .store
                .pickem()
                .list_bracket_predictions(claims.sub, step.id)
                .await
                .map_err(write_error)?;
            summaries.push(board.summary(&step, &saved));
        }
    }
    Ok(HttpResponse::Ok().json(summaries))
}

async fn board_for(
    state: &AppState,
    tournament_id: Uuid,
    step_id: Uuid,
) -> Result<(Step, Board), ApiError> {
    let tournament = find_tournament(state, tournament_id).await?;
    let step = state
        .store
        .find_step(step_id)
        .await
        .map_err(write_error)?
        .filter(|step| step.tournament_id == tournament_id)
        .ok_or(ApiError::NotFound)?;
    let configs = state
        .store
        .pickem()
        .list_prediction_configs(tournament_id)
        .await
        .map_err(write_error)?;
    let config = effective_config(&configs, step_id).ok_or(ApiError::NotFound)?;
    let board = load_board(state, &tournament, &step, config)
        .await?
        .ok_or(ApiError::NotFound)?;
    Ok((step, board))
}

#[utoipa::path(
    get,
    path = "/tournaments/{id}/steps/{step_id}/bracket-prediction",
    tag = "predictions",
    security(("bearer" = [])),
    params(("id" = Uuid, Path), ("step_id" = Uuid, Path)),
    responses(
        (status = 200, description = "Bracket graph and saved picks", body = BracketView),
        (status = 404, description = "Bracket unavailable", body = ErrorResponse),
    ),
)]
#[get("/tournaments/{id}/steps/{step_id}/bracket-prediction")]
async fn get_bracket(
    state: web::Data<AppState>,
    claims: web::ReqData<Claims>,
    path: web::Path<(Uuid, Uuid)>,
) -> Result<HttpResponse, ApiError> {
    let (tournament_id, step_id) = path.into_inner();
    let (step, board) = board_for(&state, tournament_id, step_id).await?;
    let saved = state
        .store
        .pickem()
        .list_bracket_predictions(claims.sub, step_id)
        .await
        .map_err(write_error)?;
    Ok(HttpResponse::Ok().json(board.view(&step, saved)))
}

#[utoipa::path(
    put,
    path = "/tournaments/{id}/steps/{step_id}/bracket-prediction",
    tag = "predictions",
    security(("bearer" = [])),
    params(("id" = Uuid, Path), ("step_id" = Uuid, Path)),
    request_body = BracketRequest,
    responses(
        (status = 200, description = "Entire bracket saved", body = BracketView),
        (status = 400, description = "Incomplete or inconsistent picks", body = ErrorResponse),
        (status = 404, description = "Bracket unavailable", body = ErrorResponse),
        (status = 409, description = "Bracket locked", body = ErrorResponse),
    ),
)]
#[put("/tournaments/{id}/steps/{step_id}/bracket-prediction")]
async fn put_bracket(
    state: web::Data<AppState>,
    claims: web::ReqData<Claims>,
    path: web::Path<(Uuid, Uuid)>,
    body: web::Json<BracketRequest>,
) -> Result<HttpResponse, ApiError> {
    let (tournament_id, step_id) = path.into_inner();
    let (step, board) = board_for(&state, tournament_id, step_id).await?;
    if board.locked {
        return Err(ApiError::PredictionLocked);
    }
    validate_picks(&board.nodes, &body.picks)?;
    let saved = state
        .store
        .pickem()
        .save_bracket_prediction(BracketPredictionInput {
            user_id: claims.sub,
            tournament_id,
            step_id,
            locks_at: board.locks_at.clone(),
            imported: external_capabilities(&state, tournament_id)
                .await?
                .is_some(),
            match_revisions: board
                .nodes
                .iter()
                .map(|node| (node.found.id, node.found.updated_at.clone()))
                .collect(),
            picks: body
                .picks
                .iter()
                .map(|pick| (pick.match_id, pick.winner_id))
                .collect(),
        })
        .await
        .map_err(write_error)?;
    Ok(HttpResponse::Ok().json(board.view(&step, saved)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn uid(id: u128) -> Uuid {
        Uuid::from_u128(id)
    }

    fn node(id: u128, round: i32, next: Option<u128>, slot: Option<i32>) -> Match {
        Match {
            id: uid(id),
            game_id: uid(99),
            step_id: uid(98),
            group_id: Some(uid(97)),
            round: Some(round),
            bracket: None,
            next_match_id: next.map(uid),
            number: Some(id.try_into().unwrap()),
            next_slot: slot,
            loser_next_match_id: None,
            loser_next_slot: None,
            best_of: 3,
            scheduled_at: None,
            started_at: None,
            ended_at: None,
            status: MatchStatus::Scheduled,
            created_at: String::new(),
            updated_at: String::new(),
        }
    }

    fn entrant(found: u128, participant: u128, slot: i32) -> MatchParticipant {
        MatchParticipant {
            match_id: uid(found),
            participant_id: uid(participant),
            slot: Some(slot),
            stats: json!({}),
            points: 0.0,
            rank: None,
            result: None,
            games_won: None,
        }
    }

    fn pick(found: u128, winner: u128) -> Pick {
        Pick {
            match_id: uid(found),
            winner_id: uid(winner),
        }
    }

    #[test]
    fn complete_board_requires_consistent_winners_and_ignores_saved_lineups_in_feeder_slots() {
        let matches = vec![
            node(3, 2, None, None),
            node(2, 1, Some(3), Some(2)),
            node(1, 1, Some(3), Some(1)),
        ];
        let entries = vec![
            entrant(1, 4, 1),
            entrant(1, 5, 2),
            entrant(2, 6, 1),
            entrant(2, 7, 2),
            entrant(3, 5, 1),
            entrant(3, 7, 2),
        ];
        let graph = build_graph(matches, entries).unwrap();
        assert_eq!(
            graph.iter().map(|node| node.found.id).collect::<Vec<_>>(),
            [uid(1), uid(2), uid(3)]
        );
        assert!(validate_picks(&graph, &[pick(1, 4), pick(2, 6), pick(3, 6)]).is_ok());
        assert!(validate_picks(&graph, &[pick(1, 4), pick(2, 6), pick(3, 7)]).is_err());
        assert!(validate_picks(&graph, &[pick(1, 4), pick(2, 6)]).is_err());
        assert!(validate_picks(&graph, &[pick(1, 4), pick(1, 5), pick(3, 5)]).is_err());
    }

    #[test]
    fn completed_bye_advances_without_a_pick_and_a_loser_feeds_the_grand_final() {
        let mut bye = node(1, 1, Some(2), Some(1));
        bye.status = MatchStatus::Finished;
        let mut semi = node(2, 2, Some(3), Some(1));
        semi.loser_next_match_id = Some(uid(3));
        semi.loser_next_slot = Some(2);
        let matches = vec![bye, semi, node(3, 3, None, None)];
        let graph = build_graph(matches, vec![entrant(1, 4, 1), entrant(2, 5, 2)]).unwrap();
        assert!(!graph[0].competitive());
        assert!(validate_picks(&graph, &[pick(2, 4), pick(3, 5)]).is_ok());
        assert!(validate_picks(&graph, &[pick(1, 4), pick(2, 4), pick(3, 5)]).is_err());
        assert!(validate_picks(&graph, &[pick(2, 4), pick(3, 6)]).is_err());
    }

    #[test]
    fn disconnected_and_cyclic_graphs_are_not_eligible() {
        let entries = vec![
            entrant(1, 3, 1),
            entrant(1, 4, 2),
            entrant(2, 5, 1),
            entrant(2, 6, 2),
        ];
        assert!(
            build_graph(
                vec![node(1, 1, None, None), node(2, 1, None, None)],
                entries.clone()
            )
            .is_none()
        );
        assert!(
            build_graph(
                vec![node(1, 1, Some(2), Some(1)), node(2, 2, Some(1), Some(1))],
                entries
            )
            .is_none()
        );
    }
}
