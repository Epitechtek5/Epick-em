import { LEADERBOARD_PAGE_SIZE } from '@/features/predictions/api'
import type { LeaderboardRow } from '@/features/predictions/types'
import { uuid } from '@/features/teams/validation'
import { listTournaments } from '@/features/tournaments/api'
import type { Tournament } from '@/features/tournaments/types'
import { apiRequest } from '@/lib/api/client'
import type {
  Award,
  Group,
  GroupAnswers,
  GroupPredictions,
  LeaderboardSource,
  ScoreChange,
  Season,
} from './types'

const groupPath = (id: string) => `/groups/${uuid(id)}`

// ---- Groupes privés -------------------------------------------------------------------------

export async function listGroups(signal?: AbortSignal) {
  return apiRequest<Group[]>('/groups', { signal })
}

export async function getGroup(id: string, signal?: AbortSignal) {
  return apiRequest<Group>(groupPath(id), { signal })
}

// Le créateur devient propriétaire et premier membre.
export async function createGroup(name: string) {
  return apiRequest<Group>('/groups', { method: 'POST', body: { name: name.trim() }, expectedStatus: 201 })
}

export async function renameGroup(id: string, name: string) {
  return apiRequest<Group>(groupPath(id), { method: 'PATCH', body: { name: name.trim() } })
}

export async function deleteGroup(id: string) {
  await apiRequest(groupPath(id), { method: 'DELETE' })
}

// Un membre se retire lui-même ; le propriétaire retire un membre (il supprime le groupe au lieu
// de le quitter : 409 group_owner_cannot_leave).
export async function removeGroupMember(id: string, userId: string) {
  await apiRequest(`${groupPath(id)}/members/${uuid(userId)}`, { method: 'DELETE' })
}

// Choix nommés des membres sur un match, une fois fermé.
export async function getGroupMatchPredictions(groupId: string, tournamentId: string, matchId: string, signal?: AbortSignal) {
  return apiRequest<GroupPredictions>(
    `${groupPath(groupId)}/tournaments/${uuid(tournamentId)}/matches/${uuid(matchId)}/predictions`,
    { signal },
  )
}

// Réponses nommées des membres à une question du Pick'em, une fois fermée.
export async function getGroupQuestionAnswers(groupId: string, tournamentId: string, questionId: string, signal?: AbortSignal) {
  return apiRequest<GroupAnswers>(
    `${groupPath(groupId)}/tournaments/${uuid(tournamentId)}/pickem/questions/${uuid(questionId)}/answers`,
    { signal },
  )
}

// ---- Saisons --------------------------------------------------------------------------------

// De la plus récente à la plus ancienne.
export async function listSeasons(signal?: AbortSignal) {
  return apiRequest<Season[]>('/seasons', { signal })
}

// ---- Classements ----------------------------------------------------------------------------

export function leaderboardPath(source: LeaderboardSource): string {
  switch (source.kind) {
    case 'global':
      return '/leaderboard'
    case 'tournament':
      return `/tournaments/${uuid(source.id)}/leaderboard`
    case 'season':
      return `/seasons/${uuid(source.id)}/leaderboard`
    case 'group': {
      const params = new URLSearchParams()
      if (source.tournamentId) params.set('tournament_id', uuid(source.tournamentId))
      else if (source.seasonId) params.set('season_id', uuid(source.seasonId))
      const query = params.toString()
      return `${groupPath(source.id)}/leaderboard${query ? `?${query}` : ''}`
    }
  }
}

// Sujet temps réel du classement : celui du tournoi quand il est filtré sur un tournoi ; les
// classements de saison et de groupe dérivent de `leaderboard.updated` sur le canal général.
export function leaderboardTopic(source: LeaderboardSource): string {
  if (source.kind === 'tournament') return `tournament:${source.id}`
  if (source.kind === 'group' && source.tournamentId) return `tournament:${source.tournamentId}`
  return 'leaderboard'
}

// Page d'un classement. Le serveur ne donne pas de total : une ligne de plus est demandée pour
// savoir s'il reste une page.
export async function getScopedLeaderboard(
  source: LeaderboardSource,
  { page = 1, size = LEADERBOARD_PAGE_SIZE }: { page?: number; size?: number } = {},
  signal?: AbortSignal,
): Promise<{ rows: LeaderboardRow[]; hasNext: boolean }> {
  const path = leaderboardPath(source)
  const separator = path.includes('?') ? '&' : '?'
  const rows = await apiRequest<LeaderboardRow[]>(`${path}${separator}limit=${size + 1}&offset=${(page - 1) * size}`, { signal })
  return { rows: rows.slice(0, size), hasNext: rows.length > size }
}

// Ma ligne dans un classement (rang absolu), en parcourant ses pages ; null si je n'y figure pas.
export async function findMyRow(source: LeaderboardSource, userId: string, signal?: AbortSignal): Promise<LeaderboardRow | null> {
  const path = leaderboardPath(source)
  const separator = path.includes('?') ? '&' : '?'
  for (let offset = 0; offset < 10_000; offset += 100) {
    const rows = await apiRequest<LeaderboardRow[]>(`${path}${separator}limit=100&offset=${offset}`, { signal })
    const mine = rows.find((row) => row.user_id === userId)
    if (mine) return mine
    if (rows.length < 100) break
  }
  return null
}

// ---- Historique des points et récompenses -----------------------------------------------------

const HISTORY_BATCH = 500

// Tous les changements de points du compte, du plus récent au plus ancien. L'`id` croissant sert
// de curseur : une page incomplète marque la fin.
export async function listScoreHistory(tournamentId: string | null, signal?: AbortSignal): Promise<ScoreChange[]> {
  const entries: ScoreChange[] = []
  let after = 0
  for (;;) {
    const params = new URLSearchParams({ limit: String(HISTORY_BATCH), after: String(after) })
    if (tournamentId) params.set('tournament_id', uuid(tournamentId))
    const batch = await apiRequest<ScoreChange[]>(`/me/score-history?${params}`, { signal })
    entries.push(...batch)
    const cursor = batch.at(-1)?.id ?? after
    if (batch.length < HISTORY_BATCH || cursor <= after) return entries.reverse()
    after = cursor
  }
}

// Mes récompenses, retirées comprises : une correction s'explique par sa date de retrait.
export async function listMyAwards(signal?: AbortSignal) {
  return apiRequest<Award[]>('/me/awards?include_revoked=true', { signal })
}

// ---- Tournois proposés dans les filtres -------------------------------------------------------

export async function listAllTournaments(signal?: AbortSignal): Promise<Tournament[]> {
  const all: Tournament[] = []
  for (let offset = 0; offset < 5000; offset += 100) {
    const page = await listTournaments({ limit: 100, offset }, signal)
    all.push(...page)
    if (page.length < 100) break
  }
  return all
}
