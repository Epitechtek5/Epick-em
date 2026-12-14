//! Pronostics de match et classements des spectateurs.
//!
//! Tout compte connecté pronostique les matchs d'un tournoi, local ou importé : le vainqueur
//! d'un duel (`winner_id`) ou le classement d'un FFA (`ranking`). Le pronostic se modifie et se
//! supprime jusqu'au **verrouillage**, décidé par l'horloge du serveur seule (ADR-002, règle 1) :
//! le match est lancé, terminé ou annulé, ou son heure prévue est passée. Les pronostics des
//! autres ne sont visibles qu'après le verrouillage.
//!
//! Les points sont attribués par la résolution ([`resolution`](crate::resolution)), lancée par
//! api-internal, puis additionnés dans les classements (`/tournaments/{id}/leaderboard` et
//! `/leaderboard`).

pub(crate) fn write_error(err: crate::store::StoreError) -> ApiError {
    match err {
        crate::store::StoreError::PredictionLocked => ApiError::PredictionLocked,
        crate::store::StoreError::PickemLocked => ApiError::PickemLocked,
        other => ApiError::internal(other),
    }
}

use crate::auth::{AppState, Claims};
use crate::error::{ApiError, ErrorResponse};
use crate::external::external_capabilities;
use crate::resolution::effective_config;
use crate::store::{
    DuelScore, LeaderboardEntry, LeaderboardFilter, Match, MatchParticipant, MatchStatus,
    MatchType, Prediction, PredictionConfig, PredictionInput, PredictionMode, Step, StepStatus,
    Tournament, now_rfc3339,
};
use crate::tournaments::find_tournament;
use actix_web::{HttpResponse, delete, get, put, web};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use utoipa::{IntoParams, ToSchema};
use utoipa_actix_web::service_config::ServiceConfig;
use uuid::Uuid;

const DEFAULT_PAGE_SIZE: i64 = 50;
const MAX_PAGE_SIZE: i64 = 100;

/// Routes des pronostics et des classements, avec leur documentation OpenAPI.
pub fn routes(cfg: &mut ServiceConfig) {
    cfg.service(get_prediction)
        .service(put_prediction)
        .service(delete_prediction)
        .service(match_predictions)
        .service(my_predictions)
        .service(tournament_leaderboard)
        .service(global_leaderboard);
}

/// Écritures qui ne touchent que des données des spectateurs (pronostics, Pick'em) : permises
/// sur un tournoi importé, et sans effet sur les exports en cache.
pub(crate) fn spectator_owned(path: &str) -> bool {
    let segments: Vec<&str> = path.trim_matches('/').split('/').collect();
    matches!(
        segments.as_slice(),
        ["tournaments", _, "matches", _, "prediction"]
            | ["tournaments", _, "pickem", ..]
            | ["tournaments", _, "prediction-config"]
            | [
                "tournaments",
                _,
                "steps",
                _,
                "prediction-config" | "bracket-prediction"
            ]
    )
}

/// Pronostic : le vainqueur d'un duel ou le classement d'un FFA, l'un des deux seulement.
#[derive(Deserialize, ToSchema)]
struct PredictionRequest {
    /// Inscrit pronostiqué vainqueur, participant du match (duel).
    winner_id: Option<Uuid>,
    /// Inscrits du match dans l'ordre pronostiqué, du premier au dernier (FFA) ; au moins un,
    /// distincts.
    ranking: Option<Vec<Uuid>>,
    /// Optional exact score for a duel with a recorded series format.
    score: Option<DuelScore>,
}

/// Un pronostic avec l'état du match.
#[derive(Serialize, ToSchema)]
struct PredictionView {
    #[serde(flatten)]
    #[schema(inline)]
    prediction: Prediction,
    /// Le pronostic ne peut plus changer.
    locked: bool,
}

