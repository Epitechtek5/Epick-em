import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode } from 'react'
import { MemoryRouter, useLocation } from 'react-router'
import { vi } from 'vitest'

import App from '@/App'
import { I18nProvider } from '@/i18n/I18nProvider'
import { AuthProvider } from '@/lib/auth/AuthProvider'
import { browser } from '@/lib/auth/google-flow'
import { tokenStore } from '@/lib/auth/token-store'
import { makeJwt } from '@/test/jwt'
import { jsonResponse, ME, renderApp, routeFetch, SECURITY, signInAs } from '@/test/render'

const STATE = 'state-1'
const AUTHORIZATION = {
  authorization_url: `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
    state: STATE,
    code_challenge_method: 'S256',
    redirect_uri: `${window.location.origin}/auth/google/web-callback`,
  })}`,
  state: STATE,
}
const TOKENS = { access_token: makeJwt('user', 'alice'), refresh_token: 'refresh-1' }
const CHALLENGE = { mfa_required: true, mfa_token: 'challenge', expires_in: 300 }
const PROFILE = { id: ME.id, username: 'alice', role: 'user', email: 'a@example.com', pending_email: null, email_verified_at: '2026-11-01T10:00:00Z' }

// Demande en cours dans cet onglet, comme au retour de Google.
function pending(accountId: string | null = null, from = '/app') {
  sessionStorage.setItem(
    'epickem.oauth',
    JSON.stringify({ state: STATE, accountId, from, expiresAt: Date.now() + 60_000 }),
  )
}

const back = (search = `?code=abc&state=${STATE}`) => renderApp(`/auth/google/web-callback${search}`)

