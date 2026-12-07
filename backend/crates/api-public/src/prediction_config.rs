//! Réglage des pronostics de match : mode (`match`, `bracket`, `combined`), points du vainqueur,
//! bonus de score exact et coefficient de chaque ronde, par tournoi et par étape.
//!
//! Le réglage d'une étape l'emporte sur celui du tournoi ; sans réglage, le barème historique
//! (10 points, 5 de bonus, aucune pondération) et le verrouillage match par match s'appliquent.
//! Les points sont calculés par la résolution ([`resolution`](crate::resolution)) ; la fermeture
//! d'une étape en mode `bracket` est vérifiée à l'écriture avec l'horloge du serveur
//! ([`predictions`](crate::predictions)).

use crate::auth::{AppState, Claims};
use crate::error::{ApiError, ErrorResponse};
use crate::predictions::phase_deadline;
use crate::resolution::effective_config;
use crate::store::{
    PredictionConfig, PredictionConfigInput, PredictionMode, StepStatus, StoreError,
    TournamentStatus, now_rfc3339,
};
use crate::team_io::normalize_timestamp;
use crate::tournaments::find_tournament;
use crate::users::require_admin;
use actix_web::{HttpResponse, delete, get, put, web};
use domain::pickem::{EXACT_SCORE_BONUS, WINNER_POINTS};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use utoipa_actix_web::service_config::ServiceConfig;
use uuid::Uuid;

const POINTS_MAX: f64 = 1000.0;
const WEIGHTS_MAX: usize = 32;
const WEIGHT_MAX: f64 = 100.0;

/// Routes du réglage des pronostics, avec leur documentation OpenAPI.
pub fn routes(cfg: &mut ServiceConfig) {
    cfg.service(get_config)
        .service(put_tournament_config)
        .service(put_step_config)
        .service(delete_step_config);
}

fn write_error(err: StoreError) -> ApiError {
    ApiError::internal(err)
}

/// Réglage effectif d'une portée : le défaut du tournoi ou une étape.
#[derive(Serialize, ToSchema)]
struct ConfigView {
    /// Absent pour le défaut du tournoi.
    step_id: Option<Uuid>,
    /// `false` : aucun réglage enregistré à cette portée, valeurs héritées ou historiques.
    configured: bool,
    mode: PredictionMode,
    winner_points: f64,
    exact_score_bonus: f64,
    round_weights: Vec<f64>,
    /// Fermeture enregistrée pour l'étape.
    locks_at: Option<String>,
    /// Fermeture effective des pronostics de l'étape en mode `bracket` : `locks_at`, sinon le
    /// premier match prévu.
    phase_locks_at: Option<String>,
}

#[derive(Deserialize, ToSchema)]
struct ConfigRequest {
    mode: PredictionMode,
    /// Points du bon vainqueur (0 exclu, 1000 au plus) ; 10 par défaut.
    winner_points: Option<f64>,
    /// Points du score exact d'une série (0 à 1000) ; 5 par défaut.
    exact_score_bonus: Option<f64>,
    /// Coefficient de chaque ronde à partir de la première (au plus 32 valeurs de 0 exclu à
    /// 100) ; le dernier vaut pour les rondes suivantes. Vide : aucune pondération.
    #[serde(default)]
    round_weights: Vec<f64>,
    /// Fermeture des pronostics de l'étape, RFC 3339 en UTC, dans le futur (étape seulement).
    locks_at: Option<String>,
}

