import type { MatchPredictions } from '@/features/predictions/types'
import { useI18n } from '@/i18n/context'
import { ShareList } from './ShareList'

// Répartition des pronostics des spectateurs, visible après le verrouillage : vainqueur choisi
// (duel) ou première place (mêlée générale).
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
  const { t } = useI18n()
  const ids = [...new Set([...participants, ...Object.keys(summary.distribution)])]
  const entries = ids.map((id) => ({ key: id, name: nameOf(id), count: summary.distribution[id] ?? 0 })).sort((a, b) => b.count - a.count)
  const label = t(ffa ? 'predictions.match.communityFfa' : 'predictions.match.community')
  return (
    <div className="grid gap-2 border-t pt-3">
      <p className="font-semibold">{label}</p>
      <p className="text-sm text-muted-foreground">{t('predictions.match.votes', { count: summary.count })}</p>
      {summary.count > 0 ? <ShareList label={label} entries={entries} total={summary.count} /> : null}
    </div>
  )
}
