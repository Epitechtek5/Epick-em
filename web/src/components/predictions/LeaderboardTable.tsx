import { Avatar } from '@/components/common/page-blocks'
import type { LeaderboardRow } from '@/features/predictions/types'
import { formatPoints } from '@/features/tournaments/format'
import { useI18n } from '@/i18n/context'
import { useAuth } from '@/lib/auth/auth-context'
import { cn } from '@/lib/utils'

// Classement tel que renvoyé par le serveur (rangs compris). La ligne du compte connecté est
// signalée en texte et par aria-current, pas seulement par sa teinte.
export function LeaderboardTable({
  rows,
  caption,
  compact = false,
  large = false,
}: {
  rows: readonly LeaderboardRow[]
  caption: string
  compact?: boolean
  // Texte agrandi pour un écran projeté.
  large?: boolean
}) {
  const { t, lang } = useI18n()
  const { userId } = useAuth()
  const number = new Intl.NumberFormat(lang)
  return (
    <div
      role="group"
      aria-label={caption}
      tabIndex={0}
      className="overflow-x-auto rounded-xl ring-1 ring-foreground/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      <table className={cn('w-full text-left', large ? 'text-lg' : 'text-sm')}>
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b bg-muted/60">
            <th scope="col" className="px-4 py-2.5 font-medium">{t('predictions.leaderboard.rank')}</th>
            <th scope="col" className="px-4 py-2.5 font-medium">{t('predictions.leaderboard.user')}</th>
            {compact ? null : (
              <>
                <th scope="col" className="px-4 py-2.5 text-right font-medium">{t('predictions.leaderboard.correct')}</th>
                <th scope="col" className="px-4 py-2.5 text-right font-medium">{t('predictions.leaderboard.resolved')}</th>
              </>
            )}
            <th scope="col" className="px-4 py-2.5 text-right font-medium">{t('predictions.leaderboard.pointsLabel')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const mine = row.user_id === userId
            const name = row.username ?? t('predictions.unknownUser')
            return (
              <tr
                key={row.user_id}
                aria-current={mine ? 'true' : undefined}
                className={cn('border-b last:border-0', mine && 'bg-primary/10 font-semibold dark:bg-primary/25')}
              >
                <td className="px-4 py-2.5 font-mono tabular-nums">{number.format(row.rank)}</td>
                <th scope="row" className="px-4 py-2.5 font-medium">
                  <span className="flex min-w-0 items-center gap-2">
                    <Avatar name={name} className="size-7" />
                    <span className="min-w-0 break-words">
                      {name}
                      {mine ? ` (${t('predictions.leaderboard.you')})` : null}
                    </span>
                  </span>
                </th>
                {compact ? null : (
                  <>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">{number.format(row.correct)}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">{number.format(row.resolved)}</td>
                  </>
                )}
                <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums">{formatPoints(lang, row.points)}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
