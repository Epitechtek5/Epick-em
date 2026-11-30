import type { Authorization } from '@/lib/auth/google-flow'
import { apiRequest } from '@/lib/api/client'

// Méthodes de connexion du compte connecté (GET /account/security).
export interface SecurityStatus {
  // false : compte créé avec Google, sans mot de passe choisi.
  password_set: boolean
  google_linked: boolean
  two_factor_enabled: boolean
  recovery_codes_remaining: number
  // Fonctionnalités configurées sur le serveur.
  google_available: boolean
  two_factor_available: boolean
}

export interface TotpSetup {
  // Clé en base32, à saisir à la main.
  secret: string
  // URI otpauth:// affichée en QR code.
  otpauth_uri: string
}

export function getSecurity(signal?: AbortSignal) {
  return apiRequest<SecurityStatus>('/account/security', { signal })
}

// POST /account/google/authorize?client=web -> 200 | 401 | 403 | 429 | 503.
export function authorizeGoogleLink() {
  return apiRequest<Authorization>('/account/google/authorize?client=web', { method: 'POST' })
}

// POST /account/google/link -> 204 | 400 (`invalid_oauth_state`) | 401 | 409
// (`identity_taken`). `secondFactor` est exigé si la double authentification est active ;
// un code refusé laisse la demande Google valable.
export async function linkGoogle(callback: { code: string; state: string }, secondFactor?: string): Promise<void> {
  await apiRequest('/account/google/link', {
    method: 'POST',
    body: { code: callback.code, state: callback.state, second_factor: secondFactor?.trim() || undefined },
    expectedStatus: 204,
  })
}

// POST /account/google/unlink -> 204 | 401 | 409 (`last_login_method`). Révoque les sessions.
export async function unlinkGoogle(code?: string): Promise<void> {
  await apiRequest('/account/google/unlink', {
    method: 'POST',
    body: { code: code?.trim() || undefined },
    expectedStatus: 204,
  })
}

// POST /2fa/setup -> 200 | 409 (déjà active) | 503. Remplace une configuration non confirmée.
export function setupTotp() {
  return apiRequest<TotpSetup>('/2fa/setup', { method: 'POST' })
}

// POST /2fa/enable -> 200 : codes de récupération, affichés une seule fois.
export async function enableTotp(code: string): Promise<string[]> {
  const body = await apiRequest<{ recovery_codes: string[] }>('/2fa/enable', {
    method: 'POST',
    body: { code: code.trim() },
  })
  return body.recovery_codes
}

// POST /2fa/disable -> 204. Révoque les sessions.
export async function disableTotp(code: string): Promise<void> {
  await apiRequest('/2fa/disable', { method: 'POST', body: { code: code.trim() }, expectedStatus: 204 })
}

// POST /2fa/recovery-codes -> 200 : nouveaux codes ; les anciens ne valent plus rien et les
// sessions sont révoquées.
export async function regenerateRecoveryCodes(code: string): Promise<string[]> {
  const body = await apiRequest<{ recovery_codes: string[] }>('/2fa/recovery-codes', {
    method: 'POST',
    body: { code: code.trim() },
  })
  return body.recovery_codes
}
