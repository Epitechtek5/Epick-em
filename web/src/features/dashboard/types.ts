import type { Match } from '@/features/matches/types'
import type { CancellationReason, LeaderboardRow, QuestionKind, QuestionParams } from '@/features/predictions/types'
import type { GroupRanking, Step } from '@/features/steps/types'
import type { TournamentStatus } from '@/features/tournaments/types'

// Instantané du tableau de bord en direct (GET /tournaments/{id}/dashboard, api-public/dashboard.rs,
// PR #294). L'OpenAPI du dépôt ne le décrit pas encore : types écrits à la main. L'instantané fait
// autorité : il se relit en entier après chaque invalidation ou reconnexion.

// Une étape, le classement de chacun de ses groupes et tous ses matchs (sans limite).
export interface DashboardStep extends Step {
  groups: GroupRanking[]
  matches: Match[]
}

// Vues bornées par `limit` du fil du direct.
export interface DashboardMatches {
  // Matchs en cours.
  current: Match[]
  // Prochains matchs : par heure prévue (sans heure à la fin), puis étape, ronde et numéro.
  upcoming: Match[]
  // Derniers résultats, du plus récent au plus ancien.
  finished: Match[]
}

// Répartition agrégée des pronostics d'un match fermé, sans aucun nom.
export interface PickSplit {
  match_id: string
  count: number
  // Pronostics par vainqueur choisi (duel) ou par premier du classement (FFA).
  distribution: Record<string, number>
}

export interface DashboardLeaderboards {
  overall: LeaderboardRow[]
  tournament: LeaderboardRow[]
  // Classement du groupe demandé (`group_id`) ; `null` sans groupe.
  group: LeaderboardRow[] | null
}

export type QuestionState = 'upcoming' | 'open' | 'pending' | 'resolved' | 'cancelled'

// Statistiques d'audience d'une question de Pick'em (voir docs/api-public.md).
export interface QuestionStats {
  question_id: string
  kind: QuestionKind
  params: QuestionParams
  points: number
  locks_at: string
  state: QuestionState
  cancellation_reason: CancellationReason | null
  answers: number
  pending: number
  correct: number
  partial: number
  incorrect: number
  void: number
  // `correct / (correct + partial + incorrect)` ; `null` sans réponse tranchée.
  success_rate: number | null
  // Réponses par choix, vide tant que la question n'est pas fermée.
  split: Record<string, number>
}

export interface DashboardSnapshot {
  // Heure du serveur au calcul de l'instantané.
  generated_at: string
  tournament: { id: string; name: string; status: TournamentStatus }
  steps: DashboardStep[]
  matches: DashboardMatches
  pick_splits: PickSplit[]
  leaderboards: DashboardLeaderboards
  questions: QuestionStats[]
}
