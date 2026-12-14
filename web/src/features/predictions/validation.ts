import { fromLocalInput } from '@/features/tournaments/validation'
import type { ConfigErrors, QuestionErrors } from './errors'
import type { ParamOption, PickemTemplate, PredictionConfigInput, PredictionMode, QuestionInput, QuestionKind, QuestionParams } from './types'

// Règles du serveur (api-public/pickem.rs).
export const POINTS_MIN = 1
export const POINTS_MAX = 100
export const RANKING_MIN = 2

export interface QuestionValues {
  kind: QuestionKind | ''
  step_id: string
  // Statistique choisie ; vide pour `top_scorer` : points du tournoi.
  stat: string
  metric: string
  predicate: string
  at_least: string
  size: string
  points: string
  // Valeurs `datetime-local` (heure locale) ; ouverture vide : immédiate.
  opens_at: string
  locks_at: string
}

export function validPoints(value: string): boolean {
  return /^\d+$/.test(value.trim()) && Number(value) >= POINTS_MIN && Number(value) <= POINTS_MAX
}

export const optionsOf = (template: Pick<PickemTemplate, 'param_options'> | undefined, param: ParamOption['param']) =>
  (template?.param_options ?? []).filter((option) => option.param === param)

const hasOption = (template: PickemTemplate | undefined, param: ParamOption['param'], key: string) =>
  optionsOf(template, param).some((option) => option.key === key)

// Le modèle demande-t-il une statistique avec ces valeurs ?
export function needsStat(values: Pick<QuestionValues, 'kind' | 'metric' | 'predicate'>): boolean {
  return (
    values.kind === 'most_picked' ||
    (values.kind === 'total' && values.metric === 'stat') ||
    (values.kind === 'yes_no' && values.predicate === 'stat_threshold')
  )
}

export function validateQuestion(values: QuestionValues, template: PickemTemplate | undefined, now = Date.now()): QuestionErrors {
  const errors: QuestionErrors = {}
  if (values.kind === '' || !template) errors.kind = 'predictions.builder.errors.kind'
  if (values.kind === 'step_qualifiers' && !(template?.steps ?? []).some((step) => step.step_id === values.step_id)) {
    errors.step = 'predictions.builder.errors.step'
  }
  if (values.kind === 'total' && !hasOption(template, 'metric', values.metric)) errors.metric = 'predictions.builder.errors.metric'
  if (values.kind === 'yes_no' && !hasOption(template, 'predicate', values.predicate)) errors.predicate = 'predictions.builder.errors.predicate'
  if (needsStat(values) && !hasOption(template, 'stat', values.stat)) errors.stat = 'predictions.builder.errors.stat'
  if (values.kind === 'top_scorer' && values.stat !== '' && !hasOption(template, 'stat', values.stat)) errors.stat = 'predictions.builder.errors.stat'
  if (values.kind === 'yes_no' && values.predicate === 'stat_threshold') {
    const threshold = values.at_least.trim()
    if (!/^\d+([.,]\d+)?$/.test(threshold)) errors.at_least = 'predictions.builder.errors.atLeast'
  }
  if (values.kind === 'ranking') {
    const max = template?.max_size ?? 0
    const size = Number(values.size)
    if (!/^\d+$/.test(values.size.trim()) || size < RANKING_MIN || size > max) errors.size = 'predictions.builder.errors.size'
  }
  if (!validPoints(values.points)) errors.points = 'predictions.builder.errors.points'
  const opens = values.opens_at.trim() ? fromLocalInput(values.opens_at) : null
  const locks = fromLocalInput(values.locks_at)
  if (!locks || Date.parse(locks) <= now) errors.locks_at = 'predictions.builder.errors.locksAt'
  if (values.opens_at.trim() && (!opens || (locks !== null && opens >= locks))) errors.opens_at = 'predictions.builder.errors.opensAt'
  return errors
}

