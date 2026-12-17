//! Alertes des spectateurs en mémoire, pour [`MemoryStore`](super::MemoryStore).

use async_trait::async_trait;
use std::collections::BTreeMap;
use uuid::Uuid;

use super::alerts::{AlertStore, DueMatch, DueQuestion, Follow, InboxItem, NewInboxItem};
use super::{MatchStatus, MemoryStore, StoreError, TournamentStatus, now_rfc3339};

fn over(status: TournamentStatus) -> bool {
    matches!(
        status,
        TournamentStatus::Finished | TournamentStatus::Cancelled
    )
}

#[async_trait]
impl AlertStore for MemoryStore {
    async fn follow(
        &self,
        user_id: Uuid,
        tournament_id: Uuid,
        match_id: Option<Uuid>,
    ) -> Result<bool, StoreError> {
        let mut state = self.state();
        let known = state.follows.iter().any(|f| {
            f.user_id == user_id && f.tournament_id == tournament_id && f.match_id == match_id
        });
        if !known {
            state.follows.push(Follow {
                tournament_id,
                match_id,
                created_at: now_rfc3339(),
                user_id,
            });
        }
        Ok(!known)
    }

    async fn unfollow(
        &self,
        user_id: Uuid,
        tournament_id: Uuid,
        match_id: Option<Uuid>,
    ) -> Result<bool, StoreError> {
        let mut state = self.state();
        let before = state.follows.len();
        state.follows.retain(|f| {
            !(f.user_id == user_id && f.tournament_id == tournament_id && f.match_id == match_id)
        });
        Ok(state.follows.len() < before)
    }

    async fn list_follows(&self, user_id: Uuid) -> Result<Vec<Follow>, StoreError> {
        let state = self.state();
        let mut follows: Vec<Follow> = state
            .follows
            .iter()
            .filter(|f| f.user_id == user_id)
            .cloned()
            .collect();
        follows.reverse();
        Ok(follows)
    }

    async fn tournament_follows(&self, tournament_id: Uuid) -> Result<Vec<Follow>, StoreError> {
        let state = self.state();
        Ok(state
            .follows
            .iter()
            .filter(|f| f.tournament_id == tournament_id)
            .cloned()
            .collect())
    }

    async fn record_inbox(&self, item: NewInboxItem) -> Result<bool, StoreError> {
        let mut state = self.state();
        if state
            .inbox
            .iter()
            .any(|(user, i)| *user == item.user_id && i.key == item.key)
        {
            return Ok(false);
        }
        state.inbox.push((
            item.user_id,
            InboxItem {
                id: Uuid::new_v4(),
                kind: item.kind,
                category: item.category,
                payload: item.payload,
                path: item.path,
                created_at: now_rfc3339(),
                read_at: None,
                key: item.key,
            },
        ));
        Ok(true)
    }

    async fn list_inbox(
        &self,
        user_id: Uuid,
        unread_only: bool,
        limit: i64,
        offset: i64,
    ) -> Result<Vec<InboxItem>, StoreError> {
        let state = self.state();
        Ok(state
            .inbox
            .iter()
            .rev()
            .filter(|(user, i)| *user == user_id && (!unread_only || i.read_at.is_none()))
            .skip(usize::try_from(offset).unwrap_or(0))
            .take(usize::try_from(limit).unwrap_or(0))
            .map(|(_, i)| i.clone())
            .collect())
    }

    async fn unread_counts(&self, user_id: Uuid) -> Result<Vec<(String, i64)>, StoreError> {
        let state = self.state();
        let mut counts: BTreeMap<String, i64> = BTreeMap::new();
        for (_, item) in state
            .inbox
            .iter()
            .filter(|(user, i)| *user == user_id && i.read_at.is_none())
        {
            *counts.entry(item.category.clone()).or_default() += 1;
        }
        Ok(counts.into_iter().collect())
    }

    async fn mark_inbox_read(&self, user_id: Uuid, id: Uuid) -> Result<bool, StoreError> {
        let mut state = self.state();
        let now = now_rfc3339();
        match state
            .inbox
            .iter_mut()
            .find(|(user, i)| *user == user_id && i.id == id)
        {
            Some((_, item)) => {
                item.read_at.get_or_insert(now);
                Ok(true)
            }
            None => Ok(false),
        }
    }

    async fn mark_all_inbox_read(&self, user_id: Uuid) -> Result<u64, StoreError> {
        let mut state = self.state();
        let now = now_rfc3339();
        let mut marked = 0;
        for (_, item) in state
            .inbox
            .iter_mut()
            .filter(|(user, i)| *user == user_id && i.read_at.is_none())
        {
            item.read_at = Some(now.clone());
            marked += 1;
        }
        Ok(marked)
    }

    async fn mark_inbox_key_read(&self, user_id: Uuid, key: &str) -> Result<bool, StoreError> {
        let mut state = self.state();
        let now = now_rfc3339();
        match state
            .inbox
            .iter_mut()
            .find(|(user, i)| *user == user_id && i.key == key && i.read_at.is_none())
        {
            Some((_, item)) => {
                item.read_at = Some(now);
                Ok(true)
            }
            None => Ok(false),
        }
    }

    async fn due_match_reminders(&self, from: &str, to: &str) -> Result<Vec<DueMatch>, StoreError> {
        let state = self.state();
        let mut due = Vec::new();
        for found in &state.matches {
            let Some(at) = found.scheduled_at.as_deref() else {
                continue;
            };
            if found.status != MatchStatus::Scheduled
                || state.archived_matches.contains(&found.id)
                || at <= from
                || at > to
            {
                continue;
            }
            let Some(step) = state.steps.iter().find(|s| s.id == found.step_id) else {
                continue;
            };
            let Some(tournament) = state
                .tournaments
                .iter()
                .find(|t| t.id == step.tournament_id && !over(t.status))
            else {
                continue;
            };
            due.push(DueMatch {
                match_id: found.id,
                tournament_id: tournament.id,
                tournament_name: tournament.name.clone(),
                step_id: step.id,
                locks_at: at.to_string(),
            });
        }
        due.sort_by(|a, b| {
            a.locks_at
                .cmp(&b.locks_at)
                .then(a.match_id.cmp(&b.match_id))
        });
        Ok(due)
    }

    async fn due_question_reminders(
        &self,
        from: &str,
        to: &str,
    ) -> Result<Vec<DueQuestion>, StoreError> {
        let open: Vec<(uuid::Uuid, String)> = {
            let state = self.state();
            state
                .tournaments
                .iter()
                .filter(|t| !over(t.status) && !state.pickem_locks.contains(&t.id))
                .map(|t| (t.id, t.name.clone()))
                .collect()
        };
        let pickem = self.pickem.state();
        let mut due: Vec<DueQuestion> = pickem
            .questions
            .iter()
            .filter(|q| q.opens_at.as_str() <= from && q.locks_at.as_str() > from)
            .filter(|q| q.locks_at.as_str() <= to)
            .filter_map(|q| {
                let (_, name) = open.iter().find(|(id, _)| *id == q.tournament_id)?;
                Some(DueQuestion {
                    question: q.clone(),
                    tournament_name: name.clone(),
                })
            })
            .collect();
        due.sort_by(|a, b| {
            a.question
                .locks_at
                .cmp(&b.question.locks_at)
                .then(a.question.id.cmp(&b.question.id))
        });
        Ok(due)
    }
}
