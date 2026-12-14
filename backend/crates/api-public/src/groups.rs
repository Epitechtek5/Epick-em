//! Groupes privés d'amis spectateurs : un classement entre membres et les pronostics nommés des
//! amis, visibles seulement une fois fermés.
//!
//! Le propriétaire crée le groupe (il en est le premier membre) et invite par l'infrastructure
//! commune des invitations (`type: "group"`, à un compte ou par lien). Un membre quitte le groupe
//! quand il veut ; le propriétaire retire un membre, renomme ou supprime le groupe, mais ne le
//! quitte pas. Un groupe est introuvable (404) pour qui n'en est pas membre.

use crate::auth::{AppState, Claims};
use crate::error::{ApiError, ErrorResponse};
use crate::predictions::{
    LeaderboardRow, NamedPrediction, Pagination, leaderboard, locked, tournament_match, usernames,
};
use crate::store::{Answer, Group, LeaderboardFilter, StoreError, now_rfc3339};
use crate::tournaments::find_tournament;
use actix_web::{HttpResponse, delete, get, patch, post, web};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};
use utoipa_actix_web::service_config::ServiceConfig;
use uuid::Uuid;

const NAME_MAX: usize = 100;

/// Routes des groupes d'amis, avec leur documentation OpenAPI.
pub fn routes(cfg: &mut ServiceConfig) {
    cfg.service(create_group)
        .service(my_groups)
        .service(get_group)
        .service(rename_group)
        .service(delete_group)
        .service(remove_member)
        .service(group_leaderboard)
        .service(group_match_predictions)
        .service(group_question_answers);
}

fn store_error(err: StoreError) -> ApiError {
    ApiError::internal(err)
}

#[derive(Deserialize, ToSchema)]
struct GroupRequest {
    /// Nom du groupe (1 à 100 caractères).
    name: String,
}

/// Membre d'un groupe.
#[derive(Serialize, ToSchema)]
struct GroupMember {
    user_id: Uuid,
    username: Option<String>,
}

/// Groupe d'amis, vu par un de ses membres.
#[derive(Serialize, ToSchema)]
struct GroupView {
    id: Uuid,
    name: String,
    owner_id: Uuid,
    members: Vec<GroupMember>,
    created_at: String,
    updated_at: String,
}

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
struct GroupLeaderboardQuery {
    /// Classement d'un seul tournoi (exclusif avec `season_id`).
    tournament_id: Option<Uuid>,
    /// Classement d'une saison (exclusif avec `tournament_id`).
    season_id: Option<Uuid>,
    /// Nombre de lignes renvoyées (1 à 100, 50 par défaut).
    limit: Option<i64>,
    /// Nombre de lignes ignorées (0 par défaut).
    offset: Option<i64>,
}

/// Pronostics des membres du groupe sur un match.
#[derive(Serialize, ToSchema)]
struct GroupPredictions {
    /// Les pronostics ne sont nommés qu'une fois le match fermé.
    locked: bool,
    /// Pronostics des membres ; vide avant le verrouillage.
    predictions: Vec<NamedPrediction>,
}

#[derive(Serialize, ToSchema)]
struct NamedAnswer {
    #[serde(flatten)]
    #[schema(inline)]
    answer: Answer,
    username: Option<String>,
}

/// Réponses des membres du groupe à une question.
#[derive(Serialize, ToSchema)]
struct GroupAnswers {
    /// Les réponses ne sont nommées qu'une fois la question fermée.
    locked: bool,
    /// Réponses des membres ; vide avant le verrouillage.
    answers: Vec<NamedAnswer>,
}

fn validate_name(name: &str) -> Result<String, ApiError> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > NAME_MAX {
        return Err(ApiError::Validation(vec![(
            "name",
            format!("Un nom de 1 à {NAME_MAX} caractères est attendu."),
        )]));
    }
    Ok(name.to_string())
}

/// Le groupe, si l'appelant en est membre ; sinon il reste introuvable.
pub(crate) async fn member_group(
    state: &AppState,
    claims: &Claims,
    id: Uuid,
) -> Result<Group, ApiError> {
    state
        .store
        .spectator()
        .find_group(id)
        .await
        .map_err(store_error)?
        .filter(|g| g.member_ids.contains(&claims.sub))
        .ok_or(ApiError::NotFound)
}

/// Le groupe, si l'appelant en est le propriétaire.
async fn owned_group(state: &AppState, claims: &Claims, id: Uuid) -> Result<Group, ApiError> {
    let group = member_group(state, claims, id).await?;
    if group.owner_id != claims.sub {
        return Err(ApiError::Forbidden);
    }
    Ok(group)
}

