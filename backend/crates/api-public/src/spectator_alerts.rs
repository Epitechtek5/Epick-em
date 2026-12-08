//! Alertes des spectateurs : suivis, boîte de réception et événements du catalogue qui les
//! alimentent.
//!
//! Déclencheurs (voir `docs/notifications.md`) :
//! - [`after_resolution`], après chaque passage de résolution : points gagnés ou corrigés (une
//!   alerte par ligne d'historique, clé = identifiant de la ligne), questions annulées (aux comptes
//!   qui y avaient répondu, avec la raison), récompenses attribuées ou retirées. Un passage rejoué
//!   n'écrit rien de nouveau, donc ne prévient de rien ;
//! - [`followed_results`], après chaque changement d'un tournoi (résultat local, correction ou
//!   synchronisation d'un tournoi importé) : résultat des matchs suivis, avec une clé tirée des
//!   rangs et des points, si bien qu'une correction prévient de nouveau et un passage identique non ;
//! - [`remind_due`], à intervalle régulier : rappel avant la fermeture d'un pronostic ou d'une
//!   question, aux comptes qui suivent le match ou le tournoi et n'ont pas encore répondu.
//!
//! Le moteur ([`Notifier`]) inscrit chacun de ces événements dans la boîte de réception du
//! destinataire, une seule fois par fait, puis l'envoie par e-mail et push selon ses préférences.
//! Un arrêt entre l'écriture d'une résolution et l'envoi perd l'alerte, comme les événements
//! temps réel ; l'historique des points (`/me/score-history`) reste la référence.

use crate::auth::{AppState, Claims};
use crate::error::{ApiError, ErrorResponse};
use crate::notifications::{Audience, Event, Notifier};
use crate::resolution::ResolutionReport;
use crate::steps::find_step;
use crate::store::{
    Award, Follow, InboxItem, LedgerSource, MatchStatus, StoreError, unix_to_rfc3339,
};
use crate::tournaments::visible_tournament;
use actix_web::{HttpResponse, delete, get, post, put, web};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::collections::hash_map::Entry;
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use utoipa::{IntoParams, ToSchema};
use utoipa_actix_web::service_config::ServiceConfig;
use uuid::Uuid;

/// Délai par défaut entre le rappel et la fermeture (`SPECTATOR_REMINDER_LEAD_MINUTES`).
pub const DEFAULT_REMINDER_LEAD: Duration = Duration::from_secs(15 * 60);
/// Intervalle des passages de rappel, plus court que le délai pour n'en manquer aucun.
const REMINDER_SWEEP: Duration = Duration::from_secs(60);
const DEFAULT_PAGE: i64 = 50;
const MAX_PAGE: i64 = 200;

/// Routes des suivis et de la boîte de réception, avec leur documentation OpenAPI.
pub fn routes(cfg: &mut ServiceConfig) {
    cfg.service(follow_tournament)
        .service(unfollow_tournament)
        .service(follow_match)
        .service(unfollow_match)
        .service(my_follows)
        .service(unread_counts)
        .service(read_all)
        .service(read_one)
        .service(my_notifications);
}

// --- Déclencheurs ----------------------------------------------------------------------------

/// Points sans décimale inutile (`10`, `12.5`).
fn points_text(points: f64) -> String {
    let text = format!("{points:.2}");
    text.trim_end_matches('0').trim_end_matches('.').to_string()
}

fn award_payload(award: &Award, base: &Value) -> Value {
    let mut payload = base.clone();
    payload["award_id"] = json!(award.id);
    payload["award_kind"] = json!(award.kind.as_str());
    payload["level"] = json!(award.level);
    payload
}

/// Clé de l'attribution d'une récompense : rétablie après un retrait, elle change de date et
/// prévient de nouveau.
fn grant_key(award: &Award) -> String {
    format!("award.granted:{}:{}", award.id, award.awarded_at)
}

/// Prévient des changements écrits par un passage de résolution.
pub async fn after_resolution(notifier: &Notifier, report: &ResolutionReport) {
    if report.ledger.is_empty()
        && report.cancelled.is_empty()
        && report.awards.granted.is_empty()
        && report.awards.revoked.is_empty()
    {
        return;
    }
    if let Err(err) = notify_resolution(notifier, report).await {
        eprintln!(
            "api-public : alertes de la résolution du tournoi {} : {err}",
            report.tournament_id
        );
    }
}

