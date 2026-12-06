import { Target02Icon } from '@hugeicons/core-free-icons'
import { useEffect, useRef } from 'react'
import { Link, useSearchParams } from 'react-router'

import { EmptyState, PageHero, SectionCard } from '@/components/common/page-blocks'
import { StateMessage } from '@/components/games/StateMessage'
import { PredictionItem } from '@/components/predictions/PredictionItem'
import { LiveBadge } from '@/components/predictions/PredictionBadges'
import { Button, buttonVariants } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { NativeSelect } from '@/components/ui/native-select'
import { listPredictionHistory } from '@/features/predictions/api'
import { predictionErrorKey } from '@/features/predictions/errors'
import { HISTORY_EVENTS } from '@/features/predictions/events'
import { statusLabelKey } from '@/features/predictions/labels'
import { historyStatus, PREDICTION_STATUSES } from '@/features/predictions/status'
import type { PredictionHistory } from '@/features/predictions/types'
import { useAnnouncement } from '@/hooks/use-announcement'
import { useAsyncResource } from '@/hooks/use-async-resource'
import { useDocumentTitle } from '@/hooks/use-document-title'
import { useLiveUpdates } from '@/hooks/use-live-updates'
import { useI18n } from '@/i18n/context'
import { cn } from '@/lib/utils'

// Tournois suivis en temps réel (verrouillages) ; les résultats arrivent aussi par le classement.
const FOLLOWED_TOURNAMENTS = 20

// « Mes pronostics » (/predictions) : par tournoi, filtrés par tournoi et statut (dans l'URL).
export default function MyPredictionsPage() {
  const { t } = useI18n()
  useDocumentTitle(t('predictions.title'))
  const [params, setParams] = useSearchParams()
  const { state, reload, refresh } = useAsyncResource((signal) => listPredictionHistory(signal), [])
  const data = state.status === 'success' ? state.data : null

  const pending = [...new Set((data ?? []).filter((entry) => entry.outcome === 'pending').map((entry) => entry.tournament_id))]
  const live = useLiveUpdates(
    ['leaderboard', ...pending.slice(0, FOLLOWED_TOURNAMENTS).map((id) => `tournament:${id}`)],
    HISTORY_EVENTS,
    refresh,
    // Pronostics des autres spectateurs : seuls les verrouillages (sans match précis) comptent ici.
    (event) => event.event !== 'predictions.updated' || event.data.match_id === undefined,
  )

  const { message, announce } = useAnnouncement()
  const seen = useRef<string | null>(null)
  useEffect(() => {
    if (!data) return
    const current = data.map((entry) => `${entry.id} ${historyStatus(entry)} ${entry.outcome} ${entry.points}`).join()
    if (seen.current !== null && seen.current !== current) announce(t('predictions.updated'))
    seen.current = current
  }, [data, announce, t])

  const names = new Map((data ?? []).map((entry) => [entry.tournament_id, entry.context.tournament_name]))
  const tournament = names.has(params.get('tournament') ?? '') ? (params.get('tournament') as string) : ''
  const status = PREDICTION_STATUSES.find((value) => value === params.get('status')) ?? ''
  const shown = (data ?? []).filter(
    (entry) => (!tournament || entry.tournament_id === tournament) && (!status || historyStatus(entry) === status),
  )
  const groups = new Map<string, PredictionHistory[]>()
  for (const entry of shown) groups.set(entry.tournament_id, [...(groups.get(entry.tournament_id) ?? []), entry])

  const update = (next: { tournament?: string; status?: string }) => {
    const query = { tournament: next.tournament ?? tournament, status: next.status ?? status }
    setParams(Object.fromEntries(Object.entries(query).filter(([, value]) => value)))
  }

  return (
    <div className="grid w-full max-w-5xl gap-6 self-start">
      <PageHero icon={Target02Icon} title={t('predictions.title')} description={t('predictions.description')}>
        <LiveBadge live={live} />
      </PageHero>
      <p role="status" className="sr-only">
        {message}
      </p>
      {state.status === 'loading' ? <StateMessage kind="loading">{t('predictions.loading')}</StateMessage> : null}
      {state.status === 'error' ? (
        <StateMessage
          kind="error"
          action={
            <Button variant="outline" size="sm" onClick={reload}>
              {t('common.retry')}
            </Button>
          }
        >
          {t(predictionErrorKey(state.error))}
        </StateMessage>
      ) : null}
      {data && data.length === 0 ? (
        <>
          <EmptyState icon={Target02Icon}>{t('predictions.empty')}</EmptyState>
          <Link to="/tournaments" className={buttonVariants({ className: 'justify-self-center' })}>
            {t('predictions.browse')}
          </Link>
        </>
      ) : null}
      {data && data.length > 0 ? (
        <>
          <div role="search" className="grid gap-3 rounded-2xl bg-card p-4 shadow-sm ring-1 ring-foreground/10 sm:grid-cols-2 sm:p-6">
            <div className="grid gap-1">
              <Label htmlFor="predictions-tournament">{t('predictions.tournamentLabel')}</Label>
              <NativeSelect id="predictions-tournament" value={tournament} onChange={(event) => update({ tournament: event.target.value })}>
                <option value="">{t('predictions.allTournaments')}</option>
                {[...names].map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="grid gap-1">
              <Label htmlFor="predictions-status">{t('predictions.statusLabel')}</Label>
              <NativeSelect id="predictions-status" value={status} onChange={(event) => update({ status: event.target.value })}>
                <option value="">{t('predictions.allStatuses')}</option>
                {PREDICTION_STATUSES.map((value) => (
                  <option key={value} value={value}>
                    {t(statusLabelKey(value))}
                  </option>
                ))}
              </NativeSelect>
            </div>
          </div>
          <p role="status" className="text-sm text-muted-foreground">
            {t('predictions.count', { count: shown.length })}
          </p>
          {shown.length === 0 ? <EmptyState icon={Target02Icon}>{t('predictions.emptyFiltered')}</EmptyState> : null}
          {[...groups].map(([id, entries]) => (
            <SectionCard key={id} id={`predictions-${id}`} icon={Target02Icon} title={names.get(id) ?? ''}>
              <ul className="grid gap-2">
                {entries.map((entry) => (
                  <li key={entry.id}>
                    <PredictionItem entry={entry} />
                  </li>
                ))}
              </ul>
              <div className="flex flex-wrap gap-2">
                <Link to={`/tournaments/${id}/pickem`} className={cn(buttonVariants({ variant: 'outline', size: 'sm' }))}>
                  {t('predictions.pickem.title')}
                </Link>
                <Link to={`/tournaments/${id}/leaderboard`} className={cn(buttonVariants({ variant: 'outline', size: 'sm' }))}>
                  {t('predictions.leaderboard.title')}
                </Link>
              </div>
            </SectionCard>
          ))}
        </>
      ) : null}
    </div>
  )
}
