//! Tableau de bord en direct d'un tournoi (affichage plein écran en LAN) : un instantané qui fait
//! autorité, à relire après chaque invalidation temps réel ou reconnexion.
//!
//! Il réunit ce que les écrans de compétition et d'audience affichent ensemble : étapes avec
//! leurs classements par groupe et tous leurs matchs (le tableau se reconstruit avec
//! `next_match_id`), fil borné des matchs en cours, à venir et derniers résultats, classements des spectateurs (général, tournoi et, pour un membre, un
//! groupe privé), répartition agrégée des pronostics une fois les matchs fermés et statistiques
//! par question de Pick'em. Aucun choix nommé n'en sort.
//!
//! Statistiques d'une question : `answers` compte toutes les réponses ; `pending`, `correct`,
//! `partial`, `incorrect` et `void` les répartissent par issue. Le taux de réussite rapporte les
//! réponses justes (`correct`) aux réponses tranchées (`correct + partial + incorrect`) : une
//! réponse partielle compte au dénominateur, pas au numérateur ; `pending` et `void` n'y entrent
//! pas. Sans réponse tranchée, le taux est `null` : « aucune réponse » (`answers = 0`) se
//! distingue ainsi de « aucune réponse juste » (`success_rate = 0`).

use crate::auth::{AppState, Claims};
use crate::error::{ApiError, ErrorResponse};
use crate::groups::member_group;
use crate::matches::{MatchDetail, load_details};
use crate::pickem::locked_for;
use crate::predictions::{LeaderboardRow, leaderboard_rows, locked};
use crate::resolution::{Resolution, facts, resolve_question};
use crate::steps::{GroupRanking, group_rankings, steps_of};
use crate::store::{
    Answer, CancellationReason, LeaderboardFilter, MatchStatus, PickOutcome, QuestionKind, Step,
    TournamentStatus, now_rfc3339,
};
use crate::tournaments::visible_tournament;
use actix_web::{HttpResponse, get, web};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use utoipa::{IntoParams, ToSchema};
use utoipa_actix_web::service_config::ServiceConfig;
use uuid::Uuid;

const DEFAULT_LIMIT: i64 = 10;
const MAX_LIMIT: i64 = 100;

/// Route du tableau de bord, avec sa documentation OpenAPI.
pub fn routes(cfg: &mut ServiceConfig) {
    cfg.service(dashboard);
}

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
struct DashboardQuery {
    /// Ajoute le classement de ce groupe privé (réservé à ses membres, sinon `404`).
    group_id: Option<Uuid>,
    /// Nombre de matchs à venir, de derniers résultats et de lignes par classement (1 à 100,
    /// 10 par défaut).
    limit: Option<i64>,
}

#[derive(Serialize, ToSchema)]
struct DashboardTournament {
    id: Uuid,
    name: String,
    status: TournamentStatus,
}

/// Une étape, le classement de chacun de ses groupes et tous ses matchs.
#[derive(Serialize, ToSchema)]
struct DashboardStep {
    #[serde(flatten)]
    #[schema(inline)]
    step: Step,
    groups: Vec<GroupRanking>,
    /// Tous les matchs de l'étape, par groupe, ronde et numéro, sans limite : de quoi
    /// reconstruire le tableau (`next_match_id`) ou la liste par ronde.
    matches: Vec<MatchDetail>,
}

/// Vues bornées par `limit` des matchs, pour le fil du direct.
#[derive(Serialize, ToSchema)]
struct DashboardMatches {
    /// Matchs en cours.
    current: Vec<MatchDetail>,
    /// Prochains matchs, par heure prévue (les matchs sans heure à la fin), puis étape, ronde et
    /// numéro.
    upcoming: Vec<MatchDetail>,
    /// Derniers résultats, du plus récent au plus ancien.
    finished: Vec<MatchDetail>,
}

