//! Parcours HTTP des pronostics, du Pick'em, de leur résolution et des classements des
//! spectateurs, sur un store en mémoire.

mod common;

use actix_web::http::StatusCode;
use actix_web::test::TestRequest;
use api_public::resolution::{resolve_pending, resolve_tournament};
use api_public::store::{AuthStore, MemoryStore, Role};
use common::{access, app_with, call, logged_in_as, login, request};
use serde_json::{Value, json};
use std::sync::Arc;
use std::time::Duration;
use uuid::Uuid;

macro_rules! app_type {
    () => {
        impl actix_web::dev::Service<
            actix_http::Request,
            Response = actix_web::dev::ServiceResponse<impl actix_web::body::MessageBody>,
            Error = actix_web::Error,
        >
    };
}

const FUTURE: &str = "2099-01-01T00:00:00Z";

async fn send(
    app: &app_type!(),
    method: TestRequest,
    path: &str,
    token: &str,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let request = request(method, path, Some(token));
    call(
        app,
        match body {
            Some(body) => request.set_json(body),
            None => request,
        },
    )
    .await
}

async fn post(app: &app_type!(), path: &str, token: &str, body: Value) -> (StatusCode, Value) {
    send(app, TestRequest::post(), path, token, Some(body)).await
}

async fn put(app: &app_type!(), path: &str, token: &str, body: Value) -> (StatusCode, Value) {
    send(app, TestRequest::put(), path, token, Some(body)).await
}

async fn get(app: &app_type!(), path: &str, token: &str) -> (StatusCode, Value) {
    send(app, TestRequest::get(), path, token, None).await
}

async fn delete(app: &app_type!(), path: &str, token: &str) -> StatusCode {
    send(app, TestRequest::delete(), path, token, None).await.0
}

fn id(value: &Value) -> String {
    value["id"].as_str().unwrap().to_string()
}

struct Arena {
    store: Arc<MemoryStore>,
    admin: String,
    fans: Vec<String>,
    tournament: String,
    step: String,
    participants: Vec<String>,
}

