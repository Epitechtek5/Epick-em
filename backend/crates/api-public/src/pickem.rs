//! Pick'em d'un tournoi : questions posées par un administrateur à partir de modèles, réponses
//! des spectateurs jusqu'à la fermeture de chaque question (`locks_at`, horloge du serveur).
//!
//! Le constructeur ne propose que les modèles **résolubles** avec les données du tournoi
//! (ADR-003) : `top_scorer` exige un barème, donc un tournoi local ; `step_qualifiers` une étape
//! pas encore terminée qui qualifie des participants. Les questions et les réponses sont des
//! données d'Epick'em : elles s'écrivent aussi sur un tournoi importé.
//!
//! Les points sont attribués par la résolution ([`resolution`](crate::resolution)).

fn write_error(err: crate::store::StoreError) -> ApiError {
    match err {
        crate::store::StoreError::PredictionLocked => ApiError::PredictionLocked,
        crate::store::StoreError::PickemLocked => ApiError::PickemLocked,
        other => ApiError::internal(other),
    }
}

use crate::auth::{AppState, Claims};
use crate::error::{ApiError, ErrorResponse};
use crate::external::external_capabilities;
use crate::resolution::{
    Resolution, Truth, expected_qualifiers, facts, question_answers, resolve_question, step_param,
};
use crate::store::{
    Answer, AnswerInput, CancellationReason, Question, QuestionInput, QuestionKind, QuestionUpdate,
    Stat, StatOption, StatScope, StatType, StepStatus, Tournament, TournamentStatus, now_rfc3339,
};
use crate::team_io::normalize_timestamp;
use crate::tournaments::find_tournament;
use crate::users::require_admin;
use actix_web::{HttpResponse, delete, get, patch, post, put, web};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use utoipa::ToSchema;
use utoipa_actix_web::service_config::ServiceConfig;
use uuid::Uuid;

const POINTS_MAX: i32 = 100;
/// Plus grand nombre accepté pour une question `total`.
const COUNT_MAX: u32 = 1_000_000;
/// Inscrits lus pour vérifier une réponse (au-delà du plafond d'un tournoi).
const PARTICIPANTS_LIMIT: i64 = 20_000;

/// Routes du Pick'em, avec leur documentation OpenAPI.
pub fn routes(cfg: &mut ServiceConfig) {
    cfg.service(get_pickem)
        .service(list_templates)
        .service(create_question)
        .service(update_question)
        .service(delete_question)
        .service(answer_question);
}

/// Points par défaut d'une question de ce modèle.
fn default_points(kind: QuestionKind) -> i32 {
    match kind {
        QuestionKind::TournamentWinner => 30,
        QuestionKind::TopScorer | QuestionKind::StepQualifiers | QuestionKind::Total => 20,
        QuestionKind::MostPicked => 15,
        QuestionKind::Ranking => 25,
        QuestionKind::YesNo => 10,
    }
}

/// Étape qu'une question `step_qualifiers` peut viser.
#[derive(Serialize, ToSchema, Clone)]
struct EligibleStep {
    step_id: Uuid,
    position: i32,
    /// Qualifiés à pronostiquer (`advance_per_group × group_count`).
    expected: usize,
}

/// Modèle de question et sa disponibilité pour ce tournoi.
#[derive(Serialize, ToSchema)]
struct Template {
    kind: QuestionKind,
    default_points: i32,
    available: bool,
    /// Pourquoi le modèle n'est pas proposé.
    reason: Option<String>,
    /// Étapes possibles, pour `step_qualifiers`.
    steps: Vec<EligibleStep>,
    /// Valeurs permises des réglages (`params`) du modèle, calculées d'après les données du
    /// tournoi : une option absente ne peut pas être résolue.
    param_options: Vec<ParamOption>,
    /// Nombre maximal d'inscrits d'un classement (`ranking`).
    max_size: Option<usize>,
}

/// Une valeur permise pour le réglage `param` d'une question.
#[derive(Serialize, ToSchema, Clone)]
struct ParamOption {
    param: &'static str,
    key: String,
    label: String,
}

/// Place maximale d'un classement pronostiqué.
const RANKING_MAX: usize = 16;

/// État d'une question pour les spectateurs.
#[derive(Serialize, ToSchema, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
enum QuestionStatus {
    /// Pas encore tranchée : la donnée attendue peut encore arriver.
    Pending,
    Resolved,
    /// Annulée : la donnée n'arrivera plus (voir `cancellation_reason`).
    Cancelled,
}

