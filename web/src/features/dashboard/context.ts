import { createContext, useContext } from 'react'

import type { DashboardSnapshot } from './types'

// Classement des spectateurs affiché : ce tournoi, tous les tournois ou un de mes groupes privés.
export type RankingScope = 'tournament' | 'overall' | 'group'

// Ce que la route du tableau de bord partage avec ses panneaux d'audience : une seule sélection de
// tournoi et un seul instantané, relu en entier après chaque événement.
export interface LiveDashboardValue {
  tournamentId: string
  snapshot: DashboardSnapshot
  ranking: RankingScope
  // Groupe privé dont le classement est demandé, s'il y en a un.
  groupId: string | null
  // Le classement du groupe demandé n'est pas encore dans l'instantané.
  groupPending: boolean
  // Le dernier groupe demandé a été refusé (non-membre, groupe supprimé).
  groupUnavailable: boolean
  selectTournamentRanking: () => void
  selectOverallRanking: () => void
  selectGroupRanking: (groupId: string) => void
  // Affichage plein écran : textes et cartes agrandis pour la projection.
  projection: boolean
}

export const LiveDashboardContext = createContext<LiveDashboardValue | null>(null)

export const useLiveDashboard = () => useContext(LiveDashboardContext)
