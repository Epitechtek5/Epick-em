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
}

export type PredictionInput = { winner_id: string; score?: DuelScore } | { ranking: string[] }

// ---- Pick'em ----------------------------------------------------------------------------------

export type QuestionKind = 'tournament_winner' | 'top_scorer' | 'step_qualifiers'

export type AnswerInput = { participant_id: string } | { participant_ids: string[] }

export interface PickemAnswer {
  id: string
  question_id: string
  answer: AnswerInput
  outcome: Outcome
  points: number
  updated_at: string
}

export interface PickemQuestion {
  id: string
  tournament_id: string
  kind: QuestionKind
  params: { step_id?: string }
  points: number
  opens_at: string
  locks_at: string
  created_at: string
}

export interface PickemQuestionView extends PickemQuestion {
  // Réponses fermées (y compris avant l'ouverture).
  locked: boolean
  upcoming: boolean
  // Nombre d'inscrits à choisir.
  expected: number
  my_answer: PickemAnswer | null
  // Bonnes réponses officielles ; null tant que la question n'est pas tranchée, vide si elle est
  // sans objet.
  correct_participant_ids: string[] | null
}

export interface EligibleStep {
  step_id: string
  position: number
  expected: number
}

export interface PickemTemplate {
  kind: QuestionKind
  default_points: number
  available: boolean
  // Explication du serveur quand le modèle n'est pas proposé.
  reason: string | null
  steps: EligibleStep[]
}

export interface QuestionInput {
  kind: QuestionKind
  params?: { step_id: string }
  points: number
  // Absent : ouverture immédiate.
  opens_at?: string
  locks_at: string
}

export interface QuestionChanges {
  points?: number
  locks_at?: string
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
