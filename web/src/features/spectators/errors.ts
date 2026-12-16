import { predictionErrorKey } from '@/features/predictions/errors'
import type { MessageKey } from '@/i18n/context'
import { getErrorCode, getFieldErrors } from '@/lib/api/errors'
import { ApiError } from '@/lib/api/http'

// Traduit une erreur d'API sur un groupe privé. Un groupe dont on n'est pas (ou plus) membre est
// un 404 : le message ne distingue pas « inexistant » de « réservé ».
export function groupErrorKey(error: unknown): MessageKey {
  if (error instanceof ApiError) {
    const code = getErrorCode(error.body)
    if (code === 'group_owner_cannot_leave') return 'spectators.errors.ownerCannotLeave'
    if (error.status === 404) return 'spectators.errors.groupNotFound'
    if (error.status === 403) return 'spectators.errors.ownerOnly'
    if (error.status === 400 && getFieldErrors(error.body, ['name']).name) return 'spectators.errors.name'
  }
  return predictionErrorKey(error)
}

// Accès au groupe perdu (départ, retrait par le propriétaire, suppression) : ses données privées
// ne doivent plus être affichées.
export function isGroupGone(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 404 || error.status === 403)
}

// Nom d'un groupe : 1 à 100 caractères une fois les espaces retirés (même règle que le serveur).
export const GROUP_NAME_MAX = 100
export function validGroupName(name: string): boolean {
  const trimmed = name.trim()
  return trimmed.length > 0 && Array.from(trimmed).length <= GROUP_NAME_MAX
}
