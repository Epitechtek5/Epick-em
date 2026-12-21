//! `PgStore` contre un vrai PostgreSQL migré (image `db/`), ignoré par défaut :
//! `DATABASE_URL=… cargo test -p api-public --test postgres -- --ignored`

use api_public::step_io::StoreSteps;
use api_public::store::{
    AuthStore, Bracket, Entrant, EntryPlan, GameFinish, GameImport, GameInput, GameScores,
    GameUpdate, GeneratedMatch, Generation, ImportPlan, InvitationAction, InvitationEventKind,
    InvitationFilter, InvitationInput, InvitationStatus, InvitationType, MatchFinish, MatchInput,
    MatchPlan, MatchResult, MatchScore, MatchStatus, MatchType, MatchUpdate, MemberImport,
    MemberPlan, ParticipantImport, ParticipantInput, ParticipantPlan, ParticipantStatus,
    ParticipantType, PgStore, Placement, Role, RoleAuditAction, ScoringMode, ScoringRuleDefinition,
    ScoringRuleImport, ScoringRuleInput, StatInput, StatOption, StatScope, StatType, StatUpdate,
    StepClosing, StepDefinition, StepFormat, StepInput, StepOutcome, StepParticipantStatus,
    StepPlan, StepStart, StepStatus, StoreError, TeamImport, TeamInput, TeamRole, TeamScoringMode,
    TeamUpdate, TournamentImport, TournamentInput, TournamentPlan, TournamentRole,
    TournamentSettings, TournamentSettingsUpdate, TournamentStatus, TournamentTeamInput,
    TournamentUpdate, UserUpdate, Visibility, no_responses,
};
use api_public::store::{
    Category, Channel, Language, Platform, Theme, UserSettings, UserSettingsUpdate,
};
use api_public::tournament_io::{FileScope, TournamentChild};
use infra::{CachedDb, MemoryCache};
use std::sync::Arc;
use std::time::Duration;
use uuid::Uuid;

async fn store() -> PgStore {
    let url = std::env::var("DATABASE_URL").expect("DATABASE_URL");
    let pool = sqlx::PgPool::connect(&url).await.unwrap();
    PgStore::new(CachedDb::new(pool, Arc::new(MemoryCache::new())))
}

/// Nom unique par test : la base est partagée et jamais vidée.
fn unique(prefix: &str) -> String {
    format!("{prefix}-{}", &Uuid::new_v4().simple().to_string()[..12])
}

#[tokio::test]
#[ignore = "nécessite PostgreSQL migré (DATABASE_URL)"]
async fn users_are_unique_whatever_the_case() {
    let store = store().await;
    let name = unique("Alice");

    let user = store.create_user(&name, None, "hash").await.unwrap();
    assert_eq!(user.username, name);
    assert_eq!(user.role, Role::User);
    assert!(matches!(
        store.create_user(&name.to_lowercase(), None, "autre").await,
        Err(StoreError::UsernameTaken)
    ));

    let found = store
        .find_user_by_username(&name.to_uppercase())
        .await
        .unwrap()
        .unwrap();
    assert_eq!(found.id, user.id);
    assert_eq!(found.password_hash, "hash");
    assert_eq!(
        store
            .find_user_by_id(user.id)
            .await
            .unwrap()
            .unwrap()
            .username,
        name
    );
    assert!(
        store
            .find_user_by_id(Uuid::new_v4())
            .await
            .unwrap()
            .is_none()
    );
}

#[tokio::test]
#[ignore = "nécessite PostgreSQL migré (DATABASE_URL)"]
async fn refresh_tokens_rotate_once_and_can_be_revoked() {
    let store = store().await;
    let user = store
        .create_user(&unique("rot"), None, "hash")
        .await
        .unwrap();
    let ttl = Duration::from_secs(60);
    let (a, b, c) = (unique("a"), unique("b"), unique("c"));

    store.insert_refresh_token(user.id, &a, ttl).await.unwrap();
    let stranger = Uuid::new_v4();
    // Un autre compte ne peut ni utiliser ni révoquer le jeton.
    assert!(
        !store
            .rotate_refresh_token(stranger, &a, &b, ttl)
            .await
            .unwrap()
    );
    store.revoke_refresh_token(stranger, &a).await.unwrap();
    assert!(
        store
            .rotate_refresh_token(user.id, &a, &b, ttl)
            .await
            .unwrap()
    );
    // `a` est consommé, et un échec de rotation n'enregistre rien.
    assert!(
        !store
            .rotate_refresh_token(user.id, &a, &c, ttl)
            .await
            .unwrap()
    );
    assert!(
        !store
            .rotate_refresh_token(user.id, &c, &c, ttl)
            .await
            .unwrap()
    );

    store.revoke_refresh_token(user.id, &b).await.unwrap();
    store.revoke_refresh_token(user.id, &b).await.unwrap();
    assert!(
        !store
            .rotate_refresh_token(user.id, &b, &c, ttl)
            .await
            .unwrap()
    );
}

#[tokio::test]
#[ignore = "nécessite PostgreSQL migré (DATABASE_URL)"]
async fn expired_refresh_tokens_are_refused() {
    let store = store().await;
    let user = store
        .create_user(&unique("exp"), None, "hash")
        .await
        .unwrap();
    let (a, b) = (unique("a"), unique("b"));

    store
        .insert_refresh_token(user.id, &a, Duration::from_millis(100))
        .await
        .unwrap();
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert!(
        !store
            .rotate_refresh_token(user.id, &a, &b, Duration::from_secs(60))
            .await
            .unwrap()
    );
}

#[tokio::test]
#[ignore = "nécessite PostgreSQL migré (DATABASE_URL)"]
async fn concurrent_rotations_of_one_token_have_a_single_winner() {
    let store = std::sync::Arc::new(store().await);
    let user = store
        .create_user(&unique("race"), None, "hash")
        .await
        .unwrap();
    let ttl = Duration::from_secs(60);
    let old = unique("old");
    store
        .insert_refresh_token(user.id, &old, ttl)
        .await
        .unwrap();

    let attempts = (0..8).map(|_| {
        let (store, old, new) = (store.clone(), old.clone(), unique("new"));
        let user_id = user.id;
        tokio::spawn(async move {
            store
                .rotate_refresh_token(user_id, &old, &new, ttl)
                .await
                .unwrap()
        })
    });
    let mut winners = 0;
    for attempt in attempts {
        winners += usize::from(attempt.await.unwrap());
    }
    assert_eq!(winners, 1);
}

#[tokio::test]
#[ignore = "nécessite PostgreSQL migré (DATABASE_URL)"]
async fn profiles_are_updated_and_the_cache_follows() {
    let store = store().await;
    let name = unique("prof");
    let user = store.create_user(&name, None, "hash").await.unwrap();

    // Première lecture : mise en cache. La modification doit l'invalider.
    let before = store.find_profile(user.id).await.unwrap().unwrap();
    assert_eq!(
        (before.username.as_str(), before.role),
        (name.as_str(), Role::User)
    );

    let renamed = unique("renamed");
    let updated = store
        .update_user(
            user.id,
            UserUpdate {
                username: Some(renamed.clone()),
                role: Some(Role::Watcher),
                ..UserUpdate::default()
            },
        )
        .await
        .unwrap()
        .unwrap();
    assert_eq!(
        (updated.username.as_str(), updated.role),
        (renamed.as_str(), Role::Watcher)
    );
    assert_eq!(store.find_profile(user.id).await.unwrap().unwrap(), updated);

    // Les champs non fournis sont conservés, l'empreinte comprise.
    let record = store.find_user_by_id(user.id).await.unwrap().unwrap();
    assert_eq!(record.password_hash, "hash");

    let other = store
        .create_user(&unique("other"), None, "hash")
        .await
        .unwrap();
    assert!(matches!(
        store
            .update_user(
                other.id,
                UserUpdate {
                    username: Some(renamed.to_uppercase()),
                    ..UserUpdate::default()
                },
            )
            .await,
        Err(StoreError::UsernameTaken)
    ));
    assert!(
        store
            .update_user(Uuid::new_v4(), UserUpdate::default())
            .await
            .unwrap()
            .is_none()
    );
}

#[tokio::test]
#[ignore = "nécessite PostgreSQL migré (DATABASE_URL)"]
async fn deleting_a_user_clears_the_cache_and_the_refresh_tokens() {
    let store = store().await;
    let user = store
        .create_user(&unique("del"), None, "hash")
        .await
        .unwrap();
    let token = unique("tok");
    store
        .insert_refresh_token(user.id, &token, Duration::from_secs(60))
        .await
        .unwrap();
    assert!(store.find_profile(user.id).await.unwrap().is_some());

    assert!(store.delete_user(user.id).await.unwrap());
    assert!(store.find_profile(user.id).await.unwrap().is_none());
    assert!(!store.delete_user(user.id).await.unwrap());
    assert!(
        !store
            .rotate_refresh_token(user.id, &token, &unique("new"), Duration::from_secs(60))
            .await
            .unwrap()
    );
}

#[tokio::test]
#[ignore = "nécessite PostgreSQL migré (DATABASE_URL)"]
async fn the_watcher_role_is_accepted_by_the_database() {
    let store = store().await;
    let user = store
        .create_user(&unique("watch"), None, "hash")
        .await
        .unwrap();
    let updated = store
        .update_user(
            user.id,
            UserUpdate {
                role: Some(Role::Watcher),
                ..UserUpdate::default()
            },
        )
        .await
        .unwrap()
        .unwrap();
    assert_eq!(updated.role, Role::Watcher);
    let listed = store.list_profiles(1000, 0).await.unwrap();
    assert!(
        listed
            .iter()
            .any(|p| p.id == user.id && p.role == Role::Watcher)
    );
}

#[tokio::test]
#[ignore = "nécessite PostgreSQL migré (DATABASE_URL)"]
async fn games_are_unique_whatever_the_case_and_seeded() {
    let store = store().await;
    let name = unique("Game");

    let created = store
        .create_game(GameInput {
            name: name.clone(),
            description: "desc".into(),
            images: vec!["https://example.com/a.png".into()],
        })
        .await
        .unwrap();
    assert_eq!(created.images, ["https://example.com/a.png"]);
    assert!(matches!(
        store
            .create_game(GameInput {
                name: name.to_uppercase(),
                description: String::new(),
                images: Vec::new(),
            })
            .await,
        Err(StoreError::GameNameTaken)
    ));

    let updated = store
        .update_game(
            created.id,
            GameUpdate {
                description: Some("autre".into()),
                images: Some(Vec::new()),
                ..GameUpdate::default()
            },
        )
        .await
        .unwrap()
        .unwrap();
    assert_eq!(updated.name, name);
    assert_eq!(updated.description, "autre");
    assert!(updated.images.is_empty());
    assert_eq!(store.find_game(created.id).await.unwrap(), Some(updated));

    // La base de test est partagée : les jeux initiaux peuvent être après la première page.
    let names: Vec<_> = store
        .list_games(i64::MAX, 0)
        .await
        .unwrap()
        .into_iter()
        .map(|g| g.name)
        .collect();
    for seeded in ["Valorant", "Dota 2", "Rocket League"] {
        assert!(names.iter().any(|n| n == seeded), "{seeded}");
    }

    assert!(store.delete_game(created.id).await.unwrap());
    assert!(!store.delete_game(created.id).await.unwrap());
    assert!(store.find_game(created.id).await.unwrap().is_none());
}

#[tokio::test]
#[ignore = "nécessite PostgreSQL migré (DATABASE_URL)"]
async fn games_are_upserted_by_name_in_one_transaction() {
    let store = store().await;
    let existing = unique("Existing");
    let fresh = unique("Fresh");
    let input = |name: &str, description: &str| GameInput {
        name: name.to_string(),
        description: description.to_string(),
        images: Vec::new(),
    };
    let original = store.create_game(input(&existing, "avant")).await.unwrap();

    let saved = store
        .upsert_games(vec![
            input(&existing.to_uppercase(), "après"),
            input(&fresh, "neuf"),
        ])
        .await
        .unwrap();
    assert_eq!(saved.len(), 2);
    assert_eq!((saved[0].0.id, saved[0].1), (original.id, false));
    assert_eq!(saved[0].0.description, "après");
    assert!(saved[1].1);
    assert_eq!(saved[1].0.name, fresh);

    assert!(store.delete_game(original.id).await.unwrap());
    assert!(store.delete_game(saved[1].0.id).await.unwrap());
}

#[tokio::test]
#[ignore = "nécessite PostgreSQL migré (DATABASE_URL)"]
async fn stats_have_unique_keys_and_are_linked_to_games() {
    let store = store().await;
    let key = unique("kills").replace('-', "_");
    let input = |key: &str, kind| StatInput {
        name: "Kills".into(),
        key: key.into(),
        kind,
        scope: StatScope::Participant,
    };

    let stat = store
        .create_stat(input(&key, StatType::Flat))
        .await
        .unwrap();
    assert_eq!(
        (stat.key.as_str(), stat.kind),
        (key.as_str(), StatType::Flat)
    );
    assert!(matches!(
        store.create_stat(input(&key, StatType::Percent)).await,
        Err(StoreError::StatKeyTaken)
    ));
    let updated = store
        .update_stat(
            stat.id,
            StatUpdate {
                kind: Some(StatType::Percent),
                ..Default::default()
            },
        )
        .await
        .unwrap()
        .unwrap();
    assert_eq!(
        (updated.name.as_str(), updated.kind),
        ("Kills", StatType::Percent)
    );
    assert_eq!(store.find_stat(stat.id).await.unwrap().unwrap(), updated);

    let game = store
        .create_game(GameInput {
            name: unique("Jeu"),
            description: String::new(),
            images: Vec::new(),
        })
        .await
        .unwrap();
    assert!(store.link_stat(game.id, stat.id).await.unwrap());
    assert!(
        store.link_stat(game.id, stat.id).await.unwrap(),
        "idempotent"
    );
    assert!(!store.link_stat(Uuid::new_v4(), stat.id).await.unwrap());
    assert!(!store.link_stat(game.id, Uuid::new_v4()).await.unwrap());
    assert_eq!(
        store.list_game_stats(game.id).await.unwrap().unwrap(),
        vec![updated.clone()]
    );
    assert!(
        store
            .list_game_stats(Uuid::new_v4())
            .await
            .unwrap()
            .is_none()
    );

    // La suppression du jeu emporte la liaison, pas la statistique.
    assert!(store.delete_game(game.id).await.unwrap());
    assert!(store.find_stat(stat.id).await.unwrap().is_some());
    let other = store
        .create_game(GameInput {
            name: unique("Jeu"),
            description: String::new(),
            images: Vec::new(),
        })
        .await
        .unwrap();
    assert!(store.link_stat(other.id, stat.id).await.unwrap());
    assert!(store.unlink_stat(other.id, stat.id).await.unwrap());
    assert!(!store.unlink_stat(other.id, stat.id).await.unwrap());
    assert!(store.link_stat(other.id, stat.id).await.unwrap());

    assert!(store.delete_stat(stat.id).await.unwrap());
    assert!(!store.delete_stat(stat.id).await.unwrap());
    assert!(
        store
            .list_game_stats(other.id)
            .await
            .unwrap()
            .unwrap()
            .is_empty()
    );
    store.delete_game(other.id).await.unwrap();
}

#[tokio::test]
#[ignore = "nécessite PostgreSQL migré (DATABASE_URL)"]
async fn stats_are_upserted_by_key_and_links_are_replaced() {
    let store = store().await;
    let (key_a, key_b) = (unique("a").replace('-', "_"), unique("b").replace('-', "_"));
    let input = |name: &str, key: &str, kind| StatInput {
        name: name.into(),
        key: key.into(),
        kind,
        scope: StatScope::Participant,
    };
    let game = |name: String| GameInput {
        name,
        description: String::new(),
        images: Vec::new(),
    };
    let (g1, g2) = (
        store.create_game(game(unique("Jeu"))).await.unwrap(),
        store.create_game(game(unique("Jeu"))).await.unwrap(),
    );

    let saved = store
        .upsert_stats(vec![
            input("A", &key_a, StatType::Flat),
            input("B", &key_b, StatType::Flat),
        ])
        .await
        .unwrap();
    assert!(saved.iter().all(|(_, created)| *created));
    let (a, b) = (saved[0].0.clone(), saved[1].0.clone());

    let again = store
        .upsert_stats(vec![input("A2", &key_a, StatType::Percent)])
        .await
        .unwrap();
    assert!(!again[0].1);
    assert_eq!((again[0].0.id, again[0].0.name.as_str()), (a.id, "A2"));
    assert_eq!(again[0].0.kind, StatType::Percent);
    // Numérique vers `mvp` : refusé, et rien n'est écrit (pas même le renommage de B).
    assert!(matches!(
        store
            .upsert_stats(vec![
                input("B2", &key_b, StatType::Flat),
                StatInput {
                    scope: StatScope::Match,
                    ..input("A3", &key_a, StatType::Mvp)
                },
            ])
            .await,
        Err(StoreError::StatKindChanged(key)) if key == key_a
    ));
    assert_eq!(store.find_stat(a.id).await.unwrap().unwrap().name, "A2");
    assert_eq!(store.find_stat(b.id).await.unwrap().unwrap().name, "B");

    assert!(store.set_game_stats(g1.id, vec![a.id, b.id]).await.unwrap());
    assert!(store.set_game_stats(g1.id, vec![b.id]).await.unwrap());
    let linked = store.list_game_stats(g1.id).await.unwrap().unwrap();
    assert_eq!(linked.iter().map(|s| s.id).collect::<Vec<_>>(), [b.id]);
    // Une statistique ou un jeu inconnu laisse les liaisons intactes.
    assert!(
        !store
            .set_game_stats(g1.id, vec![a.id, Uuid::new_v4()])
            .await
            .unwrap()
    );
    assert!(
        !store
            .set_game_stats(Uuid::new_v4(), vec![a.id])
            .await
            .unwrap()
    );
    assert_eq!(
        store.list_game_stats(g1.id).await.unwrap().unwrap().len(),
        1
    );

    assert!(store.set_stat_games(b.id, vec![g2.id]).await.unwrap());
    assert!(
        store
            .list_game_stats(g1.id)
            .await
            .unwrap()
            .unwrap()
            .is_empty()
    );
    assert_eq!(
        store.list_game_stats(g2.id).await.unwrap().unwrap().len(),
        1
    );
    assert!(
        !store
            .set_stat_games(b.id, vec![g1.id, Uuid::new_v4()])
            .await
            .unwrap()
    );
    assert_eq!(
        store.list_game_stats(g2.id).await.unwrap().unwrap().len(),
        1
    );

    for id in [a.id, b.id] {
        store.delete_stat(id).await.unwrap();
    }
    for id in [g1.id, g2.id] {
        store.delete_game(id).await.unwrap();
    }
}

async fn user(store: &PgStore, prefix: &str) -> Uuid {
    store
        .create_user(&unique(prefix), None, "hash")
        .await
        .unwrap()
        .id
}

async fn game(store: &PgStore) -> Uuid {
    store
        .create_game(GameInput {
            name: unique("Jeu"),
            description: String::new(),
            images: Vec::new(),
        })
        .await
        .unwrap()
        .id
}

/// Tournoi créé en SQL (le store n'expose pas encore de création de tournoi).
async fn insert_tournament(game_id: Uuid) -> Uuid {
    let url = std::env::var("DATABASE_URL").expect("DATABASE_URL");
    let pool = sqlx::PgPool::connect(&url).await.unwrap();
    sqlx::query_scalar(
        "INSERT INTO tournaments (game_id, name, start_date, end_date, participant_type, team_min_starters, team_max_starters, max_participants) \
         VALUES ($1, $2, now(), now() + interval '1 day', 'team', 5, 5, 8) RETURNING id",
    )
    .bind(game_id)
    .bind(unique("Tournoi"))
    .fetch_one(&pool)
    .await
    .unwrap()
}

fn team_input(game_id: Uuid, name: &str, owner_id: Uuid) -> TeamInput {
    TeamInput {
        game_id,
        name: name.to_string(),
        tag: Some("KC".into()),
        picture_url: Some("https://img.example/kc.png".into()),
        owner_id,
    }
}

#[tokio::test]
#[ignore = "nécessite PostgreSQL migré (DATABASE_URL)"]
async fn teams_have_an_owner_member_and_unique_names_per_game() {
    let store = store().await;
    let (alice, bob) = (user(&store, "alice").await, user(&store, "bob").await);
    let game_id = game(&store).await;
    let name = unique("Karmine");

    let team = store
        .create_team(team_input(game_id, &name, alice))
        .await
        .unwrap();
    assert_eq!((team.owner_id, team.tag.as_deref()), (alice, Some("KC")));
    assert!(team.created_at.ends_with('Z') && team.created_at.len() == 27);
    let members = store.list_team_members(team.id).await.unwrap().unwrap();
    assert_eq!(members.len(), 1);
    assert_eq!(
        (members[0].user_id, members[0].role),
        (alice, TeamRole::Owner)
    );
    assert!(members[0].left_at.is_none());

    // Unique par jeu sans tenir compte de la casse, mais pas d'un jeu à l'autre.
    assert!(matches!(
        store
            .create_team(team_input(game_id, &name.to_uppercase(), bob))
            .await,
        Err(StoreError::TeamNameTaken)
    ));
    let other = store
        .create_team(team_input(game(&store).await, &name, bob))
        .await
        .unwrap();
    assert!(matches!(
        store
            .update_team(
                other.id,
                TeamUpdate {
                    name: Some(name.clone()),
                    ..Default::default()
                }
            )
            .await,
        Ok(Some(_))
    ));

    // `Some(None)` efface une valeur facultative, `None` la garde.
    let updated = store
        .update_team(
            team.id,
            TeamUpdate {
                tag: Some(None),
                ..Default::default()
            },
        )
        .await
        .unwrap()
        .unwrap();
    assert_eq!(updated.tag, None);
    assert_eq!(updated.picture_url, team.picture_url);
    assert_eq!(updated.name, name);
    assert!(
        store
            .update_team(Uuid::new_v4(), TeamUpdate::default())
            .await
            .unwrap()
            .is_none()
    );

    assert_eq!(
        store
            .list_teams_for_member(Some(alice), Some(game_id), 10, 0)
            .await
            .unwrap()
            .len(),
        1
    );
    assert!(
        store
            .list_teams_for_member(Some(bob), Some(game_id), 10, 0)
            .await
            .unwrap()
            .is_empty()
    );
    let listed = store.list_teams(Some(game_id), 10, 0).await.unwrap();
    assert_eq!(listed.iter().map(|t| t.id).collect::<Vec<_>>(), [team.id]);

    // Membres : doublon refusé, compte inconnu, départ puis retour.
    let member = store
        .add_team_member(team.id, bob, TeamRole::Member)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(member.role, TeamRole::Member);
    assert!(matches!(
        store
            .add_team_member(team.id, bob, TeamRole::Substitute)
            .await,
        Err(StoreError::AlreadyTeamMember)
    ));
    assert!(
        store
            .add_team_member(team.id, Uuid::new_v4(), TeamRole::Member)
            .await
            .unwrap()
            .is_none()
    );
    assert!(
        store
            .add_team_member(Uuid::new_v4(), bob, TeamRole::Member)
            .await
            .unwrap()
            .is_none()
    );
    let changed = store
        .set_team_member_role(team.id, bob, TeamRole::Substitute)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(changed.role, TeamRole::Substitute);
    assert!(store.remove_team_member(team.id, bob).await.unwrap());
    assert!(!store.remove_team_member(team.id, bob).await.unwrap());
    assert!(
        store
            .set_team_member_role(team.id, bob, TeamRole::Member)
            .await
            .unwrap()
            .is_none()
    );
    store
        .add_team_member(team.id, bob, TeamRole::Member)
        .await
        .unwrap()
        .unwrap();
    let members = store.list_team_members(team.id).await.unwrap().unwrap();
    assert_eq!(members.len(), 3);
    assert_eq!(members.iter().filter(|m| m.left_at.is_some()).count(), 1);

    // Supprimer le jeu supprime ses équipes.
    assert!(store.delete_game(game_id).await.unwrap());
    assert!(store.find_team(team.id).await.unwrap().is_none());
}

