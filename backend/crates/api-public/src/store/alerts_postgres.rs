//! Alertes des spectateurs dans PostgreSQL, pour [`PgStore`](super::PgStore).

use async_trait::async_trait;
use uuid::Uuid;

use super::alerts::{AlertStore, DueMatch, DueQuestion, Follow, InboxItem, NewInboxItem};
use super::pickem_postgres::{QuestionRow, question, question_columns};
use super::postgres::ts;
use super::{PgStore, StoreError};

type FollowRow = (Uuid, Uuid, Option<Uuid>, String);

fn follow((user_id, tournament_id, match_id, created_at): FollowRow) -> Follow {
    Follow {
        tournament_id,
        match_id,
        created_at,
        user_id,
    }
}

fn follow_columns() -> String {
    format!(
        "user_id, tournament_id, match_id, {} AS created_at",
        ts("created_at")
    )
}

type InboxRow = (
    Uuid,
    String,
    String,
    String,
    serde_json::Value,
    Option<String>,
    String,
    Option<String>,
);

fn inbox_item(row: InboxRow) -> InboxItem {
    let (id, kind, category, key, payload, path, created_at, read_at) = row;
    InboxItem {
        id,
        kind,
        category,
        payload,
        path,
        created_at,
        read_at,
        key,
    }
}

fn inbox_columns() -> String {
    format!(
        "id, kind, category, key, payload, path, {} AS created_at, \
         CASE WHEN read_at IS NULL THEN NULL ELSE {} END AS read_at",
        ts("created_at"),
        ts("read_at")
    )
}

#[async_trait]
impl AlertStore for PgStore {
    async fn follow(
        &self,
        user_id: Uuid,
        tournament_id: Uuid,
        match_id: Option<Uuid>,
    ) -> Result<bool, StoreError> {
        let inserted = sqlx::query(
            "INSERT INTO spectator_follow (user_id, tournament_id, match_id) VALUES ($1, $2, $3) \
             ON CONFLICT ON CONSTRAINT spectator_follow_unique DO NOTHING",
        )
        .bind(user_id)
        .bind(tournament_id)
        .bind(match_id)
        .execute(&self.pool)
        .await?
        .rows_affected();
        Ok(inserted > 0)
    }

    async fn unfollow(
        &self,
        user_id: Uuid,
        tournament_id: Uuid,
        match_id: Option<Uuid>,
    ) -> Result<bool, StoreError> {
        let deleted = sqlx::query(
            "DELETE FROM spectator_follow \
             WHERE user_id = $1 AND tournament_id = $2 AND match_id IS NOT DISTINCT FROM $3",
        )
        .bind(user_id)
        .bind(tournament_id)
        .bind(match_id)
        .execute(&self.pool)
        .await?
        .rows_affected();
        Ok(deleted > 0)
    }

    async fn list_follows(&self, user_id: Uuid) -> Result<Vec<Follow>, StoreError> {
        Ok(sqlx::query_as::<_, FollowRow>(sqlx::AssertSqlSafe(format!(
            "SELECT {} FROM spectator_follow WHERE user_id = $1 \
             ORDER BY created_at DESC, tournament_id, match_id NULLS FIRST",
            follow_columns()
        )))
        .bind(user_id)
        .fetch_all(&self.pool)
        .await?
        .into_iter()
        .map(follow)
        .collect())
    }

    async fn tournament_follows(&self, tournament_id: Uuid) -> Result<Vec<Follow>, StoreError> {
        Ok(sqlx::query_as::<_, FollowRow>(sqlx::AssertSqlSafe(format!(
            "SELECT {} FROM spectator_follow WHERE tournament_id = $1",
            follow_columns()
        )))
        .bind(tournament_id)
        .fetch_all(&self.pool)
        .await?
        .into_iter()
        .map(follow)
        .collect())
    }

    async fn record_inbox(&self, item: NewInboxItem) -> Result<bool, StoreError> {
        let inserted = sqlx::query(
            "INSERT INTO notification_inbox (user_id, kind, category, key, payload, path) \
             VALUES ($1, $2, $3, $4, $5, $6) \
             ON CONFLICT ON CONSTRAINT notification_inbox_key_unique DO NOTHING",
        )
        .bind(item.user_id)
        .bind(&item.kind)
        .bind(&item.category)
        .bind(&item.key)
        .bind(&item.payload)
        .bind(&item.path)
        .execute(&self.pool)
        .await?
        .rows_affected();
        Ok(inserted > 0)
    }

