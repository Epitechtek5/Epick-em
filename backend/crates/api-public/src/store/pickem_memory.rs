//! Pronostics et Pick'em en mémoire, pour [`MemoryStore`](super::MemoryStore).

use async_trait::async_trait;
use std::collections::{HashMap, HashSet};
use std::sync::Mutex;
use uuid::Uuid;

use super::pickem::{
    Answer, AnswerInput, BracketPredictionInput, Cancellation, LeaderboardEntry, LeaderboardFilter,
    NewCancellation, PickOutcome, PickemStore, Prediction, PredictionConfig, PredictionConfigInput,
    PredictionInput, Question, QuestionInput, QuestionUpdate, Resolved,
};
use super::spectator::{Award, LedgerEntry, LedgerReason, LedgerSource};
use super::{MemoryStore, StoreError, now_rfc3339};

#[derive(Default)]
pub(super) struct State {
    pub(super) predictions: Vec<Prediction>,
    pub(super) questions: Vec<Question>,
    pub(super) answers: Vec<Answer>,
    /// Tournoi → (ordre de résolution, réglé).
    resolutions: HashMap<Uuid, (u64, bool)>,
    resolution_clock: u64,
    configs: Vec<PredictionConfig>,
    cancellations: Vec<Cancellation>,
    /// Historique des points, par `id` croissant.
    pub(super) ledger: Vec<LedgerEntry>,
    pub(super) awards: Vec<Award>,
}

#[derive(Default)]
pub(super) struct PickemMemory {
    state: Mutex<State>,
}

impl PickemMemory {
    pub(super) fn state(&self) -> std::sync::MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(|e| e.into_inner())
    }
}

#[async_trait]
impl PickemStore for MemoryStore {
    async fn save_bracket_prediction(
        &self,
        input: BracketPredictionInput,
    ) -> Result<Vec<Prediction>, StoreError> {
        self.with_bracket_prediction_gate(&input, || {
            let mut state = self.pickem.state();
            let config = state
                .configs
                .iter()
                .filter(|config| config.tournament_id == input.tournament_id)
                .find(|config| config.step_id == Some(input.step_id))
                .or_else(|| {
                    state.configs.iter().find(|config| {
                        config.tournament_id == input.tournament_id && config.step_id.is_none()
                    })
                });
            let now = now_rfc3339();
            if config.is_none_or(|config| config.mode == super::PredictionMode::Match)
                || config
                    .and_then(|config| config.locks_at.as_ref())
                    .is_some_and(|at| at <= &now)
            {
                return Err(StoreError::PredictionLocked);
            }
            let picks: HashMap<_, _> = input.picks.iter().copied().collect();
            state.predictions.retain(|row| {
                row.user_id != input.user_id
                    || row.bracket_step_id != Some(input.step_id)
                    || picks.contains_key(&row.match_id)
            });
            let mut saved = Vec::with_capacity(input.picks.len());
            for &(match_id, winner_id) in &input.picks {
                let found = state.predictions.iter_mut().find(|row| {
                    row.user_id == input.user_id
                        && row.bracket_step_id == Some(input.step_id)
                        && row.match_id == match_id
                });
                if let Some(row) = found {
                    if row.winner_id != Some(winner_id) {
                        row.winner_id = Some(winner_id);
                        row.outcome = PickOutcome::Pending;
                        row.points = 0.0;
                        row.updated_at = now.clone();
                    }
                    saved.push(row.clone());
                } else {
                    let row = Prediction {
                        id: Uuid::new_v4(),
                        user_id: input.user_id,
                        tournament_id: input.tournament_id,
                        match_id,
                        bracket_step_id: Some(input.step_id),
                        winner_id: Some(winner_id),
                        ranking: None,
                        score: None,
                        outcome: PickOutcome::Pending,
                        points: 0.0,
                        created_at: now.clone(),
                        updated_at: now.clone(),
                    };
                    state.predictions.push(row.clone());
                    saved.push(row);
                }
            }
            Ok(saved)
        })
    }

