//! Binary pictures and their lightweight references in list responses.
use super::{MemoryStore, PgStore, StoreError};
use async_trait::async_trait;
use serde::Deserialize;
use utoipa::ToSchema;
use uuid::Uuid;

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug, Deserialize, ToSchema)]
#[serde(rename_all = "kebab-case")]
pub enum PictureKind {
    Users,
    Teams,
    TournamentTeams,
    Tournaments,
    Games,
}

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub struct PictureKey {
    pub kind: PictureKind,
    pub id: Uuid,
    pub slot: i16,
}

impl PictureKey {
    pub(super) fn user(id: Uuid) -> Self {
        Self {
            kind: PictureKind::Users,
            id,
            slot: 0,
        }
    }

    pub(super) fn path(self) -> String {
        let kind = match self.kind {
            PictureKind::Users => "users",
            PictureKind::Teams => "teams",
            PictureKind::TournamentTeams => "tournament-teams",
            PictureKind::Tournaments => "tournaments",
            PictureKind::Games => return format!("/pictures/games/{}?slot={}", self.id, self.slot),
        };
        format!("/pictures/{kind}/{}", self.id)
    }
}

#[async_trait]
pub trait PictureStore {
    async fn picture(&self, key: PictureKey) -> Result<Option<Vec<u8>>, StoreError>;
    async fn set_picture(
        &self,
        key: PictureKey,
        bytes: Option<Vec<u8>>,
    ) -> Result<bool, StoreError>;
}

#[async_trait]
impl PictureStore for MemoryStore {
    async fn picture(&self, key: PictureKey) -> Result<Option<Vec<u8>>, StoreError> {
        Ok(self.state().pictures.get(&key).cloned())
    }

    async fn set_picture(
        &self,
        key: PictureKey,
        bytes: Option<Vec<u8>>,
    ) -> Result<bool, StoreError> {
        let mut state = self.state();
        let marker = bytes.as_ref().map(|_| key.path());
        let target = match key.kind {
            PictureKind::Users => state
                .users
                .iter_mut()
                .find(|r| r.id == key.id)
                .map(|r| &mut r.picture_url),
            PictureKind::Teams => state
                .teams
                .iter_mut()
                .find(|r| r.id == key.id)
                .map(|r| &mut r.picture_url),
            PictureKind::TournamentTeams => state
                .tournament_teams
                .iter_mut()
                .find(|r| r.id == key.id)
                .map(|r| &mut r.picture_url),
            PictureKind::Tournaments => state
                .tournaments
                .iter_mut()
                .find(|r| r.id == key.id)
                .map(|r| &mut r.picture_url),
            PictureKind::Games => None,
        };
        if let Some(target) = target {
            *target = marker;
        } else if key.kind == PictureKind::Games {
            let images = (0..10)
                .map(|slot| PictureKey { slot, ..key })
                .filter(|k| {
                    if *k == key {
                        bytes.is_some()
                    } else {
                        state.pictures.contains_key(k)
                    }
                })
                .map(PictureKey::path)
                .collect();
            let Some(game) = state.games.iter_mut().find(|r| r.id == key.id) else {
                return Ok(false);
            };
            game.images = images;
        } else {
            return Ok(false);
        }
        if let Some(bytes) = bytes {
            state.pictures.insert(key, bytes);
        } else {
            state.pictures.remove(&key);
        }
        Ok(true)
    }
}

#[async_trait]
impl PictureStore for PgStore {
    async fn picture(&self, key: PictureKey) -> Result<Option<Vec<u8>>, StoreError> {
        let sql = match key.kind {
            PictureKind::Users => "SELECT picture FROM users WHERE id=$1",
            PictureKind::Teams => "SELECT picture FROM teams WHERE id=$1",
            PictureKind::TournamentTeams => "SELECT picture FROM tournament_teams WHERE id=$1",
            PictureKind::Tournaments => "SELECT picture FROM tournaments WHERE id=$1",
            PictureKind::Games => {
                return Ok(sqlx::query_scalar(
                    "SELECT picture FROM game_picture WHERE game_id=$1 AND slot=$2",
                )
                .bind(key.id)
                .bind(key.slot)
                .fetch_optional(&self.pool)
                .await?);
            }
        };
        Ok(sqlx::query_scalar(sql)
            .bind(key.id)
            .fetch_optional(&self.pool)
            .await?
            .flatten())
    }

    async fn set_picture(
        &self,
        key: PictureKey,
        bytes: Option<Vec<u8>>,
    ) -> Result<bool, StoreError> {
        let sql = match key.kind {
            PictureKind::Users => "UPDATE users SET picture=$2,picture_url=$3 WHERE id=$1",
            PictureKind::Teams => "UPDATE teams SET picture=$2,picture_url=$3 WHERE id=$1",
            PictureKind::TournamentTeams => {
                "UPDATE tournament_teams SET picture=$2,picture_url=$3 WHERE id=$1"
            }
            PictureKind::Tournaments => "UPDATE tournaments SET picture=$2 WHERE id=$1",
            PictureKind::Games => return self.set_game_picture(key, bytes).await,
        };
        let mut query = sqlx::query(sql).bind(key.id).bind(&bytes);
        if key.kind != PictureKind::Tournaments {
            query = query.bind(bytes.as_ref().map(|_| key.path()));
        }
        let changed = query.execute(&self.pool).await?.rows_affected() > 0;
        if changed && key.kind == PictureKind::Users {
            self.invalidate_profile(key.id).await;
        }
        Ok(changed)
    }
}

impl PgStore {
    async fn set_game_picture(
        &self,
        key: PictureKey,
        bytes: Option<Vec<u8>>,
    ) -> Result<bool, StoreError> {
        let mut tx = self.pool.begin().await?;
        // Serialize edits across slots so the gallery always matches its binary rows.
        if sqlx::query("SELECT id FROM games WHERE id=$1 FOR UPDATE")
            .bind(key.id)
            .fetch_optional(&mut *tx)
            .await?
            .is_none()
        {
            return Ok(false);
        }
        if let Some(bytes) = bytes {
            sqlx::query(
                "INSERT INTO game_picture(game_id,slot,picture) VALUES ($1,$2,$3) \
                ON CONFLICT(game_id,slot) DO UPDATE SET picture=EXCLUDED.picture",
            )
            .bind(key.id)
            .bind(key.slot)
            .bind(bytes)
            .execute(&mut *tx)
            .await?;
        } else {
            sqlx::query("DELETE FROM game_picture WHERE game_id=$1 AND slot=$2")
                .bind(key.id)
                .bind(key.slot)
                .execute(&mut *tx)
                .await?;
        }
        sqlx::query("UPDATE games SET images=ARRAY(SELECT '/pictures/games/' || game_id::text || '?slot=' || slot::text \
            FROM game_picture WHERE game_id=$1 ORDER BY slot) WHERE id=$1")
            .bind(key.id).execute(&mut *tx).await?;
        tx.commit().await?;
        Ok(true)
    }
}
