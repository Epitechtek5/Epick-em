//! Saisons, groupes, historique et récompenses dans PostgreSQL, pour [`PgStore`](super::PgStore).

use async_trait::async_trait;
use uuid::Uuid;

use super::postgres::ts;
use super::spectator::{
    Award, AwardChanges, Group, LedgerEntry, LedgerQuery, NewAward, Season, SeasonInput,
    SpectatorStore,
};
use super::{PgStore, StoreError};

fn season_columns() -> String {
    format!(
        "s.id, s.name, {} AS starts_at, {} AS ends_at, \
         COALESCE((SELECT array_agg(st.tournament_id ORDER BY st.added_at, st.tournament_id) \
                   FROM season_tournament st WHERE st.season_id = s.id), '{{}}') AS tournament_ids, \
         {} AS created_at, {} AS updated_at",
        ts("s.starts_at"),
        ts("s.ends_at"),
        ts("s.created_at"),
        ts("s.updated_at")
    )
}

type SeasonRow = (Uuid, String, String, String, Vec<Uuid>, String, String);

fn season(row: SeasonRow) -> Season {
    let (id, name, starts_at, ends_at, tournament_ids, created_at, updated_at) = row;
    Season {
        id,
        name,
        starts_at,
        ends_at,
        tournament_ids,
        created_at,
        updated_at,
    }
}

fn group_columns() -> String {
    format!(
        "g.id, g.name, g.owner_id, \
         COALESCE((SELECT array_agg(m.user_id ORDER BY m.joined_at, m.user_id) \
                   FROM spectator_group_member m WHERE m.group_id = g.id), '{{}}') AS member_ids, \
         {} AS created_at, {} AS updated_at",
        ts("g.created_at"),
        ts("g.updated_at")
    )
}

type GroupRow = (Uuid, String, Uuid, Vec<Uuid>, String, String);

fn group(row: GroupRow) -> Group {
    let (id, name, owner_id, member_ids, created_at, updated_at) = row;
    Group {
        id,
        name,
        owner_id,
        member_ids,
        created_at,
        updated_at,
    }
}

fn award_columns() -> String {
    format!(
        "id, user_id, tournament_id, kind, level, {} AS awarded_at, {} AS revoked_at",
        ts("awarded_at"),
        ts("revoked_at")
    )
}

type AwardRow = (Uuid, Uuid, Uuid, String, i32, String, Option<String>);

fn award(row: AwardRow) -> Result<Award, StoreError> {
    let (id, user_id, tournament_id, kind, level, awarded_at, revoked_at) = row;
    Ok(Award {
        id,
        user_id,
        tournament_id,
        kind: kind.parse()?,
        level,
        awarded_at,
        revoked_at,
    })
}

/// Colonnes de `score_ledger`, dans l'ordre de [`LedgerRow`].
pub(super) fn ledger_columns() -> String {
    format!(
        "id, user_id, tournament_id, source, source_id, subject_id, old_outcome, new_outcome, \
         old_points, new_points, reason, revision, {} AS created_at",
        ts("created_at")
    )
}

pub(super) type LedgerRow = (
    i64,
    Uuid,
    Uuid,
    String,
    Uuid,
    Uuid,
    String,
    String,
    f64,
    f64,
    String,
    Option<String>,
    String,
);

pub(super) fn ledger_entry(row: LedgerRow) -> Result<LedgerEntry, StoreError> {
    let (
        id,
        user_id,
        tournament_id,
        source,
        source_id,
        subject_id,
        old_outcome,
        new_outcome,
        old_points,
        new_points,
        reason,
        revision,
        created_at,
    ) = row;
    Ok(LedgerEntry {
        id,
        user_id,
        tournament_id,
        source: source.parse()?,
        source_id,
        subject_id,
        old_outcome: old_outcome.parse()?,
        new_outcome: new_outcome.parse()?,
        old_points,
        new_points,
        reason: reason.parse()?,
        revision,
        created_at,
    })
}

impl PgStore {
    async fn season_by_id(&self, id: Uuid) -> Result<Option<Season>, StoreError> {
        Ok(sqlx::query_as::<_, SeasonRow>(sqlx::AssertSqlSafe(format!(
            "SELECT {} FROM season s WHERE s.id = $1",
            season_columns()
        )))
        .bind(id)
        .fetch_optional(&self.pool)
        .await?
        .map(season))
    }

    async fn group_by_id(&self, id: Uuid) -> Result<Option<Group>, StoreError> {
        Ok(sqlx::query_as::<_, GroupRow>(sqlx::AssertSqlSafe(format!(
            "SELECT {} FROM spectator_group g WHERE g.id = $1",
            group_columns()
        )))
        .bind(id)
        .fetch_optional(&self.pool)
        .await?
        .map(group))
    }
}