/// Question avec sa fermeture et ma réponse.
#[derive(Serialize, ToSchema)]
struct QuestionView {
    #[serde(flatten)]
    #[schema(inline)]
    question: Question,
    /// Les réponses sont fermées.
    locked: bool,
    /// The server has not reached the opening time.
    upcoming: bool,
    /// Nombre d'inscrits à choisir : 1, ou les qualifiés attendus pour `step_qualifiers`.
    expected: usize,
    my_answer: Option<Answer>,
    /// Official correct choices once available. An empty list means the question is void.
    correct_participant_ids: Option<Vec<Uuid>>,
    status: QuestionStatus,
    /// Why the question was cancelled, when it was.
    cancellation_reason: Option<CancellationReason>,
    /// Bonne réponse, au format d'une réponse : `participant_id(s)`, `choices`, `value`.
    #[schema(value_type = Option<Object>)]
    correct_answer: Option<Value>,
    /// Current options for a categorical answer.
    options: Vec<StatOption>,
    /// Display name of the selected game statistic, when still present.
    stat_label: Option<String>,
    /// The available source and game data support taking answers of this kind.
    supported: bool,
}

#[derive(Deserialize, ToSchema)]
struct CreateQuestionRequest {
    kind: QuestionKind,
    /// Opening time; defaults to now. Questions become immutable when answers open.
    opens_at: Option<String>,
    /// `{"step_id": "…"}` pour `step_qualifiers`, rien pour les autres modèles.
    #[schema(value_type = Option<Object>)]
    params: Option<Value>,
    /// Points d'une réponse entièrement juste (1 à 100) ; par défaut ceux du modèle.
    #[schema(minimum = 1, maximum = 100)]
    points: Option<i32>,
    /// Fermeture des réponses, RFC 3339 en UTC, dans le futur ; par défaut le début du tournoi.
    #[schema(example = "2026-11-20T18:00:00Z")]
    locks_at: Option<String>,
}

#[derive(Deserialize, ToSchema)]
struct UpdateQuestionRequest {
    #[schema(minimum = 1, maximum = 100)]
    points: Option<i32>,
    locks_at: Option<String>,
}

/// Réponse : un inscrit (`tournament_winner`, `top_scorer`) ou plusieurs (`step_qualifiers`).
#[derive(Deserialize, ToSchema)]
struct AnswerRequest {
    participant_id: Option<Uuid>,
    /// Plusieurs inscrits : `step_qualifiers` (sans ordre), `ranking` (du premier au dernier).
    participant_ids: Option<Vec<Uuid>>,
    /// Clé d'une option, pour `most_picked`.
    choice: Option<String>,
    /// Nombre entier, pour `total` ; zéro est une réponse valable.
    count: Option<u32>,
    /// Oui ou non, pour `yes_no`.
    yes: Option<bool>,
}

pub(crate) async fn locked_for(
    state: &AppState,
    question: &Question,
    tournament: &Tournament,
    now: &str,
) -> Result<bool, ApiError> {
    Ok(locked(question, tournament, now)
        || state
            .store
            .tournament_pickem_locked(tournament.id)
            .await
            .map_err(ApiError::internal)?)
}

fn locked(question: &Question, tournament: &Tournament, now: &str) -> bool {
    question.locks_at.as_str() <= now
        || matches!(
            tournament.status,
            TournamentStatus::Finished | TournamentStatus::Cancelled
        )
}

/// Statistiques du jeu du tournoi : seules celles d'un tournoi local sont résolues, un tournoi
/// importé n'en porte pas.
async fn game_stats(state: &AppState, tournament: &Tournament) -> Result<Vec<Stat>, ApiError> {
    Ok(state
        .store
        .list_game_stats(tournament.game_id)
        .await
        .map_err(write_error)?
        .unwrap_or_default())
}

fn stat_for<'a>(question: &Question, stats: &'a [Stat]) -> Option<&'a Stat> {
    let key = question.params.get("stat").and_then(Value::as_str)?;
    stats.iter().find(|stat| stat.key == key)
}

fn answer_supported(
    question: &Question,
    external: Option<&connectors::model::Capabilities>,
    stat: Option<&Stat>,
) -> bool {
    let numeric_stat =
        || stat.is_some_and(|stat| stat.kind.is_numeric() && stat.scope == StatScope::Participant);
    let params = &question.params;
    match question.kind {
        QuestionKind::TournamentWinner | QuestionKind::StepQualifiers | QuestionKind::Ranking => {
            true
        }
        QuestionKind::TopScorer => {
            external.is_none() && (params.get("stat").is_none() || numeric_stat())
        }
        QuestionKind::MostPicked => {
            external.is_none()
                && stat
                    .is_some_and(|stat| stat.kind == StatType::Select && !stat.options.is_empty())
        }
        QuestionKind::Total => match params.get("metric").and_then(Value::as_str) {
            Some("matches") => true,
            Some("games") => external.is_none(),
            Some("stat") => external.is_none() && numeric_stat(),
            _ => false,
        },
        QuestionKind::YesNo => match params.get("predicate").and_then(Value::as_str) {
            Some("decider_game") => external.is_none_or(|capabilities| capabilities.games),
            Some("stat_threshold") => external.is_none() && numeric_stat(),
            _ => false,
        },
    }
}

