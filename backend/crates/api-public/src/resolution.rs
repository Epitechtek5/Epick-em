//! Résolution des pronostics et du Pick'em d'un tournoi.
//!
//! [`resolve_tournament`] recalcule **à partir de l'état** (matchs, étapes, classement) l'issue
//! et les points de chaque pronostic et de chaque réponse, puis n'écrit que ce qui change. La
//! rejouer ne compte donc jamais deux fois les mêmes points, et une correction de résultat —
//! saisie locale ou changement venu de start.gg — se répercute à la résolution suivante.
//!
//! api-internal appelle [`resolve_pending`] à intervalle régulier (`RESOLVE_INTERVAL_SECS`). Un
//! finished tournament remains eligible for recalculation: local and external results can
//! still be corrected after completion.

use crate::store::{
    Answer, AuthStore, AwardChanges, Cancellation, CancellationReason, Match, MatchGame,
    MatchParticipant, MatchResult, MatchStatus, NewCancellation, PickOutcome, Prediction,
    PredictionConfig, Question, QuestionKind, Resolved, Step, StepParticipantStatus, StepStatus,
    StoreError, Tournament, TournamentStatus,
};
use domain::pickem::{
    MatchScoring, MatchState, Score, score_boolean, score_duel_with, score_number, score_order,
    score_pick, score_ranking_weighted, score_set,
};
use serde_json::Value;
use std::collections::HashMap;
use uuid::Uuid;

/// Bilan de la résolution d'un tournoi.
#[derive(Debug, Clone, PartialEq)]
pub struct ResolutionReport {
    pub tournament_id: Uuid,
    pub predictions: usize,
    pub answers: usize,
    /// All current results are final; later corrections are still recalculated.
    pub settled: bool,
    pub changed: usize,
    /// IDs whose prediction/answer windows are currently closed.
    pub locked: Vec<Uuid>,
    /// Annulations créées par ce passage (jamais celles déjà enregistrées) : c'est à partir
    /// d'elles qu'on annonce une annulation, une seule fois.
    pub cancelled: Vec<Cancellation>,
    /// Récompenses attribuées ou révoquées par ce passage (jamais celles déjà à jour).
    pub awards: AwardChanges,
    /// Lignes d'historique écrites par ce passage : une par issue ou score changé, aucune
    /// quand le passage est rejoué.
    pub ledger: Vec<crate::store::LedgerEntry>,
}

/// État d'un match, vu par les pronostics : annulé (ou supprimé) → sans objet, terminé → rangs
/// et vainqueur, sinon en attente.
pub fn match_state(found: Option<&Match>, participants: &[MatchParticipant]) -> MatchState<Uuid> {
    let Some(found) = found else {
        return MatchState::Void;
    };
    match found.status {
        MatchStatus::Cancelled => MatchState::Void,
        MatchStatus::Finished => {
            let winners: Vec<Uuid> = participants
                .iter()
                .filter(|p| p.result == Some(MatchResult::Win))
                .map(|p| p.participant_id)
                .collect();
            MatchState::Finished {
                ranks: participants
                    .iter()
                    .map(|p| (p.participant_id, p.rank))
                    .collect(),
                winner: (winners.len() == 1).then(|| winners[0]),
            }
        }
        MatchStatus::Scheduled | MatchStatus::Ongoing => MatchState::Pending,
    }
}

/// Note un pronostic de match avec le barème de son étape et la ronde du match.
pub fn score_prediction(
    prediction: &Prediction,
    state: &MatchState<Uuid>,
    participants: &[MatchParticipant],
    scoring: &MatchScoring,
    round: Option<i32>,
) -> Score {
    match (&prediction.winner_id, &prediction.ranking) {
        (Some(winner), _) => {
            let actual = if let [first, second] = participants {
                let (winning, losing) = if first.participant_id == *winner {
                    (first, second)
                } else {
                    (second, first)
                };
                winning.games_won.zip(losing.games_won)
            } else {
                None
            };
            score_duel_with(
                scoring,
                round,
                winner,
                state,
                prediction
                    .score
                    .map(|score| (score.winner_games, score.loser_games)),
                actual,
            )
        }
        (None, Some(ranking)) => score_ranking_weighted(ranking, state, scoring.weight(round)),
        (None, None) => Score::VOID,
    }
}

/// Réglage effectif d'une étape : le sien, sinon celui du tournoi, sinon le barème historique.
pub fn effective_config(configs: &[PredictionConfig], step_id: Uuid) -> Option<&PredictionConfig> {
    configs
        .iter()
        .find(|c| c.step_id == Some(step_id))
        .or_else(|| configs.iter().find(|c| c.step_id.is_none()))
}

/// Ce que la résolution sait du tournoi.
pub struct TournamentFacts {
    pub tournament: Tournament,
    pub steps: Vec<Step>,
    /// Inscrits de chaque étape (participant, rang final, statut).
    pub step_participants: HashMap<Uuid, Vec<(Uuid, Option<i32>, StepParticipantStatus)>>,
    /// Points de chaque inscrit dans le tournoi.
    pub points: HashMap<Uuid, f64>,
    /// Matchs de toutes les étapes avec leurs participants.
    pub matches: Vec<(Match, Vec<MatchParticipant>)>,
    /// Parties enregistrées (tournoi local ; un tournoi importé n'en porte pas).
    pub games: Vec<MatchGame>,
}

/// Ce qui est établi pour une question.
#[derive(Debug, Clone, PartialEq)]
pub enum Truth {
    /// Inscrits gagnants (plusieurs en cas d'égalité).
    Participants(Vec<Uuid>),
    /// Choix gagnants (plusieurs en cas d'égalité), par clé d'option.
    Choices(Vec<String>),
    Number(f64),
    /// Classement du premier au dernier.
    Order(Vec<Uuid>),
    Boolean(bool),
}

