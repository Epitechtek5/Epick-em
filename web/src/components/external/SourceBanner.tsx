import { AlertCircleIcon, CheckmarkCircle02Icon, CloudOffIcon, RefreshIcon } from '@hugeicons/core-free-icons'

import { Button } from '@/components/ui/button'
import { Icon } from '@/components/ui/icon'
import type { TournamentSource } from '@/features/external/types'
import { formatDateTime } from '@/features/tournaments/format'
import { useI18n, type MessageKey } from '@/i18n/context'
import { cn } from '@/lib/utils'
import { Chip } from '@/components/common/page-blocks'
import { SourceBadge, SourceLink } from './SourceBadge'

export interface SyncFeedback {
  kind: 'success' | 'error'
  key: MessageKey
}

// Bandeau d'un tournoi importé : source, page d'origine, fraîcheur des données, état de la source et
// synchronisation à la demande (administrateurs). Le sens ne repose jamais sur la seule couleur.
export function SourceBanner({
  source,
  canSync,
  syncing,
  feedback,
  unreachable,
  onSync,
}: {
  source: TournamentSource
  canSync: boolean
  syncing: boolean
  feedback: SyncFeedback | null
  // L'état de la source n'a pas pu être relu : données déjà chargées affichées.
  unreachable: MessageKey | null
  onSync: () => void
}) {
  const { t, lang } = useI18n()
  const imported = source.last_success_at !== null
  return (
    <section
      aria-label={t('external.banner.label')}
      className="grid w-full max-w-6xl gap-3 rounded-2xl bg-card p-4 text-sm text-card-foreground shadow-sm ring-1 ring-foreground/10"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <SourceBadge name={source.provider_name} />
          <Chip>{t('external.readOnly')}</Chip>
          <Chip className={cn(source.stale && 'bg-amber-100 text-amber-950 dark:bg-amber-500/20 dark:text-amber-50')}>
            <Icon icon={source.stale ? CloudOffIcon : CheckmarkCircle02Icon} size={14} />
            {t(source.stale ? 'external.banner.down' : imported ? 'external.banner.up' : 'external.banner.pending')}
          </Chip>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <SourceLink url={source.url} label={t('external.openSource', { source: source.provider_name })} />
          {canSync ? (
            // Pendant le premier import, le serveur travaille déjà : rien à relancer sauf échec.
            <Button variant="outline" size="sm" disabled={syncing || (!imported && !source.stale)} onClick={onSync}>
              <Icon icon={RefreshIcon} className={cn(syncing && 'animate-spin motion-reduce:animate-none')} />
              {t(syncing ? 'external.syncing' : 'external.sync')}
            </Button>
          ) : null}
        </div>
      </div>
      <p className="text-muted-foreground">
        {source.last_success_at ? (
          <>
            {t('external.lastSync')}{t('common.colon')}{' '}
            <time dateTime={source.last_success_at}>{formatDateTime(lang, source.last_success_at)}</time>
          </>
        ) : (
          t('external.neverSynced')
        )}
      </p>
      {source.stale && imported ? (
        <p role="status" className="flex items-start gap-2 rounded-xl bg-amber-50 p-3 text-amber-950 ring-1 ring-amber-500/30 ring-inset dark:bg-amber-500/15 dark:text-amber-50">
          <Icon icon={AlertCircleIcon} size={18} className="mt-0.5 shrink-0" />
          {t('external.banner.cached', { source: source.provider_name })}
        </p>
      ) : null}
      {unreachable ? (
        <p role="status" className="text-amber-900 dark:text-amber-100">
          {t(unreachable)} {t('external.banner.kept')}
        </p>
      ) : null}
      {feedback ? (
        <p role={feedback.kind === 'error' ? 'alert' : 'status'} className={cn(feedback.kind === 'error' && 'text-destructive')}>
          {t(feedback.key)}
        </p>
      ) : null}
    </section>
  )
}
