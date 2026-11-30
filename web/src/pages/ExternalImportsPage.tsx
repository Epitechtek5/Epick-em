import { Add01Icon, ArrowLeft01Icon, ArrowRight01Icon, CloudDownloadIcon, RefreshIcon } from '@hugeicons/core-free-icons'
import { useEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router'

import { ConfirmDeleteDialog } from '@/components/common/ConfirmDeleteDialog'
import { Chip, EmptyState, HERO_ACTION, HERO_BACK, HERO_PRIMARY, PageHero } from '@/components/common/page-blocks'
import { SourceBadge, SourceLink } from '@/components/external/SourceBadge'
import { StateMessage } from '@/components/games/StateMessage'
import { Button, buttonVariants } from '@/components/ui/button'
import { Icon } from '@/components/ui/icon'
import { listConnectors, listExternalImports, removeExternalTournament, syncExternalTournament } from '@/features/external/api'
import { externalErrorKey } from '@/features/external/errors'
import { competitionStateLabelKey } from '@/features/external/labels'
import type { ExternalImport } from '@/features/external/types'
import { readNotice } from '@/features/games/notice'
import { formatDateTime } from '@/features/tournaments/format'
import { useAsyncResource } from '@/hooks/use-async-resource'
import { useDocumentTitle } from '@/hooks/use-document-title'
import { useI18n, type MessageKey, type Params } from '@/i18n/context'
import { ApiError } from '@/lib/api/http'
import { useAuth } from '@/lib/auth/auth-context'
import { cn } from '@/lib/utils'

const POLL_MS = 5_000

function statusKey(item: ExternalImport): MessageKey {
  if (item.last_success_at === null) return item.stale ? 'external.importRetry' : 'external.importPending'
  return item.stale ? 'external.imports.stale' : 'external.imports.fresh'
}

// Tournois importés et état de leur synchronisation (GET /external-tournaments), administrateurs :
// fraîcheur, erreur de la source, prochaine tentative, synchronisation à la demande, suppression.
export default function ExternalImportsPage() {
  const { t, lang } = useI18n()
  useDocumentTitle(t('external.imports.title'))
  const { refreshRole } = useAuth()
  const notice = readNotice(useLocation().state)
  const { state, reload, refresh } = useAsyncResource((signal) => listExternalImports(signal), [])
  // Noms des sources ; l'identifiant du connecteur sert de repli.
  const connectors = useAsyncResource((signal) => listConnectors(signal), [])
  const imports = state.status === 'success' ? state.data : []
  const [busy, setBusy] = useState<string | null>(null)
  const lock = useRef(false)
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; key: MessageKey; params?: Params } | null>(null)
  const importing = imports.some((item) => item.last_success_at === null && !item.stale)

  useEffect(() => {
    if (!importing) return
    const timer = setInterval(() => {
      if (!document.hidden) refresh()
    }, POLL_MS)
    return () => clearInterval(timer)
  }, [importing, refresh])

  const providerName = (id: string) =>
    (connectors.state.status === 'success' ? connectors.state.data.find((connector) => connector.id === id)?.display_name : undefined) ?? id

  async function run(item: ExternalImport, action: 'sync' | 'remove') {
    if (lock.current) return
    lock.current = true
    setBusy(`${action}:${item.id}`)
    setFeedback(null)
    try {
      if (action === 'remove') {
        await removeExternalTournament(item.id)
        setFeedback({ kind: 'success', key: 'external.imports.removed', params: { name: item.name } })
      } else {
        const result = await syncExternalTournament(item.id)
        setFeedback(result.stale ? { kind: 'error', key: 'external.syncFailed' } : { kind: 'success', key: 'external.syncDone' })
      }
    } catch (error) {
      if (error instanceof ApiError && error.status === 403) void refreshRole()
      setFeedback({ kind: 'error', key: externalErrorKey(error) })
    } finally {
      lock.current = false
      setBusy(null)
      refresh()
    }
  }

  return (
    <div className="grid w-full max-w-6xl gap-6 self-start">
      <PageHero
        icon={CloudDownloadIcon}
        title={t('external.imports.title')}
        description={t('external.imports.description')}
        back={
          <Link to="/tournaments" className={HERO_BACK}>
            <Icon icon={ArrowLeft01Icon} size={16} />
            {t('tournaments.returnToCatalog')}
          </Link>
        }
      >
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" className={HERO_ACTION} disabled={state.status === 'loading'} onClick={reload}>
            <Icon icon={RefreshIcon} />
            {t('external.imports.refresh')}
          </Button>
          <Link to="/tournaments/external-import" className={cn(buttonVariants(), HERO_PRIMARY)}>
            <Icon icon={Add01Icon} />
            {t('external.import.link')}
          </Link>
        </div>
      </PageHero>

      {notice ? <StateMessage kind="success">{t(notice.key, notice.params)}</StateMessage> : null}
      {feedback ? <StateMessage kind={feedback.kind}>{t(feedback.key, feedback.params)}</StateMessage> : null}
      {state.status === 'loading' ? <StateMessage kind="loading">{t('common.loading')}</StateMessage> : null}
      {state.status === 'error' ? (
        <StateMessage
          kind="error"
          action={
            <Button variant="outline" size="sm" onClick={reload}>
              {t('common.retry')}
            </Button>
          }
        >
          {t(externalErrorKey(state.error))}
        </StateMessage>
      ) : null}
      {state.status === 'success' && imports.length === 0 ? (
        <EmptyState icon={CloudDownloadIcon}>{t('external.imports.empty')}</EmptyState>
      ) : null}

      {imports.length > 0 ? (
        <ul aria-label={t('external.imports.list')} className="grid gap-4">
          {imports.map((item) => {
            const pending = item.last_success_at === null && !item.stale
            return (
              <li key={item.id}>
                <article
                  aria-labelledby={`import-${item.id}`}
                  className="grid gap-3 rounded-2xl bg-card p-4 text-card-foreground shadow-sm ring-1 ring-foreground/10 sm:p-6"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 id={`import-${item.id}`} className="text-lg font-semibold break-words">
                      {item.name}
                    </h2>
                    <SourceBadge name={providerName(item.provider)} />
                    {item.state ? <Chip>{t(competitionStateLabelKey(item.state))}</Chip> : null}
                  </div>
                  <p role="status" className={cn('text-sm', item.stale && 'text-amber-900 dark:text-amber-100')}>
                    {t(statusKey(item))}
                  </p>
                  <dl className="grid gap-2 text-sm sm:grid-cols-3">
                    {(
                      [
                        ['external.lastSync', item.last_success_at],
                        ['external.imports.lastAttempt', item.last_attempt_at],
                        ['external.imports.nextSync', item.next_sync_at],
                      ] as const
                    ).map(([label, value]) => (
                      <div key={label}>
                        <dt className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{t(label)}</dt>
                        <dd>{value ? <time dateTime={value}>{formatDateTime(lang, value)}</time> : t('external.never')}</dd>
                      </div>
                    ))}
                  </dl>
                  {item.last_error ? (
                    <p className="text-sm text-muted-foreground">
                      {t('external.imports.lastError', { count: item.consecutive_failures })}{t('common.colon')} {item.last_error}
                    </p>
                  ) : null}
                  <div className="flex flex-wrap items-center gap-2">
                    {item.tournament_id ? (
                      <Link
                        to={`/tournaments/${item.tournament_id}`}
                        aria-label={t('external.imports.viewFor', { name: item.name })}
                        className={buttonVariants({ size: 'sm' })}
                      >
                        {t('external.imports.view')}
                        <Icon icon={ArrowRight01Icon} />
                      </Link>
                    ) : null}
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busy !== null || pending}
                      aria-label={t('external.imports.syncFor', { name: item.name })}
                      onClick={() => void run(item, 'sync')}
                    >
                      <Icon icon={RefreshIcon} />
                      {t(busy === `sync:${item.id}` ? 'external.syncing' : 'external.sync')}
                    </Button>
                    <ConfirmDeleteDialog
                      size="sm"
                      label={t('external.imports.remove')}
                      busyLabel={t('external.imports.removing')}
                      triggerAriaLabel={t('external.imports.removeFor', { name: item.name })}
                      title={t('external.imports.confirmTitle')}
                      description={t('external.imports.confirm', { name: item.name })}
                      busy={busy === `remove:${item.id}`}
                      onConfirm={() => void run(item, 'remove')}
                    />
                    <SourceLink url={item.url} label={t('external.openSource', { source: providerName(item.provider) })} className="text-sm" />
                  </div>
                </article>
              </li>
            )
          })}
        </ul>
      ) : null}
    </div>
  )
}
