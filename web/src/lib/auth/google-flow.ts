import { safePath } from './safe-path'

// Demande d'autorisation Google en cours. Le code d'autorisation et le vérificateur PKCE
// restent côté serveur ; seul de quoi reconnaître le retour est gardé, dans sessionStorage
// (propre à l'onglet, conservé pendant la redirection). Aucun jeton n'y est écrit.
const STORAGE_KEY = 'epickem.oauth'
// Retour propre au web : /auth/google/callback est un App Link de l'application mobile, qui
// s'ouvrirait au milieu du parcours sans connaître la demande de cet onglet. Ce chemin commun
// n'est accepté qu'en local, où aucune application n'est associée au domaine.
export const GOOGLE_CALLBACK_PATH = '/auth/google/web-callback'
export const GOOGLE_SHARED_CALLBACK_PATH = '/auth/google/callback'
const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]']

export function isWebCallback(url: URL): boolean {
  return (
    url.pathname === GOOGLE_CALLBACK_PATH ||
    (url.pathname === GOOGLE_SHARED_CALLBACK_PATH && LOCAL_HOSTS.includes(url.hostname))
  )
}

// Durée de validité du `state` côté serveur.
const STATE_TTL_MS = 10 * 60 * 1000

export interface Authorization {
  authorization_url: string
  state: string
}

interface PendingGoogle {
  state: string
  // Compte qui lie Google ; null pour une connexion ou une inscription.
  accountId: string | null
  from: string
  expiresAt: number
}

export type GoogleFlowErrorCode = 'invalid_oauth_state' | 'oauth_cancelled' | 'oauth_configuration'

export class GoogleFlowError extends Error {
  readonly code: GoogleFlowErrorCode

  constructor(code: GoogleFlowErrorCode) {
    super(code)
    this.name = 'GoogleFlowError'
    this.code = code
  }
}

// Navigation hors de l'application, isolée pour pouvoir être remplacée dans les tests.
export const browser = {
  redirect: (url: string) => window.location.assign(url),
}

export function cancelGoogle() {
  try {
    sessionStorage.removeItem(STORAGE_KEY)
  } catch {
    // Stockage indisponible : rien n'a pu y être écrit.
  }
}

function parseUrl(value: string): URL {
  try {
    return new URL(value)
  } catch {
    throw new GoogleFlowError('invalid_oauth_state')
  }
}

// Vérifie l'URL fournie par le serveur, mémorise la demande puis quitte l'application.
export function redirectToGoogle(
  authorization: Authorization,
  { accountId, from }: { accountId: string | null; from?: string },
) {
  const url = parseUrl(authorization.authorization_url)
  const redirect = url.searchParams.get('redirect_uri')
  if (
    url.origin !== 'https://accounts.google.com' ||
    url.pathname !== '/o/oauth2/v2/auth' ||
    !authorization.state ||
    url.searchParams.get('state') !== authorization.state ||
    url.searchParams.get('code_challenge_method') !== 'S256' ||
    !redirect
  ) {
    throw new GoogleFlowError('invalid_oauth_state')
  }
  const callback = parseUrl(redirect)
  // Un retour vers une autre origine ne retrouverait pas la demande en cours.
  if (
    callback.origin !== window.location.origin ||
    !isWebCallback(callback) ||
    callback.search ||
    callback.hash
  ) {
    throw new GoogleFlowError('oauth_configuration')
  }
  const pending: PendingGoogle = {
    state: authorization.state,
    accountId,
    from: safePath(from),
    expiresAt: Date.now() + STATE_TTL_MS,
  }
  sessionStorage.setItem(STORAGE_KEY, JSON.stringify(pending))
  browser.redirect(url.href)
}

function readPending(): PendingGoogle | null {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? 'null')
    if (typeof value !== 'object' || value === null) return null
    const { state, accountId, from, expiresAt } = value as Record<string, unknown>
    if (typeof state !== 'string' || !state || typeof expiresAt !== 'number') return null
    if (accountId !== null && typeof accountId !== 'string') return null
    return { state, accountId, from: safePath(from), expiresAt }
  } catch {
    return null
  }
}

export interface GoogleCallback {
  code: string
  state: string
  linking: boolean
  from: string
}

// Lit le retour de Google (paramètres de l'URL) et retire la demande avant tout échange :
// un même retour ne peut pas être rejoué. Un retour qui ne correspond pas à la demande de cet
// onglet, ou au compte qui l'a faite, est refusé sans effet sur celle-ci.
export function consumeGoogle(search: string, accountId: string | null): GoogleCallback {
  const pending = readPending()
  const params = new URLSearchParams(search)
  const states = params.getAll('state')
  if (!pending || states.length !== 1 || states[0] !== pending.state) {
    throw new GoogleFlowError('invalid_oauth_state')
  }
  cancelGoogle()
  if (pending.expiresAt <= Date.now() || pending.accountId !== accountId) {
    throw new GoogleFlowError('invalid_oauth_state')
  }
  if (params.has('error')) {
    throw new GoogleFlowError(params.get('error') === 'access_denied' ? 'oauth_cancelled' : 'invalid_oauth_state')
  }
  const codes = params.getAll('code')
  if (codes.length !== 1 || !codes[0]) throw new GoogleFlowError('invalid_oauth_state')
  return { code: codes[0], state: pending.state, linking: pending.accountId !== null, from: pending.from }
}
