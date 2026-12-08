//! Saisons, groupes, historique et récompenses en mémoire, pour
//! [`MemoryStore`](super::MemoryStore).

use async_trait::async_trait;
use std::collections::BTreeSet;
use uuid::Uuid;

use super::spectator::{
    Award, AwardChanges, Group, LedgerEntry, LedgerQuery, NewAward, Season, SeasonInput,
    SpectatorStore,
};
use super::{MemoryStore, StoreError, now_rfc3339};

#[async_trait]
impl SpectatorStore for MemoryStore {
    async fn create_season(&self, input: SeasonInput) -> Result<Season, StoreError> {
        let now = now_rfc3339();
        let season = Season {
            id: Uuid::new_v4(),
            name: input.name,
            starts_at: input.starts_at,
            ends_at: input.ends_at,
            tournament_ids: Vec::new(),
            created_at: now.clone(),
            updated_at: now,
        };
        self.state().seasons.push(season.clone());
        Ok(season)
    }

    async fn find_season(&self, id: Uuid) -> Result<Option<Season>, StoreError> {
        Ok(self.state().seasons.iter().find(|s| s.id == id).cloned())
    }

    async fn list_seasons(&self) -> Result<Vec<Season>, StoreError> {
        let mut seasons = self.state().seasons.clone();
        seasons.sort_by(|a, b| b.starts_at.cmp(&a.starts_at).then(a.id.cmp(&b.id)));
        Ok(seasons)
    }

    async fn update_season(
        &self,
        id: Uuid,
        input: SeasonInput,
    ) -> Result<Option<Season>, StoreError> {
        let mut state = self.state();
        let Some(season) = state.seasons.iter_mut().find(|s| s.id == id) else {
            return Ok(None);
        };
        season.name = input.name;
        season.starts_at = input.starts_at;
        season.ends_at = input.ends_at;
        season.updated_at = now_rfc3339();
        Ok(Some(season.clone()))
    }

    async fn delete_season(&self, id: Uuid) -> Result<bool, StoreError> {
        let mut state = self.state();
        let before = state.seasons.len();
        state.seasons.retain(|s| s.id != id);
        Ok(state.seasons.len() != before)
    }

    async fn add_season_tournament(
        &self,
        season_id: Uuid,
        tournament_id: Uuid,
    ) -> Result<Option<Season>, StoreError> {
        let mut state = self.state();
        if !state.seasons.iter().any(|s| s.id == season_id) {
            return Ok(None);
        }
        for season in &mut state.seasons {
            season.tournament_ids.retain(|id| *id != tournament_id);
            if season.id == season_id {
                season.tournament_ids.push(tournament_id);
            }
        }
        Ok(state.seasons.iter().find(|s| s.id == season_id).cloned())
    }

    async fn remove_season_tournament(
        &self,
        season_id: Uuid,
        tournament_id: Uuid,
    ) -> Result<bool, StoreError> {
        let mut state = self.state();
        let Some(season) = state.seasons.iter_mut().find(|s| s.id == season_id) else {
            return Ok(false);
        };
        let before = season.tournament_ids.len();
        season.tournament_ids.retain(|id| *id != tournament_id);
        Ok(season.tournament_ids.len() != before)
    }

    async fn create_group(&self, owner_id: Uuid, name: String) -> Result<Group, StoreError> {
        let now = now_rfc3339();
        let group = Group {
            id: Uuid::new_v4(),
            name,
            owner_id,
            member_ids: vec![owner_id],
            created_at: now.clone(),
            updated_at: now,
        };
        self.state().groups.push(group.clone());
        Ok(group)
    }

    async fn find_group(&self, id: Uuid) -> Result<Option<Group>, StoreError> {
        Ok(self.state().groups.iter().find(|g| g.id == id).cloned())
    }

    async fn list_user_groups(&self, user_id: Uuid) -> Result<Vec<Group>, StoreError> {
        Ok(self
            .state()
            .groups
            .iter()
            .filter(|g| g.member_ids.contains(&user_id))
            .cloned()
            .collect())
    }

    async fn rename_group(&self, id: Uuid, name: String) -> Result<Option<Group>, StoreError> {
        let mut state = self.state();
        let Some(group) = state.groups.iter_mut().find(|g| g.id == id) else {
            return Ok(None);
        };
        group.name = name;
        group.updated_at = now_rfc3339();
        Ok(Some(group.clone()))
    }

    async fn delete_group(&self, id: Uuid) -> Result<bool, StoreError> {
        let mut state = self.state();
        let before = state.groups.len();
        state.groups.retain(|g| g.id != id);
        Ok(state.groups.len() != before)
    }