/// Options d'un réglage tirées des statistiques du jeu, triées par clé pour un ordre stable.
fn stat_options(param: &'static str, stats: &[Stat], select: bool) -> Vec<ParamOption> {
    let mut options: Vec<ParamOption> = stats
        .iter()
        .filter(|s| {
            if select {
                s.kind == StatType::Select
            } else {
                s.kind.is_numeric() && s.scope == StatScope::Participant
            }
        })
        .map(|s| ParamOption {
            param,
            key: s.key.clone(),
            label: s.name.clone(),
        })
        .collect();
    options.sort_by(|a, b| a.key.cmp(&b.key));
    options
}

async fn templates(state: &AppState, tournament: &Tournament) -> Result<Vec<Template>, ApiError> {
    let over = matches!(
        tournament.status,
        TournamentStatus::Finished | TournamentStatus::Cancelled
    );
    let over_reason = || Some("Le tournoi est terminé.".to_string());

    let capabilities = external_capabilities(state, tournament.id).await?;
    let external = capabilities.is_some();
    let rules = state
        .store
        .list_scoring_rules(tournament.id)
        .await
        .map_err(write_error)?;
    let stats = if external {
        Vec::new()
    } else {
        game_stats(state, tournament).await?
    };
    let numeric = stat_options("stat", &stats, false);
    let selectable = stat_options("stat", &stats, true);
    let steps_data = state
        .store
        .list_steps(tournament.id)
        .await
        .map_err(write_error)?;
    let facts = facts(state.store.as_ref(), tournament.clone())
        .await
        .map_err(write_error)?;
    let participants = state
        .store
        .list_participants(tournament.id, PARTICIPANTS_LIMIT, 0)
        .await
        .map_err(write_error)?
        .len();

    // Un tournoi importé : seul ce que la source a réellement fourni peut être résolu, et
    // Epick'em ne conserve ni parties, ni personnages, ni cartes pour lui.
    let games_missing = || {
        if capabilities.as_ref().is_some_and(|c| !c.games) {
            "La source du tournoi importé ne fournit pas les parties."
        } else {
            "Les parties du tournoi importé ne sont pas conservées."
        }
        .to_string()
    };

    let top_scorer_reason = if over {
        over_reason()
    } else if external {
        Some("Les points ne sont pas fournis par la source du tournoi importé.".into())
    } else if rules.is_empty() {
        Some("Le tournoi n'a pas de barème : personne ne marque de points.".into())
    } else {
        None
    };

    let steps: Vec<EligibleStep> = steps_data
        .iter()
        .filter(|s| s.status != StepStatus::Finished && expected_qualifiers(s) > 0)
        .map(|s| EligibleStep {
            step_id: s.id,
            position: s.position,
            expected: expected_qualifiers(s),
        })
        .collect();
    let steps_reason = if over {
        over_reason()
    } else if steps.is_empty() {
        Some("Aucune étape à venir ne qualifie de participants.".into())
    } else {
        None
    };

    let most_picked_reason = if over {
        over_reason()
    } else if external {
        Some(games_missing())
    } else if selectable.is_empty() {
        Some("Le jeu n'a aucune statistique à choix (personnage, carte…).".into())
    } else {
        None
    };

    let mut total_options = vec![ParamOption {
        param: "metric",
        key: "matches".into(),
        label: "Matchs joués".into(),
    }];
    if !external {
        total_options.push(ParamOption {
            param: "metric",
            key: "games".into(),
            label: "Parties jouées".into(),
        });
        if !numeric.is_empty() {
            total_options.push(ParamOption {
                param: "metric",
                key: "stat".into(),
                label: "Total d'une statistique".into(),
            });
            total_options.extend(numeric.iter().cloned());
        }
    }
    let total_reason = if over { over_reason() } else { None };

    let last_open = facts
        .steps
        .iter()
        .max_by_key(|s| s.position)
        .is_some_and(|s| s.status != StepStatus::Finished);
    let max_size = participants.min(RANKING_MAX);
    let ranking_reason = if over {
        over_reason()
    } else if !last_open || max_size < 2 {
        Some("Il faut au moins deux inscrits et une dernière étape pas encore terminée.".into())
    } else {
        None
    };

    // `decider_game` needs series whose scores are recorded; an imported tournament must have
    // reported games.
    let has_series = facts.matches.iter().any(|(m, _)| m.best_of > 1);
    let series_known = !external || capabilities.as_ref().is_some_and(|c| c.games);
    let mut yes_no_options = Vec::new();
    if has_series && series_known {
        yes_no_options.push(ParamOption {
            param: "predicate",
            key: "decider_game".into(),
            label: "Une série ira à la dernière partie".into(),
        });
    }
    if !numeric.is_empty() {
        yes_no_options.push(ParamOption {
            param: "predicate",
            key: "stat_threshold".into(),
            label: "Une statistique atteindra un seuil".into(),
        });
        yes_no_options.extend(numeric.iter().cloned());
    }
    let yes_no_reason = if over {
        over_reason()
    } else if yes_no_options.is_empty() {
        Some("Aucune série ni statistique ne permet de trancher.".into())
    } else {
        None
    };

    let template = |kind, reason: Option<String>, steps, param_options, max_size| Template {
        kind,
        default_points: default_points(kind),
        available: reason.is_none(),
        reason,
        steps,
        param_options,
        max_size,
    };
    Ok(vec![
        template(
            QuestionKind::TournamentWinner,
            if over { over_reason() } else { None },
            Vec::new(),
            Vec::new(),
            None,
        ),
        template(
            QuestionKind::TopScorer,
            top_scorer_reason,
            Vec::new(),
            numeric.clone(),
            None,
        ),
        template(
            QuestionKind::StepQualifiers,
            steps_reason,
            steps,
            Vec::new(),
            None,
        ),
        template(
            QuestionKind::MostPicked,
            most_picked_reason,
            Vec::new(),
            selectable,
            None,
        ),
        template(
            QuestionKind::Total,
            total_reason,
            Vec::new(),
            total_options,
            None,
        ),
        template(
            QuestionKind::Ranking,
            ranking_reason,
            Vec::new(),
            Vec::new(),
            Some(max_size),
        ),
        template(
            QuestionKind::YesNo,
            yes_no_reason,
            Vec::new(),
            yes_no_options,
            None,
        ),
    ])
}

