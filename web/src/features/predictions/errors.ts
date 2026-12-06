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

// Champs d'une question refusés par le serveur (400).
export type QuestionField = 'kind' | 'step' | 'points' | 'opens_at' | 'locks_at'
export type QuestionErrors = Partial<Record<QuestionField, MessageKey>>

export function questionFieldErrors(error: unknown): QuestionErrors | null {
  if (!(error instanceof ApiError) || error.status !== 400) return null
  const found = getFieldErrors(error.body, ['kind', 'params', 'points', 'opens_at', 'locks_at'])
  const errors: QuestionErrors = {}
  if (found.kind) errors.kind = 'predictions.builder.errors.kind'
  if (found.params) errors.step = 'predictions.builder.errors.step'
  if (found.points) errors.points = 'predictions.builder.errors.points'
  if (found.opens_at) errors.opens_at = 'predictions.builder.errors.opensAt'
  if (found.locks_at) errors.locks_at = 'predictions.builder.errors.locksAt'
  return Object.keys(errors).length > 0 ? errors : null
}