/// Pronostics d'un match, agrégés : avant le verrouillage, seul leur nombre est connu. Les
/// choix nommés ne se voient qu'entre amis d'un groupe privé ([`groups`](crate::groups)).
#[derive(Serialize, ToSchema)]
struct MatchPredictions {
    locked: bool,
    count: usize,
    /// Number of games the winner must win for an exact score to be available.
    score_wins_required: Option<i32>,
    mode: PredictionMode,
    /// Effective points for this match, with its round weight already applied.
    winner_points: f64,
    exact_score_bonus: f64,
    /// Earliest effective deadline, where scheduled or configured.
    locks_at: Option<String>,
    /// Nombre de pronostics par vainqueur choisi (duel), ou par premier du classement (FFA) ;
    /// vide avant le verrouillage.
    #[schema(value_type = Object, example = json!({"7c0e…": 12}))]
    distribution: HashMap<Uuid, usize>,
}

#[derive(Serialize, ToSchema)]
pub(crate) struct NamedPrediction {
    #[serde(flatten)]
    #[schema(inline)]
    pub(crate) prediction: Prediction,
    pub(crate) username: Option<String>,
}

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
struct MyPredictionsQuery {
    /// Ne renvoie que les pronostics de ce tournoi.
    tournament_id: Option<Uuid>,
    /// Include current lock and navigation metadata.
    #[serde(default)]
    include_context: bool,
}

#[derive(Serialize, ToSchema)]
struct PredictionHistory {
    #[serde(flatten)]
    #[schema(inline)]
    prediction: Prediction,
    #[serde(skip_serializing_if = "Option::is_none")]
    context: Option<PredictionContext>,
}

#[derive(Serialize, ToSchema)]
struct PredictionContext {
    tournament_name: String,
    locked: bool,
    step_id: Option<Uuid>,
    match_number: Option<i32>,
    scheduled_at: Option<String>,
    #[schema(value_type = Object)]
    names: HashMap<Uuid, String>,
}

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub(crate) struct Pagination {
    /// Nombre de lignes renvoyées (1 à 100, 50 par défaut).
    pub(crate) limit: Option<i64>,
    /// Nombre de lignes ignorées (0 par défaut).
    pub(crate) offset: Option<i64>,
}

/// Ligne d'un classement des spectateurs.
#[derive(Serialize, ToSchema)]
pub(crate) struct LeaderboardRow {
    /// Rang ; les ex æquo partagent le même (1, 2, 2, 4).
    rank: i64,
    user_id: Uuid,
    username: Option<String>,
    points: f64,
    /// Pronostics et réponses justes, même en partie.
    correct: i64,
    /// Pronostics et réponses tranchés.
    resolved: i64,
}

/// Match d'un tournoi avec son étape et ses participants ; `404` s'il n'est pas de ce tournoi.
pub(crate) async fn tournament_match(
    state: &AppState,
    tournament_id: Uuid,
    match_id: Uuid,
) -> Result<(Match, Step, Vec<MatchParticipant>), ApiError> {
    let found = state
        .store
        .find_match(match_id)
        .await
        .map_err(write_error)?
        .ok_or(ApiError::NotFound)?;
    let step = state
        .store
        .find_step(found.step_id)
        .await
        .map_err(write_error)?
        .filter(|step| step.tournament_id == tournament_id)
        .ok_or(ApiError::NotFound)?;
    let participants = state
        .store
        .list_step_match_participants(step.id)
        .await
        .map_err(write_error)?
        .into_iter()
        .filter(|p| p.match_id == match_id)
        .collect();
    Ok((found, step, participants))
}

/// Le pronostic du match est-il verrouillé ? Seule l'horloge du serveur compte : le match
/// lui-même, puis, en mode `bracket`, la fermeture de son étape.
pub(crate) async fn locked(
    state: &AppState,
    found: &Match,
    tournament: &Tournament,
) -> Result<bool, ApiError> {
    if is_locked(found, tournament, &now_rfc3339())
        || state
            .store
            .match_prediction_locked(found.id)
            .await
            .map_err(ApiError::internal)?
    {
        return Ok(true);
    }
    phase_locked(state, found, tournament).await
}

