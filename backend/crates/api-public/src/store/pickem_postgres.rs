//! Pronostics et Pick'em dans PostgreSQL, pour [`PgStore`](super::PgStore).

use async_trait::async_trait;
use serde_json::Value;
use uuid::Uuid;

use super::pickem::{
    Answer, AnswerInput, BracketPredictionInput, Cancellation, LeaderboardEntry, LeaderboardFilter,
    NewCancellation, PickemStore, Prediction, PredictionConfig, PredictionConfigInput,
    PredictionInput, Question, QuestionInput, QuestionUpdate, Resolved,
};
use super::postgres::ts;
use super::{PgStore, StoreError};

fn prediction_columns() -> String {
    format!(
        "id, user_id, tournament_id, match_id, bracket_step_id, winner_id, ranking::text, score::text, outcome, points, \
         {} AS created_at, {} AS updated_at",
        ts("created_at"),
        ts("updated_at")
    )
}

type PredictionRow = (
    Uuid,
    Uuid,
    Uuid,
    Uuid,
    Option<Uuid>,
    Option<Uuid>,
    Option<String>,
    Option<String>,
    String,
    f64,
    String,
    String,
);

fn prediction(row: PredictionRow) -> Result<Prediction, StoreError> {
    let (
        id,
        user_id,
        tournament_id,
        match_id,
        bracket_step_id,
        winner_id,
        ranking,
        score,
        outcome,
        points,
        created,
        updated,
    ) = row;
    let ranking = ranking
        .map(|text| serde_json::from_str::<Vec<Uuid>>(&text))
        .transpose()
        .map_err(|err| StoreError::Other(format!("classement pronostiqué illisible : {err}")))?;
    let score = score
        .map(|text| serde_json::from_str(&text))
        .transpose()
        .map_err(|err| StoreError::Other(format!("Invalid predicted score: {err}")))?;
    Ok(Prediction {
        id,
        user_id,
        tournament_id,
        match_id,
        bracket_step_id,
        winner_id,
        ranking,
        score,
        outcome: outcome.parse()?,
        points,
        created_at: created,
        updated_at: updated,
    })
}

pub(super) fn question_columns() -> String {
    format!(
        "id, tournament_id, kind, params::text, points, {} AS opens_at, {} AS locks_at, {} AS created_at",
        ts("opens_at"),
        ts("locks_at"),
        ts("created_at")
    )
}

pub(super) type QuestionRow = (Uuid, Uuid, String, String, i32, String, String, String);

pub(super) fn question(row: QuestionRow) -> Result<Question, StoreError> {
    let (id, tournament_id, kind, params, points, opens_at, locks_at, created_at) = row;
    Ok(Question {
        id,
        tournament_id,
        kind: kind.parse()?,
        params: json(&params)?,
        points,
        opens_at,
        locks_at,
        created_at,
    })
}

fn answer_columns() -> String {
    format!(
        "id, question_id, tournament_id, user_id, answer::text, outcome, points, \
         {} AS created_at, {} AS updated_at",
        ts("created_at"),
        ts("updated_at")
    )
}

type AnswerRow = (Uuid, Uuid, Uuid, Uuid, String, String, f64, String, String);

fn answer(row: AnswerRow) -> Result<Answer, StoreError> {
    let (id, question_id, tournament_id, user_id, value, outcome, points, created, updated) = row;
    Ok(Answer {
        id,
        question_id,
        tournament_id,
        user_id,
        answer: json(&value)?,
        outcome: outcome.parse()?,
        points,
        created_at: created,
        updated_at: updated,
    })
}

fn json(text: &str) -> Result<Value, StoreError> {
    serde_json::from_str(text).map_err(|err| StoreError::Other(format!("JSON illisible : {err}")))
}

fn ranking_text(ranking: &Option<Vec<Uuid>>) -> Option<String> {
    ranking
        .as_ref()
        .map(|r| serde_json::to_string(r).unwrap_or_else(|_| "[]".into()))
}

type ConfigRow = (
    Uuid,
    Option<Uuid>,
    String,
    f64,
    f64,
    String,
    Option<String>,
    String,
);

