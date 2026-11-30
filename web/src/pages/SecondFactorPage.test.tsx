import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { tokenStore } from '@/lib/auth/token-store'
import { makeJwt } from '@/test/jwt'
import { jsonResponse, renderApp, routeFetch } from '@/test/render'

const TOKENS = { access_token: makeJwt('user', 'alice'), refresh_token: 'refresh-1' }

async function openChallenge(
  verify: (body: { mfa_token: string; code: string }) => Response | Promise<Response>,
  expiresIn = 300,
) {
  const codes: string[] = []
  routeFetch((path, init) => {
    if (path === '/login') return jsonResponse(200, { mfa_required: true, mfa_token: 'challenge', expires_in: expiresIn })
    if (path === '/login/2fa') {
      const body = JSON.parse(String(init.body))
      codes.push(body.code)
      return verify(body)
    }
    return jsonResponse(204)
  })
  const user = userEvent.setup()
  renderApp('/login')
  await user.type(screen.getByLabelText('Adresse e-mail'), 'alice@example.com')
  await user.type(screen.getByLabelText('Mot de passe'), 'secret123')
  await user.click(screen.getByRole('button', { name: 'Se connecter' }))
  const field = await screen.findByLabelText('Code de vérification')
  return { user, codes, field }
}

const submit = () => screen.getByRole('button', { name: 'Vérifier le code' })

describe('SecondFactorPage', () => {
  it('connexion par mot de passe : la session ne s’ouvre qu’après le code', async () => {
    const { user, field } = await openChallenge(() => jsonResponse(200, TOKENS))

    expect(tokenStore.get()).toBeNull()
    expect(document.cookie).not.toContain('challenge')
    expect(field).toHaveAttribute('autocomplete', 'one-time-code')
    await user.type(field, ' 123456 {Enter}')

    expect(await screen.findByRole('heading', { level: 1, name: /Bonjour/ })).toBeInTheDocument()
  })

  it('accepte un code de récupération', async () => {
    const { user, codes } = await openChallenge(() => jsonResponse(200, TOKENS))

    await user.click(screen.getByRole('button', { name: 'Utiliser un code de récupération' }))
    await user.type(screen.getByLabelText('Code de récupération'), 'abcd-efgh-jkmn')
    await user.click(submit())

    expect(await screen.findByRole('heading', { level: 1, name: /Bonjour/ })).toBeInTheDocument()
    expect(codes).toEqual(['abcd-efgh-jkmn'])
  })

  it('code refusé : message, champ vidé, nouvel essai possible', async () => {
    const { user, field } = await openChallenge(() => jsonResponse(401, { error: 'invalid_second_factor' }))

    await user.click(submit())
    expect(await screen.findByRole('alert')).toHaveTextContent('Saisissez un code')
    await user.type(field, '000000')
    await user.click(submit())

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Code invalide'))
    expect(field).toHaveValue('')
    expect(field).toBeInvalid()
    expect(field).toHaveFocus()
    expect(tokenStore.get()).toBeNull()
  })

  it('défi expiré ou épuisé côté serveur : reconnexion', async () => {
    const { user, field } = await openChallenge(() => jsonResponse(401, { error: 'unauthorized' }))

    await user.type(field, '000000{Enter}')

    expect(await screen.findByRole('alert')).toHaveTextContent('Reconnectez-vous')
    expect(screen.getByRole('link', { name: 'Retour à la connexion' })).toBeInTheDocument()
  })

  it('défi expiré localement : aucun appel', async () => {
    const { user, field, codes } = await openChallenge(() => jsonResponse(200, TOKENS), 0.001)

    await user.type(field, '123456{Enter}')

    expect(await screen.findByRole('alert')).toHaveTextContent('Reconnectez-vous')
    expect(codes).toEqual([])
  })

  it('trop de tentatives : le défi reste ouvert', async () => {
    const { user, field } = await openChallenge(() => jsonResponse(429, { error: 'too_many_attempts' }))

    await user.type(field, '123456{Enter}')

    expect(await screen.findByRole('alert')).toHaveTextContent('Trop de tentatives')
    expect(submit()).toBeInTheDocument()
  })

  it('annulation : une réponse tardive n’ouvre pas de session', async () => {
    let answer: (response: Response) => void = () => {}
    const { user, field } = await openChallenge(() => new Promise<Response>((resolve) => (answer = resolve)))

    await user.type(field, '123456{Enter}')
    await user.click(screen.getByRole('button', { name: 'Annuler' }))
    answer(jsonResponse(200, TOKENS))

    expect(await screen.findByLabelText('Adresse e-mail')).toBeInTheDocument()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(tokenStore.get()).toBeNull()
  })

  it('ouverte sans défi : renvoie vers la connexion', async () => {
    renderApp('/second-factor')

    expect(await screen.findByRole('link', { name: 'Retour à la connexion' })).toBeInTheDocument()
  })
})