/// L'étape du match est-elle fermée aux pronostics ? Seul le mode `bracket` ferme toute l'étape
/// à son échéance (`locks_at` du réglage, sinon le premier match prévu) ou dès qu'elle a
/// commencé ; les modes `match` et `combined` ne ferment que match par match.
async fn phase_locked(
    state: &AppState,
    found: &Match,
    tournament: &Tournament,
) -> Result<bool, ApiError> {
    let configs = state
        .store
        .pickem()
        .list_prediction_configs(tournament.id)
        .await
        .map_err(write_error)?;
    let Some(config) = effective_config(&configs, found.step_id)
        .filter(|config| config.mode == PredictionMode::Bracket)
    else {
        return Ok(false);
    };
    let step = state
        .store
        .find_step(found.step_id)
        .await
        .map_err(write_error)?;
    let Some(step) = step else {
        return Ok(false);
    };
    if step.status != StepStatus::Pending {
        return Ok(true);
    }
    Ok(phase_deadline(state, &step, Some(config))
        .await?
        .is_some_and(|deadline| deadline <= now_rfc3339()))
}

/// Fermeture des pronostics d'une étape : `locks_at` du réglage, sinon le premier match prévu.
pub(crate) async fn phase_deadline(
    state: &AppState,
    step: &Step,
    config: Option<&PredictionConfig>,
) -> Result<Option<String>, ApiError> {
    if let Some(at) = config.and_then(|c| c.locks_at.clone()) {
        return Ok(Some(at));
    }
    Ok(state
        .store
        .list_matches(step.id, None, None)
        .await
        .map_err(write_error)?
        .into_iter()
        .filter_map(|m| m.scheduled_at)
        .min())
}

pub(crate) fn is_locked(found: &Match, tournament: &Tournament, now: &str) -> bool {
    match_is_locked(found, tournament.status, now)
}

pub(crate) fn match_is_locked(
    found: &Match,
    status: crate::store::TournamentStatus,
    now: &str,
) -> bool {
    use crate::store::TournamentStatus::{Cancelled, Finished};
    found.status != MatchStatus::Scheduled
        || found.started_at.is_some()
        || found.scheduled_at.as_deref().is_some_and(|at| at <= now)
        || matches!(status, Finished | Cancelled)
}

fn validate(
    request: PredictionRequest,
    step: &Step,
    participants: &[MatchParticipant],
) -> Result<(Option<Uuid>, Option<Vec<Uuid>>), ApiError> {
    let ids: HashSet<Uuid> = participants.iter().map(|p| p.participant_id).collect();
    if ids.len() < 2 {
        return Err(ApiError::Validation(vec![(
            "match",
            "Les participants du match ne sont pas encore connus.".into(),
        )]));
    }
    match (step.match_type, request.winner_id, request.ranking) {
        (MatchType::Duel, Some(winner), None) => {
            if ids.contains(&winner) {
                Ok((Some(winner), None))
            } else {
                Err(ApiError::Validation(vec![(
                    "winner_id",
                    "Ce participant ne joue pas ce match.".into(),
                )]))
            }
        }
        (MatchType::Duel, _, _) => Err(ApiError::Validation(vec![(
            "winner_id",
            "Un duel se pronostique avec winner_id seul.".into(),
        )])),
        (MatchType::Ffa, None, Some(ranking)) => {
            let distinct: HashSet<&Uuid> = ranking.iter().collect();
            if ranking.is_empty() || distinct.len() != ranking.len() {
                return Err(ApiError::Validation(vec![(
                    "ranking",
                    "Le classement compte au moins un participant, sans doublon.".into(),
                )]));
            }
            if !ranking.iter().all(|id| ids.contains(id)) {
                return Err(ApiError::Validation(vec![(
                    "ranking",
                    "Le classement ne compte que des participants du match.".into(),
                )]));
            }
            Ok((None, Some(ranking)))
        }
        (MatchType::Ffa, _, _) => Err(ApiError::Validation(vec![(
            "ranking",
            "Un match à plusieurs se pronostique avec ranking seul.".into(),
        )])),
    }
}

async fn score_wins_required(
    state: &AppState,
    found: &Match,
    step: &Step,
) -> Result<Option<i32>, ApiError> {
    if step.match_type != MatchType::Duel
        || !matches!(found.best_of, 3 | 5)
        || external_capabilities(state, step.tournament_id)
            .await?
            .is_some_and(|capabilities| !capabilities.games)
    {
        return Ok(None);
    }
    Ok(Some(found.best_of / 2 + 1))
}

