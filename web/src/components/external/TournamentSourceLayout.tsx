import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, Outlet, useParams } from 'react-router'

import { StateMessage } from '@/components/games/StateMessage'
import { Button, buttonVariants } from '@/components/ui/button'
import { getTournamentSource, syncExternalTournament } from '@/features/external/api'
import { externalErrorKey } from '@/features/external/errors'
import { TournamentSourceContext, useTournamentSource } from '@/features/external/source-context'
import type { TournamentSource } from '@/features/external/types'
import { isUuid } from '@/features/teams/validation'
import { ResourceRevisionContext } from '@/hooks/resource-revision'
import { useI18n } from '@/i18n/context'
import { ApiError } from '@/lib/api/http'
import { useAuth } from '@/lib/auth/auth-context'
import { SourceBanner, type SyncFeedback } from './SourceBanner'

const POLL_MS = 30_000
const POLL_IMPORTING_MS = 5_000

type Origin =
  | { status: 'loading' }
  // `error` : dernière relecture échouée, la source connue reste affichée.
  | { status: 'known'; source: TournamentSource | null; error: unknown }
  | { status: 'unknown'; error: unknown }

// Pages d'un tournoi : lit son origine (GET /tournaments/{id}/source), affiche le bandeau d'un
// tournoi importé et tient ses données à jour. Un tournoi local n'est ni modifié ni surveillé.
export function TournamentSourceLayout() {
  const { id, tournamentId, stepId, matchId } = useParams()
  const target = tournamentId ?? id ?? ''
  // Identifiant invalide : la page affiche elle-même son erreur, sans aucune requête.
  if (![target, stepId, matchId].every((value) => value === undefined || isUuid(value))) return <Outlet />
  return <SourceBoundary key={target} tournamentId={target} />
}

function SourceBoundary({ tournamentId }: { tournamentId: string }) {
  const { t } = useI18n()
  const { isAdmin, refreshRole } = useAuth()
  const [origin, setOrigin] = useState<Origin>({ status: 'loading' })
  // Incrémenté à chaque nouvel instantané : les pages relisent leurs données en silence.
  const [revision, setRevision] = useState(0)
  const [attempt, setAttempt] = useState(0)
  const [syncing, setSyncing] = useState(false)
  const [feedback, setFeedback] = useState<SyncFeedback | null>(null)
  const lock = useRef(false)
  const current = useRef<TournamentSource | null>(null)
  const load = useRef<(force?: boolean) => Promise<void>>(async () => {})

  const source = origin.status === 'known' ? origin.source : null
  const imported = source !== null
  const importing = source !== null && source.last_success_at === null

  useEffect(() => {
    const controller = new AbortController()
    let active = true
    let pending: Promise<void> | null = null

    async function read() {
      try {
        const previous = current.current
        // L'instantané complet n'est relu que s'il a changé.
        let next = await getTournamentSource(tournamentId, { details: previous === null, signal: controller.signal })
        if (next && previous) {
          next =
            next.last_success_at === previous.last_success_at
              ? { ...next, snapshot: previous.snapshot }
              : await getTournamentSource(tournamentId, { details: true, signal: controller.signal })
        }
        if (!active) return
        // Nouvel instantané, ou import supprimé ailleurs.
        if (previous && previous.last_success_at !== next?.last_success_at) setRevision((value) => value + 1)
        current.current = next
        setOrigin({ status: 'known', source: next, error: null })
      } catch (error) {
        if (!active) return
        if (error instanceof ApiError && (error.status === 401 || error.status === 403)) current.current = null
        const kept = current.current
        setOrigin(kept ? { status: 'known', source: kept, error } : { status: 'unknown', error })
      }
    }

    // Une seule lecture à la fois ; `force` relit après celle en cours (état d'après une action).
    load.current = (force = false) => {
      if (pending && !force) return pending
      const started: Promise<void> = (pending ? pending.then(read) : read()).finally(() => {
        if (pending === started) pending = null
      })
      pending = started
      return started
    }
    void load.current()
    return () => {
      active = false
      controller.abort()
    }
  }, [tournamentId, attempt])

  // Surveillance d'un tournoi importé, en pause quand l'onglet est masqué.
  useEffect(() => {
    if (!imported) return
    const poll = () => {
      if (!document.hidden) void load.current()
    }
    const timer = setInterval(poll, importing ? POLL_IMPORTING_MS : POLL_MS)
    document.addEventListener('visibilitychange', poll)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', poll)
    }
  }, [imported, importing])

  const synchronize = useCallback(async () => {
    const target = current.current
    if (!target || lock.current) return
    lock.current = true
    setSyncing(true)
    setFeedback(null)
    try {
      const result = await syncExternalTournament(target.id)
      setFeedback(
        result.stale ? { kind: 'error', key: 'external.syncFailed' } : { kind: 'success', key: 'external.syncDone' },
      )
    } catch (error) {
      if (error instanceof ApiError && error.status === 403) void refreshRole()
      setFeedback({ kind: 'error', key: externalErrorKey(error) })
    } finally {
      await load.current(true)
      lock.current = false
      setSyncing(false)
    }
  }, [refreshRole])

  const readOnly = origin.status === 'unknown' || imported
  const value = useMemo(() => ({ source, readOnly }), [source, readOnly])

  if (origin.status === 'loading') return <StateMessage kind="loading">{t('common.loading')}</StateMessage>

  const page = (
    <TournamentSourceContext.Provider value={value}>
      <ResourceRevisionContext.Provider value={revision}>
        <Outlet />
      </ResourceRevisionContext.Provider>
    </TournamentSourceContext.Provider>
  )
  if (origin.status === 'known' && !source) return page

  return (
    <div className="grid w-full max-w-7xl gap-6 self-start [&>*]:justify-self-center">
      {source ? (
        <SourceBanner
          source={source}
          canSync={isAdmin}
          syncing={syncing}
          feedback={feedback}
          unreachable={origin.error ? externalErrorKey(origin.error) : null}
          onSync={() => void synchronize()}
        />
      ) : (
        <StateMessage
          kind="error"
          action={
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setOrigin({ status: 'loading' })
                setAttempt((value) => value + 1)
              }}
            >
              {t('common.retry')}
            </Button>
          }
        >
          {t('external.banner.unknown')}
        </StateMessage>
      )}
      {importing ? (
        <StateMessage kind={source.stale ? 'error' : 'loading'}>
          {t(source.stale ? 'external.importRetry' : 'external.importPending')}
        </StateMessage>
      ) : (
        page
      )}
    </div>
  )
}

// Écrans d'écriture d'un tournoi : remplacés par une explication quand sa source le gère.
export function SourceWriteGuard() {
  const { source, readOnly } = useTournamentSource()
  const { id, tournamentId } = useParams()
  const { t } = useI18n()
  if (!readOnly) return <Outlet />
  return (
    <div className="grid w-full max-w-6xl gap-4 self-start">
      <h1 className="text-3xl font-semibold tracking-tight">{t('external.readOnly')}</h1>
      <StateMessage
        kind="error"
        action={
          <Link to={`/tournaments/${tournamentId ?? id}`} className={buttonVariants({ variant: 'outline', size: 'sm' })}>
            {t('tournaments.returnToTournament')}
          </Link>
        }
      >
        {t(source ? 'external.errors.readOnly' : 'external.banner.unknown')}
      </StateMessage>
    </div>
  )
}
