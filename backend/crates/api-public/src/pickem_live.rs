//! Pick'em invalidations shared by the periodic worker and event consumers.
use crate::resolution::ResolutionReport;
use domain::events::{LiveMessage, live, topics};
use infra::LiveBus;
use serde_json::json;
use std::{collections::HashMap, sync::OnceLock};
use tokio::sync::Mutex;
use uuid::Uuid;

type Locks = HashMap<Uuid, Vec<Uuid>>;
static LOCKS: OnceLock<Mutex<Locks>> = OnceLock::new();

/// A fresh worker refreshes each tournament once; subsequent passes notify only transitions.
/// Pub/Sub is ephemeral: reconnecting clients must fetch authoritative API state.
pub async fn announce(bus: &dyn LiveBus, report: &ResolutionReport) {
    let mut states = LOCKS.get_or_init(Mutex::default).lock().await;
    let data = json!({"tournament_id": report.tournament_id});
    if states.get(&report.tournament_id) != Some(&report.locked) {
        let message = LiveMessage::new(
            topics::tournament(report.tournament_id),
            live::PREDICTIONS_UPDATED,
            data.clone(),
        );
        if let Err(err) = bus.broadcast(&message).await {
            eprintln!("pickem lock notification failed: {err}");
        } else {
            // Bound worker memory; clearing causes harmless conservative invalidations.
            if states.len() >= 10_000 {
                states.clear();
            }
            states.insert(report.tournament_id, report.locked.clone());
        }
    }
    drop(states);
    // `report.cancelled` only holds cancellations created by this pass, so none is repeated.
    for cancellation in &report.cancelled {
        crate::realtime::broadcast(
            bus,
            LiveMessage::new(
                topics::tournament(report.tournament_id),
                live::PICKEM_QUESTION_CANCELLED,
                json!({
                    "tournament_id": report.tournament_id,
                    "question_id": cancellation.question_id,
                    "reason": cancellation.reason.as_str(),
                }),
            ),
        )
        .await;
    }
    // Same for awards: only those this pass granted or revoked.
    for (event, awards) in [
        (live::AWARD_GRANTED, &report.awards.granted),
        (live::AWARD_REVOKED, &report.awards.revoked),
    ] {
        for award in awards {
            crate::realtime::broadcast(
                bus,
                LiveMessage::new(
                    topics::tournament(report.tournament_id),
                    event,
                    json!({
                        "tournament_id": report.tournament_id,
                        "user_id": award.user_id,
                        "kind": award.kind.as_str(),
                        "level": award.level,
                    }),
                ),
            )
            .await;
        }
    }
    if report.changed > 0 {
        crate::realtime::broadcast(
            bus,
            LiveMessage::new(
                topics::tournament(report.tournament_id),
                live::PICKEM_RESOLVED,
                data.clone(),
            ),
        )
        .await;
        for (topic, data) in [
            (topics::tournament(report.tournament_id), data),
            (topics::LEADERBOARD.into(), json!({})),
        ] {
            if let Err(err) = bus
                .broadcast(&LiveMessage::new(topic, live::LEADERBOARD_UPDATED, data))
                .await
            {
                eprintln!("pickem leaderboard notification failed: {err}");
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn a_clock_only_lock_change_is_announced_once() {
        let bus = infra::MemoryLive::new();
        let mut receiver = bus.subscribe();
        let mut report = ResolutionReport {
            tournament_id: Uuid::new_v4(),
            predictions: 1,
            answers: 0,
            settled: false,
            changed: 0,
            locked: vec![],
            cancelled: vec![],
            awards: Default::default(),
            ledger: Vec::new(),
        };
        announce(&bus, &report).await;
        receiver.recv().await.unwrap();
        announce(&bus, &report).await;
        assert!(receiver.try_recv().is_err());
        report.locked.push(Uuid::new_v4());
        announce(&bus, &report).await;
        assert_eq!(
            receiver.recv().await.unwrap().event,
            live::PREDICTIONS_UPDATED
        );
        announce(&bus, &report).await;
        assert!(receiver.try_recv().is_err());

        report.changed = 1;
        announce(&bus, &report).await;
        assert_eq!(receiver.recv().await.unwrap().event, live::PICKEM_RESOLVED);
        let tournament = receiver.recv().await.unwrap();
        assert_eq!(tournament.topic, topics::tournament(report.tournament_id));
        assert_eq!(
            tournament.data,
            json!({ "tournament_id": report.tournament_id })
        );
        let global = receiver.recv().await.unwrap();
        assert_eq!(global.topic, topics::LEADERBOARD);
        assert_eq!(global.data, json!({}));

        // A cancellation created by the pass is announced with its reason, ids only.
        let question_id = Uuid::new_v4();
        report.changed = 0;
        report.cancelled = vec![crate::store::Cancellation {
            question_id,
            tournament_id: report.tournament_id,
            reason: crate::store::CancellationReason::DataUnavailable,
            user_ids: vec![Uuid::new_v4()],
            created_at: String::new(),
        }];
        announce(&bus, &report).await;
        let cancelled = receiver.recv().await.unwrap();
        assert_eq!(cancelled.event, live::PICKEM_QUESTION_CANCELLED);
        assert_eq!(
            cancelled.data,
            json!({ "tournament_id": report.tournament_id, "question_id": question_id,
                    "reason": "data_unavailable" })
        );
        assert!(receiver.try_recv().is_err());

        // Award changes are announced once each, with their kind and level.
        report.cancelled.clear();
        let award = crate::store::Award {
            id: Uuid::new_v4(),
            user_id: Uuid::new_v4(),
            tournament_id: report.tournament_id,
            kind: crate::store::AwardKind::Streak,
            level: 3,
            awarded_at: String::new(),
            revoked_at: None,
        };
        report.awards.granted = vec![award.clone()];
        report.awards.revoked = vec![award.clone()];
        announce(&bus, &report).await;
        for event in [live::AWARD_GRANTED, live::AWARD_REVOKED] {
            let message = receiver.recv().await.unwrap();
            assert_eq!(message.event, event);
            assert_eq!(
                message.data,
                json!({ "tournament_id": report.tournament_id, "user_id": award.user_id,
                        "kind": "streak", "level": 3 })
            );
        }
        assert!(receiver.try_recv().is_err());
    }
}
