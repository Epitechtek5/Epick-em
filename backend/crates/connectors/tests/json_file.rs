//! Le connecteur « fichiers JSON » du tutoriel (`docs/connecteurs.md`) branché sur la
//! synchronisation commune : import, puis résultat corrigé dans le fichier.

use connectors::ConnectorRegistry;
use connectors::json_file::JsonFileConnector;
use connectors::sync::{
    ChangeKind, MemorySyncStore, NewSource, SyncPolicy, SyncService, SyncStore,
};
use serde_json::Value;
use std::path::PathBuf;
use std::sync::Arc;

#[tokio::test]
async fn a_result_corrected_in_the_file_produces_one_change_event() {
    let dir = std::env::temp_dir().join(format!("epickem-json-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let file = dir.join("ligue-locale.json");
    std::fs::copy(
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/jsonfile/ligue-locale.json"),
        &file,
    )
    .unwrap();
    let registry = ConnectorRegistry::new().register(Arc::new(JsonFileConnector::new(&dir)));
    let store = Arc::new(MemorySyncStore::new());
    let sync = SyncService::new(registry, store.clone(), SyncPolicy::default());

    let (_, reference) = sync
        .registry()
        .resolve_url("jsonfile://ligue-locale")
        .await
        .unwrap();
    let (source, created) = sync
        .import(
            NewSource {
                reference,
                event_ids: vec!["principal".into()],
                tournament_id: None,
            },
            1_000,
        )
        .await
        .unwrap();
    assert!(created);
    assert!(source.capabilities.matches && source.capabilities.standings);
    assert!(!source.capabilities.incremental_sync);
    let initial = store.pending_changes(100).await.unwrap().len();

    // Rejouer sans changement : aucun événement.
    sync.sync_one(source.id, 2_000).await.unwrap();
    assert_eq!(store.pending_changes(100).await.unwrap().len(), initial);

    // Score corrigé dans le fichier : 3-1 devient 3-2.
    let mut json: Value = serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
    json["events"][0]["matches"][0]["slots"][1]["score"] = 2.into();
    std::fs::write(&file, serde_json::to_vec(&json).unwrap()).unwrap();
    let report = sync.sync_one(source.id, 3_000).await.unwrap();
    assert!(report.ok);
    let pending = store.pending_changes(100).await.unwrap();
    let new: Vec<_> = pending.iter().skip(initial).collect();
    assert_eq!(new.len(), 1, "{new:?}");
    assert_eq!(new[0].2.kind, ChangeKind::ResultCorrected);
    assert_eq!(new[0].2.match_id.as_deref(), Some("m1"));

    std::fs::remove_dir_all(&dir).unwrap();
}

#[tokio::test]
async fn configured_sources_search_and_import_only_selected_local_events() {
    use connectors::{ConnectorError, registry_from_lookup};
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/jsonfile");
    let registry = registry_from_lookup(
        |key| match key {
            "EXTERNAL_JSON_DIR" => Some(root.display().to_string()),
            "STARTGG_TOKEN" => Some(" test-only-token ".into()),
            _ => None,
        },
        Some(Arc::new(infra::MemoryCache::new())),
    )
    .unwrap();
    assert_eq!(registry.all().len(), 2);
    assert!(registry.get("startgg").is_some());
    let json = registry.get("jsonfile").unwrap();
    assert_eq!(json.display_name(), "Fichiers JSON");
    let results = json.search("  LIGUE ").await.unwrap();
    assert_eq!(results.len(), 1);
    let reference = json.resolve_url("jsonfile://ligue-locale").await.unwrap();
    assert_eq!(results[0], reference);
    assert!(json.search("unmatched").await.unwrap().is_empty());
    let events = json.list_events(&reference).await.unwrap();
    assert_eq!(events[0].name, "Tableau principal");
    let tournament = json
        .fetch(&reference, &[events[0].external_id.clone()])
        .await
        .unwrap();
    assert_eq!(tournament.events.len(), 1);
    assert_eq!(tournament.events[0].reference, events[0]);
    assert!(json.fetch(&reference, &[]).await.unwrap().events.is_empty());
    assert_eq!(
        json.fetch(&reference, &["absent".into()])
            .await
            .unwrap_err(),
        ConnectorError::NotFound
    );
    assert_eq!(
        json.resolve_url("jsonfile://unknown").await.unwrap_err(),
        ConnectorError::NotFound
    );
    assert!(matches!(
        json.resolve_url("https://example.test/").await,
        Err(ConnectorError::InvalidUrl(_))
    ));
    assert!(
        registry_from_lookup(|_| Some("  ".into()), None)
            .unwrap()
            .all()
            .is_empty()
    );
}

#[tokio::test]
async fn invalid_catalog_entries_do_not_hide_valid_search_results() {
    use connectors::{ConnectorError, TournamentConnector};
    let dir = std::env::temp_dir().join(format!("epickem-catalog-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&dir).unwrap();
    let fixture =
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/jsonfile/ligue-locale.json");
    std::fs::copy(fixture, dir.join("valid.json")).unwrap();
    std::fs::write(dir.join("invalid.json"), b"not a tournament").unwrap();
    std::fs::write(dir.join("notes.txt"), b"ignored").unwrap();
    let source = JsonFileConnector::new(&dir);
    let results = source.search("").await.unwrap();
    assert_eq!(results.len(), 1);
    assert_eq!(results[0].slug.as_deref(), Some("valid"));
    assert!(
        matches!(source.resolve_url("jsonfile://invalid").await, Err(ConnectorError::Unavailable(message)) if message.contains("invalid.json"))
    );
    std::fs::remove_dir_all(&dir).unwrap();
    assert!(matches!(
        source.search("league").await,
        Err(ConnectorError::Unavailable(_))
    ));
}

#[test]
fn partial_updates_require_a_snapshot_and_never_introduce_unselected_events() {
    use connectors::ConnectorError;
    use connectors::model::{EventStructure, ExternalDelta, ExternalTournament, MatchState};
    use connectors::sync::apply_delta;
    let mut snapshot: ExternalTournament =
        serde_json::from_slice(include_bytes!("fixtures/jsonfile/ligue-locale.json")).unwrap();
    let event = &mut snapshot.events[0];
    event.matches[0].state = MatchState::InProgress;
    let mut updated = event.matches[0].clone();
    updated.slots[0].score = Some(2);
    let delta = ExternalDelta::Partial {
        state: snapshot.state,
        structures: vec![(
            "unselected".into(),
            EventStructure {
                phases: vec![],
                entrants: vec![],
            },
        )],
        matches: vec![
            ("unselected".into(), updated.clone()),
            (event.reference.external_id.clone(), updated.clone()),
        ],
        standings: vec![("unselected".into(), vec![])],
    };
    assert!(matches!(
        apply_delta(None, delta.clone()),
        Err(ConnectorError::Unavailable(_))
    ));
    let (result, changes) = apply_delta(Some(&snapshot), delta).unwrap();
    assert_eq!(result.events.len(), 1);
    let mut expected = snapshot;
    expected.events[0].matches[0] = updated;
    assert_eq!(result, expected);
    assert!(
        changes.is_empty(),
        "in-progress scores do not settle predictions"
    );
}

#[tokio::test]
async fn failed_preparation_and_an_expired_lease_never_publish_uncommitted_results() {
    use async_trait::async_trait;
    use connectors::model::ExternalTournament;
    use connectors::sync::{ChangeEvent, ProjectionEntry, Projector};
    use std::sync::atomic::{AtomicUsize, Ordering};
    use uuid::Uuid;

    struct Project {
        store: Arc<MemorySyncStore>,
        attempts: AtomicUsize,
        commits: AtomicUsize,
    }

    #[async_trait]
    impl Projector for Project {
        async fn prepare(
            &self,
            tournament_id: Uuid,
            _: &ExternalTournament,
        ) -> Result<Vec<ProjectionEntry>, String> {
            match self.attempts.fetch_add(1, Ordering::SeqCst) {
                0 => return Err("unavailable projection".into()),
                1 => {
                    let source = self
                        .store
                        .find_by_tournament(tournament_id)
                        .await
                        .unwrap()
                        .unwrap();
                    // A second worker picks up the expired lease before the first can save.
                    self.store
                        .claim(source.id, 10_000, 30)
                        .await
                        .unwrap()
                        .unwrap();
                }
                _ => {}
            }
            Ok(Vec::new())
        }
        async fn committed(&self, _: Uuid, _: &[ChangeEvent]) {
            self.commits.fetch_add(1, Ordering::SeqCst);
        }
    }

    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/jsonfile");
    let registry = ConnectorRegistry::new().register(Arc::new(JsonFileConnector::new(root)));
    let store = Arc::new(MemorySyncStore::new());
    let projector = Arc::new(Project {
        store: store.clone(),
        attempts: AtomicUsize::new(0),
        commits: AtomicUsize::new(0),
    });
    let sync = SyncService::new(registry, store.clone(), SyncPolicy::default())
        .with_projector(projector.clone());
    let (_, reference) = sync
        .registry()
        .resolve_url("jsonfile://ligue-locale")
        .await
        .unwrap();
    let (source, _) = store
        .register(
            NewSource {
                reference,
                event_ids: vec!["principal".into()],
                tournament_id: Some(Uuid::new_v4()),
            },
            100,
        )
        .await
        .unwrap();

    let failed = sync.sync_one(source.id, 100).await.unwrap();
    assert!(!failed.ok);
    assert!(failed.error.unwrap().contains("unavailable projection"));
    let lost = sync.sync_one(source.id, 200).await.unwrap();
    assert!(!lost.ok);
    assert_eq!(
        lost.error.as_deref(),
        Some(connectors::sync::StoreError::LeaseLost.to_string().as_str())
    );
    assert!(
        store
            .find(source.id)
            .await
            .unwrap()
            .unwrap()
            .snapshot
            .is_none()
    );
    assert!(store.pending_changes(10).await.unwrap().is_empty());
    assert_eq!(projector.commits.load(Ordering::SeqCst), 0);

    let recovered = sync.sync_one(source.id, 11_000).await.unwrap();
    assert!(recovered.ok && recovered.changes > 0);
    assert!(
        store
            .find(source.id)
            .await
            .unwrap()
            .unwrap()
            .snapshot
            .is_some()
    );
    assert_eq!(projector.commits.load(Ordering::SeqCst), 1);
}