async fn notify_resolution(
    notifier: &Notifier,
    report: &ResolutionReport,
) -> Result<(), StoreError> {
    let store = notifier.store();
    let Some(tournament) = store.find_tournament(report.tournament_id).await? else {
        return Ok(());
    };
    let base = json!({ "tournament_id": tournament.id, "tournament_name": tournament.name });
    let mut steps: HashMap<Uuid, Option<Uuid>> = HashMap::new();
    for entry in &report.ledger {
        // Une issue tranchée sans point (pronostic faux) n'est pas un gain.
        if entry.new_points == entry.old_points {
            continue;
        }
        let mut payload = base.clone();
        payload["ledger_id"] = json!(entry.id);
        payload["points"] = json!(points_text(entry.new_points));
        payload["old_points"] = json!(points_text(entry.old_points));
        payload["outcome"] = json!(entry.new_outcome.as_str());
        payload["reason"] = json!(entry.reason.as_str());
        let kind = match entry.source {
            LedgerSource::Prediction => {
                let step_id = match steps.get(&entry.subject_id) {
                    Some(step_id) => *step_id,
                    None => {
                        let step_id = store.find_match(entry.subject_id).await?.map(|m| m.step_id);
                        steps.insert(entry.subject_id, step_id);
                        step_id
                    }
                };
                payload["match_id"] = json!(entry.subject_id);
                payload["step_id"] = json!(step_id);
                payload["prediction_id"] = json!(entry.source_id);
                "prediction.points"
            }
            LedgerSource::Answer => {
                payload["question_id"] = json!(entry.subject_id);
                payload["answer_id"] = json!(entry.source_id);
                "pickem.points"
            }
        };
        notifier
            .deliver(Event {
                kind,
                key: format!("{kind}:{}", entry.id),
                audience: Audience::Users(vec![entry.user_id]),
                payload,
            })
            .await;
    }
    for cancellation in &report.cancelled {
        let mut payload = base.clone();
        payload["question_id"] = json!(cancellation.question_id);
        payload["reason"] = json!(cancellation.reason.as_str());
        notifier
            .deliver(Event {
                kind: "pickem.question_cancelled",
                key: format!(
                    "pickem.question_cancelled:{}:{}",
                    cancellation.question_id, cancellation.created_at
                ),
                audience: Audience::Users(cancellation.user_ids.clone()),
                payload,
            })
            .await;
    }
    for award in &report.awards.granted {
        notifier
            .deliver(Event {
                kind: "award.granted",
                key: grant_key(award),
                audience: Audience::Users(vec![award.user_id]),
                payload: award_payload(award, &base),
            })
            .await;
    }
    for award in &report.awards.revoked {
        // L'attribution retirée ne compte plus parmi les non-lus : seul le retrait reste à lire.
        store
            .alerts()
            .mark_inbox_key_read(award.user_id, &grant_key(award))
            .await?;
        notifier
            .deliver(Event {
                kind: "award.revoked",
                key: format!(
                    "award.revoked:{}:{}",
                    award.id,
                    award.revoked_at.as_deref().unwrap_or_default()
                ),
                audience: Audience::Users(vec![award.user_id]),
                payload: award_payload(award, &base),
            })
            .await;
    }
    Ok(())
}

/// Suiveurs de chaque match d'un tournoi : ceux du tournoi entier plus ceux du match.
fn followers_of(follows: &[Follow], match_id: Uuid) -> Vec<Uuid> {
    let users: BTreeSet<Uuid> = follows
        .iter()
        .filter(|f| f.match_id.is_none_or(|id| id == match_id))
        .map(|f| f.user_id)
        .collect();
    users.into_iter().collect()
}

/// Prévient les suiveurs des résultats des matchs terminés du tournoi.
pub async fn followed_results(notifier: &Notifier, tournament_id: Uuid) {
    if let Err(err) = notify_results(notifier, tournament_id).await {
        eprintln!("api-public : résultats suivis du tournoi {tournament_id} : {err}");
    }
}

