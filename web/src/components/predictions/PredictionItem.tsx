import { Link } from 'react-router'

import { matchesPath } from '@/features/matches/organize'
import { formatScore, historyStatus, picksOf } from '@/features/predictions/status'
import type { PredictionHistory } from '@/features/predictions/types'
import { formatDateTime } from '@/features/tournaments/format'
import { useI18n } from '@/i18n/context'
import { OutcomeBadge, StatusBadge } from './PredictionBadges'

// Un de mes pronostics : match (lien), choix, date et état ou résultat.
export function PredictionItem({ entry, showTournament = false }: { entry: PredictionHistory; showTournament?: boolean }) {
  const { t, lang } = useI18n()
  const { context } = entry
  const status = historyStatus(entry)
  const title = context.match_number === null ? t('matches.detail') : t('matches.number', { number: context.match_number })
  const picks = picksOf(entry)
    .map((id) => context.names[id] ?? t('matches.unknownParticipant'))
    .join(' · ')
  return (
    <article className="grid gap-1.5 rounded-xl bg-background/60 p-3 text-sm ring-1 ring-foreground/10 dark:bg-input/20">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-semibold">
          {context.step_id ? (
            <Link
              to={`${matchesPath(entry.tournament_id, context.step_id)}/${entry.match_id}`}
              className="text-primary underline underline-offset-4 dark:text-violet-300"
            >
              {showTournament ? `${context.tournament_name} · ${title}` : title}
            </Link>
          ) : showTournament ? (
            `${context.tournament_name} · ${t('predictions.unknownMatch')}`
          ) : (
            t('predictions.unknownMatch')
          )}
        </p>
        {status === 'resolved' ? <OutcomeBadge outcome={entry.outcome} points={entry.points} /> : <StatusBadge status={status} />}
      </div>
      <p className="break-words">
        {picks}
        {entry.score ? ` · ${formatScore(entry.score)}` : null}
      </p>
      {context.scheduled_at ? (
        <p className="text-muted-foreground">
          <span className="sr-only">{t('matches.scheduledAt')}{t('common.colon')} </span>
          <time dateTime={context.scheduled_at}>{formatDateTime(lang, context.scheduled_at)}</time>
        </p>
      ) : null}
    </article>
  )
}