fn validate(
    request: &ConfigRequest,
    step: bool,
    now: &str,
) -> Result<PredictionConfigInput, ApiError> {
    let winner_points = request.winner_points.unwrap_or(WINNER_POINTS);
    let exact_score_bonus = request.exact_score_bonus.unwrap_or(EXACT_SCORE_BONUS);
    let mut errors: Vec<(&'static str, String)> = Vec::new();
    if !(winner_points.is_finite() && winner_points > 0.0 && winner_points <= POINTS_MAX) {
        errors.push((
            "winner_points",
            format!("Les points du vainqueur vont de 0 (exclu) à {POINTS_MAX}."),
        ));
    }
    if !(exact_score_bonus.is_finite() && (0.0..=POINTS_MAX).contains(&exact_score_bonus)) {
        errors.push((
            "exact_score_bonus",
            format!("Le bonus de score exact va de 0 à {POINTS_MAX}."),
        ));
    }
    if request.round_weights.len() > WEIGHTS_MAX
        || request
            .round_weights
            .iter()
            .any(|w| !(w.is_finite() && *w > 0.0 && *w <= WEIGHT_MAX))
    {
        errors.push((
            "round_weights",
            format!("Au plus {WEIGHTS_MAX} coefficients, de 0 (exclu) à {WEIGHT_MAX}."),
        ));
    }
    let locks_at = match (&request.locks_at, step) {
        (None, _) => None,
        (Some(_), false) => {
            errors.push((
                "locks_at",
                "La fermeture se règle par étape, pas pour le tournoi.".into(),
            ));
            None
        }
        (Some(value), true) => match normalize_timestamp(value) {
            Some(at) if at.as_str() > now => Some(at),
            Some(_) => {
                errors.push(("locks_at", "La fermeture doit être dans le futur.".into()));
                None
            }
            None => {
                errors.push((
                    "locks_at",
                    "Horodatage RFC 3339 en UTC attendu (suffixe Z).".into(),
                ));
                None
            }
        },
    };
    if !errors.is_empty() {
        return Err(ApiError::Validation(errors));
    }
    Ok(PredictionConfigInput {
        tournament_id: Uuid::nil(),
        step_id: None,
        mode: request.mode,
        winner_points,
        exact_score_bonus,
        round_weights: request.round_weights.clone(),
        locks_at,
    })
}

fn view(
    config: Option<&PredictionConfig>,
    inherited: Option<&PredictionConfig>,
    step_id: Option<Uuid>,
    phase_locks_at: Option<String>,
) -> ConfigView {
    let shown = config.or(inherited);
    ConfigView {
        step_id,
        configured: config.is_some(),
        mode: shown.map_or(PredictionMode::Match, |c| c.mode),
        winner_points: shown.map_or(WINNER_POINTS, |c| c.winner_points),
        exact_score_bonus: shown.map_or(EXACT_SCORE_BONUS, |c| c.exact_score_bonus),
        round_weights: shown.map(|c| c.round_weights.clone()).unwrap_or_default(),
        locks_at: config.and_then(|c| c.locks_at.clone()),
        phase_locks_at,
    }
}

/// Réglages des pronostics du tournoi : le défaut, puis chaque étape avec sa valeur effective.
#[utoipa::path(
    get,
    path = "/tournaments/{id}/prediction-config",
    tag = "predictions",
    security(("bearer" = [])),
    params(("id" = Uuid, Path, description = "Identifiant du tournoi")),
    responses(
        (status = 200, description = "Réglages effectifs", body = Vec<ConfigView>),
        (status = 401, description = "Jeton d'accès refusé", body = ErrorResponse),
        (status = 404, description = "Tournoi introuvable", body = ErrorResponse),
    ),
)]
#[get("/tournaments/{id}/prediction-config")]
async fn get_config(
    state: web::Data<AppState>,
    _claims: web::ReqData<Claims>,
    id: web::Path<Uuid>,
) -> Result<HttpResponse, ApiError> {
    let tournament = find_tournament(&state, *id).await?;
    let configs = state
        .store
        .pickem()
        .list_prediction_configs(tournament.id)
        .await
        .map_err(write_error)?;
    let default = configs.iter().find(|c| c.step_id.is_none());
    let mut views = vec![view(default, None, None, None)];
    for step in state
        .store
        .list_steps(tournament.id)
        .await
        .map_err(write_error)?
    {
        let own = configs.iter().find(|c| c.step_id == Some(step.id));
        let effective = effective_config(&configs, step.id);
        let deadline = phase_deadline(&state, &step, effective).await?;
        views.push(view(own, default, Some(step.id), deadline));
    }
    Ok(HttpResponse::Ok().json(views))
}

fn tournament_over(status: TournamentStatus) -> bool {
    matches!(
        status,
        TournamentStatus::Finished | TournamentStatus::Cancelled
    )
}

/// Règle le défaut du tournoi (administrateur).
#[utoipa::path(
    put,
    path = "/tournaments/{id}/prediction-config",
    tag = "predictions",
    security(("bearer" = [])),
    params(("id" = Uuid, Path, description = "Identifiant du tournoi")),
    request_body = ConfigRequest,
    responses(
        (status = 200, description = "Réglage enregistré", body = ConfigView),
        (status = 400, description = "Requête invalide", body = ErrorResponse),
        (status = 401, description = "Jeton d'accès refusé", body = ErrorResponse),
        (status = 403, description = "Réservé aux administrateurs", body = ErrorResponse),
        (status = 404, description = "Tournoi introuvable", body = ErrorResponse),
        (status = 409, description = "Tournoi terminé ou annulé", body = ErrorResponse),
    ),
)]
#[put("/tournaments/{id}/prediction-config")]
async fn put_tournament_config(
    state: web::Data<AppState>,
    claims: web::ReqData<Claims>,
    id: web::Path<Uuid>,
    body: web::Json<ConfigRequest>,
) -> Result<HttpResponse, ApiError> {
    require_admin(&state, &claims).await?;
    let tournament = find_tournament(&state, *id).await?;
    if tournament_over(tournament.status) {
        return Err(ApiError::PickemLocked);
    }
    let mut input = validate(&body, false, &now_rfc3339())?;
    input.tournament_id = tournament.id;
    let saved = state
        .store
        .pickem()
        .upsert_prediction_config(input)
        .await
        .map_err(write_error)?;
    Ok(HttpResponse::Ok().json(view(Some(&saved), None, None, None)))
}