    async fn list_bracket_predictions(
        &self,
        user_id: Uuid,
        step_id: Uuid,
    ) -> Result<Vec<Prediction>, StoreError> {
        Ok(self
            .pickem
            .state()
            .predictions
            .iter()
            .filter(|row| row.user_id == user_id && row.bracket_step_id == Some(step_id))
            .cloned()
            .collect())
    }

    async fn upsert_prediction(&self, input: PredictionInput) -> Result<Prediction, StoreError> {
        self.with_prediction_gate(input.match_id, || {
            let mut state = self.pickem.state();
            let now = now_rfc3339();
            if let Some(found) = state.predictions.iter_mut().find(|p| {
                p.bracket_step_id.is_none()
                    && p.user_id == input.user_id
                    && p.match_id == input.match_id
            }) {
                found.winner_id = input.winner_id;
                found.ranking = input.ranking;
                found.score = input.score;
                found.outcome = PickOutcome::Pending;
                found.points = 0.0;
                found.updated_at = now;
                return Ok(found.clone());
            }
            let prediction = Prediction {
                id: Uuid::new_v4(),
                user_id: input.user_id,
                tournament_id: input.tournament_id,
                match_id: input.match_id,
                bracket_step_id: None,
                winner_id: input.winner_id,
                ranking: input.ranking,
                score: input.score,
                outcome: PickOutcome::Pending,
                points: 0.0,
                created_at: now.clone(),
                updated_at: now,
            };
            state.predictions.push(prediction.clone());
            Ok(prediction)
        })
    }

    async fn find_prediction(
        &self,
        user_id: Uuid,
        match_id: Uuid,
    ) -> Result<Option<Prediction>, StoreError> {
        Ok(self
            .pickem
            .state()
            .predictions
            .iter()
            .find(|p| p.bracket_step_id.is_none() && p.user_id == user_id && p.match_id == match_id)
            .cloned())
    }

    async fn delete_prediction(&self, user_id: Uuid, match_id: Uuid) -> Result<bool, StoreError> {
        self.with_prediction_gate(match_id, || {
            let mut state = self.pickem.state();
            let before = state.predictions.len();
            state.predictions.retain(|p| {
                p.bracket_step_id.is_some() || p.user_id != user_id || p.match_id != match_id
            });
            Ok(state.predictions.len() != before)
        })
    }

    async fn list_match_predictions(&self, match_id: Uuid) -> Result<Vec<Prediction>, StoreError> {
        Ok(self
            .pickem
            .state()
            .predictions
            .iter()
            .filter(|p| p.bracket_step_id.is_none() && p.match_id == match_id)
            .cloned()
            .collect())
    }

    async fn list_user_predictions(
        &self,
        user_id: Uuid,
        tournament_id: Option<Uuid>,
    ) -> Result<Vec<Prediction>, StoreError> {
        let mut found: Vec<Prediction> = self
            .pickem
            .state()
            .predictions
            .iter()
            .filter(|p| {
                p.bracket_step_id.is_none()
                    && p.user_id == user_id
                    && tournament_id.is_none_or(|t| p.tournament_id == t)
            })
            .cloned()
            .collect();
        found.reverse();
        Ok(found)
    }

    async fn list_tournament_predictions(
        &self,
        tournament_id: Uuid,
    ) -> Result<Vec<Prediction>, StoreError> {
        Ok(self
            .pickem
            .state()
            .predictions
            .iter()
            .filter(|p| p.tournament_id == tournament_id)
            .cloned()
            .collect())
    }

    async fn create_question(&self, input: QuestionInput) -> Result<Question, StoreError> {
        let question = Question {
            id: Uuid::new_v4(),
            tournament_id: input.tournament_id,
            kind: input.kind,
            params: input.params,
            points: input.points,
            opens_at: input.opens_at,
            locks_at: input.locks_at,
            created_at: now_rfc3339(),
        };
        self.pickem.state().questions.push(question.clone());
        Ok(question)
    }

