import { Target02Icon } from '@hugeicons/core-free-icons'
import { useId, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Icon } from '@/components/ui/icon'
import type { Match } from '@/features/matches/types'
import { useStepPredictions } from '@/features/predictions/context'
import { formatScore, picksOf, seemsLocked } from '@/features/predictions/status'
import type { Prediction } from '@/features/predictions/types'
import { useI18n } from '@/i18n/context'
import { MatchPredictionPanel } from './MatchPredictionPanel'
import { OutcomeBadge } from './PredictionBadges'

interface MatchPredictionProps {
  match: Match
  number: number
  nameOf: (participantId: string) => string
}

function useMatchPrediction({ match, nameOf }: MatchPredictionProps) {
  const { t } = useI18n()
  const step = useStepPredictions()
  const mine = step?.mine.get(match.id)
  // Participants inconnus : rien à pronostiquer pour l'instant.
  if (!step || (match.participants.length < 2 && !mine)) return null
  const summary = (prediction: Prediction) =>
    t('predictions.match.mine', {
      picks: `${picksOf(prediction).map(nameOf).join(' · ')}${prediction.score ? ` · ${formatScore(prediction.score)}` : ''}`,
    })
  return { step, mine, locked: seemsLocked(match), summary: mine ? summary(mine) : null }
}

// Carte de match : rappel de mon pronostic et panneau dépliable.
export function MatchCardPrediction(props: MatchPredictionProps) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const panelId = useId()
  const prediction = useMatchPrediction(props)
  if (!prediction) return null
  const { match, number, nameOf } = props
  const { step, mine, locked, summary } = prediction
  return (
    <div className="grid gap-2 border-t pt-3">
      {summary && mine && !open ? (
        <p className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span className="min-w-0 break-words">{summary}</span>
          {mine.outcome !== 'pending' ? <OutcomeBadge outcome={mine.outcome} points={mine.points} /> : null}
        </p>
      ) : null}
      <Button
        variant="outline"
        size="sm"
        className="justify-self-start"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        aria-label={t(open ? 'predictions.match.hideOf' : locked ? 'predictions.match.viewOf' : 'predictions.match.showOf', { number })}
        onClick={() => setOpen((value) => !value)}
      >
        <Icon icon={Target02Icon} />
        {t(open ? 'predictions.match.hide' : locked ? 'predictions.match.view' : 'predictions.match.show')}
      </Button>
      {open ? (
        <div id={panelId}>
          <MatchPredictionPanel
            tournamentId={step.tournamentId}
            match={match}
            matchType={step.matchType}
            nameOf={nameOf}
            onChanged={step.refresh}
          />
        </div>
      ) : null}
    </div>
  )
}

// Tableau graphique : bouton sous le match, saisie dans une boîte de dialogue (focus piégé, Échap
// ferme, le focus revient au bouton).
export function BracketPrediction(props: MatchPredictionProps & { left: number; top: number; width: number }) {
  const { t } = useI18n()
  const prediction = useMatchPrediction(props)
  if (!prediction) return null
  const { match, number, nameOf, left, top, width } = props
  const { step, locked, summary } = prediction
  const action = t(locked ? 'predictions.match.viewOf' : 'predictions.match.showOf', { number })
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button
          variant={summary ? 'secondary' : 'outline'}
          size="xs"
          className="absolute justify-start"
          style={{ left, top, width }}
          aria-label={summary ? `${action} · ${summary}` : action}
        >
          <Icon icon={Target02Icon} />
          <span className="truncate">{summary ?? t(locked ? 'predictions.match.view' : 'predictions.match.show')}</span>
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogTitle>{t('predictions.match.dialogTitle', { number })}</DialogTitle>
        <DialogDescription>{t('predictions.match.hint')}</DialogDescription>
        <MatchPredictionPanel
          tournamentId={step.tournamentId}
          match={match}
          matchType={step.matchType}
          nameOf={nameOf}
          onChanged={step.refresh}
        />
        <DialogClose asChild>
          <Button variant="outline" className="justify-self-end">
            {t('predictions.match.close')}
          </Button>
        </DialogClose>
      </DialogContent>
    </Dialog>
  )
}
