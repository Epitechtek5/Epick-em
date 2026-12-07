//! Saisons des spectateurs : un classement commun à plusieurs tournois.
//!
//! Un administrateur crée les saisons et y rattache des tournois (un tournoi appartient à une
//! saison au plus). Le classement d'une saison additionne les points des pronostics et du
//! Pick'em de ses tournois ; tout compte connecté le consulte.

use crate::auth::{AppState, Claims};
use crate::error::{ApiError, ErrorResponse};
use crate::predictions::{LeaderboardRow, Pagination, leaderboard};
use crate::store::{LeaderboardFilter, Season, SeasonInput, StoreError};
use crate::team_io::normalize_timestamp;
use crate::tournaments::find_tournament;
use crate::users::require_admin;
use actix_web::{HttpResponse, delete, get, patch, post, put, web};
use serde::Deserialize;
use utoipa::ToSchema;
use utoipa_actix_web::service_config::ServiceConfig;
use uuid::Uuid;

const NAME_MAX: usize = 100;

/// Routes des saisons, avec leur documentation OpenAPI.
pub fn routes(cfg: &mut ServiceConfig) {
    cfg.service(list_seasons)
        .service(create_season)
        .service(get_season)
        .service(update_season)
        .service(delete_season)
        .service(add_tournament)
        .service(remove_tournament)
        .service(season_leaderboard);
}

fn store_error(err: StoreError) -> ApiError {
    ApiError::internal(err)
}

#[derive(Deserialize, ToSchema)]
struct SeasonRequest {
    /// Nom (1 à 100 caractères).
    name: String,
    /// Début et fin, RFC 3339 en UTC (suffixe `Z`) ; la fin suit le début.
    starts_at: String,
    ends_at: String,
}

fn validate(body: &SeasonRequest) -> Result<SeasonInput, ApiError> {
    let mut errors = Vec::new();
    let name = body.name.trim();
    if name.is_empty() || name.chars().count() > NAME_MAX {
        errors.push((
            "name",
            format!("Un nom de 1 à {NAME_MAX} caractères est attendu."),
        ));
    }
    let starts_at = normalize_timestamp(&body.starts_at);
    let ends_at = normalize_timestamp(&body.ends_at);
    for (field, value) in [("starts_at", &starts_at), ("ends_at", &ends_at)] {
        if value.is_none() {
            errors.push((
                field,
                "Horodatage RFC 3339 en UTC attendu (suffixe Z).".into(),
            ));
        }
    }
    if let (Some(start), Some(end)) = (&starts_at, &ends_at)
        && end <= start
    {
        errors.push(("ends_at", "La fin doit suivre le début.".into()));
    }
    match (errors.is_empty(), starts_at, ends_at) {
        (true, Some(starts_at), Some(ends_at)) => Ok(SeasonInput {
            name: name.to_string(),
            starts_at,
            ends_at,
        }),
        _ => Err(ApiError::Validation(errors)),
    }
}

async fn find_season(state: &AppState, id: Uuid) -> Result<Season, ApiError> {
    state
        .store
        .spectator()
        .find_season(id)
        .await
        .map_err(store_error)?
        .ok_or(ApiError::NotFound)
}

/// Saisons, de la plus récente à la plus ancienne.
#[utoipa::path(
    get,
    path = "/seasons",
    tag = "seasons",
    security(("bearer" = [])),
    responses(
        (status = 200, description = "Saisons", body = Vec<Season>),
        (status = 401, description = "Jeton d'accès refusé", body = ErrorResponse),
    ),
)]
#[get("/seasons")]
async fn list_seasons(state: web::Data<AppState>) -> Result<HttpResponse, ApiError> {
    let seasons = state
        .store
        .spectator()
        .list_seasons()
        .await
        .map_err(store_error)?;
    Ok(HttpResponse::Ok().json(seasons))
}

