//! Historique des points et récompenses des spectateurs.
//!
//! L'historique explique chaque changement de points (match ou question, anciennes et nouvelles
//! valeurs, raison, révision) ; son `id` croissant sert de curseur : après une reconnexion, un
//! client relit `?after=<dernier id reçu>` pour rattraper ce qu'il a manqué.

use crate::auth::{AppState, Claims};
use crate::error::{ApiError, ErrorResponse};
use crate::store::{Award, LedgerEntry, LedgerQuery};
use crate::tournaments::find_tournament;
use actix_web::{HttpResponse, get, web};
use serde::Deserialize;
use utoipa::IntoParams;
use utoipa_actix_web::service_config::ServiceConfig;
use uuid::Uuid;

const DEFAULT_LIMIT: i64 = 100;
const MAX_LIMIT: i64 = 500;

/// Routes de l'historique et des récompenses, avec leur documentation OpenAPI.
pub fn routes(cfg: &mut ServiceConfig) {
    cfg.service(my_history)
        .service(my_awards)
        .service(tournament_awards);
}

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
struct HistoryQuery {
    /// Seulement ce tournoi.
    tournament_id: Option<Uuid>,
    /// Lignes d'`id` strictement supérieur (0 par défaut) : curseur de reprise.
    after: Option<i64>,
    /// Nombre de lignes (1 à 500, 100 par défaut).
    limit: Option<i64>,
}

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
struct AwardsQuery {
    /// Inclure les récompenses révoquées par une correction (`false` par défaut).
    #[serde(default)]
    include_revoked: bool,
}

/// Mon historique des points, par `id` croissant.
#[utoipa::path(
    get,
    path = "/me/score-history",
    tag = "predictions",
    security(("bearer" = [])),
    params(HistoryQuery),
    responses(
        (status = 200, description = "Changements de points", body = Vec<LedgerEntry>),
        (status = 400, description = "Paramètres invalides", body = ErrorResponse),
        (status = 401, description = "Jeton d'accès refusé", body = ErrorResponse),
    ),
)]
#[get("/me/score-history")]
async fn my_history(
    state: web::Data<AppState>,
    claims: web::ReqData<Claims>,
    query: web::Query<HistoryQuery>,
) -> Result<HttpResponse, ApiError> {
    let limit = query.limit.unwrap_or(DEFAULT_LIMIT);
    if !(1..=MAX_LIMIT).contains(&limit) {
        return Err(ApiError::Validation(vec![(
            "limit",
            format!("Un entier de 1 à {MAX_LIMIT} est attendu."),
        )]));
    }
    let entries = state
        .store
        .spectator()
        .list_ledger(LedgerQuery {
            user_id: Some(claims.sub),
            tournament_id: query.tournament_id,
            after: query.after.unwrap_or(0).max(0),
            limit,
        })
        .await
        .map_err(ApiError::internal)?;
    Ok(HttpResponse::Ok().json(entries))
}

/// Mes récompenses, tous tournois confondus.
#[utoipa::path(
    get,
    path = "/me/awards",
    tag = "predictions",
    security(("bearer" = [])),
    params(AwardsQuery),
    responses(
        (status = 200, description = "Récompenses", body = Vec<Award>),
        (status = 401, description = "Jeton d'accès refusé", body = ErrorResponse),
    ),
)]
#[get("/me/awards")]
async fn my_awards(
    state: web::Data<AppState>,
    claims: web::ReqData<Claims>,
    query: web::Query<AwardsQuery>,
) -> Result<HttpResponse, ApiError> {
    let awards = state
        .store
        .spectator()
        .list_awards(None, Some(claims.sub), query.include_revoked)
        .await
        .map_err(ApiError::internal)?;
    Ok(HttpResponse::Ok().json(awards))
}

/// Récompenses d'un tournoi : titres et badges de ses spectateurs.
#[utoipa::path(
    get,
    path = "/tournaments/{id}/awards",
    tag = "predictions",
    security(("bearer" = [])),
    params(("id" = Uuid, Path, description = "Identifiant du tournoi"), AwardsQuery),
    responses(
        (status = 200, description = "Récompenses", body = Vec<Award>),
        (status = 401, description = "Jeton d'accès refusé", body = ErrorResponse),
        (status = 404, description = "Tournoi introuvable", body = ErrorResponse),
    ),
)]
#[get("/tournaments/{id}/awards")]
async fn tournament_awards(
    state: web::Data<AppState>,
    id: web::Path<Uuid>,
    query: web::Query<AwardsQuery>,
) -> Result<HttpResponse, ApiError> {
    find_tournament(&state, *id).await?;
    let awards = state
        .store
        .spectator()
        .list_awards(Some(*id), None, query.include_revoked)
        .await
        .map_err(ApiError::internal)?;
    Ok(HttpResponse::Ok().json(awards))
}