    async fn find_question(&self, id: Uuid) -> Result<Option<Question>, StoreError> {
        Ok(self
            .pickem
            .state()
            .questions
            .iter()
            .find(|q| q.id == id)
            .cloned())
    }

    async fn list_questions(&self, tournament_id: Uuid) -> Result<Vec<Question>, StoreError> {
        let mut found: Vec<Question> = self
            .pickem
            .state()
            .questions
            .iter()
            .filter(|q| q.tournament_id == tournament_id)
            .cloned()
            .collect();
        found.sort_by(|a, b| a.locks_at.cmp(&b.locks_at));
        Ok(found)
    }

    async fn update_question(
        &self,
        id: Uuid,
        update: QuestionUpdate,
    ) -> Result<Option<Question>, StoreError> {
        let mut state = self.pickem.state();
        let Some(question) = state.questions.iter_mut().find(|q| q.id == id) else {
            return Ok(None);
        };
        if question.opens_at <= now_rfc3339() {
            return Err(StoreError::PickemLocked);
        }
        if let Some(points) = update.points {
            question.points = points;
        }
        if let Some(locks_at) = update.locks_at {
            question.locks_at = locks_at;
        }
        Ok(Some(question.clone()))
    }

    async fn delete_question(&self, id: Uuid) -> Result<bool, StoreError> {
        let mut state = self.pickem.state();
        if state
            .questions
            .iter()
            .any(|q| q.id == id && q.opens_at <= now_rfc3339())
        {
            return Err(StoreError::PickemLocked);
        }
        let before = state.questions.len();
        state.questions.retain(|q| q.id != id);
        state.answers.retain(|a| a.question_id != id);
        Ok(state.questions.len() != before)
    }

    async fn upsert_answer(&self, input: AnswerInput) -> Result<Answer, StoreError> {
        self.with_pickem_gate(input.tournament_id, || {
            let mut state = self.pickem.state();
            let now = now_rfc3339();
            if !state
                .questions
                .iter()
                .any(|q| q.id == input.question_id && q.opens_at <= now && now < q.locks_at)
            {
                return Err(StoreError::PickemLocked);
            }
            if let Some(found) = state
                .answers
                .iter_mut()
                .find(|a| a.user_id == input.user_id && a.question_id == input.question_id)
            {
                found.answer = input.answer;
                found.outcome = PickOutcome::Pending;
                found.points = 0.0;
                found.updated_at = now;
                return Ok(found.clone());
            }
            let answer = Answer {
                id: Uuid::new_v4(),
                question_id: input.question_id,
                tournament_id: input.tournament_id,
                user_id: input.user_id,
                answer: input.answer,
                outcome: PickOutcome::Pending,
                points: 0.0,
                created_at: now.clone(),
                updated_at: now,
            };
            state.answers.push(answer.clone());
            Ok(answer)
        })
    }

    async fn list_user_answers(
        &self,
        user_id: Uuid,
        tournament_id: Uuid,
    ) -> Result<Vec<Answer>, StoreError> {
        Ok(self
            .pickem
            .state()
            .answers
            .iter()
            .filter(|a| a.user_id == user_id && a.tournament_id == tournament_id)
            .cloned()
            .collect())
    }

    async fn list_tournament_answers(
        &self,
        tournament_id: Uuid,
    ) -> Result<Vec<Answer>, StoreError> {
        Ok(self
            .pickem
            .state()
            .answers
            .iter()
            .filter(|a| a.tournament_id == tournament_id)
            .cloned()
            .collect())
    }

    async fn save_resolution(
        &self,
        tournament_id: Uuid,
        predictions: Vec<Resolved>,
        results: super::QuestionResults,
        settled: bool,
        revision: Option<String>,
    ) -> Result<Vec<LedgerEntry>, StoreError> {
        self.save_resolution_now(tournament_id, predictions, results, settled, revision)
    }

