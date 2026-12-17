import { useCallback, useEffect, useRef } from 'react'

import { useI18n } from '@/i18n/context'
import { useAnnouncement } from './use-announcement'

// Plus long que l'attente et l'affichage de useAnnouncement : un flux continu de résultats donne
// une annonce par période, jamais repoussée et jamais coupée par la suivante.
export const ANNOUNCE_WINDOW_MS = 6_000

type Kind = 'results' | 'audience'

// Annonces de l'écran en direct, pour une seule zone `role="status"`. Les changements d'une même
// période sont réunis en un message. Un changement de `scope` (autre tournoi, autre classement)
// vient de l'opérateur : il n'est pas annoncé. `null` : rien à comparer pour l'instant.
export function useDashboardAnnouncement(
  results: { scope: string; key: string } | null,
  audience: { scope: string; key: string } | null,
): string {
  const { t } = useI18n()
  const { message, announce } = useAnnouncement()
  const seen = useRef<Partial<Record<Kind, { scope: string; key: string }>>>({})
  const pending = useRef(new Set<Kind>())
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const speak = useRef<() => void>(() => undefined)
  useEffect(() => {
    speak.current = () => {
      const kinds = pending.current
      announce(
        t(kinds.size > 1 ? 'liveDashboard.updatedAll' : kinds.has('results') ? 'liveDashboard.updated' : 'liveDashboard.audience.updated'),
      )
      pending.current = new Set()
      timer.current = undefined
    }
  })
  useEffect(() => () => clearTimeout(timer.current), [])

  const compare = useCallback((kind: Kind, scope: string | undefined, key: string | undefined) => {
    if (scope === undefined || key === undefined) return
    const last = seen.current[kind]
    seen.current[kind] = { scope, key }
    if (!last || last.scope !== scope || last.key === key) return
    pending.current.add(kind)
    timer.current ??= setTimeout(() => speak.current(), ANNOUNCE_WINDOW_MS)
  }, [])
  useEffect(() => compare('results', results?.scope, results?.key), [compare, results?.scope, results?.key])
  useEffect(() => compare('audience', audience?.scope, audience?.key), [compare, audience?.scope, audience?.key])

  return message
}