#[async_trait]
impl SpectatorStore for PgStore {
    async fn create_season(&self, input: SeasonInput) -> Result<Season, StoreError> {
        let id = sqlx::query_scalar::<_, Uuid>(
            "INSERT INTO season (name, starts_at, ends_at) \
             VALUES ($1, $2::timestamptz, $3::timestamptz) RETURNING id",
        )
        .bind(&input.name)
        .bind(&input.starts_at)
        .bind(&input.ends_at)
        .fetch_one(&self.pool)
        .await?;
        self.season_by_id(id)
            .await?
            .ok_or_else(|| StoreError::Other("saison créée introuvable".into()))
    }

    async fn find_season(&self, id: Uuid) -> Result<Option<Season>, StoreError> {
        self.season_by_id(id).await
    }

    async fn list_seasons(&self) -> Result<Vec<Season>, StoreError> {
        Ok(sqlx::query_as::<_, SeasonRow>(sqlx::AssertSqlSafe(format!(
            "SELECT {} FROM season s ORDER BY s.starts_at DESC, s.id",
            season_columns()
        )))
        .fetch_all(&self.pool)
        .await?
        .into_iter()
        .map(season)
        .collect())
    }

    async fn update_season(
        &self,
        id: Uuid,
        input: SeasonInput,
    ) -> Result<Option<Season>, StoreError> {
        let updated = sqlx::query(
            "UPDATE season SET name = $2, starts_at = $3::timestamptz, ends_at = $4::timestamptz, \
             updated_at = now() WHERE id = $1",
        )
        .bind(id)
        .bind(&input.name)
        .bind(&input.starts_at)
        .bind(&input.ends_at)
        .execute(&self.pool)
        .await?;
        if updated.rows_affected() == 0 {
            return Ok(None);
        }
        self.season_by_id(id).await
    }

    async fn delete_season(&self, id: Uuid) -> Result<bool, StoreError> {
        Ok(sqlx::query("DELETE FROM season WHERE id = $1")
            .bind(id)
            .execute(&self.pool)
            .await?
            .rows_affected()
            > 0)
    }

    async fn add_season_tournament(
        &self,
        season_id: Uuid,
        tournament_id: Uuid,
    ) -> Result<Option<Season>, StoreError> {
        let added = sqlx::query(
            "INSERT INTO season_tournament (tournament_id, season_id) \
             SELECT $2, id FROM season WHERE id = $1 \
             ON CONFLICT (tournament_id) DO UPDATE SET season_id = EXCLUDED.season_id, \
               added_at = CASE WHEN season_tournament.season_id = EXCLUDED.season_id \
                 THEN season_tournament.added_at ELSE now() END",
        )
        .bind(season_id)
        .bind(tournament_id)
        .execute(&self.pool)
        .await?;
        if added.rows_affected() == 0 {
            return Ok(None);
        }
        self.season_by_id(season_id).await
    }

    async fn remove_season_tournament(
        &self,
        season_id: Uuid,
        tournament_id: Uuid,
    ) -> Result<bool, StoreError> {
        Ok(
            sqlx::query(
                "DELETE FROM season_tournament WHERE season_id = $1 AND tournament_id = $2",
            )
            .bind(season_id)
            .bind(tournament_id)
            .execute(&self.pool)
            .await?
            .rows_affected()
                > 0,
        )
    }

    async fn create_group(&self, owner_id: Uuid, name: String) -> Result<Group, StoreError> {
        let mut tx = self.pool.begin().await?;
        let id = sqlx::query_scalar::<_, Uuid>(
            "INSERT INTO spectator_group (name, owner_id) VALUES ($1, $2) RETURNING id",
        )
        .bind(&name)
        .bind(owner_id)
        .fetch_one(&mut *tx)
        .await?;
        sqlx::query("INSERT INTO spectator_group_member (group_id, user_id) VALUES ($1, $2)")
            .bind(id)
            .bind(owner_id)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        self.group_by_id(id)
            .await?
            .ok_or_else(|| StoreError::Other("groupe créé introuvable".into()))
    }

    async fn find_group(&self, id: Uuid) -> Result<Option<Group>, StoreError> {
        self.group_by_id(id).await
    }

    async fn list_user_groups(&self, user_id: Uuid) -> Result<Vec<Group>, StoreError> {
        Ok(sqlx::query_as::<_, GroupRow>(sqlx::AssertSqlSafe(format!(
            "SELECT {} FROM spectator_group g \
             WHERE EXISTS (SELECT 1 FROM spectator_group_member m \
                           WHERE m.group_id = g.id AND m.user_id = $1) \
             ORDER BY g.created_at, g.id",
            group_columns()
        )))
        .bind(user_id)
        .fetch_all(&self.pool)
        .await?
        .into_iter()
        .map(group)
        .collect())
    }

    async fn rename_group(&self, id: Uuid, name: String) -> Result<Option<Group>, StoreError> {
        let updated =
            sqlx::query("UPDATE spectator_group SET name = $2, updated_at = now() WHERE id = $1")
                .bind(id)
                .bind(&name)
                .execute(&self.pool)
                .await?;
        if updated.rows_affected() == 0 {
            return Ok(None);
        }
        self.group_by_id(id).await
    }

