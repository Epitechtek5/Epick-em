import { ChartHistogramIcon } from '@hugeicons/core-free-icons'

import { EmptyState, SectionCard } from '@/components/common/page-blocks'
import { MatchStatusBadge } from '@/components/matches/MatchBadges'
import { ShareList } from '@/components/predictions/ShareList'
import { useLiveDashboard } from '@/features/dashboard/context'
import { isBye, orderedParticipants } from '@/features/matches/organize'
import { useI18n } from '@/i18n/context'
import { cn } from '@/lib/utils'
import type { FeedContext } from './LiveMatchFeed'

// Répartition des pronostics des matchs du fil, une fois verrouillés. Les autres ne sont que
// comptés : rien ne laisse deviner les choix avant la fermeture.
export function AudienceSplits({ context }: { context: FeedContext }) {
  const { t } = useI18n()
  const dashboard = useLiveDashboard()
  if (!dashboard) return null
  const { snapshot, projection } = dashboard
  const splits = new Map(snapshot.pick_splits.map((split) => [split.match_id, split]))
  const { current, upcoming, finished } = snapshot.matches
  const shown = [...current, ...upcoming, ...finished].flatMap((match) => {
    const split = splits.get(match.id)
    return split && !isBye(match) ? [{ match, split }] : []
  })
  const all = snapshot.steps.flatMap((step) => step.matches)
  const hidden = all.filter((match) => (match.status === 'scheduled' || match.status === 'ongoing') && !splits.has(match.id)).length
  const cancelled = all.filter((match) => match.status === 'cancelled').length

  return (
    <SectionCard
      id="live-splits-title"
      icon={ChartHistogramIcon}
      title={t('liveDashboard.audience.splitsTitle')}
      subtitle={t('liveDashboard.audience.splitsHint')}
    >
      {hidden > 0 || cancelled > 0 ? (
        <div className={cn('grid gap-1 text-muted-foreground', projection ? 'text-lg' : 'text-sm')}>
          {hidden > 0 ? <p>{t('liveDashboard.audience.splitsHidden', { count: hidden })}</p> : null}
          {cancelled > 0 ? <p>{t('liveDashboard.audience.splitsVoid', { count: cancelled })}</p> : null}
        </div>
      ) : null}
      {shown.length === 0 ? (
        <EmptyState icon={ChartHistogramIcon}>{t('liveDashboard.audience.noSplits')}</EmptyState>
      ) : (
        <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {shown.map(({ match, split }) => {
            const step = context.steps.get(match.step_id)
            const id = `split-${match.id}`
            const label = t(step?.match_type === 'ffa' ? 'predictions.match.communityFfa' : 'predictions.match.community')
            const ids = new Set([...orderedParticipants(match).map((participant) => participant.participant_id), ...Object.keys(split.distribution)])
            const entries = [...ids]
              .map((key) => ({ key, name: context.identity(key).name, count: split.distribution[key] ?? 0 }))
              .sort((a, b) => b.count - a.count)
            return (
              <li key={match.id} className="min-w-0">
                <article aria-labelledby={id} className="grid h-full grid-cols-1 content-start gap-2 rounded-xl bg-background/70 p-3 ring-1 ring-foreground/10 dark:bg-input/20">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <h3 id={id} className={cn('font-semibold', projection && 'text-lg')}>
                      {step ? `${t('liveDashboard.feed.step', { position: step.position })} · ` : null}
                      {t('matches.number', { number: context.numbers.get(match.id) ?? 0 })}
                    </h3>
                    <MatchStatusBadge status={match.status} className={cn(projection && 'text-sm')} />
                  </div>
                  <p className={cn('text-muted-foreground', projection ? 'text-base' : 'text-sm')}>
                    {split.count > 0 ? t('predictions.match.votes', { count: split.count }) : t('liveDashboard.audience.noPicks')}
                  </p>
                  {split.count > 0 ? <ShareList label={label} entries={entries} total={split.count} large={projection} /> : null}
                </article>
              </li>
            )
          })}
        </ul>
      )}
    </SectionCard>
  )
}