fn invalid(field: &'static str, message: &str) -> ApiError {
    ApiError::Validation(vec![(field, message.to_string())])
}

fn has_option(template: &Template, param: &str, key: &str) -> bool {
    template
        .param_options
        .iter()
        .any(|o| o.param == param && o.key == key)
}

/// Réglages (`params`) d'une question, validés contre ce que le modèle propose.
fn build_params(
    kind: QuestionKind,
    requested: Option<&Value>,
    template: &Template,
) -> Result<Value, ApiError> {
    let text = |name: &str| requested.and_then(|p| p.get(name)).and_then(Value::as_str);
    match kind {
        QuestionKind::StepQualifiers => {
            let step_id = requested.and_then(step_param);
            match step_id.filter(|id| template.steps.iter().any(|s| s.step_id == *id)) {
                Some(step_id) => Ok(json!({ "step_id": step_id })),
                None => Err(invalid(
                    "params",
                    "params.step_id doit désigner une étape proposée par le modèle.",
                )),
            }
        }
        QuestionKind::TournamentWinner => Ok(json!({})),
        QuestionKind::TopScorer => match text("stat") {
            None => Ok(json!({})),
            Some(stat) if has_option(template, "stat", stat) => Ok(json!({ "stat": stat })),
            Some(_) => Err(invalid(
                "params",
                "params.stat doit être une statistique numérique proposée par le modèle.",
            )),
        },
        QuestionKind::MostPicked => match text("stat") {
            Some(stat) if has_option(template, "stat", stat) => Ok(json!({ "stat": stat })),
            _ => Err(invalid(
                "params",
                "params.stat doit être une statistique à choix proposée par le modèle.",
            )),
        },
        QuestionKind::Total => match text("metric") {
            Some(metric @ ("matches" | "games")) if has_option(template, "metric", metric) => {
                Ok(json!({ "metric": metric }))
            }
            Some("stat") if has_option(template, "metric", "stat") => match text("stat") {
                Some(stat) if has_option(template, "stat", stat) => {
                    Ok(json!({ "metric": "stat", "stat": stat }))
                }
                _ => Err(invalid(
                    "params",
                    "params.stat doit être une statistique numérique proposée par le modèle.",
                )),
            },
            _ => Err(invalid(
                "params",
                "params.metric doit être l'une des mesures proposées par le modèle.",
            )),
        },
        QuestionKind::Ranking => {
            let size = requested
                .and_then(|p| p.get("size"))
                .and_then(Value::as_u64)
                .and_then(|n| usize::try_from(n).ok());
            match size {
                Some(size) if (2..=template.max_size.unwrap_or(0)).contains(&size) => {
                    Ok(json!({ "size": size }))
                }
                _ => Err(invalid(
                    "params",
                    "params.size doit aller de 2 au nombre maximal proposé par le modèle.",
                )),
            }
        }
        QuestionKind::YesNo => match text("predicate") {
            Some("decider_game") if has_option(template, "predicate", "decider_game") => {
                Ok(json!({ "predicate": "decider_game" }))
            }
            Some("stat_threshold") if has_option(template, "predicate", "stat_threshold") => {
                let stat = text("stat").filter(|s| has_option(template, "stat", s));
                let at_least = requested
                    .and_then(|p| p.get("at_least"))
                    .and_then(Value::as_f64)
                    .filter(|v| v.is_finite() && *v >= 0.0);
                match (stat, at_least) {
                    (Some(stat), Some(at_least)) => Ok(
                        json!({ "predicate": "stat_threshold", "stat": stat, "at_least": at_least }),
                    ),
                    _ => Err(invalid(
                        "params",
                        "params.stat et params.at_least (≥ 0) sont requis pour un seuil.",
                    )),
                }
            }
            _ => Err(invalid(
                "params",
                "params.predicate doit être l'un des événements proposés par le modèle.",
            )),
        },
    }
}

