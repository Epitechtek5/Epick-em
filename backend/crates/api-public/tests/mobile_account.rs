//! Account-specific mobile reads against the migrated PostgreSQL schema.
mod common;

use actix_web::{
    http::StatusCode,
    test::{self, TestRequest},
};
use api_public::{
    AppState, app,
    config::AuthConfig,
    store::{AuthStore, GameInput, PgStore, TeamInput, TeamRole},
};
use common::{SECRET, access, call, logged_in_as, request, with_test_mailer};
use infra::{CachedDb, MemoryCache};
use serde_json::json;
use std::{sync::Arc, time::Duration};
use uuid::Uuid;

macro_rules! app_type {
    () => {
        impl actix_web::dev::Service<actix_http::Request,Response=actix_web::dev::ServiceResponse<impl actix_web::body::MessageBody>,Error=actix_web::Error>
    };
}

async fn environment() -> (sqlx::PgPool, Arc<PgStore>, app_type!()) {
    let pool = sqlx::PgPool::connect(&std::env::var("DATABASE_URL").unwrap())
        .await
        .unwrap();
    let store = Arc::new(PgStore::new(CachedDb::new(
        pool.clone(),
        Arc::new(MemoryCache::new()),
    )));
    let state = AppState::new(
        store.clone(),
        AuthConfig {
            jwt_secret: SECRET.into(),
            access_token_ttl: Duration::from_secs(900),
            refresh_token_ttl: Duration::from_secs(3600),
        },
    )
    .unwrap();
    (
        pool,
        store,
        test::init_service(app(with_test_mailer(state))).await,
    )
}

async fn account(service: &app_type!()) -> (Uuid, String) {
    let username = format!("mobile{}", &Uuid::new_v4().simple().to_string()[..12]);
    let session = logged_in_as(service, &username, "test-password").await;
    let token = access(&session);
    let id = api_public::auth::decode_access_token(token, SECRET)
        .unwrap()
        .sub;
    (id, token.to_owned())
}

#[actix_web::test]
#[ignore = "requires migrated PostgreSQL (DATABASE_URL)"]
async fn postgres_mobile_tour_keeps_progress_private_and_preserves_legacy_accounts() {
    let (pool, _store, service) = environment().await;
    let (id, token) = account(&service).await;
    let (other, other_token) = account(&service).await;
    let path = "/me/mobile-tour/v1";
    assert_eq!(
        call(&service, request(TestRequest::get(), path, None))
            .await
            .0,
        StatusCode::UNAUTHORIZED
    );
    let read = |token: &str| call(&service, request(TestRequest::get(), path, Some(token)));
    let write = |token: &str, step: i16| {
        call(
            &service,
            request(TestRequest::patch(), path, Some(token)).set_json(json!({"step":step})),
        )
    };
    assert_eq!(read(&token).await, (StatusCode::OK, json!({"step":0})));
    let (first, second) = tokio::join!(write(&token, 3), write(&token, 1));
    assert_eq!(first.0, StatusCode::OK);
    assert_eq!(second.0, StatusCode::OK);
    assert_eq!(read(&token).await, (StatusCode::OK, json!({"step":3})));
    let forged = request(TestRequest::patch(), path, Some(&other_token))
        .set_json(json!({"step":5,"user_id":id}));
    assert_eq!(call(&service, forged).await.0, StatusCode::BAD_REQUEST);
    assert_eq!(
        read(&other_token).await,
        (StatusCode::OK, json!({"step":0}))
    );
    assert_eq!(write(&token, 5).await, (StatusCode::OK, json!({"step":5})));
    assert_eq!(write(&token, 4).await, (StatusCode::OK, json!({"step":5})));

    // NULL is the migration marker for accounts that predate this tour.
    sqlx::query("UPDATE users SET mobile_tour_v1=NULL WHERE id=$1")
        .bind(other)
        .execute(&pool)
        .await
        .unwrap();
    assert_eq!(
        read(&other_token).await,
        (StatusCode::OK, json!({"step":4}))
    );
    assert_eq!(
        write(&other_token, 2).await,
        (StatusCode::OK, json!({"step":4}))
    );
    let stored =
        sqlx::query_scalar::<_, Option<i16>>("SELECT mobile_tour_v1 FROM users WHERE id=$1")
            .bind(other)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert!(stored.is_none());
}

#[actix_web::test]
#[ignore = "requires migrated PostgreSQL (DATABASE_URL)"]
async fn postgres_my_teams_uses_the_caller_and_only_active_memberships() {
    let (_pool, store, service) = environment().await;
    let (owner, owner_token) = account(&service).await;
    let (member, member_token) = account(&service).await;
    let game = store
        .create_game(GameInput {
            name: format!("Mobile {}", Uuid::new_v4()),
            description: String::new(),
            images: vec![],
        })
        .await
        .unwrap();
    let team = store
        .create_team(TeamInput {
            game_id: game.id,
            name: "Rivals".into(),
            tag: None,
            picture_url: None,
            owner_id: owner,
        })
        .await
        .unwrap();
    let path = format!("/teams?mine=true&game_id={}&user_id={owner}", game.id);
    let list = |token: &str| call(&service, request(TestRequest::get(), &path, Some(token)));
    assert_eq!(list(&member_token).await, (StatusCode::OK, json!([])));
    store
        .add_team_member(team.id, member, TeamRole::Substitute)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(list(&member_token).await.1[0]["id"], json!(team.id));
    assert!(store.remove_team_member(team.id, member).await.unwrap());
    assert_eq!(list(&member_token).await, (StatusCode::OK, json!([])));
    assert_eq!(list(&owner_token).await.1[0]["id"], json!(team.id));
    store
        .add_team_member(team.id, member, TeamRole::Member)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(list(&member_token).await.1.as_array().unwrap().len(), 1);
}
