import type { Match } from '@/features/matches/types'
import type { AnswerInput, DuelScore, Prediction, PredictionHistory } from './types'

export type PredictionStatus = 'open' | 'locked' | 'resolved'
export const PREDICTION_STATUSES: readonly PredictionStatus[] = ['open', 'locked', 'resolved']

export function historyStatus(entry: PredictionHistory): PredictionStatus {
  if (entry.outcome !== 'pending') return 'resolved'
  return entry.context.locked ? 'locked' : 'open'
}

// État affiché d'un match sans interroger le serveur (listes, tableau) : mêmes critères que lui,
// qui reste seul juge à l'écriture.
export function seemsLocked(match: Pick<Match, 'status' | 'started_at' | 'scheduled_at'>, now = Date.now()): boolean {
  if (match.status !== 'scheduled' || match.started_at) return true
  const scheduled = match.scheduled_at ? Date.parse(match.scheduled_at) : NaN
  return Number.isFinite(scheduled) && scheduled <= now
}

// Inscrits choisis, dans l'ordre.
export function picksOf(prediction: Pick<Prediction, 'winner_id' | 'ranking'>): string[] {
  return prediction.winner_id ? [prediction.winner_id] : (prediction.ranking ?? [])
}

export function answerIds(answer: AnswerInput | undefined): string[] {
  if (!answer) return []
  return 'participant_ids' in answer ? answer.participant_ids : [answer.participant_id]
}

export const formatScore = (score: DuelScore) => `${score.winner_games}–${score.loser_games}`