async fn notify_results(notifier: &Notifier, tournament_id: Uuid) -> Result<(), StoreError> {
    let store = notifier.store();
    let follows = store.alerts().tournament_follows(tournament_id).await?;
    if follows.is_empty() {
        return Ok(());
    }
    let Some(tournament) = store.find_tournament(tournament_id).await? else {
        return Ok(());
    };
    for step in store.list_steps(tournament_id).await? {
        let finished = store
            .list_matches(step.id, None, Some(MatchStatus::Finished))
            .await?;
        if finished.is_empty() {
            continue;
        }
        let mut results: BTreeMap<Uuid, Vec<String>> = BTreeMap::new();
        for participant in store.list_step_match_participants(step.id).await? {
            results
                .entry(participant.match_id)
                .or_default()
                .push(format!(
                    "{}:{:?}:{}",
                    participant.participant_id, participant.rank, participant.points
                ));
        }
        for found in finished {
            let recipients = followers_of(&follows, found.id);
            if recipients.is_empty() {
                continue;
            }
            let mut lines = results.remove(&found.id).unwrap_or_default();
            lines.sort();
            let digest = format!("{:x}", Sha256::digest(lines.join("|").as_bytes()));
            notifier
                .deliver(Event {
                    kind: "match.followed_result",
                    key: format!("match.followed_result:{}:{}", found.id, &digest[..16]),
                    audience: Audience::Users(recipients),
                    payload: json!({
                        "tournament_id": tournament.id,
                        "tournament_name": tournament.name,
                        "step_id": step.id,
                        "match_id": found.id,
                    }),
                })
                .await;
        }
    }
    Ok(())
}

fn rfc3339(at: SystemTime) -> String {
    let since = at.duration_since(UNIX_EPOCH).unwrap_or_default();
    unix_to_rfc3339(
        i64::try_from(since.as_secs()).unwrap_or(i64::MAX),
        since.subsec_micros(),
    )
}

/// Rappels dus à `now` : pronostics et questions qui se ferment dans `lead`. Renvoie le nombre de
/// faits rappelés (chacun ne prévient qu'une fois, même passé plusieurs fois).
pub async fn remind_due(
    notifier: &Notifier,
    now: SystemTime,
    lead: Duration,
) -> Result<usize, StoreError> {
    let store = notifier.store();
    let (from, to) = (rfc3339(now), rfc3339(now + lead));
    let mut follows: HashMap<Uuid, Vec<Follow>> = HashMap::new();
    let mut reminded = 0;
    for due in store.alerts().due_match_reminders(&from, &to).await? {
        if let Entry::Vacant(slot) = follows.entry(due.tournament_id) {
            slot.insert(store.alerts().tournament_follows(due.tournament_id).await?);
        }
        let mut recipients = followers_of(&follows[&due.tournament_id], due.match_id);
        if recipients.is_empty() {
            continue;
        }
        let predicted: BTreeSet<Uuid> = store
            .pickem()
            .list_match_predictions(due.match_id)
            .await?
            .into_iter()
            .map(|p| p.user_id)
            .collect();
        recipients.retain(|user| !predicted.contains(user));
        if recipients.is_empty() {
            continue;
        }
        notifier
            .deliver(Event {
                kind: "prediction.reminder",
                key: format!("prediction.reminder:{}:{}", due.match_id, due.locks_at),
                audience: Audience::Users(recipients),
                payload: json!({
                    "tournament_id": due.tournament_id,
                    "tournament_name": due.tournament_name,
                    "step_id": due.step_id,
                    "match_id": due.match_id,
                    "locks_at": due.locks_at,
                }),
            })
            .await;
        reminded += 1;
    }
    let mut answered: HashMap<Uuid, BTreeSet<(Uuid, Uuid)>> = HashMap::new();
    for due in store.alerts().due_question_reminders(&from, &to).await? {
        let question = &due.question;
        if let Entry::Vacant(slot) = follows.entry(question.tournament_id) {
            slot.insert(
                store
                    .alerts()
                    .tournament_follows(question.tournament_id)
                    .await?,
            );
        }
        // Les questions se rappellent à ceux qui suivent tout le tournoi.
        let mut recipients: Vec<Uuid> = follows[&question.tournament_id]
            .iter()
            .filter(|f| f.match_id.is_none())
            .map(|f| f.user_id)
            .collect();
        if recipients.is_empty() {
            continue;
        }
        if let Entry::Vacant(slot) = answered.entry(question.tournament_id) {
            let found = store
                .pickem()
                .list_tournament_answers(question.tournament_id)
                .await?
                .into_iter()
                .map(|a| (a.question_id, a.user_id))
                .collect();
            slot.insert(found);
        }
        let done = &answered[&question.tournament_id];
        recipients.retain(|user| !done.contains(&(question.id, *user)));
        if recipients.is_empty() {
            continue;
        }
        notifier
            .deliver(Event {
                kind: "pickem.reminder",
                key: format!("pickem.reminder:{}:{}", question.id, question.locks_at),
                audience: Audience::Users(recipients),
                payload: json!({
                    "tournament_id": question.tournament_id,
                    "tournament_name": due.tournament_name,
                    "question_id": question.id,
                    "locks_at": question.locks_at,
                }),
            })
            .await;
        reminded += 1;
    }
    Ok(reminded)
}

