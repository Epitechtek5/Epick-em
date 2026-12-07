mod common;

use actix_web::{
    http::StatusCode,
    test::{self, TestRequest},
};
use api_public::{AppState, app, auth::Claims, config::AuthConfig, store::*};
use common::{SECRET, call, request};
use infra::{CachedDb, MemoryCache};
use serde_json::{Value, json};
use std::{sync::Arc, time::Duration};
use uuid::Uuid;

fn token(user: &UserRecord) -> String {
    // A formerly privileged token must not reveal a private tournament.
    jsonwebtoken::encode(
        &jsonwebtoken::Header::default(),
        &Claims {
            sub: user.id,
            username: user.username.clone(),
            role: Role::Admin,
            iat: 0,
            auth_time: 0,
            exp: 4_102_444_800,
        },
        &jsonwebtoken::EncodingKey::from_secret(SECRET.as_bytes()).unwrap(),
    )
    .unwrap()
}

async fn user(store: &dyn AuthStore, prefix: &str) -> UserRecord {
    store
        .create_user(
            &format!("{prefix}-{}", &Uuid::new_v4().simple().to_string()[..10]),
            None,
            "unused",
        )
        .await
        .unwrap()
}

fn participant_on_page(page: &Value, id: Uuid) -> &Value {
    page["items"]
        .as_array()
        .unwrap()
        .iter()
        .flat_map(|m| m["participants"].as_array().unwrap())
        .find(|p| p["participant_id"] == json!(id))
        .unwrap()
}