async fn find_question(
    state: &AppState,
    tournament_id: Uuid,
    question_id: Uuid,
) -> Result<Question, ApiError> {
    state
        .store
        .pickem()
        .find_question(question_id)
        .await
        .map_err(write_error)?
        .filter(|q| q.tournament_id == tournament_id)
        .ok_or(ApiError::NotFound)
}

/// Nombre d'inscrits à choisir pour répondre.
async fn expected_of(state: &AppState, question: &Question) -> Result<usize, ApiError> {
    if question.kind == QuestionKind::Ranking {
        return Ok(question
            .params
            .get("size")
            .and_then(Value::as_u64)
            .and_then(|n| usize::try_from(n).ok())
            .unwrap_or(1));
    }
    if question.kind != QuestionKind::StepQualifiers {
        return Ok(1);
    }
    let step = match step_param(&question.params) {
        Some(id) => state.store.find_step(id).await.map_err(write_error)?,
        None => None,
    };
    Ok(step.map(|s| expected_qualifiers(&s)).unwrap_or(1))
}

fn validate_points(points: Option<i32>) -> Result<(), ApiError> {
    match points {
        Some(p) if !(1..=POINTS_MAX).contains(&p) => Err(ApiError::Validation(vec![(
            "points",
            format!("Les points vont de 1 à {POINTS_MAX}."),
        )])),
        _ => Ok(()),
    }
}

fn validate_locks_at(value: &str, now: &str) -> Result<String, ApiError> {
    let normalized = normalize_timestamp(value).ok_or_else(|| {
        ApiError::Validation(vec![(
            "locks_at",
            "Horodatage RFC 3339 en UTC attendu (suffixe Z).".into(),
        )])
    })?;
    if normalized.as_str() <= now {
        return Err(ApiError::Validation(vec![(
            "locks_at",
            "La fermeture des réponses doit être dans le futur.".into(),
        )]));
    }
    Ok(normalized)
}

/// Pick'em du tournoi : ses questions, leur fermeture et mes réponses.
#[utoipa::path(
    get,
    path = "/tournaments/{id}/pickem",
    tag = "pickem",
    security(("bearer" = [])),
    params(("id" = Uuid, Path, description = "Identifiant du tournoi")),
    responses(
        (status = 200, description = "Questions du Pick'em", body = Vec<QuestionView>),
        (status = 401, description = "Jeton d'accès refusé", body = ErrorResponse),
        (status = 404, description = "Tournoi introuvable", body = ErrorResponse),
    ),
)]
#[get("/tournaments/{id}/pickem")]
async fn get_pickem(
    state: web::Data<AppState>,
    claims: web::ReqData<Claims>,
    id: web::Path<Uuid>,
) -> Result<HttpResponse, ApiError> {
    let tournament = find_tournament(&state, *id).await?;
    let pickem = state.store.pickem();
    let questions = pickem
        .list_questions(tournament.id)
        .await
        .map_err(write_error)?;
    let mut answers: HashMap<Uuid, Answer> = pickem
        .list_user_answers(claims.sub, tournament.id)
        .await
        .map_err(write_error)?
        .into_iter()
        .map(|a| (a.question_id, a))
        .collect();
    let now = now_rfc3339();
    let mut views = Vec::with_capacity(questions.len());
    let external = if questions.is_empty() {
        None
    } else {
        external_capabilities(&state, tournament.id).await?
    };
    let stats = if external.is_none()
        && questions
            .iter()
            .any(|question| question.params.get("stat").is_some())
    {
        game_stats(&state, &tournament).await?
    } else {
        Vec::new()
    };
    let mut results = None;
    for question in questions {
        let upcoming = question.opens_at > now;
        let locked = upcoming || locked_for(&state, &question, &tournament, &now).await?;
        let (correct_participant_ids, resolution) = if locked && !upcoming {
            if results.is_none() {
                results = Some(
                    facts(state.store.as_ref(), tournament.clone())
                        .await
                        .map_err(write_error)?,
                );
            }
            match results.as_ref() {
                Some(results) => (
                    question_answers(&question, results).0,
                    resolve_question(&question, results),
                ),
                None => (None, Resolution::Pending),
            }
        } else {
            (None, Resolution::Pending)
        };
        let (status, cancellation_reason, correct_answer) = match &resolution {
            Resolution::Pending => (QuestionStatus::Pending, None, None),
            Resolution::Void(reason) => (QuestionStatus::Cancelled, Some(*reason), None),
            Resolution::Known(truth) => (QuestionStatus::Resolved, None, Some(truth_json(truth))),
        };
        let stat = stat_for(&question, &stats);
        let options = if question.kind == QuestionKind::MostPicked {
            stat.map_or_else(Vec::new, |stat| stat.options.clone())
        } else {
            Vec::new()
        };
        views.push(QuestionView {
            supported: answer_supported(&question, external.as_ref(), stat),
            stat_label: stat.map(|stat| stat.name.clone()),
            options,
            locked,
            upcoming,
            expected: expected_of(&state, &question).await?,
            my_answer: answers.remove(&question.id),
            correct_participant_ids,
            status,
            cancellation_reason,
            correct_answer,
            question,
        });
    }
    Ok(HttpResponse::Ok().json(views))
}