/// Délai des rappels : `SPECTATOR_REMINDER_LEAD_MINUTES` (15 par défaut, au moins 2).
pub fn reminder_lead_from_env() -> Duration {
    std::env::var("SPECTATOR_REMINDER_LEAD_MINUTES")
        .ok()
        .and_then(|value| value.parse::<u64>().ok())
        .filter(|minutes| *minutes >= 2)
        .map_or(DEFAULT_REMINDER_LEAD, |minutes| {
            Duration::from_secs(minutes * 60)
        })
}

/// Lance les rappels en tâche de fond, une fois par minute.
pub fn spawn_reminder_task(state: &AppState) {
    let notifier = Notifier::from_state(state);
    let lead = reminder_lead_from_env();
    actix_web::rt::spawn(async move {
        loop {
            if let Err(err) = remind_due(&notifier, SystemTime::now(), lead).await {
                eprintln!("api-public : rappels des spectateurs : {err}");
            }
            actix_web::rt::time::sleep(REMINDER_SWEEP).await;
        }
    });
}

// --- Suivis ----------------------------------------------------------------------------------

/// Suit un tournoi : résultats de tous ses matchs et rappels avant chaque fermeture.
#[utoipa::path(
    put,
    path = "/tournaments/{id}/follow",
    tag = "predictions",
    security(("bearer" = [])),
    params(("id" = Uuid, Path, description = "Identifiant du tournoi")),
    responses(
        (status = 204, description = "Tournoi suivi"),
        (status = 401, description = "Jeton d'accès refusé", body = ErrorResponse),
        (status = 404, description = "Tournoi introuvable", body = ErrorResponse),
    ),
)]
#[put("/tournaments/{id}/follow")]
async fn follow_tournament(
    state: web::Data<AppState>,
    claims: web::ReqData<Claims>,
    id: web::Path<Uuid>,
) -> Result<HttpResponse, ApiError> {
    let tournament = visible_tournament(&state, &claims, *id).await?;
    state
        .store
        .alerts()
        .follow(claims.sub, tournament.id, None)
        .await
        .map_err(ApiError::internal)?;
    Ok(HttpResponse::NoContent().finish())
}

/// Ne suit plus le tournoi (sans effet s'il n'était pas suivi).
#[utoipa::path(
    delete,
    path = "/tournaments/{id}/follow",
    tag = "predictions",
    security(("bearer" = [])),
    params(("id" = Uuid, Path, description = "Identifiant du tournoi")),
    responses(
        (status = 204, description = "Tournoi plus suivi"),
        (status = 401, description = "Jeton d'accès refusé", body = ErrorResponse),
    ),
)]
#[delete("/tournaments/{id}/follow")]
async fn unfollow_tournament(
    state: web::Data<AppState>,
    claims: web::ReqData<Claims>,
    id: web::Path<Uuid>,
) -> Result<HttpResponse, ApiError> {
    state
        .store
        .alerts()
        .unfollow(claims.sub, *id, None)
        .await
        .map_err(ApiError::internal)?;
    Ok(HttpResponse::NoContent().finish())
}

/// Le match, s'il appartient au tournoi visible.
async fn tournament_match(
    state: &AppState,
    claims: &Claims,
    tournament_id: Uuid,
    match_id: Uuid,
) -> Result<Uuid, ApiError> {
    let tournament = visible_tournament(state, claims, tournament_id).await?;
    let found = state
        .store
        .find_match(match_id)
        .await
        .map_err(ApiError::internal)?
        .ok_or(ApiError::NotFound)?;
    find_step(state, tournament.id, found.step_id).await?;
    Ok(found.id)
}

