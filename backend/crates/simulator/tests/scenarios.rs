//! Scénarios joués de bout en bout contre une vraie API publique en mémoire, servie en HTTP sur
//! un port local, avec le connecteur jsonfile et une boucle de résolution (le rôle
//! d'api-internal).

#[path = "../../../test-support/http.rs"]
mod test_server;

use api_public::config::AuthConfig;
use api_public::projection::StoreProjector;
use api_public::store::{AuthStore, MemoryStore, Role};
use api_public::{AppState, app};
use connectors::ConnectorRegistry;
use connectors::json_file::JsonFileConnector;
use connectors::sync::{MemorySyncStore, SyncPolicy, SyncService};
use simulator::actors::{Account, Bootstrap, PASSWORD, local};
use simulator::client::{SimError, SimResult};
use simulator::{Options, Report, Scenario, run};
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

struct MemoryBootstrap(Arc<MemoryStore>);

impl Bootstrap for MemoryBootstrap {
    async fn ensure(&self, accounts: &[Account], admin: &Account) -> SimResult<()> {
        let hash =
            api_public::auth::hash_password(PASSWORD).map_err(|e| SimError(e.to_string()))?;
        for account in accounts.iter().chain([admin]) {
            let _ = self
                .0
                .create_user(&account.username, Some(&account.email), &hash)
                .await;
            self.0.verify_email(&account.username);
        }
        self.0.set_role(&admin.username, Role::Admin);
        Ok(())
    }
}

/// API en mémoire servie en HTTP ; la résolution tourne toutes les 50 ms.
struct Server {
    _http: test_server::TestServer,
    url: String,
    store: Arc<MemoryStore>,
    json_dir: PathBuf,
    resolver: tokio::task::JoinHandle<()>,
}

impl Drop for Server {
    fn drop(&mut self) {
        self.resolver.abort();
        let _ = std::fs::remove_dir_all(&self.json_dir);
    }
}

