import type { Bracket } from '@/features/matches/types'

// Contrat vérifié sur le backend (api-public/predictions.rs, api-public/pickem.rs). L'OpenAPI du
// dépôt ne décrit pas encore ces ressources : types écrits à la main. Rien n'est propre à une
// source : un tournoi importé a exactement les mêmes pronostics qu'un tournoi local.
export type Outcome = 'pending' | 'correct' | 'partial' | 'incorrect' | 'void'

// Score exact d'un duel, dans l'ordre vainqueur pronostiqué – adversaire.
export interface DuelScore {
  winner_games: number
  loser_games: number
}

export interface Prediction {
  id: string
  user_id: string
  tournament_id: string
  match_id: string
  // Duel : inscrit pronostiqué vainqueur.
  winner_id: string | null
  // Mêlée générale : inscrits dans l'ordre pronostiqué.
  ranking: string[] | null
  score: DuelScore | null
  outcome: Outcome
  // 0 tant que le match n'est pas résolu.
  points: number
  created_at: string
  updated_at: string
}

export interface MatchPrediction extends Prediction {
  locked: boolean
}

// Pronostic avec l'état du match (GET /predictions?include_context=true).
export interface PredictionHistory extends Prediction {
  context: {
    tournament_name: string
    locked: boolean
    // null : le match n'existe plus.
    step_id: string | null
    match_number: number | null
    scheduled_at: string | null
    names: Record<string, string>
  }
}

// Le détail et la répartition ne sont fournis qu'après le verrouillage.
export interface MatchPredictions {
  locked: boolean
  count: number
  // Manches à gagner pour proposer un score exact ; null : pas de score exact.
  score_wins_required: number | null
  distribution: Record<string, number>
  // Réglage effectif du match (coefficient de ronde déjà appliqué). Facultatifs : anciens serveurs.
  mode?: PredictionMode
  winner_points?: number
  exact_score_bonus?: number
  // Première échéance effective (match, ou phase en mode `bracket`).
  locks_at?: string | null
}

export type PredictionInput = { winner_id: string; score?: DuelScore } | { ranking: string[] }

// ---- Pick'em ----------------------------------------------------------------------------------

export type QuestionKind = 'tournament_winner' | 'top_scorer' | 'step_qualifiers' | 'most_picked' | 'total' | 'ranking' | 'yes_no'
export const QUESTION_KINDS: readonly QuestionKind[] = [
  'tournament_winner',
  'step_qualifiers',
  'top_scorer',
  'most_picked',
  'total',
  'ranking',
  'yes_no',
]

export type ParticipantAnswer = { participant_id: string } | { participant_ids: string[] }
// Corps envoyé : un ou plusieurs inscrits, une option, un nombre entier ou oui/non.
export type AnswerInput = ParticipantAnswer | { choice: string } | { count: number } | { yes: boolean }
// Réponse enregistrée : le serveur range nombres et booléens dans `value`.
export type StoredAnswer = ParticipantAnswer | { choice: string } | { value: number | boolean }
// Bonne réponse : égalités permises (plusieurs inscrits ou options).
export type CorrectAnswer = { participant_ids: string[] } | { choices: string[] } | { value: number | boolean }

export interface PickemAnswer {
  id: string
  question_id: string
  answer: StoredAnswer
  outcome: Outcome
  points: number
  updated_at: string
}

export type TotalMetric = 'matches' | 'games' | 'stat'
export type YesNoPredicate = 'decider_game' | 'stat_threshold'

export interface QuestionParams {
  step_id?: string
  stat?: string
  metric?: TotalMetric
  predicate?: YesNoPredicate
  at_least?: number
  size?: number
}

export interface PickemQuestion {
  id: string
  tournament_id: string
  kind: QuestionKind
  params: QuestionParams
  points: number
  opens_at: string
  locks_at: string
  created_at: string
}

export type QuestionStatus = 'pending' | 'resolved' | 'cancelled'
export type CancellationReason = 'tournament_cancelled' | 'subject_removed' | 'data_unavailable'