fn truth_json(truth: &Truth) -> Value {
    match truth {
        Truth::Participants(ids) | Truth::Order(ids) => json!({ "participant_ids": ids }),
        Truth::Choices(choices) => json!({ "choices": choices }),
        Truth::Number(value) => json!({ "value": value }),
        Truth::Boolean(value) => json!({ "value": value }),
    }
}

/// Modèles de question et leur disponibilité pour ce tournoi (administrateur).
#[utoipa::path(
    operation_id = "list_pickem_templates",
    get,
    path = "/tournaments/{id}/pickem/templates",
    tag = "pickem",
    security(("bearer" = [])),
    params(("id" = Uuid, Path, description = "Identifiant du tournoi")),
    responses(
        (status = 200, description = "Modèles de question", body = Vec<Template>),
        (status = 401, description = "Jeton d'accès refusé", body = ErrorResponse),
        (status = 403, description = "Réservé aux administrateurs", body = ErrorResponse),
        (status = 404, description = "Tournoi introuvable", body = ErrorResponse),
    ),
)]
#[get("/tournaments/{id}/pickem/templates")]
async fn list_templates(
    state: web::Data<AppState>,
    claims: web::ReqData<Claims>,
    id: web::Path<Uuid>,
) -> Result<HttpResponse, ApiError> {
    require_admin(&state, &claims).await?;
    let tournament = find_tournament(&state, *id).await?;
    Ok(HttpResponse::Ok().json(templates(&state, &tournament).await?))
}

/// Ajoute une question au Pick'em, à partir d'un modèle disponible (administrateur).
#[utoipa::path(
    post,
    path = "/tournaments/{id}/pickem/questions",
    tag = "pickem",
    security(("bearer" = [])),
    params(("id" = Uuid, Path, description = "Identifiant du tournoi")),
    request_body = CreateQuestionRequest,
    responses(
        (status = 201, description = "Question créée", body = Question),
        (status = 400, description = "Modèle indisponible ou requête invalide", body = ErrorResponse),
        (status = 401, description = "Jeton d'accès refusé", body = ErrorResponse),
        (status = 403, description = "Réservé aux administrateurs", body = ErrorResponse),
        (status = 404, description = "Tournoi introuvable", body = ErrorResponse),
    ),
)]
#[post("/tournaments/{id}/pickem/questions")]
async fn create_question(
    state: web::Data<AppState>,
    claims: web::ReqData<Claims>,
    id: web::Path<Uuid>,
    body: web::Json<CreateQuestionRequest>,
) -> Result<HttpResponse, ApiError> {
    require_admin(&state, &claims).await?;
    let tournament = find_tournament(&state, *id).await?;
    let request = body.into_inner();
    validate_points(request.points)?;
    let template = templates(&state, &tournament)
        .await?
        .into_iter()
        .find(|t| t.kind == request.kind)
        .ok_or(ApiError::NotFound)?;
    if let Some(reason) = template.reason.clone() {
        return Err(ApiError::Validation(vec![("kind", reason)]));
    }
    let params = build_params(request.kind, request.params.as_ref(), &template)?;
    let now = now_rfc3339();
    let locks_at = validate_locks_at(
        request
            .locks_at
            .as_deref()
            .unwrap_or(&tournament.start_date),
        &now,
    )?;
    let opens_at = request
        .opens_at
        .as_deref()
        .map(|value| {
            normalize_timestamp(value).ok_or_else(|| {
                ApiError::Validation(vec![("opens_at", "Invalid timestamp.".into())])
            })
        })
        .transpose()?
        .unwrap_or_else(|| now.clone());
    if opens_at >= locks_at {
        return Err(ApiError::Validation(vec![(
            "opens_at",
            "Opening must precede closing.".into(),
        )]));
    }
    let question = state
        .store
        .pickem()
        .create_question(QuestionInput {
            actor_id: claims.sub,
            tournament_id: tournament.id,
            kind: request.kind,
            params,
            points: request
                .points
                .unwrap_or_else(|| default_points(request.kind)),
            opens_at,
            locks_at,
        })
        .await
        .map_err(write_error)?;
    Ok(HttpResponse::Created().json(question))
}

