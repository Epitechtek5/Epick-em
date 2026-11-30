import type { MessageKey } from '@/i18n/context'
import { ApiError, NetworkError } from '@/lib/api/client'
import { getErrorCode } from '@/lib/api/errors'
import { GoogleFlowError } from '@/lib/auth/google-flow'

const MESSAGES: Record<string, MessageKey> = {
  invalid_second_factor: 'security.errors.invalidSecondFactor',
  too_many_attempts: 'security.errors.tooManyAttempts',
  reauthentication_required: 'security.errors.reauthenticationRequired',
  invalid_oauth_state: 'security.errors.invalidOauthState',
  account_exists: 'security.errors.accountExists',
  identity_taken: 'security.errors.identityTaken',
  last_login_method: 'security.errors.lastLoginMethod',
  provider_unavailable: 'security.errors.providerUnavailable',
  provider_email_unverified: 'security.errors.providerEmailUnverified',
  not_configured: 'security.errors.notConfigured',
  challenge_expired: 'security.errors.challengeExpired',
  oauth_cancelled: 'security.errors.oauthCancelled',
  oauth_configuration: 'security.errors.oauthConfiguration',
}

// Code stable d'une erreur de connexion Google ou de double authentification.
export function securityErrorCode(error: unknown): string | null {
  if (error instanceof GoogleFlowError) return error.code
  return error instanceof ApiError ? getErrorCode(error.body) : null
}

export function securityErrorKey(error: unknown): MessageKey {
  const code = securityErrorCode(error)
  if (code && Object.hasOwn(MESSAGES, code)) return MESSAGES[code]
  if (error instanceof NetworkError) return 'auth.errors.network'
  return 'security.errors.failed'
}
