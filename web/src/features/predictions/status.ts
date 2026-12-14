import type { Match } from '@/features/matches/types'
import { describeAnswer } from './pickem'
import type { DuelScore, Prediction, PredictionHistory, StoredAnswer } from './types'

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

// Inscrits d'une réponse ; aucun pour une option, un nombre ou oui/non.
export function answerIds(answer: StoredAnswer | undefined): string[] {
  return describeAnswer(answer).participantIds ?? []
}

export const formatScore = (score: DuelScore) => `${score.winner_games}–${score.loser_games}`