/// Suit un match : son résultat et un rappel avant la fermeture du pronostic.
#[utoipa::path(
    put,
    path = "/tournaments/{id}/matches/{match_id}/follow",
    tag = "predictions",
    security(("bearer" = [])),
    params(
        ("id" = Uuid, Path, description = "Identifiant du tournoi"),
        ("match_id" = Uuid, Path, description = "Identifiant du match"),
    ),
    responses(
        (status = 204, description = "Match suivi"),
        (status = 401, description = "Jeton d'accès refusé", body = ErrorResponse),
        (status = 404, description = "Tournoi ou match introuvable", body = ErrorResponse),
    ),
)]
#[put("/tournaments/{id}/matches/{match_id}/follow")]
async fn follow_match(
    state: web::Data<AppState>,
    claims: web::ReqData<Claims>,
    path: web::Path<(Uuid, Uuid)>,
) -> Result<HttpResponse, ApiError> {
    let (tournament_id, match_id) = path.into_inner();
    let match_id = tournament_match(&state, &claims, tournament_id, match_id).await?;
    state
        .store
        .alerts()
        .follow(claims.sub, tournament_id, Some(match_id))
        .await
        .map_err(ApiError::internal)?;
    Ok(HttpResponse::NoContent().finish())
}

/// Ne suit plus le match (sans effet s'il n'était pas suivi).
#[utoipa::path(
    delete,
    path = "/tournaments/{id}/matches/{match_id}/follow",
    tag = "predictions",
    security(("bearer" = [])),
    params(
        ("id" = Uuid, Path, description = "Identifiant du tournoi"),
        ("match_id" = Uuid, Path, description = "Identifiant du match"),
    ),
    responses(
        (status = 204, description = "Match plus suivi"),
        (status = 401, description = "Jeton d'accès refusé", body = ErrorResponse),
    ),
)]
#[delete("/tournaments/{id}/matches/{match_id}/follow")]
async fn unfollow_match(
    state: web::Data<AppState>,
    claims: web::ReqData<Claims>,
    path: web::Path<(Uuid, Uuid)>,
) -> Result<HttpResponse, ApiError> {
    let (tournament_id, match_id) = path.into_inner();
    state
        .store
        .alerts()
        .unfollow(claims.sub, tournament_id, Some(match_id))
        .await
        .map_err(ApiError::internal)?;
    Ok(HttpResponse::NoContent().finish())
}

/// Tournois et matchs suivis par le compte, du plus récent au plus ancien.
#[utoipa::path(
    get,
    path = "/me/follows",
    tag = "predictions",
    security(("bearer" = [])),
    responses(
        (status = 200, description = "Suivis", body = Vec<Follow>),
        (status = 401, description = "Jeton d'accès refusé", body = ErrorResponse),
    ),
)]
#[get("/me/follows")]
async fn my_follows(
    state: web::Data<AppState>,
    claims: web::ReqData<Claims>,
) -> Result<HttpResponse, ApiError> {
    let follows = state
        .store
        .alerts()
        .list_follows(claims.sub)
        .await
        .map_err(ApiError::internal)?;
    Ok(HttpResponse::Ok().json(follows))
}

// --- Boîte de réception ----------------------------------------------------------------------

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
struct InboxQuery {
    /// Seulement les non-lus.
    unread_only: Option<bool>,
    /// 1 à 200, 50 par défaut.
    limit: Option<i64>,
    offset: Option<i64>,
}

/// Activité de spectateur du compte, de la plus récente à la plus ancienne.
#[utoipa::path(
    get,
    path = "/me/notifications",
    tag = "notifications",
    security(("bearer" = [])),
    params(InboxQuery),
    responses(
        (status = 200, description = "Éléments de la boîte", body = Vec<InboxItem>),
        (status = 400, description = "Pagination invalide", body = ErrorResponse),
        (status = 401, description = "Jeton d'accès refusé", body = ErrorResponse),
    ),
)]
#[get("/me/notifications")]
async fn my_notifications(
    state: web::Data<AppState>,
    claims: web::ReqData<Claims>,
    query: web::Query<InboxQuery>,
) -> Result<HttpResponse, ApiError> {
    let limit = query.limit.unwrap_or(DEFAULT_PAGE);
    if !(1..=MAX_PAGE).contains(&limit) || query.offset.is_some_and(|o| o < 0) {
        return Err(ApiError::Validation(vec![(
            "limit",
            format!("limit va de 1 à {MAX_PAGE}, offset est positif."),
        )]));
    }
    let items = state
        .store
        .alerts()
        .list_inbox(
            claims.sub,
            query.unread_only.unwrap_or(false),
            limit,
            query.offset.unwrap_or(0),
        )
        .await
        .map_err(ApiError::internal)?;
    Ok(HttpResponse::Ok().json(items))
}

