import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { vi } from 'vitest'

import type { SecurityStatus } from '@/features/security/api'
import { browser } from '@/lib/auth/google-flow'
import { tokenStore } from '@/lib/auth/token-store'
import { makeJwt } from '@/test/jwt'
import { jsonResponse, ME, renderApp, routeFetch, SECURITY, signInAs } from '@/test/render'

const PROFILE = { id: ME.id, username: 'alice', role: 'user', email: 'a@example.com', pending_email: null, email_verified_at: '2026-11-01T10:00:00Z' }
const CODES = ['aaaa-bbbb-cccc', 'dddd-eeee-ffff']
const VALID = '123456'

function open(security: Partial<SecurityStatus> = {}, overrides: Record<string, () => Response | Promise<Response>> = {}) {
  const state = { security: { ...SECURITY, ...security }, calls: [] as { path: string; body: { code?: string } | undefined }[] }
  routeFetch((path, init) => {
    const body = init.body ? JSON.parse(String(init.body)) : undefined
    state.calls.push({ path, body })
    if (path in overrides) return overrides[path]()
    if (path === '/me') return jsonResponse(200, PROFILE)
    if (path === '/account/security') return jsonResponse(200, state.security)
    if (path === '/refresh') return jsonResponse(200, { access_token: makeJwt('user', 'alice'), refresh_token: 'refresh-2' })
    if (path === '/2fa/setup') {
      return jsonResponse(200, { secret: 'GEZDGNBV', otpauth_uri: 'otpauth://totp/Epickem:alice?secret=GEZDGNBV' })
    }
    const enabled = state.security.two_factor_enabled
    if ((enabled || path === '/2fa/enable') && body?.code !== VALID) {
      return jsonResponse(401, { error: 'invalid_second_factor' })
    }
    if (path === '/2fa/enable') {
      state.security = { ...state.security, two_factor_enabled: true, recovery_codes_remaining: 10 }
      return jsonResponse(200, { recovery_codes: CODES })
    }
    if (path === '/2fa/recovery-codes') return jsonResponse(200, { recovery_codes: CODES })
    if (path === '/2fa/disable' || path === '/account/google/unlink') return jsonResponse(204)
    return jsonResponse(404, { error: 'not_found' })
  })
  signInAs('user')
  renderApp('/account')
  return { state, user: userEvent.setup(), of: (path: string) => state.calls.filter((call) => call.path === path) }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('Mon compte : double authentification', () => {
  it('active après un premier code valide et montre les codes une seule fois', async () => {
    const { user, of } = open()

    expect(await screen.findByText(/activez la double authentification/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Configurer la double authentification' }))
    expect(await screen.findByRole('img', { name: /QR code de configuration/ })).toBeInTheDocument()
    expect(screen.getByLabelText('Clé de configuration')).toHaveTextContent('GEZDGNBV')
    // La configuration ne propose pas de code de récupération.
    expect(screen.queryByRole('button', { name: 'Utiliser un code de récupération' })).not.toBeInTheDocument()

    const field = screen.getByLabelText('Code de vérification')
    await user.type(field, '000000{Enter}')
    expect(await screen.findByRole('alert')).toHaveTextContent('Code invalide')
    await user.type(field, `${VALID}{Enter}`)

    const dialog = await screen.findByRole('alertdialog', { name: 'Codes de récupération' })
    await waitFor(() => expect(dialog).toHaveFocus())
    for (const code of CODES) expect(within(dialog).getByText(code)).toBeInTheDocument()
    // Échap ne ferme pas : les codes ne pourront pas être revus.
    await user.keyboard('{Escape}')
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()

    await user.click(within(dialog).getByRole('button', { name: 'J’ai sauvegardé mes codes' }))
    expect(await screen.findByText('Codes de récupération restants : 10')).toBeInTheDocument()
    expect(screen.queryByText(CODES[0])).not.toBeInTheDocument()
    expect(screen.queryByText('GEZDGNBV')).not.toBeInTheDocument()
    expect(tokenStore.get()).not.toBeNull()
    expect(of('/refresh')).toHaveLength(0)
  })

  it('copie et télécharge les codes', async () => {
    const { user } = open({ two_factor_enabled: true })
    const writeText = vi.spyOn(navigator.clipboard, 'writeText')
    const createObjectURL = vi.fn((blob: Blob) => `blob:${blob.size}`)
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() }))
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})

    await user.click(await screen.findByRole('button', { name: 'Remplacer les codes de récupération' }))
    await user.type(await screen.findByLabelText('Code de vérification'), `${VALID}{Enter}`)
    await user.click(await screen.findByRole('button', { name: 'Copier les codes' }))
    expect(writeText).toHaveBeenCalledWith(CODES.join('\n'))
    expect(await screen.findByText('Copié dans le presse-papiers.')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Télécharger les codes' }))
    expect(await createObjectURL.mock.calls[0][0].text()).toBe(`${CODES.join('\n')}\n`)
    expect(click).toHaveBeenCalledTimes(1)
  })

  it('remplacer les codes renouvelle d’abord la session puis impose une reconnexion', async () => {
    const { user, state } = open({ two_factor_enabled: true })

    await user.click(await screen.findByRole('button', { name: 'Remplacer les codes de récupération' }))
    await user.type(await screen.findByLabelText('Code de vérification'), `${VALID}{Enter}`)
    const dialog = await screen.findByRole('alertdialog', { name: 'Codes de récupération' })
    const paths = state.calls.map((call) => call.path)
    expect(paths.indexOf('/refresh')).toBeLessThan(paths.indexOf('/2fa/recovery-codes'))
    expect(tokenStore.get()).not.toBeNull()

    await user.click(within(dialog).getByRole('button', { name: 'J’ai sauvegardé mes codes' }))
    expect(await screen.findByText(/Sécurité du compte modifiée/)).toBeInTheDocument()
    expect(tokenStore.get()).toBeNull()
  })

  it('désactive avec un code ; un code refusé garde la session et la boîte ouvertes', async () => {
    const { user, of } = open({ two_factor_enabled: true })

    await user.click(await screen.findByRole('button', { name: 'Désactiver la double authentification' }))
    const dialog = await screen.findByRole('alertdialog')
    await user.type(within(dialog).getByLabelText('Code de vérification'), '000000{Enter}')
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Code invalide')
    expect(of('/refresh')).toHaveLength(0)

    await user.type(within(dialog).getByLabelText('Code de vérification'), `${VALID}{Enter}`)
    expect(await screen.findByText(/Sécurité du compte modifiée/)).toBeInTheDocument()
    expect(tokenStore.get()).toBeNull()
  })

  it.each([
    ['Désactiver la double authentification', '/2fa/disable', { two_factor_enabled: true }],
    ['Dissocier Google', '/account/google/unlink', { google_linked: true }],
  ])('%s : la boîte ne se ferme pas pendant la requête', async (label, path, security) => {
    let answer: (response: Response) => void = () => {}
    const { user } = open(security, { [path]: () => new Promise<Response>((resolve) => (answer = resolve)) })

    await user.click(await screen.findByRole('button', { name: label }))
    const dialog = await screen.findByRole('alertdialog')
    const field = within(dialog).queryByLabelText('Code de vérification')
    if (field) await user.type(field, VALID)
    await user.click(within(dialog).getByRole('button', { name: label }))

    expect(await within(dialog).findByRole('button', { name: 'Vérification…' })).toBeDisabled()
    expect(within(dialog).getByRole('button', { name: 'Annuler' })).toBeDisabled()
    await user.keyboard('{Escape}')
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()

    // Refus : la boîte redevient fermable.
    answer(jsonResponse(429, { error: 'too_many_attempts' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Trop de tentatives')
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(tokenStore.get()).not.toBeNull()
  })

  it('authentification trop ancienne : demande une reconnexion', async () => {
    const { user } = open({}, { '/2fa/setup': () => jsonResponse(403, { error: 'reauthentication_required' }) })

    await user.click(await screen.findByRole('button', { name: 'Configurer la double authentification' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Déconnectez-vous puis reconnectez-vous')
  })
})

describe('Mon compte : Google', () => {
  it('associe : redirige vers Google pour le compte connecté', async () => {
    const redirect = vi.spyOn(browser, 'redirect').mockImplementation(() => {})
    const params = new URLSearchParams({
      state: 's',
      code_challenge_method: 'S256',
      redirect_uri: `${window.location.origin}/auth/google/web-callback`,
    })
    const { user } = open({}, {
      '/account/google/authorize?client=web': () =>
        jsonResponse(200, { authorization_url: `https://accounts.google.com/o/oauth2/v2/auth?${params}`, state: 's' }),
    })

    await user.click(await screen.findByRole('button', { name: 'Associer Google' }))

    await waitFor(() => expect(redirect).toHaveBeenCalled())
    expect(JSON.parse(sessionStorage.getItem('epickem.oauth')!).accountId).toBe(ME.id)
    expect(tokenStore.get()).not.toBeNull()
  })

  it('dissocie après confirmation, sans code si la double authentification est inactive', async () => {
    const { user, of } = open({ google_linked: true })

    await user.click(await screen.findByRole('button', { name: 'Dissocier Google' }))
    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).queryByRole('textbox')).not.toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Dissocier Google' }))

    expect(await screen.findByText(/Sécurité du compte modifiée/)).toBeInTheDocument()
    expect(of('/account/google/unlink')).toHaveLength(1)
  })

  it('seule méthode de connexion : dissociation impossible', async () => {
    open({ google_linked: true, password_set: false })

    expect(await screen.findByText(/votre seule méthode de connexion/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Dissocier Google' })).not.toBeInTheDocument()
  })

  it('fonctionnalités absentes du serveur', async () => {
    open({ google_available: false, two_factor_available: false })

    expect(await screen.findByText('La connexion Google n’est pas configurée sur le serveur.')).toBeInTheDocument()
    expect(screen.getByText('La double authentification n’est pas configurée sur le serveur.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Associer Google' })).not.toBeInTheDocument()
  })

  it('erreur de chargement puis nouvel essai', async () => {
    let failures = 1
    const { user } = open({}, {
      '/account/security': () => (failures-- > 0 ? jsonResponse(500, { error: 'internal' }) : jsonResponse(200, SECURITY)),
    })

    const alert = await screen.findByRole('alert')
    await user.click(within(alert).getByRole('button', { name: 'Réessayer' }))

    expect(await screen.findByRole('button', { name: 'Associer Google' })).toBeInTheDocument()
  })
})