async fn validate_score(
    state: &AppState,
    score: Option<DuelScore>,
    found: &Match,
    step: &Step,
) -> Result<(), ApiError> {
    if let Some(score) = score
        && !score_wins_required(state, found, step)
            .await?
            .is_some_and(|wins| {
                score.winner_games == wins && (0..wins).contains(&score.loser_games)
            })
    {
        return Err(ApiError::Validation(vec![(
            "score",
            "The score must be valid for the duel's series format.".into(),
        )]));
    }
    Ok(())
}

/// Mon pronostic sur un match.
#[utoipa::path(
    get,
    path = "/tournaments/{id}/matches/{match_id}/prediction",
    tag = "predictions",
    security(("bearer" = [])),
    params(
        ("id" = Uuid, Path, description = "Identifiant du tournoi"),
        ("match_id" = Uuid, Path, description = "Identifiant du match"),
    ),
    responses(
        (status = 200, description = "Mon pronostic", body = PredictionView),
        (status = 401, description = "Jeton d'accès refusé", body = ErrorResponse),
        (status = 404, description = "Tournoi, match ou pronostic introuvable", body = ErrorResponse),
    ),
)]
#[get("/tournaments/{id}/matches/{match_id}/prediction")]
async fn get_prediction(
    state: web::Data<AppState>,
    claims: web::ReqData<Claims>,
    path: web::Path<(Uuid, Uuid)>,
) -> Result<HttpResponse, ApiError> {
    let (tournament_id, match_id) = path.into_inner();
    let tournament = find_tournament(&state, tournament_id).await?;
    let (found, _, _) = tournament_match(&state, tournament_id, match_id).await?;
    let prediction = state
        .store
        .pickem()
        .find_prediction(claims.sub, match_id)
        .await
        .map_err(write_error)?
        .ok_or(ApiError::NotFound)?;
    Ok(HttpResponse::Ok().json(PredictionView {
        prediction,
        locked: locked(&state, &found, &tournament).await?,
    }))
}

/// Crée ou remplace mon pronostic sur un match, tant qu'il n'est pas verrouillé.
#[utoipa::path(
    put,
    path = "/tournaments/{id}/matches/{match_id}/prediction",
    tag = "predictions",
    security(("bearer" = [])),
    params(
        ("id" = Uuid, Path, description = "Identifiant du tournoi"),
        ("match_id" = Uuid, Path, description = "Identifiant du match"),
    ),
    request_body = PredictionRequest,
    responses(
        (status = 200, description = "Pronostic enregistré", body = PredictionView),
        (status = 400, description = "Requête invalide", body = ErrorResponse),
        (status = 401, description = "Jeton d'accès refusé", body = ErrorResponse),
        (status = 404, description = "Tournoi ou match introuvable", body = ErrorResponse),
        (status = 409, description = "Match commencé : pronostic verrouillé", body = ErrorResponse),
    ),
)]
#[put("/tournaments/{id}/matches/{match_id}/prediction")]
async fn put_prediction(
    state: web::Data<AppState>,
    claims: web::ReqData<Claims>,
    path: web::Path<(Uuid, Uuid)>,
    body: web::Json<PredictionRequest>,
) -> Result<HttpResponse, ApiError> {
    let (tournament_id, match_id) = path.into_inner();
    let tournament = find_tournament(&state, tournament_id).await?;
    let (found, step, participants) = tournament_match(&state, tournament_id, match_id).await?;
    if locked(&state, &found, &tournament).await? {
        return Err(ApiError::PredictionLocked);
    }
    let request = body.into_inner();
    let score = request.score;
    let (winner_id, ranking) = validate(request, &step, &participants)?;
    validate_score(&state, score, &found, &step).await?;
    let prediction = state
        .store
        .pickem()
        .upsert_prediction(PredictionInput {
            user_id: claims.sub,
            tournament_id,
            match_id,
            winner_id,
            ranking,
            score,
        })
        .await
        .map_err(write_error)?;
    Ok(HttpResponse::Ok().json(PredictionView {
        prediction,
        locked: false,
    }))
}

