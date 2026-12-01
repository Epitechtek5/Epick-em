import type { MessageKey } from '@/i18n/context'
import type { Outcome, QuestionKind } from './types'
import type { PredictionStatus } from './status'

const OUTCOMES: Record<Outcome, MessageKey> = {
  pending: 'predictions.outcome.pending',
  correct: 'predictions.outcome.correct',
  partial: 'predictions.outcome.partial',
  incorrect: 'predictions.outcome.incorrect',
  void: 'predictions.outcome.void',
}

const QUESTIONS: Record<QuestionKind, MessageKey> = {
  tournament_winner: 'predictions.question.tournament_winner',
  top_scorer: 'predictions.question.top_scorer',
  step_qualifiers: 'predictions.question.step_qualifiers',
}

const STATUSES: Record<PredictionStatus, MessageKey> = {
  open: 'predictions.status.open',
  locked: 'predictions.status.locked',
  resolved: 'predictions.status.resolved',
}

export const outcomeLabelKey = (outcome: Outcome): MessageKey => OUTCOMES[outcome]
export const questionLabelKey = (kind: QuestionKind): MessageKey => QUESTIONS[kind]
export const statusLabelKey = (status: PredictionStatus): MessageKey => STATUSES[status]