async fn contract(store: Arc<dyn AuthStore>, pool: Option<sqlx::PgPool>) {
    let member = user(&*store, "player").await;
    let owner = user(&*store, "owner").await;
    let spectator = user(&*store, "viewer").await;
    let avatar = "https://images.example.test/player.png";
    let logo = "https://images.example.test/tournament-team.png";
    let directory_logo = "https://images.example.test/global-team.png";
    let local_logo = "https://images.example.test/local-team.png";
    store
        .update_user(
            owner.id,
            UserUpdate {
                picture_url: Some(Some(avatar.into())),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    let game = store
        .create_game(GameInput {
            name: format!("Game {}", Uuid::new_v4()),
            description: String::new(),
            images: vec![],
        })
        .await
        .unwrap();
    let tournament = TournamentInput {
        game_id: game.id,
        name: "Private cup".into(),
        description: None,
        start_date: "2090-01-01T10:00:00Z".into(),
        end_date: "2090-01-01T17:00:00Z".into(),
        registration_open_at: None,
        registration_close_at: None,
        participant_type: ParticipantType::Team,
        max_participants: 4,
        team_scoring_mode: TeamScoringMode::Sum,
        team_scoring_n: None,
        settings: TournamentSettings {
            visibility: Visibility::InvitationOnly,
            ..TournamentSettings::team(1)
        },
        owner_id: Some(owner.id),
        is_template: false,
    };
    let private = store.create_tournament(tournament.clone()).await.unwrap();
    let global_team = store
        .create_team(TeamInput {
            game_id: game.id,
            name: "Original team".into(),
            tag: None,
            picture_url: Some(directory_logo.into()),
            owner_id: member.id,
        })
        .await
        .unwrap();
    let team = store
        .create_tournament_team(TournamentTeamInput {
            tournament_id: private.id,
            team_id: Some(global_team.id),
            name: "Blue team".into(),
            tag: None,
            picture_url: Some(logo.into()),
            owner_id: member.id,
            members: vec![(member.id, TeamRole::Owner)],
        })
        .await
        .unwrap();
    let captain = user(&*store, "captain").await;
    let local = store
        .create_tournament_team(TournamentTeamInput {
            tournament_id: private.id,
            team_id: None,
            name: "Local team".into(),
            tag: None,
            picture_url: Some(local_logo.into()),
            owner_id: captain.id,
            members: vec![(captain.id, TeamRole::Owner)],
        })
        .await
        .unwrap();
    let mut ids = Vec::new();
    for (user_id, team_id) in [
        (None, Some(team.id)),
        (Some(owner.id), None),
        (None, Some(local.id)),
    ] {
        ids.push(
            store
                .add_participant(ParticipantInput {
                    tournament_id: private.id,
                    user_id,
                    tournament_team_id: team_id,
                    responses: no_responses(),
                })
                .await
                .unwrap()
                .unwrap()
                .id,
        );
    }
    let definition = StepDefinition {
        position: 1,
        format: StepFormat::Pool,
        match_type: MatchType::Duel,
        group_count: 1,
        group_size: 3,
        matches_per_group: 1,
        advance_per_group: 1,
        tiebreak: json!([]),
        rules: Default::default(),
    };
    let step = store
        .create_step(StepInput {
            tournament_id: private.id,
            definition: definition.clone(),
        })
        .await
        .unwrap()
        .unwrap();
    store
        .start_step(StepStart {
            step_id: step.id,
            groups: vec![ids.clone()],
            seeds: vec![],
        })
        .await
        .unwrap();
    let group = store.list_step_groups(step.id).await.unwrap()[0].id;
    let date = "2090-01-01T10:00:00.000000Z";
    let mut fixtures = Vec::new();
    for (at, players) in [
        (Some(date), vec![ids[0], ids[1]]),
        (Some(date), vec![ids[0], ids[1]]),
        (None, vec![]),
        (Some("2001-01-01T10:00:00.000000Z"), vec![ids[0], ids[2]]),
    ] {
        fixtures.push(
            store
                .create_match(MatchInput {
                    game_id: game.id,
                    step_id: step.id,
                    group_id: group,
                    round: Some(2),
                    bracket: None,
                    next_match_id: None,
                    best_of: 3,
                    scheduled_at: at.map(str::to_owned),
                    participants: players,
                })
                .await
                .unwrap(),
        );
    }
    let state = AppState::new(
        store.clone(),
        AuthConfig {
            jwt_secret: SECRET.into(),
            access_token_ttl: Duration::from_secs(900),
            refresh_token_ttl: Duration::from_secs(3600),
        },
    )
    .unwrap();
    let service = test::init_service(app(state)).await;
    let base = format!("/agenda?game_id={}", game.id);
    macro_rules! get {
        ($account:expr,$extra:expr) => {{
            let (code, body) = call(
                &service,
                request(
                    TestRequest::get(),
                    &format!("{}{}", base, $extra),
                    Some(&token($account)),
                ),
            )
            .await;
            assert_eq!(code, StatusCode::OK, "{body}");
            body
        }};
    }
    assert_eq!(
        call(&service, request(TestRequest::get(), "/agenda", None))
            .await
            .0,
        StatusCode::UNAUTHORIZED
    );
    for invalid in [
        "limit=0",
        "limit=101",
        "from=invalid",
        "until=invalid",
        "from=2090-01-01T00:00:00Z&until=2000-01-01T00:00:00Z",
        "cursor=bad",
        "cursor=~bad",
        "cursor=bogus~00000000-0000-0000-0000-000000000000",
    ] {
        assert_eq!(
            call(
                &service,
                request(
                    TestRequest::get(),
                    &format!("{base}&{invalid}"),
                    Some(&token(&owner))
                )
            )
            .await
            .0,
            StatusCode::BAD_REQUEST,
            "{invalid}"
        );
    }
    assert_eq!(get!(&spectator, "")["items"], json!([]));
    for (role, expected) in [(Role::Watcher, 4), (Role::User, 0)] {
        store
            .update_user(
                spectator.id,
                UserUpdate {
                    role: Some(role),
                    ..Default::default()
                },
            )
            .await
            .unwrap();
        assert_eq!(
            get!(&spectator, "")["items"].as_array().unwrap().len(),
            expected
        );
    }
    store
        .assign_tournament_role(private.id, spectator.id, TournamentRole::Referee, owner.id)
        .await
        .unwrap();
    assert_eq!(get!(&spectator, "")["items"].as_array().unwrap().len(), 4);
    store
        .revoke_tournament_role(private.id, spectator.id, owner.id)
        .await
        .unwrap();
    assert_eq!(get!(&spectator, "")["items"], json!([]));
    store
        .add_invitation(private.id, spectator.id, owner.id)
        .await
        .unwrap();
    let all = get!(&spectator, "");
    let items = all["items"].as_array().unwrap();
    assert_eq!(items.len(), 4);
    assert_eq!(items[0]["id"], json!(fixtures[3].id));
    assert_eq!(items[3]["id"], json!(fixtures[2].id));
    assert_eq!(items[1]["step_id"], json!(step.id));
    assert_eq!(items[1]["tournament_name"], "Private cup");
    assert_eq!(items[1]["game_name"], game.name);
    assert_eq!(items[1]["match_type"], "duel");
    assert_eq!(items[1]["best_of"], 3);
    let blue = participant_on_page(&all, ids[0]);
    assert_eq!(blue["name"], "Blue team");
    assert_eq!(blue["team_id"], json!(team.id));
    assert_eq!(blue["image_url"], directory_logo);
    assert_eq!(participant_on_page(&all, ids[1])["image_url"], avatar);
    assert_eq!(participant_on_page(&all, ids[2])["image_url"], local_logo);
    assert_eq!(items[0]["predictable"], false); // Past schedule.
    assert_eq!(items[1]["predictable"], true);
    assert_eq!(items[3]["predictable"], false); // Empty match.
    assert!(items[1]["current_game_number"].is_null());
    assert_eq!(blue["points"], 0.0);
    assert!(all["next_cursor"].is_null());
    let first = get!(&member, "&limit=2");
    let next = get!(
        &member,
        format!("&limit=2&cursor={}", first["next_cursor"].as_str().unwrap())
    );
    assert_eq!(first["items"].as_array().unwrap(), &items[..2]);
    assert_eq!(next["items"].as_array().unwrap(), &items[2..]);
    assert!(next["next_cursor"].is_null());
    assert_eq!(
        get!(&member, format!("&cursor=~{}", fixtures[2].id))["items"],
        json!([])
    );
    assert_eq!(
        get!(&member, "&mine=true")["items"]
            .as_array()
            .unwrap()
            .len(),
        3
    );
    assert_eq!(get!(&spectator, "&mine=true")["items"], json!([]));
    assert_eq!(
        get!(&member, "&predictable=true")["items"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
    assert_eq!(
        get!(&member, format!("&from={date}&until=2090-01-01T10:00:01Z"))["items"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
    assert_eq!(
        get!(&member, format!("&until={date}"))["items"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    assert_eq!(get!(&member, "&status=finished")["items"], json!([]));
    assert_eq!(
        get!(&member, format!("&tournament_id={}", Uuid::new_v4()))["items"],
        json!([])
    );

    let scope = format!("&tournament_id={}", private.id);
    let next_logo = "https://images.example.test/current.png";
    for (path, picture, directory, registered) in [
        (
            format!("/teams/{}", global_team.id),
            next_logo,
            Some(next_logo),
            Some(logo),
        ),
        (
            format!("/tournament-teams/{}", team.id),
            "",
            Some(next_logo),
            None,
        ),
        (
            format!("/tournament-teams/{}", team.id),
            logo,
            Some(next_logo),
            Some(logo),
        ),
        (format!("/teams/{}", global_team.id), "", None, Some(logo)),
    ] {
        let (status, body) = call(
            &service,
            request(TestRequest::patch(), &path, Some(&token(&member)))
                .set_json(json!({ "picture_url": picture })),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        for (page, expected) in [
            (get!(&member, ""), directory),
            (get!(&member, &scope), registered),
        ] {
            let linked = participant_on_page(&page, ids[0]);
            assert_eq!(linked["image_url"], json!(expected));
            assert_eq!(linked["team_id"], json!(team.id));
            assert_eq!(linked["name"], "Blue team");
            assert_eq!(participant_on_page(&page, ids[1])["image_url"], avatar);
            assert_eq!(participant_on_page(&page, ids[2])["image_url"], local_logo);
        }
    }
    assert!(store.delete_team(global_team.id).await.unwrap());
    for page in [get!(&member, ""), get!(&member, &scope)] {
        assert_eq!(participant_on_page(&page, ids[0])["image_url"], logo);
        assert_eq!(participant_on_page(&page, ids[2])["image_url"], local_logo);
    }

    let first_game = store
        .create_match_game(fixtures[0].id, json!({}))
        .await
        .unwrap()
        .unwrap();
    let live = get!(&member, "&status=ongoing");
    assert_eq!(live["items"][0]["id"], json!(fixtures[0].id));
    assert_eq!(live["items"][0]["current_game_number"], 1);
    assert_eq!(live["items"][0]["predictable"], false);
    store
        .finish_game(GameFinish {
            game_id: first_game.id,
            scores: vec![],
        })
        .await
        .unwrap();
    assert!(get!(&member, "&status=ongoing")["items"][0]["current_game_number"].is_null());
    store
        .create_match_game(fixtures[0].id, json!({}))
        .await
        .unwrap();
    assert_eq!(
        get!(&member, "&status=ongoing")["items"][0]["current_game_number"],
        2
    );

    // External teams have stable feed IDs and display names but no local owner or roster.
    let external = store
        .create_tournament(TournamentInput {
            name: "Feed cup".into(),
            participant_type: ParticipantType::Solo,
            team_scoring_mode: TeamScoringMode::None,
            settings: TournamentSettings::solo(),
            ..tournament
        })
        .await
        .unwrap();
    if let Some(pool) = &pool {
        let reference =
            json!({"provider":"agenda-test", "external_id":external.id, "name":"Feed cup"});
        sqlx::query("INSERT INTO external_sources(provider, external_id, reference, tournament_id) VALUES ('agenda-test', $1, $2, $3)")
            .bind(external.id.to_string())
            .bind(reference)
            .bind(external.id)
            .execute(pool).await.unwrap();
    }
    let entrants: Vec<_> = ["alpha", "beta", "gamma"]
        .into_iter()
        .map(|name| ProjectedParticipant {
            external_id: name.into(),
            display_name: name.into(),
            status: ParticipantStatus::Registered,
        })
        .collect();
    let entries = entrants
        .iter()
        .map(|p| ProjectedEntry {
            participant: p.external_id.clone(),
            stats: json!({}),
            points: 4.5,
            rank: Some(1),
            result: Some(MatchResult::Win),
        })
        .collect();
    let feed = Projection {
        status: TournamentStatus::Ongoing,
        participants: entrants,
        steps: vec![ProjectedStep {
            external_id: "final".into(),
            definition: StepDefinition {
                match_type: MatchType::Ffa,
                ..definition
            },
            status: StepStatus::Ongoing,
            groups: vec![ProjectedGroup {
                external_id: "A".into(),
                members: vec![],
                matches: vec![ProjectedMatch {
                    external_id: "m".into(),
                    round: Some(1),
                    bracket: None,
                    status: MatchStatus::Finished,
                    started_at: Some("2089-12-01T10:00:00.000000Z".into()),
                    ended_at: None,
                    entries,
                }],
            }],
        }],
    };
    store.project_external(external.id, feed).await.unwrap();
    let imported = get!(&member, "&status=finished")["items"][0].clone();
    assert_eq!(imported["match_type"], "ffa");
    assert_eq!(imported["predictable"], false);
    assert!(imported["current_game_number"].is_null());
    assert!(imported["participants"][0]["image_url"].is_null());
    assert_eq!(imported["tournament_name"], "Feed cup");
    let scoped_import = get!(
        &member,
        format!("&tournament_id={}&status=finished", external.id)
    );
    assert_eq!(scoped_import["items"], json!([imported]));
    assert_eq!(imported["participants"].as_array().unwrap().len(), 3);
    assert_eq!(imported["participants"][0]["points"], 4.5);
    assert_eq!(imported["participants"][0]["result"], "win");
    assert_eq!(
        get!(&member, "&mine=true&status=finished")["items"],
        json!([])
    );
    assert_eq!(
        get!(&member, "&predictable=true&status=finished")["items"],
        json!([])
    );
    assert_eq!(
        get!(&member, "&from=2089-12-01T10:00:00Z&limit=1")["items"][0],
        imported
    );
    if let Some(pool) = &pool {
        sqlx::query("DELETE FROM external_sources WHERE tournament_id = $1")
            .bind(external.id)
            .execute(pool)
            .await
            .unwrap();
    }
}

#[actix_web::test]
async fn memory_agenda_contract() {
    contract(Arc::new(MemoryStore::new()), None).await;
}

#[actix_web::test]
#[ignore = "requires migrated PostgreSQL (DATABASE_URL)"]
async fn postgres_agenda_contract() {
    let pool = sqlx::PgPool::connect(&std::env::var("DATABASE_URL").unwrap())
        .await
        .unwrap();
    let store = PgStore::new(CachedDb::new(pool.clone(), Arc::new(MemoryCache::new())));
    contract(Arc::new(store), Some(pool)).await;
}