/// État d'une question. Distingue une donnée **pas encore arrivée** (`Pending`) d'une donnée
/// **définitivement absente** (`Void`, avec son motif).
#[derive(Debug, Clone, PartialEq)]
pub enum Resolution {
    Pending,
    Void(CancellationReason),
    Known(Truth),
}

fn numeric(value: &Value) -> Option<f64> {
    value.as_f64()
}

/// Valeur numérique d'une statistique ; une équipe la porte sous `total`.
fn stat_number(stats: &Value, key: &str) -> Option<f64> {
    stats
        .get(key)
        .and_then(numeric)
        .or_else(|| stats.get("total")?.get(key).and_then(numeric))
}

fn stat_text(stats: &Value, key: &str) -> Option<String> {
    stats
        .get(key)
        .or_else(|| stats.get("total")?.get(key))?
        .as_str()
        .map(str::to_owned)
}

fn finished_matches(
    facts: &TournamentFacts,
) -> impl Iterator<Item = &(Match, Vec<MatchParticipant>)> {
    facts
        .matches
        .iter()
        .filter(|(m, _)| m.status == MatchStatus::Finished)
}

/// Valeurs d'une statistique `key` dans les matchs terminés, par participant.
fn stat_values<'a>(
    facts: &'a TournamentFacts,
    key: &'a str,
) -> impl Iterator<Item = (Uuid, f64)> + 'a {
    finished_matches(facts).flat_map(move |(_, participants)| {
        participants
            .iter()
            .filter_map(move |p| Some((p.participant_id, stat_number(&p.stats, key)?)))
    })
}

fn param_str<'a>(params: &'a Value, name: &str) -> Option<&'a str> {
    params.get(name)?.as_str()
}

fn unavailable() -> Resolution {
    Resolution::Void(CancellationReason::DataUnavailable)
}

