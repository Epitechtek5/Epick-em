import type { MessageKey } from '@/i18n/context'
import { getErrorCode, getFieldErrors } from '@/lib/api/errors'
import { ApiError, NetworkError } from '@/lib/api/http'

// Fermé par le serveur pendant la saisie (seule son horloge compte).
export function isLocked(error: unknown): boolean {
  return error instanceof ApiError && error.status === 409 && ['prediction_locked', 'pickem_locked'].includes(getErrorCode(error.body) ?? '')
}

// Traduit une erreur d'API sur les pronostics, le Pick'em et les classements.
export function predictionErrorKey(error: unknown): MessageKey {
  if (error instanceof NetworkError) return 'games.errors.network'
  if (error instanceof ApiError) {
    if (isLocked(error)) return getErrorCode(error.body) === 'pickem_locked' ? 'predictions.errors.pickemLocked' : 'predictions.errors.locked'
    if (error.status === 400) return 'predictions.errors.invalid'
    if (error.status === 401) return 'games.errors.unauthorized'
    if (error.status === 403) return 'predictions.errors.forbidden'
    if (error.status === 404) return 'predictions.errors.notFound'
  }
  return 'games.errors.generic'
}

// Tableau complet : un refus d'écriture après l'échéance de la phase s'explique à part.
export function bracketErrorKey(error: unknown): MessageKey {
  if (isLocked(error)) return 'predictions.bracket.errors.locked'
  if (error instanceof ApiError && error.status === 400) return 'predictions.bracket.errors.invalid'
  if (error instanceof ApiError && error.status === 404) return 'predictions.bracket.errors.notFound'
  return predictionErrorKey(error)
}

// Champs d'une question, dans l'ordre du formulaire. `params` : réglage refusé par le serveur,
// rattaché au premier réglage affiché.
export const QUESTION_FIELDS = ['kind', 'step', 'stat', 'metric', 'predicate', 'at_least', 'size', 'params', 'points', 'opens_at', 'locks_at'] as const
export type QuestionField = (typeof QUESTION_FIELDS)[number]
export type QuestionErrors = Partial<Record<QuestionField, MessageKey>>

export function questionFieldErrors(error: unknown): QuestionErrors | null {
  if (!(error instanceof ApiError) || error.status !== 400) return null
  const found = getFieldErrors(error.body, ['kind', 'params', 'points', 'opens_at', 'locks_at'])
  const errors: QuestionErrors = {}
  if (found.kind) errors.kind = 'predictions.builder.errors.kind'
  if (found.params) errors.params = 'predictions.builder.errors.params'
  if (found.points) errors.points = 'predictions.builder.errors.points'
  if (found.opens_at) errors.opens_at = 'predictions.builder.errors.opensAt'
  if (found.locks_at) errors.locks_at = 'predictions.builder.errors.locksAt'
  return Object.keys(errors).length > 0 ? errors : null
}

// Champs du réglage des pronostics refusés par le serveur (400).
export type ConfigField = 'winner_points' | 'exact_score_bonus' | 'round_weights' | 'locks_at'
export type ConfigErrors = Partial<Record<ConfigField, MessageKey>>

export function configFieldErrors(error: unknown): ConfigErrors | null {
  if (!(error instanceof ApiError) || error.status !== 400) return null
  const found = getFieldErrors(error.body, ['winner_points', 'exact_score_bonus', 'round_weights', 'locks_at'])
  const errors: ConfigErrors = {}
  if (found.winner_points) errors.winner_points = 'predictions.config.errors.winnerPoints'
  if (found.exact_score_bonus) errors.exact_score_bonus = 'predictions.config.errors.exactBonus'
  if (found.round_weights) errors.round_weights = 'predictions.config.errors.roundWeights'
  if (found.locks_at) errors.locks_at = 'predictions.config.errors.locksAt'
  return Object.keys(errors).length > 0 ? errors : null
}
