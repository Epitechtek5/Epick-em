import { createContext, useContext } from 'react'

import type { MatchType } from '@/features/steps/types'
import type { Prediction } from './types'

export interface StepPredictions {
  tournamentId: string
  matchType: MatchType
  // Mes pronostics du tournoi, par match.
  mine: ReadonlyMap<string, Prediction>
  refresh: () => void
}

// Fourni par les écrans où l'on pronostique ; absent (pages publiques), les cartes de match et le
// tableau restent en simple consultation.
export const StepPredictionsContext = createContext<StepPredictions | null>(null)

export function useStepPredictions(): StepPredictions | null {
  return useContext(StepPredictionsContext)
}
