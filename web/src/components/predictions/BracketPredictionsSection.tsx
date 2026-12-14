import { ArrowRight01Icon, Tree06Icon } from '@hugeicons/core-free-icons'
import { Link } from 'react-router'

import { SectionCard } from '@/components/common/page-blocks'
import { StateMessage } from '@/components/games/StateMessage'
import { Button, buttonVariants } from '@/components/ui/button'
import { Icon } from '@/components/ui/icon'
import { listBracketPredictions } from '@/features/predictions/api'
import { predictionErrorKey } from '@/features/predictions/errors'
import { PICKEM_EVENTS } from '@/features/predictions/events'
import { formatDateTime, formatPoints } from '@/features/tournaments/format'
import { useAsyncResource } from '@/hooks/use-async-resource'
import { useLiveUpdates } from '@/hooks/use-live-updates'
import { useI18n } from '@/i18n/context'
import { ApiError } from '@/lib/api/http'
import { StatusBadge } from './PredictionBadges'

// Phases à pronostiquer en tableau complet (modes `bracket` et `combined`) : progression,
// échéance et lien vers le tableau. Rien n'est affiché si le tournoi n'en propose pas.
export function BracketPredictionsSection({ tournamentId, version }: { tournamentId: string; version: number }) {
  const { t, lang } = useI18n()
  const { state, reload, refresh } = useAsyncResource((signal) => listBracketPredictions(tournamentId, signal), [tournamentId, version])
  useLiveUpdates(`tournament:${tournamentId}`, PICKEM_EVENTS, refresh)
  // Tournoi introuvable (affiché par la page) ou serveur sans tableaux : rien à proposer.
  if (state.status === 'loading' || (state.status === 'error' && state.error instanceof ApiError && state.error.status === 404)) return null
  if (state.status === 'error') {
    return (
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
    )
  }
  const brackets = [...state.data].sort((a, b) => a.step_position - b.step_position)
  if (brackets.length === 0) return null

  return (
    <SectionCard id="bracket-predictions-title" icon={Tree06Icon} title={t('predictions.bracket.listTitle')} subtitle={t('predictions.bracket.listHint')}>
      <ul className="grid gap-3 sm:grid-cols-2">
        {brackets.map((bracket) => {
          const title = t('predictions.bracket.titleOf', { position: bracket.step_position })
          const possible = bracket.rounds.reduce((sum, round) => sum + round.points, 0)
          return (
            <li key={bracket.step_id} className="grid content-start gap-2 rounded-xl bg-background/60 p-4 ring-1 ring-foreground/10 dark:bg-input/20">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <h3 className="font-semibold">{title}</h3>
                {bracket.locked ? (
                  <StatusBadge status="locked" />
                ) : (
                  <StatusBadge
                    status="open"
                    label={bracket.locks_at ? t('predictions.bracket.closes', { date: formatDateTime(lang, bracket.locks_at) }) : undefined}
                  />
                )}
              </div>
              <p className="text-sm text-muted-foreground">
                {t('predictions.bracket.picked', { picked: bracket.picked, total: bracket.total })}
                {possible > 0 ? ` · ${t('predictions.bracket.upTo', { points: formatPoints(lang, possible) })}` : null}
              </p>
              <Link
                to={`/tournaments/${tournamentId}/steps/${bracket.step_id}/bracket-prediction`}
                className={buttonVariants({ variant: bracket.locked ? 'outline' : 'default', size: 'sm', className: 'justify-self-start' })}
                aria-label={t(bracket.locked ? 'predictions.bracket.viewOf' : 'predictions.bracket.fillOf', { position: bracket.step_position })}
              >
                {t(bracket.locked ? 'predictions.bracket.view' : bracket.picked > 0 ? 'predictions.bracket.edit' : 'predictions.bracket.fill')}
                <Icon icon={ArrowRight01Icon} />
              </Link>
            </li>
          )
        })}
      </ul>
    </SectionCard>
  )
}