/// Répartition agrégée des pronostics d'un match fermé.
#[derive(Serialize, ToSchema)]
struct PickSplit {
    match_id: Uuid,
    /// Nombre de pronostics.
    count: usize,
    /// Pronostics par vainqueur choisi (duel) ou par premier du classement (FFA).
    #[schema(value_type = Object)]
    distribution: BTreeMap<Uuid, usize>,
}

#[derive(Serialize, ToSchema)]
struct DashboardLeaderboards {
    overall: Vec<LeaderboardRow>,
    tournament: Vec<LeaderboardRow>,
    /// Classement du groupe demandé sur ce tournoi ; absent sans `group_id`.
    group: Option<Vec<LeaderboardRow>>,
}

/// État d'une question pour l'audience.
#[derive(Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
enum QuestionState {
    /// Pas encore ouverte aux réponses.
    Upcoming,
    /// Les réponses sont encore admises.
    Open,
    /// Fermée ; la donnée attendue n'est pas encore connue.
    Pending,
    /// Fermée et tranchée, même sans aucune réponse.
    Resolved,
    /// Annulée : la donnée n'arrivera plus.
    Cancelled,
}

/// Statistiques d'audience d'une question de Pick'em.
#[derive(Serialize, ToSchema)]
struct QuestionStats {
    question_id: Uuid,
    kind: QuestionKind,
    #[schema(value_type = Object)]
    params: Value,
    points: i32,
    locks_at: String,
    state: QuestionState,
    cancellation_reason: Option<CancellationReason>,
    /// Toutes les réponses.
    answers: usize,
    pending: usize,
    correct: usize,
    partial: usize,
    incorrect: usize,
    void: usize,
    /// `correct / (correct + partial + incorrect)`, de 0 à 1 ; `null` sans réponse tranchée.
    success_rate: Option<f64>,
    /// Réponses par choix, une fois la question fermée (vide avant) : inscrit, choix, nombre ou
    /// oui/non ; une réponse à plusieurs inscrits compte pour chacun d'eux.
    #[schema(value_type = Object)]
    split: BTreeMap<String, usize>,
}

/// Instantané du tableau de bord.
#[derive(Serialize, ToSchema)]
struct DashboardSnapshot {
    /// Heure du serveur à laquelle l'instantané a été calculé.
    generated_at: String,
    tournament: DashboardTournament,
    steps: Vec<DashboardStep>,
    matches: DashboardMatches,
    pick_splits: Vec<PickSplit>,
    leaderboards: DashboardLeaderboards,
    questions: Vec<QuestionStats>,
}

/// Choix d'une réponse, pour la répartition.
fn answer_keys(answer: &Value) -> Vec<String> {
    let text = |value: &Value| match value {
        Value::String(text) => text.clone(),
        other => other.to_string(),
    };
    if let Some(ids) = answer.get("participant_ids").and_then(Value::as_array) {
        let mut keys: Vec<String> = ids.iter().map(text).collect();
        keys.sort();
        keys.dedup();
        return keys;
    }
    ["participant_id", "choice", "value"]
        .iter()
        .find_map(|field| answer.get(*field))
        .map(|value| vec![text(value)])
        .unwrap_or_default()
}

fn question_counts(answers: &[&Answer]) -> (usize, usize, usize, usize, usize) {
    let count = |outcome| answers.iter().filter(|a| a.outcome == outcome).count();
    (
        count(PickOutcome::Pending),
        count(PickOutcome::Correct),
        count(PickOutcome::Partial),
        count(PickOutcome::Incorrect),
        count(PickOutcome::Void),
    )
}

/// Taux de réussite : justes sur tranchées, `None` sans réponse tranchée.
fn success_rate(correct: usize, partial: usize, incorrect: usize) -> Option<f64> {
    let decided = correct + partial + incorrect;
    (decided > 0).then(|| correct as f64 / decided as f64)
}