/// Supprime mon pronostic sur un match, tant qu'il n'est pas verrouillé.
#[utoipa::path(
    delete,
    path = "/tournaments/{id}/matches/{match_id}/prediction",
    tag = "predictions",
    security(("bearer" = [])),
    params(
        ("id" = Uuid, Path, description = "Identifiant du tournoi"),
        ("match_id" = Uuid, Path, description = "Identifiant du match"),
    ),
    responses(
        (status = 204, description = "Pronostic supprimé"),
        (status = 401, description = "Jeton d'accès refusé", body = ErrorResponse),
        (status = 404, description = "Tournoi, match ou pronostic introuvable", body = ErrorResponse),
        (status = 409, description = "Match commencé : pronostic verrouillé", body = ErrorResponse),
    ),
)]
#[delete("/tournaments/{id}/matches/{match_id}/prediction")]
async fn delete_prediction(
    state: web::Data<AppState>,
    claims: web::ReqData<Claims>,
    path: web::Path<(Uuid, Uuid)>,
) -> Result<HttpResponse, ApiError> {
    let (tournament_id, match_id) = path.into_inner();
    let tournament = find_tournament(&state, tournament_id).await?;
    let (found, _, _) = tournament_match(&state, tournament_id, match_id).await?;
    if locked(&state, &found, &tournament).await? {
        return Err(ApiError::PredictionLocked);
    }
    let deleted = state
        .store
        .pickem()
        .delete_prediction(claims.sub, match_id)
        .await
        .map_err(write_error)?;
    if deleted {
        Ok(HttpResponse::NoContent().finish())
    } else {
        Err(ApiError::NotFound)
    }
}

/// Pronostics de tous les spectateurs sur un match : leur nombre avant le verrouillage, le
/// détail et la répartition après.
#[utoipa::path(
    get,
    path = "/tournaments/{id}/matches/{match_id}/predictions",
    tag = "predictions",
    security(("bearer" = [])),
    params(
        ("id" = Uuid, Path, description = "Identifiant du tournoi"),
        ("match_id" = Uuid, Path, description = "Identifiant du match"),
    ),
    responses(
        (status = 200, description = "Pronostics du match", body = MatchPredictions),
        (status = 401, description = "Jeton d'accès refusé", body = ErrorResponse),
        (status = 404, description = "Tournoi ou match introuvable", body = ErrorResponse),
    ),
)]
#[get("/tournaments/{id}/matches/{match_id}/predictions")]
async fn match_predictions(
    state: web::Data<AppState>,
    path: web::Path<(Uuid, Uuid)>,
) -> Result<HttpResponse, ApiError> {
    let (tournament_id, match_id) = path.into_inner();
    let tournament = find_tournament(&state, tournament_id).await?;
    let (found, step, _) = tournament_match(&state, tournament_id, match_id).await?;
    let all = state
        .store
        .pickem()
        .list_match_predictions(match_id)
        .await
        .map_err(write_error)?;
    let locked = locked(&state, &found, &tournament).await?;
    let count = all.len();
    let score_wins_required = score_wins_required(&state, &found, &step).await?;
    let configs = state
        .store
        .pickem()
        .list_prediction_configs(tournament_id)
        .await
        .map_err(write_error)?;
    let config = effective_config(&configs, step.id);
    let mode = config.map_or(PredictionMode::Match, |config| config.mode);
    let scoring = config.map(PredictionConfig::scoring).unwrap_or_default();
    let round_weight = scoring.weight(found.round);
    let winner_points = scoring.winner_points * round_weight;
    let exact_score_bonus = scoring.exact_score_bonus * round_weight;
    let phase_locks_at = if mode == PredictionMode::Bracket {
        phase_deadline(&state, &step, config).await?
    } else {
        None
    };
    let locks_at = found.scheduled_at.into_iter().chain(phase_locks_at).min();
    if !locked {
        return Ok(HttpResponse::Ok().json(MatchPredictions {
            locked,
            count,
            score_wins_required,
            mode,
            winner_points,
            exact_score_bonus,
            locks_at,
            distribution: HashMap::new(),
        }));
    }
    let mut distribution: HashMap<Uuid, usize> = HashMap::new();
    for prediction in &all {
        let first = prediction
            .winner_id
            .or_else(|| prediction.ranking.as_ref().and_then(|r| r.first().copied()));
        if let Some(first) = first {
            *distribution.entry(first).or_default() += 1;
        }
    }
    Ok(HttpResponse::Ok().json(MatchPredictions {
        locked,
        count,
        score_wins_required,
        mode,
        winner_points,
        exact_score_bonus,
        locks_at,
        distribution,
    }))
}

