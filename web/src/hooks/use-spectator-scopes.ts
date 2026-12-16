import { listAllTournaments, listGroups, listSeasons } from '@/features/spectators/api'
import type { Season } from '@/features/spectators/types'
import type { Tournament } from '@/features/tournaments/types'
import { useAsyncResource } from './use-async-resource'

// Mes groupes privés (membre ou propriétaire).
export function useMyGroups() {
  return useAsyncResource((signal) => listGroups(signal), [])
}

export interface ScopeOptions {
  seasons: Season[]
  tournaments: Tournament[]
}

// Saisons et tournois proposés dans les filtres des classements. Une liste indisponible laisse les
// autres filtres utilisables : elle est simplement vide.
export function useScopeOptions() {
  return useAsyncResource<ScopeOptions>(async (signal) => {
    const [seasons, tournaments] = await Promise.allSettled([listSeasons(signal), listAllTournaments(signal)])
    return {
      seasons: seasons.status === 'fulfilled' ? seasons.value : [],
      tournaments: tournaments.status === 'fulfilled' ? tournaments.value : [],
    }
  }, [])
}