fn config_columns() -> String {
    format!(
        "tournament_id, step_id, mode, winner_points, exact_score_bonus, round_weights::text, \
         {} AS locks_at, {} AS updated_at",
        ts("locks_at"),
        ts("updated_at")
    )
}

fn config(row: ConfigRow) -> Result<PredictionConfig, StoreError> {
    let (
        tournament_id,
        step_id,
        mode,
        winner_points,
        exact_score_bonus,
        weights,
        locks_at,
        updated_at,
    ) = row;
    Ok(PredictionConfig {
        tournament_id,
        step_id,
        mode: mode.parse()?,
        winner_points,
        exact_score_bonus,
        round_weights: serde_json::from_str(&weights)
            .map_err(|err| StoreError::Other(format!("Invalid round weights: {err}")))?,
        locks_at,
        updated_at,
    })
}

type CancellationRow = (Uuid, Uuid, String, String, String);

fn cancellation(row: CancellationRow) -> Result<Cancellation, StoreError> {
    let (question_id, tournament_id, reason, users, created_at) = row;
    Ok(Cancellation {
        question_id,
        tournament_id,
        reason: reason.parse()?,
        user_ids: serde_json::from_str(&users)
            .map_err(|err| StoreError::Other(format!("Invalid cancellation users: {err}")))?,
        created_at,
    })
}

fn cancellation_columns() -> String {
    format!(
        "question_id, tournament_id, reason, user_ids::text, {} AS created_at",
        ts("created_at")
    )
}