/// Mes pronostics, du plus récent au plus ancien, éventuellement d'un seul tournoi.
#[utoipa::path(
    get,
    path = "/predictions",
    tag = "predictions",
    security(("bearer" = [])),
    params(MyPredictionsQuery),
    responses(
        (status = 200, description = "Mes pronostics", body = Vec<PredictionHistory>),
        (status = 400, description = "Paramètres invalides", body = ErrorResponse),
        (status = 401, description = "Jeton d'accès refusé", body = ErrorResponse),
    ),
)]
#[get("/predictions")]
async fn my_predictions(
    state: web::Data<AppState>,
    claims: web::ReqData<Claims>,
    query: web::Query<MyPredictionsQuery>,
) -> Result<HttpResponse, ApiError> {
    let predictions = state
        .store
        .pickem()
        .list_user_predictions(claims.sub, query.tournament_id)
        .await
        .map_err(write_error)?;
    if !query.include_context {
        return Ok(HttpResponse::Ok().json(predictions));
    }

    let mut tournaments = HashMap::new();
    let mut names = HashMap::new();
    let mut stage_numbers = HashMap::new();
    let mut history = Vec::with_capacity(predictions.len());
    for prediction in predictions {
        let tournament = match tournaments.entry(prediction.tournament_id) {
            std::collections::hash_map::Entry::Occupied(entry) => entry.into_mut(),
            std::collections::hash_map::Entry::Vacant(entry) => {
                let tournament = find_tournament(&state, prediction.tournament_id).await?;
                entry.insert(tournament)
            }
        };
        let found = state
            .store
            .find_match(prediction.match_id)
            .await
            .map_err(write_error)?;
        let locked = match &found {
            Some(found) => locked(&state, found, tournament).await?,
            None => true,
        };
        let mut chosen_names = HashMap::new();
        for id in prediction
            .winner_id
            .iter()
            .chain(prediction.ranking.iter().flatten())
        {
            let name = match names.entry(*id) {
                std::collections::hash_map::Entry::Occupied(entry) => entry.into_mut(),
                std::collections::hash_map::Entry::Vacant(entry) => {
                    entry.insert(participant_name(&state, *id).await?)
                }
            };
            if let Some(name) = name {
                chosen_names.insert(*id, name.clone());
            }
        }
        let mut match_number = None;
        if let Some(fixture) = &found {
            let numbers = match stage_numbers.entry(fixture.step_id) {
                std::collections::hash_map::Entry::Occupied(entry) => entry.into_mut(),
                std::collections::hash_map::Entry::Vacant(entry) => {
                    let fixtures = state
                        .store
                        .list_matches(fixture.step_id, None, None)
                        .await
                        .map_err(write_error)?;
                    entry.insert(
                        crate::matches::numbered_matches(&fixtures).collect::<HashMap<_, _>>(),
                    )
                }
            };
            match_number = numbers
                .get(&fixture.id)
                .and_then(|n| i32::try_from(*n).ok());
        }
        history.push(PredictionHistory {
            context: Some(PredictionContext {
                tournament_name: tournament.name.clone(),
                locked,
                step_id: found.as_ref().map(|found| found.step_id),
                match_number,
                scheduled_at: found.and_then(|found| found.scheduled_at),
                names: chosen_names,
            }),
            prediction,
        });
    }
    Ok(HttpResponse::Ok().json(history))
}

pub(crate) async fn participant_name(
    state: &AppState,
    id: Uuid,
) -> Result<Option<String>, ApiError> {
    let Some(participant) = state
        .store
        .find_participant(id)
        .await
        .map_err(write_error)?
    else {
        return Ok(None);
    };
    if let Some(name) = participant.display_name {
        return Ok(Some(name));
    }
    if let Some(user_id) = participant.user_id {
        return Ok(state
            .store
            .find_profile(user_id)
            .await
            .map_err(write_error)?
            .map(|profile| profile.username));
    }
    if let Some(team_id) = participant.tournament_team_id {
        return Ok(state
            .store
            .find_tournament_team(team_id)
            .await
            .map_err(write_error)?
            .map(|team| team.name));
    }
    Ok(None)
}

