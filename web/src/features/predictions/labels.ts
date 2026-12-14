import type { MessageKey } from '@/i18n/context'
import type { CancellationReason, Outcome, PredictionMode, QuestionKind } from './types'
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
  most_picked: 'predictions.question.most_picked',
  total: 'predictions.question.total',
  ranking: 'predictions.question.ranking',
  yes_no: 'predictions.question.yes_no',
}

// Nom de la famille de questions, pour le constructeur.
const FAMILIES: Record<QuestionKind, MessageKey> = {
  tournament_winner: 'predictions.builder.families.tournament_winner',
  top_scorer: 'predictions.builder.families.top_scorer',
  step_qualifiers: 'predictions.builder.families.step_qualifiers',
  most_picked: 'predictions.builder.families.most_picked',
  total: 'predictions.builder.families.total',
  ranking: 'predictions.builder.families.ranking',
  yes_no: 'predictions.builder.families.yes_no',
}

const STATUSES: Record<PredictionStatus, MessageKey> = {
  open: 'predictions.status.open',
  locked: 'predictions.status.locked',
  resolved: 'predictions.status.resolved',
}

const CANCELLATIONS: Record<CancellationReason, MessageKey> = {
  tournament_cancelled: 'predictions.pickem.cancellation.tournament_cancelled',
  subject_removed: 'predictions.pickem.cancellation.subject_removed',
  data_unavailable: 'predictions.pickem.cancellation.data_unavailable',
}

const MODES: Record<PredictionMode, MessageKey> = {
  match: 'predictions.config.modes.match',
  bracket: 'predictions.config.modes.bracket',
  combined: 'predictions.config.modes.combined',
}

const MODE_HINTS: Record<PredictionMode, MessageKey> = {
  match: 'predictions.config.modeHints.match',
  bracket: 'predictions.config.modeHints.bracket',
  combined: 'predictions.config.modeHints.combined',
}

export const outcomeLabelKey = (outcome: Outcome): MessageKey => OUTCOMES[outcome]
export const questionLabelKey = (kind: QuestionKind): MessageKey => QUESTIONS[kind]
export const familyLabelKey = (kind: QuestionKind): MessageKey => FAMILIES[kind]
export const statusLabelKey = (status: PredictionStatus): MessageKey => STATUSES[status]
export const modeLabelKey = (mode: PredictionMode): MessageKey => MODES[mode]
export const modeHintKey = (mode: PredictionMode): MessageKey => MODE_HINTS[mode]
// Motif inconnu (serveur plus récent) : libellé générique.
export const cancellationLabelKey = (reason: string | null | undefined): MessageKey =>
  (reason && CANCELLATIONS[reason as CancellationReason]) || 'predictions.pickem.cancellation.other'

// Motifs d'indisponibilité d'un modèle : l'API renvoie des phrases françaises fixes
// (api-public/pickem.rs, templates), traduites ici. Motif inconnu : libellé générique.
const REASONS: Record<string, MessageKey> = {
  'Le tournoi est terminé.': 'predictions.builder.reasons.over',
  'Les points ne sont pas fournis par la source du tournoi importé.': 'predictions.builder.reasons.externalPoints',
  "Le tournoi n'a pas de barème : personne ne marque de points.": 'predictions.builder.reasons.noScoring',
  'Aucune étape à venir ne qualifie de participants.': 'predictions.builder.reasons.noSteps',
  'La source du tournoi importé ne fournit pas les parties.': 'predictions.builder.reasons.externalNoGames',
  'Les parties du tournoi importé ne sont pas conservées.': 'predictions.builder.reasons.externalGames',
  'Le jeu n’a aucune statistique à choix (personnage, carte…).': 'predictions.builder.reasons.noSelectStat',
  "Le jeu n'a aucune statistique à choix (personnage, carte…).": 'predictions.builder.reasons.noSelectStat',
  'Il faut au moins deux inscrits et une dernière étape pas encore terminée.': 'predictions.builder.reasons.noRanking',
  'Aucune série ni statistique ne permet de trancher.': 'predictions.builder.reasons.noYesNo',
}

export const templateReasonKey = (reason: string): MessageKey => REASONS[reason] ?? 'predictions.builder.reasons.other'

// Libellés des mesures et événements proposés par le serveur (en français dans `param_options`).
const METRICS: Record<string, MessageKey> = {
  matches: 'predictions.builder.metrics.matches',
  games: 'predictions.builder.metrics.games',
  stat: 'predictions.builder.metrics.stat',
}
const PREDICATES: Record<string, MessageKey> = {
  decider_game: 'predictions.builder.predicates.decider_game',
  stat_threshold: 'predictions.builder.predicates.stat_threshold',
}

export const metricLabelKey = (metric: string): MessageKey | null => METRICS[metric] ?? null
export const predicateLabelKey = (predicate: string): MessageKey | null => PREDICATES[predicate] ?? null
