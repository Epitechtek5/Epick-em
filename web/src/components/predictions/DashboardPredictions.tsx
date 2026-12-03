import { Link } from 'react-router'

import { StateMessage } from '@/components/games/StateMessage'
import { Button, buttonVariants } from '@/components/ui/button'
import { getLeaderboard, listPredictionHistory } from '@/features/predictions/api'
import { predictionErrorKey } from '@/features/predictions/errors'
import { HISTORY_EVENTS, LEADERBOARD_EVENTS } from '@/features/predictions/events'
import { useAsyncResource } from '@/hooks/use-async-resource'
import { useLiveUpdates } from '@/hooks/use-live-updates'
import { useI18n } from '@/i18n/context'
import { cn } from '@/lib/utils'
import { LeaderboardTable } from './LeaderboardTable'
import { PredictionItem } from './PredictionItem'

const SHOWN = 5

function Failure({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const { t } = useI18n()
  return (
    <StateMessage
      kind="error"
      action={
        <Button variant="outline" size="sm" onClick={onRetry}>
          {t('common.retry')}
        </Button>
      }
    >
      {t(predictionErrorKey(error))}
    </StateMessage>
  )
}

// Bloc « mes pronostics » du tableau de bord : les plus récents.
export function DashboardPredictions() {
  const { t } = useI18n()
  const { state, reload, refresh } = useAsyncResource((signal) => listPredictionHistory(signal), [])
  // Les verrouillages sans changement de points ne sont publiés que sur le canal du tournoi.
  const pending =
    state.status === 'success'
      ? [...new Set(state.data.slice(0, SHOWN).filter((entry) => entry.outcome === 'pending').map((entry) => entry.tournament_id))]
      : []
  useLiveUpdates(
    ['leaderboard', ...pending.map((id) => `tournament:${id}`)],
    HISTORY_EVENTS,
    refresh,
    // Pronostics des autres spectateurs : seuls les verrouillages (sans match précis) comptent ici.
    (event) => event.event !== 'predictions.updated' || event.data.match_id === undefined,
  )
  if (state.status === 'loading') return <StateMessage kind="loading">{t('predictions.loading')}</StateMessage>
  if (state.status === 'error') return <Failure error={state.error} onRetry={reload} />
  if (state.data.length === 0) {
    return (
      <div className="grid justify-items-start gap-3">
        <p className="text-sm text-muted-foreground">{t('home.predictions.empty')}</p>
        <Link to="/tournaments" className={cn(buttonVariants({ variant: 'outline' }))}>
          {t('predictions.browse')}
        </Link>
      </div>
    )
  }
  return (
    <div className="grid content-start gap-3">
      <ul className="grid gap-2">
        {state.data.slice(0, SHOWN).map((entry) => (
          <li key={entry.id}>
            <PredictionItem entry={entry} showTournament />
          </li>
        ))}
      </ul>
      <Link to="/predictions" className={cn(buttonVariants({ variant: 'outline', className: 'justify-self-start' }))}>
        {t('predictions.viewAll')}
      </Link>
    </div>
  )
}

// Bloc « classement général » du tableau de bord : le haut du classement.
export function DashboardLeaderboard() {
  const { t } = useI18n()
  const { state, reload, refresh } = useAsyncResource((signal) => getLeaderboard(null, { size: SHOWN }, signal), [])
  useLiveUpdates('leaderboard', LEADERBOARD_EVENTS, refresh)
  if (state.status === 'loading') return <StateMessage kind="loading">{t('predictions.leaderboard.loading')}</StateMessage>
  if (state.status === 'error') return <Failure error={state.error} onRetry={reload} />
  if (state.data.rows.length === 0) return <p className="text-sm text-muted-foreground">{t('home.leaderboard.empty')}</p>
  return (
    <div className="grid content-start gap-3">
      <LeaderboardTable rows={state.data.rows} caption={t('home.leaderboard.title')} compact />
      <Link to="/leaderboard" className={cn(buttonVariants({ variant: 'outline', className: 'justify-self-start' }))}>
        {t('predictions.leaderboard.viewAll')}
      </Link>
    </div>
  )
}
