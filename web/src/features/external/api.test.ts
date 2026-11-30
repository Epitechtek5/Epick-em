import { afterEach, describe, expect, it, vi } from 'vitest'

import { ApiError, NetworkError } from '@/lib/api/http'
import { jsonResponse, mockFetch, signInAs, TOURNAMENT_ID } from '@/test/render'
import { IMPORT, SOURCE, SOURCE_ID } from '@/test/external'
import {
  getTournamentSource,
  importExternalTournament,
  ImportTimeoutError,
  removeExternalTournament,
  resolveExternalTournament,
  searchExternalTournaments,
  syncExternalTournament,
} from './api'
import { externalErrorKey } from './errors'
import { missingCapabilities, safeSourceUrl, sourceScore } from './format'

const INPUT = { url: 'https://x.example/t', event_ids: ['1'], game_id: TOURNAMENT_ID }

afterEach(() => vi.useRealTimers())

describe('API des tournois externes', () => {
  it('encode la recherche et le fournisseur, sans règle propre à une source', async () => {
    signInAs('admin')
    const fetchMock = mockFetch(jsonResponse(200, []), jsonResponse(200, {}))
    await searchExternalTournaments('autre source', '  a&b ')
    await resolveExternalTournament(' https://x.example/t ')
    expect(fetchMock.mock.calls[0][0]).toBe('/api/connectors/autre%20source/tournaments?q=a%26b')
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ url: 'https://x.example/t' })
  })

  it('importe en arrière-plan, synchronise et supprime', async () => {
    signInAs('admin')
    const fetchMock = mockFetch(jsonResponse(202, IMPORT), jsonResponse(200, IMPORT), jsonResponse(204))
    expect((await importExternalTournament(INPUT)).id).toBe(SOURCE_ID)
    await syncExternalTournament(SOURCE_ID)
    await removeExternalTournament(SOURCE_ID)
    expect(fetchMock.mock.calls.map(([url, init]) => `${init.method} ${url}`)).toEqual([
      'POST /api/external-tournaments?background=true',
      `POST /api/external-tournaments/${SOURCE_ID}/sync`,
      `DELETE /api/external-tournaments/${SOURCE_ID}`,
    ])
  })

  it('signale un import sans réponse plutôt que de le croire échoué', async () => {
    signInAs('admin')
    vi.useFakeTimers()
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_: string, init: RequestInit) =>
          new Promise((_resolve, reject) => {
            init.signal!.addEventListener('abort', () => reject(new DOMException('', 'AbortError')))
          }),
      ),
    )
    const outcome = importExternalTournament(INPUT).catch((error: unknown) => error)
    await vi.advanceTimersByTimeAsync(45_000)
    const error = await outcome
    expect(error).toBeInstanceOf(ImportTimeoutError)
    expect(externalErrorKey(error)).toBe('external.errors.timeout')
  })

  it('un tournoi local (404) n’a pas de source ; une réponse inattendue est une erreur', async () => {
    signInAs('user')
    mockFetch(jsonResponse(404, { error: 'not_found' }), jsonResponse(200, SOURCE), jsonResponse(200, []))
    expect(await getTournamentSource(TOURNAMENT_ID)).toBeNull()
    expect((await getTournamentSource(TOURNAMENT_ID, { details: true }))?.provider_name).toBe('start.gg')
    await expect(getTournamentSource(TOURNAMENT_ID)).rejects.toThrow()
  })

  it('refuse un identifiant invalide sans requête', async () => {
    const fetchMock = mockFetch()
    await expect(syncExternalTournament('../x')).rejects.toBeInstanceOf(ApiError)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('messages et formats', () => {
  it.each([
    [409, { error: 'already_imported' }, 'external.errors.alreadyImported'],
    [409, { error: 'tournament_name_taken' }, 'external.errors.nameTaken'],
    [409, { error: 'sync_in_progress' }, 'external.errors.syncBusy'],
    [409, { error: 'externally_managed' }, 'external.errors.readOnly'],
    [409, {}, 'external.errors.conflict'],
    [503, { error: 'external_unavailable' }, 'external.errors.unavailable'],
    [429, {}, 'external.errors.rateLimited'],
    [404, {}, 'external.errors.notFound'],
    [403, {}, 'games.errors.forbidden'],
    [400, { errors: { url: 'x' } }, 'external.errors.url'],
    [400, { errors: { event_ids: 'x' } }, 'external.errors.events'],
    [400, {}, 'games.errors.invalid'],
    [500, {}, 'games.errors.generic'],
  ])('%i %j', (status, body, key) => {
    expect(externalErrorKey(new ApiError(status, body))).toBe(key)
  })

  it('réseau', () => expect(externalErrorKey(new NetworkError())).toBe('games.errors.network'))

  it('n’ouvre que des liens http(s) sans identifiants', () => {
    expect(safeSourceUrl('https://www.start.gg/t')).toBe('https://www.start.gg/t')
    for (const url of [null, 'javascript:alert(1)', 'jsonfile://x', 'https://u:p@x.example/', 'x']) expect(safeSourceUrl(url)).toBeNull()
  })

  it('liste les données absentes et ne confond pas points et score', () => {
    expect(missingCapabilities({ phases: true, groups: true, matches: true, standings: true, seeds: true })).toEqual(['games', 'characters', 'stages'])
    expect(sourceScore({ stats: { score: 3 } })).toBe(3)
    expect(sourceScore({ stats: {} })).toBeNull()
  })
})
