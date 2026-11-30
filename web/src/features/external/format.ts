import type { MatchParticipant } from '@/features/matches/types'
import { formatDateTime } from '@/features/tournaments/format'
import { DATA_CAPABILITIES, type Capabilities, type DataCapability } from './types'

// Lien vers la page d'origine : http(s) sans identifiants, sinon aucun lien.
export function safeSourceUrl(value: string | null | undefined): string | null {
  if (!value) return null
  try {
    const url = new URL(value)
    return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password ? url.href : null
  } catch {
    return null
  }
}

// Date donnée par une source (secondes Unix), `null` si elle ne l'est pas.
export function formatUnix(lang: string, seconds: number | null | undefined): string | null {
  if (seconds === null || seconds === undefined) return null
  const date = new Date(seconds * 1000)
  return Number.isNaN(date.getTime()) ? null : formatDateTime(lang, date.toISOString())
}

// Données de compétition absentes d'un ensemble de capacités.
export function missingCapabilities(capabilities: Capabilities): DataCapability[] {
  return DATA_CAPABILITIES.filter((capability) => !capabilities[capability])
}

// Score donné par la source (`stats.score`, api-public/projection.rs), `null` s'il est absent :
// les points d'un match importé ne sont pas un score.
export function sourceScore(participant: Pick<MatchParticipant, 'stats'>): number | null {
  const score = (participant.stats as Record<string, unknown>).score
  return typeof score === 'number' ? score : null
}
