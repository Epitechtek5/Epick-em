import { HelpCircleIcon, Target02Icon, TransactionHistoryIcon } from '@hugeicons/core-free-icons'
import { useState } from 'react'
import { Link } from 'react-router'

import { EmptyState, SectionCard } from '@/components/common/page-blocks'
import { PredictionBadge } from '@/components/predictions/PredictionBadges'
import { Button } from '@/components/ui/button'
import { Icon } from '@/components/ui/icon'
import { outcomeLabelKey } from '@/features/predictions/labels'
import type { LedgerReason, ScoreChange } from '@/features/spectators/types'
import { formatDateTime, formatPoints } from '@/features/tournaments/format'
import { useI18n, type MessageKey } from '@/i18n/context'
import { cn } from '@/lib/utils'

const PAGE = 30

const REASONS: Record<LedgerReason, { label: MessageKey; tone: string }> = {
  result: {
    label: 'spectators.history.reasons.result',
    tone: 'bg-sky-50 text-sky-800 ring-sky-600/30 dark:bg-sky-500/15 dark:text-sky-200 dark:ring-sky-400/30',
  },
  correction: {
    label: 'spectators.history.reasons.correction',
    tone: 'bg-amber-50 text-amber-900 ring-amber-600/30 dark:bg-amber-500/15 dark:text-amber-100 dark:ring-amber-400/30',
  },
  cancelled: {
    label: 'spectators.history.reasons.cancelled',
    tone: 'bg-muted text-foreground/80 ring-foreground/15',
  },
}

// Ce que l'historique sait du sujet d'un changement : lien vers le match ou la question et libellé.
export interface SubjectInfo {
  label: string
  href: string | null
}

// Historique de mes points, du plus récent au plus ancien : sujet (lien vers le match ou la
// question), raison (résultat, correction, annulation), issue et points avant/après, écart et
// révision. « Afficher plus » ajoute des lignes sans déplacer le focus.
export function ScoreHistorySection({
  entries,
  subjectOf,
  tournamentName,
  showTournament,
}: {
  entries: readonly ScoreChange[]
  subjectOf: (entry: ScoreChange) => SubjectInfo
  tournamentName: (tournamentId: string) => string
  showTournament: boolean
}) {
  const { t, lang } = useI18n()
  const [shown, setShown] = useState(PAGE)
  const visible = entries.slice(0, shown)
  const signed = (value: number) => `${value > 0 ? '+' : ''}${formatPoints(lang, value)}`

  return (
    <SectionCard
      id="score-history-title"
      icon={TransactionHistoryIcon}
      title={t('spectators.history.title')}
      subtitle={t('spectators.history.description')}
      className="scroll-mt-24"
    >
      {entries.length === 0 ? <EmptyState icon={TransactionHistoryIcon}>{t('spectators.history.empty')}</EmptyState> : null}
      {entries.length > 0 ? (
        <ol aria-label={t('spectators.history.title')} className="grid gap-2">
          {visible.map((entry) => {
            const subject = subjectOf(entry)
            const delta = entry.new_points - entry.old_points
            const reason = REASONS[entry.reason]
            return (
              <li
                key={entry.id}
                className={cn(
                  'grid gap-2 rounded-xl bg-background/60 p-3 text-sm ring-1 ring-foreground/10 sm:grid-cols-[auto_1fr_auto] sm:items-center dark:bg-input/20',
                  entry.reason === 'correction' && 'ring-amber-600/40 dark:ring-amber-400/40',
                )}
              >
                <span aria-hidden="true" className="hidden size-9 place-items-center rounded-lg bg-muted text-foreground/70 sm:grid">
                  <Icon icon={entry.source === 'prediction' ? Target02Icon : HelpCircleIcon} size={18} />
                </span>
                <div className="grid min-w-0 gap-1">
                  <p className="flex flex-wrap items-center gap-2 font-semibold">
                    {subject.href ? (
                      <Link to={subject.href} className="break-words text-primary underline underline-offset-4 dark:text-violet-300">
                        {subject.label}
                      </Link>
                    ) : (
                      <span className="break-words">{subject.label}</span>
                    )}
                    <PredictionBadge icon={TransactionHistoryIcon} tone={reason.tone}>
                      {t(reason.label)}
                    </PredictionBadge>
                  </p>
                  <p className="wrap-anywhere text-muted-foreground">
                    {showTournament ? `${tournamentName(entry.tournament_id)} · ` : null}
                    <time dateTime={entry.created_at}>{formatDateTime(lang, entry.created_at)}</time>
                    {entry.revision ? ` · ${t('spectators.history.revision', { revision: entry.revision })}` : null}
                  </p>
                  <p>
                    {t('spectators.history.change', {
                      from: t(outcomeLabelKey(entry.old_outcome)),
                      to: t(outcomeLabelKey(entry.new_outcome)),
                      old: formatPoints(lang, entry.old_points),
                      new: formatPoints(lang, entry.new_points),
                    })}
                  </p>
                </div>
                <p
                  className={cn(
                    'font-mono text-base font-semibold tabular-nums sm:text-right',
                    delta < 0 ? 'text-destructive' : delta > 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-muted-foreground',
                  )}
                >
                  <span className="sr-only">{t('spectators.history.delta')}</span> {t('predictions.points', { points: signed(delta) })}
                </p>
              </li>
            )
          })}
        </ol>
      ) : null}
      {entries.length > shown ? (
        <Button variant="outline" className="justify-self-center" onClick={() => setShown((count) => count + PAGE)}>
          {t('spectators.history.more', { count: entries.length - shown })}
        </Button>
      ) : null}
    </SectionCard>
  )
}