/// Crée une saison (administrateur).
#[utoipa::path(
    post,
    path = "/seasons",
    tag = "seasons",
    security(("bearer" = [])),
    request_body = SeasonRequest,
    responses(
        (status = 201, description = "Saison créée", body = Season),
        (status = 400, description = "Champs invalides", body = ErrorResponse),
        (status = 401, description = "Jeton d'accès refusé", body = ErrorResponse),
        (status = 403, description = "Réservé aux administrateurs", body = ErrorResponse),
    ),
)]
#[post("/seasons")]
async fn create_season(
    state: web::Data<AppState>,
    claims: web::ReqData<Claims>,
    body: web::Json<SeasonRequest>,
) -> Result<HttpResponse, ApiError> {
    require_admin(&state, &claims).await?;
    let input = validate(&body)?;
    let season = state
        .store
        .spectator()
        .create_season(input)
        .await
        .map_err(store_error)?;
    Ok(HttpResponse::Created().json(season))
}

/// Une saison et ses tournois.
#[utoipa::path(
    get,
    path = "/seasons/{id}",
    tag = "seasons",
    security(("bearer" = [])),
    params(("id" = Uuid, Path, description = "Identifiant de la saison")),
    responses(
        (status = 200, description = "Saison", body = Season),
        (status = 401, description = "Jeton d'accès refusé", body = ErrorResponse),
        (status = 404, description = "Saison introuvable", body = ErrorResponse),
    ),
)]
#[get("/seasons/{id}")]
async fn get_season(
    state: web::Data<AppState>,
    id: web::Path<Uuid>,
) -> Result<HttpResponse, ApiError> {
    Ok(HttpResponse::Ok().json(find_season(&state, *id).await?))
}

/// Modifie le nom et les dates d'une saison (administrateur).
#[utoipa::path(
    patch,
    path = "/seasons/{id}",
    tag = "seasons",
    security(("bearer" = [])),
    params(("id" = Uuid, Path, description = "Identifiant de la saison")),
    request_body = SeasonRequest,
    responses(
        (status = 200, description = "Saison modifiée", body = Season),
        (status = 400, description = "Champs invalides", body = ErrorResponse),
        (status = 401, description = "Jeton d'accès refusé", body = ErrorResponse),
        (status = 403, description = "Réservé aux administrateurs", body = ErrorResponse),
        (status = 404, description = "Saison introuvable", body = ErrorResponse),
    ),
)]
#[patch("/seasons/{id}")]
async fn update_season(
    state: web::Data<AppState>,
    claims: web::ReqData<Claims>,
    id: web::Path<Uuid>,
    body: web::Json<SeasonRequest>,
) -> Result<HttpResponse, ApiError> {
    require_admin(&state, &claims).await?;
    let input = validate(&body)?;
    let season = state
        .store
        .spectator()
        .update_season(*id, input)
        .await
        .map_err(store_error)?
        .ok_or(ApiError::NotFound)?;
    Ok(HttpResponse::Ok().json(season))
}

/// Supprime une saison (administrateur) ; ses tournois et leurs points restent.
#[utoipa::path(
    delete,
    path = "/seasons/{id}",
    tag = "seasons",
    security(("bearer" = [])),
    params(("id" = Uuid, Path, description = "Identifiant de la saison")),
    responses(
        (status = 204, description = "Saison supprimée"),
        (status = 401, description = "Jeton d'accès refusé", body = ErrorResponse),
        (status = 403, description = "Réservé aux administrateurs", body = ErrorResponse),
        (status = 404, description = "Saison introuvable", body = ErrorResponse),
    ),
)]
#[delete("/seasons/{id}")]
async fn delete_season(
    state: web::Data<AppState>,
    claims: web::ReqData<Claims>,
    id: web::Path<Uuid>,
) -> Result<HttpResponse, ApiError> {
    require_admin(&state, &claims).await?;
    if state
        .store
        .spectator()
        .delete_season(*id)
        .await
        .map_err(store_error)?
    {
        Ok(HttpResponse::NoContent().finish())
    } else {
        Err(ApiError::NotFound)
    }
}

