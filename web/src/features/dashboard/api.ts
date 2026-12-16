import { normalizeMatch } from '@/features/matches/api'
import { normalizeStep } from '@/features/steps/api'
import { uuid } from '@/features/teams/validation'
import { apiRequest } from '@/lib/api/client'
import type { DashboardSnapshot } from './types'

// Matchs à venir, derniers résultats et lignes de classement par instantané : lisible de loin.
export const DASHBOARD_LIMIT = 8

// Événements du sujet `tournament:<id>` après lesquels l'instantané se relit (docs/api-public.md).
// Un `resync` ou une reconnexion le relisent aussi (useLiveUpdates).
export const DASHBOARD_EVENTS: readonly string[] = [
  'tournament.updated',
  'tournament.deleted',
  'predictions.updated',
  'pickem.resolved',
  'pickem.question_cancelled',
  'leaderboard.updated',
  'award.granted',
  'award.revoked',
]

export interface DashboardQuery {
  // Classement d'un de mes groupes privés (404 pour un non-membre).
  groupId?: string
  limit?: number
}

export async function getDashboard(tournamentId: string, query: DashboardQuery = {}, signal?: AbortSignal) {
  const params = new URLSearchParams({ limit: String(query.limit ?? DASHBOARD_LIMIT) })
  if (query.groupId) params.set('group_id', uuid(query.groupId))
  const snapshot = await apiRequest<DashboardSnapshot>(`/tournaments/${uuid(tournamentId)}/dashboard?${params}`, { signal })
  return {
    ...snapshot,
    steps: [...snapshot.steps]
      .map((step) => ({ ...step, ...normalizeStep(step), matches: step.matches.map(normalizeMatch), groups: [...step.groups].sort((a, b) => a.index - b.index) }))
      .sort((a, b) => a.position - b.position),
    matches: {
      current: snapshot.matches.current.map(normalizeMatch),
      upcoming: snapshot.matches.upcoming.map(normalizeMatch),
      finished: snapshot.matches.finished.map(normalizeMatch),
    },
  } satisfies DashboardSnapshot
}
