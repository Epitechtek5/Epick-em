import { createContext, useContext } from 'react'

import type { TournamentSource } from './types'

export interface TournamentSourceValue {
  // Source du tournoi importé, `null` pour un tournoi local (ou une origine inconnue).
  source: TournamentSource | null
  // Les données de compétition ne se modifient pas ici : tournoi importé, ou origine non vérifiée
  // (le serveur refuse alors aussi les écritures).
  readOnly: boolean
}

export const TournamentSourceContext = createContext<TournamentSourceValue>({ source: null, readOnly: false })

export const useTournamentSource = () => useContext(TournamentSourceContext)