/// Rattache un tournoi à la saison (administrateur) ; il quitte sa saison précédente.
#[utoipa::path(
    put,
    path = "/seasons/{id}/tournaments/{tournament_id}",
    tag = "seasons",
    security(("bearer" = [])),
    params(
        ("id" = Uuid, Path, description = "Identifiant de la saison"),
        ("tournament_id" = Uuid, Path, description = "Identifiant du tournoi"),
    ),
    responses(
        (status = 200, description = "Saison et ses tournois", body = Season),
        (status = 401, description = "Jeton d'accès refusé", body = ErrorResponse),
        (status = 403, description = "Réservé aux administrateurs", body = ErrorResponse),
        (status = 404, description = "Saison ou tournoi introuvable", body = ErrorResponse),
    ),
)]
#[put("/seasons/{id}/tournaments/{tournament_id}")]
async fn add_tournament(
    state: web::Data<AppState>,
    claims: web::ReqData<Claims>,
    path: web::Path<(Uuid, Uuid)>,
) -> Result<HttpResponse, ApiError> {
    require_admin(&state, &claims).await?;
    let (id, tournament_id) = path.into_inner();
    find_tournament(&state, tournament_id).await?;
    let season = state
        .store
        .spectator()
        .add_season_tournament(id, tournament_id)
        .await
        .map_err(store_error)?
        .ok_or(ApiError::NotFound)?;
    Ok(HttpResponse::Ok().json(season))
}

/// Retire un tournoi de la saison (administrateur).
#[utoipa::path(
    delete,
    path = "/seasons/{id}/tournaments/{tournament_id}",
    tag = "seasons",
    security(("bearer" = [])),
    params(
        ("id" = Uuid, Path, description = "Identifiant de la saison"),
        ("tournament_id" = Uuid, Path, description = "Identifiant du tournoi"),
    ),
    responses(
        (status = 204, description = "Tournoi retiré"),
        (status = 401, description = "Jeton d'accès refusé", body = ErrorResponse),
        (status = 403, description = "Réservé aux administrateurs", body = ErrorResponse),
        (status = 404, description = "Tournoi absent de la saison", body = ErrorResponse),
    ),
)]
#[delete("/seasons/{id}/tournaments/{tournament_id}")]
async fn remove_tournament(
    state: web::Data<AppState>,
    claims: web::ReqData<Claims>,
    path: web::Path<(Uuid, Uuid)>,
) -> Result<HttpResponse, ApiError> {
    require_admin(&state, &claims).await?;
    let (id, tournament_id) = path.into_inner();
    if state
        .store
        .spectator()
        .remove_season_tournament(id, tournament_id)
        .await
        .map_err(store_error)?
    {
        Ok(HttpResponse::NoContent().finish())
    } else {
        Err(ApiError::NotFound)
    }
}

/// Classement des spectateurs sur les tournois de la saison.
#[utoipa::path(
    get,
    path = "/seasons/{id}/leaderboard",
    tag = "seasons",
    security(("bearer" = [])),
    params(("id" = Uuid, Path, description = "Identifiant de la saison"), Pagination),
    responses(
        (status = 200, description = "Classement", body = Vec<LeaderboardRow>),
        (status = 400, description = "Paramètres invalides", body = ErrorResponse),
        (status = 401, description = "Jeton d'accès refusé", body = ErrorResponse),
        (status = 404, description = "Saison introuvable", body = ErrorResponse),
    ),
)]
#[get("/seasons/{id}/leaderboard")]
async fn season_leaderboard(
    state: web::Data<AppState>,
    id: web::Path<Uuid>,
    page: web::Query<Pagination>,
) -> Result<HttpResponse, ApiError> {
    let season = find_season(&state, *id).await?;
    let filter = LeaderboardFilter {
        tournament_ids: Some(season.tournament_ids),
        user_ids: None,
    };
    leaderboard(&state, filter, &page).await
}