/// Tranche une question à partir de l'état du tournoi.
pub fn resolve_question(question: &Question, facts: &TournamentFacts) -> Resolution {
    if facts.tournament.status == TournamentStatus::Cancelled {
        return Resolution::Void(CancellationReason::TournamentCancelled);
    }
    let over = facts.tournament.status == TournamentStatus::Finished;
    // Tant que le tournoi se joue, une donnée manquante peut encore arriver ; une fois terminé,
    // elle ne viendra plus.
    let later = || {
        if over {
            unavailable()
        } else {
            Resolution::Pending
        }
    };
    match question.kind {
        QuestionKind::TournamentWinner => {
            let last = facts.steps.iter().max_by_key(|s| s.position);
            let winners: Vec<Uuid> = last
                .filter(|s| s.status == StepStatus::Finished)
                .and_then(|s| facts.step_participants.get(&s.id))
                .map(|participants| {
                    participants
                        .iter()
                        .filter(|(_, rank, _)| *rank == Some(1))
                        .map(|(id, _, _)| *id)
                        .collect()
                })
                .unwrap_or_default();
            if winners.is_empty() {
                later()
            } else {
                Resolution::Known(Truth::Participants(winners))
            }
        }
        QuestionKind::TopScorer => {
            if !over {
                return Resolution::Pending;
            }
            let entries: Vec<(Uuid, f64)> = match param_str(&question.params, "stat") {
                Some(key) => {
                    let mut totals: HashMap<Uuid, f64> = HashMap::new();
                    for (id, value) in stat_values(facts, key) {
                        *totals.entry(id).or_default() += value;
                    }
                    totals.into_iter().collect()
                }
                None => facts.points.iter().map(|(k, v)| (*k, *v)).collect(),
            };
            // Sans aucun point marqué, il n'y a pas de meilleur marqueur.
            if entries.iter().any(|(_, p)| *p > 0.0) {
                Resolution::Known(Truth::Participants(domain::pickem::leaders(&entries)))
            } else {
                unavailable()
            }
        }
        QuestionKind::StepQualifiers => {
            let step =
                step_param(&question.params).and_then(|id| facts.steps.iter().find(|s| s.id == id));
            let Some(step) = step else {
                return Resolution::Void(CancellationReason::SubjectRemoved);
            };
            if step.status != StepStatus::Finished {
                return later();
            }
            let qualified = facts
                .step_participants
                .get(&step.id)
                .map(|participants| {
                    participants
                        .iter()
                        .filter(|(_, _, status)| *status == StepParticipantStatus::Qualified)
                        .map(|(id, _, _)| *id)
                        .collect()
                })
                .unwrap_or_default();
            Resolution::Known(Truth::Participants(qualified))
        }
        QuestionKind::MostPicked => {
            if !over {
                return Resolution::Pending;
            }
            let Some(key) = param_str(&question.params, "stat") else {
                return Resolution::Void(CancellationReason::SubjectRemoved);
            };
            let mut counts: HashMap<String, u64> = HashMap::new();
            let mut count = |value: Option<String>| {
                if let Some(value) = value {
                    *counts.entry(value).or_default() += 1;
                }
            };
            let games_of: std::collections::HashSet<Uuid> =
                facts.games.iter().map(|g| g.match_id).collect();
            for game in &facts.games {
                count(stat_text(&game.attributes, key));
                for p in &game.participants {
                    count(stat_text(&p.stats, key));
                }
            }
            for (found, participants) in finished_matches(facts) {
                if !games_of.contains(&found.id) {
                    for p in participants {
                        count(stat_text(&p.stats, key));
                    }
                }
            }
            let best = counts.values().copied().max();
            match best {
                None => unavailable(),
                Some(best) => {
                    let mut winners: Vec<String> = counts
                        .into_iter()
                        .filter(|(_, n)| *n == best)
                        .map(|(k, _)| k)
                        .collect();
                    winners.sort();
                    Resolution::Known(Truth::Choices(winners))
                }
            }
        }
        QuestionKind::Total => {
            if !over {
                return Resolution::Pending;
            }
            match param_str(&question.params, "metric") {
                Some("matches") => {
                    Resolution::Known(Truth::Number(finished_matches(facts).count() as f64))
                }
                Some("games") => {
                    if facts.games.is_empty() {
                        unavailable()
                    } else {
                        let finished = facts
                            .games
                            .iter()
                            .filter(|g| g.status == MatchStatus::Finished)
                            .count();
                        Resolution::Known(Truth::Number(finished as f64))
                    }
                }
                Some("stat") => {
                    let Some(key) = param_str(&question.params, "stat") else {
                        return Resolution::Void(CancellationReason::SubjectRemoved);
                    };
                    let mut seen = false;
                    let mut sum = 0.0;
                    for (_, value) in stat_values(facts, key) {
                        seen = true;
                        sum += value;
                    }
                    // A recorded statistic that adds up to zero is a real zero; no recorded
                    // value at all is missing data.
                    if seen {
                        Resolution::Known(Truth::Number(sum))
                    } else {
                        unavailable()
                    }
                }
                _ => Resolution::Void(CancellationReason::SubjectRemoved),
            }
        }
        QuestionKind::Ranking => {
            let size = question
                .params
                .get("size")
                .and_then(Value::as_u64)
                .and_then(|n| usize::try_from(n).ok())
                .unwrap_or(0);
            let last = facts.steps.iter().max_by_key(|s| s.position);
            let Some(last) = last.filter(|_| size >= 2) else {
                return Resolution::Void(CancellationReason::SubjectRemoved);
            };
            if last.status != StepStatus::Finished {
                return later();
            }
            let mut ranked: Vec<(i32, Uuid)> = facts
                .step_participants
                .get(&last.id)
                .map(|participants| {
                    participants
                        .iter()
                        .filter_map(|(id, rank, _)| Some((((*rank)?), *id)))
                        .collect()
                })
                .unwrap_or_default();
            ranked.sort();
            // Each of the first `size` places needs exactly one participant: a tie inside the
            // asked places leaves the order undefined.
            let exact = (1..=size).all(|place| {
                let place = i32::try_from(place).unwrap_or(i32::MAX);
                ranked.iter().filter(|(rank, _)| *rank == place).count() == 1
            });
            if exact {
                Resolution::Known(Truth::Order(
                    ranked.into_iter().take(size).map(|(_, id)| id).collect(),
                ))
            } else {
                unavailable()
            }
        }
        QuestionKind::YesNo => {
            if !over {
                return Resolution::Pending;
            }
            match param_str(&question.params, "predicate") {
                Some("decider_game") => {
                    let series: Vec<_> = finished_matches(facts)
                        .filter(|(m, ps)| m.best_of > 1 && ps.iter().all(|p| p.games_won.is_some()))
                        .collect();
                    if series.is_empty() {
                        unavailable()
                    } else {
                        Resolution::Known(Truth::Boolean(series.iter().any(|(m, ps)| {
                            ps.iter().filter_map(|p| p.games_won).sum::<i32>() == m.best_of
                        })))
                    }
                }
                Some("stat_threshold") => {
                    let key = param_str(&question.params, "stat");
                    let at_least = question.params.get("at_least").and_then(Value::as_f64);
                    let (Some(key), Some(at_least)) = (key, at_least) else {
                        return Resolution::Void(CancellationReason::SubjectRemoved);
                    };
                    let values: Vec<f64> = stat_values(facts, key).map(|(_, v)| v).collect();
                    if values.is_empty() {
                        unavailable()
                    } else {
                        Resolution::Known(Truth::Boolean(values.iter().any(|v| *v >= at_least)))
                    }
                }
                _ => Resolution::Void(CancellationReason::SubjectRemoved),
            }
        }
    }
}

/// Bonnes réponses à une question à choix d'inscrits : `None` tant qu'elle n'est pas tranchée,
/// une liste vide si elle ne peut pas l'être, et le nombre de réponses attendues.
pub fn question_answers(
    question: &Question,
    facts: &TournamentFacts,
) -> (Option<Vec<Uuid>>, usize) {
    let expected = match question.kind {
        QuestionKind::StepQualifiers => step_param(&question.params)
            .and_then(|id| facts.steps.iter().find(|s| s.id == id))
            .map_or(1, expected_qualifiers),
        _ => 1,
    };
    let answers = match resolve_question(question, facts) {
        Resolution::Pending => None,
        Resolution::Void(_) => Some(Vec::new()),
        Resolution::Known(Truth::Participants(ids)) | Resolution::Known(Truth::Order(ids)) => {
            Some(ids)
        }
        Resolution::Known(_) => None,
    };
    (answers, expected)
}

/// Qualifiés attendus d'une étape : `advance_per_group` dans chaque groupe.
pub fn expected_qualifiers(step: &Step) -> usize {
    usize::try_from(step.advance_per_group.max(0) * step.group_count.max(0)).unwrap_or(0)
}

/// Étape visée par une question `step_qualifiers` (`params.step_id`).
pub fn step_param(params: &Value) -> Option<Uuid> {
    params.get("step_id")?.as_str()?.parse().ok()
}

