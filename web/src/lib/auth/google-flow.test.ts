import { vi } from 'vitest'

import { browser, consumeGoogle, isWebCallback, redirectToGoogle } from './google-flow'

const STATE = 'state-1'
const CALLBACK = `${window.location.origin}/auth/google/web-callback`

function authorization(overrides: Record<string, string> = {}, base = 'https://accounts.google.com/o/oauth2/v2/auth') {
  const params = new URLSearchParams({
    state: STATE,
    code_challenge_method: 'S256',
    redirect_uri: CALLBACK,
    ...overrides,
  })
  return { authorization_url: `${base}?${params}`, state: STATE }
}

let redirect: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  redirect = vi.spyOn(browser, 'redirect').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

const start = (accountId: string | null = null, from?: string) => redirectToGoogle(authorization(), { accountId, from })

describe('départ vers Google', () => {
  it('redirige vers l’URL du serveur et mémorise la demande sans aucun jeton', () => {
    start(null, '/games')

    expect(redirect).toHaveBeenCalledWith(authorization().authorization_url)
    const stored = JSON.parse(sessionStorage.getItem('epickem.oauth')!)
    expect(Object.keys(stored).sort()).toEqual(['accountId', 'expiresAt', 'from', 'state'])
  })

  it.each([
    ['autre origine', authorization({}, 'https://evil.example/o/oauth2/v2/auth')],
    ['autre chemin', authorization({}, 'https://accounts.google.com/autre')],
    ['state différent', authorization({ state: 'autre' })],
    ['sans PKCE S256', authorization({ code_challenge_method: 'plain' })],
    ['URL illisible', { authorization_url: 'javascript', state: STATE }],
  ])('refuse une URL inattendue : %s', (_, value) => {
    expect(() => redirectToGoogle(value, { accountId: null })).toThrow('invalid_oauth_state')
    expect(redirect).not.toHaveBeenCalled()
    expect(sessionStorage.getItem('epickem.oauth')).toBeNull()
  })

  it.each([
    'https://autre.example/auth/google/callback',
    `${window.location.origin}/ailleurs`,
    `${CALLBACK}?next=1`,
  ])('refuse une adresse de retour étrangère : %s', (redirect_uri) => {
    expect(() => redirectToGoogle(authorization({ redirect_uri }), { accountId: null })).toThrow('oauth_configuration')
    expect(redirect).not.toHaveBeenCalled()
  })
})

describe('adresse de retour', () => {
  it.each([
    ['https://epickem.app/auth/google/web-callback', true],
    // App Link de l'application mobile : jamais en production.
    ['https://epickem.app/auth/google/callback', false],
    ['http://localhost:3000/auth/google/callback', true],
    ['https://localhost.evil.example/auth/google/callback', false],
    ['https://epickem.app/auth/google', false],
  ])('%s : %s', (url, expected) => {
    expect(isWebCallback(new URL(url))).toBe(expected)
  })
})

describe('retour de Google', () => {
  it('rend le code une seule fois', () => {
    start(null, '/games')

    expect(consumeGoogle(`?code=abc&state=${STATE}`, null)).toEqual({
      code: 'abc',
      state: STATE,
      linking: false,
      from: '/games',
    })
    expect(() => consumeGoogle(`?code=abc&state=${STATE}`, null)).toThrow('invalid_oauth_state')
  })

  it.each(['//evil.example', 'https://evil.example', '/\\evil.example'])(
    'ne renvoie jamais hors du site : %s',
    (from) => {
      start(null, from)
      expect(consumeGoogle(`?code=abc&state=${STATE}`, null).from).toBe('/app')
    },
  )

  it('un retour étranger n’annule pas la demande en cours', () => {
    start()

    expect(() => consumeGoogle('?code=abc&state=forge', null)).toThrow('invalid_oauth_state')
    expect(consumeGoogle(`?code=abc&state=${STATE}`, null).code).toBe('abc')
  })

  it.each([
    ['state en double', `?code=abc&state=${STATE}&state=${STATE}`],
    ['code en double', `?code=a&code=b&state=${STATE}`],
    ['sans code', `?state=${STATE}`],
    ['sans state', '?code=abc'],
  ])('refuse : %s', (_, search) => {
    start()
    expect(() => consumeGoogle(search, null)).toThrow('invalid_oauth_state')
  })

  it('refuse un retour expiré ou d’un autre compte', () => {
    vi.useFakeTimers({ now: 0 })
    start()
    vi.setSystemTime(10 * 60 * 1000)
    expect(() => consumeGoogle(`?code=abc&state=${STATE}`, null)).toThrow('invalid_oauth_state')

    start('compte-a')
    expect(() => consumeGoogle(`?code=abc&state=${STATE}`, 'compte-b')).toThrow('invalid_oauth_state')
    start()
    expect(() => consumeGoogle(`?code=abc&state=${STATE}`, 'compte-a')).toThrow('invalid_oauth_state')
  })

  it('reconnaît l’annulation chez Google', () => {
    start()
    expect(() => consumeGoogle(`?error=access_denied&state=${STATE}`, null)).toThrow('oauth_cancelled')
  })
})
