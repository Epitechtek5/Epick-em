//! Paginated cross-tournament match schedule for signed-in accounts.

use crate::auth::{AppState, Claims};
use crate::error::{ApiError, ErrorResponse};
use crate::store::{AgendaFilter, AgendaMatch, MatchStatus};
use crate::team_io::normalize_timestamp;
use actix_web::{HttpResponse, get, web};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};
use utoipa_actix_web::service_config::ServiceConfig;
use uuid::Uuid;

pub fn routes(cfg: &mut ServiceConfig) {
    cfg.service(list_agenda);
}

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
struct AgendaQuery {
    tournament_id: Option<Uuid>,
    game_id: Option<Uuid>,
    status: Option<MatchStatus>,
    /// Inclusive UTC timestamp, using scheduled time or actual start when unscheduled.
    from: Option<String>,
    /// Exclusive UTC timestamp. Undated matches are only returned without date bounds.
    until: Option<String>,
    /// Only matches played by the account or its tournament team.
    #[serde(default)]
    mine: bool,
    /// Only matches accepting a winner or ranking prediction at the time of this request.
    #[serde(default)]
    predictable: bool,
    /// Opaque continuation returned by the preceding page.
    cursor: Option<String>,
    /// Page size, 1–100 (default 30).
    limit: Option<usize>,
}

fn invalid(field: &'static str) -> ApiError {
    ApiError::Validation(vec![(field, "Invalid agenda filter".into())])
}

fn date(field: &'static str, text: Option<&str>) -> Result<Option<String>, ApiError> {
    text.map(|s| normalize_timestamp(s).ok_or_else(|| invalid(field)))
        .transpose()
}

impl AgendaQuery {
    fn filter(self) -> Result<AgendaFilter, ApiError> {
        let from = date("from", self.from.as_deref())?;
        let until = date("until", self.until.as_deref())?;
        if matches!((&from, &until), (Some(start), Some(end)) if start >= end) {
            return Err(invalid("until"));
        }
        let limit = self.limit.unwrap_or(30);
        if !(1..=100).contains(&limit) {
            return Err(invalid("limit"));
        }
        let after = self
            .cursor
            .map(|cursor| {
                let (time, id) = cursor.split_once('~').ok_or_else(|| invalid("cursor"))?;
                let at = date("cursor", (!time.is_empty()).then_some(time))?;
                Ok::<_, ApiError>((at, Uuid::parse_str(id).map_err(|_| invalid("cursor"))?))
            })
            .transpose()?;
        Ok(AgendaFilter {
            from,
            until,
            after,
            limit,
            mine: self.mine,
            predictable: self.predictable,
            status: self.status,
            game_id: self.game_id,
            tournament_id: self.tournament_id,
        })
    }
}

#[derive(Serialize, ToSchema)]
struct AgendaPage {
    items: Vec<AgendaMatch>,
    next_cursor: Option<String>,
}

#[utoipa::path(get, path = "/agenda", tag = "matches", security(("bearer" = [])),
    params(AgendaQuery), responses(
        (status = 200, description = "Visible matches ordered by time, undated last", body = AgendaPage),
        (status = 400, description = "Invalid filter or cursor", body = ErrorResponse),
        (status = 401, description = "Authentication required", body = ErrorResponse)
    )
)]
#[get("/agenda")]
async fn list_agenda(
    state: web::Data<AppState>,
    claims: web::ReqData<Claims>,
    query: web::Query<AgendaQuery>,
) -> Result<HttpResponse, ApiError> {
    let filter = query.into_inner().filter()?;
    let user = state
        .store
        .find_user_by_id(claims.sub)
        .await
        .map_err(ApiError::internal)?
        .ok_or(ApiError::Unauthorized)?;
    let mut items = state
        .store
        .agenda(&user, &filter)
        .await
        .map_err(ApiError::internal)?;
    let next_cursor = if items.len() > filter.limit {
        items.truncate(filter.limit);
        items
            .last()
            .map(|m| format!("{}~{}", m.time().unwrap_or_default(), m.id))
    } else {
        None
    };
    Ok(HttpResponse::Ok().json(AgendaPage { items, next_cursor }))
}