    async fn list_inbox(
        &self,
        user_id: Uuid,
        unread_only: bool,
        limit: i64,
        offset: i64,
    ) -> Result<Vec<InboxItem>, StoreError> {
        Ok(sqlx::query_as::<_, InboxRow>(sqlx::AssertSqlSafe(format!(
            "SELECT {} FROM notification_inbox \
             WHERE user_id = $1 AND (NOT $2 OR read_at IS NULL) \
             ORDER BY created_at DESC, id DESC LIMIT $3 OFFSET $4",
            inbox_columns()
        )))
        .bind(user_id)
        .bind(unread_only)
        .bind(limit)
        .bind(offset)
        .fetch_all(&self.pool)
        .await?
        .into_iter()
        .map(inbox_item)
        .collect())
    }

    async fn unread_counts(&self, user_id: Uuid) -> Result<Vec<(String, i64)>, StoreError> {
        Ok(sqlx::query_as::<_, (String, i64)>(
            "SELECT category, count(*) FROM notification_inbox \
             WHERE user_id = $1 AND read_at IS NULL GROUP BY category ORDER BY category",
        )
        .bind(user_id)
        .fetch_all(&self.pool)
        .await?)
    }

    async fn mark_inbox_read(&self, user_id: Uuid, id: Uuid) -> Result<bool, StoreError> {
        let found = sqlx::query(
            "UPDATE notification_inbox SET read_at = COALESCE(read_at, now()) \
             WHERE user_id = $1 AND id = $2",
        )
        .bind(user_id)
        .bind(id)
        .execute(&self.pool)
        .await?
        .rows_affected();
        Ok(found > 0)
    }

    async fn mark_all_inbox_read(&self, user_id: Uuid) -> Result<u64, StoreError> {
        Ok(sqlx::query(
            "UPDATE notification_inbox SET read_at = now() WHERE user_id = $1 AND read_at IS NULL",
        )
        .bind(user_id)
        .execute(&self.pool)
        .await?
        .rows_affected())
    }

    async fn mark_inbox_key_read(&self, user_id: Uuid, key: &str) -> Result<bool, StoreError> {
        let marked = sqlx::query(
            "UPDATE notification_inbox SET read_at = now() \
             WHERE user_id = $1 AND key = $2 AND read_at IS NULL",
        )
        .bind(user_id)
        .bind(key)
        .execute(&self.pool)
        .await?
        .rows_affected();
        Ok(marked > 0)
    }

    async fn due_match_reminders(&self, from: &str, to: &str) -> Result<Vec<DueMatch>, StoreError> {
        let rows = sqlx::query_as::<_, (Uuid, Uuid, String, Uuid, String)>(sqlx::AssertSqlSafe(
            format!(
                "SELECT m.id, t.id, t.name, s.id, {} \
                 FROM match m JOIN step s ON s.id = m.step_id JOIN tournaments t ON t.id = s.tournament_id \
                 WHERE m.status = 'scheduled' AND NOT m.archived \
                   AND m.scheduled_at > $1::timestamptz AND m.scheduled_at <= $2::timestamptz \
                   AND t.status NOT IN ('finished', 'cancelled') \
                 ORDER BY m.scheduled_at, m.id",
                ts("m.scheduled_at")
            ),
        ))
        .bind(from)
        .bind(to)
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .into_iter()
            .map(
                |(match_id, tournament_id, tournament_name, step_id, locks_at)| DueMatch {
                    match_id,
                    tournament_id,
                    tournament_name,
                    step_id,
                    locks_at,
                },
            )
            .collect())
    }

    async fn due_question_reminders(
        &self,
        from: &str,
        to: &str,
    ) -> Result<Vec<DueQuestion>, StoreError> {
        type Row = (
            Uuid,
            Uuid,
            String,
            String,
            i32,
            String,
            String,
            String,
            String,
        );
        let rows = sqlx::query_as::<_, Row>(sqlx::AssertSqlSafe(format!(
            "SELECT {}, (SELECT t.name FROM tournaments t WHERE t.id = pickem_question.tournament_id) \
             FROM pickem_question \
             WHERE opens_at <= $1::timestamptz AND locks_at > $1::timestamptz \
               AND locks_at <= $2::timestamptz \
               AND EXISTS (SELECT 1 FROM tournaments t WHERE t.id = pickem_question.tournament_id \
                           AND t.status NOT IN ('finished', 'cancelled') AND NOT t.pickem_locked) \
             ORDER BY locks_at, id",
            question_columns()
        )))
        .bind(from)
        .bind(to)
        .fetch_all(&self.pool)
        .await?;
        rows.into_iter()
            .map(|(a, b, c, d, e, f, g, h, name)| {
                let row: QuestionRow = (a, b, c, d, e, f, g, h);
                Ok(DueQuestion {
                    question: question(row)?,
                    tournament_name: name,
                })
            })
            .collect()
    }
}
