import type { Outcome, PickemAnswer, Prediction } from '@/features/predictions/types'

// Contrat des classements de spectateurs, groupes privés, saisons, historique des points et
// récompenses (api-public/groups.rs, seasons.rs, spectator_history.rs ; docs/api-public.md).

export interface Season {
  id: string
  name: string
  starts_at: string
  ends_at: string
  tournament_ids: string[]
  created_at: string
  updated_at: string
}

export interface GroupMember {
  user_id: string
  username: string | null
}

// Groupe privé : visible de ses seuls membres (404 pour les autres).
export interface Group {
  id: string
  name: string
  owner_id: string
  // Du plus ancien au plus récent ; le propriétaire en fait partie.
  members: GroupMember[]
  created_at: string
  updated_at: string
}

export type AwardKind = 'best_predictor' | 'streak'

export interface Award {
  id: string
  user_id: string
  tournament_id: string
  kind: AwardKind
  // Palier d'une série (3, 5, 10) ; 0 pour un titre.
  level: number
  awarded_at: string
  // Retirée par une correction ; null tant qu'elle est acquise.
  revoked_at: string | null
}

export type LedgerSource = 'prediction' | 'answer'
export type LedgerReason = 'result' | 'correction' | 'cancelled'

// Changement de points du compte : un pronostic de match ou une réponse du Pick'em.
export interface ScoreChange {
  // Croissant : curseur de reprise après une reconnexion.
  id: number
  user_id: string
  tournament_id: string
  source: LedgerSource
  source_id: string
  // Match (pronostic) ou question (réponse).
  subject_id: string
  old_outcome: Outcome
  new_outcome: Outcome
  old_points: number
  new_points: number
  reason: LedgerReason
  revision: string | null
  created_at: string
}

// Classement affiché : général, tournoi, saison ou groupe (filtré par tournoi ou saison).
export type LeaderboardSource =
  | { kind: 'global' }
  | { kind: 'tournament'; id: string }
  | { kind: 'season'; id: string }
  | { kind: 'group'; id: string; tournamentId?: string; seasonId?: string }

type Named<T> = T & { user_id: string; username: string | null }
export type FriendPrediction = Named<Prediction>
export type FriendAnswer = Named<PickemAnswer>

// Choix nommés des membres d'un groupe : vides tant que le match ou la question n'est pas fermé.
export interface GroupPredictions {
  locked: boolean
  predictions: FriendPrediction[]
}

export interface GroupAnswers {
  locked: boolean
  answers: FriendAnswer[]
}