/// Inscrit choisi dans une réponse à choix unique (`{"participant_id": …}`).
pub fn answer_pick(answer: &Value) -> Option<Uuid> {
    answer.get("participant_id")?.as_str()?.parse().ok()
}

/// Inscrits choisis dans une réponse à choix multiple (`{"participant_ids": […]}`).
pub fn answer_set(answer: &Value) -> Option<Vec<Uuid>> {
    answer
        .get("participant_ids")?
        .as_array()?
        .iter()
        .map(|v| v.as_str().and_then(|s| s.parse().ok()))
        .collect()
}

/// Choix d'une réponse à une question à options (`{"choice": "…"}`).
pub fn answer_choice(answer: &Value) -> Option<String> {
    answer.get("choice")?.as_str().map(str::to_owned)
}

/// Valeur d'une réponse numérique (`{"value": 12}`) ; un booléen n'en est pas une.
pub fn answer_number(answer: &Value) -> Option<f64> {
    answer.get("value").filter(|v| v.is_number())?.as_f64()
}

/// Valeur d'une réponse oui/non (`{"value": true}`).
pub fn answer_bool(answer: &Value) -> Option<bool> {
    answer.get("value")?.as_bool()
}

/// Note une réponse de Pick'em.
pub fn score_answer(answer: &Answer, question: &Question, facts: &TournamentFacts) -> Score {
    score_resolved(answer, question, &resolve_question(question, facts), facts)
}

/// Note une réponse d'après l'état déjà calculé de sa question.
pub fn score_resolved(
    answer: &Answer,
    question: &Question,
    resolution: &Resolution,
    facts: &TournamentFacts,
) -> Score {
    let truth = match resolution {
        Resolution::Pending => return Score::PENDING,
        Resolution::Void(_) => return Score::VOID,
        Resolution::Known(truth) => truth,
    };
    let points = f64::from(question.points);
    match (question.kind, truth) {
        (
            QuestionKind::TournamentWinner | QuestionKind::TopScorer,
            Truth::Participants(winners),
        ) => match answer_pick(&answer.answer) {
            Some(pick) => score_pick(&pick, Some(winners), points),
            None => Score::VOID,
        },
        (QuestionKind::StepQualifiers, Truth::Participants(qualified)) => {
            let expected = step_param(&question.params)
                .and_then(|id| facts.steps.iter().find(|s| s.id == id))
                .map_or(1, expected_qualifiers);
            match answer_set(&answer.answer) {
                Some(picks) => score_set(&picks, Some(qualified), expected, points),
                None => Score::VOID,
            }
        }
        (QuestionKind::MostPicked, Truth::Choices(winners)) => {
            match answer_choice(&answer.answer) {
                Some(choice) => score_pick(&choice, Some(winners), points),
                None => Score::VOID,
            }
        }
        (QuestionKind::Total, Truth::Number(actual)) => match answer_number(&answer.answer) {
            Some(value) => score_number(value, Some(*actual), points),
            None => Score::VOID,
        },
        (QuestionKind::Ranking, Truth::Order(order)) => match answer_set(&answer.answer) {
            Some(picks) => score_order(&picks, Some(order), points),
            None => Score::VOID,
        },
        (QuestionKind::YesNo, Truth::Boolean(actual)) => match answer_bool(&answer.answer) {
            Some(value) => score_boolean(value, Some(*actual), points),
            None => Score::VOID,
        },
        _ => Score::VOID,
    }
}

pub(crate) async fn facts(
    store: &dyn AuthStore,
    tournament: Tournament,
) -> Result<TournamentFacts, StoreError> {
    let steps = store.list_steps(tournament.id).await?;
    let mut step_participants = HashMap::new();
    let mut matches = Vec::new();
    let mut games = Vec::new();
    for step in &steps {
        let participants = store
            .list_step_participants(step.id)
            .await?
            .into_iter()
            .map(|p| (p.participant_id, p.final_rank, p.status))
            .collect();
        step_participants.insert(step.id, participants);
        let mut by_match: HashMap<Uuid, Vec<MatchParticipant>> = HashMap::new();
        for participant in store.list_step_match_participants(step.id).await? {
            by_match
                .entry(participant.match_id)
                .or_default()
                .push(participant);
        }
        for found in store.list_matches(step.id, None, None).await? {
            let entries = by_match.remove(&found.id).unwrap_or_default();
            matches.push((found, entries));
        }
        games.extend(store.list_step_match_games(step.id).await?);
    }
    let points = store.participant_points(tournament.id).await?;
    Ok(TournamentFacts {
        tournament,
        steps,
        step_participants,
        points,
        matches,
        games,
    })
}

fn resolved(id: Uuid, score: Score) -> Resolved {
    Resolved {
        id,
        outcome: PickOutcome::from(score.outcome),
        points: score.points,
    }
}