    async fn delete_group(&self, id: Uuid) -> Result<bool, StoreError> {
        Ok(sqlx::query("DELETE FROM spectator_group WHERE id = $1")
            .bind(id)
            .execute(&self.pool)
            .await?
            .rows_affected()
            > 0)
    }

    async fn remove_group_member(&self, group_id: Uuid, user_id: Uuid) -> Result<bool, StoreError> {
        Ok(
            sqlx::query("DELETE FROM spectator_group_member WHERE group_id = $1 AND user_id = $2")
                .bind(group_id)
                .bind(user_id)
                .execute(&self.pool)
                .await?
                .rows_affected()
                > 0,
        )
    }

    async fn list_ledger(&self, query: LedgerQuery) -> Result<Vec<LedgerEntry>, StoreError> {
        sqlx::query_as::<_, LedgerRow>(sqlx::AssertSqlSafe(format!(
            "SELECT {} FROM score_ledger \
             WHERE id > $1 AND ($2::uuid IS NULL OR user_id = $2) \
               AND ($3::uuid IS NULL OR tournament_id = $3) \
             ORDER BY id LIMIT $4",
            ledger_columns()
        )))
        .bind(query.after)
        .bind(query.user_id)
        .bind(query.tournament_id)
        .bind(query.limit)
        .fetch_all(&self.pool)
        .await?
        .into_iter()
        .map(ledger_entry)
        .collect()
    }

    async fn sync_awards(
        &self,
        tournament_id: Uuid,
        earned: Vec<NewAward>,
    ) -> Result<AwardChanges, StoreError> {
        let earned: Vec<NewAward> = earned
            .into_iter()
            .filter(|a| a.tournament_id == tournament_id)
            .collect();
        let users: Vec<Uuid> = earned.iter().map(|a| a.user_id).collect();
        let kinds: Vec<&str> = earned.iter().map(|a| a.kind.as_str()).collect();
        let levels: Vec<i32> = earned.iter().map(|a| a.level).collect();
        let mut tx = self.pool.begin().await?;
        // Sérialise les alignements d'un même tournoi.
        sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1::text, 24))")
            .bind(tournament_id)
            .execute(&mut *tx)
            .await?;
        let revoked = sqlx::query_as::<_, AwardRow>(sqlx::AssertSqlSafe(format!(
            "UPDATE spectator_award SET revoked_at = now() \
             WHERE tournament_id = $1 AND revoked_at IS NULL \
               AND (user_id, kind, level) NOT IN ( \
                 SELECT * FROM unnest($2::uuid[], $3::text[], $4::int[])) \
             RETURNING {}",
            award_columns()
        )))
        .bind(tournament_id)
        .bind(&users)
        .bind(&kinds)
        .bind(&levels)
        .fetch_all(&mut *tx)
        .await?
        .into_iter()
        .map(award)
        .collect::<Result<Vec<_>, _>>()?;
        // Nouvelle récompense, ou révocation levée ; une récompense déjà acquise n'est pas touchée
        // (la clause WHERE de la mise à jour l'écarte) et n'est donc pas renvoyée.
        let granted = sqlx::query_as::<_, AwardRow>(sqlx::AssertSqlSafe(format!(
            "INSERT INTO spectator_award (user_id, tournament_id, kind, level) \
             SELECT u, $1, k, l FROM unnest($2::uuid[], $3::text[], $4::int[]) AS e(u, k, l) \
             ON CONFLICT (user_id, tournament_id, kind, level) DO UPDATE \
               SET revoked_at = NULL, awarded_at = now() \
               WHERE spectator_award.revoked_at IS NOT NULL \
             RETURNING {}",
            award_columns()
        )))
        .bind(tournament_id)
        .bind(&users)
        .bind(&kinds)
        .bind(&levels)
        .fetch_all(&mut *tx)
        .await?
        .into_iter()
        .map(award)
        .collect::<Result<Vec<_>, _>>()?;
        tx.commit().await?;
        Ok(AwardChanges { granted, revoked })
    }

    async fn list_awards(
        &self,
        tournament_id: Option<Uuid>,
        user_id: Option<Uuid>,
        include_revoked: bool,
    ) -> Result<Vec<Award>, StoreError> {
        sqlx::query_as::<_, AwardRow>(sqlx::AssertSqlSafe(format!(
            "SELECT {} FROM spectator_award \
             WHERE ($1::uuid IS NULL OR tournament_id = $1) \
               AND ($2::uuid IS NULL OR user_id = $2) \
               AND ($3 OR revoked_at IS NULL) \
             ORDER BY tournament_id, kind, level, user_id",
            award_columns()
        )))
        .bind(tournament_id)
        .bind(user_id)
        .bind(include_revoked)
        .fetch_all(&self.pool)
        .await?
        .into_iter()
        .map(award)
        .collect()
    }
}