/// Règle une étape, qui l'emporte sur le défaut du tournoi (administrateur). Impossible une
/// fois l'étape commencée : les pronostics déjà posés ne changent pas de règle en route.
#[utoipa::path(
    put,
    path = "/tournaments/{id}/steps/{step_id}/prediction-config",
    tag = "predictions",
    security(("bearer" = [])),
    params(
        ("id" = Uuid, Path, description = "Identifiant du tournoi"),
        ("step_id" = Uuid, Path, description = "Identifiant de l'étape"),
    ),
    request_body = ConfigRequest,
    responses(
        (status = 200, description = "Réglage enregistré", body = ConfigView),
        (status = 400, description = "Requête invalide", body = ErrorResponse),
        (status = 401, description = "Jeton d'accès refusé", body = ErrorResponse),
        (status = 403, description = "Réservé aux administrateurs", body = ErrorResponse),
        (status = 404, description = "Tournoi ou étape introuvable", body = ErrorResponse),
        (status = 409, description = "Étape commencée", body = ErrorResponse),
    ),
)]
#[put("/tournaments/{id}/steps/{step_id}/prediction-config")]
async fn put_step_config(
    state: web::Data<AppState>,
    claims: web::ReqData<Claims>,
    path: web::Path<(Uuid, Uuid)>,
    body: web::Json<ConfigRequest>,
) -> Result<HttpResponse, ApiError> {
    require_admin(&state, &claims).await?;
    let (tournament_id, step_id) = path.into_inner();
    let tournament = find_tournament(&state, tournament_id).await?;
    let step = open_step(&state, tournament_id, step_id, tournament.status).await?;
    let mut input = validate(&body, true, &now_rfc3339())?;
    input.tournament_id = tournament.id;
    input.step_id = Some(step.id);
    let saved = state
        .store
        .pickem()
        .upsert_prediction_config(input)
        .await
        .map_err(write_error)?;
    let deadline = phase_deadline(&state, &step, Some(&saved)).await?;
    Ok(HttpResponse::Ok().json(view(Some(&saved), None, Some(step.id), deadline)))
}

/// Retire le réglage d'une étape : elle reprend celui du tournoi (administrateur).
#[utoipa::path(
    delete,
    path = "/tournaments/{id}/steps/{step_id}/prediction-config",
    tag = "predictions",
    security(("bearer" = [])),
    params(
        ("id" = Uuid, Path, description = "Identifiant du tournoi"),
        ("step_id" = Uuid, Path, description = "Identifiant de l'étape"),
    ),
    responses(
        (status = 204, description = "Réglage retiré"),
        (status = 401, description = "Jeton d'accès refusé", body = ErrorResponse),
        (status = 403, description = "Réservé aux administrateurs", body = ErrorResponse),
        (status = 404, description = "Tournoi, étape ou réglage introuvable", body = ErrorResponse),
        (status = 409, description = "Étape commencée", body = ErrorResponse),
    ),
)]
#[delete("/tournaments/{id}/steps/{step_id}/prediction-config")]
async fn delete_step_config(
    state: web::Data<AppState>,
    claims: web::ReqData<Claims>,
    path: web::Path<(Uuid, Uuid)>,
) -> Result<HttpResponse, ApiError> {
    require_admin(&state, &claims).await?;
    let (tournament_id, step_id) = path.into_inner();
    let tournament = find_tournament(&state, tournament_id).await?;
    open_step(&state, tournament_id, step_id, tournament.status).await?;
    let deleted = state
        .store
        .pickem()
        .delete_prediction_config(tournament_id, step_id)
        .await
        .map_err(write_error)?;
    if deleted {
        Ok(HttpResponse::NoContent().finish())
    } else {
        Err(ApiError::NotFound)
    }
}

/// Étape du tournoi dont le réglage peut encore changer.
async fn open_step(
    state: &AppState,
    tournament_id: Uuid,
    step_id: Uuid,
    status: TournamentStatus,
) -> Result<crate::store::Step, ApiError> {
    let step = state
        .store
        .find_step(step_id)
        .await
        .map_err(write_error)?
        .filter(|step| step.tournament_id == tournament_id)
        .ok_or(ApiError::NotFound)?;
    if tournament_over(status) || step.status != StepStatus::Pending {
        return Err(ApiError::PickemLocked);
    }
    Ok(step)
}