/// Changes points or closing time before answers open (administrator).
#[utoipa::path(
    patch,
    path = "/tournaments/{id}/pickem/questions/{question_id}",
    tag = "pickem",
    security(("bearer" = [])),
    params(
        ("id" = Uuid, Path, description = "Identifiant du tournoi"),
        ("question_id" = Uuid, Path, description = "Identifiant de la question"),
    ),
    request_body = UpdateQuestionRequest,
    responses(
        (status = 200, description = "Question modifiée", body = Question),
        (status = 400, description = "Requête invalide", body = ErrorResponse),
        (status = 401, description = "Jeton d'accès refusé", body = ErrorResponse),
        (status = 403, description = "Réservé aux administrateurs", body = ErrorResponse),
        (status = 404, description = "Tournoi ou question introuvable", body = ErrorResponse),
        (status = 409, description = "Question fermée", body = ErrorResponse),
    ),
)]
#[patch("/tournaments/{id}/pickem/questions/{question_id}")]
async fn update_question(
    state: web::Data<AppState>,
    claims: web::ReqData<Claims>,
    path: web::Path<(Uuid, Uuid)>,
    body: web::Json<UpdateQuestionRequest>,
) -> Result<HttpResponse, ApiError> {
    require_admin(&state, &claims).await?;
    let (tournament_id, question_id) = path.into_inner();
    let tournament = find_tournament(&state, tournament_id).await?;
    let question = find_question(&state, tournament_id, question_id).await?;
    let now = now_rfc3339();
    if question.opens_at <= now || locked_for(&state, &question, &tournament, &now).await? {
        return Err(ApiError::PickemLocked);
    }
    let request = body.into_inner();
    validate_points(request.points)?;
    let locks_at = request
        .locks_at
        .as_deref()
        .map(|value| validate_locks_at(value, &now))
        .transpose()?;
    if locks_at.as_ref().is_some_and(|at| at <= &question.opens_at) {
        return Err(ApiError::Validation(vec![(
            "locks_at",
            "Closing must follow opening.".into(),
        )]));
    }
    let updated = state
        .store
        .pickem()
        .update_question(
            question_id,
            QuestionUpdate {
                points: request.points,
                locks_at,
            },
        )
        .await
        .map_err(write_error)?
        .ok_or(ApiError::NotFound)?;
    Ok(HttpResponse::Ok().json(updated))
}

/// Deletes a question before answers open (administrator).
#[utoipa::path(
    delete,
    path = "/tournaments/{id}/pickem/questions/{question_id}",
    tag = "pickem",
    security(("bearer" = [])),
    params(
        ("id" = Uuid, Path, description = "Identifiant du tournoi"),
        ("question_id" = Uuid, Path, description = "Identifiant de la question"),
    ),
    responses(
        (status = 204, description = "Question supprimée"),
        (status = 401, description = "Jeton d'accès refusé", body = ErrorResponse),
        (status = 403, description = "Réservé aux administrateurs", body = ErrorResponse),
        (status = 404, description = "Tournoi ou question introuvable", body = ErrorResponse),
        (status = 409, description = "Question fermée", body = ErrorResponse),
    ),
)]
#[delete("/tournaments/{id}/pickem/questions/{question_id}")]
async fn delete_question(
    state: web::Data<AppState>,
    claims: web::ReqData<Claims>,
    path: web::Path<(Uuid, Uuid)>,
) -> Result<HttpResponse, ApiError> {
    require_admin(&state, &claims).await?;
    let (tournament_id, question_id) = path.into_inner();
    let tournament = find_tournament(&state, tournament_id).await?;
    let question = find_question(&state, tournament_id, question_id).await?;
    if question.opens_at <= now_rfc3339()
        || locked_for(&state, &question, &tournament, &now_rfc3339()).await?
    {
        return Err(ApiError::PickemLocked);
    }
    state
        .store
        .pickem()
        .delete_question(question_id)
        .await
        .map_err(write_error)?;
    Ok(HttpResponse::NoContent().finish())
}

