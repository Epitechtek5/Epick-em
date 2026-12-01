import { fromLocalInput } from '@/features/tournaments/validation'
import type { QuestionErrors } from './errors'
import type { EligibleStep, QuestionInput, QuestionKind } from './types'

// Règles du serveur (api-public/pickem.rs).
export const POINTS_MIN = 1
export const POINTS_MAX = 100

export interface QuestionValues {
  kind: QuestionKind | ''
  step_id: string
  points: string
  // Valeurs `datetime-local` (heure locale) ; ouverture vide : immédiate.
  opens_at: string
  locks_at: string
}

export function validPoints(value: string): boolean {
  return /^\d+$/.test(value.trim()) && Number(value) >= POINTS_MIN && Number(value) <= POINTS_MAX
}

export function validateQuestion(values: QuestionValues, steps: readonly EligibleStep[], now = Date.now()): QuestionErrors {
  const errors: QuestionErrors = {}
  if (values.kind === '') errors.kind = 'predictions.builder.errors.kind'
  if (values.kind === 'step_qualifiers' && !steps.some((step) => step.step_id === values.step_id)) {
    errors.step = 'predictions.builder.errors.step'
  }
  if (!validPoints(values.points)) errors.points = 'predictions.builder.errors.points'
  const opens = values.opens_at.trim() ? fromLocalInput(values.opens_at) : null
  const locks = fromLocalInput(values.locks_at)
  if (!locks || Date.parse(locks) <= now) errors.locks_at = 'predictions.builder.errors.locksAt'
  if (values.opens_at.trim() && (!opens || (locks !== null && opens >= locks))) errors.opens_at = 'predictions.builder.errors.opensAt'
  return errors
}

// À n'appeler qu'avec des valeurs valides.
export function toQuestionInput(values: QuestionValues): QuestionInput {
  const opens = values.opens_at.trim() ? fromLocalInput(values.opens_at) : null
  return {
    kind: values.kind as QuestionKind,
    ...(values.kind === 'step_qualifiers' ? { params: { step_id: values.step_id } } : {}),
    points: Number(values.points),
    ...(opens ? { opens_at: opens } : {}),
    locks_at: fromLocalInput(values.locks_at) ?? '',
  }
}