#[tokio::test]
#[ignore = "nécessite PostgreSQL migré (DATABASE_URL)"]
async fn tournament_teams_are_independent_copies() {
    let store = store().await;
    let (alice, bob, carol) = (
        user(&store, "alice").await,
        user(&store, "bob").await,
        user(&store, "carol").await,
    );
    let game_id = game(&store).await;
    let team = store
        .create_team(team_input(game_id, &unique("Karmine"), alice))
        .await
        .unwrap();
    let tournament = insert_tournament(game_id).await;
    let copy_input = |team_id: Option<Uuid>, members: Vec<(Uuid, TeamRole)>| TournamentTeamInput {
        tournament_id: tournament,
        team_id,
        name: team.name.clone(),
        tag: team.tag.clone(),
        picture_url: team.picture_url.clone(),
        owner_id: alice,
        members,
    };

    let copy = store
        .create_tournament_team(copy_input(
            Some(team.id),
            vec![(alice, TeamRole::Owner), (bob, TeamRole::Member)],
        ))
        .await
        .unwrap();
    assert_eq!(copy.team_id, Some(team.id));
    let members = store
        .list_tournament_team_members(copy.id)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(members.len(), 2);

    // Une équipe globale s'inscrit une fois par tournoi ; un joueur dans une seule équipe.
    assert!(matches!(
        store
            .create_tournament_team(copy_input(Some(team.id), vec![(carol, TeamRole::Owner)]))
            .await,
        Err(StoreError::TeamAlreadyRegistered)
    ));
    assert!(matches!(
        store
            .create_tournament_team(copy_input(None, vec![(bob, TeamRole::Owner)]))
            .await,
        Err(StoreError::PlayerAlreadyRegistered)
    ));
    // L'échec n'a rien laissé : ni équipe, ni membre.
    assert_eq!(
        store
            .list_tournament_teams(tournament, 10, 0)
            .await
            .unwrap()
            .len(),
        1
    );
    let scratch = store
        .create_tournament_team(copy_input(None, vec![(carol, TeamRole::Owner)]))
        .await
        .unwrap();
    assert!(matches!(
        store
            .add_tournament_team_member(scratch.id, bob, TeamRole::Member)
            .await,
        Err(StoreError::PlayerAlreadyRegistered)
    ));
    assert!(
        store
            .add_tournament_team_member(scratch.id, Uuid::new_v4(), TeamRole::Member)
            .await
            .unwrap()
            .is_none()
    );
    assert!(
        store
            .add_tournament_team_member(Uuid::new_v4(), bob, TeamRole::Member)
            .await
            .unwrap()
            .is_none()
    );
    let page = [copy.id, scratch.id];
    let owned: std::collections::HashMap<_, _> = store
        .tournament_team_roles(alice, &page)
        .await
        .unwrap()
        .into_iter()
        .collect();
    assert_eq!(owned.get(&copy.id), Some(&TeamRole::Owner));
    assert_eq!(owned.get(&scratch.id), Some(&TeamRole::Owner));
    assert_eq!(
        store.tournament_team_roles(carol, &page).await.unwrap(),
        vec![(scratch.id, TeamRole::Member)]
    );
    assert_eq!(
        store.tournament_team_roles(bob, &page).await.unwrap(),
        vec![(copy.id, TeamRole::Member)]
    );
    assert!(
        store
            .tournament_team_roles(bob, &[scratch.id])
            .await
            .unwrap()
            .is_empty()
    );

    // Même joueur, autre tournoi : permis.
    let elsewhere = TournamentTeamInput {
        tournament_id: insert_tournament(game_id).await,
        ..copy_input(None, vec![(bob, TeamRole::Owner)])
    };
    store.create_tournament_team(elsewhere).await.unwrap();

    // Aucune propagation, dans un sens comme dans l'autre.
    store
        .update_tournament_team(
            copy.id,
            TeamUpdate {
                name: Some(unique("Copie")),
                picture_url: Some(None),
                ..Default::default()
            },
        )
        .await
        .unwrap()
        .unwrap();
    assert_eq!(
        store.find_team(team.id).await.unwrap().unwrap().name,
        team.name
    );
    store
        .update_team(
            team.id,
            TeamUpdate {
                tag: Some(Some("NEW".into())),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    let copy_now = store.find_tournament_team(copy.id).await.unwrap().unwrap();
    assert_eq!(copy_now.tag.as_deref(), Some("KC"));
    assert_eq!(copy_now.picture_url, None);

    // Supprimer l'équipe globale garde la copie et ses membres.
    assert!(store.delete_team(team.id).await.unwrap());
    let orphan = store.find_tournament_team(copy.id).await.unwrap().unwrap();
    assert_eq!(orphan.team_id, None);
    assert_eq!(
        store
            .list_tournament_team_members(copy.id)
            .await
            .unwrap()
            .unwrap()
            .len(),
        2
    );

    let role = store
        .set_tournament_team_member_role(copy.id, bob, TeamRole::Substitute)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(role.role, TeamRole::Substitute);
    assert!(
        store
            .remove_tournament_team_member(copy.id, bob)
            .await
            .unwrap()
    );
    assert!(
        !store
            .remove_tournament_team_member(copy.id, bob)
            .await
            .unwrap()
    );
    assert!(store.delete_tournament_team(copy.id).await.unwrap());
    assert!(
        store
            .list_tournament_team_members(copy.id)
            .await
            .unwrap()
            .is_none()
    );
}

#[tokio::test]
#[ignore = "nécessite PostgreSQL migré (DATABASE_URL)"]
async fn teams_are_upserted_with_their_members_in_one_transaction() {
    let store = store().await;
    let (alice, bob, carol) = (
        user(&store, "alice").await,
        user(&store, "bob").await,
        user(&store, "carol").await,
    );
    let game_id = game(&store).await;
    let name = unique("Karmine");
    let member = |user_id, role, joined: Option<&str>, left: Option<&str>| MemberImport {
        user_id,
        role,
        joined_at: joined.map(str::to_string),
        left_at: left.map(str::to_string),
    };
    let input = |name: &str, owner, members| TeamImport {
        game_id,
        name: name.to_string(),
        tag: Some("KC".into()),
        picture_url: None,
        owner_id: owner,
        members,
    };

    let saved = store
        .import_teams(vec![input(
            &name,
            alice,
            vec![
                member(
                    alice,
                    TeamRole::Owner,
                    Some("2026-01-02T03:04:05.123456Z"),
                    None,
                ),
                member(
                    bob,
                    TeamRole::Substitute,
                    Some("2026-01-03T00:00:00.000000Z"),
                    Some("2026-02-03T00:00:00.000000Z"),
                ),
            ],
        )])
        .await
        .unwrap();
    assert!(saved[0].1);
    let team = saved[0].0.clone();
    let members = store.list_team_members(team.id).await.unwrap().unwrap();
    assert_eq!(members[0].joined_at, "2026-01-02T03:04:05.123456Z");
    assert_eq!(
        members[1].left_at.as_deref(),
        Some("2026-02-03T00:00:00.000000Z")
    );

    // Même équipe (nom en majuscules) : mise à jour, membres remplacés, identifiant conservé.
    let saved = store
        .import_teams(vec![input(
            &name.to_uppercase(),
            carol,
            vec![member(carol, TeamRole::Owner, None, None)],
        )])
        .await
        .unwrap();
    assert!(!saved[0].1);
    assert_eq!(saved[0].0.id, team.id);
    assert_eq!(saved[0].0.owner_id, carol);
    assert_eq!(saved[0].0.name, name.to_uppercase());
    let members = store.list_team_members(team.id).await.unwrap().unwrap();
    assert_eq!(members.len(), 1);
    assert_eq!(members[0].user_id, carol);

    // Un lot qui échoue (deux propriétaires actifs) n'écrit rien, pas même ses équipes valides.
    let other = unique("Autre");
    let failed = store
        .import_teams(vec![
            input(
                &other,
                alice,
                vec![member(alice, TeamRole::Owner, None, None)],
            ),
            input(
                &unique("Cassée"),
                alice,
                vec![
                    member(alice, TeamRole::Owner, None, None),
                    member(bob, TeamRole::Owner, None, None),
                ],
            ),
        ])
        .await;
    assert!(failed.is_err());
    let names: Vec<String> = store
        .list_teams(Some(game_id), 10, 0)
        .await
        .unwrap()
        .into_iter()
        .map(|t| t.name)
        .collect();
    assert_eq!(names, [name.to_uppercase()]);
}

fn tournament_input(game_id: Uuid) -> TournamentInput {
    TournamentInput {
        game_id,
        name: unique("Open"),
        description: Some("Ouvert".into()),
        start_date: "2026-11-14T18:00:00.000000Z".into(),
        end_date: "2026-11-15T18:00:00.000000Z".into(),
        registration_open_at: Some("2026-11-01T00:00:00.000000Z".into()),
        registration_close_at: None,
        participant_type: ParticipantType::Solo,
        max_participants: 2,
        team_scoring_mode: TeamScoringMode::TopN,
        team_scoring_n: Some(2),
        settings: TournamentSettings::solo(),
        owner_id: None,
        is_template: false,
    }
}

#[tokio::test]
#[ignore = "nécessite PostgreSQL migré (DATABASE_URL)"]
async fn tournaments_round_trip_and_update_partially() {
    let store = store().await;
    let game_id = game(&store).await;
    let created = store
        .create_tournament(tournament_input(game_id))
        .await
        .unwrap();
    assert_eq!(created.status, TournamentStatus::Draft);
    assert_eq!(created.start_date, "2026-11-14T18:00:00.000000Z");
    assert_eq!(created.team_scoring_mode, TeamScoringMode::TopN);
    assert_eq!(
        store.find_tournament(created.id).await.unwrap(),
        Some(created.clone())
    );

    let updated = store
        .update_tournament(
            created.id,
            TournamentUpdate {
                name: Some(unique("Cup")),
                description: Some(None),
                registration_open_at: Some(None),
                max_participants: Some(4),
                team_scoring_mode: Some(TeamScoringMode::Sum),
                team_scoring_n: Some(None),
                ..Default::default()
            },
        )
        .await
        .unwrap()
        .unwrap();
    assert_eq!(updated.description, None);
    assert_eq!(updated.registration_open_at, None);
    assert_eq!(updated.max_participants, 4);
    assert_eq!(updated.end_date, created.end_date);
    assert!(
        store
            .update_tournament(Uuid::new_v4(), TournamentUpdate::default())
            .await
            .unwrap()
            .is_none()
    );

    let started = store
        .set_tournament_status(created.id, TournamentStatus::Registration)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(started.status, TournamentStatus::Registration);
    let listed = store
        .list_tournaments(
            Some(game_id),
            Some(TournamentStatus::Registration),
            false,
            10,
            0,
        )
        .await
        .unwrap();
    assert_eq!(listed.len(), 1);
    assert!(
        store
            .list_tournaments(Some(game_id), Some(TournamentStatus::Draft), false, 10, 0)
            .await
            .unwrap()
            .is_empty()
    );

    // Les contraintes de la base refusent un tournoi incohérent.
    let mut bad = tournament_input(game_id);
    bad.settings.team_max_starters = Some(3);
    assert!(store.create_tournament(bad).await.is_err());

    assert!(store.delete_tournament(created.id).await.unwrap());
    assert!(!store.delete_tournament(created.id).await.unwrap());
}

#[tokio::test]
#[ignore = "nécessite PostgreSQL migré (DATABASE_URL)"]
async fn scoring_rules_need_a_stat_of_the_game_and_lock_it_when_ongoing() {
    let store = store().await;
    let game_id = game(&store).await;
    let other_game = game(&store).await;
    let key = unique("kills").replace('-', "_").to_lowercase();
    let stat = store
        .create_stat(StatInput {
            name: "Kills".into(),
            key,
            kind: StatType::Flat,
            scope: StatScope::Participant,
        })
        .await
        .unwrap();
    let tournament = store
        .create_tournament(tournament_input(game_id))
        .await
        .unwrap();
    let linear = ScoringRuleDefinition {
        mode: ScoringMode::Linear,
        coefficient: Some(1.5),
        points_table: None,
    };
    let rule = |definition: &ScoringRuleDefinition| ScoringRuleInput {
        tournament_id: tournament.id,
        stat_id: stat.id,
        definition: definition.clone(),
    };

    // Statistique non liée au jeu du tournoi : refusée.
    assert!(
        store
            .create_scoring_rule(rule(&linear))
            .await
            .unwrap()
            .is_none()
    );
    assert!(store.link_stat(other_game, stat.id).await.unwrap());
    assert!(
        store
            .create_scoring_rule(rule(&linear))
            .await
            .unwrap()
            .is_none()
    );
    assert!(store.link_stat(game_id, stat.id).await.unwrap());
    let created = store
        .create_scoring_rule(rule(&linear))
        .await
        .unwrap()
        .unwrap();
    assert_eq!(created.coefficient, Some(1.5));
    assert!(matches!(
        store.create_scoring_rule(rule(&linear)).await,
        Err(StoreError::ScoringRuleTaken)
    ));

    let table = ScoringRuleDefinition {
        mode: ScoringMode::Table,
        coefficient: None,
        points_table: Some(serde_json::json!({ "1": 8, "2": 7 })),
    };
    let replaced = store
        .replace_scoring_rule(created.id, table)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(replaced.coefficient, None);
    assert_eq!(
        replaced.points_table,
        Some(serde_json::json!({ "1": 8, "2": 7 }))
    );
    assert_eq!(
        store.list_scoring_rules(tournament.id).await.unwrap().len(),
        1
    );
    assert_eq!(
        store.find_scoring_rule(created.id).await.unwrap(),
        Some(replaced)
    );

    // Tournoi `ongoing` : la statistique et sa liaison au jeu ne se retirent plus.
    store
        .set_tournament_status(tournament.id, TournamentStatus::Ongoing)
        .await
        .unwrap();
    assert!(matches!(
        store.delete_stat(stat.id).await,
        Err(StoreError::StatInUse)
    ));
    assert!(matches!(
        store.unlink_stat(game_id, stat.id).await,
        Err(StoreError::StatInUse)
    ));
    assert!(matches!(
        store.set_game_stats(game_id, Vec::new()).await,
        Err(StoreError::StatInUse)
    ));
    assert!(matches!(
        store.set_stat_games(stat.id, vec![other_game]).await,
        Err(StoreError::StatInUse)
    ));
    // Une autre liaison se retire, et le remplacement qui garde la liaison passe.
    assert!(store.unlink_stat(other_game, stat.id).await.unwrap());
    assert!(store.set_game_stats(game_id, vec![stat.id]).await.unwrap());

    // Fini : la statistique redevient supprimable et le barème disparaît avec elle.
    store
        .set_tournament_status(tournament.id, TournamentStatus::Finished)
        .await
        .unwrap();
    assert!(store.delete_stat(stat.id).await.unwrap());
    assert!(
        store
            .list_scoring_rules(tournament.id)
            .await
            .unwrap()
            .is_empty()
    );
    assert!(!store.delete_scoring_rule(created.id).await.unwrap());
}

#[tokio::test]
#[ignore = "nécessite PostgreSQL migré (DATABASE_URL)"]
async fn participants_are_unique_and_capped_by_max_participants() {
    let store = store().await;
    let (alice, bob, carol) = (
        user(&store, "alice").await,
        user(&store, "bob").await,
        user(&store, "carol").await,
    );
    let game_id = game(&store).await;
    let tournament = store
        .create_tournament(tournament_input(game_id))
        .await
        .unwrap();
    let solo = |user_id: Uuid| ParticipantInput {
        tournament_id: tournament.id,
        user_id: Some(user_id),
        tournament_team_id: None,
        responses: no_responses(),
    };

    let first = store.add_participant(solo(alice)).await.unwrap().unwrap();
    assert_eq!(first.status, ParticipantStatus::Registered);
    assert!(matches!(
        store.add_participant(solo(alice)).await,
        Err(StoreError::AlreadyParticipant)
    ));
    let second = store.add_participant(solo(bob)).await.unwrap().unwrap();
    assert!(matches!(
        store.add_participant(solo(carol)).await,
        Err(StoreError::TournamentFull)
    ));
    assert!(
        store
            .add_participant(ParticipantInput {
                tournament_id: Uuid::new_v4(),
                user_id: Some(carol),
                tournament_team_id: None,
                responses: no_responses(),
            })
            .await
            .unwrap()
            .is_none()
    );

    // Un retrait libère la place sans effacer la ligne.
    let withdrawn = store
        .set_participant_status(second.id, ParticipantStatus::Withdrawn)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(withdrawn.participant.status, ParticipantStatus::Withdrawn);
    store.add_participant(solo(carol)).await.unwrap().unwrap();
    let listed = store.list_participants(tournament.id, 10, 0).await.unwrap();
    assert_eq!(listed.len(), 3);
    assert_eq!(listed[0], first);
    assert_eq!(
        store.find_participant(first.id).await.unwrap(),
        Some(first.clone())
    );
    assert!(
        store
            .participant_points(tournament.id)
            .await
            .unwrap()
            .is_empty()
    );

    assert!(store.delete_participant(first.id).await.unwrap().is_some());
    assert!(store.delete_participant(first.id).await.unwrap().is_none());
    assert!(
        store
            .set_participant_status(first.id, ParticipantStatus::CheckedIn)
            .await
            .unwrap()
            .is_none()
    );

    // Solo avec équipe : plusieurs joueurs pour la même équipe ; équipe seule : une fois.
    let team_tournament = store
        .create_tournament(tournament_input(game_id))
        .await
        .unwrap();
    let team = store
        .create_tournament_team(TournamentTeamInput {
            tournament_id: team_tournament.id,
            team_id: None,
            name: unique("Alpha"),
            tag: None,
            picture_url: None,
            owner_id: alice,
            members: vec![(alice, TeamRole::Owner), (bob, TeamRole::Member)],
        })
        .await
        .unwrap();
    for user_id in [alice, bob] {
        store
            .add_participant(ParticipantInput {
                tournament_id: team_tournament.id,
                user_id: Some(user_id),
                tournament_team_id: Some(team.id),
                responses: no_responses(),
            })
            .await
            .unwrap()
            .unwrap();
    }
    // Une équipe d'un autre tournoi est refusée par la base.
    assert!(
        store
            .add_participant(ParticipantInput {
                tournament_id: tournament.id,
                user_id: Some(carol),
                tournament_team_id: Some(team.id),
                responses: no_responses(),
            })
            .await
            .is_err()
    );
    // Supprimer le tournoi emporte ses inscrits.
    assert!(store.delete_tournament(team_tournament.id).await.unwrap());
    assert!(
        store
            .list_participants(team_tournament.id, 10, 0)
            .await
            .unwrap()
            .is_empty()
    );
    assert!(store.find_tournament_team(team.id).await.unwrap().is_none());
}

#[tokio::test]
#[ignore = "nécessite PostgreSQL migré (DATABASE_URL)"]
async fn tournaments_are_unique_per_game_and_upserted_by_name() {
    let store = store().await;
    let (alice, bob) = (user(&store, "alice").await, user(&store, "bob").await);
    let game_id = game(&store).await;
    let stat = store
        .create_stat(StatInput {
            name: "Kills".into(),
            key: unique("kills").replace('-', "_").to_lowercase(),
            kind: StatType::Flat,
            scope: StatScope::Participant,
        })
        .await
        .unwrap();
    assert!(store.link_stat(game_id, stat.id).await.unwrap());

    // Le nom est unique par jeu, sans tenir compte de la casse.
    let first = store
        .create_tournament(tournament_input(game_id))
        .await
        .unwrap();
    let mut clash = tournament_input(game_id);
    clash.name = first.name.to_uppercase();
    assert!(matches!(
        store.create_tournament(clash).await,
        Err(StoreError::TournamentNameTaken)
    ));
    let second = store
        .create_tournament(tournament_input(game_id))
        .await
        .unwrap();
    assert!(matches!(
        store
            .update_tournament(
                second.id,
                TournamentUpdate {
                    name: Some(first.name.to_lowercase()),
                    ..Default::default()
                },
            )
            .await,
        Err(StoreError::TournamentNameTaken)
    ));
    // Un autre jeu peut réutiliser le nom.
    let mut elsewhere = tournament_input(game(&store).await);
    elsewhere.name = first.name.clone();
    store.create_tournament(elsewhere).await.unwrap();

    let rule = |coefficient: f64| ScoringRuleImport {
        stat_id: stat.id,
        definition: ScoringRuleDefinition {
            mode: ScoringMode::Linear,
            coefficient: Some(coefficient),
            points_table: None,
        },
    };
    let mut renamed = tournament_input(game_id);
    renamed.name = first.name.to_uppercase();
    renamed.max_participants = 8;
    let fresh = tournament_input(game_id);
    let saved = store
        .import_tournaments(vec![
            TournamentImport {
                input: renamed,
                status: TournamentStatus::Registration,
                rules: vec![rule(2.0)],
            },
            TournamentImport {
                input: fresh.clone(),
                status: TournamentStatus::Draft,
                rules: Vec::new(),
            },
        ])
        .await
        .unwrap();
    assert_eq!(saved.len(), 2);
    assert_eq!((saved[0].0.id, saved[0].1), (first.id, false));
    assert_eq!(saved[0].0.status, TournamentStatus::Registration);
    assert_eq!(saved[0].0.max_participants, 8);
    assert!(saved[1].1);
    let rules = store.list_scoring_rules(first.id).await.unwrap();
    assert_eq!(rules.len(), 1);
    assert_eq!(rules[0].coefficient, Some(2.0));

    // Réimporter remplace le barème.
    let again = store
        .import_tournaments(vec![TournamentImport {
            input: tournament_input_named(game_id, &first.name),
            status: TournamentStatus::Draft,
            rules: vec![rule(3.0)],
        }])
        .await
        .unwrap();
    assert!(!again[0].1);
    let rules = store.list_scoring_rules(first.id).await.unwrap();
    assert_eq!((rules.len(), rules[0].coefficient), (1, Some(3.0)));

    // Un lot en échec n'écrit rien : la statistique n'est pas liée à l'autre jeu.
    let before = store
        .list_tournaments(Some(game_id), None, false, 100, 0)
        .await
        .unwrap()
        .len();
    let stray = store
        .import_tournaments(vec![
            TournamentImport {
                input: tournament_input(game_id),
                status: TournamentStatus::Draft,
                rules: Vec::new(),
            },
            TournamentImport {
                input: tournament_input(game(&store).await),
                status: TournamentStatus::Draft,
                rules: vec![rule(1.0)],
            },
        ])
        .await;
    assert!(stray.is_err());
    assert_eq!(
        store
            .list_tournaments(Some(game_id), None, false, 100, 0)
            .await
            .unwrap()
            .len(),
        before
    );

    // Les inscrits se remplacent d'un bloc.
    let participant = |user_id: Uuid, status: ParticipantStatus| ParticipantImport {
        user_id: Some(user_id),
        tournament_team_id: None,
        responses: no_responses(),
        status,
        registered_at: Some("2026-11-02T08:00:00.000000Z".into()),
    };
    store
        .add_participant(ParticipantInput {
            tournament_id: first.id,
            user_id: Some(alice),
            tournament_team_id: None,
            responses: no_responses(),
        })
        .await
        .unwrap();
    store
        .replace_participants(
            first.id,
            vec![
                participant(bob, ParticipantStatus::CheckedIn),
                ParticipantImport {
                    registered_at: Some("2026-11-03T08:00:00.000000Z".into()),
                    ..participant(alice, ParticipantStatus::Registered)
                },
            ],
        )
        .await
        .unwrap();
    let listed = store.list_participants(first.id, 10, 0).await.unwrap();
    assert_eq!(listed.len(), 2);
    assert_eq!(listed[0].user_id, Some(bob));
    assert_eq!(listed[0].registered_at, "2026-11-02T08:00:00.000000Z");
    assert_eq!(listed[0].status, ParticipantStatus::CheckedIn);
    // Un doublon fait échouer le remplacement, qui laisse l'existant intact.
    assert!(
        store
            .replace_participants(
                first.id,
                vec![
                    participant(bob, ParticipantStatus::Registered),
                    participant(bob, ParticipantStatus::Registered),
                ],
            )
            .await
            .is_err()
    );
    assert_eq!(
        store
            .list_participants(first.id, 10, 0)
            .await
            .unwrap()
            .len(),
        2
    );
}

fn tournament_input_named(game_id: Uuid, name: &str) -> TournamentInput {
    TournamentInput {
        name: name.to_string(),
        ..tournament_input(game_id)
    }
}

#[tokio::test]
#[ignore = "nécessite PostgreSQL migré (DATABASE_URL)"]
async fn step_tables_enforce_their_constraints() {
    let store = store().await;
    let url = std::env::var("DATABASE_URL").expect("DATABASE_URL");
    let pool = sqlx::PgPool::connect(&url).await.unwrap();
    let game_id = game(&store).await;
    let alice = user(&store, "alice").await;
    let first = store
        .create_tournament(tournament_input(game_id))
        .await
        .unwrap();
    let second = store
        .create_tournament(tournament_input(game_id))
        .await
        .unwrap();
    let participant = store
        .add_participant(ParticipantInput {
            tournament_id: first.id,
            user_id: Some(alice),
            tournament_team_id: None,
            responses: no_responses(),
        })
        .await
        .unwrap()
        .unwrap();

    let insert_step = |tournament: Uuid, position: i32, format: &str, groups: i32, advance: i32| {
        let pool = pool.clone();
        let format = format.to_string();
        async move {
            sqlx::query_scalar::<_, Uuid>(
                "INSERT INTO step (tournament_id, position, format, match_type, group_count, \
                 group_size, matches_per_group, advance_per_group) \
                 VALUES ($1, $2, $3, 'ffa', $4, 4, 3, $5) RETURNING id",
            )
            .bind(tournament)
            .bind(position)
            .bind(format)
            .bind(groups)
            .bind(advance)
            .fetch_one(&pool)
            .await
        }
    };

    let step = insert_step(first.id, 1, "pool", 2, 2).await.unwrap();
    // Position unique par tournoi, qualifiés au plus égaux à la taille du groupe, un seul groupe
    // hors `pool`, format connu.
    assert!(insert_step(first.id, 1, "pool", 2, 2).await.is_err());
    assert!(insert_step(first.id, 2, "pool", 2, 5).await.is_err());
    assert!(insert_step(first.id, 2, "swiss", 2, 2).await.is_err());
    assert!(insert_step(first.id, 2, "ladder", 1, 2).await.is_err());
    assert!(insert_step(first.id, 2, "swiss", 1, 2).await.is_ok());

    let group = sqlx::query_scalar::<_, Uuid>(
        "INSERT INTO step_group (step_id, index) VALUES ($1, 1) RETURNING id",
    )
    .bind(step)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert!(
        sqlx::query("INSERT INTO step_group (step_id, index) VALUES ($1, 1)")
            .bind(step)
            .execute(&pool)
            .await
            .is_err()
    );

    let enroll = |tournament: Uuid| {
        let pool = pool.clone();
        async move {
            sqlx::query(
                "INSERT INTO step_participant (step_id, tournament_id, participant_id, group_id) \
                 VALUES ($1, $2, $3, $4)",
            )
            .bind(step)
            .bind(tournament)
            .bind(participant.id)
            .bind(group)
            .execute(&pool)
            .await
        }
    };
    // L'inscrit doit appartenir au tournoi de l'étape.
    assert!(enroll(second.id).await.is_err());
    enroll(first.id).await.unwrap();
    assert!(enroll(first.id).await.is_err());
    let (points, status): (f64, String) =
        sqlx::query_as("SELECT points::float8, status FROM step_participant WHERE step_id = $1")
            .bind(step)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!((points, status.as_str()), (0.0, "in"));
    assert!(
        sqlx::query("UPDATE step_participant SET final_rank = 0")
            .execute(&pool)
            .await
            .is_err()
    );

    // Supprimer le tournoi emporte ses étapes.
    sqlx::query("DELETE FROM tournaments WHERE id = $1")
        .bind(first.id)
        .execute(&pool)
        .await
        .unwrap();
    let left: i64 = sqlx::query_scalar("SELECT count(*) FROM step WHERE id = $1")
        .bind(step)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(left, 0);
}

fn step_definition(
    position: i32,
    group_count: i32,
    group_size: i32,
    advance: i32,
) -> StepDefinition {
    StepDefinition {
        position,
        format: StepFormat::Pool,
        match_type: MatchType::Ffa,
        group_count,
        group_size,
        matches_per_group: 3,
        advance_per_group: advance,
        tiebreak: serde_json::json!(["wins"]),
        rules: Default::default(),
    }
}

#[tokio::test]
#[ignore = "nécessite PostgreSQL migré (DATABASE_URL)"]
async fn steps_start_close_and_open_the_next_one_atomically() {
    let store = store().await;
    let game_id = game(&store).await;
    let tournament = store
        .create_tournament(TournamentInput {
            max_participants: 4,
            ..tournament_input(game_id)
        })
        .await
        .unwrap();
    let mut players = Vec::new();
    for name in ["a", "b", "c", "d"] {
        let user_id = user(&store, name).await;
        let participant = store
            .add_participant(ParticipantInput {
                tournament_id: tournament.id,
                user_id: Some(user_id),
                tournament_team_id: None,
                responses: no_responses(),
            })
            .await
            .unwrap();
        players.push(participant.unwrap().id);
    }

    let create = |input: StepDefinition| {
        store.create_step(StepInput {
            tournament_id: tournament.id,
            definition: input,
        })
    };
    let first = create(step_definition(1, 1, 4, 2)).await.unwrap().unwrap();
    let last = create(step_definition(2, 1, 2, 1)).await.unwrap().unwrap();
    assert_eq!(first.status, StepStatus::Pending);
    assert_eq!(first.tiebreak, serde_json::json!(["wins"]));
    assert!(matches!(
        create(step_definition(1, 1, 4, 2)).await,
        Err(StoreError::StepPositionTaken)
    ));
    assert!(
        store
            .create_step(StepInput {
                tournament_id: Uuid::new_v4(),
                definition: step_definition(1, 1, 4, 2),
            })
            .await
            .unwrap()
            .is_none()
    );
    let listed = store.list_steps(tournament.id).await.unwrap();
    assert_eq!(
        listed.iter().map(|s| s.position).collect::<Vec<_>>(),
        [1, 2]
    );
    let replaced = store
        .replace_step(last.id, step_definition(2, 1, 3, 1))
        .await
        .unwrap()
        .unwrap();
    assert_eq!(replaced.group_size, 3);
    assert!(matches!(
        store
            .replace_step(last.id, step_definition(1, 1, 3, 1))
            .await,
        Err(StoreError::StepPositionTaken)
    ));

    // Lancement : groupes et participants créés avec l'étape, une seule fois.
    let started = store
        .start_step(StepStart {
            step_id: first.id,
            groups: vec![players.clone()],
            seeds: Vec::new(),
        })
        .await
        .unwrap()
        .unwrap();
    assert_eq!(started.status, StepStatus::Ongoing);
    assert!(matches!(
        store
            .start_step(StepStart {
                step_id: first.id,
                groups: vec![players.clone()],
                seeds: Vec::new(),
            })
            .await,
        Err(StoreError::StepState)
    ));
    assert!(
        store
            .start_step(StepStart {
                step_id: Uuid::new_v4(),
                groups: vec![],
                seeds: Vec::new(),
            })
            .await
            .unwrap()
            .is_none()
    );
    let groups = store.list_step_groups(first.id).await.unwrap();
    assert_eq!(groups.len(), 1);
    assert_eq!(groups[0].index, 1);
    let members = store.list_step_participants(first.id).await.unwrap();
    assert_eq!(members.len(), 4);
    assert!(
        members
            .iter()
            .all(|m| m.points == 0.0 && m.final_rank.is_none())
    );

    assert!(
        store
            .set_step_points(first.id, players[0], 12.5)
            .await
            .unwrap()
    );
    assert!(
        !store
            .set_step_points(first.id, Uuid::new_v4(), 1.0)
            .await
            .unwrap()
    );
    assert_eq!(
        store
            .participant_points(tournament.id)
            .await
            .unwrap()
            .get(&players[0]),
        Some(&12.5)
    );

    // Clôture : l'étape suivante s'ouvre avec les deux qualifiés, dans la même transaction.
    let outcomes: Vec<StepOutcome> = players
        .iter()
        .zip(1..)
        .map(|(id, rank)| StepOutcome {
            participant_id: *id,
            final_rank: rank,
            status: if rank <= 2 {
                StepParticipantStatus::Qualified
            } else {
                StepParticipantStatus::Eliminated
            },
        })
        .collect();
    // Un inscrit étranger au tournoi fait échouer l'ouverture : rien ne change.
    assert!(
        store
            .close_step(StepClosing {
                expected_competition_revision: None,
                step_id: first.id,
                outcomes: outcomes.clone(),
                next: Some(StepStart {
                    step_id: last.id,
                    groups: vec![vec![Uuid::new_v4()]],
                    seeds: Vec::new(),
                }),
            })
            .await
            .is_err()
    );
    assert_eq!(
        store.find_step(first.id).await.unwrap().unwrap().status,
        StepStatus::Ongoing
    );
    assert!(store.list_step_groups(last.id).await.unwrap().is_empty());

    let finished = store
        .close_step(StepClosing {
            expected_competition_revision: None,
            step_id: first.id,
            outcomes,
            next: Some(StepStart {
                step_id: last.id,
                groups: vec![vec![players[0], players[1]]],
                seeds: Vec::new(),
            }),
        })
        .await
        .unwrap()
        .unwrap();
    assert_eq!(finished.status, StepStatus::Finished);
    assert_eq!(
        store.find_step(last.id).await.unwrap().unwrap().status,
        StepStatus::Ongoing
    );
    let members = store.list_step_participants(first.id).await.unwrap();
    assert_eq!(
        members
            .iter()
            .filter(|m| m.status == StepParticipantStatus::Qualified)
            .count(),
        2
    );
    assert!(members.iter().all(|m| m.final_rank.is_some()));
    assert_eq!(
        store.list_step_participants(last.id).await.unwrap().len(),
        2
    );
    assert!(matches!(
        store
            .close_step(StepClosing {
                expected_competition_revision: None,
                step_id: first.id,
                outcomes: vec![],
                next: None,
            })
            .await,
        Err(StoreError::StepState)
    ));

    // Retirer un inscrit retire sa participation aux étapes ; supprimer une étape, ses groupes.
    assert!(
        store
            .delete_participant(players[3])
            .await
            .unwrap()
            .is_some()
    );
    assert_eq!(
        store.list_step_participants(first.id).await.unwrap().len(),
        3
    );
    assert!(store.delete_step(last.id).await.unwrap());
    assert!(!store.delete_step(last.id).await.unwrap());
    assert!(
        store
            .list_step_participants(last.id)
            .await
            .unwrap()
            .is_empty()
    );
    assert!(store.delete_tournament(tournament.id).await.unwrap());
    assert!(store.find_step(first.id).await.unwrap().is_none());
}

#[tokio::test]
#[ignore = "nécessite PostgreSQL migré (DATABASE_URL)"]
async fn steps_export_and_reimport_into_another_tournament() {
    let store = Arc::new(store().await);
    let game_id = game(&store).await;
    let new_tournament = || {
        store.create_tournament(TournamentInput {
            max_participants: 4,
            ..tournament_input(game_id)
        })
    };
    let (source, copy) = (
        new_tournament().await.unwrap(),
        new_tournament().await.unwrap(),
    );
    let mut users = Vec::new();
    for name in ["a", "b", "c", "d"] {
        users.push(user(&store, name).await);
    }
    let enroll = |tournament: Uuid, user_id: Uuid| {
        let store = store.clone();
        async move {
            store
                .add_participant(ParticipantInput {
                    tournament_id: tournament,
                    user_id: Some(user_id),
                    tournament_team_id: None,
                    responses: no_responses(),
                })
                .await
                .unwrap()
                .unwrap()
                .id
        }
    };
    let mut players = Vec::new();
    for user_id in &users {
        players.push(enroll(source.id, *user_id).await);
        enroll(copy.id, *user_id).await;
    }
    let create = |position: i32, size: i32, advance: i32| {
        store.create_step(StepInput {
            tournament_id: source.id,
            definition: step_definition(position, 1, size, advance),
        })
    };
    let first = create(1, 4, 2).await.unwrap().unwrap();
    let last = create(2, 2, 1).await.unwrap().unwrap();
    store
        .start_step(StepStart {
            step_id: first.id,
            groups: vec![players.clone()],
            seeds: Vec::new(),
        })
        .await
        .unwrap();
    for (player, points) in players.iter().zip([9.0, 7.5, 4.0, 1.0]) {
        store
            .set_step_points(first.id, *player, points)
            .await
            .unwrap();
    }
    let outcomes = players
        .iter()
        .zip(1..)
        .map(|(id, rank)| StepOutcome {
            participant_id: *id,
            final_rank: rank,
            status: if rank <= 2 {
                StepParticipantStatus::Qualified
            } else {
                StepParticipantStatus::Eliminated
            },
        })
        .collect();
    store
        .close_step(StepClosing {
            expected_competition_revision: None,
            step_id: first.id,
            outcomes,
            next: Some(StepStart {
                step_id: last.id,
                groups: vec![vec![players[0], players[1]]],
                seeds: Vec::new(),
            }),
        })
        .await
        .unwrap();

    // Deux matchs dans la finale : un terminé, un qui attend ses participants.
    let group = store.list_step_groups(last.id).await.unwrap()[0].id;
    let created = |round: i32, participants: Vec<Uuid>| {
        store.create_match(MatchInput {
            game_id,
            step_id: last.id,
            group_id: group,
            round: Some(round),
            bracket: None,
            next_match_id: None,
            best_of: 1,
            scheduled_at: Some("2026-11-14T18:00:00.000000Z".to_string()),
            participants,
        })
    };
    let played = created(1, vec![players[0], players[1]]).await.unwrap();
    created(2, vec![players[1]]).await.unwrap();
    store
        .finish_match(MatchFinish {
            match_id: played.id,
            scores: vec![
                MatchScore {
                    participant_id: players[0],
                    stats: serde_json::json!({}),
                    points: 2.5,
                    rank: Some(1),
                    result: Some(MatchResult::Win),
                    games_won: None,
                    slot: None,
                },
                MatchScore {
                    participant_id: players[1],
                    stats: serde_json::json!({}),
                    points: 1.0,
                    rank: Some(2),
                    result: Some(MatchResult::Loss),
                    games_won: None,
                    slot: None,
                },
            ],
            placements: Vec::new(),
            cancel: Vec::new(),
            game: None,
        })
        .await
        .unwrap();

    let steps = StoreSteps::new(store.clone());
    let exported = steps.export_in(source.id, &[]).await.unwrap();
    assert_eq!(exported.len(), 2);
    let items: Vec<serde_json::Value> = exported.iter().map(|(_, item)| item.clone()).collect();
    assert_eq!(items[0]["status"], "finished");
    assert_eq!(items[1]["status"], "ongoing");
    let matches = items[1]["matches"].as_array().unwrap();
    assert_eq!(matches.len(), 2);
    assert_eq!(matches[0]["status"], "finished");
    assert_eq!(matches[0]["participants"][0]["points"], 2.5);
    assert_eq!(matches[1]["status"], "scheduled");

    let mut scope = FileScope::default();
    for user_id in &users {
        let profile = store.find_profile(*user_id).await.unwrap().unwrap();
        scope.users.insert(profile.username.to_lowercase());
    }
    assert_eq!(
        steps.validate_in(game_id, &items, &scope).await.unwrap(),
        None
    );
    steps.import_in(copy.id, items.clone(), &[]).await.unwrap();
    let again: Vec<serde_json::Value> = steps
        .export_in(copy.id, &[])
        .await
        .unwrap()
        .into_iter()
        .map(|(_, item)| item)
        .collect();
    assert_eq!(again, items);

    // Réimporter remplace aussi les matchs de l'étape.
    let copied_last = store.list_steps(copy.id).await.unwrap()[1].id;
    assert_eq!(
        store
            .list_matches(copied_last, None, None)
            .await
            .unwrap()
            .len(),
        2
    );
    steps.import_in(copy.id, items.clone(), &[]).await.unwrap();
    let copied_last = store.list_steps(copy.id).await.unwrap()[1].id;
    assert_eq!(
        store
            .list_matches(copied_last, None, None)
            .await
            .unwrap()
            .len(),
        2
    );

    // Réimporter remplace : les étapes de la copie repartent du fichier.
    steps
        .import_in(copy.id, vec![items[0].clone()], &[])
        .await
        .unwrap();
    assert_eq!(store.list_steps(copy.id).await.unwrap().len(), 1);
    let totals = store.participant_points(copy.id).await.unwrap();
    assert_eq!(totals.values().copied().fold(0.0, f64::max), 9.0);
}

#[tokio::test]
#[ignore = "nécessite PostgreSQL migré (DATABASE_URL)"]
async fn match_tables_enforce_their_constraints() {
    let store = store().await;
    let url = std::env::var("DATABASE_URL").expect("DATABASE_URL");
    let pool = sqlx::PgPool::connect(&url).await.unwrap();
    let game_id = game(&store).await;
    let alice = user(&store, "alice").await;
    let tournament = store
        .create_tournament(tournament_input(game_id))
        .await
        .unwrap();
    let other = store
        .create_tournament(tournament_input(game_id))
        .await
        .unwrap();
    let participant = store
        .add_participant(ParticipantInput {
            tournament_id: tournament.id,
            user_id: Some(alice),
            tournament_team_id: None,
            responses: no_responses(),
        })
        .await
        .unwrap()
        .unwrap();
    let step = |tournament: Uuid| {
        let pool = pool.clone();
        async move {
            sqlx::query_scalar::<_, Uuid>(
                "INSERT INTO step (tournament_id, position, format, match_type, group_count, \
                 group_size, matches_per_group, advance_per_group) \
                 VALUES ($1, 1, 'pool', 'ffa', 1, 4, 3, 2) RETURNING id",
            )
            .bind(tournament)
            .fetch_one(&pool)
            .await
            .unwrap()
        }
    };
    let step_id = step(tournament.id).await;
    let other_step = step(other.id).await;
    let group = |step: Uuid| {
        let pool = pool.clone();
        async move {
            sqlx::query_scalar::<_, Uuid>(
                "INSERT INTO step_group (step_id, index) VALUES ($1, 1) RETURNING id",
            )
            .bind(step)
            .fetch_one(&pool)
            .await
            .unwrap()
        }
    };
    let group_id = group(step_id).await;

    let insert = |step: Option<Uuid>, group: Option<Uuid>, bracket: Option<&str>, status: &str| {
        let pool = pool.clone();
        let bracket = bracket.map(str::to_string);
        let status = status.to_string();
        async move {
            sqlx::query_scalar::<_, Uuid>(
                "INSERT INTO match (game_id, step_id, group_id, round, bracket, status) \
                 VALUES ($1, $2, $3, 1, $4, $5) RETURNING id",
            )
            .bind(game_id)
            .bind(step)
            .bind(group)
            .bind(bracket)
            .bind(status)
            .fetch_one(&pool)
            .await
        }
    };
    let match_id = insert(Some(step_id), Some(group_id), Some("winners"), "scheduled")
        .await
        .unwrap();
    // Un match appartient toujours à une étape (donc à un tournoi) ; le groupe est celui de
    // l'étape ; tableau et statut connus.
    assert!(insert(None, None, None, "scheduled").await.is_err());
    assert!(
        insert(None, Some(group_id), None, "scheduled")
            .await
            .is_err()
    );
    assert!(
        insert(None, None, Some("winners"), "scheduled")
            .await
            .is_err()
    );
    assert!(
        insert(Some(other_step), Some(group_id), None, "scheduled")
            .await
            .is_err()
    );
    assert!(
        insert(Some(step_id), Some(group_id), Some("upper"), "scheduled")
            .await
            .is_err()
    );
    assert!(
        insert(Some(step_id), Some(group_id), None, "postponed")
            .await
            .is_err()
    );

    // Le vainqueur va dans un autre match, jamais dans le même ; supprimer le suivant détache.
    let next = insert(Some(step_id), Some(group_id), Some("winners"), "scheduled")
        .await
        .unwrap();
    assert!(
        sqlx::query("UPDATE match SET next_match_id = id WHERE id = $1")
            .bind(match_id)
            .execute(&pool)
            .await
            .is_err()
    );
    sqlx::query("UPDATE match SET next_match_id = $2 WHERE id = $1")
        .bind(match_id)
        .bind(next)
        .execute(&pool)
        .await
        .unwrap();
    assert!(
        sqlx::query(
            "UPDATE match SET started_at = now(), ended_at = now() - interval '1 hour' WHERE id = $1"
        )
        .bind(match_id)
        .execute(&pool)
            .await
            .is_err()
    );

    let enroll = |match_id: Uuid| {
        let pool = pool.clone();
        async move {
            sqlx::query("INSERT INTO match_participant (match_id, participant_id) VALUES ($1, $2)")
                .bind(match_id)
                .bind(participant.id)
                .execute(&pool)
                .await
        }
    };
    enroll(match_id).await.unwrap();
    assert!(enroll(match_id).await.is_err());
    let (stats, points): (serde_json::Value, f64) =
        sqlx::query_as("SELECT stats, points::float8 FROM match_participant WHERE match_id = $1")
            .bind(match_id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!((stats, points), (serde_json::json!({}), 0.0));
    for bad in [
        "UPDATE match_participant SET stats = '[1]'::jsonb WHERE match_id = $1",
        "UPDATE match_participant SET rank = 0 WHERE match_id = $1",
        "UPDATE match_participant SET result = 'forfeit' WHERE match_id = $1",
    ] {
        let attempt = sqlx::query(bad).bind(match_id).execute(&pool).await;
        assert!(attempt.is_err(), "{bad}");
    }
    sqlx::query(
        "UPDATE match_participant SET stats = '{\"placement\": 2, \"kills\": 7}', \
         rank = 2, result = 'loss' WHERE match_id = $1",
    )
    .bind(match_id)
    .execute(&pool)
    .await
    .unwrap();

    // Séries et parties : best_of vaut 1 par défaut, 1, 3 ou 5 ; une partie par numéro, de 1 à 5.
    let best_of: i32 = sqlx::query_scalar("SELECT best_of FROM match WHERE id = $1")
        .bind(match_id)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(best_of, 1);
    for bad in [0, 2, 4, 7] {
        let attempt = sqlx::query("UPDATE match SET best_of = $2 WHERE id = $1")
            .bind(match_id)
            .bind(bad)
            .execute(&pool)
            .await;
        assert!(attempt.is_err(), "best_of {bad}");
    }
    let game = |number: i32, status: &str, attributes: &str| {
        let pool = pool.clone();
        let (status, attributes) = (status.to_string(), attributes.to_string());
        async move {
            sqlx::query_scalar::<_, Uuid>(
                "INSERT INTO match_game (match_id, number, status, attributes) \
                 VALUES ($1, $2, $3, $4::jsonb) RETURNING id",
            )
            .bind(match_id)
            .bind(number)
            .bind(status)
            .bind(attributes)
            .fetch_one(&pool)
            .await
        }
    };
    let game_id_row = game(1, "ongoing", "{}").await.unwrap();
    assert!(game(1, "ongoing", "{}").await.is_err(), "numéro déjà pris");
    assert!(game(0, "ongoing", "{}").await.is_err());
    assert!(game(6, "ongoing", "{}").await.is_err());
    assert!(game(2, "postponed", "{}").await.is_err());
    assert!(game(2, "ongoing", "[1]").await.is_err());
    game(2, "finished", "{\"map\": \"bind\"}").await.unwrap();
    let in_game = |points: &'static str| {
        let pool = pool.clone();
        async move {
            sqlx::query(sqlx::AssertSqlSafe(format!(
                "INSERT INTO match_game_participant (game_id, participant_id) VALUES ($1, $2); {points}"
            )))
            .bind(game_id_row)
            .bind(participant.id)
            .execute(&pool)
            .await
        }
    };
    in_game("").await.unwrap();
    assert!(in_game("").await.is_err(), "un participant par partie");
    for bad in [
        "UPDATE match_game_participant SET stats = '[1]'::jsonb WHERE game_id = $1",
        "UPDATE match_game_participant SET rank = 0 WHERE game_id = $1",
        "UPDATE match_game_participant SET result = 'forfeit' WHERE game_id = $1",
    ] {
        let attempt = sqlx::query(bad).bind(game_id_row).execute(&pool).await;
        assert!(attempt.is_err(), "{bad}");
    }

    sqlx::query("DELETE FROM match WHERE id = $1")
        .bind(next)
        .execute(&pool)
        .await
        .unwrap();
    let detached: Option<Uuid> =
        sqlx::query_scalar("SELECT next_match_id FROM match WHERE id = $1")
            .bind(match_id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(detached, None);

    // Supprimer le tournoi emporte ses étapes, leurs matchs et leurs participants.
    sqlx::query("DELETE FROM tournaments WHERE id = $1")
        .bind(tournament.id)
        .execute(&pool)
        .await
        .unwrap();
    let left: i64 = sqlx::query_scalar(
        "SELECT (SELECT count(*) FROM match WHERE id = $1) \
         + (SELECT count(*) FROM match_participant WHERE match_id = $1) \
         + (SELECT count(*) FROM match_game WHERE match_id = $1) \
         + (SELECT count(*) FROM match_game_participant WHERE game_id = $2)",
    )
    .bind(match_id)
    .bind(game_id_row)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(left, 0);
}

#[tokio::test]
#[ignore = "nécessite PostgreSQL migré (DATABASE_URL)"]
async fn matches_are_stored_scored_and_finished_atomically() {
    let store = store().await;
    let game_id = game(&store).await;
    let tournament = store
        .create_tournament(TournamentInput {
            max_participants: 4,
            ..tournament_input(game_id)
        })
        .await
        .unwrap();
    let mut players = Vec::new();
    for name in ["a", "b", "c", "d"] {
        let user_id = user(&store, name).await;
        let participant = store
            .add_participant(ParticipantInput {
                tournament_id: tournament.id,
                user_id: Some(user_id),
                tournament_team_id: None,
                responses: no_responses(),
            })
            .await
            .unwrap();
        players.push(participant.unwrap().id);
    }
    let step = store
        .create_step(StepInput {
            tournament_id: tournament.id,
            definition: StepDefinition {
                format: StepFormat::SingleElim,
                match_type: MatchType::Duel,
                ..step_definition(1, 1, 4, 1)
            },
        })
        .await
        .unwrap()
        .unwrap();
    store
        .start_step(StepStart {
            step_id: step.id,
            groups: vec![players.clone()],
            seeds: Vec::new(),
        })
        .await
        .unwrap();
    let group = store.list_step_groups(step.id).await.unwrap()[0].id;
    let input = |round: i32, next: Option<Uuid>, participants: Vec<Uuid>| MatchInput {
        game_id,
        step_id: step.id,
        group_id: group,
        round: Some(round),
        bracket: None,
        next_match_id: next,
        best_of: 1,
        scheduled_at: Some("2026-11-14T18:00:00.000000Z".to_string()),
        participants,
    };

    let last = store.create_match(input(2, None, vec![])).await.unwrap();
    let semi = store
        .create_match(input(1, Some(last.id), vec![players[0], players[1]]))
        .await
        .unwrap();
    assert_eq!(semi.status, MatchStatus::Scheduled);
    assert_eq!(semi.step_id, step.id);
    assert_eq!(
        semi.scheduled_at.as_deref(),
        Some("2026-11-14T18:00:00.000000Z")
    );
    let listed = store.list_matches(step.id, None, None).await.unwrap();
    assert_eq!(
        listed.iter().map(|m| m.round).collect::<Vec<_>>(),
        [Some(1), Some(2)]
    );
    assert_eq!(
        store
            .list_matches(step.id, Some(group), Some(MatchStatus::Finished))
            .await
            .unwrap(),
        []
    );
    assert_eq!(store.find_match(semi.id).await.unwrap(), Some(semi.clone()));

    // Modification partielle : `Some(None)` efface, les participants gardent leurs résultats.
    let updated = store
        .update_match(
            semi.id,
            MatchUpdate {
                round: Some(None),
                bracket: Some(Some(Bracket::Winners)),
                scheduled_at: Some(None),
                participants: Some(vec![players[0], players[2]]),
                ..MatchUpdate::default()
            },
        )
        .await
        .unwrap()
        .unwrap();
    assert_eq!(
        (updated.round, updated.bracket, updated.scheduled_at),
        (None, Some(Bracket::Winners), None)
    );
    assert_eq!(updated.next_match_id, Some(last.id));
    store
        .update_match(
            semi.id,
            MatchUpdate {
                round: Some(Some(1)),
                participants: Some(vec![players[0], players[1]]),
                ..MatchUpdate::default()
            },
        )
        .await
        .unwrap();
    let members = store.list_step_match_participants(step.id).await.unwrap();
    let in_semi: Vec<Uuid> = members
        .iter()
        .filter(|p| p.match_id == semi.id)
        .map(|p| p.participant_id)
        .collect();
    assert_eq!(in_semi.len(), 2);
    assert!(in_semi.contains(&players[0]) && in_semi.contains(&players[1]));
    assert!(
        store
            .update_match(Uuid::new_v4(), MatchUpdate::default())
            .await
            .unwrap()
            .is_none()
    );

    // Résultats : statistiques jsonb, points décimaux, rang et résultat.
    let score = |participant_id: Uuid, kills: u32, points: f64, rank: i32, result| MatchScore {
        participant_id,
        stats: serde_json::json!({ "kills": kills }),
        points,
        rank: Some(rank),
        result: Some(result),
        games_won: None,
        slot: None,
    };
    let scores = vec![
        score(players[0], 3, 4.5, 1, MatchResult::Win),
        score(players[1], 1, 1.5, 2, MatchResult::Loss),
    ];
    assert!(
        store
            .save_match_scores(semi.id, scores.clone())
            .await
            .unwrap()
    );
    assert!(
        !store
            .save_match_scores(Uuid::new_v4(), scores.clone())
            .await
            .unwrap()
    );
    let saved = store.list_step_match_participants(step.id).await.unwrap();
    let winner = saved
        .iter()
        .find(|p| p.participant_id == players[0] && p.match_id == semi.id)
        .unwrap();
    assert_eq!(winner.stats, serde_json::json!({ "kills": 3 }));
    assert_eq!((winner.points, winner.rank), (4.5, Some(1)));
    assert_eq!(winner.result, Some(MatchResult::Win));

    let ongoing = store
        .set_match_status(semi.id, MatchStatus::Ongoing)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(ongoing.status, MatchStatus::Ongoing);
    assert!(ongoing.started_at.is_some());
    assert!(
        store
            .set_match_status(Uuid::new_v4(), MatchStatus::Ongoing)
            .await
            .unwrap()
            .is_none()
    );

    // Clôture : résultats, vainqueur dans le match suivant et points de l'étape, ensemble.
    let finished = store
        .finish_match(MatchFinish {
            match_id: semi.id,
            scores,
            placements: vec![Placement {
                match_id: last.id,
                participant_id: players[0],
                slot: None,
            }],
            cancel: Vec::new(),
            game: None,
        })
        .await
        .unwrap()
        .unwrap();
    assert_eq!(finished.status, MatchStatus::Finished);
    assert!(finished.ended_at.is_some());
    let in_last: Vec<Uuid> = store
        .list_step_match_participants(step.id)
        .await
        .unwrap()
        .into_iter()
        .filter(|p| p.match_id == last.id)
        .map(|p| p.participant_id)
        .collect();
    assert_eq!(in_last, [players[0]]);
    let totals: Vec<f64> = store
        .list_step_participants(step.id)
        .await
        .unwrap()
        .into_iter()
        .filter(|m| m.participant_id == players[0] || m.participant_id == players[1])
        .map(|m| m.points)
        .collect();
    assert_eq!(totals.iter().sum::<f64>(), 6.0);
    for attempt in [
        store
            .finish_match(MatchFinish {
                match_id: semi.id,
                scores: vec![],
                placements: Vec::new(),
                cancel: Vec::new(),
                game: None,
            })
            .await
            .map(|_| ()),
        store
            .set_match_status(semi.id, MatchStatus::Cancelled)
            .await
            .map(|_| ()),
        store.save_match_scores(semi.id, vec![]).await.map(|_| ()),
    ] {
        assert!(matches!(attempt, Err(StoreError::MatchState)));
    }

    // Un match annulé garde sa date de fin ; supprimer le suivant détache le précédent.
    let cancelled = store
        .set_match_status(last.id, MatchStatus::Cancelled)
        .await
        .unwrap()
        .unwrap();
    assert!(cancelled.ended_at.is_some());
    assert!(store.delete_match(last.id).await.unwrap());
    assert!(!store.delete_match(last.id).await.unwrap());
    assert_eq!(
        store
            .find_match(semi.id)
            .await
            .unwrap()
            .unwrap()
            .next_match_id,
        None
    );

    // Retirer un inscrit retire sa participation aux matchs, pas les matchs.
    assert!(
        store
            .delete_participant(players[0])
            .await
            .unwrap()
            .is_some()
    );
    assert!(store.find_match(semi.id).await.unwrap().is_some());
    let remaining = store.list_step_match_participants(step.id).await.unwrap();
    assert!(remaining.iter().all(|p| p.participant_id != players[0]));

    // Supprimer le tournoi emporte ses étapes, leurs matchs et leurs participants.
    assert!(store.delete_tournament(tournament.id).await.unwrap());
    assert_eq!(store.find_match(semi.id).await.unwrap(), None);
    assert!(
        store
            .list_step_match_participants(step.id)
            .await
            .unwrap()
            .is_empty()
    );
}

#[tokio::test]
#[ignore = "nécessite PostgreSQL migré (DATABASE_URL)"]
async fn emails_are_unique_and_found() {
    let store = store().await;
    let email = format!("{}@example.com", unique("mail"));
    let user = store
        .create_user(&unique("mail"), Some(&email), "hash")
        .await
        .unwrap();
    assert_eq!(user.email.as_deref(), Some(email.as_str()));
    assert!(matches!(
        store
            .create_user(&unique("mail"), Some(&email), "hash")
            .await,
        Err(StoreError::EmailTaken)
    ));
    store
        .create_user(&unique("none"), None, "hash")
        .await
        .unwrap();
    store
        .create_user(&unique("none"), None, "hash")
        .await
        .unwrap();

    assert_eq!(
        store.find_user_by_email(&email).await.unwrap().unwrap().id,
        user.id
    );
    assert!(
        store
            .find_user_by_email("unknown@example.com")
            .await
            .unwrap()
            .is_none()
    );

    let other = store
        .create_user(&unique("mail"), None, "hash")
        .await
        .unwrap();
    let taken = store
        .update_user(
            other.id,
            UserUpdate {
                email: Some(email),
                ..UserUpdate::default()
            },
        )
        .await;
    assert!(matches!(taken, Err(StoreError::EmailTaken)));
}

#[tokio::test]
#[ignore = "nécessite PostgreSQL migré (DATABASE_URL)"]
async fn password_reset_tokens_work_once_and_end_sessions() {
    let store = store().await;
    let user = store
        .create_user(&unique("reset"), None, "old")
        .await
        .unwrap();
    let ttl = Duration::from_secs(60);
    let hash_a = format!("{:0>64}", unique("tok-a"));
    let hash_b = format!("{:0>64}", unique("tok-b"));
    let session = format!("{:0>64}", unique("rt"));
    store
        .insert_refresh_token(user.id, &session, ttl)
        .await
        .unwrap();

    store
        .insert_password_reset_token(user.id, None, &hash_a, ttl)
        .await
        .unwrap();
    store
        .insert_password_reset_token(user.id, None, &hash_b, ttl)
        .await
        .unwrap();
    assert!(
        !store
            .consume_password_reset_token(&hash_a, "unused")
            .await
            .unwrap()
    );
    assert!(
        store
            .consume_password_reset_token(&hash_b, "new")
            .await
            .unwrap()
    );
    assert!(
        !store
            .consume_password_reset_token(&hash_b, "reused")
            .await
            .unwrap()
    );
    assert_eq!(
        store
            .find_user_by_id(user.id)
            .await
            .unwrap()
            .unwrap()
            .password_hash,
        "new"
    );
    assert!(
        !store
            .rotate_refresh_token(
                user.id,
                &session,
                &format!("{:0>64}", unique("new-rt")),
                ttl,
            )
            .await
            .unwrap()
    );
}

#[tokio::test]
#[ignore = "nécessite PostgreSQL migré (DATABASE_URL)"]
async fn expired_password_reset_tokens_are_refused() {
    let store = store().await;
    let user = store
        .create_user(&unique("rexp"), None, "old")
        .await
        .unwrap();
    let hash = format!("{:0>64}", unique("exp"));
    store
        .insert_password_reset_token(user.id, None, &hash, Duration::from_millis(50))
        .await
        .unwrap();
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert!(
        !store
            .consume_password_reset_token(&hash, "new")
            .await
            .unwrap()
    );
    assert_eq!(
        store
            .find_user_by_id(user.id)
            .await
            .unwrap()
            .unwrap()
            .password_hash,
        "old"
    );
}

#[tokio::test]
#[ignore = "nécessite PostgreSQL migré (DATABASE_URL)"]
async fn generated_matches_persist_their_links_and_are_generated_once() {
    let store = store().await;
    let game_id = game(&store).await;
    let tournament = store
        .create_tournament(TournamentInput {
            max_participants: 4,
            ..tournament_input(game_id)
        })
        .await
        .unwrap();
    let mut players = Vec::new();
    for name in ["a", "b", "c", "d"] {
        let user_id = user(&store, name).await;
        let participant = store
            .add_participant(ParticipantInput {
                tournament_id: tournament.id,
                user_id: Some(user_id),
                tournament_team_id: None,
                responses: no_responses(),
            })
            .await
            .unwrap();
        players.push(participant.unwrap().id);
    }
    let step = store
        .create_step(StepInput {
            tournament_id: tournament.id,
            definition: StepDefinition {
                format: StepFormat::DoubleElim,
                match_type: MatchType::Duel,
                rules: api_public::store::StepRules {
                    best_of: 3,
                    ..Default::default()
                },
                ..step_definition(1, 1, 4, 1)
            },
        })
        .await
        .unwrap()
        .unwrap();
    assert_eq!(step.rules.best_of, 3, "les réglages sont conservés");
    // Les têtes de série sont enregistrées au lancement, dans l'ordre donné.
    let seeds = vec![players[2], players[0], players[3], players[1]];
    store
        .start_step(StepStart {
            step_id: step.id,
            groups: vec![seeds.clone()],
            seeds: seeds.clone(),
        })
        .await
        .unwrap();
    let seeded = store.list_step_participants(step.id).await.unwrap();
    for (index, id) in seeds.iter().enumerate() {
        let member = seeded.iter().find(|m| m.participant_id == *id).unwrap();
        assert_eq!(member.seed, Some(i32::try_from(index + 1).unwrap()));
    }
    let group = store.list_step_groups(step.id).await.unwrap()[0].id;

    // Une mini-génération : une demi-finale, ses deux destinations (vainqueur et perdant) et un
    // match exempt.
    let planned = |round: i32,
                   number: i32,
                   bracket: Option<Bracket>,
                   participants: Vec<(Uuid, Option<i32>)>,
                   next: Option<(usize, i32)>,
                   loser_next: Option<(usize, i32)>,
                   bye: Option<f64>| GeneratedMatch {
        group_id: group,
        round,
        number,
        bracket,
        best_of: 3,
        participants,
        next,
        loser_next,
        bye_points: bye,
    };
    let generation = |initial: bool, matches: Vec<GeneratedMatch>| Generation {
        step_id: step.id,
        game_id,
        matches,
        step_points: vec![(players[3], 3.0)],
        initial,
    };
    let batch = vec![
        planned(
            1,
            1,
            Some(Bracket::Winners),
            vec![(players[0], Some(1)), (players[1], Some(2))],
            Some((1, 1)),
            Some((2, 2)),
            None,
        ),
        planned(2, 1, Some(Bracket::Winners), vec![], None, None, None),
        planned(1, 1, Some(Bracket::Losers), vec![], None, None, None),
        planned(
            1,
            2,
            Some(Bracket::Winners),
            vec![(players[3], Some(1))],
            None,
            None,
            Some(3.0),
        ),
    ];
    // Deux générations concurrentes : une seule réussit, sans doublon.
    let (first, second) = tokio::join!(
        store.generate_matches(generation(true, batch.clone())),
        store.generate_matches(generation(true, batch.clone())),
    );
    let (created, refused) = match (first, second) {
        (Ok(created), Err(error)) | (Err(error), Ok(created)) => (created, error),
        other => panic!("une seule génération doit réussir : {other:?}"),
    };
    assert!(matches!(refused, StoreError::StepState), "{refused}");
    assert_eq!(created.len(), 4);
    assert_eq!(
        store.list_matches(step.id, None, None).await.unwrap().len(),
        4
    );

    let semi = &created[0];
    assert_eq!(semi.number, Some(1));
    assert_eq!(semi.best_of, 3);
    assert_eq!(semi.next_match_id, Some(created[1].id));
    assert_eq!(semi.next_slot, Some(1));
    assert_eq!(semi.loser_next_match_id, Some(created[2].id));
    assert_eq!(semi.loser_next_slot, Some(2));
    let bye = &created[3];
    assert_eq!(bye.status, MatchStatus::Finished);
    let members = store.list_step_match_participants(step.id).await.unwrap();
    let placed = members
        .iter()
        .find(|p| p.match_id == semi.id && p.participant_id == players[1]);
    assert_eq!(placed.unwrap().slot, Some(2));
    let exempt = members.iter().find(|p| p.match_id == bye.id).unwrap();
    assert_eq!((exempt.points, exempt.rank), (3.0, Some(1)));
    let totals = store.list_step_participants(step.id).await.unwrap();
    assert_eq!(
        totals
            .iter()
            .find(|m| m.participant_id == players[3])
            .unwrap()
            .points,
        3.0
    );

    // Ronde suivante : refusée si elle existe déjà, acceptée sinon.
    let again = vec![planned(
        1,
        1,
        Some(Bracket::Winners),
        vec![],
        None,
        None,
        None,
    )];
    assert!(matches!(
        store.generate_matches(generation(false, again)).await,
        Err(StoreError::StepState)
    ));
    let fresh = vec![planned(
        9,
        1,
        None,
        vec![(players[0], Some(1)), (players[1], Some(2))],
        None,
        None,
        None,
    )];
    assert_eq!(
        store
            .generate_matches(generation(false, fresh))
            .await
            .unwrap()
            .len(),
        1
    );

    // La clôture place le vainqueur et le perdant, et annule un match devenu inutile.
    store
        .finish_match(MatchFinish {
            match_id: semi.id,
            scores: vec![
                MatchScore {
                    participant_id: players[0],
                    stats: serde_json::json!({}),
                    points: 3.0,
                    rank: Some(1),
                    result: Some(MatchResult::Win),
                    games_won: Some(2),
                    slot: None,
                },
                MatchScore {
                    participant_id: players[1],
                    stats: serde_json::json!({}),
                    points: 0.0,
                    rank: Some(2),
                    result: Some(MatchResult::Loss),
                    games_won: Some(1),
                    slot: None,
                },
            ],
            placements: vec![
                Placement {
                    match_id: created[1].id,
                    participant_id: players[0],
                    slot: Some(1),
                },
                Placement {
                    match_id: created[2].id,
                    participant_id: players[1],
                    slot: Some(2),
                },
            ],
            cancel: vec![created[1].id],
            game: None,
        })
        .await
        .unwrap();
    let after = store.list_matches(step.id, None, None).await.unwrap();
    let cancelled = after.iter().find(|m| m.id == created[1].id).unwrap();
    assert_eq!(cancelled.status, MatchStatus::Cancelled);
    let members = store.list_step_match_participants(step.id).await.unwrap();
    let dropped = members
        .iter()
        .find(|p| p.match_id == created[2].id && p.participant_id == players[1])
        .unwrap();
    assert_eq!(dropped.slot, Some(2));
    let played = members
        .iter()
        .find(|p| p.match_id == semi.id && p.participant_id == players[0])
        .unwrap();
    assert_eq!(played.games_won, Some(2));

    // Supprimer un match ne laisse pas de lien vers lui.
    store.delete_match(created[2].id).await.unwrap();
    let relinked = store.find_match(semi.id).await.unwrap().unwrap();
    assert_eq!(relinked.loser_next_match_id, None);
}

#[tokio::test]
#[ignore = "nécessite PostgreSQL migré (DATABASE_URL)"]
async fn selection_stats_keep_their_options_per_game() {
    let store = store().await;
    let (first, second) = (game(&store).await, game(&store).await);
    let key = unique("map").replace('-', "_");
    let select = store
        .create_stat(StatInput {
            name: "Carte".into(),
            key: key.clone(),
            kind: StatType::Select,
            scope: StatScope::Match,
        })
        .await
        .unwrap();
    assert_eq!(
        (select.kind, select.scope),
        (StatType::Select, StatScope::Match)
    );
    let flat = store
        .create_stat(StatInput {
            name: "Kills".into(),
            key: unique("kills").replace('-', "_"),
            kind: StatType::Flat,
            scope: StatScope::Participant,
        })
        .await
        .unwrap();
    // La base refuse un MVP de portée participant et un numérique de portée match.
    for (kind, scope) in [
        (StatType::Mvp, StatScope::Participant),
        (StatType::Flat, StatScope::Match),
    ] {
        let refused = store
            .create_stat(StatInput {
                name: "Incohérente".into(),
                key: unique("bad").replace('-', "_"),
                kind,
                scope,
            })
            .await;
        assert!(refused.is_err(), "{kind:?} {scope:?}");
    }

    for game_id in [first, second] {
        assert!(store.link_stat(game_id, select.id).await.unwrap());
        assert!(store.link_stat(game_id, flat.id).await.unwrap());
    }
    let option = |key: &str, label: &str| StatOption {
        key: key.into(),
        label: label.into(),
    };
    assert!(
        store
            .set_stat_options(
                first,
                select.id,
                vec![option("ascent", "Ascent"), option("bind", "Bind")]
            )
            .await
            .unwrap()
    );
    assert!(
        store
            .set_stat_options(second, select.id, vec![option("lotus", "Lotus")])
            .await
            .unwrap()
    );
    // Seule une statistique `select` liée au jeu a des options.
    assert!(
        !store
            .set_stat_options(first, flat.id, vec![option("a", "A")])
            .await
            .unwrap()
    );
    assert!(
        !store
            .set_stat_options(first, Uuid::new_v4(), vec![])
            .await
            .unwrap()
    );
    let of = |stats: Vec<api_public::store::Stat>, id: Uuid| {
        stats.into_iter().find(|s| s.id == id).unwrap()
    };
    let stats = store.list_game_stats(first).await.unwrap().unwrap();
    assert_eq!(
        of(stats.clone(), select.id).options,
        [option("ascent", "Ascent"), option("bind", "Bind")]
    );
    assert!(of(stats, flat.id).options.is_empty());
    let other = store.list_game_stats(second).await.unwrap().unwrap();
    assert_eq!(of(other, select.id).options, [option("lotus", "Lotus")]);

    // Remplacer garde l'ordre donné ; une clé en double est refusée.
    assert!(
        store
            .set_stat_options(
                first,
                select.id,
                vec![option("bind", "Bind"), option("ascent", "A")]
            )
            .await
            .unwrap()
    );
    let stats = store.list_game_stats(first).await.unwrap().unwrap();
    assert_eq!(
        of(stats, select.id).options,
        [option("bind", "Bind"), option("ascent", "A")]
    );
    assert!(
        store
            .set_stat_options(first, select.id, vec![option("x", "X"), option("x", "Y")])
            .await
            .is_err()
    );
    // Délier la statistique du jeu retire ses options, pas celles de l'autre jeu.
    assert!(store.unlink_stat(first, select.id).await.unwrap());
    assert!(store.link_stat(first, select.id).await.unwrap());
    let stats = store.list_game_stats(first).await.unwrap().unwrap();
    assert!(of(stats, select.id).options.is_empty());
    let other = store.list_game_stats(second).await.unwrap().unwrap();
    assert_eq!(of(other, select.id).options.len(), 1);
    // Mise à jour de la portée d'un choix, et upsert.
    let updated = store
        .update_stat(
            select.id,
            StatUpdate {
                scope: Some(StatScope::Participant),
                ..StatUpdate::default()
            },
        )
        .await
        .unwrap()
        .unwrap();
    assert_eq!(updated.scope, StatScope::Participant);
    let upserted = store
        .upsert_stats(vec![StatInput {
            name: "Carte".into(),
            key,
            kind: StatType::Select,
            scope: StatScope::Match,
        }])
        .await
        .unwrap();
    assert!(!upserted[0].1);
    assert_eq!(upserted[0].0.scope, StatScope::Match);
}

#[tokio::test]
#[ignore = "nécessite PostgreSQL migré (DATABASE_URL)"]
async fn match_games_are_stored_finished_and_aggregated_atomically() {
    let store = store().await;
    let game_id = game(&store).await;
    let tournament = store
        .create_tournament(TournamentInput {
            max_participants: 2,
            ..tournament_input(game_id)
        })
        .await
        .unwrap();
    let mut players = Vec::new();
    for name in ["a", "b"] {
        let user_id = user(&store, name).await;
        let participant = store
            .add_participant(ParticipantInput {
                tournament_id: tournament.id,
                user_id: Some(user_id),
                tournament_team_id: None,
                responses: no_responses(),
            })
            .await
            .unwrap();
        players.push(participant.unwrap().id);
    }
    let step = store
        .create_step(StepInput {
            tournament_id: tournament.id,
            definition: StepDefinition {
                format: StepFormat::Pool,
                match_type: MatchType::Duel,
                ..step_definition(1, 1, 2, 1)
            },
        })
        .await
        .unwrap()
        .unwrap();
    store
        .start_step(StepStart {
            step_id: step.id,
            groups: vec![players.clone()],
            seeds: Vec::new(),
        })
        .await
        .unwrap();
    let group = store.list_step_groups(step.id).await.unwrap()[0].id;
    let created = store
        .create_match(MatchInput {
            game_id,
            step_id: step.id,
            group_id: group,
            round: Some(1),
            bracket: None,
            next_match_id: None,
            best_of: 3,
            scheduled_at: None,
            participants: players.clone(),
        })
        .await
        .unwrap();
    assert_eq!(created.best_of, 3);
    let score = |id: Uuid, kills: f64, rank: i32, result: MatchResult| MatchScore {
        participant_id: id,
        stats: serde_json::json!({ "kills": kills, "character": "jett" }),
        points: kills,
        rank: Some(rank),
        result: Some(result),
        games_won: None,
        slot: None,
    };

    // Partie 1 : numérotée, avec les participants du match ; le match démarre.
    let first = store
        .create_match_game(created.id, serde_json::json!({ "map": "ascent" }))
        .await
        .unwrap()
        .unwrap();
    assert_eq!((first.number, first.status), (1, MatchStatus::Ongoing));
    assert_eq!(first.participants.len(), 2);
    assert!(first.started_at.is_some());
    assert_eq!(
        store.find_match(created.id).await.unwrap().unwrap().status,
        MatchStatus::Ongoing
    );
    // Une seule partie ouverte à la fois.
    assert!(matches!(
        store
            .create_match_game(created.id, serde_json::json!({}))
            .await,
        Err(StoreError::MatchState)
    ));
    assert!(
        store
            .create_match_game(Uuid::new_v4(), serde_json::json!({}))
            .await
            .unwrap()
            .is_none()
    );
    let saved = store
        .save_game_scores(GameScores {
            game_id: first.id,
            attributes: Some(serde_json::json!({ "map": "bind" })),
            scores: vec![score(players[0], 5.0, 1, MatchResult::Win)],
        })
        .await
        .unwrap()
        .unwrap();
    assert_eq!(saved.attributes, serde_json::json!({ "map": "bind" }));
    let winner = saved
        .participants
        .iter()
        .find(|p| p.participant_id == players[0])
        .unwrap();
    assert_eq!((winner.points, winner.rank), (5.0, Some(1)));
    assert_eq!(winner.stats["character"], "jett");
    let finished = store
        .finish_game(GameFinish {
            game_id: first.id,
            scores: vec![
                score(players[0], 5.0, 1, MatchResult::Win),
                score(players[1], 2.0, 2, MatchResult::Loss),
            ],
        })
        .await
        .unwrap()
        .unwrap();
    assert_eq!(finished.status, MatchStatus::Finished);
    assert!(finished.ended_at.is_some());
    // Une partie terminée ne change plus et ne se supprime pas.
    for result in [
        store
            .save_game_scores(GameScores {
                game_id: first.id,
                attributes: None,
                scores: vec![],
            })
            .await
            .map(|_| ()),
        store.delete_match_game(first.id).await.map(|_| ()),
        store
            .finish_game(GameFinish {
                game_id: first.id,
                scores: vec![],
            })
            .await
            .map(|_| ()),
    ] {
        assert!(matches!(result, Err(StoreError::MatchState)));
    }

    // Partie 2 supprimée avant d'être jouée, puis refaite : le numéro est repris.
    let abandoned = store
        .create_match_game(created.id, serde_json::json!({}))
        .await
        .unwrap()
        .unwrap();
    assert_eq!(abandoned.number, 2);
    assert!(store.delete_match_game(abandoned.id).await.unwrap());
    assert!(!store.delete_match_game(abandoned.id).await.unwrap());
    let second = store
        .create_match_game(created.id, serde_json::json!({}))
        .await
        .unwrap()
        .unwrap();
    assert_eq!(second.number, 2);

    // La dernière partie et le match se terminent ensemble : tout ou rien.
    let totals = vec![
        score(players[0], 9.0, 1, MatchResult::Win),
        score(players[1], 3.0, 2, MatchResult::Loss),
    ];
    let closed = store
        .finish_match(MatchFinish {
            match_id: created.id,
            scores: totals.clone(),
            placements: Vec::new(),
            cancel: Vec::new(),
            game: Some(GameFinish {
                game_id: second.id,
                scores: totals.clone(),
            }),
        })
        .await
        .unwrap()
        .unwrap();
    assert_eq!(closed.status, MatchStatus::Finished);
    let games = store.list_match_games(created.id).await.unwrap();
    assert_eq!(games.iter().map(|g| g.number).collect::<Vec<_>>(), [1, 2]);
    assert!(games.iter().all(|g| g.status == MatchStatus::Finished));
    assert_eq!(store.list_step_match_games(step.id).await.unwrap(), games);
    let members = store.list_step_match_participants(step.id).await.unwrap();
    assert_eq!(
        members
            .iter()
            .find(|m| m.participant_id == players[0])
            .unwrap()
            .points,
        9.0
    );
    // Terminé : plus de partie.
    assert!(matches!(
        store
            .create_match_game(created.id, serde_json::json!({}))
            .await,
        Err(StoreError::MatchState)
    ));

    // Un match supprimé emporte ses parties ; le réimport les recrée avec leurs numéros.
    let imported = store
        .replace_step_matches(
            step.id,
            game_id,
            vec![api_public::store::MatchImport {
                schedule: None,
                group_id: Some(group),
                round: Some(1),
                bracket: None,
                next: None,
                next_slot: None,
                loser_next: None,
                loser_next_slot: None,
                number: None,
                best_of: 3,
                scheduled_at: None,
                started_at: Some("2026-11-14T18:00:00.000000Z".to_string()),
                ended_at: None,
                status: MatchStatus::Ongoing,
                participants: totals.clone(),
                games: vec![
                    GameImport {
                        status: MatchStatus::Finished,
                        attributes: serde_json::json!({ "map": "bind" }),
                        started_at: Some("2026-11-14T18:00:00.000000Z".to_string()),
                        ended_at: Some("2026-11-14T18:30:00.000000Z".to_string()),
                        participants: totals.clone(),
                    },
                    GameImport {
                        status: MatchStatus::Ongoing,
                        attributes: serde_json::json!({}),
                        started_at: None,
                        ended_at: None,
                        participants: vec![],
                    },
                ],
            }],
        )
        .await
        .unwrap();
    assert!(imported);
    assert!(store.list_match_games(created.id).await.unwrap().is_empty());
    let replaced = store.list_matches(step.id, None, None).await.unwrap();
    assert_eq!((replaced.len(), replaced[0].best_of), (1, 3));
    let games = store.list_match_games(replaced[0].id).await.unwrap();
    assert_eq!(games.iter().map(|g| g.number).collect::<Vec<_>>(), [1, 2]);
    assert_eq!(games[0].attributes, serde_json::json!({ "map": "bind" }));
    assert_eq!(
        games[0].ended_at.as_deref(),
        Some("2026-11-14T18:30:00.000000Z")
    );
    assert_eq!(games[0].participants.len(), 2);
    assert!(store.delete_match(replaced[0].id).await.unwrap());
    assert!(
        store
            .list_step_match_games(step.id)
            .await
            .unwrap()
            .is_empty()
    );
}

async fn pool() -> sqlx::PgPool {
    sqlx::PgPool::connect(&std::env::var("DATABASE_URL").expect("DATABASE_URL"))
        .await
        .unwrap()
}

fn invitation_input(
    kind: InvitationType,
    resource_id: Uuid,
    inviter_id: Uuid,
    recipient_id: Option<Uuid>,
) -> InvitationInput {
    InvitationInput {
        kind,
        resource_id,
        inviter_id,
        recipient_id,
        role: match kind {
            InvitationType::Tournament => None,
            _ => Some(TeamRole::Substitute),
        },
        token_hash: recipient_id
            .is_none()
            .then(|| Uuid::new_v4().simple().to_string().repeat(2)),
        max_uses: recipient_id.is_none().then_some(1),
        ttl: Duration::from_secs(3600),
    }
}

async fn global_team(store: &PgStore, owner: Uuid) -> Uuid {
    let game_id = game(store).await;
    store
        .create_team(TeamInput {
            game_id,
            name: unique("Team"),
            tag: None,
            picture_url: None,
            owner_id: owner,
        })
        .await
        .unwrap()
        .id
}

async fn registration_tournament(store: &PgStore, max: i32) -> Uuid {
    let game_id = game(store).await;
    let tournament = store
        .create_tournament(TournamentInput {
            registration_open_at: None,
            max_participants: max,
            ..tournament_input(game_id)
        })
        .await
        .unwrap();
    store
        .set_tournament_status(tournament.id, TournamentStatus::Registration)
        .await
        .unwrap();
    tournament.id
}

#[tokio::test]
#[ignore = "nécessite PostgreSQL migré (DATABASE_URL)"]
async fn invitations_follow_their_lifecycle_and_keep_a_history() {
    let store = store().await;
    let (alice, bob, carol) = (
        user(&store, "alice").await,
        user(&store, "bob").await,
        user(&store, "carol").await,
    );
    let team = global_team(&store, alice).await;
    let input = || invitation_input(InvitationType::Team, team, alice, Some(bob));

    let created = store.create_invitation(input()).await.unwrap();
    assert_eq!(created.status, InvitationStatus::Pending);
    assert_eq!(created.role, Some(TeamRole::Substitute));
    assert!(!created.is_link);
    // Pas de doublon actif, mais un lien n'est pas concerné.
    assert!(matches!(
        store.create_invitation(input()).await,
        Err(StoreError::InvitationDuplicate)
    ));
    let link = invitation_input(InvitationType::Team, team, alice, None);
    let link = store.create_invitation(link).await.unwrap();
    assert!(link.is_link);

    let (incoming, total) = store
        .list_invitations(InvitationFilter {
            recipient_id: Some(bob),
            limit: 10,
            ..InvitationFilter::default()
        })
        .await
        .unwrap();
    assert_eq!((incoming.len(), total), (1, 1));
    let (outgoing, total) = store
        .list_invitations(InvitationFilter {
            inviter_id: Some(alice),
            status: Some(InvitationStatus::Pending),
            kind: Some(InvitationType::Team),
            limit: 1,
            offset: 1,
            ..InvitationFilter::default()
        })
        .await
        .unwrap();
    assert_eq!((outgoing.len(), total), (1, 2));

    // Seul l'invité accepte ; le compte tiers ne crée aucune adhésion.
    assert!(matches!(
        store
            .respond_invitation(created.id, carol, InvitationAction::Accept)
            .await,
        Err(StoreError::InvitationUnavailable)
    ));
    let accepted = store
        .respond_invitation(created.id, bob, InvitationAction::Accept)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(accepted.status, InvitationStatus::Accepted);
    assert!(accepted.responded_at.is_some());
    let members = store.list_team_members(team).await.unwrap().unwrap();
    assert!(
        members
            .iter()
            .any(|m| m.user_id == bob && m.role == TeamRole::Substitute)
    );
    for action in [
        InvitationAction::Accept,
        InvitationAction::Decline,
        InvitationAction::Revoke,
    ] {
        assert!(matches!(
            store.respond_invitation(created.id, bob, action).await,
            Err(StoreError::InvitationNotPending)
        ));
    }
    let kinds: Vec<_> = store
        .list_invitation_events(created.id)
        .await
        .unwrap()
        .iter()
        .map(|e| e.kind)
        .collect();
    assert_eq!(
        kinds,
        [InvitationEventKind::Created, InvitationEventKind::Accepted]
    );

    // Déjà membre : l'acceptation d'une autre invitation échoue sans effet de bord.
    let again = store
        .create_invitation(invitation_input(
            InvitationType::Team,
            team,
            alice,
            Some(carol),
        ))
        .await
        .unwrap();
    store
        .add_team_member(team, carol, TeamRole::Member)
        .await
        .unwrap();
    assert!(matches!(
        store
            .respond_invitation(again.id, carol, InvitationAction::Accept)
            .await,
        Err(StoreError::AlreadyTeamMember)
    ));
    assert_eq!(
        store
            .find_invitation(again.id)
            .await
            .unwrap()
            .unwrap()
            .status,
        InvitationStatus::Pending
    );
    let revoked = store
        .respond_invitation(again.id, alice, InvitationAction::Revoke)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(revoked.status, InvitationStatus::Revoked);

    assert!(
        store
            .respond_invitation(Uuid::new_v4(), bob, InvitationAction::Accept)
            .await
            .unwrap()
            .is_none()
    );
}

#[tokio::test]
#[ignore = "nécessite PostgreSQL migré (DATABASE_URL)"]
async fn invitations_expire_and_never_store_clear_tokens() {
    let store = store().await;
    let pool = pool().await;
    let (alice, bob) = (user(&store, "alice").await, user(&store, "bob").await);
    let team = global_team(&store, alice).await;
    let direct = store
        .create_invitation(invitation_input(
            InvitationType::Team,
            team,
            alice,
            Some(bob),
        ))
        .await
        .unwrap();
    let swept = store
        .create_invitation(invitation_input(InvitationType::Team, team, alice, None))
        .await
        .unwrap();
    for id in [direct.id, swept.id] {
        sqlx::query(
            "UPDATE invitations SET expires_at = now() - interval '1 second' WHERE id = $1",
        )
        .bind(id)
        .execute(&pool)
        .await
        .unwrap();
    }
    // L'acceptation tardive enregistre l'expiration et ne crée aucune adhésion.
    assert!(matches!(
        store
            .respond_invitation(direct.id, bob, InvitationAction::Accept)
            .await,
        Err(StoreError::InvitationExpired)
    ));
    assert_eq!(
        store
            .find_invitation(direct.id)
            .await
            .unwrap()
            .unwrap()
            .status,
        InvitationStatus::Expired
    );
    assert_eq!(
        store.list_team_members(team).await.unwrap().unwrap().len(),
        1
    );
    // La purge expire les autres et renvoie exactement celles-ci.
    let expired = store.expire_invitations().await.unwrap();
    assert!(expired.iter().any(|i| i.id == swept.id));
    assert!(expired.iter().all(|i| i.id != direct.id));
    assert!(
        store
            .expire_invitations()
            .await
            .unwrap()
            .iter()
            .all(|i| i.id != swept.id)
    );
    let kinds: Vec<_> = store
        .list_invitation_events(swept.id)
        .await
        .unwrap()
        .iter()
        .map(|e| (e.kind, e.actor_id))
        .collect();
    assert_eq!(
        kinds,
        [
            (InvitationEventKind::Created, Some(alice)),
            (InvitationEventKind::Expired, None)
        ]
    );

    // Contraintes : une invitation sans invité ni lien, ou à soi-même, est refusée.
    for (recipient, token) in [(None::<Uuid>, None::<&str>), (Some(alice), None)] {
        let result = sqlx::query(
            "INSERT INTO invitations (type, resource_id, inviter_id, recipient_id, token_hash, expires_at) \
             VALUES ('team', $1, $2, $3, $4, now() + interval '1 hour')",
        )
        .bind(team)
        .bind(alice)
        .bind(recipient)
        .bind(token)
        .execute(&pool)
        .await;
        assert!(result.is_err());
    }
    let hash: String = sqlx::query_scalar("SELECT token_hash FROM invitations WHERE id = $1")
        .bind(swept.id)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(hash.len(), 64);
    assert!(
        store
            .find_invitation_by_token(&hash)
            .await
            .unwrap()
            .is_some()
    );
    assert!(
        store
            .find_invitation_by_token("inconnu")
            .await
            .unwrap()
            .is_none()
    );
}

#[tokio::test]
#[ignore = "nécessite PostgreSQL migré (DATABASE_URL)"]
async fn concurrent_acceptances_are_atomic() {
    let store = Arc::new(store().await);
    let alice = user(&store, "alice").await;
    let team = global_team(&store, alice).await;

    // Lien à usage unique : un seul des huit comptes entre.
    let link = store
        .create_invitation(invitation_input(InvitationType::Team, team, alice, None))
        .await
        .unwrap();
    let mut tasks = Vec::new();
    for _ in 0..8 {
        let (store, account) = (store.clone(), user(&store, "joiner").await);
        tasks.push(tokio::spawn(async move {
            store
                .respond_invitation(link.id, account, InvitationAction::Accept)
                .await
        }));
    }
    let mut results = Vec::new();
    for task in tasks {
        results.push(task.await.unwrap());
    }
    assert_eq!(
        results.iter().filter(|r| r.is_ok()).count(),
        1,
        "{results:?}"
    );
    assert!(
        results
            .iter()
            .filter_map(|r| r.as_ref().err())
            .all(|e| matches!(e, StoreError::InvitationNotPending))
    );
    assert_eq!(
        store.list_team_members(team).await.unwrap().unwrap().len(),
        2
    );

    // Tournoi de deux places : la capacité tient face à six acceptations simultanées.
    store
        .update_user(
            alice,
            UserUpdate {
                role: Some(Role::Admin),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    let tournament = registration_tournament(&store, 2).await;
    let mut tasks = Vec::new();
    for _ in 0..6 {
        let account = user(&store, "player").await;
        let invitation = store
            .create_invitation(invitation_input(
                InvitationType::Tournament,
                tournament,
                alice,
                Some(account),
            ))
            .await
            .unwrap();
        let store = store.clone();
        tasks.push(tokio::spawn(async move {
            store
                .respond_invitation(invitation.id, account, InvitationAction::Accept)
                .await
        }));
    }
    let mut results = Vec::new();
    for task in tasks {
        results.push(task.await.unwrap());
    }
    assert_eq!(
        results.iter().filter(|r| r.is_ok()).count(),
        2,
        "{results:?}"
    );
    assert!(
        results
            .iter()
            .filter_map(|r| r.as_ref().err())
            .all(|e| matches!(e, StoreError::TournamentFull))
    );
    let participants = store.list_participants(tournament, 10, 0).await.unwrap();
    assert_eq!(participants.len(), 2);
}

#[tokio::test]
#[ignore = "nécessite PostgreSQL migré (DATABASE_URL)"]
async fn concurrent_registrations_never_exceed_the_capacity() {
    let store = Arc::new(store().await);
    let game = store
        .create_game(GameInput {
            name: unique("Cap"),
            description: "d".into(),
            images: vec![],
        })
        .await
        .unwrap();
    let mut input = tournament_input(game.id);
    input.max_participants = 5;
    input.settings.waiting_list_enabled = true;
    let tournament = store.create_tournament(input).await.unwrap();
    let mut tasks = Vec::new();
    for n in 0..20 {
        let store = store.clone();
        tasks.push(tokio::spawn(async move {
            let user = store
                .create_user(&unique(&format!("race{n}")), None, "hash")
                .await
                .unwrap();
            store
                .add_participant(ParticipantInput {
                    tournament_id: tournament.id,
                    user_id: Some(user.id),
                    tournament_team_id: None,
                    responses: no_responses(),
                })
                .await
                .unwrap();
            store.promote_waitlist(tournament.id).await.unwrap();
        }));
    }
    for task in tasks {
        task.await.unwrap();
    }
    let all = store
        .list_participants(tournament.id, i64::MAX, 0)
        .await
        .unwrap();
    assert_eq!(all.iter().filter(|p| p.status.holds_a_seat()).count(), 5);
    assert_eq!(
        all.iter()
            .filter(|p| p.status == ParticipantStatus::Waitlisted)
            .count(),
        15
    );
}

#[tokio::test]
#[ignore = "nécessite PostgreSQL migré (DATABASE_URL)"]
async fn concurrent_ownership_transfers_leave_exactly_one_owner() {
    let store = Arc::new(store().await);
    let game = store
        .create_game(GameInput {
            name: unique("Own"),
            description: "d".into(),
            images: vec![],
        })
        .await
        .unwrap();
    let mut users = Vec::new();
    for n in 0..5 {
        users.push(
            store
                .create_user(&unique(&format!("own{n}")), None, "hash")
                .await
                .unwrap()
                .id,
        );
    }
    let mut input = tournament_input(game.id);
    input.owner_id = Some(users[0]);
    let tournament = store.create_tournament(input).await.unwrap();
    let mut tasks = Vec::new();
    for user in users.iter().skip(1).copied() {
        let (store, from) = (store.clone(), users[0]);
        tasks.push(tokio::spawn(async move {
            store
                .transfer_tournament_ownership(tournament.id, Some(from), user, from)
                .await
                .unwrap()
        }));
    }
    let mut won = 0;
    for task in tasks {
        if task.await.unwrap() {
            won += 1;
        }
    }
    assert_eq!(won, 1);
    let owner = store
        .find_tournament(tournament.id)
        .await
        .unwrap()
        .unwrap()
        .owner_id;
    assert!(owner.is_some() && owner != Some(users[0]));
    let audit = store.list_role_audit(tournament.id).await.unwrap();
    assert_eq!(audit.len(), 1);
}

// ---------------------------------------------------------------------------------------------
// Corrections de la revue de #182
// ---------------------------------------------------------------------------------------------

#[tokio::test]
#[ignore = "nécessite PostgreSQL migré (DATABASE_URL)"]
async fn settings_updates_only_write_the_fields_they_name() {
    let store = store().await;
    let tournament = store
        .create_tournament(tournament_input(game(&store).await))
        .await
        .unwrap();
    let hide = TournamentUpdate {
        settings: TournamentSettingsUpdate {
            visibility: Some(Visibility::InvitationOnly),
            ..Default::default()
        },
        ..Default::default()
    };
    let rules = TournamentUpdate {
        settings: TournamentSettingsUpdate {
            rules: Some(Some("Règlement".into())),
            location: Some(None),
            ..Default::default()
        },
        ..Default::default()
    };
    store.update_tournament(tournament.id, hide).await.unwrap();
    // Préparé avant le passage en invitation : ne rétablit pas `public`.
    let updated = store
        .update_tournament(tournament.id, rules)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(updated.settings.visibility, Visibility::InvitationOnly);
    assert_eq!(updated.settings.rules.as_deref(), Some("Règlement"));
    assert_eq!(updated.settings.mode, tournament.settings.mode);
}

#[tokio::test]
#[ignore = "nécessite PostgreSQL migré (DATABASE_URL)"]
async fn status_changes_respect_the_capacity_and_promote_atomically() {
    let store = store().await;
    let mut input = tournament_input(game(&store).await);
    input.max_participants = 1;
    input.settings.waiting_list_enabled = true;
    let tournament = store.create_tournament(input).await.unwrap();
    let mut added = Vec::new();
    for n in 0..3 {
        let user = user(&store, &format!("seat{n}")).await;
        added.push(
            store
                .add_participant(ParticipantInput {
                    tournament_id: tournament.id,
                    user_id: Some(user),
                    tournament_team_id: None,
                    responses: no_responses(),
                })
                .await
                .unwrap()
                .unwrap(),
        );
    }
    assert_eq!(added[1].status, ParticipantStatus::Waitlisted);
    // Complet : aucune transition ne donne de place.
    for status in [
        ParticipantStatus::Registered,
        ParticipantStatus::CheckedIn,
        ParticipantStatus::Disqualified,
    ] {
        assert!(matches!(
            store.set_participant_status(added[1].id, status).await,
            Err(StoreError::TournamentFull)
        ));
    }
    let change = store
        .set_participant_status(added[0].id, ParticipantStatus::Withdrawn)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(
        change.promoted.iter().map(|p| p.id).collect::<Vec<_>>(),
        [added[1].id]
    );
    let promoted = store
        .delete_participant(added[1].id)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(
        promoted.iter().map(|p| p.id).collect::<Vec<_>>(),
        [added[2].id]
    );
    assert!(
        store
            .delete_participant(added[1].id)
            .await
            .unwrap()
            .is_none()
    );

    // Liste publique : filtrée, paginée et nommée en base.
    let page = store
        .list_named_participants(tournament.id, 10, 0)
        .await
        .unwrap();
    assert_eq!(page.len(), 1);
    assert_eq!(page[0].participant.id, added[2].id);
    assert!(page[0].username.as_deref().unwrap().starts_with("seat2"));
    assert!(page[0].team_name.is_none());
    assert!(
        store
            .list_named_participants(tournament.id, 10, 1)
            .await
            .unwrap()
            .is_empty()
    );
}

#[tokio::test]
#[ignore = "nécessite PostgreSQL migré (DATABASE_URL)"]
async fn concurrent_member_additions_respect_the_roster_limit() {
    let store = Arc::new(store().await);
    let mut input = tournament_input(game(&store).await);
    input.participant_type = ParticipantType::Team;
    input.settings = TournamentSettings::team(3);
    input.settings.team_max_substitutes = Some(1);
    let tournament = store.create_tournament(input).await.unwrap();
    let owner = user(&store, "roster").await;
    let team = store
        .create_tournament_team(TournamentTeamInput {
            tournament_id: tournament.id,
            team_id: None,
            name: unique("Roster"),
            tag: None,
            picture_url: None,
            owner_id: owner,
            members: vec![(owner, TeamRole::Owner)],
        })
        .await
        .unwrap();
    let mut tasks = Vec::new();
    for n in 0..8 {
        let store = store.clone();
        let player = user(&store, &format!("rost{n}")).await;
        tasks.push(tokio::spawn(async move {
            store
                .add_tournament_team_member(team.id, player, TeamRole::Member)
                .await
        }));
    }
    let mut full = 0;
    for task in tasks {
        match task.await.unwrap() {
            Ok(Some(_)) => {}
            Err(StoreError::TeamRosterFull(3)) => full += 1,
            other => panic!("{other:?}"),
        }
    }
    let members = store
        .list_tournament_team_members(team.id)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(members.len(), 3);
    assert_eq!(full, 6);
    // Un changement de rôle est soumis à la même limite.
    let starter = members
        .iter()
        .find(|m| m.role == TeamRole::Member)
        .unwrap()
        .user_id;
    store
        .set_tournament_team_member_role(team.id, starter, TeamRole::Substitute)
        .await
        .unwrap()
        .unwrap();
    let other = members
        .iter()
        .find(|m| m.role == TeamRole::Member && m.user_id != starter)
        .unwrap()
        .user_id;
    assert!(matches!(
        store
            .set_tournament_team_member_role(team.id, other, TeamRole::Substitute)
            .await,
        Err(StoreError::TeamRosterFull(1))
    ));
}

#[tokio::test]
#[ignore = "nécessite PostgreSQL migré (DATABASE_URL)"]
async fn deleting_an_owner_hands_their_tournaments_to_a_successor() {
    let store = store().await;
    let owner = user(&store, "owner").await;
    let local = user(&store, "local").await;
    let global = user(&store, "global").await;
    store
        .update_user(
            global,
            UserUpdate {
                role: Some(Role::Admin),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    let game_id = game(&store).await;
    let mut with_admin = tournament_input(game_id);
    with_admin.owner_id = Some(owner);
    let with_admin = store.create_tournament(with_admin).await.unwrap();
    let mut alone = tournament_input(game_id);
    alone.owner_id = Some(owner);
    let alone = store.create_tournament(alone).await.unwrap();
    store
        .assign_tournament_role(with_admin.id, local, TournamentRole::Admin, owner)
        .await
        .unwrap()
        .unwrap();

    assert!(store.delete_user(owner).await.unwrap());
    let reloaded = store.find_tournament(with_admin.id).await.unwrap().unwrap();
    assert_eq!(reloaded.owner_id, Some(local));
    assert!(
        store
            .find_tournament_role(with_admin.id, local)
            .await
            .unwrap()
            .is_none()
    );
    let audit = store.list_role_audit(with_admin.id).await.unwrap();
    let last = audit.last().unwrap();
    assert_eq!(last.action, RoleAuditAction::Transfer);
    assert_eq!(last.target_user_id, Some(local));
    assert_eq!(last.actor_id, None);
    // Sans administrateur local, un administrateur global reprend le tournoi.
    let reloaded = store.find_tournament(alone.id).await.unwrap().unwrap();
    assert!(reloaded.owner_id.is_some_and(|id| id != owner));
}

#[tokio::test]
#[ignore = "nécessite PostgreSQL migré (DATABASE_URL)"]
async fn settings_default_merge_and_cascade() {
    let store = store().await;
    let user = store.create_user(&unique("set"), None, "h").await.unwrap();
    assert_eq!(
        store.user_settings(user.id).await.unwrap(),
        Some(UserSettings::defaults())
    );
    assert_eq!(store.user_settings(Uuid::new_v4()).await.unwrap(), None);
    assert_eq!(
        store
            .update_user_settings(Uuid::new_v4(), UserSettingsUpdate::default())
            .await
            .unwrap(),
        None
    );

    let first = store
        .update_user_settings(
            user.id,
            UserSettingsUpdate {
                language: Some(Language::Es),
                notifications: vec![(Category::Teams, Channel::Email, false)],
                ..Default::default()
            },
        )
        .await
        .unwrap()
        .unwrap();
    assert_eq!((first.language, first.theme), (Language::Es, Theme::System));
    assert!(!first.allows(Category::Teams, Channel::Email));
    assert!(first.allows(Category::Teams, Channel::Push));

    let second = store
        .update_user_settings(
            user.id,
            UserSettingsUpdate {
                theme: Some(Theme::Dark),
                notifications: vec![
                    (Category::Matches, Channel::Push, false),
                    (Category::Teams, Channel::Push, false),
                ],
                ..Default::default()
            },
        )
        .await
        .unwrap()
        .unwrap();
    assert_eq!((second.language, second.theme), (Language::Es, Theme::Dark));
    assert!(!second.allows(Category::Teams, Channel::Email));
    assert!(!second.allows(Category::Teams, Channel::Push));
    assert!(!second.allows(Category::Matches, Channel::Push));
    assert!(second.allows(Category::Matches, Channel::Email));
    assert_eq!(store.user_settings(user.id).await.unwrap(), Some(second));

    let before = store.user_settings(user.id).await.unwrap();
    store
        .update_user_settings(user.id, UserSettingsUpdate::default())
        .await
        .unwrap();
    assert_eq!(store.user_settings(user.id).await.unwrap(), before);

    store
        .register_push_token(
            user.id,
            &format!("ExponentPushToken[{}]", unique("c")),
            Platform::Ios,
        )
        .await
        .unwrap();
    assert!(
        store
            .claim_notification("k", user.id, Channel::Push)
            .await
            .unwrap()
    );
    assert!(store.delete_user(user.id).await.unwrap());
    assert_eq!(store.user_settings(user.id).await.unwrap(), None);
    assert!(store.list_push_tokens(user.id).await.unwrap().is_empty());
    assert!(
        !store
            .claim_notification("k", user.id, Channel::Push)
            .await
            .unwrap()
    );
}

#[tokio::test]
#[ignore = "nécessite PostgreSQL migré (DATABASE_URL)"]
async fn push_tokens_are_unique_owned_and_capped() {
    let store = store().await;
    let alice = store.create_user(&unique("pa"), None, "h").await.unwrap();
    let bob = store.create_user(&unique("pb"), None, "h").await.unwrap();
    let token = format!("ExponentPushToken[{}]", unique("t"));

    let first = store
        .register_push_token(alice.id, &token, Platform::Ios)
        .await
        .unwrap()
        .unwrap();
    let again = store
        .register_push_token(alice.id, &token, Platform::Android)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(first.id, again.id);
    assert_eq!(again.platform, Platform::Android);
    assert!(
        store
            .register_push_token(Uuid::new_v4(), &token, Platform::Ios)
            .await
            .unwrap()
            .is_none()
    );

    assert!(!store.revoke_push_token(bob.id, &token).await.unwrap());
    let moved = store
        .register_push_token(bob.id, &token, Platform::Ios)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(moved.user_id, bob.id);
    assert!(store.list_push_tokens(alice.id).await.unwrap().is_empty());
    assert!(store.revoke_push_token(bob.id, &token).await.unwrap());
    assert!(!store.revoke_push_token(bob.id, &token).await.unwrap());

    store
        .register_push_token(alice.id, &token, Platform::Ios)
        .await
        .unwrap();
    store.remove_push_token(&token).await.unwrap();
    assert!(store.list_push_tokens(alice.id).await.unwrap().is_empty());

    for index in 0..12 {
        store
            .register_push_token(
                alice.id,
                &format!("ExponentPushToken[{}-{index}]", unique("cap")),
                Platform::Android,
            )
            .await
            .unwrap();
    }
    let kept = store.list_push_tokens(alice.id).await.unwrap();
    assert_eq!(kept.len(), 10);
    assert!(kept[0].token.ends_with("-11]"), "le plus récent d'abord");
    assert!(!kept.iter().any(|token| token.token.ends_with("-0]")));
}

#[tokio::test]
#[ignore = "nécessite PostgreSQL migré (DATABASE_URL)"]
async fn notification_claims_are_exclusive_and_releasable() {
    let store = store().await;
    let user = store.create_user(&unique("nl"), None, "h").await.unwrap();
    let key = unique("evt");
    assert!(
        store
            .claim_notification(&key, user.id, Channel::Email)
            .await
            .unwrap()
    );
    assert!(
        !store
            .claim_notification(&key, user.id, Channel::Email)
            .await
            .unwrap()
    );
    assert!(
        store
            .claim_notification(&key, user.id, Channel::Push)
            .await
            .unwrap()
    );
    assert!(
        store
            .claim_notification(&unique("evt"), user.id, Channel::Email)
            .await
            .unwrap()
    );
    store
        .release_notification(&key, user.id, Channel::Email)
        .await
        .unwrap();
    assert!(
        store
            .claim_notification(&key, user.id, Channel::Email)
            .await
            .unwrap()
    );

    let key = unique("race");
    let (first, second) = tokio::join!(
        store.claim_notification(&key, user.id, Channel::Push),
        store.claim_notification(&key, user.id, Channel::Push)
    );
    assert_eq!(
        [first.unwrap(), second.unwrap()]
            .iter()
            .filter(|won| **won)
            .count(),
        1
    );
}

#[tokio::test]
#[ignore = "nécessite PostgreSQL migré (DATABASE_URL)"]
async fn profile_pictures_are_set_cleared_and_kept_by_other_updates() {
    let store = store().await;
    let user = store.create_user(&unique("pic"), None, "h").await.unwrap();
    assert_eq!(user.picture_url, None);
    let url = "https://cdn.example.com/a.png".to_string();
    let profile = store
        .update_user(
            user.id,
            UserUpdate {
                picture_url: Some(Some(url.clone())),
                ..Default::default()
            },
        )
        .await
        .unwrap()
        .unwrap();
    assert_eq!(profile.picture_url.as_deref(), Some(url.as_str()));
    assert_eq!(
        store
            .find_profile(user.id)
            .await
            .unwrap()
            .unwrap()
            .picture_url
            .as_deref(),
        Some(url.as_str())
    );
    let renamed = store
        .update_user(
            user.id,
            UserUpdate {
                username: Some(unique("pic2")),
                ..Default::default()
            },
        )
        .await
        .unwrap()
        .unwrap();
    assert_eq!(renamed.picture_url.as_deref(), Some(url.as_str()));
    let cleared = store
        .update_user(
            user.id,
            UserUpdate {
                picture_url: Some(None),
                ..Default::default()
            },
        )
        .await
        .unwrap()
        .unwrap();
    assert_eq!(cleared.picture_url, None);
    assert_eq!(
        store
            .find_user_by_id(user.id)
            .await
            .unwrap()
            .unwrap()
            .picture_url,
        None
    );
}

#[tokio::test]
#[ignore = "requires migrated PostgreSQL (DATABASE_URL)"]
async fn workflow_compare_and_swap_preserves_audit_and_rejects_concurrent_updates() {
    use api_public::store::{MatchAuditEntry, MatchWorkflow, WorkflowCommit};
    let store = store().await;
    let game_id = game(&store).await;
    let tournament = store
        .create_tournament(tournament_input(game_id))
        .await
        .unwrap();
    let participant = store
        .add_participant(ParticipantInput {
            tournament_id: tournament.id,
            user_id: Some(user(&store, "reporter").await),
            tournament_team_id: None,
            responses: no_responses(),
        })
        .await
        .unwrap()
        .unwrap();
    let step = store
        .create_step(StepInput {
            tournament_id: tournament.id,
            definition: step_definition(1, 1, 2, 1),
        })
        .await
        .unwrap()
        .unwrap();
    store
        .start_step(StepStart {
            step_id: step.id,
            groups: vec![vec![participant.id]],
            seeds: vec![],
        })
        .await
        .unwrap();
    let group_id = store.list_step_groups(step.id).await.unwrap()[0].id;
    let found = store
        .create_match(MatchInput {
            game_id,
            step_id: step.id,
            group_id,
            round: Some(1),
            bracket: None,
            next_match_id: None,
            best_of: 1,
            scheduled_at: None,
            participants: vec![participant.id],
        })
        .await
        .unwrap();
    let mut workflow = MatchWorkflow {
        revision: 1,
        ..MatchWorkflow::default()
    };
    workflow.history.push(MatchAuditEntry {
        id: Uuid::new_v4(),
        actor_id: participant.user_id.unwrap(),
        action: "match.called".to_string(),
        reason: None,
        created_at: found.created_at.clone(),
        before: serde_json::json!({}),
        after: serde_json::json!({}),
    });
    let update = WorkflowCommit {
        archive_games: None,
        match_id: found.id,
        expected_revision: 0,
        expected_updated_at: found.updated_at.clone(),
        workflow: workflow.clone(),
        finish: None,
        games: None,
    };
    let (left, right) = tokio::join!(
        store.commit_match_workflow(update.clone()),
        store.commit_match_workflow(update)
    );
    assert_ne!(left.is_ok(), right.is_ok());
    assert_eq!(store.match_workflow(found.id).await.unwrap(), workflow);
    assert!(
        store
            .replace_step_matches(found.step_id, found.game_id, Vec::new())
            .await
            .is_err()
    );
    assert!(store.find_match(found.id).await.unwrap().is_some());
    let current = store.find_match(found.id).await.unwrap().unwrap();
    let mut invalid = workflow.clone();
    invalid.revision = 2;
    invalid.history.clear();
    assert!(
        store
            .commit_match_workflow(WorkflowCommit {
                archive_games: None,
                match_id: found.id,
                expected_revision: 1,
                expected_updated_at: current.updated_at,
                workflow: invalid,
                finish: None,
                games: None
            })
            .await
            .is_err()
    );
    assert_eq!(store.match_workflow(found.id).await.unwrap(), workflow);
    let prediction = store
        .pickem()
        .upsert_prediction(api_public::store::PredictionInput {
            user_id: participant.user_id.unwrap(),
            tournament_id: tournament.id,
            match_id: found.id,
            winner_id: Some(participant.id),
            ranking: None,
            score: None,
        })
        .await
        .unwrap();
    let question = store
        .pickem()
        .create_question(api_public::store::QuestionInput {
            actor_id: user(&store, "author").await,
            tournament_id: tournament.id,
            kind: api_public::store::QuestionKind::TournamentWinner,
            params: serde_json::json!({}),
            points: 20,
            opens_at: "2000-01-01T00:00:00Z".into(),
            locks_at: "2099-01-01T00:00:00Z".into(),
        })
        .await
        .unwrap();
    let answer = api_public::store::AnswerInput {
        tournament_id: tournament.id,
        question_id: question.id,
        user_id: participant.user_id.unwrap(),
        answer: serde_json::json!({"participant_id":participant.id}),
    };
    store.pickem().upsert_answer(answer.clone()).await.unwrap();
    let pool = sqlx::PgPool::connect(&std::env::var("DATABASE_URL").unwrap())
        .await
        .unwrap();
    sqlx::query("UPDATE tournaments SET status = 'finished' WHERE id = $1")
        .bind(tournament.id)
        .execute(&pool)
        .await
        .unwrap();
    let snapshot = store.competition_snapshot(tournament.id).await.unwrap();
    let mut next = snapshot.clone();
    next.tournament.status = TournamentStatus::Ongoing;

    next.matches
        .iter_mut()
        .find(|m| m.id == found.id)
        .unwrap()
        .status = MatchStatus::Finished;
    next.members[0].rank = Some(1);
    let corrected_game = api_public::store::MatchGame {
        id: Uuid::new_v4(),
        match_id: found.id,
        number: 1,
        status: MatchStatus::Finished,
        attributes: serde_json::json!({"map":"final"}),
        started_at: None,
        ended_at: Some(found.created_at.clone()),
        created_at: found.created_at.clone(),
        updated_at: found.updated_at.clone(),
        participants: vec![api_public::store::MatchGameParticipant {
            participant_id: participant.id,
            stats: serde_json::json!({"kills":3}),
            points: 3.0,
            rank: Some(1),
            result: Some(MatchResult::Win),
        }],
    };
    next.games.push(corrected_game.clone());
    let mut audit = workflow.clone();
    audit.revision += 1;
    audit.history.push(MatchAuditEntry {
        id: Uuid::new_v4(),
        actor_id: participant.user_id.unwrap(),
        action: "match.corrected".into(),
        reason: Some("Verified correction".into()),
        created_at: found.created_at.clone(),
        before: serde_json::json!({}),
        after: serde_json::json!({}),
    });
    let correction = api_public::store::CompetitionCorrection {
        expected_revision: snapshot.revision().unwrap(),
        next,
        match_id: found.id,
        expected_workflow_revision: 1,
        workflow: audit.clone(),
    };
    store
        .commit_competition_correction(correction.clone())
        .await
        .unwrap();
    assert!(
        store
            .commit_competition_correction(correction)
            .await
            .is_err()
    );
    assert_eq!(
        store.find_match(found.id).await.unwrap().unwrap().status,
        MatchStatus::Finished
    );
    assert_eq!(store.match_workflow(found.id).await.unwrap(), audit);
    let latest = store.competition_snapshot(tournament.id).await.unwrap();
    assert_eq!(latest.games, [corrected_game]);
    store
        .commit_competition_resolution(
            tournament.id,
            latest.revision().unwrap(),
            vec![api_public::store::Resolved {
                id: prediction.id,
                outcome: api_public::store::PickOutcome::Correct,
                points: 10.0,
            }],
            Default::default(),
            false,
        )
        .await
        .unwrap();
    assert!(matches!(
        store
            .commit_competition_resolution(
                tournament.id,
                snapshot.revision().unwrap(),
                vec![api_public::store::Resolved {
                    id: prediction.id,
                    outcome: api_public::store::PickOutcome::Incorrect,
                    points: 0.0
                }],
                Default::default(),
                false
            )
            .await,
        Err(StoreError::MatchState)
    ));
    let kept = store
        .pickem()
        .find_prediction(participant.user_id.unwrap(), found.id)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(
        kept.points, 10.0,
        "a pre-correction resolver cannot overwrite newer points"
    );
    assert!(store.match_prediction_locked(found.id).await.unwrap());
    assert!(store.tournament_pickem_locked(tournament.id).await.unwrap());
    sqlx::query("UPDATE match SET status = 'scheduled', started_at = NULL, scheduled_at = NULL WHERE id = $1")
        .bind(found.id).execute(&pool).await.unwrap();
    assert!(matches!(
        store
            .pickem()
            .upsert_prediction(api_public::store::PredictionInput {
                user_id: participant.user_id.unwrap(),
                tournament_id: tournament.id,
                match_id: found.id,
                winner_id: Some(participant.id),
                ranking: None,
                score: None,
            })
            .await,
        Err(StoreError::PredictionLocked)
    ));
    assert!(matches!(
        store
            .pickem()
            .delete_prediction(participant.user_id.unwrap(), found.id)
            .await,
        Err(StoreError::PredictionLocked)
    ));
    assert!(matches!(
        store.pickem().upsert_answer(answer).await,
        Err(StoreError::PickemLocked)
    ));
}

#[tokio::test]
#[ignore = "requires migrated PostgreSQL"]
async fn prediction_writes_recheck_status_and_clock_after_waiting() {
    use api_public::store::PredictionInput;
    let store = Arc::new(store().await);
    let pool = sqlx::PgPool::connect(&std::env::var("DATABASE_URL").unwrap())
        .await
        .unwrap();
    let game_id = game(&store).await;
    let tournament = store
        .create_tournament(tournament_input(game_id))
        .await
        .unwrap();
    let step = store
        .create_step(StepInput {
            tournament_id: tournament.id,
            definition: step_definition(1, 1, 4, 1),
        })
        .await
        .unwrap()
        .unwrap();
    let match_id: Uuid =
        sqlx::query_scalar("INSERT INTO match (game_id, step_id) VALUES ($1, $2) RETURNING id")
            .bind(game_id)
            .bind(step.id)
            .fetch_one(&pool)
            .await
            .unwrap();
    let user_id = user(&store, "predictor").await;
    let winner = Uuid::new_v4();
    let input = PredictionInput {
        user_id,
        tournament_id: tournament.id,
        match_id,
        winner_id: Some(winner),
        ranking: None,
        score: None,
    };
    store
        .pickem()
        .upsert_prediction(input.clone())
        .await
        .unwrap();
    for by_clock in [false, true] {
        sqlx::query("UPDATE match SET status = 'scheduled', started_at = NULL, scheduled_at = NULL WHERE id = $1")
            .bind(match_id).execute(&pool).await.unwrap();
        let mut tx = pool.begin().await.unwrap();
        let sql = if by_clock {
            "UPDATE match SET scheduled_at = clock_timestamp() + interval '300 milliseconds' WHERE id = $1"
        } else {
            "UPDATE match SET status = 'ongoing', started_at = clock_timestamp() WHERE id = $1"
        };
        sqlx::query(sql)
            .bind(match_id)
            .execute(&mut *tx)
            .await
            .unwrap();
        let write = {
            let store = store.clone();
            let mut input = input.clone();
            input.winner_id = Some(Uuid::new_v4());
            tokio::spawn(async move { store.pickem().upsert_prediction(input).await })
        };
        let delete = {
            let store = store.clone();
            tokio::spawn(async move { store.pickem().delete_prediction(user_id, match_id).await })
        };
        tokio::time::sleep(Duration::from_millis(600)).await;
        assert!(!write.is_finished());
        assert!(!delete.is_finished());
        tx.commit().await.unwrap();
        assert!(matches!(
            write.await.unwrap(),
            Err(StoreError::PredictionLocked)
        ));
        assert!(matches!(
            delete.await.unwrap(),
            Err(StoreError::PredictionLocked)
        ));
        assert_eq!(
            store
                .pickem()
                .find_prediction(user_id, match_id)
                .await
                .unwrap()
                .unwrap()
                .winner_id,
            Some(winner)
        );
    }
}

#[tokio::test]
#[ignore = "requires migrated PostgreSQL"]
async fn question_edits_recheck_opening_after_row_lock_wait() {
    use api_public::store::{QuestionInput, QuestionKind, QuestionUpdate};
    let store = Arc::new(store().await);
    let pool = sqlx::PgPool::connect(&std::env::var("DATABASE_URL").unwrap())
        .await
        .unwrap();
    let tournament = store
        .create_tournament(tournament_input(game(&store).await))
        .await
        .unwrap();
    let actor_id = user(&store, "author").await;
    let opens: String = sqlx::query_scalar("SELECT to_char(clock_timestamp() + interval '400 milliseconds', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"')").fetch_one(&pool).await.unwrap();
    let question = store
        .pickem()
        .create_question(QuestionInput {
            actor_id,
            tournament_id: tournament.id,
            kind: QuestionKind::TournamentWinner,
            params: serde_json::json!({}),
            points: 20,
            opens_at: opens,
            locks_at: "2099-01-01T00:00:00Z".into(),
        })
        .await
        .unwrap();
    let mut tx = pool.begin().await.unwrap();
    sqlx::query("SELECT id FROM pickem_question WHERE id = $1 FOR UPDATE")
        .bind(question.id)
        .execute(&mut *tx)
        .await
        .unwrap();
    let write = {
        let store = store.clone();
        tokio::spawn(async move {
            store
                .pickem()
                .update_question(
                    question.id,
                    QuestionUpdate {
                        points: Some(50),
                        ..Default::default()
                    },
                )
                .await
        })
    };
    tokio::time::sleep(Duration::from_millis(700)).await;
    assert!(!write.is_finished());
    tx.commit().await.unwrap();
    assert!(matches!(
        write.await.unwrap(),
        Err(StoreError::PickemLocked)
    ));
    assert!(matches!(
        store.pickem().delete_question(question.id).await,
        Err(StoreError::PickemLocked)
    ));
    assert_eq!(
        store
            .pickem()
            .find_question(question.id)
            .await
            .unwrap()
            .unwrap()
            .points,
        20
    );
}

/// Plan d'import d'un tournoi de quatre joueurs : une étape `pool` lancée, têtes de série 1 à 4
/// et un match terminé.
fn import_plan(
    game_id: Uuid,
    name: &str,
    description: &str,
    users: &[Uuid],
    steps: usize,
) -> ImportPlan {
    let step = || StepPlan {
        definition: step_definition(1, 1, 4, 2),
        status: StepStatus::Ongoing,
        groups: vec![
            users
                .iter()
                .zip(1..)
                .map(|(user, seed)| MemberPlan {
                    who: Entrant::User(*user),
                    seed: Some(seed),
                    points: 0.0,
                    final_rank: None,
                    status: StepParticipantStatus::In,
                })
                .collect(),
        ],
        matches: vec![MatchPlan {
            schedule: None,
            group: Some(1),
            round: Some(1),
            number: None,
            bracket: None,
            best_of: 1,
            next: None,
            next_slot: None,
            loser_next: None,
            loser_next_slot: None,
            scheduled_at: None,
            started_at: None,
            ended_at: None,
            status: MatchStatus::Finished,
            participants: users
                .iter()
                .zip(1..)
                .map(|(user, rank)| EntryPlan {
                    who: Entrant::User(*user),
                    stats: serde_json::json!({}),
                    points: f64::from(5 - rank),
                    rank: Some(rank),
                    result: Some(if rank == 1 {
                        MatchResult::Win
                    } else {
                        MatchResult::Loss
                    }),
                    slot: None,
                    games_won: None,
                })
                .collect(),
            games: Vec::new(),
        }],
    };
    ImportPlan {
        tournaments: vec![TournamentPlan {
            import: TournamentImport {
                input: TournamentInput {
                    name: name.to_string(),
                    description: Some(description.to_string()),
                    max_participants: 4,
                    ..tournament_input(game_id)
                },
                status: TournamentStatus::Draft,
                rules: Vec::new(),
            },
            teams: Vec::new(),
            participants: users
                .iter()
                .map(|user| ParticipantPlan {
                    user_id: Some(*user),
                    team: None,
                    status: ParticipantStatus::Registered,
                    registered_at: None,
                    responses: no_responses(),
                })
                .collect(),
            steps: (0..steps).map(|_| step()).collect(),
            expected: None,
        }],
    }
}

#[tokio::test]
#[ignore = "nécessite PostgreSQL migré (DATABASE_URL)"]
async fn apply_import_is_one_transaction_with_seeds_and_lock() {
    let store = store().await;
    let game_id = game(&store).await;
    {
        let mut users = Vec::new();
        for prefix in ["a", "b", "c", "d"] {
            users.push(user(&store, prefix).await);
        }
        let name = unique("Import");

        let saved = store
            .apply_import(import_plan(game_id, &name, "première", &users, 1))
            .await
            .unwrap();
        let (tournament, created) = &saved[0];
        assert!(*created);
        let steps = store.list_steps(tournament.id).await.unwrap();
        assert_eq!(steps.len(), 1);
        assert_eq!(steps[0].status, StepStatus::Ongoing);
        let mut seeds: Vec<Option<i32>> = store
            .list_step_participants(steps[0].id)
            .await
            .unwrap()
            .iter()
            .map(|p| p.seed)
            .collect();
        seeds.sort();
        assert_eq!(seeds, [Some(1), Some(2), Some(3), Some(4)]);
        let matches = store.list_matches(steps[0].id, None, None).await.unwrap();
        assert_eq!(matches.len(), 1);
        assert_eq!(
            store
                .list_step_match_participants(steps[0].id)
                .await
                .unwrap()
                .len(),
            4
        );

        // L'état vu par l'aperçu est revérifié sous verrou : un plan qui croit le tournoi absent,
        // ou qui en attend un autre état, est refusé sans rien écrire.
        let stale = store
            .apply_import(import_plan(game_id, &name, "périmé", &users, 1))
            .await;
        assert!(matches!(stale, Err(StoreError::ImportStale)), "{stale:?}");
        let mut stale = import_plan(game_id, &name, "périmé", &users, 1);
        stale.tournaments[0].expected = Some("autre état".into());
        let stale = store.apply_import(stale).await;
        assert!(matches!(stale, Err(StoreError::ImportStale)), "{stale:?}");
        let digest = store.tournament_digest(tournament.id).await.unwrap();
        let existing = |description: &str, steps: usize| {
            let mut plan = import_plan(game_id, &name, description, &users, steps);
            plan.tournaments[0].expected = Some(digest.clone());
            plan
        };

        // Deux étapes à la même position : l'écriture échoue en cours de route et rien ne change,
        // ni le tournoi mis à jour (description), ni ses étapes ou ses inscrits.
        let mut failed = existing("écrasée ?", 2);
        failed.tournaments[0].import.input.name = name.to_uppercase();
        let failed = store.apply_import(failed).await;
        assert!(
            matches!(failed, Err(StoreError::StepPositionTaken)),
            "{failed:?}"
        );
        let unchanged = store.find_tournament(tournament.id).await.unwrap().unwrap();
        assert_eq!(unchanged.description.as_deref(), Some("première"));
        assert_eq!(store.list_steps(tournament.id).await.unwrap(), steps);
        assert_eq!(
            store
                .list_participants(tournament.id, i64::MAX, 0)
                .await
                .unwrap()
                .len(),
            4
        );

        // Une tête de série en double est refusée par la base, avec le même retour en arrière.
        let mut duplicated = existing("doublon", 1);
        duplicated.tournaments[0].steps[0].groups[0][1].seed = Some(1);
        assert!(store.apply_import(duplicated).await.is_err());
        let unchanged = store.find_tournament(tournament.id).await.unwrap().unwrap();
        assert_eq!(unchanged.description.as_deref(), Some("première"));

        // Remplacer un tournoi existant : mêmes étapes, nouvelles lignes, une seule étape.
        assert_eq!(
            store.tournament_digest(tournament.id).await.unwrap(),
            digest
        );
        let replaced = store.apply_import(existing("seconde", 1)).await.unwrap();
        assert!(!replaced[0].1);
        assert_eq!(store.list_steps(tournament.id).await.unwrap().len(), 1);

        // Un tournoi en cours est verrouillé.
        sqlx::query("UPDATE tournaments SET status = 'ongoing' WHERE id = $1")
            .bind(tournament.id)
            .execute(
                &sqlx::PgPool::connect(&std::env::var("DATABASE_URL").unwrap())
                    .await
                    .unwrap(),
            )
            .await
            .unwrap();
        let locked = store
            .apply_import(import_plan(game_id, &name, "interdit", &users, 1))
            .await;
        assert!(
            matches!(locked, Err(StoreError::TournamentLocked)),
            "{locked:?}"
        );
    }
}

#[tokio::test]
#[ignore = "requires migrated PostgreSQL"]
async fn import_rechecks_after_a_concurrent_scoring_update() {
    let store = store().await;
    let game_id = game(&store).await;
    let name = unique("ConcurrentImport");
    let saved = store
        .apply_import(import_plan(game_id, &name, "original", &[], 0))
        .await
        .unwrap();
    let id = saved[0].0.id;
    let stat = store
        .create_stat(StatInput {
            name: "Kills".into(),
            key: unique("kills").replace('-', "_"),
            kind: StatType::Flat,
            scope: StatScope::Participant,
        })
        .await
        .unwrap();
    store.link_stat(game_id, stat.id).await.unwrap();
    let rule = store
        .create_scoring_rule(ScoringRuleInput {
            tournament_id: id,
            stat_id: stat.id,
            definition: ScoringRuleDefinition {
                mode: ScoringMode::Linear,
                coefficient: Some(1.0),
                points_table: None,
            },
        })
        .await
        .unwrap()
        .unwrap();
    let mut plan = import_plan(game_id, &name, "replacement", &[], 0);
    plan.tournaments[0].expected = Some(store.tournament_digest(id).await.unwrap());
    let pool = sqlx::PgPool::connect(&std::env::var("DATABASE_URL").unwrap())
        .await
        .unwrap();
    let importer_pool = sqlx::PgPool::connect_with(
        pool.connect_options()
            .as_ref()
            .clone()
            .application_name(&name),
    )
    .await
    .unwrap();
    let importer = PgStore::new(CachedDb::new(importer_pool, Arc::new(MemoryCache::new())));
    let mut writer = pool.begin().await.unwrap();
    sqlx::query("UPDATE scoring_rule SET coefficient = 9 WHERE id = $1")
        .bind(rule.id)
        .execute(&mut *writer)
        .await
        .unwrap();
    let task = tokio::spawn(async move { importer.apply_import(plan).await });
    // Let the importer try to lock the tables while the writer holds scoring_rule.
    tokio::time::timeout(Duration::from_secs(3), async {
        while !sqlx::query_scalar::<_, bool>(
            "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE application_name = $1 \
             AND (wait_event_type = 'Lock' OR query = 'ROLLBACK'))",
        )
        .bind(&name)
        .fetch_one(&pool)
        .await
        .unwrap()
        {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .expect("the import should attempt to lock the tables before the writer commits");
    // Take the lock a write to tournaments would need, in the opposite order to the import.
    sqlx::query("LOCK TABLE tournaments IN ROW EXCLUSIVE MODE")
        .execute(&mut *writer)
        .await
        .unwrap();
    writer.commit().await.unwrap();
    let result = task.await.unwrap();
    assert!(matches!(result, Err(StoreError::ImportStale)), "{result:?}");
    assert_eq!(
        store
            .find_scoring_rule(rule.id)
            .await
            .unwrap()
            .unwrap()
            .coefficient,
        Some(9.0)
    );
    assert_eq!(
        store
            .find_tournament(id)
            .await
            .unwrap()
            .unwrap()
            .description
            .as_deref(),
        Some("original")
    );
}

#[tokio::test]
#[ignore = "nécessite PostgreSQL migré (DATABASE_URL)"]
async fn google_identities_are_unique_and_never_the_last_method_removed() {
    use api_public::store::{GOOGLE, OAuthPurpose, OAuthState, SecurityStore, Unlink};
    let store = store().await;
    let sub = unique("sub");
    let email = format!("{}@gmail.com", unique("g"));
    let user = store
        .create_oauth_user(&unique("g"), &email, "hash", GOOGLE, &sub)
        .await
        .unwrap();
    assert!(user.email_verified_at.is_some());
    assert_eq!(
        store
            .find_user_by_identity(GOOGLE, &sub)
            .await
            .unwrap()
            .unwrap()
            .id,
        user.id
    );
    // Même identité, ou même adresse : refusé, rien n'est créé.
    assert!(matches!(
        store
            .create_oauth_user(
                &unique("g"),
                &format!("{}@x.fr", unique("o")),
                "h",
                GOOGLE,
                &sub
            )
            .await,
        Err(StoreError::IdentityTaken)
    ));
    assert!(matches!(
        store
            .create_oauth_user(&unique("g"), &email, "h", GOOGLE, &unique("sub"))
            .await,
        Err(StoreError::EmailTaken)
    ));
    let other = store.create_user(&unique("o"), None, "h").await.unwrap();
    assert!(matches!(
        store.link_identity(other.id, GOOGLE, &sub, None).await,
        Err(StoreError::IdentityTaken)
    ));

    let status = store.security_status(user.id).await.unwrap();
    assert!(!status.password_set && status.google_linked && !status.totp_enabled);
    assert_eq!(
        store.unlink_identity(user.id, GOOGLE).await.unwrap(),
        Unlink::LastMethod
    );
    store
        .update_user(
            user.id,
            UserUpdate {
                password_hash: Some("choisi".into()),
                ..UserUpdate::default()
            },
        )
        .await
        .unwrap();
    assert!(store.security_status(user.id).await.unwrap().password_set);
    let ttl = Duration::from_secs(60);
    let refresh = unique("r");
    store
        .insert_refresh_token(user.id, &refresh, ttl)
        .await
        .unwrap();
    assert_eq!(
        store.unlink_identity(user.id, GOOGLE).await.unwrap(),
        Unlink::Unlinked
    );
    assert_eq!(
        store.unlink_identity(user.id, GOOGLE).await.unwrap(),
        Unlink::NotLinked
    );
    assert!(
        !store
            .rotate_refresh_token(user.id, &refresh, &unique("n"), ttl)
            .await
            .unwrap()
    );

    // `state` OAuth à usage unique, même en parallèle.
    let state_hash = format!("{:0>64}", unique("s").replace('-', ""));
    let saved = OAuthState {
        purpose: OAuthPurpose::Link,
        user_id: Some(user.id),
        code_verifier: "v".into(),
        nonce: "n".into(),
    };
    store
        .save_oauth_state(&state_hash, &saved, ttl)
        .await
        .unwrap();
    let (a, b) = tokio::join!(
        store.take_oauth_state(&state_hash),
        store.take_oauth_state(&state_hash)
    );
    let taken: Vec<_> = [a.unwrap(), b.unwrap()].into_iter().flatten().collect();
    assert_eq!(taken, vec![saved]);
    let expired = format!("{:0>64}", unique("e").replace('-', ""));
    store
        .save_oauth_state(&expired, &taken[0], Duration::ZERO)
        .await
        .unwrap();
    assert!(store.take_oauth_state(&expired).await.unwrap().is_none());
}

#[tokio::test]
#[ignore = "nécessite PostgreSQL migré (DATABASE_URL)"]
async fn totp_steps_recovery_codes_and_challenges_are_single_use() {
    use api_public::store::SecurityStore;
    let store = store().await;
    let user = store.create_user(&unique("t"), None, "h").await.unwrap();
    let id = user.id;
    let hash = |s: &str| format!("{:0>64}", s);

    assert!(
        !store.enable_totp(id, b"chiffre-1", 10, &[]).await.unwrap(),
        "rien en attente"
    );
    assert!(store.stage_totp(id, b"chiffre-1").await.unwrap());
    assert!(
        store.stage_totp(id, b"chiffre-2").await.unwrap(),
        "remplacé"
    );
    let record = store.find_totp(id).await.unwrap().unwrap();
    assert_eq!(record.ciphertext, b"chiffre-2");
    assert!(!record.enabled);
    let codes = vec![hash(&format!("a{id}")), hash(&format!("b{id}"))];
    // Le code a confirmé « chiffre-1 », remplacé depuis par un nouvel enrôlement : refus.
    assert!(
        !store
            .enable_totp(id, b"chiffre-1", 100, &codes)
            .await
            .unwrap()
    );
    assert!(
        store
            .enable_totp(id, b"chiffre-2", 100, &codes)
            .await
            .unwrap()
    );
    assert!(!store.stage_totp(id, b"x").await.unwrap(), "déjà active");
    let status = store.security_status(id).await.unwrap();
    assert!(status.totp_enabled);
    assert_eq!(status.recovery_codes_remaining, 2);

    // Pas déjà consommé, ou antérieur : rejeu refusé.
    assert!(!store.use_totp_step(id, 100).await.unwrap());
    assert!(!store.use_totp_step(id, 99).await.unwrap());
    let (a, b) = tokio::join!(store.use_totp_step(id, 101), store.use_totp_step(id, 101));
    assert!(a.unwrap() ^ b.unwrap(), "un seul usage simultané");

    let (a, b) = tokio::join!(
        store.consume_recovery_code(id, &codes[0]),
        store.consume_recovery_code(id, &codes[0])
    );
    assert!(a.unwrap() ^ b.unwrap());
    let fresh = vec![hash(&format!("c{id}"))];
    assert!(store.replace_recovery_codes(id, &fresh).await.unwrap());
    assert!(!store.consume_recovery_code(id, &codes[1]).await.unwrap());
    assert_eq!(
        store
            .security_status(id)
            .await
            .unwrap()
            .recovery_codes_remaining,
        1
    );

    let challenge = hash(&format!("m{id}"));
    store
        .create_mfa_challenge(id, &challenge, Duration::from_secs(60))
        .await
        .unwrap();
    for _ in 0..2 {
        assert_eq!(
            store.attempt_mfa_challenge(&challenge, 2).await.unwrap(),
            Some(id)
        );
    }
    assert_eq!(
        store.attempt_mfa_challenge(&challenge, 2).await.unwrap(),
        None
    );
    assert!(store.consume_mfa_challenge(&challenge).await.unwrap());
    assert!(!store.consume_mfa_challenge(&challenge).await.unwrap());

    let key = hash(&format!("k{id}"));
    for _ in 0..3 {
        assert!(
            store
                .allow_attempt(&key, 3, Duration::from_secs(60))
                .await
                .unwrap()
        );
    }
    assert!(
        !store
            .allow_attempt(&key, 3, Duration::from_secs(60))
            .await
            .unwrap()
    );

    assert!(store.disable_totp(id).await.unwrap());
    assert!(!store.disable_totp(id).await.unwrap());
    let status = store.security_status(id).await.unwrap();
    assert!(!status.totp_enabled);
    assert_eq!(status.recovery_codes_remaining, 0);
}

#[tokio::test]
#[ignore = "requires migrated PostgreSQL (DATABASE_URL)"]
async fn private_tournament_guests_and_referees_keep_independent_access() {
    let store = store().await;
    let owner = user(&store, "organizer").await;
    let guest = user(&store, "guest").await;
    let tid = registration_tournament(&store, 4).await;
    let invitation = store
        .add_invitation(tid, guest, owner)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(invitation.invited_by, Some(owner));
    assert_eq!(
        store.add_invitation(tid, guest, owner).await.unwrap(),
        Some(invitation.clone())
    );
    assert_eq!(
        store.list_tournament_invitations(tid).await.unwrap(),
        [invitation]
    );
    assert!(store.has_invitation(tid, guest).await.unwrap());
    assert!(
        store
            .add_invitation(tid, Uuid::new_v4(), owner)
            .await
            .unwrap()
            .is_none()
    );

    let assignment = store
        .assign_tournament_role(tid, guest, TournamentRole::Referee, owner)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(
        store.find_tournament_role(tid, guest).await.unwrap(),
        Some(TournamentRole::Referee)
    );
    assert_eq!(
        store.list_tournament_roles(tid).await.unwrap(),
        [assignment]
    );
    assert!(store.remove_invitation(tid, guest).await.unwrap());
    assert!(!store.has_invitation(tid, guest).await.unwrap());
    assert!(!store.remove_invitation(tid, guest).await.unwrap());
    assert!(
        store
            .revoke_tournament_role(tid, guest, owner)
            .await
            .unwrap()
    );
    assert!(
        !store
            .revoke_tournament_role(tid, guest, owner)
            .await
            .unwrap()
    );
    assert!(store.list_tournament_roles(tid).await.unwrap().is_empty());
    let audit = store.list_role_audit(tid).await.unwrap();
    assert_eq!(
        audit.iter().map(|event| event.action).collect::<Vec<_>>(),
        [RoleAuditAction::Assign, RoleAuditAction::Revoke]
    );
    assert!(
        audit
            .iter()
            .all(|event| event.target_user_id == Some(guest) && event.actor_id == Some(owner))
    );
}

#[tokio::test]
#[ignore = "requires migrated PostgreSQL (DATABASE_URL)"]
async fn tournament_team_invitations_recheck_owner_and_registration_at_acceptance() {
    let store = store().await;
    let owner = user(&store, "captain").await;
    let member = user(&store, "teammate").await;
    let reserve = user(&store, "reserve").await;
    let mut input = tournament_input(game(&store).await);
    input.participant_type = ParticipantType::Team;
    input.settings = TournamentSettings::team(3);
    let tid = store.create_tournament(input).await.unwrap().id;
    let team = store
        .create_tournament_team(TournamentTeamInput {
            tournament_id: tid,
            team_id: None,
            name: unique("squad"),
            tag: None,
            picture_url: None,
            owner_id: owner,
            members: vec![(owner, TeamRole::Owner)],
        })
        .await
        .unwrap();
    for (inviter, recipient, permitted) in [
        (member, reserve, false),
        (owner, member, true),
        (owner, reserve, false),
    ] {
        let mut input = invitation_input(
            InvitationType::TournamentTeam,
            team.id,
            inviter,
            Some(recipient),
        );
        input.role = Some(TeamRole::Member);
        let invitation = store.create_invitation(input).await.unwrap();
        if inviter == owner && recipient == reserve {
            store
                .set_tournament_status(tid, TournamentStatus::Ongoing)
                .await
                .unwrap();
        }
        let response = store
            .respond_invitation(invitation.id, recipient, InvitationAction::Accept)
            .await;
        if permitted {
            assert_eq!(
                response.unwrap().unwrap().status,
                InvitationStatus::Accepted
            );
        } else {
            assert!(
                matches!(response, Err(StoreError::InvitationUnavailable)),
                "{response:?}"
            );
            assert_eq!(
                store
                    .list_invitation_events(invitation.id)
                    .await
                    .unwrap()
                    .len(),
                1
            );
            store
                .respond_invitation(invitation.id, inviter, InvitationAction::Revoke)
                .await
                .unwrap()
                .unwrap();
        }
    }
    let members = store
        .list_tournament_team_members(team.id)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(members.len(), 2);
    assert!(
        members
            .iter()
            .any(|m| m.user_id == member && m.role == TeamRole::Member)
    );
}

#[tokio::test]
#[ignore = "requires migrated PostgreSQL (DATABASE_URL)"]
async fn approved_registrations_wait_for_a_seat_and_check_in_settles_once() {
    use api_public::store::RegistrationPolicy;
    let store = store().await;
    let mut input = tournament_input(game(&store).await);
    input.max_participants = 1;
    input.settings.waiting_list_enabled = true;
    input.settings.registration_policy = RegistrationPolicy::ApprovalRequired;
    let tid = store.create_tournament(input).await.unwrap().id;
    let mut players = vec![];
    for _ in 0..3 {
        let p = store
            .add_participant(ParticipantInput {
                tournament_id: tid,
                user_id: Some(user(&store, "applicant").await),
                tournament_team_id: None,
                responses: no_responses(),
            })
            .await
            .unwrap()
            .unwrap();
        assert_eq!(p.status, ParticipantStatus::Pending);
        players.push(p.id);
    }
    assert_eq!(
        store
            .approve_participant(players[0])
            .await
            .unwrap()
            .unwrap()
            .status,
        ParticipantStatus::Registered
    );
    assert!(matches!(
        store.reject_participant(players[0]).await,
        Err(StoreError::ParticipantState)
    ));
    assert_eq!(
        store
            .approve_participant(players[1])
            .await
            .unwrap()
            .unwrap()
            .status,
        ParticipantStatus::Waitlisted
    );
    assert_eq!(
        store
            .reject_participant(players[2])
            .await
            .unwrap()
            .unwrap()
            .status,
        ParticipantStatus::Rejected
    );
    assert!(matches!(
        store.approve_participant(players[2]).await,
        Err(StoreError::ParticipantState)
    ));
    let settlement = store.settle_check_in(tid).await.unwrap().unwrap();
    assert_eq!(settlement.absent[0].id, players[0]);
    assert_eq!(settlement.promoted[0].id, players[1]);
    assert!(store.settle_check_in(tid).await.unwrap().is_none());
    assert!(
        store
            .approve_participant(Uuid::new_v4())
            .await
            .unwrap()
            .is_none()
    );
    assert!(
        store
            .reject_participant(Uuid::new_v4())
            .await
            .unwrap()
            .is_none()
    );
}

async fn check_imported_schedule(store: &dyn AuthStore) {
    use api_public::store::{MatchEvidence, MatchImport, MatchSchedule, WorkflowCommit};
    let actor = store
        .create_user(&unique("referee"), None, "hash")
        .await
        .unwrap()
        .id;
    let game = store
        .create_game(GameInput {
            name: unique("league"),
            description: String::new(),
            images: vec![],
        })
        .await
        .unwrap();
    let tid = store
        .create_tournament(tournament_input(game.id))
        .await
        .unwrap()
        .id;
    let step = store
        .create_step(StepInput {
            tournament_id: tid,
            definition: step_definition(1, 1, 2, 1),
        })
        .await
        .unwrap()
        .unwrap();
    let schedule = MatchSchedule {
        venue: Some("Arena".into()),
        station: Some("Court 1".into()),
        duration_minutes: Some(30),
        ..Default::default()
    };
    let semifinal = MatchImport {
        schedule: Some(schedule.clone()),
        group_id: None,
        round: Some(1),
        bracket: None,
        next: Some(1),
        next_slot: Some(1),
        loser_next: None,
        loser_next_slot: None,
        number: Some(1),
        best_of: 1,
        scheduled_at: None,
        started_at: None,
        ended_at: None,
        status: MatchStatus::Scheduled,
        participants: vec![],
        games: vec![],
    };
    let final_match = MatchImport {
        round: Some(2),
        next: None,
        next_slot: None,
        ..semifinal.clone()
    };
    assert!(
        store
            .replace_step_matches(step.id, game.id, vec![semifinal, final_match])
            .await
            .unwrap()
    );
    let mut matches = store.list_matches(step.id, None, None).await.unwrap();
    matches.sort_by_key(|m| m.round);
    assert_eq!(matches[0].next_match_id, Some(matches[1].id));
    let mut updates = Vec::new();
    for found in &matches {
        let workflow = store.match_workflow(found.id).await.unwrap();
        assert_eq!(workflow.schedule, schedule);
        let mut next = workflow.clone();
        next.revision += 1;
        next.schedule.station = Some("Court 2".into());
        updates.push(WorkflowCommit {
            match_id: found.id,
            expected_revision: workflow.revision,
            expected_updated_at: found.updated_at.clone(),
            workflow: next,
            finish: None,
            games: None,
            archive_games: None,
        });
    }
    let mut invalid = updates.clone();
    invalid[1].expected_revision += 1;
    assert!(matches!(
        store.commit_schedule_batch(invalid).await,
        Err(StoreError::MatchState)
    ));
    for found in &matches {
        assert_eq!(
            store.match_workflow(found.id).await.unwrap().schedule,
            schedule
        );
    }
    store.commit_schedule_batch(updates.clone()).await.unwrap();
    for update in &updates {
        assert_eq!(
            store.match_workflow(update.match_id).await.unwrap(),
            update.workflow
        );
    }
    assert!(matches!(
        store.commit_schedule_batch(updates).await,
        Err(StoreError::MatchState)
    ));

    let evidence = MatchEvidence {
        id: Uuid::new_v4(),
        match_id: matches[0].id,
        actor_id: actor,
        filename: "scores.pdf".into(),
        media_type: "application/pdf".into(),
        bytes: b"%PDF-1.4 score sheet".to_vec(),
        created_at: matches[0].created_at.clone(),
    };
    assert!(store.match_evidence(evidence.id).await.unwrap().is_none());
    store.insert_match_evidence(evidence.clone()).await.unwrap();
    store.insert_match_evidence(evidence.clone()).await.unwrap();
    let corrected = MatchEvidence {
        bytes: b"%PDF-1.4 revised score sheet".to_vec(),
        ..evidence.clone()
    };
    assert!(matches!(
        store.insert_match_evidence(corrected).await,
        Err(StoreError::MatchState)
    ));
    let stored = store.match_evidence(evidence.id).await.unwrap().unwrap();
    assert_eq!(stored.bytes, evidence.bytes);
    assert_eq!(stored.actor_id, actor);
    assert_eq!(stored.match_id, matches[0].id);
}

#[tokio::test]
async fn memory_persists_imported_brackets_atomic_schedule_changes_and_evidence() {
    check_imported_schedule(&api_public::store::MemoryStore::new()).await;
}

#[tokio::test]
#[ignore = "requires migrated PostgreSQL (DATABASE_URL)"]
async fn postgres_persists_imported_brackets_atomic_schedule_changes_and_evidence() {
    check_imported_schedule(&store().await).await;
}

#[tokio::test]
#[ignore = "requires migrated PostgreSQL (DATABASE_URL)"]
async fn imported_tournament_indexes_remain_consistent_across_feed_updates() {
    use api_public::store::{
        ProjectedEntry, ProjectedGroup, ProjectedMatch, ProjectedMember, ProjectedParticipant,
        ProjectedStep, Projection,
    };
    let store = store().await;
    let tid = registration_tournament(&store, 2).await;
    let participant = ProjectedParticipant {
        external_id: "athlete".into(),
        display_name: "Competitor".into(),
        status: ParticipantStatus::Registered,
    };
    let member = ProjectedMember {
        participant: "athlete".into(),
        points: 4.0,
        final_rank: Some(1),
        status: StepParticipantStatus::Qualified,
    };
    let entry = ProjectedEntry {
        participant: "athlete".into(),
        stats: serde_json::json!({}),
        points: 4.0,
        rank: Some(1),
        result: Some(MatchResult::Win),
    };
    let found = ProjectedMatch {
        external_id: "qualifier".into(),
        round: Some(1),
        bracket: None,
        status: MatchStatus::Finished,
        started_at: None,
        ended_at: None,
        entries: vec![
            entry.clone(),
            ProjectedEntry {
                participant: "removed".into(),
                ..entry
            },
        ],
    };
    let group = ProjectedGroup {
        external_id: "A".into(),
        members: vec![
            member.clone(),
            ProjectedMember {
                participant: "removed".into(),
                ..member.clone()
            },
        ],
        matches: vec![found.clone()],
    };
    let group_b = ProjectedGroup {
        external_id: "B".into(),
        members: vec![member],
        matches: vec![found],
    };
    let mut feed = Projection {
        status: TournamentStatus::Ongoing,
        participants: vec![participant.clone(), participant],
        steps: vec![ProjectedStep {
            external_id: "qualifying".into(),
            definition: step_definition(1, 2, 2, 1),
            status: StepStatus::Ongoing,
            groups: vec![group, group_b],
        }],
    };
    assert!(
        !store
            .project_external(Uuid::new_v4(), feed.clone())
            .await
            .unwrap()
    );
    assert!(store.project_external(tid, feed.clone()).await.unwrap());
    let imports = store.imports();
    let first = imports.tournament(tid).await.unwrap();
    assert_eq!(first.participants.len(), 1);
    let entrant = &first.participants[0];
    assert_eq!(
        store
            .find_participant(entrant.id)
            .await
            .unwrap()
            .unwrap()
            .display_name
            .as_deref(),
        Some("Competitor")
    );
    let step = first.steps[0].id;
    let groups = store.list_step_groups(step).await.unwrap();
    assert_eq!(groups.len(), 2);
    assert_eq!(store.list_step_participants(step).await.unwrap().len(), 1);
    assert_eq!(store.list_matches(step, None, None).await.unwrap().len(), 1);
    assert_eq!(
        store
            .list_step_match_participants(step)
            .await
            .unwrap()
            .len(),
        1
    );
    assert_eq!(
        store.participant_points(tid).await.unwrap()[&entrant.id],
        4.0
    );

    feed.participants.truncate(1);
    feed.participants[0].display_name = "Renamed competitor".into();
    feed.status = TournamentStatus::Finished;
    assert!(store.project_external(tid, feed).await.unwrap());
    let updated = imports.owner(entrant.id).await.unwrap();
    assert_eq!(updated.participants[0].id, entrant.id);
    assert_eq!(updated.participants[0].registered_at, entrant.registered_at);
    assert_eq!(updated.matches[0].id, first.matches[0].id);
    assert_eq!(updated.matches[0].created_at, first.matches[0].created_at);
    assert_eq!(
        updated.participants[0].display_name.as_deref(),
        Some("Renamed competitor")
    );
    assert_eq!(
        imports.summary(tid).await.unwrap().status,
        TournamentStatus::Finished
    );
    imports.forget(tid).await;
    assert!(imports.owner(entrant.id).await.is_none());
    imports.save(&updated).await.unwrap();
    assert_eq!(imports.owner(updated.matches[0].id).await, Some(updated));
}

#[tokio::test]
#[ignore = "nécessite PostgreSQL migré (DATABASE_URL)"]
async fn prediction_config_and_cancellations_are_scoped_unique_and_idempotent() {
    use api_public::store::{
        CancellationReason, NewCancellation, PredictionConfigInput, PredictionMode, QuestionInput,
        QuestionKind,
    };
    let store = store().await;
    let tournament = store
        .create_tournament(tournament_input(game(&store).await))
        .await
        .unwrap();
    let pickem = store.pickem();
    let step = Uuid::new_v4();
    let input = |step_id, mode| PredictionConfigInput {
        tournament_id: tournament.id,
        step_id,
        mode,
        winner_points: 20.0,
        exact_score_bonus: 0.0,
        round_weights: vec![1.0, 2.5],
        locks_at: step_id.map(|_| "2099-01-01T00:00:00Z".to_string()),
    };

    // One setting per scope: saving again replaces it, a step setting sits next to the default.
    pickem
        .upsert_prediction_config(input(None, PredictionMode::Match))
        .await
        .unwrap();
    let default = pickem
        .upsert_prediction_config(input(None, PredictionMode::Combined))
        .await
        .unwrap();
    assert_eq!(default.mode, PredictionMode::Combined);
    assert_eq!(default.round_weights, vec![1.0, 2.5]);
    assert!(default.locks_at.is_none());
    let scoped = pickem
        .upsert_prediction_config(input(Some(step), PredictionMode::Bracket))
        .await
        .unwrap();
    assert_eq!(
        scoped.locks_at.as_deref(),
        Some("2099-01-01T00:00:00.000000Z")
    );
    let listed = pickem.list_prediction_configs(tournament.id).await.unwrap();
    assert_eq!(listed.len(), 2);
    assert!(listed[0].step_id.is_none() && listed[1].step_id == Some(step));
    // The database refuses an invalid scale whatever the API says.
    let mut bad = input(None, PredictionMode::Match);
    bad.winner_points = 0.0;
    assert!(pickem.upsert_prediction_config(bad).await.is_err());
    assert!(
        pickem
            .delete_prediction_config(tournament.id, step)
            .await
            .unwrap()
    );
    assert!(
        !pickem
            .delete_prediction_config(tournament.id, step)
            .await
            .unwrap()
    );

    // A cancellation is created once, survives replays and goes away if the question is solvable again.
    let actor_id = user(&store, "author").await;
    let question = |kind| QuestionInput {
        actor_id,
        tournament_id: tournament.id,
        kind,
        params: serde_json::json!({}),
        points: 10,
        opens_at: "2000-01-01T00:00:00Z".into(),
        locks_at: "2099-01-01T00:00:00Z".into(),
    };
    let first = pickem
        .create_question(question(QuestionKind::Ranking))
        .await
        .unwrap();
    let second = pickem
        .create_question(question(QuestionKind::YesNo))
        .await
        .unwrap();
    let voided = |q: &api_public::store::Question| NewCancellation {
        question_id: q.id,
        tournament_id: tournament.id,
        reason: CancellationReason::DataUnavailable,
        user_ids: vec![Uuid::new_v4()],
    };
    let created = pickem
        .sync_cancellations(tournament.id, vec![voided(&first), voided(&second)])
        .await
        .unwrap();
    assert_eq!(created.len(), 2);
    for _ in 0..2 {
        let again = pickem
            .sync_cancellations(tournament.id, vec![voided(&first), voided(&second)])
            .await
            .unwrap();
        assert!(again.is_empty());
    }
    assert_eq!(
        pickem
            .list_cancellations(tournament.id)
            .await
            .unwrap()
            .len(),
        2
    );
    let back = pickem
        .sync_cancellations(tournament.id, vec![voided(&second)])
        .await
        .unwrap();
    assert!(back.is_empty());
    let left = pickem.list_cancellations(tournament.id).await.unwrap();
    assert_eq!(left.len(), 1);
    assert_eq!(left[0].question_id, second.id);
    // Cancelled again later: a fresh record, announced once more.
    let again = pickem
        .sync_cancellations(tournament.id, vec![voided(&first), voided(&second)])
        .await
        .unwrap();
    assert_eq!(again.len(), 1);
    assert_eq!(again[0].question_id, first.id);

    // Predictions with an exact score are listed per match and per spectator, and the
    // tournament is queued for resolution.
    let fan = user(&store, "fan").await;
    let match_id = Uuid::new_v4();
    let saved = pickem
        .upsert_prediction(api_public::store::PredictionInput {
            user_id: fan,
            tournament_id: tournament.id,
            match_id,
            winner_id: Some(Uuid::new_v4()),
            ranking: None,
            score: Some(api_public::store::DuelScore {
                winner_games: 2,
                loser_games: 1,
            }),
        })
        .await
        .unwrap();
    assert_eq!(saved.score.unwrap().loser_games, 1);
    assert_eq!(
        pickem.list_match_predictions(match_id).await.unwrap(),
        vec![saved.clone()]
    );
    assert_eq!(
        pickem
            .list_user_predictions(fan, Some(tournament.id))
            .await
            .unwrap(),
        vec![saved.clone()]
    );
    assert_eq!(
        pickem.list_user_predictions(fan, None).await.unwrap(),
        vec![saved]
    );
    assert!(
        pickem
            .tournaments_to_resolve(10_000)
            .await
            .unwrap()
            .contains(&tournament.id)
    );
}

#[tokio::test]
#[ignore = "Requires a migrated PostgreSQL instance (DATABASE_URL)"]
async fn bracket_replacement_preserves_individual_picks_and_rejects_late_updates() {
    use api_public::store::{
        BracketPredictionInput, PredictionConfigInput, PredictionInput, PredictionMode,
    };

    let store = store().await;
    let tournament = insert_tournament(game(&store).await).await;
    let fan = user(&store, "bracket-fan").await;
    let (step, first, final_id, orbit, volt) = (
        Uuid::new_v4(),
        Uuid::new_v4(),
        Uuid::new_v4(),
        Uuid::new_v4(),
        Uuid::new_v4(),
    );
    let pickem = store.pickem();
    let config = |locks_at: &str| PredictionConfigInput {
        tournament_id: tournament,
        step_id: Some(step),
        mode: PredictionMode::Combined,
        winner_points: 10.0,
        exact_score_bonus: 5.0,
        round_weights: vec![1.0, 2.0],
        locks_at: Some(locks_at.into()),
    };
    let input = |winner| BracketPredictionInput {
        user_id: fan,
        tournament_id: tournament,
        step_id: step,
        locks_at: Some("2099-01-01T00:00:00.000000Z".into()),
        imported: true,
        match_revisions: Vec::new(),
        picks: vec![(first, volt), (final_id, winner)],
    };
    pickem
        .upsert_prediction_config(config("2099-01-01T00:00:00.000000Z"))
        .await
        .unwrap();
    let individual = pickem
        .upsert_prediction(PredictionInput {
            user_id: fan,
            tournament_id: tournament,
            match_id: first,
            winner_id: Some(orbit),
            ranking: None,
            score: None,
        })
        .await
        .unwrap();
    let initial = pickem.save_bracket_prediction(input(volt)).await.unwrap();
    assert_eq!(initial.len(), 2);
    assert_eq!(
        pickem.find_prediction(fan, first).await.unwrap(),
        Some(individual)
    );
    let replacement = pickem.save_bracket_prediction(input(orbit)).await.unwrap();
    assert_eq!(
        replacement
            .iter()
            .find(|row| row.match_id == final_id)
            .unwrap()
            .winner_id,
        Some(orbit)
    );
    assert_eq!(
        pickem
            .list_tournament_predictions(tournament)
            .await
            .unwrap()
            .len(),
        3
    );
    let before = pickem.list_bracket_predictions(fan, step).await.unwrap();
    pickem
        .upsert_prediction_config(config("2000-01-01T00:00:00.000000Z"))
        .await
        .unwrap();
    assert!(matches!(
        pickem.save_bracket_prediction(input(volt)).await,
        Err(StoreError::PredictionLocked)
    ));
    assert_eq!(
        pickem.list_bracket_predictions(fan, step).await.unwrap(),
        before
    );
}

#[tokio::test]
#[ignore = "nécessite PostgreSQL migré (DATABASE_URL)"]
async fn score_ledger_awards_seasons_and_groups_on_postgres() {
    use api_public::store::{
        AwardKind, InvitationAction, InvitationInput, InvitationType, LeaderboardFilter,
        LedgerQuery, LedgerReason, NewAward, PickOutcome, PredictionInput, Resolved, SeasonInput,
    };
    let store = store().await;
    let tournament = store
        .create_tournament(tournament_input(game(&store).await))
        .await
        .unwrap();
    let tid = tournament.id;
    let (fan, rival, outsider) = (
        user(&store, "fan").await,
        user(&store, "rival").await,
        user(&store, "outsider").await,
    );
    let pickem = store.pickem();
    let spectator = store.spectator();
    let predict = |user_id| PredictionInput {
        user_id,
        tournament_id: tid,
        match_id: Uuid::new_v4(),
        winner_id: Some(Uuid::new_v4()),
        ranking: None,
        score: None,
    };
    let fan_pick = pickem.upsert_prediction(predict(fan)).await.unwrap();
    let rival_pick = pickem.upsert_prediction(predict(rival)).await.unwrap();
    let outsider_pick = pickem.upsert_prediction(predict(outsider)).await.unwrap();
    let resolved = |id, outcome, points| Resolved {
        id,
        outcome,
        points,
    };
    let save = |picks: Vec<Resolved>, revision: &str| {
        pickem.save_resolution(
            tid,
            picks,
            Default::default(),
            false,
            Some(revision.to_string()),
        )
    };
    let mine = |user_id| LedgerQuery {
        user_id: Some(user_id),
        tournament_id: Some(tid),
        after: 0,
        limit: 100,
    };

    // A first result, then the same one replayed: one ledger row each.
    for _ in 0..2 {
        save(
            vec![
                resolved(fan_pick.id, PickOutcome::Correct, 10.0),
                resolved(rival_pick.id, PickOutcome::Incorrect, 0.0),
                resolved(outsider_pick.id, PickOutcome::Correct, 10.0),
            ],
            "r1",
        )
        .await
        .unwrap();
    }
    let ledger = spectator.list_ledger(mine(fan)).await.unwrap();
    assert_eq!(ledger.len(), 1);
    assert_eq!(ledger[0].reason, LedgerReason::Result);
    assert_eq!(ledger[0].subject_id, fan_pick.match_id);
    assert_eq!(ledger[0].old_outcome, PickOutcome::Pending);
    assert_eq!((ledger[0].old_points, ledger[0].new_points), (0.0, 10.0));
    assert_eq!(ledger[0].revision.as_deref(), Some("r1"));
    // A correction swaps the two, then the match is cancelled.
    save(
        vec![
            resolved(fan_pick.id, PickOutcome::Incorrect, 0.0),
            resolved(rival_pick.id, PickOutcome::Correct, 10.0),
        ],
        "r2",
    )
    .await
    .unwrap();
    save(vec![resolved(fan_pick.id, PickOutcome::Void, 0.0)], "r3")
        .await
        .unwrap();
    let ledger = spectator.list_ledger(mine(fan)).await.unwrap();
    let reasons: Vec<_> = ledger.iter().map(|e| e.reason).collect();
    assert_eq!(
        reasons,
        [
            LedgerReason::Result,
            LedgerReason::Correction,
            LedgerReason::Cancelled
        ]
    );
    let after = LedgerQuery {
        after: ledger[1].id,
        ..mine(fan)
    };
    assert_eq!(spectator.list_ledger(after).await.unwrap(), ledger[2..]);

    // Leaderboards filtered by tournaments and members.
    let board = |filter| pickem.leaderboard(filter, 10, 0);
    let pair = LeaderboardFilter {
        tournament_ids: Some(vec![tid]),
        user_ids: Some(vec![fan, rival]),
    };
    let ranks = board(pair).await.unwrap();
    assert_eq!(ranks.len(), 2);
    assert_eq!((ranks[0].user_id, ranks[0].rank), (rival, 1));
    let none = LeaderboardFilter {
        tournament_ids: Some(Vec::new()),
        user_ids: None,
    };
    assert!(board(none).await.unwrap().is_empty());
    let ranks = board(LeaderboardFilter::tournament(tid)).await.unwrap();
    assert_eq!(
        (ranks[0].rank, ranks[1].rank),
        (1, 1),
        "tied rival and outsider"
    );

    // Awards: granted once, revoked, restored; replays change nothing.
    let streak = |user_id| NewAward {
        user_id,
        tournament_id: tid,
        kind: AwardKind::Streak,
        level: 3,
    };
    let title = NewAward {
        kind: AwardKind::BestPredictor,
        level: 0,
        ..streak(rival)
    };
    let changes = spectator
        .sync_awards(tid, vec![streak(fan), title])
        .await
        .unwrap();
    assert_eq!((changes.granted.len(), changes.revoked.len()), (2, 0));
    let replay = spectator
        .sync_awards(tid, vec![streak(fan), title])
        .await
        .unwrap();
    assert_eq!(replay, Default::default());
    let changes = spectator.sync_awards(tid, vec![title]).await.unwrap();
    assert_eq!(changes.revoked.len(), 1);
    assert!(changes.revoked[0].revoked_at.is_some());
    assert_eq!(
        spectator
            .list_awards(Some(tid), None, false)
            .await
            .unwrap()
            .len(),
        1
    );
    let changes = spectator
        .sync_awards(tid, vec![streak(fan), title])
        .await
        .unwrap();
    assert_eq!(changes.granted.len(), 1);
    assert!(changes.granted[0].revoked_at.is_none());
    let all = spectator.list_awards(None, Some(fan), true).await.unwrap();
    assert_eq!(all.len(), 1, "restored, never duplicated");
    assert_eq!(
        spectator
            .sync_awards(tid, Vec::new())
            .await
            .unwrap()
            .revoked
            .len(),
        2
    );

    // Seasons: a tournament belongs to one season at most.
    let input = |name: &str| SeasonInput {
        name: name.into(),
        starts_at: "2026-01-01T00:00:00Z".into(),
        ends_at: "2026-06-01T00:00:00Z".into(),
    };
    let winter = spectator.create_season(input("Winter")).await.unwrap();
    let spring = spectator.create_season(input("Spring")).await.unwrap();
    let linked = spectator
        .add_season_tournament(winter.id, tid)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(linked.tournament_ids, vec![tid]);
    assert_eq!(linked.starts_at, "2026-01-01T00:00:00.000000Z");
    spectator
        .add_season_tournament(spring.id, tid)
        .await
        .unwrap();
    assert_eq!(
        spectator
            .find_season(spring.id)
            .await
            .unwrap()
            .unwrap()
            .tournament_ids,
        vec![tid]
    );
    assert!(
        spectator
            .find_season(winter.id)
            .await
            .unwrap()
            .unwrap()
            .tournament_ids
            .is_empty()
    );
    assert!(
        spectator
            .add_season_tournament(Uuid::new_v4(), tid)
            .await
            .unwrap()
            .is_none()
    );
    let renamed = spectator
        .update_season(spring.id, input("Spring 26"))
        .await
        .unwrap()
        .unwrap();
    assert_eq!(renamed.name, "Spring 26");
    assert!(
        spectator
            .update_season(Uuid::new_v4(), input("x"))
            .await
            .unwrap()
            .is_none()
    );
    assert!(spectator.list_seasons().await.unwrap().len() >= 2);
    assert!(
        spectator
            .remove_season_tournament(spring.id, tid)
            .await
            .unwrap()
    );
    assert!(
        !spectator
            .remove_season_tournament(spring.id, tid)
            .await
            .unwrap()
    );
    assert!(spectator.delete_season(winter.id).await.unwrap());
    assert!(!spectator.delete_season(winter.id).await.unwrap());

    // Groups: the owner is the first member; invitations add members once.
    let group = spectator.create_group(fan, "Friends".into()).await.unwrap();
    assert_eq!(group.member_ids, vec![fan]);
    let invite = |recipient| InvitationInput {
        kind: InvitationType::Group,
        resource_id: group.id,
        inviter_id: fan,
        recipient_id: Some(recipient),
        role: None,
        token_hash: None,
        max_uses: None,
        ttl: std::time::Duration::from_secs(3600),
    };
    let invitation = store.create_invitation(invite(rival)).await.unwrap();
    store
        .respond_invitation(invitation.id, rival, InvitationAction::Accept)
        .await
        .unwrap();
    let joined = spectator.find_group(group.id).await.unwrap().unwrap();
    assert_eq!(joined.member_ids, vec![fan, rival]);
    let twice = store.create_invitation(invite(rival)).await.unwrap();
    assert!(matches!(
        store
            .respond_invitation(twice.id, rival, InvitationAction::Accept)
            .await,
        Err(api_public::store::StoreError::AlreadyGroupMember)
    ));
    assert_eq!(
        spectator.list_user_groups(rival).await.unwrap()[0].id,
        group.id
    );
    let renamed = spectator
        .rename_group(group.id, "Crew".into())
        .await
        .unwrap()
        .unwrap();
    assert_eq!(renamed.name, "Crew");
    assert!(
        spectator
            .rename_group(Uuid::new_v4(), "x".into())
            .await
            .unwrap()
            .is_none()
    );
    assert!(
        spectator
            .remove_group_member(group.id, rival)
            .await
            .unwrap()
    );
    assert!(
        !spectator
            .remove_group_member(group.id, rival)
            .await
            .unwrap()
    );
    // A deleted group cannot be joined any more.
    let late = store.create_invitation(invite(outsider)).await.unwrap();
    assert!(spectator.delete_group(group.id).await.unwrap());
    assert!(!spectator.delete_group(group.id).await.unwrap());
    assert!(
        store
            .respond_invitation(late.id, outsider, InvitationAction::Accept)
            .await
            .is_err()
    );
}

#[tokio::test]
#[ignore = "needs DATABASE_URL"]
async fn follows_inbox_reminders_and_written_ledger_on_postgres() {
    use api_public::store::{
        NewInboxItem, PickOutcome, PredictionInput, QuestionInput, QuestionKind, Resolved,
    };
    let store = store().await;
    let game_id = game(&store).await;
    let tournament = store
        .create_tournament(TournamentInput {
            max_participants: 2,
            ..tournament_input(game_id)
        })
        .await
        .unwrap();
    let tid = tournament.id;
    let mut players = Vec::new();
    for name in ["p1", "p2"] {
        let user_id = user(&store, name).await;
        let participant = store
            .add_participant(ParticipantInput {
                tournament_id: tid,
                user_id: Some(user_id),
                tournament_team_id: None,
                responses: no_responses(),
            })
            .await
            .unwrap();
        players.push(participant.unwrap().id);
    }
    let step = store
        .create_step(StepInput {
            tournament_id: tid,
            definition: StepDefinition {
                format: StepFormat::SingleElim,
                match_type: MatchType::Duel,
                ..step_definition(1, 1, 2, 1)
            },
        })
        .await
        .unwrap()
        .unwrap();
    store
        .start_step(StepStart {
            step_id: step.id,
            groups: vec![players.clone()],
            seeds: Vec::new(),
        })
        .await
        .unwrap();
    let group = store.list_step_groups(step.id).await.unwrap()[0].id;
    let found = store
        .create_match(MatchInput {
            game_id,
            step_id: step.id,
            group_id: group,
            round: Some(1),
            bracket: None,
            next_match_id: None,
            best_of: 1,
            scheduled_at: Some("2031-05-01T12:00:00.000000Z".to_string()),
            participants: players.clone(),
        })
        .await
        .unwrap();
    let (fan, rival) = (user(&store, "fan").await, user(&store, "rival").await);
    let alerts = store.alerts();

    // Follows: idempotent, per match or for the whole tournament.
    assert!(alerts.follow(fan, tid, None).await.unwrap());
    assert!(!alerts.follow(fan, tid, None).await.unwrap());
    assert!(alerts.follow(rival, tid, Some(found.id)).await.unwrap());
    assert!(alerts.follow(fan, tid, Some(found.id)).await.unwrap());
    let mut all = alerts.tournament_follows(tid).await.unwrap();
    all.sort_by_key(|f| (f.user_id, f.match_id));
    assert_eq!(all.len(), 3);
    let mine = alerts.list_follows(fan).await.unwrap();
    assert_eq!(mine.len(), 2);
    assert!(alerts.unfollow(fan, tid, Some(found.id)).await.unwrap());
    assert!(!alerts.unfollow(fan, tid, Some(found.id)).await.unwrap());
    assert_eq!(alerts.list_follows(fan).await.unwrap()[0].match_id, None);

    // Inbox: one row per fact, unread counts by category, reads that do not move the date.
    let item = |key: &str, category: &str| NewInboxItem {
        user_id: fan,
        kind: "prediction.points".into(),
        category: category.into(),
        key: key.into(),
        payload: serde_json::json!({ "ledger_id": 1 }),
        path: Some("/x".into()),
    };
    assert!(alerts.record_inbox(item("a", "predictions")).await.unwrap());
    assert!(!alerts.record_inbox(item("a", "predictions")).await.unwrap());
    assert!(alerts.record_inbox(item("b", "rankings")).await.unwrap());
    assert!(alerts.record_inbox(item("c", "rankings")).await.unwrap());
    let counts = alerts.unread_counts(fan).await.unwrap();
    assert_eq!(
        counts,
        [("predictions".to_string(), 1), ("rankings".to_string(), 2)]
    );
    let items = alerts.list_inbox(fan, false, 10, 0).await.unwrap();
    assert_eq!(items.len(), 3);
    assert_eq!(items[0].payload["ledger_id"], 1);
    let first = items.iter().find(|i| i.key == "a").unwrap().id;
    assert!(alerts.mark_inbox_read(fan, first).await.unwrap());
    let read_at = alerts
        .list_inbox(fan, false, 10, 0)
        .await
        .unwrap()
        .into_iter()
        .find(|i| i.id == first)
        .unwrap()
        .read_at;
    assert!(read_at.is_some());
    assert!(alerts.mark_inbox_read(fan, first).await.unwrap());
    assert!(!alerts.mark_inbox_read(rival, first).await.unwrap());
    assert!(alerts.mark_inbox_key_read(fan, "b").await.unwrap());
    assert!(!alerts.mark_inbox_key_read(fan, "b").await.unwrap());
    assert_eq!(alerts.list_inbox(fan, true, 10, 0).await.unwrap().len(), 1);
    assert_eq!(alerts.mark_all_inbox_read(fan).await.unwrap(), 1);
    assert!(alerts.unread_counts(fan).await.unwrap().is_empty());
    assert_eq!(alerts.list_inbox(fan, false, 1, 1).await.unwrap().len(), 1);

    // Reminders: the match and a question inside the window, nothing outside it.
    let question = store
        .pickem()
        .create_question(QuestionInput {
            actor_id: user(&store, "author").await,
            tournament_id: tid,
            kind: QuestionKind::TournamentWinner,
            params: serde_json::json!({}),
            points: 30,
            opens_at: "2031-04-01T00:00:00.000000Z".into(),
            locks_at: "2031-05-01T12:03:00.000000Z".into(),
        })
        .await
        .unwrap();
    let (from, to) = ("2031-05-01T11:50:00.000000Z", "2031-05-01T12:05:00.000000Z");
    let due = alerts.due_match_reminders(from, to).await.unwrap();
    let due = due.iter().find(|d| d.match_id == found.id).unwrap();
    assert_eq!((due.tournament_id, due.step_id), (tid, step.id));
    assert_eq!(due.locks_at, "2031-05-01T12:00:00.000000Z");
    let questions = alerts.due_question_reminders(from, to).await.unwrap();
    let asked = questions
        .iter()
        .find(|d| d.question.id == question.id)
        .unwrap();
    assert_eq!(asked.tournament_name, tournament.name);
    let later = ("2031-05-01T12:05:00.000000Z", "2031-05-01T12:20:00.000000Z");
    assert!(
        !alerts
            .due_match_reminders(later.0, later.1)
            .await
            .unwrap()
            .iter()
            .any(|d| d.match_id == found.id)
    );
    assert!(
        !alerts
            .due_question_reminders(later.0, later.1)
            .await
            .unwrap()
            .iter()
            .any(|d| d.question.id == question.id)
    );

    // A resolution returns the score history rows it wrote, none when replayed.
    let pick = store
        .pickem()
        .upsert_prediction(PredictionInput {
            user_id: fan,
            tournament_id: tid,
            match_id: found.id,
            winner_id: Some(players[0]),
            ranking: None,
            score: None,
        })
        .await
        .unwrap();
    let save = || {
        store.pickem().save_resolution(
            tid,
            vec![Resolved {
                id: pick.id,
                outcome: PickOutcome::Correct,
                points: 10.0,
            }],
            Default::default(),
            false,
            None,
        )
    };
    let written = save().await.unwrap();
    assert_eq!(written.len(), 1);
    assert_eq!(
        (
            written[0].user_id,
            written[0].subject_id,
            written[0].new_points
        ),
        (fan, found.id, 10.0)
    );
    assert!(save().await.unwrap().is_empty());
}

#[tokio::test]
#[ignore = "nécessite PostgreSQL migré (DATABASE_URL)"]
async fn binary_pictures_follow_profiles_galleries_and_copied_teams() {
    use api_public::store::{PictureKey, PictureKind, PictureStore};

    let store = store().await;
    let owner = user(&store, "owner").await;
    let game_id = game(&store).await;
    let tournament_id = insert_tournament(game_id).await;
    let image = include_bytes!("../src/presets/1.png").to_vec();
    let key = |kind, id| PictureKey { kind, id, slot: 0 };
    let avatar = key(PictureKind::Users, owner);
    assert!(
        store
            .find_profile(owner)
            .await
            .unwrap()
            .unwrap()
            .picture_url
            .is_none()
    );
    store
        .set_picture(avatar, Some(image.clone()))
        .await
        .unwrap();
    let profile = store.find_profile(owner).await.unwrap().unwrap();
    assert_eq!(
        profile.picture_url,
        Some(format!("/pictures/users/{owner}"))
    );
    assert_eq!(store.picture(avatar).await.unwrap(), Some(image.clone()));
    store.set_picture(avatar, None).await.unwrap();
    assert!(
        store
            .find_profile(owner)
            .await
            .unwrap()
            .unwrap()
            .picture_url
            .is_none()
    );

    let gallery = key(PictureKind::Games, game_id);
    let last = PictureKey { slot: 9, ..gallery };
    store.set_picture(last, Some(image.clone())).await.unwrap();
    store
        .set_picture(gallery, Some(image.clone()))
        .await
        .unwrap();
    store.set_picture(gallery, None).await.unwrap();
    assert_eq!(
        store.find_game(game_id).await.unwrap().unwrap().images,
        [format!("/pictures/games/{game_id}?slot=9")]
    );
    assert_eq!(store.picture(last).await.unwrap(), Some(image.clone()));

    let banner = key(PictureKind::Tournaments, tournament_id);
    store
        .set_picture(banner, Some(image.clone()))
        .await
        .unwrap();
    assert_eq!(
        store
            .find_tournament(tournament_id)
            .await
            .unwrap()
            .unwrap()
            .picture_url,
        Some(format!("/pictures/tournaments/{tournament_id}"))
    );

    let team = store
        .create_team(team_input(game_id, &unique("club"), owner))
        .await
        .unwrap();
    let logo = key(PictureKind::Teams, team.id);
    store.set_picture(logo, Some(image.clone())).await.unwrap();
    let team = store.find_team(team.id).await.unwrap().unwrap();
    let copy = store
        .create_tournament_team(TournamentTeamInput {
            tournament_id,
            team_id: Some(team.id),
            name: team.name,
            tag: team.tag,
            picture_url: team.picture_url,
            owner_id: owner,
            members: vec![(owner, TeamRole::Owner)],
        })
        .await
        .unwrap();
    store.set_picture(logo, None).await.unwrap();
    assert_eq!(
        copy.picture_url,
        Some(format!("/pictures/tournament-teams/{}", copy.id))
    );
    assert_eq!(
        store
            .picture(key(PictureKind::TournamentTeams, copy.id))
            .await
            .unwrap(),
        Some(image)
    );
}

#[tokio::test]
#[ignore = "nécessite PostgreSQL migré (DATABASE_URL)"]
async fn pickem_audit_records_unanswered_questions_and_only_decision_changes() {
    use api_public::resolution::resolve_tournament;
    use api_public::store::{QuestionInput, QuestionKind, QuestionResults, Resolution, Truth};

    let store = store().await;
    let pool = sqlx::PgPool::connect(&std::env::var("DATABASE_URL").unwrap())
        .await
        .unwrap();
    let actor_id = user(&store, "author").await;
    let tid = store
        .create_tournament(tournament_input(game(&store).await))
        .await
        .unwrap()
        .id;
    let question = store
        .pickem()
        .create_question(QuestionInput {
            actor_id,
            tournament_id: tid,
            kind: QuestionKind::TournamentWinner,
            params: serde_json::json!({}),
            points: 30,
            opens_at: "2000-01-01T00:00:00Z".into(),
            locks_at: "2099-01-01T00:00:00Z".into(),
        })
        .await
        .unwrap();
    resolve_tournament(&store, tid).await.unwrap();
    let publish = |decision| {
        store.pickem().save_resolution(
            tid,
            vec![],
            QuestionResults {
                answers: vec![],
                decisions: [(question.id, decision)].into(),
            },
            false,
            None,
        )
    };
    let a = Uuid::new_v4();
    let b = Uuid::new_v4();
    let winners = |ids| Resolution::Known(Truth::Participants(ids));
    let (left, right) = tokio::join!(publish(winners(vec![a, b])), publish(winners(vec![b, a])));
    left.unwrap();
    right.unwrap();
    publish(winners(vec![a])).await.unwrap();
    publish(Resolution::Pending).await.unwrap();
    publish(Resolution::Pending).await.unwrap();
    store
        .set_tournament_status(tid, TournamentStatus::Cancelled)
        .await
        .unwrap();
    for _ in 0..2 {
        let report = resolve_tournament(&store, tid).await.unwrap().unwrap();
        assert_eq!(report.answers, 0);
    }
    let events = sqlx::query_as::<_, (String, Option<Uuid>, String, Option<String>)>(
        "SELECT event, actor_id, payload::text, revision FROM pickem_audit
         WHERE tournament_id = $1 AND question_id = $2 ORDER BY id",
    )
    .bind(tid)
    .bind(question.id)
    .fetch_all(&pool)
    .await
    .unwrap();
    assert_eq!(
        events.iter().map(|row| row.0.as_str()).collect::<Vec<_>>(),
        ["created", "known", "known", "pending", "void"]
    );
    assert_eq!(events[0].1, Some(actor_id));
    let payload =
        |index: usize| serde_json::from_str::<serde_json::Value>(&events[index].2).unwrap();
    assert_eq!(payload(0)["points"], 30);
    assert_eq!(payload(2)["result"]["participants"], serde_json::json!([a]));
    assert!(events[1..].iter().all(|row| row.1.is_none()));
    assert_eq!(payload(4)["result"], "tournament_cancelled");
    assert!(events[4].3.is_some());
}
