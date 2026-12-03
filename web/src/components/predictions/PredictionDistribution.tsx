import type { MatchPredictions } from '@/features/predictions/types'
import { useI18n } from '@/i18n/context'

// Répartition des pronostics des spectateurs, visible après le verrouillage : vainqueur choisi
// (duel) ou première place (mêlée générale). Le pourcentage est écrit, la barre est décorative.
export function PredictionDistribution({
  summary,
  participants,
  ffa,
  nameOf,
}: {
  summary: MatchPredictions
  participants: readonly string[]
  ffa: boolean
  nameOf: (id: string) => string
}) {
  const { t, lang } = useI18n()
  const percent = new Intl.NumberFormat(lang, { style: 'percent' })
  const ids = [...new Set([...participants, ...Object.keys(summary.distribution)])]
  const votes = (id: string) => summary.distribution[id] ?? 0
  const label = t(ffa ? 'predictions.match.communityFfa' : 'predictions.match.community')
  return (
    <div className="grid gap-2 border-t pt-3">
      <p className="font-semibold">{label}</p>
      <p className="text-sm text-muted-foreground">{t('predictions.match.votes', { count: summary.count })}</p>
      {summary.count > 0 ? (
        <ul aria-label={label} className="grid gap-2 text-sm">
          {ids
            .sort((a, b) => votes(b) - votes(a))
            .map((id) => {
              const share = votes(id) / summary.count
              return (
                <li key={id} className="grid gap-1">
                  <span className="flex justify-between gap-3">
                    <span className="min-w-0 truncate">{nameOf(id)}</span>
                    <span className="shrink-0 font-semibold tabular-nums">
                      {t('predictions.match.share', { count: votes(id), percent: percent.format(share) })}
                    </span>
                  </span>
                  <span aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-muted">
                    <span className="block h-full rounded-full bg-primary" style={{ width: `${Math.min(100, share * 100)}%` }} />
                  </span>
                </li>
              )
            })}
        </ul>
      ) : null}
    </div>
  )
}