/// Nombre de non-lus.
#[derive(Serialize, ToSchema)]
struct UnreadCounts {
    total: i64,
    /// Par catégorie (`matches`, `predictions`, `pickem`, `rankings`) ; les catégories sans
    /// non-lu sont absentes.
    #[schema(value_type = Object)]
    categories: BTreeMap<String, i64>,
}

/// Non-lus du compte, pour le badge de l'application.
#[utoipa::path(
    get,
    path = "/me/notifications/unread",
    tag = "notifications",
    security(("bearer" = [])),
    responses(
        (status = 200, description = "Non-lus", body = UnreadCounts),
        (status = 401, description = "Jeton d'accès refusé", body = ErrorResponse),
    ),
)]
#[get("/me/notifications/unread")]
async fn unread_counts(
    state: web::Data<AppState>,
    claims: web::ReqData<Claims>,
) -> Result<HttpResponse, ApiError> {
    let categories: BTreeMap<String, i64> = state
        .store
        .alerts()
        .unread_counts(claims.sub)
        .await
        .map_err(ApiError::internal)?
        .into_iter()
        .collect();
    Ok(HttpResponse::Ok().json(UnreadCounts {
        total: categories.values().sum(),
        categories,
    }))
}

/// Marque un élément lu ; le refaire ne change rien.
#[utoipa::path(
    post,
    path = "/me/notifications/{id}/read",
    tag = "notifications",
    security(("bearer" = [])),
    params(("id" = Uuid, Path, description = "Identifiant de l'élément")),
    responses(
        (status = 204, description = "Élément lu"),
        (status = 401, description = "Jeton d'accès refusé", body = ErrorResponse),
        (status = 404, description = "Élément introuvable", body = ErrorResponse),
    ),
)]
#[post("/me/notifications/{id}/read")]
async fn read_one(
    state: web::Data<AppState>,
    claims: web::ReqData<Claims>,
    id: web::Path<Uuid>,
) -> Result<HttpResponse, ApiError> {
    let found = state
        .store
        .alerts()
        .mark_inbox_read(claims.sub, *id)
        .await
        .map_err(ApiError::internal)?;
    if !found {
        return Err(ApiError::NotFound);
    }
    Ok(HttpResponse::NoContent().finish())
}

/// Éléments marqués lus.
#[derive(Serialize, ToSchema)]
struct Marked {
    marked: u64,
}

/// Marque lus tous les éléments du compte.
#[utoipa::path(
    post,
    path = "/me/notifications/read-all",
    tag = "notifications",
    security(("bearer" = [])),
    responses(
        (status = 200, description = "Nombre d'éléments marqués", body = Marked),
        (status = 401, description = "Jeton d'accès refusé", body = ErrorResponse),
    ),
)]
#[post("/me/notifications/read-all")]
async fn read_all(
    state: web::Data<AppState>,
    claims: web::ReqData<Claims>,
) -> Result<HttpResponse, ApiError> {
    let marked = state
        .store
        .alerts()
        .mark_all_inbox_read(claims.sub)
        .await
        .map_err(ApiError::internal)?;
    Ok(HttpResponse::Ok().json(Marked { marked }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn points_lose_needless_decimals() {
        assert_eq!(points_text(10.0), "10");
        assert_eq!(points_text(12.5), "12.5");
        assert_eq!(points_text(0.0), "0");
    }

    #[test]
    fn match_followers_include_whole_tournament_followers() {
        let (fan, rival) = (Uuid::from_u128(1), Uuid::from_u128(2));
        let (first, second) = (Uuid::from_u128(10), Uuid::from_u128(11));
        let follow = |user_id, match_id| Follow {
            tournament_id: Uuid::nil(),
            match_id,
            created_at: String::new(),
            user_id,
        };
        let follows = [
            follow(fan, None),
            follow(rival, Some(first)),
            follow(fan, Some(first)),
        ];
        assert_eq!(followers_of(&follows, first), [fan, rival]);
        assert_eq!(followers_of(&follows, second), [fan]);
    }
}