/// Instantané du tableau de bord en direct d'un tournoi.
#[utoipa::path(
    get,
    path = "/tournaments/{id}/dashboard",
    tag = "predictions",
    security(("bearer" = [])),
    params(("id" = Uuid, Path, description = "Identifiant du tournoi"), DashboardQuery),
    responses(
        (status = 200, description = "Instantané", body = DashboardSnapshot),
        (status = 400, description = "Paramètres invalides", body = ErrorResponse),
        (status = 401, description = "Jeton d'accès refusé", body = ErrorResponse),
        (status = 404, description = "Tournoi introuvable, ou groupe introuvable ou non membre", body = ErrorResponse),
    ),
)]
#[get("/tournaments/{id}/dashboard")]
async fn dashboard(
    state: web::Data<AppState>,
    claims: web::ReqData<Claims>,
    id: web::Path<Uuid>,
    query: web::Query<DashboardQuery>,
) -> Result<HttpResponse, ApiError> {
    let limit = query.limit.unwrap_or(DEFAULT_LIMIT);
    if !(1..=MAX_LIMIT).contains(&limit) {
        return Err(ApiError::Validation(vec![(
            "limit",
            format!("Un entier de 1 à {MAX_LIMIT} est attendu."),
        )]));
    }
    let tournament = visible_tournament(&state, &claims, *id).await?;
    // Un groupe dont le compte n'est pas membre répond 404, comme un groupe inexistant.
    let group = match query.group_id {
        Some(group_id) => Some(member_group(&state, &claims, group_id).await?),
        None => None,
    };
    let now = now_rfc3339();
    let take = usize::try_from(limit).unwrap_or(usize::MAX);

    // Compétition : étapes, classements par groupe et matchs.
    let mut steps = Vec::new();
    let mut all: Vec<(i32, MatchDetail)> = Vec::new();
    for step in steps_of(&state, tournament.id).await? {
        let mut details = load_details(&state, &step, None, None).await?;
        for detail in &mut details {
            for participant in &mut detail.participants {
                if let Some(stats) = participant.stats.as_object_mut() {
                    stats.remove("players");
                }
            }
        }
        all.extend(details.iter().cloned().map(|d| (step.position, d)));
        steps.push(DashboardStep {
            groups: group_rankings(&state, &step).await?,
            matches: details,
            step,
        });
    }
    let mut pick_splits = Vec::new();
    for (_, detail) in &all {
        let found = &detail.r#match;
        if found.status == MatchStatus::Cancelled || !locked(&state, found, &tournament).await? {
            continue;
        }
        let predictions = state
            .store
            .pickem()
            .list_match_predictions(found.id)
            .await
            .map_err(ApiError::internal)?;
        let mut distribution = BTreeMap::new();
        for prediction in &predictions {
            let first = prediction
                .winner_id
                .or_else(|| prediction.ranking.as_ref().and_then(|r| r.first().copied()));
            if let Some(first) = first {
                *distribution.entry(first).or_default() += 1;
            }
        }
        pick_splits.push(PickSplit {
            match_id: found.id,
            count: predictions.len(),
            distribution,
        });
    }
    let order = |(position, detail): &(i32, MatchDetail)| {
        let found = &detail.r#match;
        (
            found.scheduled_at.is_none(),
            found.scheduled_at.clone(),
            *position,
            found.round,
            found.number,
            found.id,
        )
    };
    let mut current = Vec::new();
    let mut upcoming = Vec::new();
    let mut finished = Vec::new();
    for entry in all {
        match entry.1.r#match.status {
            MatchStatus::Ongoing => current.push(entry),
            MatchStatus::Scheduled => upcoming.push(entry),
            MatchStatus::Finished => finished.push(entry),
            MatchStatus::Cancelled => {}
        }
    }
    current.sort_by_key(order);
    upcoming.sort_by_key(order);
    finished.sort_by(|a, b| {
        b.1.r#match
            .ended_at
            .cmp(&a.1.r#match.ended_at)
            .then_with(|| order(a).cmp(&order(b)))
    });
    let matches = DashboardMatches {
        current: current.into_iter().map(|(_, d)| d).collect(),
        upcoming: upcoming.into_iter().take(take).map(|(_, d)| d).collect(),
        finished: finished.into_iter().take(take).map(|(_, d)| d).collect(),
    };

    // Audience : classements et statistiques des questions.
    let leaderboards = DashboardLeaderboards {
        overall: leaderboard_rows(&state, LeaderboardFilter::default(), limit, 0).await?,
        tournament: leaderboard_rows(
            &state,
            LeaderboardFilter::tournament(tournament.id),
            limit,
            0,
        )
        .await?,
        group: match group {
            Some(group) => Some(
                leaderboard_rows(
                    &state,
                    LeaderboardFilter {
                        tournament_ids: Some(vec![tournament.id]),
                        user_ids: Some(group.member_ids),
                    },
                    limit,
                    0,
                )
                .await?,
            ),
            None => None,
        },
    };
    let pickem = state.store.pickem();
    let answers = pickem
        .list_tournament_answers(tournament.id)
        .await
        .map_err(ApiError::internal)?;
    // L'état d'une question se tranche comme dans `/pickem/questions`, sur l'état du tournoi.
    let mut results = None;
    let mut questions = Vec::new();
    for question in pickem
        .list_questions(tournament.id)
        .await
        .map_err(ApiError::internal)?
    {
        let own: Vec<&Answer> = answers
            .iter()
            .filter(|a| a.question_id == question.id)
            .collect();
        let (pending, correct, partial, incorrect, void) = question_counts(&own);
        let upcoming = question.opens_at > now;
        let closed = !upcoming && locked_for(&state, &question, &tournament, &now).await?;
        let (state_of, cancellation_reason) = if upcoming {
            (QuestionState::Upcoming, None)
        } else if !closed {
            (QuestionState::Open, None)
        } else {
            if results.is_none() {
                results = Some(
                    facts(state.store.as_ref(), tournament.clone())
                        .await
                        .map_err(ApiError::internal)?,
                );
            }
            match results.as_ref().map(|r| resolve_question(&question, r)) {
                Some(Resolution::Known(_)) => (QuestionState::Resolved, None),
                Some(Resolution::Void(reason)) => (QuestionState::Cancelled, Some(reason)),
                Some(Resolution::Pending) | None => (QuestionState::Pending, None),
            }
        };
        let mut split = BTreeMap::new();
        if closed {
            for answer in &own {
                for key in answer_keys(&answer.answer) {
                    *split.entry(key).or_default() += 1;
                }
            }
        }
        questions.push(QuestionStats {
            question_id: question.id,
            kind: question.kind,
            params: question.params,
            points: question.points,
            locks_at: question.locks_at,
            state: state_of,
            cancellation_reason,
            answers: own.len(),
            pending,
            correct,
            partial,
            incorrect,
            void,
            success_rate: success_rate(correct, partial, incorrect),
            split,
        });
    }
    Ok(HttpResponse::Ok().json(DashboardSnapshot {
        generated_at: now,
        tournament: DashboardTournament {
            id: tournament.id,
            name: tournament.name,
            status: tournament.status,
        },
        steps,
        matches,
        pick_splits,
        leaderboards,
        questions,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn answers_split_by_choice() {
        assert_eq!(answer_keys(&json!({ "participant_id": "a" })), ["a"]);
        assert_eq!(
            answer_keys(&json!({ "participant_ids": ["b", "a", "b"] })),
            ["a", "b"]
        );
        assert_eq!(answer_keys(&json!({ "choice": "jett" })), ["jett"]);
        assert_eq!(answer_keys(&json!({ "value": 3 })), ["3"]);
        assert_eq!(answer_keys(&json!({ "value": false })), ["false"]);
        assert!(answer_keys(&json!({})).is_empty());
    }

    #[test]
    fn the_success_rate_counts_partial_answers_as_decided() {
        assert_eq!(success_rate(0, 0, 0), None);
        assert_eq!(success_rate(0, 0, 2), Some(0.0));
        assert_eq!(success_rate(1, 1, 2), Some(0.25));
    }
}