async fn view(state: &AppState, group: Group) -> Result<GroupView, ApiError> {
    let names = usernames(state, group.member_ids.iter().copied()).await?;
    Ok(GroupView {
        id: group.id,
        name: group.name,
        owner_id: group.owner_id,
        members: group
            .member_ids
            .into_iter()
            .map(|user_id| GroupMember {
                username: names.get(&user_id).cloned(),
                user_id,
            })
            .collect(),
        created_at: group.created_at,
        updated_at: group.updated_at,
    })
}

/// Crée un groupe ; l'appelant en est le propriétaire et le premier membre.
#[utoipa::path(
    post,
    path = "/groups",
    tag = "groups",
    security(("bearer" = [])),
    request_body = GroupRequest,
    responses(
        (status = 201, description = "Groupe créé", body = GroupView),
        (status = 400, description = "Nom invalide", body = ErrorResponse),
        (status = 401, description = "Jeton d'accès refusé", body = ErrorResponse),
    ),
)]
#[post("/groups")]
async fn create_group(
    state: web::Data<AppState>,
    claims: web::ReqData<Claims>,
    body: web::Json<GroupRequest>,
) -> Result<HttpResponse, ApiError> {
    let name = validate_name(&body.name)?;
    let group = state
        .store
        .spectator()
        .create_group(claims.sub, name)
        .await
        .map_err(store_error)?;
    Ok(HttpResponse::Created().json(view(&state, group).await?))
}

/// Mes groupes.
#[utoipa::path(
    get,
    path = "/groups",
    tag = "groups",
    security(("bearer" = [])),
    responses(
        (status = 200, description = "Groupes dont je suis membre", body = Vec<GroupView>),
        (status = 401, description = "Jeton d'accès refusé", body = ErrorResponse),
    ),
)]
#[get("/groups")]
async fn my_groups(
    state: web::Data<AppState>,
    claims: web::ReqData<Claims>,
) -> Result<HttpResponse, ApiError> {
    let groups = state
        .store
        .spectator()
        .list_user_groups(claims.sub)
        .await
        .map_err(store_error)?;
    let mut views = Vec::with_capacity(groups.len());
    for group in groups {
        views.push(view(&state, group).await?);
    }
    Ok(HttpResponse::Ok().json(views))
}

/// Un groupe dont je suis membre.
#[utoipa::path(
    get,
    path = "/groups/{id}",
    tag = "groups",
    security(("bearer" = [])),
    params(("id" = Uuid, Path, description = "Identifiant du groupe")),
    responses(
        (status = 200, description = "Groupe", body = GroupView),
        (status = 401, description = "Jeton d'accès refusé", body = ErrorResponse),
        (status = 404, description = "Groupe introuvable ou non membre", body = ErrorResponse),
    ),
)]
#[get("/groups/{id}")]
async fn get_group(
    state: web::Data<AppState>,
    claims: web::ReqData<Claims>,
    id: web::Path<Uuid>,
) -> Result<HttpResponse, ApiError> {
    let group = member_group(&state, &claims, *id).await?;
    Ok(HttpResponse::Ok().json(view(&state, group).await?))
}

/// Renomme le groupe (propriétaire).
#[utoipa::path(
    patch,
    path = "/groups/{id}",
    tag = "groups",
    security(("bearer" = [])),
    params(("id" = Uuid, Path, description = "Identifiant du groupe")),
    request_body = GroupRequest,
    responses(
        (status = 200, description = "Groupe renommé", body = GroupView),
        (status = 400, description = "Nom invalide", body = ErrorResponse),
        (status = 401, description = "Jeton d'accès refusé", body = ErrorResponse),
        (status = 403, description = "Réservé au propriétaire", body = ErrorResponse),
        (status = 404, description = "Groupe introuvable ou non membre", body = ErrorResponse),
    ),
)]
#[patch("/groups/{id}")]
async fn rename_group(
    state: web::Data<AppState>,
    claims: web::ReqData<Claims>,
    id: web::Path<Uuid>,
    body: web::Json<GroupRequest>,
) -> Result<HttpResponse, ApiError> {
    owned_group(&state, &claims, *id).await?;
    let name = validate_name(&body.name)?;
    let group = state
        .store
        .spectator()
        .rename_group(*id, name)
        .await
        .map_err(store_error)?
        .ok_or(ApiError::NotFound)?;
    Ok(HttpResponse::Ok().json(view(&state, group).await?))
}

