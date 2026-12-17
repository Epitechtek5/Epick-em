//! Spectator rankings beyond a single tournament: score history, awards, corrections, seasons
//! and private groups, on an in-memory store.

mod common;

use actix_web::http::StatusCode;
use actix_web::test::TestRequest;
use api_public::resolution::resolve_tournament;
use api_public::store::{MemoryStore, Role};
use common::{SECRET, access, app_with, call, logged_in_as, login, request};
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

async fn patch(app: &app_type!(), path: &str, token: &str, body: Value) -> (StatusCode, Value) {
    send(app, TestRequest::patch(), path, token, Some(body)).await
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

struct Account {
    token: String,
    id: String,
}

async fn account(app: &app_type!(), name: &str) -> Account {
    let session = logged_in_as(app, name, "secret123").await;
    let claims = api_public::auth::decode_access_token(access(&session), SECRET).unwrap();
    Account {
        token: access(&session).to_string(),
        id: claims.sub.to_string(),
    }
}

struct Bracket {
    store: Arc<MemoryStore>,
    admin: String,
    fan: Account,
    rival: Account,
    outsider: Account,
    tid: String,
    base: String,
    /// Round-one matches, in bracket order.
    first_round: Vec<Value>,
}

/// An ongoing single-elimination duel bracket of eight players, generated, and three spectators.
async fn bracket(app: &app_type!(), store: Arc<MemoryStore>) -> Bracket {
    logged_in_as(app, "root", "secret123").await;
    store.set_role("root", Role::Admin);
    let (_, session) = login(app, "root", "secret123").await;
    let admin = access(&session).to_string();
    let (_, game) = post(app, "/games", &admin, json!({ "name": "Chess" })).await;
    let (status, tournament) = post(
        app,
        "/tournaments",
        &admin,
        json!({
            "game_id": id(&game), "name": "Open", "start_date": "2026-11-14T18:00:00Z",
            "end_date": "2026-11-15T18:00:00Z", "participant_type": "solo",
            "max_participants": 8,
        }),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{tournament}");
    let tid = id(&tournament);
    let (status, step) = post(
        app,
        &format!("/tournaments/{tid}/steps"),
        &admin,
        json!({
            "position": 1, "format": "single_elim", "match_type": "duel", "group_count": 1,
            "group_size": 8, "matches_per_group": 1, "advance_per_group": 1,
        }),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{step}");
    let step = id(&step);
    let status_path = format!("/tournaments/{tid}/status");
    post(
        app,
        &status_path,
        &admin,
        json!({ "status": "registration" }),
    )
    .await;
    for index in 0..8 {
        let player = account(app, &format!("player{index}")).await;
        let (status, body) = post(
            app,
            &format!("/tournaments/{tid}/participants"),
            &player.token,
            json!({}),
        )
        .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
    }
    post(app, &status_path, &admin, json!({ "status": "ongoing" })).await;
    let base = format!("/tournaments/{tid}/steps/{step}");
    let (status, started) = post(app, &format!("{base}/start"), &admin, json!({})).await;
    assert_eq!(status, StatusCode::OK, "{started}");
    let (status, generated) = post(app, &format!("{base}/generate"), &admin, json!({})).await;
    assert_eq!(status, StatusCode::CREATED, "{}", generated["error"]);
    let (_, list) = get(app, &format!("{base}/matches"), &admin).await;
    let mut first_round: Vec<Value> = list
        .as_array()
        .unwrap()
        .iter()
        .filter(|m| m["round"] == 1)
        .cloned()
        .collect();
    first_round.sort_by_key(|m| m["number"].as_i64());
    assert_eq!(first_round.len(), 4);
    Bracket {
        store,
        admin,
        fan: account(app, "fan").await,
        rival: account(app, "rival").await,
        outsider: account(app, "outsider").await,
        tid,
        base,
        first_round,
    }
}

fn members(found: &Value) -> Vec<String> {
    found["participants"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| p["participant_id"].as_str().unwrap().to_string())
        .collect()
}

/// The match result where the first (or, reversed, the second) participant wins.
fn report_for(found: &Value, reverse: bool) -> Value {
    json!({"results": members(found).iter().enumerate().map(|(index, id)| json!({
        "participant_id": id, "stats": {}, "rank": if reverse { 2 - index } else { index + 1 }
    })).collect::<Vec<_>>()})
}

async fn predict(app: &app_type!(), b: &Bracket, token: &str, found: &Value, winner: usize) {
    let (status, body) = put(
        app,
        &format!("/tournaments/{}/matches/{}/prediction", b.tid, id(found)),
        token,
        json!({ "winner_id": members(found)[winner] }),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
}

async fn adjudicate(app: &app_type!(), b: &Bracket, found: &Value) {
    let action = json!({"operation_id": Uuid::new_v4(), "revision": 0, "action": {
        "kind": "adjudicate", "reason": "Verified scores", "report": report_for(found, false)}});
    let path = format!("{}/matches/{}/workflow", b.base, id(found));
    let (status, body) = post(app, &path, &b.admin, action).await;
    assert_eq!(status, StatusCode::OK, "{body}");
}

/// Reverses the winner of a finished match through the correction workflow.
async fn correct(app: &app_type!(), b: &Bracket, found: &Value) {
    let base = format!("{}/matches/{}", b.base, id(found));
    let input = json!({"report": report_for(found, true), "reason": "Corrected after review"});
    let (status, preview) = post(
        app,
        &format!("{base}/correction-preview"),
        &b.admin,
        input.clone(),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{preview}");
    let correction = json!({"operation_id": Uuid::new_v4(), "revision": preview["revision"],
        "reset_downstream": true, "report": input["report"], "reason": input["reason"]});
    let (status, body) = post(app, &format!("{base}/corrections"), &b.admin, correction).await;
    assert_eq!(status, StatusCode::OK, "{body}");
}

async fn resolve(b: &Bracket) -> api_public::resolution::ResolutionReport {
    resolve_tournament(&*b.store, b.tid.parse().unwrap())
        .await
        .unwrap()
        .unwrap()
}

fn points_of(board: &Value, user: &str) -> (i64, f64) {
    let row = board
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["user_id"] == user)
        .unwrap_or_else(|| panic!("{user} missing from {board}"));
    (
        row["rank"].as_i64().unwrap(),
        row["points"].as_f64().unwrap(),
    )
}

#[actix_web::test]
async fn a_correction_reverses_the_leader_breaks_a_streak_and_replays_to_nothing() {
    let store = Arc::new(MemoryStore::new());
    let app = app_with(store.clone(), Duration::from_secs(3600)).await;
    let b = bracket(&app, store).await;
    // The fan backs every first seed; the rival disagrees on matches 1 and 3.
    for (index, found) in b.first_round.iter().enumerate() {
        predict(&app, &b, &b.fan.token, found, 0).await;
        predict(&app, &b, &b.rival.token, found, usize::from(index % 2 == 0)).await;
    }
    for found in &b.first_round {
        adjudicate(&app, &b, found).await;
    }
    let report = resolve(&b).await;
    assert_eq!(report.changed, 8);
    let fan_id: Uuid = b.fan.id.parse().unwrap();
    assert_eq!(report.awards.granted.len(), 1, "{:?}", report.awards);
    assert_eq!(report.awards.granted[0].user_id, fan_id);
    assert_eq!(report.awards.granted[0].level, 3);

    let board = format!("/tournaments/{}/leaderboard", b.tid);
    let (_, ranks) = get(&app, &board, &b.fan.token).await;
    assert_eq!(points_of(&ranks, &b.fan.id), (1, 40.0));
    assert_eq!(points_of(&ranks, &b.rival.id), (2, 20.0));
    let (_, history) = get(&app, "/me/score-history", &b.fan.token).await;
    let history = history.as_array().unwrap().clone();
    assert_eq!(history.len(), 4);
    assert!(history.iter().all(|e| e["reason"] == "result"
        && e["old_points"] == 0.0
        && e["new_points"] == 10.0
        && e["source"] == "prediction"
        && e["revision"].is_string()));
    let cursor = history.last().unwrap()["id"].as_i64().unwrap();

    // Replaying the resolution writes nothing and announces nothing.
    let replay = resolve(&b).await;
    assert_eq!(replay.changed, 0);
    assert_eq!(replay.awards, Default::default());
    let (_, again) = get(&app, "/me/score-history", &b.fan.token).await;
    assert_eq!(again.as_array().unwrap().len(), 4);

    // Matches 1 and 3 are corrected: the rival was right after all.
    correct(&app, &b, &b.first_round[0]).await;
    correct(&app, &b, &b.first_round[2]).await;
    let report = resolve(&b).await;
    assert_eq!(report.changed, 4);
    // The fan's streak is broken; the rival now has four right in a row.
    let rival_id: Uuid = b.rival.id.parse().unwrap();
    assert_eq!(report.awards.revoked.len(), 1);
    assert_eq!(report.awards.revoked[0].user_id, fan_id);
    assert_eq!(report.awards.granted.len(), 1);
    assert_eq!(report.awards.granted[0].user_id, rival_id);
    let (_, ranks) = get(&app, &board, &b.fan.token).await;
    assert_eq!(points_of(&ranks, &b.rival.id), (1, 40.0));
    assert_eq!(points_of(&ranks, &b.fan.id), (2, 20.0));

    // The history explains each change from its match, and the cursor only returns news.
    let (_, news) = get(
        &app,
        &format!("/me/score-history?after={cursor}&tournament_id={}", b.tid),
        &b.fan.token,
    )
    .await;
    let news = news.as_array().unwrap();
    assert_eq!(news.len(), 2, "{news:?}");
    let corrected: Vec<&str> = news
        .iter()
        .map(|e| e["subject_id"].as_str().unwrap())
        .collect();
    assert!(corrected.contains(&id(&b.first_round[0]).as_str()));
    assert!(corrected.contains(&id(&b.first_round[2]).as_str()));
    assert!(news.iter().all(|e| e["reason"] == "correction"
        && e["old_outcome"] == "correct"
        && e["new_outcome"] == "incorrect"
        && e["old_points"] == 10.0
        && e["new_points"] == 0.0));
    let (_, overall) = get(&app, "/leaderboard", &b.fan.token).await;
    assert_eq!(points_of(&overall, &b.rival.id), (1, 40.0));
    assert_eq!(points_of(&overall, &b.fan.id), (2, 20.0));
    let (_, rival) = get(&app, "/me/score-history", &b.rival.token).await;
    assert_eq!(rival.as_array().unwrap().len(), 6);

    // The streak badge is revoked, still listed on request, and a replay changes nothing.
    let awards = format!("/tournaments/{}/awards", b.tid);
    let (_, active) = get(&app, &awards, &b.fan.token).await;
    assert_eq!(active.as_array().unwrap().len(), 1);
    assert_eq!(active[0]["user_id"], b.rival.id.as_str());
    let (_, all) = get(&app, "/me/awards?include_revoked=true", &b.fan.token).await;
    assert_eq!(all.as_array().unwrap().len(), 1);
    assert!(all[0]["revoked_at"].is_string());
    assert_eq!(all[0]["kind"], "streak");
    let replay = resolve(&b).await;
    assert_eq!((replay.changed, replay.awards), (0, Default::default()));
    let (_, limited) = get(&app, "/me/score-history?limit=0", &b.fan.token).await;
    assert!(limited["errors"]["limit"].is_string());
}

#[actix_web::test]
async fn groups_rank_their_members_and_reveal_named_picks_only_after_lock() {
    let store = Arc::new(MemoryStore::new());
    let app = app_with(store.clone(), Duration::from_secs(3600)).await;
    let b = bracket(&app, store).await;
    let first = &b.first_round[0];

    // Two groups with different members.
    let (status, friends) = post(
        &app,
        "/groups",
        &b.fan.token,
        json!({ "name": " Friends " }),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{friends}");
    assert_eq!(friends["name"], "Friends");
    let friends = id(&friends);
    let (_, solo) = post(
        &app,
        "/groups",
        &b.outsider.token,
        json!({ "name": "Solo" }),
    )
    .await;
    let solo = id(&solo);
    let (status, _) = post(&app, "/groups", &b.fan.token, json!({ "name": "  " })).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    // Outsiders see nothing: not the group, its leaderboard nor its picks.
    let group = format!("/groups/{friends}");
    for path in [
        group.clone(),
        format!("{group}/leaderboard"),
        format!(
            "{group}/tournaments/{}/matches/{}/predictions",
            b.tid,
            id(first)
        ),
    ] {
        assert_eq!(
            get(&app, &path, &b.rival.token).await.0,
            StatusCode::NOT_FOUND
        );
    }
    // Only the owner invites; the invitation is accepted through the shared flow.
    let (status, _) = post(
        &app,
        "/invitations",
        &b.outsider.token,
        json!({ "type": "group", "resource_id": friends, "recipient_id": b.rival.id }),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, invitation) = post(
        &app,
        "/invitations",
        &b.fan.token,
        json!({ "type": "group", "resource_id": friends, "recipient_id": b.rival.id }),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{invitation}");
    // A link reveals only the group's name to whoever holds it.
    let (status, link) = post(
        &app,
        "/invitations",
        &b.fan.token,
        json!({ "type": "group", "resource_id": friends }),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{link}");
    let (_, preview) = get(
        &app,
        &format!("/invitation-links/{}", link["token"].as_str().unwrap()),
        &b.outsider.token,
    )
    .await;
    assert_eq!(preview["resource_name"], "Friends");
    let (status, body) = post(
        &app,
        &format!("/invitations/{}/accept", id(&invitation)),
        &b.rival.token,
        json!({}),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let (status, _) = post(
        &app,
        "/invitations",
        &b.fan.token,
        json!({ "type": "group", "resource_id": friends, "recipient_id": b.rival.id }),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    let (_, view) = get(&app, &group, &b.rival.token).await;
    let names: Vec<&str> = view["members"]
        .as_array()
        .unwrap()
        .iter()
        .map(|m| m["username"].as_str().unwrap())
        .collect();
    assert_eq!(names, ["fan", "rival"]);
    let (_, mine) = get(&app, "/groups", &b.rival.token).await;
    assert_eq!(mine.as_array().unwrap().len(), 1);

    // Named picks stay hidden until the match locks.
    predict(&app, &b, &b.fan.token, first, 0).await;
    predict(&app, &b, &b.rival.token, first, 1).await;
    predict(&app, &b, &b.outsider.token, first, 0).await;
    let picks = format!(
        "{group}/tournaments/{}/matches/{}/predictions",
        b.tid,
        id(first)
    );
    let (_, hidden) = get(&app, &picks, &b.rival.token).await;
    assert_eq!(hidden, json!({ "locked": false, "predictions": [] }));
    adjudicate(&app, &b, first).await;
    let (_, shown) = get(&app, &picks, &b.rival.token).await;
    assert_eq!(shown["locked"], true);
    let mut named: Vec<&str> = shown["predictions"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| p["username"].as_str().unwrap())
        .collect();
    named.sort_unstable();
    assert_eq!(named, ["fan", "rival"], "the outsider's pick stays out");

    // Each group ranks only its own members.
    resolve(&b).await;
    let (_, ranks) = get(&app, &format!("{group}/leaderboard"), &b.rival.token).await;
    assert_eq!(ranks.as_array().unwrap().len(), 2);
    assert_eq!(points_of(&ranks, &b.fan.id), (1, 10.0));
    assert_eq!(points_of(&ranks, &b.rival.id), (2, 0.0));
    let (_, ranks) = get(
        &app,
        &format!("/groups/{solo}/leaderboard?tournament_id={}", b.tid),
        &b.outsider.token,
    )
    .await;
    assert_eq!(ranks.as_array().unwrap().len(), 1);
    assert_eq!(points_of(&ranks, &b.outsider.id), (1, 10.0));
    let (status, _) = get(
        &app,
        &format!(
            "{group}/leaderboard?tournament_id={}&season_id={}",
            b.tid,
            Uuid::new_v4()
        ),
        &b.fan.token,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let (status, _) = get(
        &app,
        &format!("{group}/leaderboard?season_id={}", Uuid::new_v4()),
        &b.fan.token,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // Owner rights: rename, remove; members leave; the owner deletes instead of leaving.
    let (status, _) = patch(&app, &group, &b.rival.token, json!({ "name": "Mine" })).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, renamed) = patch(&app, &group, &b.fan.token, json!({ "name": "Crew" })).await;
    assert_eq!(
        (status, renamed["name"].clone()),
        (StatusCode::OK, json!("Crew"))
    );
    let leave = |user: &str| format!("{group}/members/{user}");
    assert_eq!(
        delete(&app, &leave(&b.fan.id), &b.rival.token).await,
        StatusCode::CONFLICT
    );
    assert_eq!(
        delete(&app, &leave(&b.fan.id), &b.fan.token).await,
        StatusCode::CONFLICT
    );
    assert_eq!(
        delete(&app, &leave(&b.rival.id), &b.rival.token).await,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        get(&app, &group, &b.rival.token).await.0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        delete(&app, &leave(&b.rival.id), &b.fan.token).await,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        delete(&app, &group, &b.fan.token).await,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        get(&app, &group, &b.fan.token).await.0,
        StatusCode::NOT_FOUND
    );
}

#[actix_web::test]
async fn pickem_answers_of_friends_follow_the_question_lock() {
    let store = Arc::new(MemoryStore::new());
    let app = app_with(store.clone(), Duration::from_secs(3600)).await;
    let b = bracket(&app, store).await;
    let (status, question) = post(
        &app,
        &format!("/tournaments/{}/pickem/questions", b.tid),
        &b.admin,
        json!({ "kind": "tournament_winner", "locks_at": "2099-01-01T00:00:00Z" }),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{question}");
    let qid = id(&question);
    let pick = members(&b.first_round[0])[0].clone();
    let answer = format!("/tournaments/{}/pickem/questions/{qid}/answer", b.tid);
    for token in [&b.fan.token, &b.outsider.token] {
        let (status, body) = put(&app, &answer, token, json!({ "participant_id": pick })).await;
        assert_eq!(status, StatusCode::OK, "{body}");
    }
    let (_, group) = post(&app, "/groups", &b.fan.token, json!({ "name": "Friends" })).await;
    let path = format!(
        "/groups/{}/tournaments/{}/pickem/questions/{qid}/answers",
        id(&group),
        b.tid
    );
    let (_, hidden) = get(&app, &path, &b.fan.token).await;
    assert_eq!(hidden, json!({ "locked": false, "answers": [] }));
    let (status, _) = get(
        &app,
        &format!(
            "/groups/{}/tournaments/{}/pickem/questions/{}/answers",
            id(&group),
            b.tid,
            Uuid::new_v4()
        ),
        &b.fan.token,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    // Ending the tournament closes every question.
    let (status, body) = post(
        &app,
        &format!("/tournaments/{}/status", b.tid),
        &b.admin,
        json!({ "status": "cancelled" }),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let (_, shown) = get(&app, &path, &b.fan.token).await;
    assert_eq!(shown["locked"], true);
    let answers = shown["answers"].as_array().unwrap();
    assert_eq!(answers.len(), 1, "only the fan is in the group");
    assert_eq!(answers[0]["username"], "fan");
}

#[actix_web::test]
async fn seasons_rank_their_tournaments_and_only_admins_manage_them() {
    let store = Arc::new(MemoryStore::new());
    let app = app_with(store.clone(), Duration::from_secs(3600)).await;
    let b = bracket(&app, store).await;
    let first = &b.first_round[0];
    predict(&app, &b, &b.fan.token, first, 0).await;
    predict(&app, &b, &b.rival.token, first, 0).await;
    adjudicate(&app, &b, first).await;
    resolve(&b).await;

    let body = json!({ "name": "Winter", "starts_at": "2026-11-01T00:00:00Z",
                       "ends_at": "2027-02-01T00:00:00Z" });
    let (status, _) = post(&app, "/seasons", &b.fan.token, body.clone()).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, error) = post(
        &app,
        "/seasons",
        &b.admin,
        json!({ "name": "", "starts_at": "soon", "ends_at": "2026-01-01T00:00:00Z" }),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    for field in ["name", "starts_at"] {
        assert!(error["errors"][field].is_string(), "{error}");
    }
    let (status, error) = post(
        &app,
        "/seasons",
        &b.admin,
        json!({ "name": "Back", "starts_at": "2027-01-01T00:00:00Z",
                "ends_at": "2026-01-01T00:00:00Z" }),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert!(error["errors"]["ends_at"].is_string());
    let (status, season) = post(&app, "/seasons", &b.admin, body).await;
    assert_eq!(status, StatusCode::CREATED, "{season}");
    let season = id(&season);
    let path = format!("/seasons/{season}");
    let board = format!("{path}/leaderboard");
    let (_, empty) = get(&app, &board, &b.fan.token).await;
    assert_eq!(empty, json!([]));

    let link = format!("{path}/tournaments/{}", b.tid);
    let (status, _) = put(&app, &link, &b.fan.token, json!({})).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, linked) = put(&app, &link, &b.admin, json!({})).await;
    assert_eq!(status, StatusCode::OK, "{linked}");
    assert_eq!(linked["tournament_ids"], json!([b.tid]));
    let (status, _) = put(
        &app,
        &format!("{path}/tournaments/{}", Uuid::new_v4()),
        &b.admin,
        json!({}),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (_, ranks) = get(&app, &board, &b.fan.token).await;
    // Tied spectators share the rank.
    assert_eq!(points_of(&ranks, &b.fan.id), (1, 10.0));
    assert_eq!(points_of(&ranks, &b.rival.id), (1, 10.0));

    // Moving the tournament to another season takes it out of the first one.
    let (_, other) = post(
        &app,
        "/seasons",
        &b.admin,
        json!({ "name": "Spring", "starts_at": "2027-03-01T00:00:00Z",
                "ends_at": "2027-06-01T00:00:00Z" }),
    )
    .await;
    let (status, _) = put(
        &app,
        &format!("/seasons/{}/tournaments/{}", id(&other), b.tid),
        &b.admin,
        json!({}),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (_, moved) = get(&app, &path, &b.fan.token).await;
    assert_eq!(moved["tournament_ids"], json!([]));
    let (_, seasons) = get(&app, "/seasons", &b.fan.token).await;
    let names: Vec<&str> = seasons
        .as_array()
        .unwrap()
        .iter()
        .map(|s| s["name"].as_str().unwrap())
        .collect();
    assert_eq!(names, ["Spring", "Winter"]);

    let (status, renamed) = patch(
        &app,
        &path,
        &b.admin,
        json!({ "name": "Winter 26", "starts_at": "2026-11-01T00:00:00Z",
                "ends_at": "2027-02-01T00:00:00Z" }),
    )
    .await;
    assert_eq!(
        (status, renamed["name"].clone()),
        (StatusCode::OK, json!("Winter 26"))
    );
    let other_link = format!("/seasons/{}/tournaments/{}", id(&other), b.tid);
    assert_eq!(
        delete(&app, &other_link, &b.admin).await,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        delete(&app, &other_link, &b.admin).await,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        delete(&app, &path, &b.fan.token).await,
        StatusCode::FORBIDDEN
    );
    assert_eq!(delete(&app, &path, &b.admin).await, StatusCode::NO_CONTENT);
    assert_eq!(delete(&app, &path, &b.admin).await, StatusCode::NOT_FOUND);
    assert_eq!(
        get(&app, &board, &b.fan.token).await.0,
        StatusCode::NOT_FOUND
    );
    let (status, _) = patch(
        &app,
        &path,
        &b.admin,
        json!({ "name": "Gone", "starts_at": "2026-11-01T00:00:00Z",
                "ends_at": "2027-02-01T00:00:00Z" }),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[actix_web::test]
async fn correcting_one_match_in_the_middle_breaks_the_streak_where_it_was_played() {
    let store = Arc::new(MemoryStore::new());
    let app = app_with(store.clone(), Duration::from_secs(3600)).await;
    let b = bracket(&app, store).await;
    for found in &b.first_round {
        predict(&app, &b, &b.fan.token, found, 0).await;
    }
    for found in &b.first_round {
        adjudicate(&app, &b, found).await;
    }
    let report = resolve(&b).await;
    assert_eq!(report.awards.granted.len(), 1);
    // Only the second match is corrected: right, wrong, right, right. Were the corrected match
    // moved to the end, the streak would still be three.
    correct(&app, &b, &b.first_round[1]).await;
    let report = resolve(&b).await;
    assert_eq!(report.awards.revoked.len(), 1, "{:?}", report.awards);
    assert!(report.awards.granted.is_empty());
}

fn stats_of<'a>(snapshot: &'a Value, question: &str) -> &'a Value {
    snapshot["questions"]
        .as_array()
        .unwrap()
        .iter()
        .find(|q| q["question_id"] == question)
        .unwrap()
}

/// Plays every playable match of the bracket, `champion` winning whenever it plays.
async fn play_out(app: &app_type!(), b: &Bracket, champion: &str) {
    for _ in 0..4 {
        let (_, list) = get(app, &format!("{}/matches", b.base), &b.admin).await;
        let ready: Vec<Value> = list
            .as_array()
            .unwrap()
            .iter()
            .filter(|m| m["status"] == "scheduled")
            .filter(|m| {
                let players = m["participants"].as_array().unwrap();
                players.len() == 2 && players.iter().all(|p| p["participant_id"].is_string())
            })
            .cloned()
            .collect();
        if ready.is_empty() {
            return;
        }
        for found in ready {
            let reverse = members(&found)[1] == champion;
            let action = json!({"operation_id": Uuid::new_v4(), "revision": 0, "action": {
                "kind": "adjudicate", "reason": "Verified", "report": report_for(&found, reverse)}});
            let path = format!("{}/matches/{}/workflow", b.base, id(&found));
            let (status, body) = post(app, &path, &b.admin, action).await;
            assert_eq!(status, StatusCode::OK, "{body}");
        }
    }
}

#[actix_web::test]
async fn dashboard_statistics_are_hand_checkable() {
    let store = Arc::new(MemoryStore::new());
    let app = app_with(store.clone(), Duration::from_secs(3600)).await;
    let b = bracket(&app, store).await;
    let questions = format!("/tournaments/{}/pickem/questions", b.tid);
    let mut ids = Vec::new();
    for body in [
        json!({ "kind": "tournament_winner", "locks_at": "2099-01-01T00:00:00Z" }),
        json!({ "kind": "tournament_winner", "locks_at": "2099-01-01T00:00:00Z" }),
        json!({ "kind": "tournament_winner", "opens_at": "2098-01-01T00:00:00Z",
                "locks_at": "2099-01-01T00:00:00Z" }),
    ] {
        let (status, question) = post(&app, &questions, &b.admin, body).await;
        assert_eq!(status, StatusCode::CREATED, "{question}");
        ids.push(id(&question));
    }
    let (winner, empty, later) = (&ids[0], &ids[1], &ids[2]);
    let champion = members(&b.first_round[0])[0].clone();
    let early_loser = members(&b.first_round[0])[1].clone();
    let other = members(&b.first_round[1])[0].clone();
    // Winner: one right answer out of three. Empty: none.
    for (question, token, pick) in [
        (winner, &b.fan.token, &champion),
        (winner, &b.rival.token, &other),
        (winner, &b.outsider.token, &early_loser),
    ] {
        let (status, body) = put(
            &app,
            &format!("{questions}/{question}/answer"),
            token,
            json!({ "participant_id": pick }),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{body}");
    }
    let dashboard = format!("/tournaments/{}/dashboard", b.tid);
    let (status, open) = get(&app, &dashboard, &b.fan.token).await;
    assert_eq!(status, StatusCode::OK, "{open}");
    assert_eq!(stats_of(&open, winner)["state"], "open");
    assert_eq!(stats_of(&open, winner)["answers"], 3);
    assert_eq!(
        stats_of(&open, winner)["split"],
        json!({}),
        "hidden while open"
    );
    assert_eq!(stats_of(&open, later)["state"], "upcoming");

    // The whole bracket is played, the tournament ends and is resolved.
    play_out(&app, &b, &champion).await;
    let (_, tournament) = get(&app, &format!("/tournaments/{}", b.tid), &b.admin).await;
    if tournament["status"] != "finished" {
        let (status, body) = post(
            &app,
            &format!("/tournaments/{}/status", b.tid),
            &b.admin,
            json!({ "status": "finished" }),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{body}");
    }
    resolve(&b).await;

    let (_, snapshot) = get(&app, &format!("{dashboard}?limit=2"), &b.fan.token).await;
    let first = stats_of(&snapshot, winner);
    assert_eq!(first["state"], "resolved", "{first}");
    let counts = |q: &Value| {
        [
            "answers",
            "pending",
            "correct",
            "partial",
            "incorrect",
            "void",
        ]
        .map(|field| q[field].as_u64().unwrap())
    };
    assert_eq!(counts(first), [3, 0, 1, 0, 2, 0]);
    let rate = first["success_rate"].as_f64().unwrap();
    assert!((rate - 1.0 / 3.0).abs() < 1e-9, "{rate}");
    assert_eq!(
        first["split"],
        json!({ champion.clone(): 1, other.clone(): 1, early_loser.clone(): 1 })
    );
    // Resolved without answers: nothing to divide by, unlike zero right answers.
    let none = stats_of(&snapshot, empty);
    assert_eq!(none["state"], "resolved");
    assert_eq!(counts(none), [0; 6]);
    assert_eq!(none["success_rate"], Value::Null);
    assert_eq!(stats_of(&snapshot, later)["state"], "upcoming");
    // The bracket stays whole while the feeds are capped.
    assert_eq!(snapshot["steps"][0]["matches"].as_array().unwrap().len(), 7);
    assert_eq!(snapshot["matches"]["finished"].as_array().unwrap().len(), 2);
    assert_eq!(snapshot["matches"]["upcoming"], json!([]));
    let board = &snapshot["leaderboards"]["tournament"];
    assert_eq!(points_of(board, &b.fan.id).0, 1);
    assert_eq!(snapshot["leaderboards"]["group"], Value::Null);
    assert_eq!(snapshot["tournament"]["status"], "finished");
}

#[actix_web::test]
async fn dashboard_answers_of_a_cancelled_tournament_are_void() {
    let store = Arc::new(MemoryStore::new());
    let app = app_with(store.clone(), Duration::from_secs(3600)).await;
    let b = bracket(&app, store).await;
    let questions = format!("/tournaments/{}/pickem/questions", b.tid);
    let (_, question) = post(
        &app,
        &questions,
        &b.admin,
        json!({ "kind": "tournament_winner", "locks_at": "2099-01-01T00:00:00Z" }),
    )
    .await;
    let pick = members(&b.first_round[0])[0].clone();
    for token in [&b.fan.token, &b.rival.token] {
        let (status, body) = put(
            &app,
            &format!("{questions}/{}/answer", id(&question)),
            token,
            json!({ "participant_id": pick }),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{body}");
    }
    let (status, _) = post(
        &app,
        &format!("/tournaments/{}/status", b.tid),
        &b.admin,
        json!({ "status": "cancelled" }),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    resolve(&b).await;
    let (_, snapshot) = get(
        &app,
        &format!("/tournaments/{}/dashboard", b.tid),
        &b.fan.token,
    )
    .await;
    let void = stats_of(&snapshot, &id(&question));
    assert_eq!(void["state"], "cancelled", "{void}");
    assert_eq!(void["cancellation_reason"], "tournament_cancelled");
    let counts = ["answers", "correct", "partial", "incorrect", "void"].map(|f| void[f].clone());
    assert_eq!(counts, [json!(2), json!(0), json!(0), json!(0), json!(2)]);
    // Void answers are neither right nor wrong: no rate.
    assert_eq!(void["success_rate"], Value::Null);
    assert_eq!(void["split"], json!({ pick.clone(): 2 }));
}

#[actix_web::test]
async fn the_dashboard_follows_results_and_corrections_and_guards_groups() {
    let store = Arc::new(MemoryStore::new());
    let app = app_with(store.clone(), Duration::from_secs(3600)).await;
    let b = bracket(&app, store).await;
    let first = &b.first_round[0];
    predict(&app, &b, &b.fan.token, first, 0).await;
    predict(&app, &b, &b.rival.token, first, 1).await;
    let (_, group) = post(&app, "/groups", &b.fan.token, json!({ "name": "Friends" })).await;
    let dashboard = format!("/tournaments/{}/dashboard", b.tid);
    let with_group = format!("{dashboard}?group_id={}", id(&group));

    let (status, before) = get(&app, &with_group, &b.fan.token).await;
    assert_eq!(status, StatusCode::OK, "{before}");
    assert_eq!(before["steps"].as_array().unwrap().len(), 1);
    assert_eq!(before["matches"]["upcoming"].as_array().unwrap().len(), 7);
    assert_eq!(before["matches"]["finished"], json!([]));
    assert_eq!(before["pick_splits"], json!([]), "no split before the lock");
    // Only the owner is in the group: the rival's prediction stays out of it.
    let group_rows = before["leaderboards"]["group"].as_array().unwrap();
    assert_eq!(group_rows.len(), 1);
    assert_eq!(group_rows[0]["user_id"], b.fan.id.as_str());

    adjudicate(&app, &b, first).await;
    resolve(&b).await;
    let (_, after) = get(&app, &with_group, &b.fan.token).await;
    let finished = after["matches"]["finished"].as_array().unwrap();
    assert_eq!(finished.len(), 1);
    assert_eq!(finished[0]["id"], first["id"]);
    let split = &after["pick_splits"][0];
    assert_eq!(split["match_id"], first["id"]);
    assert_eq!(split["count"], 2);
    let [winner, loser] = [&members(first)[0], &members(first)[1]];
    assert_eq!(split["distribution"], json!({ winner: 1, loser: 1 }));
    // Names only appear in leaderboards, never next to a pick.
    let splits = after["pick_splits"].to_string();
    assert!(!splits.contains("username") && !splits.contains(&b.rival.id));
    assert_eq!(
        points_of(&after["leaderboards"]["tournament"], &b.fan.id),
        (1, 10.0)
    );
    assert_eq!(
        points_of(&after["leaderboards"]["group"], &b.fan.id),
        (1, 10.0)
    );
    assert_eq!(after["leaderboards"]["group"].as_array().unwrap().len(), 1);

    // A correction moves the competition and audience panels together.
    correct(&app, &b, first).await;
    resolve(&b).await;
    let (_, corrected) = get(&app, &dashboard, &b.fan.token).await;
    let board = &corrected["leaderboards"]["tournament"];
    assert_eq!(points_of(board, &b.rival.id), (1, 10.0));
    assert_eq!(points_of(board, &b.fan.id), (2, 0.0));
    let replayed = &corrected["matches"]["finished"][0];
    let rank_of = |who: &str| {
        replayed["participants"]
            .as_array()
            .unwrap()
            .iter()
            .find(|p| p["participant_id"] == who)
            .unwrap()["rank"]
            .clone()
    };
    assert_eq!(rank_of(loser), json!(1));
    assert_eq!(
        points_of(&corrected["leaderboards"]["overall"], &b.rival.id).0,
        1
    );

    // Another member's group is out of reach, and so is a bad limit.
    let (status, _) = get(&app, &dashboard, &b.outsider.token).await;
    assert_eq!(status, StatusCode::OK, "the tournament itself is visible");
    let (status, _) = get(&app, &with_group, &b.outsider.token).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = get(&app, &format!("{dashboard}?limit=0"), &b.fan.token).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}

// --- Spectator alerts: follows, inbox and reminders ---------------------------------------------

fn alerts_for(b: &Bracket) -> api_public::notifications::Notifier {
    api_public::notifications::Notifier::new(
        b.store.clone() as Arc<dyn api_public::store::AuthStore>,
        Arc::new(api_public::mail::NoopMailer),
        Arc::new(api_public::push::NoopPush),
        "http://localhost",
    )
}

async fn unread(app: &app_type!(), token: &str) -> Value {
    let (status, counts) = get(app, "/me/notifications/unread", token).await;
    assert_eq!(status, StatusCode::OK, "{counts}");
    counts
}

async fn inbox_kinds(app: &app_type!(), token: &str) -> Vec<String> {
    let (_, items) = get(app, "/me/notifications", token).await;
    let mut kinds: Vec<String> = items
        .as_array()
        .unwrap()
        .iter()
        .map(|i| i["kind"].as_str().unwrap().to_string())
        .collect();
    kinds.sort();
    kinds
}

#[actix_web::test]
async fn alerts_reach_only_followers_with_the_category_on() {
    let store = Arc::new(MemoryStore::new());
    let app = app_with(store.clone(), Duration::from_secs(3600)).await;
    let b = bracket(&app, store).await;
    let alerts = alerts_for(&b);
    let (first, second) = (&b.first_round[0], &b.first_round[1]);
    let follow = |path: String| format!("{path}/follow");
    // The fan follows the tournament, the rival and the outsider only the first match; the
    // rival turned off match alerts.
    let tournament = format!("/tournaments/{}", b.tid);
    let first_match = format!("{tournament}/matches/{}", id(first));
    for (path, token) in [
        (follow(tournament.clone()), &b.fan.token),
        (follow(first_match.clone()), &b.rival.token),
        (follow(first_match.clone()), &b.outsider.token),
        (
            follow(format!("{tournament}/matches/{}", id(second))),
            &b.admin,
        ),
    ] {
        let (status, body) = put(&app, &path, token, json!({})).await;
        assert_eq!(status, StatusCode::NO_CONTENT, "{path}: {body}");
    }
    let (status, _) = put(&app, &follow(tournament.clone()), &b.fan.token, json!({})).await;
    assert_eq!(
        status,
        StatusCode::NO_CONTENT,
        "following twice is harmless"
    );
    let (_, mine) = get(&app, "/me/follows", &b.outsider.token).await;
    assert_eq!(mine.as_array().unwrap().len(), 1);
    assert_eq!(mine[0]["match_id"], first["id"]);
    let (status, _) = patch(
        &app,
        "/me/settings",
        &b.rival.token,
        json!({ "notifications": { "matches": { "email": false, "push": false } } }),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    // A match of another tournament cannot be followed through this one.
    let (status, _) = put(
        &app,
        &follow(format!("{tournament}/matches/{}", Uuid::new_v4())),
        &b.fan.token,
        json!({}),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    predict(&app, &b, &b.fan.token, first, 0).await;
    predict(&app, &b, &b.rival.token, first, 1).await;
    adjudicate(&app, &b, first).await;
    let report = resolve(&b).await;
    let tid: Uuid = b.tid.parse().unwrap();
    api_public::spectator_alerts::after_resolution(&alerts, &report).await;
    api_public::spectator_alerts::followed_results(&alerts, tid).await;

    // The fan: the followed result and the points of a right pick.
    assert_eq!(
        inbox_kinds(&app, &b.fan.token).await,
        ["match.followed_result", "prediction.points"]
    );
    assert_eq!(
        unread(&app, &b.fan.token).await,
        json!({ "total": 2, "categories": { "matches": 1, "predictions": 1 } })
    );
    // The rival: a wrong pick earns nothing and match alerts are off.
    assert_eq!(unread(&app, &b.rival.token).await["total"], 0);
    // The outsider follows the match; the admin follows an unplayed one.
    assert_eq!(
        inbox_kinds(&app, &b.outsider.token).await,
        ["match.followed_result"]
    );
    assert_eq!(unread(&app, &b.admin).await["total"], 0);

    // Replaying the same pass or the same results notifies nobody again.
    api_public::spectator_alerts::after_resolution(&alerts, &report).await;
    api_public::spectator_alerts::followed_results(&alerts, tid).await;
    assert!(resolve(&b).await.ledger.is_empty());
    assert_eq!(unread(&app, &b.fan.token).await["total"], 2);

    // Reading: once, twice, then everything; another account's item stays out of reach.
    let (_, items) = get(&app, "/me/notifications", &b.fan.token).await;
    let points = items
        .as_array()
        .unwrap()
        .iter()
        .find(|i| i["kind"] == "prediction.points")
        .unwrap();
    assert_eq!(points["payload"]["match_id"], first["id"]);
    assert_eq!(points["payload"]["points"], "10");
    assert!(points["payload"]["ledger_id"].is_i64());
    assert_eq!(points["read_at"], Value::Null);
    let read = format!("/me/notifications/{}/read", id(points));
    for _ in 0..2 {
        let (status, _) = post(&app, &read, &b.fan.token, json!({})).await;
        assert_eq!(status, StatusCode::NO_CONTENT);
    }
    let (status, _) = post(&app, &read, &b.outsider.token, json!({})).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(unread(&app, &b.fan.token).await["total"], 1);
    let (_, still) = get(&app, "/me/notifications?unread_only=true", &b.fan.token).await;
    assert_eq!(still.as_array().unwrap().len(), 1);
    let (_, marked) = post(&app, "/me/notifications/read-all", &b.fan.token, json!({})).await;
    assert_eq!(marked["marked"], 1);
    assert_eq!(unread(&app, &b.fan.token).await["total"], 0);
    let (status, _) = get(&app, "/me/notifications?limit=0", &b.fan.token).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    // Unfollowing stops the alerts of the next result.
    assert_eq!(
        delete(&app, &follow(first_match), &b.outsider.token).await,
        StatusCode::NO_CONTENT
    );
    assert!(get(&app, "/me/follows", &b.outsider.token).await.1 == json!([]));
}

#[actix_web::test]
async fn a_corrected_award_is_withdrawn_from_the_unread_count() {
    let store = Arc::new(MemoryStore::new());
    let app = app_with(store.clone(), Duration::from_secs(3600)).await;
    let b = bracket(&app, store).await;
    let alerts = alerts_for(&b);
    for found in &b.first_round {
        predict(&app, &b, &b.fan.token, found, 0).await;
        adjudicate(&app, &b, found).await;
    }
    let report = resolve(&b).await;
    assert_eq!(report.awards.granted.len(), 1);
    api_public::spectator_alerts::after_resolution(&alerts, &report).await;
    // Four right picks and a streak badge.
    assert_eq!(
        unread(&app, &b.fan.token).await,
        json!({ "total": 5, "categories": { "predictions": 4, "rankings": 1 } })
    );

    // The second match is corrected: its points drop and the badge goes.
    correct(&app, &b, &b.first_round[1]).await;
    let report = resolve(&b).await;
    assert_eq!(report.awards.revoked.len(), 1);
    assert_eq!(report.ledger.len(), 1);
    api_public::spectator_alerts::after_resolution(&alerts, &report).await;
    api_public::spectator_alerts::after_resolution(&alerts, &report).await;
    // The grant no longer counts; the corrected points and the withdrawal do.
    assert_eq!(
        unread(&app, &b.fan.token).await,
        json!({ "total": 6, "categories": { "predictions": 5, "rankings": 1 } })
    );
    let (_, items) = get(&app, "/me/notifications", &b.fan.token).await;
    let of = |kind: &str| {
        items
            .as_array()
            .unwrap()
            .iter()
            .find(|i| i["kind"] == kind)
            .unwrap()
            .clone()
    };
    assert!(of("award.granted")["read_at"].is_string());
    assert_eq!(of("award.revoked")["read_at"], Value::Null);
    assert_eq!(of("award.revoked")["payload"]["award_kind"], "streak");
    assert_eq!(of("award.revoked")["payload"]["level"], 3);
}

#[actix_web::test]
async fn answerers_learn_why_a_question_was_voided() {
    let store = Arc::new(MemoryStore::new());
    let app = app_with(store.clone(), Duration::from_secs(3600)).await;
    let b = bracket(&app, store).await;
    let alerts = alerts_for(&b);
    let questions = format!("/tournaments/{}/pickem/questions", b.tid);
    let (_, question) = post(
        &app,
        &questions,
        &b.admin,
        json!({ "kind": "tournament_winner", "locks_at": "2099-01-01T00:00:00Z" }),
    )
    .await;
    let pick = members(&b.first_round[0])[0].clone();
    let (status, _) = put(
        &app,
        &format!("{questions}/{}/answer", id(&question)),
        &b.fan.token,
        json!({ "participant_id": pick }),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    post(
        &app,
        &format!("/tournaments/{}/status", b.tid),
        &b.admin,
        json!({ "status": "cancelled" }),
    )
    .await;
    let report = resolve(&b).await;
    api_public::spectator_alerts::after_resolution(&alerts, &report).await;
    let (_, items) = get(&app, "/me/notifications", &b.fan.token).await;
    assert_eq!(items.as_array().unwrap().len(), 1, "{items}");
    assert_eq!(items[0]["kind"], "pickem.question_cancelled");
    assert_eq!(items[0]["category"], "pickem");
    assert_eq!(items[0]["payload"]["reason"], "tournament_cancelled");
    assert_eq!(items[0]["payload"]["question_id"], question["id"]);
    assert_eq!(
        items[0]["path"],
        format!("/tournaments/{}/pickem", b.tid).as_str()
    );
    // Someone who did not answer hears nothing.
    assert_eq!(unread(&app, &b.rival.token).await["total"], 0);
}

#[actix_web::test]
async fn reminders_come_before_the_lock_and_only_once() {
    use api_public::spectator_alerts::remind_due;
    use std::time::SystemTime;
    let store = Arc::new(MemoryStore::new());
    let app = app_with(store.clone(), Duration::from_secs(3600)).await;
    let b = bracket(&app, store).await;
    let alerts = alerts_for(&b);
    let now = SystemTime::now();
    let at = |delay: Duration| {
        let since = (now + delay).duration_since(std::time::UNIX_EPOCH).unwrap();
        api_public::store::unix_to_rfc3339(since.as_secs() as i64, 0)
    };
    // Round one starts in ten minutes; a question locks in twelve.
    let (status, body) = post(
        &app,
        &format!("{}/rounds/1/schedule", b.base),
        &b.admin,
        json!({ "operation_id": Uuid::new_v4(), "scheduled_at": at(Duration::from_secs(600)) }),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let questions = format!("/tournaments/{}/pickem/questions", b.tid);
    let (status, question) = post(
        &app,
        &questions,
        &b.admin,
        json!({ "kind": "tournament_winner", "locks_at": at(Duration::from_secs(720)) }),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{question}");
    let first = &b.first_round[0];
    let tournament = format!("/tournaments/{}", b.tid);
    put(
        &app,
        &format!("{tournament}/matches/{}/follow", id(first)),
        &b.fan.token,
        json!({}),
    )
    .await;
    put(
        &app,
        &format!("{tournament}/follow"),
        &b.rival.token,
        json!({}),
    )
    .await;
    // The rival already predicted the first match and answered the question.
    predict(&app, &b, &b.rival.token, first, 0).await;
    put(
        &app,
        &format!("{questions}/{}/answer", id(&question)),
        &b.rival.token,
        json!({ "participant_id": members(first)[0] }),
    )
    .await;

    let lead = Duration::from_secs(15 * 60);
    // Nothing is due yet half an hour before.
    assert_eq!(
        remind_due(&alerts, now - Duration::from_secs(1800), lead)
            .await
            .unwrap(),
        0
    );
    // Four matches and one question close within the lead time.
    assert_eq!(remind_due(&alerts, now, lead).await.unwrap(), 4);
    // The fan follows only the first match; the rival the whole tournament, minus what they
    // already did.
    assert_eq!(
        inbox_kinds(&app, &b.fan.token).await,
        ["prediction.reminder"]
    );
    assert_eq!(
        inbox_kinds(&app, &b.rival.token).await,
        ["prediction.reminder"; 3]
    );
    assert_eq!(unread(&app, &b.outsider.token).await["total"], 0);
    let (_, items) = get(&app, "/me/notifications", &b.fan.token).await;
    assert_eq!(items[0]["payload"]["match_id"], first["id"]);
    // A second pass reminds nobody twice; after the lock there is nothing left to remind.
    remind_due(&alerts, now, lead).await.unwrap();
    assert_eq!(unread(&app, &b.rival.token).await["total"], 3);
    assert_eq!(
        remind_due(&alerts, now + Duration::from_secs(900), lead)
            .await
            .unwrap(),
        0
    );
    // The question goes to tournament followers who have not answered: here, nobody.
    put(
        &app,
        &format!("{tournament}/follow"),
        &b.outsider.token,
        json!({}),
    )
    .await;
    remind_due(&alerts, now + Duration::from_secs(60), lead)
        .await
        .unwrap();
    assert_eq!(
        inbox_kinds(&app, &b.outsider.token).await,
        [
            "pickem.reminder",
            "prediction.reminder",
            "prediction.reminder",
            "prediction.reminder",
            "prediction.reminder"
        ]
    );
}