#[async_trait]
impl PickemStore for PgStore {
    async fn save_bracket_prediction(
        &self,
        input: BracketPredictionInput,
    ) -> Result<Vec<Prediction>, StoreError> {
        let mut tx = self.pool.begin().await?;
        // Serialize replacements to prevent concurrent writes combining two submissions.
        sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))")
            .bind(format!("bracket:{}:{}", input.user_id, input.step_id))
            .execute(&mut *tx)
            .await?;
        let tournament = sqlx::query_scalar::<_, String>(
            "SELECT status FROM tournaments WHERE id = $1 FOR SHARE",
        )
        .bind(input.tournament_id)
        .fetch_optional(&mut *tx)
        .await?;
        if tournament
            .as_deref()
            .is_none_or(|status| matches!(status, "finished" | "cancelled"))
        {
            return Err(StoreError::PredictionLocked);
        }
        let (match_ids, winners): (Vec<_>, Vec<_>) = input.picks.into_iter().unzip();
        if !input.imported {
            let step = sqlx::query_scalar::<_, String>(
                "SELECT status FROM step WHERE id = $1 AND tournament_id = $2 FOR SHARE",
            )
            .bind(input.step_id)
            .bind(input.tournament_id)
            .fetch_optional(&mut *tx)
            .await?;
            if step.as_deref().is_none_or(|status| status == "finished") {
                return Err(StoreError::PredictionLocked);
            }
            let current = sqlx::query_as::<_, (Uuid, String, bool)>(sqlx::AssertSqlSafe(format!(
                "SELECT id, {}, (id = ANY($2) AND (predictions_locked OR status <> 'scheduled' \
                 OR started_at IS NOT NULL OR COALESCE(scheduled_at <= clock_timestamp(), false))) \
                 FROM match WHERE step_id = $1 AND NOT archived ORDER BY id FOR SHARE",
                ts("updated_at"),
            )))
            .bind(input.step_id)
            .bind(&match_ids)
            .fetch_all(&mut *tx)
            .await?;
            let expected: std::collections::HashMap<_, _> =
                input.match_revisions.into_iter().collect();
            if current.len() != expected.len()
                || current
                    .iter()
                    .any(|(id, revision, locked)| *locked || expected.get(id) != Some(revision))
            {
                return Err(StoreError::PredictionLocked);
            }
        }
        let config = sqlx::query_as::<_, (String, Option<String>)>(sqlx::AssertSqlSafe(format!(
            "SELECT mode, {} FROM prediction_config WHERE tournament_id = $1 \
             AND (step_id = $2 OR step_id IS NULL) ORDER BY step_id IS NULL LIMIT 1 FOR SHARE",
            ts("locks_at"),
        )))
        .bind(input.tournament_id)
        .bind(input.step_id)
        .fetch_optional(&mut *tx)
        .await?;
        let Some((_, deadline)) =
            config.filter(|(mode, _)| mode == "bracket" || mode == "combined")
        else {
            return Err(StoreError::PredictionLocked);
        };
        let deadline = deadline.into_iter().chain(input.locks_at).min();
        sqlx::query(
            "DELETE FROM prediction WHERE user_id = $1 AND bracket_step_id = $2 \
             AND NOT (match_id = ANY($3))",
        )
        .bind(input.user_id)
        .bind(input.step_id)
        .bind(&match_ids)
        .execute(&mut *tx)
        .await?;
        let rows = sqlx::query_as::<_, PredictionRow>(sqlx::AssertSqlSafe(format!(
            "INSERT INTO prediction (user_id, tournament_id, match_id, bracket_step_id, winner_id) \
             SELECT $1, $2, picks.match_id, $3, picks.winner_id \
             FROM unnest($4::uuid[], $5::uuid[]) AS picks(match_id, winner_id) \
             WHERE $6::text::timestamptz IS NULL OR clock_timestamp() < $6::text::timestamptz \
             ON CONFLICT (user_id, match_id, bracket_step_id) DO UPDATE SET \
               winner_id = EXCLUDED.winner_id, outcome = 'pending', points = 0, updated_at = now() \
             RETURNING {}",
            prediction_columns(),
        )))
        .bind(input.user_id)
        .bind(input.tournament_id)
        .bind(input.step_id)
        .bind(&match_ids)
        .bind(&winners)
        .bind(deadline)
        .fetch_all(&mut *tx)
        .await?;
        if rows.len() != match_ids.len() {
            return Err(StoreError::PredictionLocked);
        }
        let saved = rows
            .into_iter()
            .map(prediction)
            .collect::<Result<Vec<_>, _>>()?;
        tx.commit().await?;
        Ok(saved)
    }

    async fn list_bracket_predictions(
        &self,
        user_id: Uuid,
        step_id: Uuid,
    ) -> Result<Vec<Prediction>, StoreError> {
        sqlx::query_as::<_, PredictionRow>(sqlx::AssertSqlSafe(format!(
            "SELECT {} FROM prediction WHERE user_id = $1 AND bracket_step_id = $2 \
             ORDER BY created_at, id",
            prediction_columns()
        )))
        .bind(user_id)
        .bind(step_id)
        .fetch_all(&self.pool)
        .await?
        .into_iter()
        .map(prediction)
        .collect()
    }

    async fn upsert_prediction(&self, input: PredictionInput) -> Result<Prediction, StoreError> {
        let score = input
            .score
            .map(|score| serde_json::to_string(&score))
            .transpose()
            .map_err(|err| StoreError::Other(format!("Invalid predicted score: {err}")))?;
        let row = sqlx::query_as::<_, PredictionRow>(sqlx::AssertSqlSafe(format!(
            "INSERT INTO prediction (user_id, tournament_id, match_id, winner_id, ranking, score) \
             VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb) \
             ON CONFLICT (user_id, match_id, bracket_step_id) DO UPDATE SET winner_id = EXCLUDED.winner_id, \
             ranking = EXCLUDED.ranking, score = EXCLUDED.score, outcome = 'pending', points = 0, updated_at = now() \
             RETURNING {}",
            prediction_columns()
        )))
        .bind(input.user_id)
        .bind(input.tournament_id)
        .bind(input.match_id)
        .bind(input.winner_id)
        .bind(ranking_text(&input.ranking))
        .bind(score)
        .fetch_one(&self.pool)
        .await?;
        prediction(row)
    }

    async fn find_prediction(
        &self,
        user_id: Uuid,
        match_id: Uuid,
    ) -> Result<Option<Prediction>, StoreError> {
        sqlx::query_as::<_, PredictionRow>(sqlx::AssertSqlSafe(format!(
            "SELECT {} FROM prediction WHERE user_id = $1 AND match_id = $2 AND bracket_step_id IS NULL",
            prediction_columns()
        )))
        .bind(user_id)
        .bind(match_id)
        .fetch_optional(&self.pool)
        .await?
        .map(prediction)
        .transpose()
    }

    async fn delete_prediction(&self, user_id: Uuid, match_id: Uuid) -> Result<bool, StoreError> {
        let done = sqlx::query("DELETE FROM prediction WHERE user_id = $1 AND match_id = $2 AND bracket_step_id IS NULL")
            .bind(user_id)
            .bind(match_id)
            .execute(&self.pool)
            .await?;
        Ok(done.rows_affected() > 0)
    }

    async fn list_match_predictions(&self, match_id: Uuid) -> Result<Vec<Prediction>, StoreError> {
        sqlx::query_as::<_, PredictionRow>(sqlx::AssertSqlSafe(format!(
            "SELECT {} FROM prediction WHERE match_id = $1 AND bracket_step_id IS NULL ORDER BY created_at, id",
            prediction_columns()
        )))
        .bind(match_id)
        .fetch_all(&self.pool)
        .await?
        .into_iter()
        .map(prediction)
        .collect()
    }

    async fn list_user_predictions(
        &self,
        user_id: Uuid,
        tournament_id: Option<Uuid>,
    ) -> Result<Vec<Prediction>, StoreError> {
        sqlx::query_as::<_, PredictionRow>(sqlx::AssertSqlSafe(format!(
            "SELECT {} FROM prediction WHERE user_id = $1 \
             AND ($2::uuid IS NULL OR tournament_id = $2) AND bracket_step_id IS NULL ORDER BY created_at DESC, id",
            prediction_columns()
        )))
        .bind(user_id)
        .bind(tournament_id)
        .fetch_all(&self.pool)
        .await?
        .into_iter()
        .map(prediction)
        .collect()
    }

    async fn list_tournament_predictions(
        &self,
        tournament_id: Uuid,
    ) -> Result<Vec<Prediction>, StoreError> {
        sqlx::query_as::<_, PredictionRow>(sqlx::AssertSqlSafe(format!(
            "SELECT {} FROM prediction WHERE tournament_id = $1 ORDER BY created_at, id",
            prediction_columns()
        )))
        .bind(tournament_id)
        .fetch_all(&self.pool)
        .await?
        .into_iter()
        .map(prediction)
        .collect()
    }

    async fn create_question(&self, input: QuestionInput) -> Result<Question, StoreError> {
        let row = sqlx::query_as::<_, QuestionRow>(sqlx::AssertSqlSafe(format!(
            "WITH inserted AS (
                 INSERT INTO pickem_question (tournament_id, kind, params, points, locks_at, opens_at)
                 VALUES ($1, $2, $3::jsonb, $4, $5::timestamptz, $6::timestamptz) RETURNING *
             ), logged AS (
                 INSERT INTO pickem_audit (tournament_id, question_id, event, actor_id, payload)
                 SELECT tournament_id, id, 'created', $7, to_jsonb(inserted) FROM inserted
             )
             SELECT {} FROM inserted",
            question_columns()
        )))
        .bind(input.tournament_id)
        .bind(input.kind.as_str())
        .bind(input.params.to_string())
        .bind(input.points)
        .bind(input.locks_at)
        .bind(input.opens_at)
        .bind(input.actor_id)
        .fetch_one(&self.pool)
        .await?;
        question(row)
    }

    async fn find_question(&self, id: Uuid) -> Result<Option<Question>, StoreError> {
        sqlx::query_as::<_, QuestionRow>(sqlx::AssertSqlSafe(format!(
            "SELECT {} FROM pickem_question WHERE id = $1",
            question_columns()
        )))
        .bind(id)
        .fetch_optional(&self.pool)
        .await?
        .map(question)
        .transpose()
    }

    async fn list_questions(&self, tournament_id: Uuid) -> Result<Vec<Question>, StoreError> {
        sqlx::query_as::<_, QuestionRow>(sqlx::AssertSqlSafe(format!(
            "SELECT {} FROM pickem_question WHERE tournament_id = $1 \
             ORDER BY locks_at, created_at, id",
            question_columns()
        )))
        .bind(tournament_id)
        .fetch_all(&self.pool)
        .await?
        .into_iter()
        .map(question)
        .collect()
    }

    async fn update_question(
        &self,
        id: Uuid,
        update: QuestionUpdate,
    ) -> Result<Option<Question>, StoreError> {
        sqlx::query_as::<_, QuestionRow>(sqlx::AssertSqlSafe(format!(
            "UPDATE pickem_question SET points = coalesce($2, points), \
             locks_at = coalesce($3::timestamptz, locks_at) WHERE id = $1 RETURNING {}",
            question_columns()
        )))
        .bind(id)
        .bind(update.points)
        .bind(update.locks_at)
        .fetch_optional(&self.pool)
        .await?
        .map(question)
        .transpose()
    }

    async fn delete_question(&self, id: Uuid) -> Result<bool, StoreError> {
        let mut tx = self.pool.begin().await?;
        let row = sqlx::query_as::<_, (String,)>(
            "SELECT opens_at::text FROM pickem_question WHERE id = $1 FOR UPDATE",
        )
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?;
        if row.is_none() {
            return Ok(false);
        }
        let open: bool = sqlx::query_scalar(
            "SELECT opens_at <= clock_timestamp() FROM pickem_question WHERE id = $1",
        )
        .bind(id)
        .fetch_one(&mut *tx)
        .await?;
        if open {
            return Err(StoreError::PickemLocked);
        }
        let done = sqlx::query("DELETE FROM pickem_question WHERE id = $1")
            .bind(id)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(done.rows_affected() > 0)
    }

    async fn upsert_answer(&self, input: AnswerInput) -> Result<Answer, StoreError> {
        let row = sqlx::query_as::<_, AnswerRow>(sqlx::AssertSqlSafe(format!(
            "INSERT INTO pickem_answer (question_id, tournament_id, user_id, answer) \
             VALUES ($1, $2, $3, $4::jsonb) \
             ON CONFLICT (question_id, user_id) DO UPDATE SET answer = EXCLUDED.answer, \
             outcome = 'pending', points = 0, updated_at = now() RETURNING {}",
            answer_columns()
        )))
        .bind(input.question_id)
        .bind(input.tournament_id)
        .bind(input.user_id)
        .bind(input.answer.to_string())
        .fetch_one(&self.pool)
        .await?;
        answer(row)
    }

    async fn list_user_answers(
        &self,
        user_id: Uuid,
        tournament_id: Uuid,
    ) -> Result<Vec<Answer>, StoreError> {
        sqlx::query_as::<_, AnswerRow>(sqlx::AssertSqlSafe(format!(
            "SELECT {} FROM pickem_answer WHERE user_id = $1 AND tournament_id = $2 \
             ORDER BY created_at, id",
            answer_columns()
        )))
        .bind(user_id)
        .bind(tournament_id)
        .fetch_all(&self.pool)
        .await?
        .into_iter()
        .map(answer)
        .collect()
    }

    async fn list_tournament_answers(
        &self,
        tournament_id: Uuid,
    ) -> Result<Vec<Answer>, StoreError> {
        sqlx::query_as::<_, AnswerRow>(sqlx::AssertSqlSafe(format!(
            "SELECT {} FROM pickem_answer WHERE tournament_id = $1 ORDER BY created_at, id",
            answer_columns()
        )))
        .bind(tournament_id)
        .fetch_all(&self.pool)
        .await?
        .into_iter()
        .map(answer)
        .collect()
    }

    async fn save_resolution(
        &self,
        tournament_id: Uuid,
        predictions: Vec<Resolved>,
        results: super::QuestionResults,
        settled: bool,
        revision: Option<String>,
    ) -> Result<Vec<super::LedgerEntry>, StoreError> {
        let mut tx = self.pool.begin().await?;
        let written = save_resolution_in(
            &mut tx,
            tournament_id,
            predictions,
            results,
            settled,
            revision,
        )
        .await?;
        tx.commit().await?;
        Ok(written)
    }

    async fn list_prediction_configs(
        &self,
        tournament_id: Uuid,
    ) -> Result<Vec<PredictionConfig>, StoreError> {
        sqlx::query_as::<_, ConfigRow>(sqlx::AssertSqlSafe(format!(
            "SELECT {} FROM prediction_config WHERE tournament_id = $1 \
             ORDER BY step_id IS NOT NULL, step_id",
            config_columns()
        )))
        .bind(tournament_id)
        .fetch_all(&self.pool)
        .await?
        .into_iter()
        .map(config)
        .collect()
    }

    async fn upsert_prediction_config(
        &self,
        input: PredictionConfigInput,
    ) -> Result<PredictionConfig, StoreError> {
        let mut tx = self.pool.begin().await?;
        sqlx::query(
            "DELETE FROM prediction_config WHERE tournament_id = $1 \
             AND step_id IS NOT DISTINCT FROM $2",
        )
        .bind(input.tournament_id)
        .bind(input.step_id)
        .execute(&mut *tx)
        .await?;
        let row = sqlx::query_as::<_, ConfigRow>(sqlx::AssertSqlSafe(format!(
            "INSERT INTO prediction_config (tournament_id, step_id, mode, winner_points, \
             exact_score_bonus, round_weights, locks_at) \
             VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::timestamptz) RETURNING {}",
            config_columns()
        )))
        .bind(input.tournament_id)
        .bind(input.step_id)
        .bind(input.mode.as_str())
        .bind(input.winner_points)
        .bind(input.exact_score_bonus)
        .bind(serde_json::json!(input.round_weights).to_string())
        .bind(input.locks_at)
        .fetch_one(&mut *tx)
        .await?;
        tx.commit().await?;
        config(row)
    }

    async fn delete_prediction_config(
        &self,
        tournament_id: Uuid,
        step_id: Uuid,
    ) -> Result<bool, StoreError> {
        let done =
            sqlx::query("DELETE FROM prediction_config WHERE tournament_id = $1 AND step_id = $2")
                .bind(tournament_id)
                .bind(step_id)
                .execute(&self.pool)
                .await?;
        Ok(done.rows_affected() > 0)
    }

    async fn sync_cancellations(
        &self,
        tournament_id: Uuid,
        voided: Vec<NewCancellation>,
    ) -> Result<Vec<Cancellation>, StoreError> {
        let mut tx = self.pool.begin().await?;
        let still: Vec<Uuid> = voided.iter().map(|v| v.question_id).collect();
        sqlx::query(
            "DELETE FROM pickem_cancellation WHERE tournament_id = $1 \
             AND NOT (question_id = ANY($2))",
        )
        .bind(tournament_id)
        .bind(&still)
        .execute(&mut *tx)
        .await?;
        let mut created = Vec::new();
        for v in voided {
            let row = sqlx::query_as::<_, CancellationRow>(sqlx::AssertSqlSafe(format!(
                "INSERT INTO pickem_cancellation (question_id, tournament_id, reason, user_ids) \
                 VALUES ($1, $2, $3, $4::jsonb) ON CONFLICT (question_id) DO NOTHING \
                 RETURNING {}",
                cancellation_columns()
            )))
            .bind(v.question_id)
            .bind(v.tournament_id)
            .bind(v.reason.as_str())
            .bind(serde_json::json!(v.user_ids).to_string())
            .fetch_optional(&mut *tx)
            .await?;
            if let Some(row) = row {
                created.push(cancellation(row)?);
            }
        }
        tx.commit().await?;
        Ok(created)
    }

    async fn list_cancellations(
        &self,
        tournament_id: Uuid,
    ) -> Result<Vec<Cancellation>, StoreError> {
        sqlx::query_as::<_, CancellationRow>(sqlx::AssertSqlSafe(format!(
            "SELECT {} FROM pickem_cancellation WHERE tournament_id = $1 ORDER BY created_at",
            cancellation_columns()
        )))
        .bind(tournament_id)
        .fetch_all(&self.pool)
        .await?
        .into_iter()
        .map(cancellation)
        .collect()
    }

    async fn tournaments_to_resolve(&self, limit: i64) -> Result<Vec<Uuid>, StoreError> {
        let rows = sqlx::query_as::<_, (Uuid,)>(
            "SELECT t.id FROM ( \
               SELECT DISTINCT tournament_id AS id FROM prediction \
               UNION SELECT DISTINCT tournament_id FROM pickem_question \
             ) AS t LEFT JOIN pickem_resolution r ON r.tournament_id = t.id \
             ORDER BY r.resolved_at NULLS FIRST, t.id LIMIT $1",
        )
        .bind(limit)
        .fetch_all(&self.pool)
        .await?;
        Ok(rows.into_iter().map(|(id,)| id).collect())
    }

    async fn leaderboard(
        &self,
        filter: LeaderboardFilter,
        limit: i64,
        offset: i64,
    ) -> Result<Vec<LeaderboardEntry>, StoreError> {
        let rows = sqlx::query_as::<_, (i64, Uuid, f64, i64, i64)>(
            "WITH scores AS ( \
               SELECT user_id, outcome, points FROM prediction \
               WHERE ($1::uuid[] IS NULL OR tournament_id = ANY($1)) \
                 AND ($4::uuid[] IS NULL OR user_id = ANY($4)) \
               UNION ALL \
               SELECT user_id, outcome, points FROM pickem_answer \
               WHERE ($1::uuid[] IS NULL OR tournament_id = ANY($1)) \
                 AND ($4::uuid[] IS NULL OR user_id = ANY($4)) \
             ), totals AS ( \
               SELECT user_id, sum(points)::float8 AS points, \
                 count(*) FILTER (WHERE outcome IN ('correct', 'partial')) AS correct, \
                 count(*) FILTER (WHERE outcome NOT IN ('pending', 'void')) AS resolved \
               FROM scores GROUP BY user_id \
             ) \
             SELECT rank() OVER (ORDER BY points DESC), user_id, points, correct, resolved \
             FROM totals ORDER BY points DESC, user_id LIMIT $2 OFFSET $3",
        )
        .bind(filter.tournament_ids)
        .bind(limit)
        .bind(offset)
        .bind(filter.user_ids)
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .into_iter()
            .map(
                |(rank, user_id, points, correct, resolved)| LeaderboardEntry {
                    rank,
                    user_id,
                    points,
                    correct,
                    resolved,
                },
            )
            .collect())
    }
}

