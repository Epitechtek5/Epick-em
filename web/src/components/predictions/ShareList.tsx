import { useI18n } from '@/i18n/context'
import { cn } from '@/lib/utils'

export interface ShareEntry {
  key: string
  name: string
  count: number
}

// Barres d'une répartition. Nom, nombre et pourcentage sont écrits : ils sont l'équivalent textuel
// du graphique, la barre est décorative.
export function ShareList({ label, entries, total, large = false }: { label: string; entries: readonly ShareEntry[]; total: number; large?: boolean }) {
  const { t, lang } = useI18n()
  const percent = new Intl.NumberFormat(lang, { style: 'percent' })
  return (
    <ul aria-label={label} className={cn('grid grid-cols-1 gap-2', large ? 'text-lg' : 'text-sm')}>
      {entries.map(({ key, name, count }) => {
        const share = total > 0 ? count / total : 0
        return (
          <li key={key} className="grid grid-cols-1 gap-1">
            <span className="flex justify-between gap-3">
              <span className="min-w-0 truncate">{name}</span>
              <span className="shrink-0 font-semibold tabular-nums">
                {t('predictions.match.share', { count, percent: percent.format(share) })}
              </span>
            </span>
            <span aria-hidden="true" className={cn('overflow-hidden rounded-full bg-muted', large ? 'h-3' : 'h-2')}>
              <span className="block h-full rounded-full bg-primary dark:bg-violet-400" style={{ width: `${Math.min(100, share * 100)}%` }} />
            </span>
          </li>
        )
      })}
    </ul>
  )
}