/// Crée ou remplace ma réponse à une question, tant qu'elle est ouverte.
#[utoipa::path(
    put,
    path = "/tournaments/{id}/pickem/questions/{question_id}/answer",
    tag = "pickem",
    security(("bearer" = [])),
    params(
        ("id" = Uuid, Path, description = "Identifiant du tournoi"),
        ("question_id" = Uuid, Path, description = "Identifiant de la question"),
    ),
    request_body = AnswerRequest,
    responses(
        (status = 200, description = "Réponse enregistrée", body = Answer),
        (status = 400, description = "Requête invalide", body = ErrorResponse),
        (status = 401, description = "Jeton d'accès refusé", body = ErrorResponse),
        (status = 404, description = "Tournoi ou question introuvable", body = ErrorResponse),
        (status = 409, description = "Question fermée", body = ErrorResponse),
    ),
)]
#[put("/tournaments/{id}/pickem/questions/{question_id}/answer")]
async fn answer_question(
    state: web::Data<AppState>,
    claims: web::ReqData<Claims>,
    path: web::Path<(Uuid, Uuid)>,
    body: web::Json<AnswerRequest>,
) -> Result<HttpResponse, ApiError> {
    let (tournament_id, question_id) = path.into_inner();
    let tournament = find_tournament(&state, tournament_id).await?;
    let question = find_question(&state, tournament_id, question_id).await?;
    if question.opens_at > now_rfc3339()
        || locked_for(&state, &question, &tournament, &now_rfc3339()).await?
    {
        return Err(ApiError::PickemLocked);
    }
    let request = body.into_inner();
    let external = external_capabilities(&state, tournament.id).await?;
    let stats = if external.is_none() && question.params.get("stat").is_some() {
        game_stats(&state, &tournament).await?
    } else {
        Vec::new()
    };
    let stat = stat_for(&question, &stats);
    if !answer_supported(&question, external.as_ref(), stat) {
        return Err(invalid(
            "answer",
            "The source does not support answers to this question.",
        ));
    }
    let answer = match question.kind {
        QuestionKind::MostPicked => {
            let allowed = stat.map(|stat| stat.options.as_slice()).unwrap_or_default();
            match (
                &request.choice,
                request.participant_id,
                request.participant_ids,
            ) {
                (Some(choice), None, None) if allowed.iter().any(|o| &o.key == choice) => {
                    json!({ "choice": choice })
                }
                (Some(_), None, None) => {
                    return Err(invalid(
                        "choice",
                        "Cette option n'existe pas pour la question.",
                    ));
                }
                _ => return Err(invalid("choice", "Cette question attend choice seul.")),
            }
        }
        QuestionKind::Total => match (
            request.count,
            request.participant_id,
            request.participant_ids,
        ) {
            (Some(count), None, None) if count <= COUNT_MAX => json!({ "value": count }),
            (Some(_), None, None) => {
                return Err(invalid("count", "Le nombre est trop grand."));
            }
            _ => return Err(invalid("count", "Cette question attend count seul.")),
        },
        QuestionKind::YesNo => match (request.yes, request.participant_id, request.participant_ids)
        {
            (Some(yes), None, None) => json!({ "value": yes }),
            _ => return Err(invalid("yes", "Cette question attend yes seul.")),
        },
        _ => {
            let multiple = matches!(
                question.kind,
                QuestionKind::StepQualifiers | QuestionKind::Ranking
            );
            let picked: Vec<Uuid> = match (request.participant_id, request.participant_ids) {
                (None, Some(ids)) if multiple => ids,
                (Some(id), None) if !multiple => vec![id],
                _ => {
                    return Err(if multiple {
                        invalid(
                            "participant_ids",
                            "Cette question attend participant_ids seul.",
                        )
                    } else {
                        invalid(
                            "participant_id",
                            "Cette question attend participant_id seul.",
                        )
                    });
                }
            };
            let field = if multiple {
                "participant_ids"
            } else {
                "participant_id"
            };
            let expected = expected_of(&state, &question).await?;
            let distinct: HashSet<&Uuid> = picked.iter().collect();
            let exact = question.kind == QuestionKind::Ranking;
            if picked.is_empty()
                || distinct.len() != picked.len()
                || picked.len() > expected
                || (exact && picked.len() != expected)
            {
                return Err(ApiError::Validation(vec![(
                    field,
                    if exact {
                        format!("Exactement {expected} inscrits distincts, du premier au dernier.")
                    } else {
                        format!("De 1 à {expected} inscrits distincts.")
                    },
                )]));
            }
            let registered: HashSet<Uuid> = state
                .store
                .list_participants(tournament_id, PARTICIPANTS_LIMIT, 0)
                .await
                .map_err(write_error)?
                .into_iter()
                .map(|p| p.id)
                .collect();
            if !picked.iter().all(|id| registered.contains(id)) {
                return Err(ApiError::Validation(vec![(
                    field,
                    "Seuls les inscrits du tournoi peuvent être choisis.".into(),
                )]));
            }
            if multiple {
                json!({ "participant_ids": picked })
            } else {
                json!({ "participant_id": picked[0] })
            }
        }
    };
    let saved = state
        .store
        .pickem()
        .upsert_answer(AnswerInput {
            question_id,
            tournament_id,
            user_id: claims.sub,
            answer,
        })
        .await
        .map_err(write_error)?;
    Ok(HttpResponse::Ok().json(saved))
}