/// Classement des spectateurs d'un tournoi : points des pronostics et du Pick'em.
#[utoipa::path(
    get,
    path = "/tournaments/{id}/leaderboard",
    tag = "predictions",
    security(("bearer" = [])),
    params(("id" = Uuid, Path, description = "Identifiant du tournoi"), Pagination),
    responses(
        (status = 200, description = "Classement", body = Vec<LeaderboardRow>),
        (status = 400, description = "Paramètres invalides", body = ErrorResponse),
        (status = 401, description = "Jeton d'accès refusé", body = ErrorResponse),
        (status = 404, description = "Tournoi introuvable", body = ErrorResponse),
    ),
)]
#[get("/tournaments/{id}/leaderboard")]
async fn tournament_leaderboard(
    state: web::Data<AppState>,
    id: web::Path<Uuid>,
    page: web::Query<Pagination>,
) -> Result<HttpResponse, ApiError> {
    find_tournament(&state, *id).await?;
    leaderboard(&state, LeaderboardFilter::tournament(*id), &page).await
}

/// Classement général des spectateurs, tous tournois confondus.
#[utoipa::path(
    get,
    path = "/leaderboard",
    tag = "predictions",
    security(("bearer" = [])),
    params(Pagination),
    responses(
        (status = 200, description = "Classement", body = Vec<LeaderboardRow>),
        (status = 400, description = "Paramètres invalides", body = ErrorResponse),
        (status = 401, description = "Jeton d'accès refusé", body = ErrorResponse),
    ),
)]
#[get("/leaderboard")]
async fn global_leaderboard(
    state: web::Data<AppState>,
    page: web::Query<Pagination>,
) -> Result<HttpResponse, ApiError> {
    leaderboard(&state, LeaderboardFilter::default(), &page).await
}

/// Classement des spectateurs dans le périmètre `filter`.
pub(crate) async fn leaderboard(
    state: &AppState,
    filter: LeaderboardFilter,
    page: &Pagination,
) -> Result<HttpResponse, ApiError> {
    let limit = page
        .limit
        .unwrap_or(DEFAULT_PAGE_SIZE)
        .clamp(1, MAX_PAGE_SIZE);
    let offset = page.offset.unwrap_or(0).max(0);
    Ok(HttpResponse::Ok().json(leaderboard_rows(state, filter, limit, offset).await?))
}

/// Lignes d'un classement des spectateurs, avec les noms.
pub(crate) async fn leaderboard_rows(
    state: &AppState,
    filter: LeaderboardFilter,
    limit: i64,
    offset: i64,
) -> Result<Vec<LeaderboardRow>, ApiError> {
    let entries = state
        .store
        .pickem()
        .leaderboard(filter, limit, offset)
        .await
        .map_err(write_error)?;
    let names = usernames(state, entries.iter().map(|e| e.user_id)).await?;
    Ok(entries
        .into_iter()
        .map(|entry: LeaderboardEntry| LeaderboardRow {
            rank: entry.rank,
            username: names.get(&entry.user_id).cloned(),
            user_id: entry.user_id,
            points: entry.points,
            correct: entry.correct,
            resolved: entry.resolved,
        })
        .collect())
}

/// Noms des comptes donnés (profils en cache) ; un compte supprimé n'a pas de nom.
pub(crate) async fn usernames(
    state: &AppState,
    ids: impl Iterator<Item = Uuid>,
) -> Result<HashMap<Uuid, String>, ApiError> {
    let mut names = HashMap::new();
    for id in ids.collect::<HashSet<_>>() {
        if let Some(profile) = state.store.find_profile(id).await.map_err(write_error)? {
            names.insert(id, profile.username);
        }
    }
    Ok(names)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn spectator_paths() {
        assert!(spectator_owned("/tournaments/x/matches/y/prediction"));
        assert!(spectator_owned("/tournaments/x/pickem/questions/q/answer"));
        assert!(spectator_owned("/tournaments/x/pickem/questions"));
        assert!(!spectator_owned("/tournaments/x/steps/s/matches/y"));
        assert!(!spectator_owned("/tournaments/x"));
    }
}