// Réglages envoyés pour ce modèle ; null si le modèle n'en a pas.
export function questionParams(values: QuestionValues): QuestionParams | null {
  switch (values.kind) {
    case 'step_qualifiers':
      return { step_id: values.step_id }
    case 'top_scorer':
      return values.stat ? { stat: values.stat } : null
    case 'most_picked':
      return { stat: values.stat }
    case 'total':
      return values.metric === 'stat' ? { metric: 'stat', stat: values.stat } : { metric: values.metric as 'matches' | 'games' }
    case 'ranking':
      return { size: Number(values.size) }
    case 'yes_no':
      return values.predicate === 'stat_threshold'
        ? { predicate: 'stat_threshold', stat: values.stat, at_least: Number(values.at_least.trim().replace(',', '.')) }
        : { predicate: 'decider_game' }
    default:
      return null
  }
}

// À n'appeler qu'avec des valeurs valides.
export function toQuestionInput(values: QuestionValues): QuestionInput {
  const opens = values.opens_at.trim() ? fromLocalInput(values.opens_at) : null
  const params = questionParams(values)
  return {
    kind: values.kind as QuestionKind,
    ...(params ? { params } : {}),
    points: Number(values.points),
    ...(opens ? { opens_at: opens } : {}),
    locks_at: fromLocalInput(values.locks_at) ?? '',
  }
}

// ---- Réglage des pronostics de match (api-public/prediction_config.rs) ----------------------

export const CONFIG_POINTS_MAX = 1000
export const WEIGHTS_MAX = 32
export const WEIGHT_MAX = 100

export interface ConfigValues {
  mode: PredictionMode
  winner_points: string
  exact_score_bonus: string
  // Coefficients séparés par des espaces ou des points-virgules ; vide : aucune pondération.
  round_weights: string
  // Étape seulement : `datetime-local`, vide pour le premier match prévu.
  locks_at: string
}

const decimal = (value: string) => {
  const text = value.trim().replace(',', '.')
  return /^\d+(\.\d+)?$/.test(text) ? Number(text) : NaN
}

export function parseWeights(value: string): number[] | null {
  // Séparés par des espaces ou des points-virgules : la virgule reste décimale (« 1,5 »).
  const parts = value.split(/[\s;]+/).filter(Boolean)
  const weights = parts.map(decimal)
  if (weights.length > WEIGHTS_MAX || weights.some((weight) => !(weight > 0 && weight <= WEIGHT_MAX))) return null
  return weights
}

export function validateConfig(values: ConfigValues, step: boolean, now = Date.now()): ConfigErrors {
  const errors: ConfigErrors = {}
  const winner = decimal(values.winner_points)
  if (!(winner > 0 && winner <= CONFIG_POINTS_MAX)) errors.winner_points = 'predictions.config.errors.winnerPoints'
  const bonus = decimal(values.exact_score_bonus)
  if (!(bonus >= 0 && bonus <= CONFIG_POINTS_MAX)) errors.exact_score_bonus = 'predictions.config.errors.exactBonus'
  if (parseWeights(values.round_weights) === null) errors.round_weights = 'predictions.config.errors.roundWeights'
  if (step && values.locks_at.trim()) {
    const locks = fromLocalInput(values.locks_at)
    if (!locks || Date.parse(locks) <= now) errors.locks_at = 'predictions.config.errors.locksAt'
  }
  return errors
}

// À n'appeler qu'avec des valeurs valides.
export function toConfigInput(values: ConfigValues, step: boolean): PredictionConfigInput {
  const locks = step && values.locks_at.trim() ? fromLocalInput(values.locks_at) : null
  return {
    mode: values.mode,
    winner_points: decimal(values.winner_points),
    exact_score_bonus: decimal(values.exact_score_bonus),
    round_weights: parseWeights(values.round_weights) ?? [],
    ...(locks ? { locks_at: locks } : {}),
  }
}