    async fn list_prediction_configs(
        &self,
        tournament_id: Uuid,
    ) -> Result<Vec<PredictionConfig>, StoreError> {
        let mut found: Vec<PredictionConfig> = self
            .pickem
            .state()
            .configs
            .iter()
            .filter(|c| c.tournament_id == tournament_id)
            .cloned()
            .collect();
        found.sort_by_key(|c| (c.step_id.is_some(), c.step_id));
        Ok(found)
    }

    async fn upsert_prediction_config(
        &self,
        input: PredictionConfigInput,
    ) -> Result<PredictionConfig, StoreError> {
        let mut state = self.pickem.state();
        let config = PredictionConfig {
            tournament_id: input.tournament_id,
            step_id: input.step_id,
            mode: input.mode,
            winner_points: input.winner_points,
            exact_score_bonus: input.exact_score_bonus,
            round_weights: input.round_weights,
            locks_at: input.locks_at,
            updated_at: now_rfc3339(),
        };
        state
            .configs
            .retain(|c| !(c.tournament_id == config.tournament_id && c.step_id == config.step_id));
        state.configs.push(config.clone());
        Ok(config)
    }

    async fn delete_prediction_config(
        &self,
        tournament_id: Uuid,
        step_id: Uuid,
    ) -> Result<bool, StoreError> {
        let mut state = self.pickem.state();
        let before = state.configs.len();
        state
            .configs
            .retain(|c| !(c.tournament_id == tournament_id && c.step_id == Some(step_id)));
        Ok(state.configs.len() != before)
    }

    async fn sync_cancellations(
        &self,
        tournament_id: Uuid,
        voided: Vec<NewCancellation>,
    ) -> Result<Vec<Cancellation>, StoreError> {
        let mut state = self.pickem.state();
        let still: HashSet<Uuid> = voided.iter().map(|v| v.question_id).collect();
        state
            .cancellations
            .retain(|c| c.tournament_id != tournament_id || still.contains(&c.question_id));
        let mut created = Vec::new();
        for v in voided {
            if state
                .cancellations
                .iter()
                .any(|c| c.question_id == v.question_id)
            {
                continue;
            }
            let cancellation = Cancellation {
                question_id: v.question_id,
                tournament_id: v.tournament_id,
                reason: v.reason,
                user_ids: v.user_ids,
                created_at: now_rfc3339(),
            };
            state.cancellations.push(cancellation.clone());
            created.push(cancellation);
        }
        Ok(created)
    }

    async fn list_cancellations(
        &self,
        tournament_id: Uuid,
    ) -> Result<Vec<Cancellation>, StoreError> {
        Ok(self
            .pickem
            .state()
            .cancellations
            .iter()
            .filter(|c| c.tournament_id == tournament_id)
            .cloned()
            .collect())
    }

    async fn tournaments_to_resolve(&self, limit: i64) -> Result<Vec<Uuid>, StoreError> {
        let state = self.pickem.state();
        let mut seen = HashSet::new();
        let mut found: Vec<(u64, Uuid)> = state
            .predictions
            .iter()
            .map(|p| p.tournament_id)
            .chain(state.questions.iter().map(|q| q.tournament_id))
            .filter(|id| seen.insert(*id))
            .map(|id| {
                (
                    state.resolutions.get(&id).map_or(0, |(clock, _)| *clock),
                    id,
                )
            })
            .collect();
        found.sort_by_key(|(clock, _)| *clock);
        Ok(found
            .into_iter()
            .take(usize::try_from(limit).unwrap_or(0))
            .map(|(_, id)| id)
            .collect())
    }

