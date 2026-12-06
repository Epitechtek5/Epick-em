import type { MessageKey } from '@/i18n/context'
import { getErrorCode, getFieldErrors } from '@/lib/api/errors'
import { ApiError, NetworkError } from '@/lib/api/http'
import { ImportTimeoutError } from './api'

const CODES: Record<string, MessageKey> = {
  already_imported: 'external.errors.alreadyImported',
  tournament_name_taken: 'external.errors.nameTaken',
  sync_in_progress: 'external.errors.syncBusy',
  external_unavailable: 'external.errors.unavailable',
  externally_managed: 'external.errors.readOnly',
}

const FIELDS: Array<[string, MessageKey]> = [
  ['url', 'external.errors.url'],
  ['q', 'external.errors.query'],
  ['event_ids', 'external.errors.events'],
  ['game_id', 'external.errors.game'],
  ['provider', 'external.errors.provider'],
]

// Traduit une erreur des connecteurs : chaque statut du serveur a son texte.
export function externalErrorKey(error: unknown): MessageKey {
  if (error instanceof ImportTimeoutError) return 'external.errors.timeout'
  if (error instanceof NetworkError) return 'games.errors.network'
  if (error instanceof ApiError) {
    const code = getErrorCode(error.body)
    if (error.status === 401) return 'games.errors.unauthorized'
    if (error.status === 403) return 'games.errors.forbidden'
    if (code && CODES[code]) return CODES[code]
    if (error.status === 404) return 'external.errors.notFound'
    if (error.status === 409) return 'external.errors.conflict'
    if (error.status === 429) return 'external.errors.rateLimited'
    if (error.status === 503) return 'external.errors.unavailable'
    if (error.status === 400) {
      const fields = getFieldErrors(error.body, FIELDS.map(([field]) => field))
      for (const [field, key] of FIELDS) if (fields[field]) return key
      return 'games.errors.invalid'
    }
  }
  return 'games.errors.generic'
}
