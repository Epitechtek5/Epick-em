import { ApiError, NetworkError } from '@/lib/api/http'
import { jsonResponse, ME, mockFetch, TOURNAMENT_ID } from '@/test/render'
import {
  findMyRow,
  getGroupMatchPredictions,
  leaderboardPath,
  leaderboardTopic,
  listAllTournaments,
  listScoreHistory,
  removeGroupMember,
  renameGroup,
} from './api'
import { awardState } from './awards'
import { groupErrorKey, isGroupGone, validGroupName } from './errors'
import { parsePeriod } from './period'

const GROUP = '7a7a7a7a-7a7a-47a7-8a7a-7a7a7a7a7a7a'
const SEASON = '5e5e5e5e-5e5e-45e5-85e5-5e5e5e5e5e5e'
const MATCH = 'abababab-abab-4bab-8bab-000000000001'

describe('API des spectateurs', () => {
  it('construit l’adresse et le sujet temps réel de chaque classement', () => {
    expect(leaderboardPath({ kind: 'global' })).toBe('/leaderboard')
    expect(leaderboardPath({ kind: 'tournament', id: TOURNAMENT_ID })).toBe(`/tournaments/${TOURNAMENT_ID}/leaderboard`)
    expect(leaderboardPath({ kind: 'season', id: SEASON })).toBe(`/seasons/${SEASON}/leaderboard`)
    expect(leaderboardPath({ kind: 'group', id: GROUP })).toBe(`/groups/${GROUP}/leaderboard`)
    expect(leaderboardPath({ kind: 'group', id: GROUP, seasonId: SEASON })).toBe(`/groups/${GROUP}/leaderboard?season_id=${SEASON}`)
    expect(leaderboardPath({ kind: 'group', id: GROUP, tournamentId: TOURNAMENT_ID })).toBe(
      `/groups/${GROUP}/leaderboard?tournament_id=${TOURNAMENT_ID}`,
    )
    expect(() => leaderboardPath({ kind: 'season', id: 'x' })).toThrow(ApiError)

    expect(leaderboardTopic({ kind: 'global' })).toBe('leaderboard')
    expect(leaderboardTopic({ kind: 'season', id: SEASON })).toBe('leaderboard')
    expect(leaderboardTopic({ kind: 'group', id: GROUP })).toBe('leaderboard')
    expect(leaderboardTopic({ kind: 'tournament', id: TOURNAMENT_ID })).toBe(`tournament:${TOURNAMENT_ID}`)
    expect(leaderboardTopic({ kind: 'group', id: GROUP, tournamentId: TOURNAMENT_ID })).toBe(`tournament:${TOURNAMENT_ID}`)
  })

  it('suit le curseur de l’historique et le rend du plus récent au plus ancien', async () => {
    const batch = Array.from({ length: 500 }, (_, index) => ({ id: index + 1 }))
    const fetchMock = mockFetch(jsonResponse(200, batch), jsonResponse(200, [{ id: 501 }]))
    const entries = await listScoreHistory(TOURNAMENT_ID)
    expect(entries).toHaveLength(501)
    expect(entries[0].id).toBe(501)
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      `/api/me/score-history?limit=500&after=0&tournament_id=${TOURNAMENT_ID}`,
      `/api/me/score-history?limit=500&after=500&tournament_id=${TOURNAMENT_ID}`,
    ])
  })

  it('cherche ma ligne page après page', async () => {
    const others = Array.from({ length: 100 }, (_, index) => ({ rank: index + 1, user_id: `u${index}` }))
    mockFetch(jsonResponse(200, others), jsonResponse(200, [{ rank: 101, user_id: ME.id }]), jsonResponse(200, []))
    expect(await findMyRow({ kind: 'season', id: SEASON }, ME.id)).toMatchObject({ rank: 101 })
    expect(await findMyRow({ kind: 'group', id: GROUP, seasonId: SEASON }, ME.id)).toBeNull()
  })

  it('lit tous les tournois proposés dans les filtres', async () => {
    const first = Array.from({ length: 100 }, (_, index) => ({ id: `t${index}` }))
    mockFetch(jsonResponse(200, first), jsonResponse(200, [{ id: 't100' }]))
    expect(await listAllTournaments()).toHaveLength(101)
  })

  it('écrit aux bonnes adresses', async () => {
    const fetchMock = mockFetch(jsonResponse(200, {}), jsonResponse(204), jsonResponse(200, { locked: false, predictions: [] }))
    await renameGroup(GROUP, '  Amis  ')
    await removeGroupMember(GROUP, ME.id)
    await getGroupMatchPredictions(GROUP, TOURNAMENT_ID, MATCH)
    expect(fetchMock.mock.calls.map(([url, init]) => [init.method, url, init.body && JSON.parse(init.body)])).toEqual([
      ['PATCH', `/api/groups/${GROUP}`, { name: 'Amis' }],
      ['DELETE', `/api/groups/${GROUP}/members/${ME.id}`, undefined],
      ['GET', `/api/groups/${GROUP}/tournaments/${TOURNAMENT_ID}/matches/${MATCH}/predictions`, undefined],
    ])
  })
})

describe('Règles et messages des groupes', () => {
  it('traduit les refus du serveur', () => {
    expect(groupErrorKey(new ApiError(409, { error: 'group_owner_cannot_leave' }))).toBe('spectators.errors.ownerCannotLeave')
    expect(groupErrorKey(new ApiError(404, {}))).toBe('spectators.errors.groupNotFound')
    expect(groupErrorKey(new ApiError(403, {}))).toBe('spectators.errors.ownerOnly')
    expect(groupErrorKey(new ApiError(400, { errors: { name: 'invalid' } }))).toBe('spectators.errors.name')
    expect(groupErrorKey(new ApiError(400, {}))).toBe('predictions.errors.invalid')
    expect(groupErrorKey(new NetworkError())).toBe('games.errors.network')
    expect(isGroupGone(new ApiError(404, {}))).toBe(true)
    expect(isGroupGone(new ApiError(500, {}))).toBe(false)
  })

  it('valide le nom comme le serveur', () => {
    expect(validGroupName('  ')).toBe(false)
    expect(validGroupName('a'.repeat(100))).toBe(true)
    expect(validGroupName('a'.repeat(101))).toBe(false)
  })

  it('lit la période et l’état d’une récompense', () => {
    expect(parsePeriod(null)).toEqual({})
    expect(parsePeriod(`season:${SEASON}`)).toEqual({ seasonId: SEASON })
    expect(parsePeriod(`tournament:${TOURNAMENT_ID}`)).toEqual({ tournamentId: TOURNAMENT_ID })
    expect(awardState(undefined)).toBe('locked')
    expect(awardState({ revoked_at: null } as never)).toBe('earned')
    expect(awardState({ revoked_at: '2026-12-01T00:00:00Z' } as never)).toBe('revoked')
  })
})
