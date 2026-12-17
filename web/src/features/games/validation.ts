import { ApiError } from '@/lib/api/http'
import type { GameChanges, GameFieldErrors, GameValues } from './types'

export { MAX_IMPORT_BYTES } from '@/lib/api/files'
export const MAX_IMAGES = 10
export const NAME_MAX = 64
export const DESCRIPTION_MAX = 2000

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function isGameId(id: string): boolean {
  return UUID.test(id)
}

// Le backend répond 404 à un identifiant qui n'est pas un UUID : on évite l'appel réseau.
export function gameId(id: string): string {
  if (!isGameId(id)) throw new ApiError(404, { error: 'not_found' })
  return id
}

export function validateGame(values: GameValues): GameFieldErrors {
  const errors: GameFieldErrors = {}
  const nameLength = Array.from(values.name.trim()).length
  if (nameLength < 1 || nameLength > NAME_MAX) errors.name = 'games.validation.name'
  if (Array.from(values.description).length > DESCRIPTION_MAX) {
    errors.description = 'games.validation.description'
  }
  return errors
}

// PATCH n'envoie que les champs réellement modifiés.
export function changedGameFields(original: GameValues, next: GameValues): GameChanges {
  const changes: GameChanges = {}
  if (original.name !== next.name.trim()) changes.name = next.name.trim()
  if (original.description !== next.description) changes.description = next.description
  return changes
}