pub(super) async fn save_resolution_in(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    tournament_id: Uuid,
    predictions: Vec<Resolved>,
    results: super::QuestionResults,
    settled: bool,
    revision: Option<String>,
) -> Result<Vec<super::LedgerEntry>, StoreError> {
    fn columns(rows: &[Resolved]) -> (Vec<Uuid>, Vec<String>, Vec<f64>) {
        (
            rows.iter().map(|r| r.id).collect(),
            rows.iter()
                .map(|r| r.outcome.as_str().to_string())
                .collect(),
            rows.iter().map(|r| r.points).collect(),
        )
    }
    let super::QuestionResults {
        answers,
        mut decisions,
    } = results;
    if !decisions.is_empty() {
        // A tie is a set. Keep the order only for ordered ranking questions.
        for decision in decisions.values_mut() {
            if let super::Resolution::Known(truth) = decision {
                match truth {
                    super::Truth::Participants(ids) => ids.sort_unstable(),
                    super::Truth::Choices(keys) => keys.sort_unstable(),
                    _ => {}
                }
            }
        }
        let payload = serde_json::to_string(&decisions)
            .map_err(|error| StoreError::Other(error.to_string()))?;
        // Imported tournaments have no local competition lock. Take the row locks in
        // a separate statement so the next snapshot includes a concurrent writer's commit.
        sqlx::query(
            "SELECT id FROM pickem_question WHERE tournament_id = $1 ORDER BY id FOR UPDATE",
        )
        .bind(tournament_id)
        .execute(&mut **tx)
        .await?;
        sqlx::query(
            "INSERT INTO pickem_audit (tournament_id, question_id, event, payload, revision)
             SELECT $1, q.id, d.value->>'state', d.value, $3
             FROM jsonb_each($2::jsonb) d
             JOIN pickem_question q ON q.id = d.key::uuid AND q.tournament_id = $1
             LEFT JOIN LATERAL (
                 SELECT payload FROM pickem_audit
                 WHERE question_id = q.id AND event <> 'created' ORDER BY id DESC LIMIT 1
             ) last_decision ON true
             WHERE last_decision.payload IS DISTINCT FROM d.value
               AND (last_decision.payload IS NOT NULL OR d.value->>'state' <> 'pending')",
        )
        .bind(tournament_id)
        .bind(payload)
        .bind(revision.as_deref())
        .execute(&mut **tx)
        .await?;
    }
    let mut written = Vec::new();
    for (table, source, subject, rows) in [
        ("prediction", "prediction", "match_id", &predictions),
        ("pickem_answer", "answer", "question_id", &answers),
    ] {
        if rows.is_empty() {
            continue;
        }
        let (ids, outcomes, points) = columns(rows);
        // Seules les lignes dont l'issue change sont réécrites, chacune avec sa ligne
        // d'historique : une résolution rejouée ne touche rien. Toutes les sous-requêtes voient
        // l'état d'avant la mise à jour, `old` garde donc les anciennes valeurs.
        let rows = sqlx::query_as::<_, super::spectator_postgres::LedgerRow>(sqlx::AssertSqlSafe(format!(
            "WITH u AS ( \
               SELECT * FROM unnest($1::uuid[], $2::text[], $3::float8[]) AS u(id, outcome, points) \
             ), old AS ( \
               SELECT t.id, t.user_id, t.{subject} AS subject_id, t.outcome, t.points \
               FROM {table} t JOIN u ON u.id = t.id \
               WHERE t.tournament_id = $4 AND (t.outcome <> u.outcome OR t.points <> u.points) \
               FOR UPDATE OF t \
             ), changed AS ( \
               UPDATE {table} AS t SET outcome = u.outcome, points = u.points, updated_at = now() \
               FROM u WHERE t.id = u.id AND t.id IN (SELECT id FROM old) \
               RETURNING t.id, t.outcome, t.points \
             ) \
             INSERT INTO score_ledger (user_id, tournament_id, source, source_id, subject_id, \
               old_outcome, new_outcome, old_points, new_points, reason, revision) \
             SELECT old.user_id, $4, '{source}', old.id, old.subject_id, old.outcome, \
               changed.outcome, old.points, changed.points, \
               CASE WHEN changed.outcome = 'void' THEN 'cancelled' \
                    WHEN old.outcome = 'pending' THEN 'result' ELSE 'correction' END, $5 \
             FROM old JOIN changed ON changed.id = old.id ORDER BY old.id \
             RETURNING {}",
            super::spectator_postgres::ledger_columns()
        )))
        .bind(&ids)
        .bind(&outcomes)
        .bind(&points)
        .bind(tournament_id)
        .bind(revision.as_deref())
        .fetch_all(&mut **tx)
        .await?
        .into_iter()
        .map(super::spectator_postgres::ledger_entry)
        .collect::<Result<Vec<_>, _>>()?;
        written.extend(rows);
    }
    sqlx::query(
        "INSERT INTO pickem_resolution (tournament_id, resolved_at, settled) \
             VALUES ($1, now(), $2) ON CONFLICT (tournament_id) \
             DO UPDATE SET resolved_at = now(), settled = EXCLUDED.settled",
    )
    .bind(tournament_id)
    .bind(settled)
    .execute(&mut **tx)
    .await?;
    written.sort_by_key(|e| e.id);
    Ok(written)
}