    async fn leaderboard(
        &self,
        filter: LeaderboardFilter,
        limit: i64,
        offset: i64,
    ) -> Result<Vec<LeaderboardEntry>, StoreError> {
        let state = self.pickem.state();
        let keep = |tournament_id: Uuid, user_id: Uuid| {
            filter
                .tournament_ids
                .as_ref()
                .is_none_or(|ids| ids.contains(&tournament_id))
                && filter
                    .user_ids
                    .as_ref()
                    .is_none_or(|ids| ids.contains(&user_id))
        };
        let rows = state
            .predictions
            .iter()
            .filter(|p| keep(p.tournament_id, p.user_id))
            .map(|p| (p.user_id, p.outcome, p.points))
            .chain(
                state
                    .answers
                    .iter()
                    .filter(|a| keep(a.tournament_id, a.user_id))
                    .map(|a| (a.user_id, a.outcome, a.points)),
            );
        let mut totals: HashMap<Uuid, (f64, i64, i64)> = HashMap::new();
        for (user_id, outcome, points) in rows {
            let entry = totals.entry(user_id).or_default();
            entry.0 += points;
            if matches!(outcome, PickOutcome::Correct | PickOutcome::Partial) {
                entry.1 += 1;
            }
            if !matches!(outcome, PickOutcome::Pending | PickOutcome::Void) {
                entry.2 += 1;
            }
        }
        let mut sorted: Vec<(Uuid, (f64, i64, i64))> = totals.into_iter().collect();
        sorted.sort_by(|a, b| b.1.0.total_cmp(&a.1.0).then(a.0.cmp(&b.0)));
        let mut entries: Vec<LeaderboardEntry> = Vec::with_capacity(sorted.len());
        for (index, (user_id, (points, correct, resolved))) in sorted.into_iter().enumerate() {
            let rank = match entries.last() {
                Some(previous) if previous.points == points => previous.rank,
                _ => index as i64 + 1,
            };
            entries.push(LeaderboardEntry {
                rank,
                user_id,
                points,
                correct,
                resolved,
            });
        }
        Ok(entries
            .into_iter()
            .skip(usize::try_from(offset).unwrap_or(0))
            .take(usize::try_from(limit).unwrap_or(0))
            .collect())
    }
}

impl super::MemoryStore {
    pub(super) fn save_resolution_now(
        &self,
        tournament_id: Uuid,
        predictions: Vec<Resolved>,
        results: super::QuestionResults,
        settled: bool,
        revision: Option<String>,
    ) -> Result<Vec<LedgerEntry>, StoreError> {
        let mut state = self.pickem.state();
        let now = now_rfc3339();
        let mut changes = Vec::new();
        for resolved in predictions {
            if let Some(p) = state
                .predictions
                .iter_mut()
                .find(|p| p.id == resolved.id && p.tournament_id == tournament_id)
                && (p.outcome != resolved.outcome || p.points != resolved.points)
            {
                changes.push((
                    LedgerSource::Prediction,
                    p.id,
                    p.user_id,
                    p.match_id,
                    p.outcome,
                    p.points,
                    resolved,
                ));
                p.outcome = resolved.outcome;
                p.points = resolved.points;
                p.updated_at = now.clone();
            }
        }
        for resolved in results.answers {
            if let Some(a) = state
                .answers
                .iter_mut()
                .find(|a| a.id == resolved.id && a.tournament_id == tournament_id)
                && (a.outcome != resolved.outcome || a.points != resolved.points)
            {
                changes.push((
                    LedgerSource::Answer,
                    a.id,
                    a.user_id,
                    a.question_id,
                    a.outcome,
                    a.points,
                    resolved,
                ));
                a.outcome = resolved.outcome;
                a.points = resolved.points;
                a.updated_at = now.clone();
            }
        }
        let mut written = Vec::with_capacity(changes.len());
        for (source, source_id, user_id, subject_id, old_outcome, old_points, new) in changes {
            let id = state.ledger.last().map_or(1, |e| e.id + 1);
            written.push(LedgerEntry {
                id,
                user_id,
                tournament_id,
                source,
                source_id,
                subject_id,
                old_outcome,
                new_outcome: new.outcome,
                old_points,
                new_points: new.points,
                reason: LedgerReason::between(old_outcome, new.outcome),
                revision: revision.clone(),
                created_at: now.clone(),
            });
            state.ledger.extend(written.last().cloned());
        }
        state.resolution_clock += 1;
        let clock = state.resolution_clock;
        state.resolutions.insert(tournament_id, (clock, settled));
        Ok(written)
    }
}
