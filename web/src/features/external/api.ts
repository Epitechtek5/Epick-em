import { uuid } from '@/features/teams/validation'
import { apiRequest } from '@/lib/api/client'
import { ApiError } from '@/lib/api/http'
import type { Connector, ExternalImport, ExternalReference, ImportInput, ResolvedTournament, TournamentSource } from './types'

const IMPORT_TIMEOUT_MS = 45_000

// Le serveur n'a pas répondu à temps : l'import a pu commencer, il ne faut pas le relancer à l'aveugle.
export class ImportTimeoutError extends Error {
  constructor() {
    super('Import response timed out')
    this.name = 'ImportTimeoutError'
  }
}

export function listConnectors(signal?: AbortSignal) {
  return apiRequest<Connector[]>('/connectors', { signal })
}

export function searchExternalTournaments(provider: string, query: string, signal?: AbortSignal) {
  const params = new URLSearchParams({ q: query.trim() })
  return apiRequest<ExternalReference[]>(`/connectors/${encodeURIComponent(provider)}/tournaments?${params}`, { signal })
}

export function resolveExternalTournament(url: string, signal?: AbortSignal) {
  return apiRequest<ResolvedTournament>('/connectors/resolve', { method: 'POST', body: { url: url.trim() }, signal })
}

// Import en arrière-plan (202) : la source est enregistrée, le premier instantané suit.
export async function importExternalTournament(input: ImportInput): Promise<ExternalImport> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), IMPORT_TIMEOUT_MS)
  try {
    return await apiRequest<ExternalImport>('/external-tournaments?background=true', {
      method: 'POST',
      body: input,
      signal: controller.signal,
    })
  } catch (error) {
    if (controller.signal.aborted) throw new ImportTimeoutError()
    throw error
  } finally {
    clearTimeout(timer)
  }
}

export function listExternalImports(signal?: AbortSignal) {
  return apiRequest<ExternalImport[]>('/external-tournaments', { signal })
}

// 200 même si la source échoue : `stale` et `last_error` le disent.
export async function syncExternalTournament(id: string) {
  return apiRequest<ExternalImport>(`/external-tournaments/${uuid(id)}/sync`, { method: 'POST' })
}

export async function removeExternalTournament(id: string): Promise<void> {
  await apiRequest(`/external-tournaments/${uuid(id)}`, { method: 'DELETE', expectedStatus: 204 })
}

function isSource(value: unknown): value is TournamentSource {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return typeof record.id === 'string' && typeof record.provider === 'string' && typeof record.provider_name === 'string'
}

// Source d'un tournoi importé ; `null` pour un tournoi local (404).
export async function getTournamentSource(
  tournamentId: string,
  options: { details?: boolean; signal?: AbortSignal } = {},
): Promise<TournamentSource | null> {
  try {
    const source = await apiRequest<unknown>(
      `/tournaments/${uuid(tournamentId)}/source${options.details ? '?details=true' : ''}`,
      { signal: options.signal },
    )
    if (!isSource(source)) throw new Error('Unexpected tournament source')
    return { ...source, capabilities: source.capabilities ?? {}, snapshot: source.snapshot ?? null }
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null
    throw error
  }
}
