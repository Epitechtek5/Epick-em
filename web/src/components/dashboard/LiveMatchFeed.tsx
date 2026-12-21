import { CheckmarkCircle02Icon, Clock01Icon, HierarchyIcon, LiveStreaming01Icon } from '@hugeicons/core-free-icons'
import type { IconSvgElement } from '@hugeicons/react'

import { MatchStatusBadge, ResultBadge } from '@/components/matches/MatchBadges'
import { Button } from '@/components/ui/button'
import { Icon } from '@/components/ui/icon'
import type { DashboardMatches, DashboardStep } from '@/features/dashboard/types'
import { isBye, orderedParticipants } from '@/features/matches/organize'
import type { Match, MatchParticipant } from '@/features/matches/types'
import { formatDateTime, formatPoints } from '@/features/tournaments/format'
import type { Identity } from '@/hooks/use-participant-identities'
import { useI18n, type MessageKey } from '@/i18n/context'
import { cn } from '@/lib/utils'

type Section = keyof DashboardMatches

const SECTIONS: Array<{ key: Section; title: MessageKey; empty: MessageKey; icon: IconSvgElement }> = [
  { key: 'current', title: 'liveDashboard.feed.current', empty: 'liveDashboard.feed.noCurrent', icon: LiveStreaming01Icon },
  { key: 'upcoming', title: 'liveDashboard.feed.upcoming', empty: 'liveDashboard.feed.noUpcoming', icon: Clock01Icon },
  { key: 'finished', title: 'liveDashboard.feed.finished', empty: 'liveDashboard.feed.noFinished', icon: CheckmarkCircle02Icon },
]

// Score montré dans le fil : manches gagnées d'une série, sinon points du match une fois saisis.
function scoreOf(match: Match, participant: MatchParticipant, lang: string): string | null {
  if (match.best_of > 1 && participant.games_won != null) return String(participant.games_won)
  return participant.rank !== null || participant.result !== null || participant.points !== 0 ? formatPoints(lang, participant.points) : null
}

export interface FeedContext {
  steps: ReadonlyMap<string, DashboardStep>
  numbers: ReadonlyMap<string, number>
  identity: (participantId: string) => Identity
}

function FeedMatch({
  match,
  context,
  projection,
  onFollow,
}: {
  match: Match
  context: FeedContext
  projection: boolean
  onFollow: (match: Match) => void
}) {
  const { t, lang } = useI18n()
  const step = context.steps.get(match.step_id)
  const number = context.numbers.get(match.id) ?? 0
  const titleId = `feed-${match.id}`
  const participants = orderedParticipants(match)
  return (
    <li>
      <article
        aria-labelledby={titleId}
        className={cn(
          'grid gap-2 rounded-xl bg-background/70 p-3 ring-1 ring-foreground/10 dark:bg-input/20',
          match.status === 'ongoing' && 'ring-2 ring-violet-500/50',
          projection && 'gap-3 p-4',
        )}
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <h4 id={titleId} className={cn('font-semibold', projection && 'text-lg')}>
            {step ? `${t('liveDashboard.feed.step', { position: step.position })} · ` : null}
            {t('matches.number', { number })}
          </h4>
          <MatchStatusBadge status={match.status} className={cn(projection && 'text-sm')} />
        </div>
        <p className={cn('flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground', projection && 'text-sm')}>
          <span>{match.round === null ? t('matches.noRound') : t('matches.roundNumber', { round: match.round })}</span>
          {match.best_of > 1 ? <span>BO{match.best_of}</span> : null}
          {match.status === 'scheduled' ? (
            match.scheduled_at ? (
              <time dateTime={match.scheduled_at}>{formatDateTime(lang, match.scheduled_at)}</time>
            ) : (
              <span>{t('liveDashboard.feed.notScheduled')}</span>
            )
          ) : null}
          {isBye(match) ? <span>{t('matches.bye')}</span> : null}
        </p>
        {participants.length === 0 ? (
          <p className="text-sm text-muted-foreground italic">{t('liveDashboard.feed.tbd')}</p>
        ) : (
          <ul className={cn('grid gap-1', projection ? 'text-lg' : 'text-sm')} aria-label={t('matches.participantsOf', { number })}>
            {participants.map((participant) => {
              const score = scoreOf(match, participant, lang)
              return (
                <li
                  key={participant.participant_id}
                  className={cn('flex min-w-0 items-center gap-2', participant.result === 'win' && 'font-semibold')}
                >
                  <span className="min-w-0 flex-1 truncate">{context.identity(participant.participant_id).name}</span>
                  {score !== null ? (
                    <span className={cn('shrink-0 font-mono tabular-nums', projection ? 'text-xl font-bold' : 'text-base font-semibold')}>
                      <span className="sr-only">{t('liveDashboard.feed.score')} </span>
                      {score}
                    </span>
                  ) : null}
                  {participant.result ? <ResultBadge result={participant.result} className="shrink-0" /> : null}
                </li>
              )
            })}
          </ul>
        )}
        {step ? (
          <Button
            variant="ghost"
            size="sm"
            className="justify-self-start"
            aria-labelledby={`${titleId}-action ${titleId}`}
            onClick={() => onFollow(match)}
          >
            <Icon icon={HierarchyIcon} />
            <span id={`${titleId}-action`}>{t('liveDashboard.feed.follow')}</span>
          </Button>
        ) : null}
      </article>
    </li>
  )
}

// Fil du direct : matchs en cours, prochains matchs et derniers résultats, tels que l'instantané
// les ordonne. Chaque carte garde sa clé (identifiant du match) : une relecture ne déplace pas le
// focus. « Voir dans le tableau » mène au match dans la vue de son étape.
export function LiveMatchFeed({
  matches,
  context,
  projection,
  onFollow,
}: {
  matches: DashboardMatches
  context: FeedContext
  projection: boolean
  onFollow: (match: Match) => void
}) {
  const { t } = useI18n()
  return (
    <div className={cn('grid gap-4', projection ? 'lg:grid-cols-3' : 'md:grid-cols-2 xl:grid-cols-3')}>
      {SECTIONS.map((section) => {
        const list = matches[section.key]
        const id = `live-feed-${section.key}`
        return (
          <section key={section.key} aria-labelledby={id} className="grid content-start gap-3">
            <h3 id={id} className={cn('flex items-center gap-2 font-semibold', projection ? 'text-xl' : 'text-base')}>
              <Icon icon={section.icon} size={projection ? 24 : 18} className="text-primary" />
              {t(section.title)}
              <span className="rounded-full bg-muted px-2 text-xs font-medium text-muted-foreground tabular-nums">
                <span className="sr-only">{t('liveDashboard.feed.count')} </span>
                {list.length}
              </span>
            </h3>
            {list.length === 0 ? (
              <p className="rounded-xl border border-dashed px-3 py-4 text-sm text-muted-foreground">{t(section.empty)}</p>
            ) : (
              <ul className="grid gap-2">
                {list.map((match) => (
                  <FeedMatch key={match.id} match={match} context={context} projection={projection} onFollow={onFollow} />
                ))}
              </ul>
            )}
          </section>
        )
      })}
    </div>
  )
}