/// Supprime le groupe (propriétaire). Les points de chacun ne changent pas.
#[utoipa::path(
    delete,
    path = "/groups/{id}",
    tag = "groups",
    security(("bearer" = [])),
    params(("id" = Uuid, Path, description = "Identifiant du groupe")),
    responses(
        (status = 204, description = "Groupe supprimé"),
        (status = 401, description = "Jeton d'accès refusé", body = ErrorResponse),
        (status = 403, description = "Réservé au propriétaire", body = ErrorResponse),
        (status = 404, description = "Groupe introuvable ou non membre", body = ErrorResponse),
    ),
)]
#[delete("/groups/{id}")]
async fn delete_group(
    state: web::Data<AppState>,
    claims: web::ReqData<Claims>,
    id: web::Path<Uuid>,
) -> Result<HttpResponse, ApiError> {
    owned_group(&state, &claims, *id).await?;
    state
        .store
        .spectator()
        .delete_group(*id)
        .await
        .map_err(store_error)?;
    Ok(HttpResponse::NoContent().finish())
}

/// Retire un membre : le propriétaire retire n'importe quel autre membre, un membre se retire
/// lui-même (quitter le groupe). Le propriétaire ne quitte pas son groupe : il le supprime.
#[utoipa::path(
    operation_id = "remove_group_member",
    delete,
    path = "/groups/{id}/members/{user_id}",
    tag = "groups",
    security(("bearer" = [])),
    params(
        ("id" = Uuid, Path, description = "Identifiant du groupe"),
        ("user_id" = Uuid, Path, description = "Membre à retirer"),
    ),
    responses(
        (status = 204, description = "Membre retiré"),
        (status = 401, description = "Jeton d'accès refusé", body = ErrorResponse),
        (status = 403, description = "Ni propriétaire ni soi-même", body = ErrorResponse),
        (status = 404, description = "Groupe introuvable, non membre ou membre absent", body = ErrorResponse),
        (status = 409, description = "Le propriétaire ne quitte pas son groupe", body = ErrorResponse),
    ),
)]
#[delete("/groups/{id}/members/{user_id}")]
async fn remove_member(
    state: web::Data<AppState>,
    claims: web::ReqData<Claims>,
    path: web::Path<(Uuid, Uuid)>,
) -> Result<HttpResponse, ApiError> {
    let (id, user_id) = path.into_inner();
    let group = member_group(&state, &claims, id).await?;
    if user_id == group.owner_id {
        return Err(ApiError::GroupOwnerCannotLeave);
    }
    if user_id != claims.sub && group.owner_id != claims.sub {
        return Err(ApiError::Forbidden);
    }
    let removed = state
        .store
        .spectator()
        .remove_group_member(id, user_id)
        .await
        .map_err(store_error)?;
    if removed {
        Ok(HttpResponse::NoContent().finish())
    } else {
        Err(ApiError::NotFound)
    }
}

/// Classement des membres du groupe : général, d'un tournoi ou d'une saison.
#[utoipa::path(
    get,
    path = "/groups/{id}/leaderboard",
    tag = "groups",
    security(("bearer" = [])),
    params(("id" = Uuid, Path, description = "Identifiant du groupe"), GroupLeaderboardQuery),
    responses(
        (status = 200, description = "Classement des membres", body = Vec<LeaderboardRow>),
        (status = 400, description = "Paramètres invalides", body = ErrorResponse),
        (status = 401, description = "Jeton d'accès refusé", body = ErrorResponse),
        (status = 404, description = "Groupe, tournoi ou saison introuvable", body = ErrorResponse),
    ),
)]
#[get("/groups/{id}/leaderboard")]
async fn group_leaderboard(
    state: web::Data<AppState>,
    claims: web::ReqData<Claims>,
    id: web::Path<Uuid>,
    query: web::Query<GroupLeaderboardQuery>,
) -> Result<HttpResponse, ApiError> {
    let group = member_group(&state, &claims, *id).await?;
    let tournament_ids = match (query.tournament_id, query.season_id) {
        (Some(_), Some(_)) => {
            return Err(ApiError::Validation(vec![(
                "season_id",
                "Choisissez un tournoi ou une saison, pas les deux.".into(),
            )]));
        }
        (Some(tournament_id), None) => {
            find_tournament(&state, tournament_id).await?;
            Some(vec![tournament_id])
        }
        (None, Some(season_id)) => Some(
            state
                .store
                .spectator()
                .find_season(season_id)
                .await
                .map_err(store_error)?
                .ok_or(ApiError::NotFound)?
                .tournament_ids,
        ),
        (None, None) => None,
    };
    let filter = LeaderboardFilter {
        tournament_ids,
        user_ids: Some(group.member_ids),
    };
    let page = Pagination {
        limit: query.limit,
        offset: query.offset,
    };
    leaderboard(&state, filter, &page).await
}

