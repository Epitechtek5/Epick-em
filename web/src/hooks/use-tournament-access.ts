import { fallbackAccess, NO_ACCESS, normalizeAccess } from '@/features/tournaments/access'
import { useTournamentSource } from '@/features/external/source-context'
import { getTournamentAccess } from '@/features/tournaments/api'
import type { Tournament, TournamentAccess } from '@/features/tournaments/types'
import { useAuth } from '@/lib/auth/auth-context'
import { useAsyncResource } from './use-async-resource'

// Droits du compte connecté sur un tournoi, fournis par le serveur (GET /tournaments/{id}/access) ;
// en attendant (ou si la lecture échoue), droits déduits de la session. Sert uniquement à
// afficher ou masquer des actions : le serveur vérifie chaque requête. Un tournoi importé est géré
// par sa source (409 externally_managed) : le rôle est gardé, aucune action n'est proposée.
export function useTournamentAccess(tournament: Pick<Tournament, 'id' | 'owner_id'> | null) {
  const { isAdmin, userId } = useAuth()
  const { readOnly } = useTournamentSource()
  const id = tournament?.id
  const { state, reload } = useAsyncResource(
    async (signal) => (id ? normalizeAccess(await getTournamentAccess(id, signal)) : null),
    [id, userId],
  )
  const granted: TournamentAccess =
    state.status === 'success' && state.data ? state.data : fallbackAccess(isAdmin, userId, tournament)
  const access = readOnly ? { ...NO_ACCESS, role: granted.role, global_admin: granted.global_admin } : granted
  return { access, loading: state.status === 'loading', reload }
}