export interface StatChoice {
  key: string
  label: string
}

export interface PickemQuestionView extends PickemQuestion {
  // Réponses fermées (y compris avant l'ouverture).
  locked: boolean
  upcoming: boolean
  // Nombre d'inscrits à choisir.
  expected: number
  my_answer: PickemAnswer | null
  // Ancien contrat : bonnes réponses en inscrits ; vide si la question est sans objet.
  correct_participant_ids: string[] | null
  // Contrat actuel (facultatif pour les anciens serveurs).
  status?: QuestionStatus
  cancellation_reason?: CancellationReason | null
  correct_answer?: CorrectAnswer | null
  // Options d'une réponse à choix (`most_picked`).
  options?: StatChoice[]
  stat_label?: string | null
  // `false` : les données ne permettent plus de répondre à cette question.
  supported?: boolean
}

export interface EligibleStep {
  step_id: string
  position: number
  expected: number
}

// Valeur permise d'un réglage : `stat` (statistique), `metric` (mesure d'un total) ou
// `predicate` (événement d'une question oui/non).
export interface ParamOption {
  param: 'stat' | 'metric' | 'predicate'
  key: string
  label: string
}

export interface PickemTemplate {
  kind: QuestionKind
  default_points: number
  available: boolean
  // Explication du serveur quand le modèle n'est pas proposé.
  reason: string | null
  steps: EligibleStep[]
  param_options?: ParamOption[]
  // Taille maximale d'un classement (`ranking`).
  max_size?: number | null
}

export interface QuestionInput {
  kind: QuestionKind
  params?: QuestionParams
  points: number
  // Absent : ouverture immédiate.
  opens_at?: string
  locks_at: string
}

export interface QuestionChanges {
  points?: number
  locks_at?: string
}

// ---- Mode et barème des pronostics de match -------------------------------------------------

export type PredictionMode = 'match' | 'bracket' | 'combined'
export const PREDICTION_MODES: readonly PredictionMode[] = ['match', 'bracket', 'combined']

// Réglage effectif d'une portée : défaut du tournoi (`step_id` null) ou étape.
export interface PredictionConfig {
  step_id: string | null
  // `false` : aucun réglage à cette portée, valeurs héritées.
  configured: boolean
  mode: PredictionMode
  winner_points: number
  exact_score_bonus: number
  round_weights: number[]
  // Fermeture enregistrée pour l'étape.
  locks_at: string | null
  // Fermeture effective de l'étape (locks_at, sinon premier match prévu).
  phase_locks_at: string | null
}

export interface PredictionConfigInput {
  mode: PredictionMode
  winner_points: number
  exact_score_bonus: number
  round_weights: number[]
  locks_at?: string
}

// ---- Tableau complet -------------------------------------------------------------------------

export type BracketFeed = { match_id: string; result: 'winner' | 'loser' }
// Inscrit d'entrée, vainqueur ou perdant d'un match précédent, ou emplacement vide.
export type BracketSlot = { participant_id: string } | BracketFeed | null

export interface BracketPick {
  match_id: string
  winner_id: string
}

export interface BracketMatch {
  id: string
  round: number | null
  number: number | null
  bracket: Bracket | null
  slots: BracketSlot[]
  // Grande finale « remise à zéro » : peut devenir sans objet.
  conditional?: boolean
  points: number
  winner_id: string | null
  outcome: Outcome | null
  awarded_points: number | null
}

export interface BracketSummary {
  step_id: string
  step_position: number
  locked: boolean
  locks_at: string | null
  picked: number
  total: number
  possible_points: number
  rounds: Array<{ bracket: Bracket | null; round: number | null; points: number }>
}

export interface BracketPrediction {
  step_id: string
  step_position: number
  locked: boolean
  locks_at: string | null
  matches: BracketMatch[]
}

// ---- Classements ------------------------------------------------------------------------------

export interface LeaderboardRow {
  // Les ex æquo partagent le même rang.
  rank: number
  user_id: string
  username: string | null
  points: number
  correct: number
  resolved: number
}