fn serve() -> Server {
    let store = Arc::new(MemoryStore::new());
    let json_dir = std::env::temp_dir().join(format!("simulator-{}", uuid_like()));
    std::fs::create_dir_all(&json_dir).unwrap();
    let shared: Arc<dyn AuthStore> = store.clone();
    let sync = SyncService::new(
        ConnectorRegistry::new().register(Arc::new(JsonFileConnector::new(json_dir.clone()))),
        Arc::new(MemorySyncStore::new().with_projection_cache(store.imports().cache())),
        SyncPolicy::default(),
    )
    .with_projector(Arc::new(StoreProjector::new(shared.clone()).with_bus(
        Arc::new(infra::MemoryBus::new()),
        Arc::new(infra::MemoryLive::new()),
    )));
    let config = AuthConfig {
        jwt_secret: "simulator-tests-secret-0123456789abcdef".into(),
        access_token_ttl: Duration::from_secs(900),
        refresh_token_ttl: Duration::from_secs(3600),
    };
    let state = AppState::new(shared.clone(), config)
        .unwrap()
        .with_sync(Arc::new(sync));
    let http = test_server::start!(move || app(state.clone()));
    let url = format!("http://{}", http.addr);
    let resolver = tokio::spawn(async move {
        loop {
            let _ = api_public::resolution::resolve_pending(shared.as_ref(), 100).await;
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    });
    Server {
        _http: http,
        url,
        store,
        json_dir,
        resolver,
    }
}

fn uuid_like() -> String {
    format!(
        "{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    )
}

fn options(server: &Server, scenario: &str, extra: &[&str]) -> Options {
    let mut args: Vec<String> = [
        "--scenario",
        scenario,
        "--target",
        &server.url,
        "--speed",
        "x100000",
        "--seed",
        "7",
        "--settle-timeout",
        "30",
    ]
    .iter()
    .map(|s| s.to_string())
    .collect();
    args.extend(extra.iter().map(|s| s.to_string()));
    Options::parse(&args, |_| None).unwrap()
}

async fn play(server: &Server, options: &Options) -> Report {
    play_with(server, options, None).await
}

async fn play_with(
    server: &Server,
    options: &Options,
    source: Option<&dyn connectors::TournamentConnector>,
) -> Report {
    let report = run(options, &MemoryBootstrap(server.store.clone()), source)
        .await
        .unwrap_or_else(|err| panic!("{err}"));
    assert!(report.failures().is_empty(), "{:?}", report.failures());
    report
}

/// Tournoi terminé au format d'une source réelle (double élimination à quatre, rondes du
/// repêchage négatives, grande finale), avec des noms fictifs : ce que rejoue `--startgg`.
fn finished_cup() -> serde_json::Value {
    let m = |id: &str, round: i64, a: &str, b: &str, won: &str| {
        serde_json::json!({
            "external_id": id, "phase_id": "bracket", "group_id": "bracket-1", "round": round,
            "round_label": if id == "gf" { "Grand Final" } else { "Round" },
            "state": "completed", "started_at": 1_767_225_600, "completed_at": 1_767_229_200,
            "slots": [{ "entrant_id": a, "score": if a == won { 2 } else { 0 } },
                      { "entrant_id": b, "score": if b == won { 2 } else { 0 } }],
            "winner_entrant_id": won, "forfeit": false, "games": [],
        })
    };
    let entrant = |id: &str, seed: u32| {
        serde_json::json!({ "external_id": id, "name": format!("Équipe {id}"), "seed": seed,
                            "players": [] })
    };
    serde_json::json!({
        "provider": "startgg", "external_id": "open-cup", "name": "Open Cup fictive",
        "starts_at": 1_767_225_600, "state": "completed",
        "events": [{
            "external_id": "main", "name": "Tableau", "game": "Simulated Arena",
            "state": "completed", "entrant_count": 4,
            "phases": [{ "external_id": "bracket", "name": "Bracket", "order": 1,
                         "format": "double_elimination", "state": "completed",
                         "groups": [{ "external_id": "bracket-1", "label": "1",
                                      "format": "double_elimination", "state": "completed",
                                      "url": null }] }],
            "entrants": [entrant("a", 1), entrant("b", 2), entrant("c", 3), entrant("d", 4)],
            "matches": [
                m("w1", 1, "a", "d", "a"), m("w2", 1, "b", "c", "c"), m("w3", 2, "a", "c", "a"),
                m("l1", -1, "d", "b", "b"), m("l2", -2, "c", "b", "c"), m("gf", 3, "a", "c", "a"),
            ],
            "standings": [{ "entrant_id": "a", "placement": 1 }, { "entrant_id": "c", "placement": 2 },
                          { "entrant_id": "b", "placement": 3 }, { "entrant_id": "d", "placement": 4 }],
        }],
    })
}

#[actix_web::test]
async fn teams_register_unique_duos_and_complete_a_round_robin() {
    let server = serve();
    let options = options(&server, "teams", &["--tag", "duos", "--spectators", "6"]);
    let report = play(&server, &options).await;
    let played = &report.tournaments[0];
    assert_eq!(played.matches, 6);
    assert_eq!(played.standings.len(), 4);
    assert!(
        played
            .standings
            .iter()
            .all(|(name, points)| name.starts_with("duos · Duo ") && *points > 0.0)
    );
    assert!(played.predictions > 0);
    assert_eq!(played.late_rejected, played.waves);
    let teams = server
        .store
        .list_tournament_teams(played.tournament_id.parse().unwrap(), 10, 0)
        .await
        .unwrap();
    assert_eq!(teams.len(), 4);
    let mut ids = std::collections::HashSet::new();
    for team in teams {
        let roster = server
            .store
            .list_tournament_team_members(team.id)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(roster.len(), 2);
        for member in roster {
            assert!(ids.insert(member.user_id));
        }
    }
}

#[actix_web::test]
async fn the_demo_plays_every_format_and_the_offline_league() {
    let server = serve();
    let dir = server.json_dir.display().to_string();
    let source_dir = server.json_dir.join("source");
    std::fs::create_dir_all(&source_dir).unwrap();
    std::fs::write(source_dir.join("open-cup.json"), finished_cup().to_string()).unwrap();
    let source = JsonFileConnector::new(source_dir);
    let mut options = options(
        &server,
        "demo",
        &[
            "--json-dir",
            &dir,
            "--spectators",
            "6",
            "--startgg",
            "jsonfile://open-cup#main",
        ],
    );
    options.tag = Some("demo1".into());
    let report = play_with(&server, &options, Some(&source)).await;

    assert_eq!(report.tournaments.len(), 3);
    for played in &report.tournaments {
        assert!(played.matches > 0 && played.waves > 0, "{played:?}");
        assert_eq!(played.late_rejected, played.waves, "{}", played.name);
        assert!(played.predictions > 0);
        assert!(!played.standings.is_empty(), "{}", played.name);
        assert_eq!(played.spectators.len(), 6);
        assert!(
            played.spectators.iter().any(|(_, points)| *points > 0.0),
            "{}: {:?}",
            played.name,
            played.spectators
        );
    }
    assert_eq!(report.imports.len(), 2);
    for import in &report.imports {
        assert_eq!(
            import.open_matches, 2,
            "{}: les deux premiers matchs",
            import.slug
        );
        assert_eq!((import.predictions, import.answers), (12, 6));
        assert_eq!(import.spectators.len(), 6);
        assert_eq!(import.wrong_points, 0);
        assert!(
            import.spectators.iter().any(|(_, p)| *p > 0.0),
            "{import:?}"
        );
    }
    assert_eq!(report.imports[1].slug, "replay-open-cup-demo1");
    assert!(report.imports[1].source.contains("jsonfile://open-cup"));
    let text = report.markdown();
    assert!(text.contains("## Ronde suisse demo1"), "{text}");
    assert!(text.contains("## Import sim-demo1"), "{text}");
    assert!(text.contains("## Import replay-open-cup-demo1"), "{text}");
    assert!(text.contains("## Meilleurs spectateurs"), "{text}");
}

/// Ce qu'une exécution décide, sans le préfixe ni les identifiants de l'exécution.
fn outcome(report: &Report) -> Vec<(String, Vec<(String, String)>)> {
    report
        .tournaments
        .iter()
        .map(|t| {
            let mut rows: Vec<(String, String)> = t
                .standings
                .iter()
                .chain(&t.spectators)
                .map(|(name, points)| (local(name).to_string(), points.to_string()))
                .collect();
            rows.sort();
            (t.format.name().to_string(), rows)
        })
        .collect()
}

#[actix_web::test]
async fn a_seed_replays_the_same_tournament() {
    let server = serve();
    let mut first = options(&server, "quick", &["--spectators", "4"]);
    first.tag = Some("seedA".into());
    let mut second = first.clone();
    second.tag = Some("seedB".into());
    let (a, b) = (play(&server, &first).await, play(&server, &second).await);
    assert_eq!(outcome(&a), outcome(&b));
    assert_eq!(first.scenario, Scenario::Quick);
}

#[actix_web::test]
async fn the_load_counts_writers_rejects_late_writes_and_checks_points() {
    let server = serve();
    let mut options = options(
        &server,
        "load",
        &[
            "--spectators",
            "150",
            "--concurrency",
            "32",
            "--players",
            "2",
        ],
    );
    options.tag = Some("load1".into());
    let report = play(&server, &options).await;
    let load = report.load.clone().expect("compte rendu de charge");
    assert!(
        load.failures().is_empty(),
        "{:?}\n{}",
        load.failures(),
        load.markdown()
    );
    assert_eq!(load.server_writers, 150);
    assert_eq!(load.expected_writers, 150);
    assert!(load.duplicates > 0 && load.changes > 0 && load.rejected_invalid > 0);
    assert_eq!(load.accepted, 150 + load.duplicates + load.changes);
    assert_eq!(load.late_sent, 50);
    assert!(load.p50_ms <= load.p95_ms && load.p95_ms <= load.p99_ms);
    assert!(load.propagation_ms > 0.0);
    assert!(report.markdown().contains("## Charge"));
}

#[actix_web::test]
async fn failures_name_their_cause() {
    let server = serve();
    let mut long = options(&server, "quick", &[]);
    long.tag = Some("a-very-long-tag-for-usernames".into());
    let err = run(&long, &MemoryBootstrap(server.store.clone()), None)
        .await
        .unwrap_err();
    assert!(err.0.contains("trop long"), "{err}");

    // Pas de résolution : le règlement des points attend en vain et le dit.
    server.resolver.abort();
    let mut stalled = options(&server, "ffa", &["--spectators", "2", "--players", "3"]);
    stalled.tag = Some("stall".into());
    stalled.settle_timeout = Duration::from_millis(300);
    let err = run(&stalled, &MemoryBootstrap(server.store.clone()), None)
        .await
        .unwrap_err();
    assert!(err.0.contains("api-internal"), "{err}");

    let mut load = options(&server, "load", &["--spectators", "3", "--players", "2"]);
    load.tag = Some("stall2".into());
    load.settle_timeout = Duration::from_millis(300);
    let err = run(&load, &MemoryBootstrap(server.store.clone()), None)
        .await
        .unwrap_err();
    assert!(err.0.contains("api-internal"), "{err}");

    // Mauvais mot de passe : la connexion échoue avec le nom du compte.
    struct NoAccounts;
    impl Bootstrap for NoAccounts {
        async fn ensure(&self, _: &[Account], _: &Account) -> SimResult<()> {
            Ok(())
        }
    }
    let mut ghost = options(&server, "quick", &[]);
    ghost.tag = Some("ghost".into());
    let err = run(&ghost, &NoAccounts, None).await.unwrap_err();
    assert!(err.0.contains("connexion de ghost.organizer"), "{err}");

    // Rejeu demandé sans source, puis source inconnue ou trop grande.
    let dir = server.json_dir.display().to_string();
    let mut replay = options(
        &server,
        "demo",
        &[
            "--json-dir",
            &dir,
            "--startgg",
            "jsonfile://absent",
            "--spectators",
            "1",
        ],
    );
    replay.tag = Some("nosrc".into());
    let bootstrap = MemoryBootstrap(server.store.clone());
    let err = run(&replay, &bootstrap, None).await.unwrap_err();
    assert!(err.0.contains("STARTGG_TOKEN"), "{err}");
    let source_dir = server.json_dir.join("bad-source");
    std::fs::create_dir_all(&source_dir).unwrap();
    let mut huge = finished_cup();
    huge["events"][0]["entrants"] = serde_json::Value::Array(
        (0..65)
            .map(|i| {
                serde_json::json!({ "external_id": format!("e{i}"), "name": format!("E{i}"),
                                         "seed": i, "players": [] })
            })
            .collect(),
    );
    std::fs::write(source_dir.join("huge.json"), huge.to_string()).unwrap();
    let source = JsonFileConnector::new(source_dir);
    for (spec, cause) in [
        ("jsonfile://absent", "jsonfile://absent"),
        ("jsonfile://huge#nope", "introuvable"),
        ("jsonfile://huge", "65 inscrits"),
    ] {
        let err = simulator::imports::replay(&source, spec, "t")
            .await
            .unwrap_err();
        assert!(err.0.contains(cause), "{spec}: {err}");
    }
}

#[test]
fn the_binary_explains_itself_and_refuses_bad_input() {
    let bin = env!("CARGO_BIN_EXE_simulator");
    let help = std::process::Command::new(bin)
        .arg("--help")
        .output()
        .unwrap();
    assert!(help.status.success());
    assert!(String::from_utf8_lossy(&help.stdout).contains("--scenario"));
    let bad = std::process::Command::new(bin)
        .args(["--scenario", "chess"])
        .output()
        .unwrap();
    assert!(!bad.status.success());
    assert!(String::from_utf8_lossy(&bad.stderr).contains("chess"));
    let no_db = std::process::Command::new(bin)
        .args(["--scenario", "quick"])
        .env_remove("DATABASE_URL")
        .output()
        .unwrap();
    assert!(String::from_utf8_lossy(&no_db.stderr).contains("--database-url"));
}