/// Un tournoi en cours de quatre joueurs, une étape `pool` en FFA lancée (un groupe, un
/// qualifié), un barème `kills` et deux spectateurs.
async fn arena(app: &app_type!(), store: Arc<MemoryStore>) -> Arena {
    logged_in_as(app, "root", "secret123").await;
    store.set_role("root", Role::Admin);
    let (_, session) = login(app, "root", "secret123").await;
    let admin = access(&session).to_string();
    let (_, game) = post(app, "/games", &admin, json!({ "name": "TFT" })).await;
    let game = id(&game);
    let (_, stat) = post(
        app,
        "/stats",
        &admin,
        json!({ "name": "Kills", "key": "kills", "type": "flat" }),
    )
    .await;
    let stat = id(&stat);
    send(
        app,
        TestRequest::put(),
        &format!("/games/{game}/stats/{stat}"),
        &admin,
        None,
    )
    .await;
    let (status, tournament) = post(
        app,
        "/tournaments",
        &admin,
        json!({
            "game_id": game, "name": "Open", "start_date": "2026-11-14T18:00:00Z",
            "end_date": "2026-11-15T18:00:00Z", "participant_type": "solo",
            "max_participants": 4,
        }),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{tournament}");
    let tid = id(&tournament);
    let (status, _) = post(
        app,
        &format!("/tournaments/{tid}/scoring-rules"),
        &admin,
        json!({ "stat_id": stat, "mode": "linear", "coefficient": 1.0 }),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let (_, step) = post(
        app,
        &format!("/tournaments/{tid}/steps"),
        &admin,
        json!({
            "position": 1, "format": "pool", "match_type": "ffa", "group_count": 1,
            "group_size": 4, "matches_per_group": 1, "advance_per_group": 1,
        }),
    )
    .await;
    let step = id(&step);
    let status_path = format!("/tournaments/{tid}/status");
    post(
        app,
        &status_path,
        &admin,
        json!({ "status": "registration" }),
    )
    .await;
    for index in 0..4 {
        let session = logged_in_as(app, &format!("player{index}"), "secret123").await;
        let (status, _) = post(
            app,
            &format!("/tournaments/{tid}/participants"),
            access(&session),
            json!({}),
        )
        .await;
        assert_eq!(status, StatusCode::CREATED);
    }
    post(app, &status_path, &admin, json!({ "status": "ongoing" })).await;
    let (status, _) = post(
        app,
        &format!("/tournaments/{tid}/steps/{step}/start"),
        &admin,
        json!({}),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (_, participants) = get(app, &format!("/tournaments/{tid}/participants"), &admin).await;
    let participants = participants.as_array().unwrap().iter().map(id).collect();
    let mut fans = Vec::new();
    for name in ["fan", "rival"] {
        let session = logged_in_as(app, name, "secret123").await;
        fans.push(access(&session).to_string());
    }
    Arena {
        store,
        admin,
        fans,
        tournament: tid,
        step,
        participants,
    }
}

#[actix_web::test]
async fn every_route_requires_a_token() {
    let store = Arc::new(MemoryStore::new());
    let app = app_with(store, Duration::from_secs(3600)).await;
    let (t, m, q) = (Uuid::new_v4(), Uuid::new_v4(), Uuid::new_v4());
    let requests = [
        (
            TestRequest::get(),
            format!("/tournaments/{t}/matches/{m}/prediction"),
        ),
        (
            TestRequest::put(),
            format!("/tournaments/{t}/matches/{m}/prediction"),
        ),
        (
            TestRequest::delete(),
            format!("/tournaments/{t}/matches/{m}/prediction"),
        ),
        (
            TestRequest::get(),
            format!("/tournaments/{t}/matches/{m}/predictions"),
        ),
        (
            TestRequest::get(),
            format!("/tournaments/{t}/bracket-predictions"),
        ),
        (
            TestRequest::get(),
            format!("/tournaments/{t}/steps/{m}/bracket-prediction"),
        ),
        (
            TestRequest::put(),
            format!("/tournaments/{t}/steps/{m}/bracket-prediction"),
        ),
        (TestRequest::get(), "/predictions".to_string()),
        (TestRequest::get(), format!("/tournaments/{t}/leaderboard")),
        (TestRequest::get(), "/leaderboard".to_string()),
        (TestRequest::get(), format!("/tournaments/{t}/pickem")),
        (
            TestRequest::get(),
            format!("/tournaments/{t}/pickem/templates"),
        ),
        (
            TestRequest::post(),
            format!("/tournaments/{t}/pickem/questions"),
        ),
        (
            TestRequest::patch(),
            format!("/tournaments/{t}/pickem/questions/{q}"),
        ),
        (
            TestRequest::delete(),
            format!("/tournaments/{t}/pickem/questions/{q}"),
        ),
        (
            TestRequest::put(),
            format!("/tournaments/{t}/pickem/questions/{q}/answer"),
        ),
    ];
    for (method, path) in requests {
        let (status, _) = call(&app, request(method, &path, None)).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED, "{path}");
    }
}

#[actix_web::test]
async fn predictions_and_pickem_are_resolved_into_leaderboards() {
    let store = Arc::new(MemoryStore::new());
    let events = Arc::new(infra::MemoryBus::new());
    let live = Arc::new(infra::MemoryLive::new());
    let config = api_public::config::AuthConfig {
        jwt_secret: common::SECRET.into(),
        access_token_ttl: Duration::from_secs(900),
        refresh_token_ttl: Duration::from_secs(3600),
    };
    let state = common::with_test_mailer(
        api_public::AppState::new(store.clone(), config)
            .unwrap()
            .with_bus(events.clone(), live.clone()),
    );
    let app = actix_web::test::init_service(api_public::app(state)).await;
    let a = arena(&app, store).await;
    let (tid, step, ids) = (&a.tournament, &a.step, &a.participants);
    let (fan, rival) = (&a.fans[0], &a.fans[1]);
    let matches = format!("/tournaments/{tid}/steps/{step}/matches");
    let group = {
        let (_, ranking) = get(
            &app,
            &format!("/tournaments/{tid}/steps/{step}/ranking"),
            fan,
        )
        .await;
        ranking[0]["group_id"].as_str().unwrap().to_string()
    };

    // Le match principal est prévu plus tard ; un autre l'était déjà ce matin.
    let (_, main) = post(
        &app,
        &matches,
        &a.admin,
        json!({ "group_id": group, "round": 1, "scheduled_at": FUTURE, "participant_ids": ids }),
    )
    .await;
    let main = id(&main);
    let (_, early) = post(
        &app,
        &matches,
        &a.admin,
        json!({ "group_id": group, "round": 1, "scheduled_at": "2026-01-01T00:00:00Z",
                "participant_ids": [ids[0], ids[1]] }),
    )
    .await;
    let early = id(&early);
    let prediction = format!("/tournaments/{tid}/matches/{main}/prediction");

    // Un FFA se pronostique avec un classement de participants du match, sans doublon.
    for body in [
        json!({ "winner_id": ids[0] }),
        json!({ "ranking": [] }),
        json!({ "ranking": [ids[0], ids[0]] }),
        json!({ "ranking": [Uuid::new_v4()] }),
        json!({ "ranking": [ids[0]], "winner_id": ids[0] }),
        json!({ "ranking": [ids[0]], "score": { "winner_games": 2, "loser_games": 0 } }),
    ] {
        let (status, error) = put(&app, &prediction, fan, body.clone()).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{body}: {error}");
    }
    let (status, saved) = put(
        &app,
        &prediction,
        fan,
        json!({ "ranking": [ids[1], ids[0]] }),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{saved}");
    assert_eq!(saved["outcome"], "pending");
    assert_eq!(saved["locked"], false);
    // Il se remplace, se supprime et se refait.
    let (status, _) = put(
        &app,
        &prediction,
        fan,
        json!({ "ranking": [ids[0], ids[1]] }),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(delete(&app, &prediction, fan).await, StatusCode::NO_CONTENT);
    assert_eq!(delete(&app, &prediction, fan).await, StatusCode::NOT_FOUND);
    put(
        &app,
        &prediction,
        fan,
        json!({ "ranking": [ids[0], ids[1]] }),
    )
    .await;
    let (status, mine) = get(&app, &prediction, fan).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(mine["ranking"], json!([ids[0], ids[1]]));
    put(
        &app,
        &prediction,
        rival,
        json!({ "ranking": [ids[3], ids[2]] }),
    )
    .await;

    // L'heure prévue passée, le pronostic est verrouillé par l'horloge du serveur.
    let (status, error) = put(
        &app,
        &format!("/tournaments/{tid}/matches/{early}/prediction"),
        fan,
        json!({ "ranking": [ids[0]] }),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(error["error"], "prediction_locked");
    // Un match d'un autre tournoi est introuvable.
    let (status, _) = get(
        &app,
        &format!("/tournaments/{}/matches/{main}/prediction", Uuid::new_v4()),
        fan,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // Avant le verrouillage, les pronostics des autres restent cachés.
    let all = format!("/tournaments/{tid}/matches/{main}/predictions");
    let (_, hidden) = get(&app, &all, rival).await;
    assert_eq!(hidden["locked"], false);
    assert_eq!(hidden["count"], 2);
    assert_eq!(hidden["distribution"], json!({}));

    // Pick'em : modèles résolubles avec les données du tournoi.
    let pickem = format!("/tournaments/{tid}/pickem");
    let (status, _) = get(&app, &format!("{pickem}/templates"), fan).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (_, templates) = get(&app, &format!("{pickem}/templates"), &a.admin).await;
    let templates = templates.as_array().unwrap();
    // The fixture has no selectable statistic: only the character/map family is withheld.
    assert!(
        templates
            .iter()
            .all(|t| t["available"] == true || t["kind"] == "most_picked"),
        "{templates:?}"
    );
    let qualifiers = templates
        .iter()
        .find(|t| t["kind"] == "step_qualifiers")
        .unwrap();
    assert_eq!(qualifiers["steps"][0]["step_id"], step.as_str());
    assert_eq!(qualifiers["steps"][0]["expected"], 1);

    let questions = format!("{pickem}/questions");
    let (status, _) = post(&app, &questions, fan, json!({ "kind": "top_scorer" })).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    // Le tournoi a commencé : sa date de début ne peut pas servir de fermeture.
    let (status, error) = post(&app, &questions, &a.admin, json!({ "kind": "top_scorer" })).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert!(error["errors"]["locks_at"].is_string());
    let (status, error) = post(
        &app,
        &questions,
        &a.admin,
        json!({ "kind": "step_qualifiers", "locks_at": FUTURE }),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert!(error["errors"]["params"].is_string());
    for (opens_at, locks_at, field) in [
        ("tomorrow", FUTURE, "opens_at"),
        (FUTURE, FUTURE, "opens_at"),
        ("2090-01-01T00:00:00Z", "after the finals", "locks_at"),
    ] {
        let (status, error) = post(
            &app,
            &questions,
            &a.admin,
            json!({"kind":"tournament_winner","opens_at":opens_at,"locks_at":locks_at}),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{error}");
        assert!(error["errors"][field].is_string(), "{error}");
    }
    let mut question_ids = Vec::new();
    for body in [
        json!({ "kind": "tournament_winner", "locks_at": FUTURE }),
        json!({ "kind": "top_scorer", "locks_at": FUTURE, "points": 15 }),
        json!({ "kind": "step_qualifiers", "locks_at": FUTURE, "params": { "step_id": step } }),
    ] {
        let (status, question) = post(&app, &questions, &a.admin, body).await;
        assert_eq!(status, StatusCode::CREATED, "{question}");
        question_ids.push(id(&question));
    }
    let (winner_q, scorer_q, qualifiers_q) = (&question_ids[0], &question_ids[1], &question_ids[2]);
    let answer = |q: &str| format!("{questions}/{q}/answer");

    // Réponses : des inscrits du tournoi, autant que la question en attend.
    let (status, _) = put(
        &app,
        &answer(winner_q),
        fan,
        json!({ "participant_ids": [ids[0]] }),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let (status, _) = put(
        &app,
        &answer(winner_q),
        fan,
        json!({ "participant_id": Uuid::new_v4() }),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let (status, _) = put(
        &app,
        &answer(qualifiers_q),
        fan,
        json!({ "participant_ids": [ids[0], ids[1]] }),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let (status, error) = put(
        &app,
        &answer(qualifiers_q),
        fan,
        json!({"participant_id":ids[0]}),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{error}");
    assert!(error["errors"]["participant_ids"].is_string());
    for (q, body) in [
        (winner_q, json!({ "participant_id": ids[0] })),
        (scorer_q, json!({ "participant_id": ids[0] })),
        (qualifiers_q, json!({ "participant_ids": [ids[0]] })),
    ] {
        let (status, saved) = put(&app, &answer(q), fan, body).await;
        assert_eq!(status, StatusCode::OK, "{saved}");
    }
    put(
        &app,
        &answer(winner_q),
        rival,
        json!({ "participant_id": ids[3] }),
    )
    .await;
    let (_, view) = get(&app, &pickem, fan).await;
    assert_eq!(view.as_array().unwrap().len(), 3);
    assert!(
        view.as_array()
            .unwrap()
            .iter()
            .all(|q| !q["my_answer"].is_null())
    );
    assert!(
        view.as_array()
            .unwrap()
            .iter()
            .all(|q| q["locked"] == false && q["correct_participant_ids"].is_null())
    );

    // Le match a lieu : player0 gagne, player1 deuxième, player2 troisième.
    let (status, _) = post(
        &app,
        &format!("{matches}/{early}/status"),
        &a.admin,
        json!({ "status": "cancelled" }),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let results: Vec<Value> = ids
        .iter()
        .enumerate()
        .map(|(rank, p)| json!({ "participant_id": p, "stats": { "kills": 9 - 3 * rank } }))
        .collect();
    let (status, body) = put(
        &app,
        &format!("{matches}/{main}/results"),
        &a.admin,
        json!({ "results": results }),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let (status, done) = post(
        &app,
        &format!("{matches}/{main}/status"),
        &a.admin,
        json!({ "status": "finished" }),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{done}");
    assert_eq!(done["step_closed"]["step"]["status"], "finished");

    // Verrouillé : plus de modification, et la répartition devient visible.
    let (status, _) = put(&app, &prediction, fan, json!({ "ranking": [ids[3]] })).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(delete(&app, &prediction, fan).await, StatusCode::CONFLICT);
    let (_, shown) = get(&app, &all, rival).await;
    assert_eq!(shown["locked"], true);
    assert_eq!(shown["distribution"][&ids[0]], 1);
    assert_eq!(shown["distribution"][&ids[3]], 1);
    // The public view stays aggregated: names are only shared inside private groups.
    assert!(shown.get("predictions").is_none());
    assert!(!shown.to_string().contains("\"fan\""));

    // Résolution, le tournoi encore en cours : l'étape est jouée, pas le meilleur marqueur.
    let tournament_id: Uuid = tid.parse().unwrap();
    let report = resolve_tournament(a.store.as_ref() as &dyn AuthStore, tournament_id)
        .await
        .unwrap()
        .unwrap();
    assert_eq!((report.predictions, report.answers), (2, 4));
    assert!(!report.settled);
    let (_, mine) = get(&app, &prediction, fan).await;
    assert_eq!(mine["outcome"], "correct");
    assert_eq!(mine["points"], 10.0);
    let (_, view) = get(&app, &pickem, fan).await;
    let outcome = |q: &str| {
        view.as_array()
            .unwrap()
            .iter()
            .find(|v| v["id"] == q)
            .unwrap()["my_answer"]["outcome"]
            .clone()
    };
    assert_eq!(outcome(winner_q), "correct");
    assert!(
        view.as_array()
            .unwrap()
            .iter()
            .all(|v| v["correct_participant_ids"].is_null())
    );
    assert_eq!(outcome(qualifiers_q), "correct");
    assert_eq!(outcome(scorer_q), "pending");

    // Le tournoi terminé, tout est tranché et le tournoi est réglé.
    let (status, _) = post(
        &app,
        &format!("/tournaments/{tid}/status"),
        &a.admin,
        json!({ "status": "finished" }),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let reports = resolve_pending(a.store.as_ref() as &dyn AuthStore, 10)
        .await
        .unwrap();
    assert_eq!(reports.len(), 1);
    assert!(reports[0].as_ref().unwrap().settled);
    let (_, resolved_questions) = get(&app, &pickem, fan).await;
    let winner_view = resolved_questions
        .as_array()
        .unwrap()
        .iter()
        .find(|v| v["id"] == winner_q.as_str())
        .unwrap();
    assert_eq!(winner_view["correct_participant_ids"], json!([ids[0]]));
    // Finished tournaments remain eligible for corrected results.
    assert_eq!(
        resolve_pending(a.store.as_ref() as &dyn AuthStore, 10)
            .await
            .unwrap()
            .len(),
        1
    );

    // fan : classement exact (2 × 5) + vainqueur (30) + meilleur marqueur (15) + qualifié (20).
    // rival : player3 premier (dernier en vrai), player2 deuxième (troisième en vrai) → 2.
    let (status, board) = get(&app, &format!("/tournaments/{tid}/leaderboard"), fan).await;
    assert_eq!(status, StatusCode::OK);
    let summary: Vec<(i64, &str, f64, i64)> = board
        .as_array()
        .unwrap()
        .iter()
        .map(|row| {
            (
                row["rank"].as_i64().unwrap(),
                row["username"].as_str().unwrap(),
                row["points"].as_f64().unwrap(),
                row["correct"].as_i64().unwrap(),
            )
        })
        .collect();
    assert_eq!(summary, [(1, "fan", 75.0, 4), (2, "rival", 2.0, 1)]);

    // Rejouer la résolution ne compte rien deux fois.
    resolve_tournament(a.store.as_ref() as &dyn AuthStore, tournament_id)
        .await
        .unwrap();
    let (_, again) = get(&app, &format!("/tournaments/{tid}/leaderboard"), fan).await;
    assert_eq!(again, board);
    let (_, global) = get(&app, "/leaderboard?limit=1", fan).await;
    assert_eq!(global.as_array().unwrap().len(), 1);
    assert_eq!(global[0]["username"], "fan");
    let (_, page) = get(&app, "/leaderboard?offset=1", fan).await;
    assert_eq!(page[0]["rank"], 2);

    let (_, mine) = get(&app, &format!("/predictions?tournament_id={tid}"), fan).await;
    assert_eq!(mine.as_array().unwrap().len(), 1);

    // A correction after settlement produces an event and replaces points.
    let corrected_results: Vec<Value> = ids
        .iter()
        .enumerate()
        .map(|(index, id)| {
            json!({"participant_id":id,"stats":{"kills":if index == 1 {1000} else {9 - 3 * index}},
               "rank":index + 1})
        })
        .collect();
    let correction_input =
        json!({"report":{"results":corrected_results},"reason":"Verified score correction"});
    let (status, preview) = post(
        &app,
        &format!("{matches}/{main}/correction-preview"),
        &a.admin,
        correction_input.clone(),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{preview}");
    let (status, corrected_result) = post(
        &app,
        &format!("{matches}/{main}/corrections"),
        &a.admin,
        json!({"operation_id":Uuid::new_v4(),"revision":preview["revision"],"reset_downstream":true,
               "report":correction_input["report"],"reason":correction_input["reason"]}),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{corrected_result}");
    let correction = events
        .published()
        .into_iter()
        .find(|event| {
            event.kind
                == domain::events::EventKind::ScoreCorrected {
                    tournament_id: tid.parse().unwrap(),
                    match_id: Some(main.parse().unwrap()),
                    cause: domain::events::ChangeCause::Api,
                }
        })
        .expect("a committed correction must emit score.corrected");
    // Correcting a completed tournament can reopen its sporting state, never its wagers.
    let (status, _) = put(
        &app,
        &answer(scorer_q),
        fan,
        json!({"participant_id":ids[1]}),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    let (status, response) = post(
        &app,
        &format!("/tournaments/{tid}/status"),
        &a.admin,
        json!({"status":"finished"}),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{response}");

    let mut notices = infra::LiveBus::subscribe(live.as_ref());
    api_public::realtime::handle_event(a.store.as_ref(), live.as_ref(), &correction, None)
        .await
        .unwrap();
    let (_, corrected) = get(&app, &format!("/tournaments/{tid}/leaderboard"), fan).await;
    let (_, corrected_global) = get(&app, "/leaderboard", fan).await;
    assert_eq!(corrected_global, corrected);
    assert!(
        std::iter::from_fn(|| notices.try_recv().ok())
            .any(|message| message.event == domain::events::live::PICKEM_RESOLVED)
    );
    let fan_score = corrected
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["username"] == "fan")
        .unwrap()["points"]
        .as_f64()
        .unwrap();
    assert!(fan_score < 75.0, "{corrected}");
    let (_, question_views) = get(&app, &pickem, fan).await;
    let scorer = question_views
        .as_array()
        .unwrap()
        .iter()
        .find(|q| q["id"] == scorer_q.as_str())
        .unwrap();
    assert_eq!(scorer["my_answer"]["outcome"], "incorrect", "{scorer}");
    api_public::realtime::handle_event(a.store.as_ref(), live.as_ref(), &correction, None)
        .await
        .unwrap();
    let (_, replayed) = get(&app, &format!("/tournaments/{tid}/leaderboard"), fan).await;
    assert_eq!(corrected, replayed);

    let (_, templates) = get(&app, &format!("{pickem}/templates"), &a.admin).await;
    for template in templates.as_array().unwrap() {
        assert_eq!(template["available"], false);
        assert!(template["reason"].is_string());
        let (status, error) = post(
            &app,
            &questions,
            &a.admin,
            json!({"kind":template["kind"],"locks_at":FUTURE}),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{error}");
        assert_eq!(error["errors"]["kind"], template["reason"]);
    }

    // Tournoi terminé : le Pick'em est fermé.
    let (status, error) = put(
        &app,
        &answer(winner_q),
        fan,
        json!({ "participant_id": ids[1] }),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(error["error"], "pickem_locked");
    let (status, _) = send(
        &app,
        TestRequest::patch(),
        &format!("{questions}/{winner_q}"),
        &a.admin,
        Some(json!({ "points": 50 })),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(
        delete(&app, &format!("{questions}/{winner_q}"), &a.admin).await,
        StatusCode::CONFLICT
    );
}

#[actix_web::test]
async fn questions_are_editable_only_before_answers_open() {
    let store = Arc::new(MemoryStore::new());
    let app = app_with(store.clone(), Duration::from_secs(3600)).await;
    let a = arena(&app, store).await;
    let questions = format!("/tournaments/{}/pickem/questions", a.tournament);
    let (_, question) = post(
        &app,
        &questions,
        &a.admin,
        json!({ "kind": "tournament_winner", "opens_at": "2090-01-01T00:00:00Z", "locks_at": FUTURE }),
    )
    .await;
    let one = format!("{questions}/{}", id(&question));
    for body in [
        json!({ "points": 0 }),
        json!({ "locks_at": "2020-01-01T00:00:00Z" }),
        json!({ "locks_at": "2080-01-01T00:00:00Z" }),
    ] {
        let (status, _) = send(&app, TestRequest::patch(), &one, &a.admin, Some(body)).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
    }
    let (status, updated) = send(
        &app,
        TestRequest::patch(),
        &one,
        &a.admin,
        Some(json!({ "points": 50 })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{updated}");
    assert_eq!(updated["points"], 50);
    assert_eq!(delete(&app, &one, &a.admin).await, StatusCode::NO_CONTENT);
    assert_eq!(delete(&app, &one, &a.admin).await, StatusCode::NOT_FOUND);
}

#[actix_web::test]
async fn an_open_question_is_immutable_even_before_the_first_answer() {
    let store = Arc::new(MemoryStore::new());
    let app = app_with(store.clone(), Duration::from_secs(3600)).await;
    let a = arena(&app, store).await;
    let questions = format!("/tournaments/{}/pickem/questions", a.tournament);
    let (_, question) = post(
        &app,
        &questions,
        &a.admin,
        json!({"kind":"tournament_winner", "locks_at":FUTURE}),
    )
    .await;
    let one = format!("{questions}/{}", id(&question));
    let (status, _) = send(
        &app,
        TestRequest::patch(),
        &one,
        &a.admin,
        Some(json!({"points":50})),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(delete(&app, &one, &a.admin).await, StatusCode::CONFLICT);
}

/// Crée le match unique de l'arène (un groupe, quatre participants) à l'heure `scheduled_at`.
async fn arena_match(app: &app_type!(), a: &Arena, scheduled_at: &str) -> (String, String) {
    let (tid, step) = (&a.tournament, &a.step);
    let matches = format!("/tournaments/{tid}/steps/{step}/matches");
    let (_, ranking) = get(
        app,
        &format!("/tournaments/{tid}/steps/{step}/ranking"),
        &a.admin,
    )
    .await;
    let group = ranking[0]["group_id"].as_str().unwrap().to_string();
    let (status, found) = post(
        app,
        &matches,
        &a.admin,
        json!({ "group_id": group, "round": 1, "scheduled_at": scheduled_at,
                "participant_ids": a.participants }),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{found}");
    (matches, id(&found))
}

async fn finish_arena_match(
    app: &app_type!(),
    a: &Arena,
    matches: &str,
    found: &str,
    kills: [i32; 4],
) {
    let results: Vec<Value> = a
        .participants
        .iter()
        .zip(kills)
        .map(|(p, kills)| json!({ "participant_id": p, "stats": { "kills": kills } }))
        .collect();
    let (status, body) = put(
        app,
        &format!("{matches}/{found}/results"),
        &a.admin,
        json!({ "results": results }),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let (status, done) = post(
        app,
        &format!("{matches}/{found}/status"),
        &a.admin,
        json!({ "status": "finished" }),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{done}");
}

fn view_of<'a>(views: &'a Value, question: &str) -> &'a Value {
    views
        .as_array()
        .unwrap()
        .iter()
        .find(|v| v["id"] == question)
        .unwrap()
}

#[actix_web::test]
async fn the_five_question_families_are_validated_answered_and_resolved() {
    let store = Arc::new(MemoryStore::new());
    let app = app_with(store.clone(), Duration::from_secs(3600)).await;
    let a = arena(&app, store).await;
    let (tid, ids) = (&a.tournament, &a.participants);
    let (fan, rival) = (&a.fans[0], &a.fans[1]);
    let (matches, played) = arena_match(&app, &a, FUTURE).await;
    let pickem = format!("/tournaments/{tid}/pickem");
    let questions = format!("{pickem}/questions");

    // Eligibility comes from the data: no select statistic and no series here.
    let (_, templates) = get(&app, &format!("{pickem}/templates"), &a.admin).await;
    let template = |kind: &str| {
        templates
            .as_array()
            .unwrap()
            .iter()
            .find(|t| t["kind"] == kind)
            .unwrap()
            .clone()
    };
    assert_eq!(template("most_picked")["available"], false);
    assert_eq!(template("ranking")["max_size"], 4);
    let keys = |kind: &str, param: &str| -> Vec<String> {
        template(kind)["param_options"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|o| o["param"] == param)
            .map(|o| o["key"].as_str().unwrap().to_string())
            .collect()
    };
    assert_eq!(keys("total", "metric"), ["matches", "games", "stat"]);
    assert_eq!(keys("yes_no", "predicate"), ["stat_threshold"]);
    assert_eq!(keys("top_scorer", "stat"), ["kills"]);

    for (body, field) in [
        (json!({ "kind": "most_picked", "locks_at": FUTURE }), "kind"),
        (
            json!({ "kind": "yes_no", "locks_at": FUTURE, "params": { "predicate": "decider_game" } }),
            "params",
        ),
        (
            json!({ "kind": "ranking", "locks_at": FUTURE, "params": { "size": 5 } }),
            "params",
        ),
        (
            json!({ "kind": "ranking", "locks_at": FUTURE, "params": { "size": 1 } }),
            "params",
        ),
        (
            json!({ "kind": "total", "locks_at": FUTURE, "params": { "metric": "stat", "stat": "deaths" } }),
            "params",
        ),
        (
            json!({ "kind": "top_scorer", "locks_at": FUTURE, "params": { "stat": "deaths" } }),
            "params",
        ),
        (
            json!({ "kind": "yes_no", "locks_at": FUTURE,
                    "params": { "predicate": "stat_threshold", "stat": "kills" } }),
            "params",
        ),
    ] {
        let (status, error) = post(&app, &questions, &a.admin, body.clone()).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{body}: {error}");
        assert!(error["errors"][field].is_string(), "{body}: {error}");
    }

    let mut created = Vec::new();
    for body in [
        json!({ "kind": "total", "locks_at": FUTURE, "params": { "metric": "matches" } }),
        json!({ "kind": "total", "locks_at": FUTURE, "params": { "metric": "stat", "stat": "kills" } }),
        json!({ "kind": "top_scorer", "locks_at": FUTURE, "params": { "stat": "kills" } }),
        json!({ "kind": "ranking", "locks_at": FUTURE, "params": { "size": 2 } }),
        json!({ "kind": "yes_no", "locks_at": FUTURE,
                "params": { "predicate": "stat_threshold", "stat": "kills", "at_least": 9 } }),
        json!({ "kind": "yes_no", "locks_at": FUTURE,
                "params": { "predicate": "stat_threshold", "stat": "kills", "at_least": 100 } }),
    ] {
        let (status, question) = post(&app, &questions, &a.admin, body).await;
        assert_eq!(status, StatusCode::CREATED, "{question}");
        created.push(id(&question));
    }
    let [matches_q, kills_q, scorer_q, order_q, nine_q, hundred_q] = &created[..] else {
        unreachable!()
    };
    let answer = |q: &str| format!("{questions}/{q}/answer");

    // Each family accepts only its own answer shape.
    for (q, body) in [
        (matches_q, json!({ "yes": true })),
        (matches_q, json!({ "count": 1_000_001 })),
        (nine_q, json!({ "count": 1 })),
        (order_q, json!({ "participant_ids": [ids[0]] })),
        (order_q, json!({ "participant_ids": [ids[0], ids[0]] })),
        (
            order_q,
            json!({ "participant_ids": [ids[0], Uuid::new_v4()] }),
        ),
        (scorer_q, json!({ "choice": "jett" })),
    ] {
        let (status, error) = put(&app, &answer(q), fan, body.clone()).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{body}: {error}");
    }
    for (q, who, body) in [
        (matches_q, fan, json!({ "count": 1 })),
        (matches_q, rival, json!({ "count": 2 })),
        (kills_q, fan, json!({ "count": 18 })),
        (kills_q, rival, json!({ "count": 17 })),
        (scorer_q, fan, json!({ "participant_id": ids[0] })),
        (order_q, fan, json!({ "participant_ids": [ids[0], ids[1]] })),
        (
            order_q,
            rival,
            json!({ "participant_ids": [ids[1], ids[0]] }),
        ),
        (nine_q, fan, json!({ "yes": true })),
        (nine_q, rival, json!({ "yes": false })),
        (hundred_q, fan, json!({ "yes": false })),
    ] {
        let (status, saved) = put(&app, &answer(q), who, body).await;
        assert_eq!(status, StatusCode::OK, "{saved}");
    }

    // Data has not arrived yet: pending, never cancelled.
    finish_arena_match(&app, &a, &matches, &played, [9, 6, 3, 0]).await;
    let tournament_id: Uuid = tid.parse().unwrap();
    resolve_tournament(a.store.as_ref() as &dyn AuthStore, tournament_id)
        .await
        .unwrap();
    let (_, view) = get(&app, &pickem, fan).await;
    assert_eq!(view_of(&view, matches_q)["status"], "pending");
    assert!(view_of(&view, matches_q)["cancellation_reason"].is_null());
    // The last step is finished, so the ranking is known before the tournament ends.
    assert_eq!(view_of(&view, order_q)["status"], "pending");

    post(
        &app,
        &format!("/tournaments/{tid}/status"),
        &a.admin,
        json!({ "status": "finished" }),
    )
    .await;
    let report = resolve_tournament(a.store.as_ref() as &dyn AuthStore, tournament_id)
        .await
        .unwrap()
        .unwrap();
    assert!(report.cancelled.is_empty());
    let (_, view) = get(&app, &pickem, fan).await;
    let outcome = |who: &Value, q: &str| view_of(who, q)["my_answer"]["outcome"].clone();
    assert_eq!(outcome(&view, matches_q), "correct");
    assert_eq!(outcome(&view, kills_q), "correct");
    assert_eq!(outcome(&view, scorer_q), "correct");
    assert_eq!(outcome(&view, order_q), "correct");
    assert_eq!(outcome(&view, nine_q), "correct");
    assert_eq!(outcome(&view, hundred_q), "correct");
    assert_eq!(view_of(&view, kills_q)["status"], "resolved");
    assert_eq!(view_of(&view, kills_q)["stat_label"], "Kills");
    assert_eq!(view_of(&view, kills_q)["supported"], true);
    assert_eq!(view_of(&view, kills_q)["options"], json!([]));
    assert_eq!(
        view_of(&view, kills_q)["correct_answer"],
        json!({ "value": 18.0 })
    );
    assert_eq!(
        view_of(&view, nine_q)["correct_answer"],
        json!({ "value": true })
    );
    assert_eq!(
        view_of(&view, order_q)["correct_answer"],
        json!({ "participant_ids": [ids[0], ids[1]] })
    );
    let (_, theirs) = get(&app, &pickem, rival).await;
    assert_eq!(outcome(&theirs, matches_q), "incorrect");
    assert_eq!(outcome(&theirs, kills_q), "incorrect");
    assert_eq!(outcome(&theirs, order_q), "incorrect");
    assert_eq!(outcome(&theirs, nine_q), "incorrect");
    // Replaying and correcting award the same points, once.
    let (_, before) = get(&app, &format!("/tournaments/{tid}/leaderboard"), fan).await;
    for _ in 0..2 {
        resolve_tournament(a.store.as_ref() as &dyn AuthStore, tournament_id)
            .await
            .unwrap();
    }
    let (_, after) = get(&app, &format!("/tournaments/{tid}/leaderboard"), fan).await;
    assert_eq!(after, before);
    // 20 + 20 + 20 + 25 + 10 + 10 for fan; nothing for rival.
    assert_eq!(after[0]["points"], 105.0);
}

#[actix_web::test]
async fn a_missing_fact_cancels_once_while_a_real_zero_still_scores() {
    let store = Arc::new(MemoryStore::new());
    let app = app_with(store.clone(), Duration::from_secs(3600)).await;
    let a = arena(&app, store).await;
    let (tid, ids) = (&a.tournament, &a.participants);
    let (fan, rival) = (&a.fans[0], &a.fans[1]);
    let (matches, only) = arena_match(&app, &a, FUTURE).await;
    let questions = format!("/tournaments/{tid}/pickem/questions");
    let mut created = Vec::new();
    for body in [
        json!({ "kind": "total", "locks_at": FUTURE, "params": { "metric": "matches" } }),
        json!({ "kind": "total", "locks_at": FUTURE, "params": { "metric": "stat", "stat": "kills" } }),
        json!({ "kind": "ranking", "locks_at": FUTURE, "params": { "size": 2 } }),
    ] {
        let (status, question) = post(&app, &questions, &a.admin, body).await;
        assert_eq!(status, StatusCode::CREATED, "{question}");
        created.push(id(&question));
    }
    let [matches_q, kills_q, order_q] = &created[..] else {
        unreachable!()
    };
    for (q, who, body) in [
        (matches_q, fan, json!({ "count": 0 })),
        (matches_q, rival, json!({ "count": 1 })),
        (kills_q, fan, json!({ "count": 5 })),
        (
            order_q,
            rival,
            json!({ "participant_ids": [ids[0], ids[1]] }),
        ),
    ] {
        let (status, saved) = put(&app, &format!("{questions}/{q}/answer"), who, body).await;
        assert_eq!(status, StatusCode::OK, "{saved}");
    }

    // The only match is cancelled and the tournament ends: no match was played at all.
    let (status, _) = post(
        &app,
        &format!("{matches}/{only}/status"),
        &a.admin,
        json!({ "status": "cancelled" }),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    post(
        &app,
        &format!("/tournaments/{tid}/status"),
        &a.admin,
        json!({ "status": "finished" }),
    )
    .await;
    let tournament_id: Uuid = tid.parse().unwrap();
    let store: &dyn AuthStore = a.store.as_ref();
    let first = resolve_tournament(store, tournament_id)
        .await
        .unwrap()
        .unwrap();
    let mut cancelled: Vec<Uuid> = first.cancelled.iter().map(|c| c.question_id).collect();
    cancelled.sort_unstable();
    let mut expected: Vec<Uuid> = [kills_q, order_q]
        .iter()
        .map(|q| q.parse().unwrap())
        .collect();
    expected.sort_unstable();
    assert_eq!(cancelled, expected);
    // The cancellation names the participants who had answered.
    let kills_cancel = first
        .cancelled
        .iter()
        .find(|c| c.question_id.to_string() == *kills_q)
        .unwrap();
    assert_eq!(kills_cancel.reason.as_str(), "data_unavailable");
    assert_eq!(kills_cancel.user_ids.len(), 1);

    let (_, view) = get(&app, &format!("/tournaments/{tid}/pickem"), fan).await;
    assert_eq!(view_of(&view, matches_q)["status"], "resolved");
    // A real zero is an answer: 0 matches finished, and fan said 0.
    assert_eq!(view_of(&view, matches_q)["my_answer"]["outcome"], "correct");
    assert_eq!(view_of(&view, matches_q)["my_answer"]["points"], 20.0);
    assert_eq!(view_of(&view, kills_q)["status"], "cancelled");
    assert_eq!(
        view_of(&view, kills_q)["cancellation_reason"],
        "data_unavailable"
    );
    assert_eq!(view_of(&view, kills_q)["my_answer"]["outcome"], "void");
    assert_eq!(view_of(&view, kills_q)["my_answer"]["points"], 0.0);

    // Replaying the resolution announces no cancellation a second time.
    for _ in 0..3 {
        let again = resolve_tournament(store, tournament_id)
            .await
            .unwrap()
            .unwrap();
        assert!(again.cancelled.is_empty());
    }
    let stored = store
        .pickem()
        .list_cancellations(tournament_id)
        .await
        .unwrap();
    assert_eq!(stored.len(), 2);
}

#[actix_web::test]
async fn prediction_modes_points_and_round_weights_are_configurable() {
    let store = Arc::new(MemoryStore::new());
    let app = app_with(store.clone(), Duration::from_secs(3600)).await;
    let a = arena(&app, store).await;
    let (tid, step, ids) = (&a.tournament, &a.step, &a.participants);
    let fan = &a.fans[0];
    let (matches, played) = arena_match(&app, &a, FUTURE).await;
    let config = format!("/tournaments/{tid}/prediction-config");
    let step_config = format!("/tournaments/{tid}/steps/{step}/prediction-config");
    let prediction = format!("/tournaments/{tid}/matches/{played}/prediction");

    // Without any setting, the historical scale applies.
    let (status, shown) = get(&app, &config, fan).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(shown[0]["configured"], false);
    assert_eq!(
        (
            shown[0]["mode"].clone(),
            shown[0]["winner_points"].clone(),
            shown[0]["exact_score_bonus"].clone()
        ),
        (json!("match"), json!(10.0), json!(5.0))
    );
    assert_eq!(shown[1]["step_id"], step.as_str());

    let (status, _) = put(&app, &config, fan, json!({ "mode": "match" })).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    for body in [
        json!({ "mode": "match", "winner_points": 0 }),
        json!({ "mode": "match", "exact_score_bonus": -1 }),
        json!({ "mode": "match", "round_weights": [1.0, 0.0] }),
        json!({ "mode": "match", "round_weights": vec![1.0; 33] }),
        json!({ "mode": "match", "locks_at": FUTURE }),
        json!({ "mode": "nobody" }),
    ] {
        let (status, error) = put(&app, &config, &a.admin, body.clone()).await;
        assert!(status.is_client_error(), "{body}: {error}");
    }
    // The step has started: its own rules can no longer change.
    let (status, _) = put(&app, &step_config, &a.admin, json!({ "mode": "bracket" })).await;
    assert_eq!(status, StatusCode::CONFLICT);

    // Round weights multiply the points of the round; the final weight repeats.
    let (status, saved) = put(
        &app,
        &config,
        &a.admin,
        json!({ "mode": "combined", "winner_points": 20, "round_weights": [2.0, 3.0] }),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{saved}");
    assert_eq!(saved["configured"], true);
    let (status, _) = put(
        &app,
        &prediction,
        fan,
        json!({ "ranking": [ids[0], ids[1]] }),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    // `bracket` closes the whole phase once it has started, even for a match still to come.
    put(&app, &config, &a.admin, json!({ "mode": "bracket" })).await;
    let (status, error) = put(
        &app,
        &prediction,
        fan,
        json!({ "ranking": [ids[1], ids[0]] }),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(error["error"], "prediction_locked");
    assert_eq!(delete(&app, &prediction, fan).await, StatusCode::CONFLICT);
    let (_, mine) = get(&app, &prediction, fan).await;
    assert_eq!(mine["locked"], true);
    put(
        &app,
        &config,
        &a.admin,
        json!({ "mode": "combined", "round_weights": [2.0, 3.0] }),
    )
    .await;
    let (status, _) = put(
        &app,
        &prediction,
        fan,
        json!({ "ranking": [ids[0], ids[1]] }),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    finish_arena_match(&app, &a, &matches, &played, [9, 6, 3, 0]).await;
    let tournament_id: Uuid = tid.parse().unwrap();
    resolve_tournament(a.store.as_ref() as &dyn AuthStore, tournament_id)
        .await
        .unwrap();
    // Two exact ranks (5 + 5) in round 1, weighted 2.
    let (_, mine) = get(&app, &prediction, fan).await;
    assert_eq!(
        (mine["outcome"].clone(), mine["points"].clone()),
        (json!("correct"), json!(20.0))
    );
}

#[actix_web::test]
async fn a_pending_step_takes_its_own_setting_until_it_starts() {
    let store = Arc::new(MemoryStore::new());
    let app = app_with(store.clone(), Duration::from_secs(3600)).await;
    let a = arena(&app, store).await;
    let tid = &a.tournament;
    // A draft tournament whose second step has not started can still be configured.
    let (_, current) = get(&app, &format!("/tournaments/{tid}"), &a.admin).await;
    let (status, draft) = post(
        &app,
        "/tournaments",
        &a.admin,
        json!({
            "game_id": current["game_id"], "name": "Draft", "start_date": "2098-11-14T18:00:00Z",
            "end_date": "2098-11-15T18:00:00Z", "participant_type": "solo", "max_participants": 4,
        }),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{draft}");
    let draft = id(&draft);
    let mut created = Vec::new();
    for (position, size) in [(1, 4), (2, 2)] {
        let (status, step) = post(
            &app,
            &format!("/tournaments/{draft}/steps"),
            &a.admin,
            json!({
                "position": position, "format": "pool", "match_type": "ffa", "group_count": 1,
                "group_size": size, "matches_per_group": 1, "advance_per_group": 1,
            }),
        )
        .await;
        assert_eq!(status, StatusCode::CREATED, "{step}");
        created.push(step);
    }
    let next = &created[1];
    let next = id(next);
    let path = format!("/tournaments/{draft}/steps/{next}/prediction-config");
    for locks_at in ["tomorrow", "2000-01-01T00:00:00Z"] {
        let (status, error) = put(
            &app,
            &path,
            &a.admin,
            json!({ "mode": "bracket", "locks_at": locks_at }),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{error}");
        assert!(error["errors"]["locks_at"].is_string(), "{error}");
    }
    let (status, saved) = put(
        &app,
        &path,
        &a.admin,
        json!({ "mode": "bracket", "locks_at": FUTURE, "round_weights": [1, 2] }),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{saved}");
    assert_eq!(saved["step_id"], next.as_str());
    assert_eq!(saved["phase_locks_at"], "2099-01-01T00:00:00.000000Z");
    let (_, shown) = get(
        &app,
        &format!("/tournaments/{draft}/prediction-config"),
        &a.admin,
    )
    .await;
    let row = shown
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["step_id"] == next.as_str())
        .unwrap();
    assert_eq!(
        (row["configured"].clone(), row["mode"].clone()),
        (json!(true), json!("bracket"))
    );
    // Unknown step, then removal back to the tournament default.
    let (status, _) = put(
        &app,
        &format!(
            "/tournaments/{tid}/steps/{}/prediction-config",
            Uuid::new_v4()
        ),
        &a.admin,
        json!({ "mode": "match" }),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(delete(&app, &path, &a.fans[0]).await, StatusCode::FORBIDDEN);
    assert_eq!(delete(&app, &path, &a.admin).await, StatusCode::NO_CONTENT);
    assert_eq!(delete(&app, &path, &a.admin).await, StatusCode::NOT_FOUND);

    // Once the tournament is over, nothing changes any more.
    post(
        &app,
        &format!("/tournaments/{tid}/status"),
        &a.admin,
        json!({ "status": "finished" }),
    )
    .await;
    let (status, _) = put(
        &app,
        &format!("/tournaments/{tid}/prediction-config"),
        &a.admin,
        json!({ "mode": "match" }),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    let started = format!("/tournaments/{tid}/steps/{}/prediction-config", a.step);
    assert_eq!(delete(&app, &started, &a.admin).await, StatusCode::CONFLICT);
}

#[actix_web::test]
async fn bracket_predictions_are_atomic_distinct_and_frozen_when_play_begins() {
    let store = Arc::new(MemoryStore::new());
    let app = app_with(store.clone(), Duration::from_secs(3600)).await;
    let a = arena(&app, store).await;
    let (_, original) = get(&app, &format!("/tournaments/{}", a.tournament), &a.admin).await;
    let (status, tournament) = post(
        &app,
        "/tournaments",
        &a.admin,
        json!({
            "game_id": original["game_id"], "name": "Bracket Open",
            "start_date": "2026-11-14T18:00:00Z", "end_date": "2026-11-15T18:00:00Z",
            "participant_type": "solo", "max_participants": 4,
        }),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{tournament}");
    let tid = id(&tournament);
    let status_path = format!("/tournaments/{tid}/status");
    let (status, step) = post(
        &app,
        &format!("/tournaments/{tid}/steps"),
        &a.admin,
        json!({"position":1,"format":"single_elim","match_type":"duel",
               "group_count":1,"group_size":4,"matches_per_group":1,"advance_per_group":1}),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{step}");
    let step = id(&step);
    let path = format!("/tournaments/{tid}/steps/{step}");
    let (status, config) = put(
        &app,
        &format!("{path}/prediction-config"),
        &a.admin,
        json!({"mode":"combined","round_weights":[1,2],"locks_at":FUTURE}),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{config}");
    assert_eq!(
        post(
            &app,
            &status_path,
            &a.admin,
            json!({"status":"registration"})
        )
        .await
        .0,
        StatusCode::OK
    );
    let mut ids = Vec::new();
    for index in 0..4 {
        let (_, session) = login(&app, &format!("player{index}"), "secret123").await;
        let (_, participant) = post(
            &app,
            &format!("/tournaments/{tid}/participants"),
            access(&session),
            json!({}),
        )
        .await;
        ids.push(id(&participant));
    }
    assert_eq!(
        post(&app, &status_path, &a.admin, json!({"status":"ongoing"}))
            .await
            .0,
        StatusCode::OK
    );
    assert_eq!(
        post(&app, &format!("{path}/start"), &a.admin, json!({}))
            .await
            .0,
        StatusCode::OK
    );
    let (_, ranking) = get(&app, &format!("{path}/ranking"), &a.admin).await;
    let group = &ranking[0]["group_id"];
    let (_, final_match) = post(
        &app,
        &format!("{path}/matches"),
        &a.admin,
        json!({"group_id":group,"round":2,"scheduled_at":FUTURE,"best_of":3}),
    )
    .await;
    let final_match = id(&final_match);
    let mut semis = Vec::new();
    for pair in ids.as_chunks::<2>().0 {
        let (_, found) = post(
            &app,
            &format!("{path}/matches"),
            &a.admin,
            json!({"group_id":group,"round":1,"scheduled_at":FUTURE,"best_of":3,
                   "participant_ids":pair,"next_match_id":final_match}),
        )
        .await;
        semis.push(id(&found));
    }
    let board = format!("{path}/bracket-prediction");
    let list = format!("/tournaments/{tid}/bracket-predictions");
    let fan = &a.fans[0];
    let (_, options) = get(&app, &board, fan).await;
    assert_eq!(options["locked"], false, "{options}");
    assert_eq!(options["matches"][2]["points"], 20.0);
    let (_, summary) = get(&app, &list, fan).await;
    assert_eq!(summary[0]["possible_points"], 40.0);
    assert_eq!(summary[0]["rounds"].as_array().unwrap().len(), 2);
    assert_eq!(
        (summary[0]["picked"].clone(), summary[0]["total"].clone()),
        (json!(0), json!(3))
    );
    let entries = |winner: &str| {
        json!({"picks":[
            {"match_id":semis[0],"winner_id":ids[0]},
            {"match_id":semis[1],"winner_id":ids[2]},
            {"match_id":final_match,"winner_id":winner}
        ]})
    };
    let (status, saved) = put(&app, &board, fan, entries(&ids[0])).await;
    assert_eq!(status, StatusCode::OK, "{saved}");
    assert_eq!(saved["matches"][2]["winner_id"], ids[0]);
    assert_eq!(
        put(&app, &board, fan, entries(&ids[1])).await.0,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(get(&app, &board, fan).await.1, saved);
    assert!(get(&app, &board, &a.fans[1]).await.1["matches"][2]["winner_id"].is_null());
    let individual = format!("/tournaments/{tid}/matches/{}/prediction", semis[0]);
    assert_eq!(get(&app, &individual, fan).await.0, StatusCode::NOT_FOUND);
    assert_eq!(
        put(
            &app,
            &individual,
            fan,
            json!({"winner_id":ids[1],
        "score":{"winner_games":2,"loser_games":1}})
        )
        .await
        .0,
        StatusCode::OK
    );
    assert_eq!(get(&app, &board, fan).await.1, saved);
    let scoped_config = |locks_at: &str| api_public::store::PredictionConfigInput {
        tournament_id: tid.parse().unwrap(),
        step_id: Some(step.parse().unwrap()),
        mode: api_public::store::PredictionMode::Combined,
        winner_points: 10.0,
        exact_score_bonus: 5.0,
        round_weights: vec![1.0, 2.0],
        locks_at: Some(locks_at.into()),
    };
    // Move the deadline without sleeping or making it dependent on the runner clock.
    a.store
        .pickem()
        .upsert_prediction_config(scoped_config("2000-01-01T00:00:00.000000Z"))
        .await
        .unwrap();
    let (status, _) = put(&app, &board, fan, entries(&ids[2])).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(get(&app, &board, fan).await.1["matches"], saved["matches"]);
    a.store
        .pickem()
        .upsert_prediction_config(scoped_config(FUTURE))
        .await
        .unwrap();
    let (status, started) = post(
        &app,
        &format!("{path}/matches/{}/status", semis[0]),
        &a.admin,
        json!({"status":"ongoing"}),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{started}");
    assert_eq!(get(&app, &board, fan).await.1["locked"], true);
    let (status, error) = put(&app, &board, fan, entries(&ids[2])).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(error["error"], "prediction_locked");
}