/// Résout les pronostics et les réponses du tournoi ; `None` s'il n'existe plus.
pub async fn resolve_tournament(
    store: &dyn AuthStore,
    tournament_id: Uuid,
) -> Result<Option<ResolutionReport>, StoreError> {
    let Some(tournament) = store.find_tournament(tournament_id).await? else {
        return Ok(None);
    };
    let pickem = store.pickem();
    let predictions = pickem.list_tournament_predictions(tournament_id).await?;
    let answers = pickem.list_tournament_answers(tournament_id).await?;
    let questions: HashMap<Uuid, Question> = pickem
        .list_questions(tournament_id)
        .await?
        .into_iter()
        .map(|q| (q.id, q))
        .collect();
    let imported = store.imports().summary(tournament_id).await.is_some();
    // Local corrections replace several matches and standings atomically. Resolve
    // from one coherent snapshot and reject publication if it has since changed.
    let snapshot = if imported {
        None
    } else {
        Some(store.competition_snapshot(tournament_id).await?)
    };
    let revision = snapshot.as_ref().map(|s| s.revision()).transpose()?;
    let projection = snapshot.map(crate::store::MemoryStore::from_competition);
    let source: &dyn AuthStore = projection.as_ref().map_or(store, |s| s as &dyn AuthStore);
    let tournament = source
        .find_tournament(tournament_id)
        .await?
        .unwrap_or(tournament);
    let facts = facts(source, tournament).await?;

    // Matchs et participants de toutes les étapes, déjà lus avec les faits du tournoi.
    let mut matches: HashMap<Uuid, Match> = HashMap::new();
    let mut participants: HashMap<Uuid, Vec<MatchParticipant>> = HashMap::new();
    if !predictions.is_empty() {
        for (found, entries) in &facts.matches {
            matches.insert(found.id, found.clone());
            participants.insert(found.id, entries.clone());
        }
    }
    let configs = pickem.list_prediction_configs(tournament_id).await?;
    let default_scoring = MatchScoring::default();

    let mut all_final = true;
    let resolved_predictions: Vec<Resolved> = predictions
        .iter()
        .map(|prediction| {
            let entries = participants
                .get(&prediction.match_id)
                .map(Vec::as_slice)
                .unwrap_or_default();
            let found = matches.get(&prediction.match_id);
            let scoring = found
                .and_then(|m| effective_config(&configs, m.step_id))
                .map(PredictionConfig::scoring);
            let state = match_state(found, entries);
            let score = score_prediction(
                prediction,
                &state,
                entries,
                scoring.as_ref().unwrap_or(&default_scoring),
                found.and_then(|m| m.round),
            );
            all_final &= score.outcome.is_final();
            resolved(prediction.id, score)
        })
        .collect();
    // Chaque question n'est tranchée qu'une fois par passage.
    let resolutions: HashMap<Uuid, Resolution> = questions
        .values()
        .map(|q| (q.id, resolve_question(q, &facts)))
        .collect();
    let resolved_answers: Vec<Resolved> = answers
        .iter()
        .filter_map(|answer| {
            let question = questions.get(&answer.question_id)?;
            let resolution = resolutions.get(&question.id)?;
            let score = score_resolved(answer, question, resolution, &facts);
            all_final &= score.outcome.is_final();
            Some(resolved(answer.id, score))
        })
        .collect();
    let voided: Vec<NewCancellation> = resolutions
        .iter()
        .filter_map(|(id, resolution)| match resolution {
            Resolution::Void(reason) => Some(NewCancellation {
                question_id: *id,
                tournament_id,
                reason: *reason,
                user_ids: {
                    let mut users: Vec<Uuid> = answers
                        .iter()
                        .filter(|a| a.question_id == *id)
                        .map(|a| a.user_id)
                        .collect();
                    users.sort_unstable();
                    users
                },
            }),
            _ => None,
        })
        .collect();
    // Une question sans réponse n'empêche pas de régler le tournoi : il n'y a rien à noter.

    let over = matches!(
        facts.tournament.status,
        TournamentStatus::Finished | TournamentStatus::Cancelled
    );
    let settled = over && all_final && !imported;
    // Issues courantes, dans l'ordre où elles se tranchent, pour les récompenses.
    let answer_outcomes: HashMap<Uuid, &Resolved> =
        resolved_answers.iter().map(|r| (r.id, r)).collect();
    let picks: Vec<crate::awards::Pick> = predictions
        .iter()
        .zip(&resolved_predictions)
        .map(|(prediction, resolved)| {
            // Clé qu'une correction ne change pas : heure prévue, sinon création du match, puis
            // étape, ronde et numéro (un résultat corrigé réécrit la fin, jamais cette clé).
            let at = matches.get(&prediction.match_id).map(|m| {
                let position = facts
                    .steps
                    .iter()
                    .find(|s| s.id == m.step_id)
                    .map_or(0, |s| s.position);
                format!(
                    "{}|{position:05}|{:05}|{:05}",
                    m.scheduled_at.as_deref().unwrap_or(&m.created_at),
                    m.round.unwrap_or(0),
                    m.number.unwrap_or(0)
                )
            });
            crate::awards::Pick {
                user_id: prediction.user_id,
                order: (
                    at.unwrap_or_else(|| prediction.created_at.clone()),
                    prediction.id,
                ),
                outcome: resolved.outcome,
                points: resolved.points,
            }
        })
        .chain(answers.iter().filter_map(|answer| {
            let resolved = answer_outcomes.get(&answer.id)?;
            let question = questions.get(&answer.question_id)?;
            Some(crate::awards::Pick {
                user_id: answer.user_id,
                order: (question.locks_at.clone(), answer.id),
                outcome: resolved.outcome,
                points: resolved.points,
            })
        }))
        .collect();
    let changed = resolved_predictions
        .iter()
        .zip(&predictions)
        .filter(|(r, p)| r.outcome != p.outcome || r.points != p.points)
        .count()
        + resolved_answers
            .iter()
            .filter(|r| {
                answers
                    .iter()
                    .any(|a| a.id == r.id && (a.outcome != r.outcome || a.points != r.points))
            })
            .count();
    let now = crate::store::now_rfc3339();
    let mut locked: Vec<Uuid> = matches
        .values()
        .filter(|m| crate::predictions::is_locked(m, &facts.tournament, &now))
        .map(|m| m.id)
        .chain(
            questions
                .values()
                .filter(|q| q.locks_at <= now || over)
                .map(|q| q.id),
        )
        .collect();
    for match_id in matches.keys() {
        if store.match_prediction_locked(*match_id).await? {
            locked.push(*match_id);
        }
    }
    if store.tournament_pickem_locked(tournament_id).await? {
        locked.extend(questions.keys().copied());
    }
    locked.sort_unstable();
    locked.dedup();
    let mut report = ResolutionReport {
        tournament_id,
        predictions: resolved_predictions.len(),
        answers: resolved_answers.len(),
        settled,
        changed,
        locked,
        cancelled: Vec::new(),
        awards: AwardChanges::default(),
        ledger: Vec::new(),
    };
    report.ledger = if let Some(revision) = revision {
        store
            .commit_competition_resolution(
                tournament_id,
                revision,
                resolved_predictions,
                resolved_answers,
                settled,
            )
            .await?
    } else {
        pickem
            .save_resolution(
                tournament_id,
                resolved_predictions,
                resolved_answers,
                settled,
                None,
            )
            .await?
    };
    // Après l'écriture des issues : rejouer ne recrée aucune annulation déjà enregistrée.
    report.cancelled = pickem.sync_cancellations(tournament_id, voided).await?;
    report.awards = store
        .spectator()
        .sync_awards(
            tournament_id,
            crate::awards::earned(tournament_id, &picks, over && all_final),
        )
        .await?;
    Ok(Some(report))
}