function serve(routes: Record<string, (body: never) => Response>) {
  const calls: { path: string; body: unknown }[] = []
  routeFetch((path, init) => {
    const body = init.body ? JSON.parse(String(init.body)) : undefined
    calls.push({ path, body })
    if (path in routes) return routes[path](body as never)
    if (path === '/me') return jsonResponse(200, PROFILE)
    return jsonResponse(404, { error: 'not_found' })
  })
  return { calls, of: (path: string) => calls.filter((call) => call.path === path) }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('Continuer avec Google', () => {
  it.each(['/login', '/register'])('%s : redirige vers Google', async (route) => {
    const redirect = vi.spyOn(browser, 'redirect').mockImplementation(() => {})
    serve({ '/auth/google/authorize?client=web': () => jsonResponse(200, AUTHORIZATION) })
    const user = userEvent.setup()
    renderApp(route)

    await user.click(screen.getByRole('button', { name: 'Continuer avec Google' }))

    await waitFor(() => expect(redirect).toHaveBeenCalledWith(AUTHORIZATION.authorization_url))
    expect(tokenStore.get()).toBeNull()
  })

  it('explique que Google n’est pas configuré', async () => {
    serve({ '/auth/google/authorize?client=web': () => jsonResponse(503, { error: 'not_configured' }) })
    const user = userEvent.setup()
    renderApp('/login')

    await user.click(screen.getByRole('button', { name: 'Continuer avec Google' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('pas configurée sur le serveur')
    expect(screen.getByRole('button', { name: 'Continuer avec Google' })).toBeEnabled()
  })
})

describe('retour de Google : connexion', () => {
  it('ouvre la session après confirmation du serveur et rejoint la page visée', async () => {
    pending(null, '/account')
    const server = serve({
      '/auth/google/callback': () => jsonResponse(200, TOKENS),
      '/account/security': () => jsonResponse(200, SECURITY),
    })
    back()

    expect(await screen.findByRole('heading', { level: 1, name: 'Mon compte' })).toBeInTheDocument()
    expect(server.of('/auth/google/callback')[0].body).toEqual({ code: 'abc', state: STATE })
    expect(tokenStore.get()?.refreshToken).toBe('refresh-1')
  })

  it('StrictMode : échange le code une seule fois et nettoie l’URL', async () => {
    pending()
    const server = serve({ '/auth/google/callback': () => jsonResponse(502, { error: 'provider_unavailable' }) })
    const Url = () => {
      const { pathname, search } = useLocation()
      return <output aria-label="url">{pathname + search}</output>
    }
    render(
      <StrictMode>
        <I18nProvider>
          <MemoryRouter initialEntries={[`/auth/google/web-callback?code=abc&state=${STATE}`]}>
            <AuthProvider>
              <App />
              <Url />
            </AuthProvider>
          </MemoryRouter>
        </I18nProvider>
      </StrictMode>,
    )

    expect(await screen.findByRole('alert')).toHaveTextContent('Google est indisponible')
    expect(server.of('/auth/google/callback')).toHaveLength(1)
    expect(screen.getByLabelText('url')).toHaveTextContent(/^\/auth\/google\/web-callback$/)
  })

  it('double authentification : aucun jeton avant le code', async () => {
    pending(null, '/account')
    const server = serve({
      '/auth/google/callback': () => jsonResponse(200, CHALLENGE),
      '/login/2fa': () => jsonResponse(200, TOKENS),
      '/account/security': () => jsonResponse(200, SECURITY),
    })
    const user = userEvent.setup()
    back()

    const field = await screen.findByLabelText('Code de vérification')
    expect(tokenStore.get()).toBeNull()
    await user.type(field, '123456')
    await user.click(screen.getByRole('button', { name: 'Vérifier le code' }))

    expect(await screen.findByRole('heading', { level: 1, name: 'Mon compte' })).toBeInTheDocument()
    expect(server.of('/login/2fa')[0].body).toEqual({ mfa_token: 'challenge', code: '123456' })
  })

  it.each([
    [409, 'account_exists', /possède déjà un compte/],
    [403, 'provider_email_unverified', /vérifier votre adresse/],
    [400, 'invalid_oauth_state', /invalide ou expirée/],
    [429, 'too_many_attempts', /Trop de tentatives/],
  ])('%i %s : message et retour à la connexion', async (status, error, message) => {
    pending()
    serve({ '/auth/google/callback': () => jsonResponse(status, { error }) })
    const user = userEvent.setup()
    back()

    expect(await screen.findByRole('alert')).toHaveTextContent(message)
    expect(tokenStore.get()).toBeNull()
    await user.click(screen.getByRole('link', { name: 'Retour à la connexion' }))
    expect(await screen.findByLabelText('Adresse e-mail')).toBeInTheDocument()
  })

  it('annulation ou retour non sollicité : le serveur n’est pas appelé', async () => {
    pending()
    const server = serve({})
    const { unmount } = back(`?error=access_denied&state=${STATE}`)
    expect(await screen.findByRole('alert')).toHaveTextContent('annulée')
    unmount()

    back()
    expect(await screen.findByRole('alert')).toHaveTextContent('invalide ou expirée')
    expect(server.of('/auth/google/callback')).toHaveLength(0)
  })
})

describe('retour de Google : liaison', () => {
  it('sans double authentification : lie puis confirme dans le compte', async () => {
    signInAs('user')
    pending(ME.id)
    const server = serve({
      '/account/security': () => jsonResponse(200, { ...SECURITY, google_linked: server.of('/account/google/link').length > 0 }),
      '/account/google/link': () => jsonResponse(204),
    })
    back()

    expect(await screen.findByText('Votre compte Google est associé.')).toBeInTheDocument()
    expect(server.of('/account/google/link')[0].body).toEqual({ code: 'abc', state: STATE })
  })

  it('double authentification : demande un code et permet de réessayer', async () => {
    signInAs('user')
    pending(ME.id)
    const server = serve({
      '/account/security': () => jsonResponse(200, { ...SECURITY, two_factor_enabled: true }),
      '/account/google/link': (body: { second_factor?: string }) =>
        body.second_factor === '123456' ? jsonResponse(204) : jsonResponse(401, { error: 'invalid_second_factor' }),
    })
    const user = userEvent.setup()
    back()

    const field = await screen.findByLabelText('Code de vérification')
    expect(server.of('/account/google/link')).toHaveLength(0)
    await user.type(field, '000000')
    await user.click(screen.getByRole('button', { name: 'Associer Google' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Code invalide')
    expect(field).toHaveValue('')
    expect(field).toHaveFocus()

    await user.type(field, '123456')
    await user.click(screen.getByRole('button', { name: 'Associer Google' }))
    expect(await screen.findByText('Votre compte Google est associé.')).toBeInTheDocument()
    expect(server.of('/refresh')).toHaveLength(0)
  })

  it('compte Google déjà associé ailleurs', async () => {
    signInAs('user')
    pending(ME.id)
    serve({
      '/account/security': () => jsonResponse(200, SECURITY),
      '/account/google/link': () => jsonResponse(409, { error: 'identity_taken' }),
    })
    back()

    expect(await screen.findByRole('alert')).toHaveTextContent('déjà associé à un autre compte')
    expect(screen.getByRole('link', { name: 'Retour à mon compte' })).toBeInTheDocument()
  })
})
