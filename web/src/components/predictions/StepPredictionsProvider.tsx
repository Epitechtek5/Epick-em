import { useMemo, type ReactNode } from 'react'

import { listTournamentPredictions } from '@/features/predictions/api'
import { StepPredictionsContext, type StepPredictions } from '@/features/predictions/context'
import { PREDICTION_EVENTS } from '@/features/predictions/events'
import type { MatchType } from '@/features/steps/types'
import { useAsyncResource } from '@/hooks/use-async-resource'
import { useLiveUpdates } from '@/hooks/use-live-updates'

// Mes pronostics du tournoi pour les cartes de match et le tableau. `onTournamentUpdate` relit les
// données de l'écran quand un match ou son résultat change. Une lecture impossible laisse les
// matchs consultables, sans rappel du pronostic.
export function StepPredictionsProvider({
  tournamentId,
  matchType,
  onTournamentUpdate,
  children,
}: {
  tournamentId: string
  matchType: MatchType
  onTournamentUpdate: () => void
  children: ReactNode
}) {
  const { state, refresh } = useAsyncResource((signal) => listTournamentPredictions(tournamentId, signal), [tournamentId])
  useLiveUpdates(`tournament:${tournamentId}`, PREDICTION_EVENTS, refresh, (event) => event.event !== 'predictions.updated')
  useLiveUpdates(`tournament:${tournamentId}`, ['tournament.updated'], onTournamentUpdate)

  const predictions = state.status === 'success' ? state.data : null
  const value = useMemo<StepPredictions>(
    () => ({
      tournamentId,
      matchType,
      mine: new Map(predictions?.map((prediction) => [prediction.match_id, prediction])),
      refresh,
    }),
    [tournamentId, matchType, predictions, refresh],
  )
  return <StepPredictionsContext.Provider value={value}>{children}</StepPredictionsContext.Provider>
}