/// Pronostics nommés des membres du groupe sur un match, une fois le match fermé.
#[utoipa::path(
    get,
    path = "/groups/{id}/tournaments/{tournament_id}/matches/{match_id}/predictions",
    tag = "groups",
    security(("bearer" = [])),
    params(
        ("id" = Uuid, Path, description = "Identifiant du groupe"),
        ("tournament_id" = Uuid, Path, description = "Identifiant du tournoi"),
        ("match_id" = Uuid, Path, description = "Identifiant du match"),
    ),
    responses(
        (status = 200, description = "Pronostics des membres", body = GroupPredictions),
        (status = 401, description = "Jeton d'accès refusé", body = ErrorResponse),
        (status = 404, description = "Groupe, tournoi ou match introuvable", body = ErrorResponse),
    ),
)]
#[get("/groups/{id}/tournaments/{tournament_id}/matches/{match_id}/predictions")]
async fn group_match_predictions(
    state: web::Data<AppState>,
    claims: web::ReqData<Claims>,
    path: web::Path<(Uuid, Uuid, Uuid)>,
) -> Result<HttpResponse, ApiError> {
    let (id, tournament_id, match_id) = path.into_inner();
    let group = member_group(&state, &claims, id).await?;
    let tournament = find_tournament(&state, tournament_id).await?;
    let (found, _, _) = tournament_match(&state, tournament_id, match_id).await?;
    if !locked(&state, &found, &tournament).await? {
        return Ok(HttpResponse::Ok().json(GroupPredictions {
            locked: false,
            predictions: Vec::new(),
        }));
    }
    let friends: Vec<_> = state
        .store
        .pickem()
        .list_match_predictions(match_id)
        .await
        .map_err(store_error)?
        .into_iter()
        .filter(|p| group.member_ids.contains(&p.user_id))
        .collect();
    let names = usernames(&state, friends.iter().map(|p| p.user_id)).await?;
    Ok(HttpResponse::Ok().json(GroupPredictions {
        locked: true,
        predictions: friends
            .into_iter()
            .map(|prediction| NamedPrediction {
                username: names.get(&prediction.user_id).cloned(),
                prediction,
            })
            .collect(),
    }))
}

/// Réponses nommées des membres du groupe à une question de Pick'em, une fois la question fermée.
#[utoipa::path(
    get,
    path = "/groups/{id}/tournaments/{tournament_id}/pickem/questions/{question_id}/answers",
    tag = "groups",
    security(("bearer" = [])),
    params(
        ("id" = Uuid, Path, description = "Identifiant du groupe"),
        ("tournament_id" = Uuid, Path, description = "Identifiant du tournoi"),
        ("question_id" = Uuid, Path, description = "Identifiant de la question"),
    ),
    responses(
        (status = 200, description = "Réponses des membres", body = GroupAnswers),
        (status = 401, description = "Jeton d'accès refusé", body = ErrorResponse),
        (status = 404, description = "Groupe, tournoi ou question introuvable", body = ErrorResponse),
    ),
)]
#[get("/groups/{id}/tournaments/{tournament_id}/pickem/questions/{question_id}/answers")]
async fn group_question_answers(
    state: web::Data<AppState>,
    claims: web::ReqData<Claims>,
    path: web::Path<(Uuid, Uuid, Uuid)>,
) -> Result<HttpResponse, ApiError> {
    let (id, tournament_id, question_id) = path.into_inner();
    let group = member_group(&state, &claims, id).await?;
    let tournament = find_tournament(&state, tournament_id).await?;
    let question = state
        .store
        .pickem()
        .find_question(question_id)
        .await
        .map_err(store_error)?
        .filter(|q| q.tournament_id == tournament_id)
        .ok_or(ApiError::NotFound)?;
    if !crate::pickem::locked_for(&state, &question, &tournament, &now_rfc3339()).await? {
        return Ok(HttpResponse::Ok().json(GroupAnswers {
            locked: false,
            answers: Vec::new(),
        }));
    }
    let friends: Vec<Answer> = state
        .store
        .pickem()
        .list_tournament_answers(tournament_id)
        .await
        .map_err(store_error)?
        .into_iter()
        .filter(|a| a.question_id == question_id && group.member_ids.contains(&a.user_id))
        .collect();
    let names = usernames(&state, friends.iter().map(|a| a.user_id)).await?;
    Ok(HttpResponse::Ok().json(GroupAnswers {
        locked: true,
        answers: friends
            .into_iter()
            .map(|answer| NamedAnswer {
                username: names.get(&answer.user_id).cloned(),
                answer,
            })
            .collect(),
    }))
}