/// Résout jusqu'à `limit` tournois non réglés, les moins récemment résolus d'abord. Une erreur
/// sur un tournoi n'empêche pas de traiter les suivants.
pub async fn resolve_pending(
    store: &dyn AuthStore,
    limit: i64,
) -> Result<Vec<Result<ResolutionReport, (Uuid, StoreError)>>, StoreError> {
    let mut reports = Vec::new();
    for tournament_id in store.pickem().tournaments_to_resolve(limit).await? {
        match resolve_tournament(store, tournament_id).await {
            Ok(Some(report)) => reports.push(Ok(report)),
            Ok(None) => {}
            Err(err) => reports.push(Err((tournament_id, err))),
        }
    }
    Ok(reports)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn a_match(status: MatchStatus) -> Match {
        Match {
            id: Uuid::nil(),
            game_id: Uuid::nil(),
            step_id: Uuid::nil(),
            group_id: None,
            round: None,
            bracket: None,
            next_match_id: None,
            number: None,
            next_slot: None,
            loser_next_match_id: None,
            loser_next_slot: None,
            best_of: 1,
            scheduled_at: None,
            started_at: None,
            ended_at: None,
            status,
            created_at: String::new(),
            updated_at: String::new(),
        }
    }

    fn participant(id: Uuid, rank: i32, result: MatchResult) -> MatchParticipant {
        MatchParticipant {
            match_id: Uuid::nil(),
            slot: None,
            games_won: None,
            participant_id: id,
            stats: Value::Null,
            points: 0.0,
            rank: Some(rank),
            result: Some(result),
        }
    }

    #[test]
    fn match_states() {
        let (a, b) = (Uuid::new_v4(), Uuid::new_v4());
        let parts = [
            participant(a, 1, MatchResult::Win),
            participant(b, 2, MatchResult::Loss),
        ];
        assert_eq!(match_state(None, &parts), MatchState::Void);
        assert_eq!(
            match_state(Some(&a_match(MatchStatus::Cancelled)), &parts),
            MatchState::Void
        );
        assert_eq!(
            match_state(Some(&a_match(MatchStatus::Ongoing)), &parts),
            MatchState::Pending
        );
        assert_eq!(
            match_state(Some(&a_match(MatchStatus::Finished)), &parts),
            MatchState::Finished {
                ranks: vec![(a, Some(1)), (b, Some(2))],
                winner: Some(a)
            }
        );
        let draw = [
            participant(a, 1, MatchResult::Draw),
            participant(b, 1, MatchResult::Draw),
        ];
        assert!(matches!(
            match_state(Some(&a_match(MatchStatus::Finished)), &draw),
            MatchState::Finished { winner: None, .. }
        ));
    }

    #[test]
    fn answers_are_parsed_leniently() {
        let id = Uuid::new_v4();
        assert_eq!(
            answer_pick(&serde_json::json!({"participant_id": id.to_string()})),
            Some(id)
        );
        assert_eq!(answer_pick(&serde_json::json!({"participant_id": 3})), None);
        assert_eq!(
            answer_set(&serde_json::json!({"participant_ids": [id.to_string()]})),
            Some(vec![id])
        );
        assert_eq!(
            answer_set(&serde_json::json!({"participant_ids": ["x"]})),
            None
        );
    }

    use crate::store::{MatchGameParticipant, StepRules, TournamentSettings};
    use serde_json::json;

    fn tournament(status: TournamentStatus) -> Tournament {
        use crate::store::{ParticipantType, TeamScoringMode};
        Tournament {
            picture_url: None,
            id: Uuid::nil(),
            game_id: Uuid::nil(),
            name: "T".into(),
            description: None,
            start_date: String::new(),
            end_date: String::new(),
            registration_open_at: None,
            registration_close_at: None,
            participant_type: ParticipantType::Solo,
            max_participants: 8,
            team_scoring_mode: TeamScoringMode::None,
            team_scoring_n: None,
            settings: TournamentSettings::solo(),
            status,
            owner_id: None,
            is_template: false,
            check_in_settled_at: None,
            created_at: String::new(),
            updated_at: String::new(),
        }
    }

    fn step(status: StepStatus) -> Step {
        Step {
            id: Uuid::new_v4(),
            tournament_id: Uuid::nil(),
            position: 1,
            format: crate::store::StepFormat::Pool,
            match_type: crate::store::MatchType::Ffa,
            group_count: 1,
            group_size: 4,
            matches_per_group: 1,
            advance_per_group: 1,
            tiebreak: json!([]),
            rules: StepRules::default(),
            status,
            created_at: String::new(),
            updated_at: String::new(),
        }
    }

    fn facts_of(status: TournamentStatus, steps: Vec<Step>) -> TournamentFacts {
        TournamentFacts {
            tournament: tournament(status),
            steps,
            step_participants: HashMap::new(),
            points: HashMap::new(),
            matches: Vec::new(),
            games: Vec::new(),
        }
    }

    fn question(kind: QuestionKind, params: Value) -> Question {
        Question {
            id: Uuid::new_v4(),
            tournament_id: Uuid::nil(),
            kind,
            params,
            points: 10,
            opens_at: String::new(),
            locks_at: String::new(),
            created_at: String::new(),
        }
    }

    fn answer(value: Value) -> Answer {
        Answer {
            id: Uuid::new_v4(),
            question_id: Uuid::nil(),
            tournament_id: Uuid::nil(),
            user_id: Uuid::nil(),
            answer: value,
            outcome: PickOutcome::Pending,
            points: 0.0,
            created_at: String::new(),
            updated_at: String::new(),
        }
    }

    fn game(status: MatchStatus, attributes: Value) -> MatchGame {
        MatchGame {
            id: Uuid::new_v4(),
            match_id: Uuid::new_v4(),
            number: 1,
            status,
            attributes,
            started_at: None,
            ended_at: None,
            created_at: String::new(),
            updated_at: String::new(),
            participants: vec![MatchGameParticipant {
                participant_id: Uuid::new_v4(),
                stats: json!({}),
                points: 0.0,
                rank: None,
                result: None,
            }],
        }
    }

    const ALL: [QuestionKind; 7] = [
        QuestionKind::TournamentWinner,
        QuestionKind::TopScorer,
        QuestionKind::StepQualifiers,
        QuestionKind::MostPicked,
        QuestionKind::Total,
        QuestionKind::Ranking,
        QuestionKind::YesNo,
    ];

    fn unavailable_reason() -> Resolution {
        Resolution::Void(CancellationReason::DataUnavailable)
    }

    fn removed() -> Resolution {
        Resolution::Void(CancellationReason::SubjectRemoved)
    }

    #[test]
    fn a_cancelled_tournament_cancels_every_family() {
        let facts = facts_of(TournamentStatus::Cancelled, Vec::new());
        for kind in ALL {
            assert_eq!(
                resolve_question(&question(kind, json!({})), &facts),
                Resolution::Void(CancellationReason::TournamentCancelled),
                "{kind:?}"
            );
        }
    }

    #[test]
    fn missing_data_waits_while_the_tournament_is_played() {
        let open = step(StepStatus::Ongoing);
        let facts = facts_of(TournamentStatus::Ongoing, vec![open.clone()]);
        for (kind, params) in [
            (QuestionKind::TournamentWinner, json!({})),
            (QuestionKind::TopScorer, json!({})),
            (QuestionKind::StepQualifiers, json!({ "step_id": open.id })),
            (QuestionKind::MostPicked, json!({ "stat": "character" })),
            (QuestionKind::Total, json!({ "metric": "matches" })),
            (QuestionKind::Ranking, json!({ "size": 2 })),
            (QuestionKind::YesNo, json!({ "predicate": "decider_game" })),
        ] {
            let q = question(kind, params);
            assert_eq!(
                resolve_question(&q, &facts),
                Resolution::Pending,
                "{kind:?}"
            );
            assert_eq!(question_answers(&q, &facts).0, None);
        }
    }

    #[test]
    fn a_finished_tournament_without_the_fact_or_the_subject_is_void() {
        let unfinished = step(StepStatus::Ongoing);
        let facts = facts_of(TournamentStatus::Finished, vec![unfinished.clone()]);
        for (kind, params, expected) in [
            (
                QuestionKind::TournamentWinner,
                json!({}),
                unavailable_reason(),
            ),
            (QuestionKind::TopScorer, json!({}), unavailable_reason()),
            (
                QuestionKind::TopScorer,
                json!({ "stat": "kills" }),
                unavailable_reason(),
            ),
            (
                QuestionKind::StepQualifiers,
                json!({ "step_id": unfinished.id }),
                unavailable_reason(),
            ),
            (
                QuestionKind::StepQualifiers,
                json!({ "step_id": Uuid::new_v4() }),
                removed(),
            ),
            (QuestionKind::StepQualifiers, json!({}), removed()),
            (QuestionKind::MostPicked, json!({}), removed()),
            (
                QuestionKind::MostPicked,
                json!({ "stat": "character" }),
                unavailable_reason(),
            ),
            (QuestionKind::Total, json!({}), removed()),
            (
                QuestionKind::Total,
                json!({ "metric": "elsewhere" }),
                removed(),
            ),
            (
                QuestionKind::Total,
                json!({ "metric": "games" }),
                unavailable_reason(),
            ),
            (QuestionKind::Total, json!({ "metric": "stat" }), removed()),
            (
                QuestionKind::Total,
                json!({ "metric": "stat", "stat": "kills" }),
                unavailable_reason(),
            ),
            (QuestionKind::Ranking, json!({ "size": 1 }), removed()),
            (
                QuestionKind::Ranking,
                json!({ "size": 2 }),
                unavailable_reason(),
            ),
            (QuestionKind::YesNo, json!({}), removed()),
            (
                QuestionKind::YesNo,
                json!({ "predicate": "decider_game" }),
                unavailable_reason(),
            ),
            (
                QuestionKind::YesNo,
                json!({ "predicate": "stat_threshold", "stat": "kills" }),
                removed(),
            ),
            (
                QuestionKind::YesNo,
                json!({ "predicate": "stat_threshold", "stat": "kills", "at_least": 1 }),
                unavailable_reason(),
            ),
        ] {
            let q = question(kind, params.clone());
            assert_eq!(resolve_question(&q, &facts), expected, "{kind:?} {params}");
        }
        // Without any step, a ranking has no subject left.
        let empty = facts_of(TournamentStatus::Finished, Vec::new());
        assert_eq!(
            resolve_question(
                &question(QuestionKind::Ranking, json!({ "size": 2 })),
                &empty
            ),
            removed()
        );
        assert_eq!(
            question_answers(&question(QuestionKind::TournamentWinner, json!({})), &empty).0,
            Some(Vec::new())
        );
    }

    #[test]
    fn games_matches_and_ties_are_counted_from_the_recorded_data() {
        let last = step(StepStatus::Finished);
        let mut facts = facts_of(TournamentStatus::Finished, vec![last.clone()]);
        facts.games = vec![
            game(MatchStatus::Finished, json!({ "map": "bind" })),
            game(MatchStatus::Cancelled, json!({ "map": "ascent" })),
        ];
        assert_eq!(
            resolve_question(
                &question(QuestionKind::Total, json!({ "metric": "games" })),
                &facts
            ),
            Resolution::Known(Truth::Number(1.0))
        );
        // A match played without game records still counts its participants' selections.
        let (a, b) = (Uuid::new_v4(), Uuid::new_v4());
        let mut first = participant(a, 1, MatchResult::Win);
        first.stats = json!({ "character": "jett" });
        let mut second = participant(b, 2, MatchResult::Loss);
        second.stats = json!({ "total": { "character": "jett" } });
        facts
            .matches
            .push((a_match(MatchStatus::Finished), vec![first, second]));
        assert_eq!(
            resolve_question(
                &question(QuestionKind::MostPicked, json!({ "stat": "character" })),
                &facts
            ),
            Resolution::Known(Truth::Choices(vec!["jett".into()]))
        );
        // Two participants tied on the first place: the asked order is undefined.
        facts.step_participants.insert(
            last.id,
            vec![
                (a, Some(1), StepParticipantStatus::In),
                (b, Some(1), StepParticipantStatus::In),
            ],
        );
        assert_eq!(
            resolve_question(
                &question(QuestionKind::Ranking, json!({ "size": 2 })),
                &facts
            ),
            unavailable_reason()
        );
    }

    #[test]
    fn malformed_or_mismatched_answers_score_nothing() {
        let id = Uuid::new_v4();
        let facts = facts_of(TournamentStatus::Finished, Vec::new());
        let known = |truth| Resolution::Known(truth);
        for (kind, truth, bad) in [
            (
                QuestionKind::TournamentWinner,
                Truth::Participants(vec![id]),
                json!({ "participant_id": 1 }),
            ),
            (
                QuestionKind::StepQualifiers,
                Truth::Participants(vec![id]),
                json!({ "participant_id": id }),
            ),
            (
                QuestionKind::MostPicked,
                Truth::Choices(vec!["jett".into()]),
                json!({ "choice": 3 }),
            ),
            (
                QuestionKind::Total,
                Truth::Number(0.0),
                json!({ "value": true }),
            ),
            (
                QuestionKind::Ranking,
                Truth::Order(vec![id]),
                json!({ "participant_ids": "x" }),
            ),
            (
                QuestionKind::YesNo,
                Truth::Boolean(true),
                json!({ "value": 1 }),
            ),
            (
                QuestionKind::YesNo,
                Truth::Number(1.0),
                json!({ "value": true }),
            ),
        ] {
            let score = score_resolved(
                &answer(bad),
                &question(kind, json!({})),
                &known(truth),
                &facts,
            );
            assert_eq!(score, Score::VOID, "{kind:?}");
        }
        let pending = score_answer(
            &answer(json!({ "value": 3 })),
            &question(QuestionKind::Total, json!({ "metric": "matches" })),
            &facts_of(TournamentStatus::Ongoing, Vec::new()),
        );
        assert_eq!(pending, Score::PENDING);
    }

    #[test]
    fn a_prediction_without_choice_or_with_many_participants() {
        let prediction = Prediction {
            id: Uuid::nil(),
            user_id: Uuid::nil(),
            tournament_id: Uuid::nil(),
            match_id: Uuid::nil(),
            bracket_step_id: None,
            winner_id: None,
            ranking: None,
            score: None,
            outcome: PickOutcome::Pending,
            points: 0.0,
            created_at: String::new(),
            updated_at: String::new(),
        };
        let scoring = MatchScoring::default();
        assert_eq!(
            score_prediction(&prediction, &MatchState::Pending, &[], &scoring, None),
            Score::VOID
        );
        // A duel prediction on a three-way match has no exact score to compare.
        let (a, b, c) = (Uuid::new_v4(), Uuid::new_v4(), Uuid::new_v4());
        let three = [
            participant(a, 1, MatchResult::Win),
            participant(b, 2, MatchResult::Loss),
            participant(c, 3, MatchResult::Loss),
        ];
        let winner = Prediction {
            winner_id: Some(a),
            score: Some(crate::store::DuelScore {
                winner_games: 2,
                loser_games: 0,
            }),
            ..prediction
        };
        let state = match_state(Some(&a_match(MatchStatus::Finished)), &three);
        assert_eq!(
            score_prediction(&winner, &state, &three, &scoring, Some(1)).points,
            10.0
        );
    }
}
