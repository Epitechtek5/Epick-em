mod common;

use actix_web::{http::StatusCode, test::TestRequest};
use api_public::store::{MemoryStore, Role};
use common::{access, app_with, call, confirm, logged_in_as, login, post, post_as, request};
use serde_json::json;
use std::{sync::Arc, time::Duration};

#[actix_web::test]
async fn registration_profile_and_owner_checks() {
    let app = common::app_default().await;
    let (status, presets) = call(&app, TestRequest::get().uri("/pictures/defaults")).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(presets.as_array().unwrap().len(), 8);
    let mut body = json!({"email":"alice@example.com","username":"alice","password":"secret123","picture":{"preset":"9"}});
    assert_eq!(
        post(&app, "/register", body.clone()).await.0,
        StatusCode::BAD_REQUEST
    );
    body["picture"] = json!({"preset":"2"});
    assert_eq!(post(&app, "/register", body).await.0, StatusCode::CREATED);
    confirm(&app, "alice@example.com").await;
    let (_, session) = login(&app, "alice", "secret123").await;
    let alice = Some(access(&session));
    let (_, me) = call(&app, request(TestRequest::get(), "/me", alice)).await;
    let path = me["picture_url"].as_str().unwrap();
    assert_eq!(
        path,
        format!("/pictures/users/{}", me["id"].as_str().unwrap())
    );
    assert_eq!(
        call(&app, request(TestRequest::get(), path, None)).await.0,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        call(&app, request(TestRequest::get(), path, alice)).await.1["data_url"],
        presets[1]["data_url"]
    );
    let other = logged_in_as(&app, "bob", "secret123").await;
    assert_eq!(
        call(
            &app,
            request(TestRequest::delete(), path, Some(access(&other)))
        )
        .await
        .0,
        StatusCode::FORBIDDEN
    );
    for invalid in [
        json!({"data_url":"https://example.com/avatar.png"}),
        json!({"data_url":"data:image/png;base64,SGVsbG8="}),
        json!({"preset":"1","data_url":presets[0]["data_url"]}),
    ] {
        assert_eq!(
            call(
                &app,
                request(TestRequest::put(), path, alice).set_json(invalid)
            )
            .await
            .0,
            StatusCode::BAD_REQUEST
        );
    }
    let file = json!({"data_url":presets[0]["data_url"]});
    assert_eq!(
        call(
            &app,
            request(TestRequest::put(), path, alice).set_json(&file)
        )
        .await
        .0,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        call(&app, request(TestRequest::get(), path, alice)).await.1,
        file
    );
    assert_eq!(
        call(&app, request(TestRequest::delete(), path, alice))
            .await
            .0,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        call(&app, request(TestRequest::get(), path, alice)).await.0,
        StatusCode::NO_CONTENT
    );
    assert!(
        call(&app, request(TestRequest::get(), "/me", alice))
            .await
            .1["picture_url"]
            .is_null()
    );
}

#[actix_web::test]
async fn game_slots_and_tournament_visibility() {
    let store = Arc::new(MemoryStore::new());
    let app = app_with(store.clone(), Duration::from_secs(3600)).await;
    logged_in_as(&app, "root", "secret123").await;
    store.set_role("root", Role::Admin);
    let (_, session) = login(&app, "root", "secret123").await;
    let admin = access(&session);
    let session = logged_in_as(&app, "alice", "secret123").await;
    let user = access(&session);
    let (_, game) = post_as(&app, admin, "/games", json!({"name":"TFT"})).await;
    let game_id = game["id"].as_str().unwrap();
    let path = format!("/pictures/games/{game_id}");
    let file = json!({"preset":"1"});
    for (token, slot, expected) in [
        (user, 0, StatusCode::FORBIDDEN),
        (admin, 10, StatusCode::BAD_REQUEST),
        (admin, 0, StatusCode::NO_CONTENT),
        (admin, 3, StatusCode::NO_CONTENT),
    ] {
        assert_eq!(
            call(
                &app,
                request(
                    TestRequest::put(),
                    &format!("{path}?slot={slot}"),
                    Some(token)
                )
                .set_json(&file)
            )
            .await
            .0,
            expected
        );
    }
    assert_eq!(
        call(&app, request(TestRequest::delete(), &path, Some(admin)))
            .await
            .0,
        StatusCode::NO_CONTENT
    );
    let (_, game) = call(
        &app,
        request(TestRequest::get(), &format!("/games/{game_id}"), Some(user)),
    )
    .await;
    assert_eq!(game["images"], json!([format!("{path}?slot=3")]));

    let (status, tournament) = post_as(
        &app,
        user,
        "/tournaments",
        json!({
            "game_id":game_id, "name":"TFT Open",
            "start_date":"2026-11-14T18:00:00Z", "end_date":"2026-11-15T18:00:00Z",
            "participant_type":"solo", "max_participants":8
        }),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{tournament}");
    let id = tournament["id"].as_str().unwrap();
    let path = format!("/pictures/tournaments/{id}");
    assert_eq!(
        call(
            &app,
            request(TestRequest::put(), &path, Some(user)).set_json(&file)
        )
        .await
        .0,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        call(&app, request(TestRequest::get(), &path, Some(user)))
            .await
            .0,
        StatusCode::OK
    );
    assert_eq!(
        call(
            &app,
            request(TestRequest::get(), &format!("/public{path}"), None)
        )
        .await
        .0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        call(
            &app,
            request(
                TestRequest::get(),
                &format!("/tournaments/{id}"),
                Some(user)
            )
        )
        .await
        .1["picture_url"],
        path
    );

    let (status, team) = post_as(
        &app,
        user,
        "/teams",
        json!({"game_id":game_id,"name":"Crew"}),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let logo = format!("/pictures/teams/{}", team["id"].as_str().unwrap());
    assert_eq!(
        call(
            &app,
            request(TestRequest::put(), &logo, Some(admin)).set_json(&file)
        )
        .await
        .0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        call(
            &app,
            request(TestRequest::put(), &logo, Some(user)).set_json(&file)
        )
        .await
        .0,
        StatusCode::NO_CONTENT
    );
    let (status, copy) = post_as(
        &app,
        user,
        &format!("/tournaments/{id}/teams"),
        json!({"team_id":team["id"]}),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{copy}");
    let copy_logo = format!(
        "/pictures/tournament-teams/{}",
        copy["id"].as_str().unwrap()
    );
    assert_eq!(copy["picture_url"], copy_logo);
    let (_, expected) = call(&app, request(TestRequest::get(), &logo, Some(user))).await;
    assert_eq!(
        call(&app, request(TestRequest::delete(), &logo, Some(user)))
            .await
            .0,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        call(&app, request(TestRequest::get(), &copy_logo, Some(user)))
            .await
            .1,
        expected
    );
    assert_eq!(
        post_as(
            &app,
            user,
            &format!("/tournaments/{id}/status"),
            json!({"status":"registration"})
        )
        .await
        .0,
        StatusCode::OK
    );
    let (status, public) = call(
        &app,
        request(TestRequest::get(), &format!("/public{path}"), None),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(public, expected);
}
