import { createContext, useContext } from 'react'

import type { DashboardSnapshot } from './types'

// Ce que la route du tableau de bord partage avec ses panneaux (compétition et audience, #253) :
// une seule sélection de tournoi et un seul instantané, relu ensemble après chaque événement.
export interface LiveDashboardValue {
  tournamentId: string
  snapshot: DashboardSnapshot
  // Groupe privé dont le classement est demandé, s'il y en a un.
  groupId: string | null
  setGroupId: (groupId: string | null) => void
  // Affichage plein écran : textes et cartes agrandis pour la projection.
  projection: boolean
  // Connexion temps réel établie.
  live: boolean
}

export const LiveDashboardContext = createContext<LiveDashboardValue | null>(null)

export const useLiveDashboard = () => useContext(LiveDashboardContext)