    async fn remove_group_member(&self, group_id: Uuid, user_id: Uuid) -> Result<bool, StoreError> {
        let mut state = self.state();
        let Some(group) = state.groups.iter_mut().find(|g| g.id == group_id) else {
            return Ok(false);
        };
        let before = group.member_ids.len();
        group.member_ids.retain(|id| *id != user_id);
        Ok(group.member_ids.len() != before)
    }

    async fn list_ledger(&self, query: LedgerQuery) -> Result<Vec<LedgerEntry>, StoreError> {
        Ok(self
            .pickem
            .state()
            .ledger
            .iter()
            .filter(|e| {
                e.id > query.after
                    && query.user_id.is_none_or(|id| e.user_id == id)
                    && query.tournament_id.is_none_or(|id| e.tournament_id == id)
            })
            .take(usize::try_from(query.limit).unwrap_or(0))
            .cloned()
            .collect())
    }

    async fn sync_awards(
        &self,
        tournament_id: Uuid,
        earned: Vec<NewAward>,
    ) -> Result<AwardChanges, StoreError> {
        let earned: BTreeSet<NewAward> = earned
            .into_iter()
            .filter(|a| a.tournament_id == tournament_id)
            .collect();
        let mut state = self.pickem.state();
        let now = now_rfc3339();
        let mut changes = AwardChanges::default();
        for award in state
            .awards
            .iter_mut()
            .filter(|a| a.tournament_id == tournament_id)
        {
            let key = NewAward {
                user_id: award.user_id,
                tournament_id,
                kind: award.kind,
                level: award.level,
            };
            match (earned.contains(&key), award.revoked_at.is_some()) {
                (true, true) => {
                    award.revoked_at = None;
                    award.awarded_at = now.clone();
                    changes.granted.push(award.clone());
                }
                (false, false) => {
                    award.revoked_at = Some(now.clone());
                    changes.revoked.push(award.clone());
                }
                _ => {}
            }
        }
        for key in earned {
            let known = state.awards.iter().any(|a| {
                a.tournament_id == tournament_id
                    && a.user_id == key.user_id
                    && a.kind == key.kind
                    && a.level == key.level
            });
            if !known {
                let award = Award {
                    id: Uuid::new_v4(),
                    user_id: key.user_id,
                    tournament_id,
                    kind: key.kind,
                    level: key.level,
                    awarded_at: now.clone(),
                    revoked_at: None,
                };
                state.awards.push(award.clone());
                changes.granted.push(award);
            }
        }
        Ok(changes)
    }

    async fn list_awards(
        &self,
        tournament_id: Option<Uuid>,
        user_id: Option<Uuid>,
        include_revoked: bool,
    ) -> Result<Vec<Award>, StoreError> {
        let mut awards: Vec<Award> = self
            .pickem
            .state()
            .awards
            .iter()
            .filter(|a| {
                tournament_id.is_none_or(|id| a.tournament_id == id)
                    && user_id.is_none_or(|id| a.user_id == id)
                    && (include_revoked || a.revoked_at.is_none())
            })
            .cloned()
            .collect();
        awards.sort_by(|a, b| {
            (a.tournament_id, a.kind, a.level, a.user_id).cmp(&(
                b.tournament_id,
                b.kind,
                b.level,
                b.user_id,
            ))
        });
        Ok(awards)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::AwardKind;

    #[tokio::test]
    async fn awards_are_listed_in_a_stable_order() {
        let store = MemoryStore::new();
        let tournament_id = Uuid::new_v4();
        let award = |user_id, kind, level| NewAward {
            user_id,
            tournament_id,
            kind,
            level,
        };
        let (a, b) = (Uuid::new_v4(), Uuid::new_v4());
        let earned = vec![
            award(b, AwardKind::Streak, 5),
            award(a, AwardKind::Streak, 3),
            award(a, AwardKind::BestPredictor, 0),
            // Another tournament's award is ignored.
            NewAward {
                tournament_id: Uuid::new_v4(),
                ..award(a, AwardKind::Streak, 3)
            },
        ];
        let changes = store.sync_awards(tournament_id, earned).await.unwrap();
        assert_eq!(changes.granted.len(), 3);
        let listed = store
            .list_awards(Some(tournament_id), None, false)
            .await
            .unwrap();
        let order: Vec<_> = listed.iter().map(|a| (a.kind, a.level)).collect();
        assert_eq!(
            order,
            [
                (AwardKind::BestPredictor, 0),
                (AwardKind::Streak, 3),
                (AwardKind::Streak, 5)
            ]
        );
        assert!(
            store
                .remove_season_tournament(Uuid::new_v4(), tournament_id)
                .await
                .unwrap()
                .eq(&false)
        );
        assert!(
            store
                .rename_group(Uuid::new_v4(), "x".into())
                .await
                .unwrap()
                .is_none()
        );
        assert!(!store.remove_group_member(Uuid::new_v4(), a).await.unwrap());
    }
}
