import { useEffect, useId, useRef, useState, type FormEvent } from 'react'

import { ConfirmDeleteDialog } from '@/components/common/ConfirmDeleteDialog'
import { StateMessage } from '@/components/games/StateMessage'
import { Button } from '@/components/ui/button'
import type { Match } from '@/features/matches/types'
import { deletePrediction, getMatchPredictions, getMyPrediction, savePrediction } from '@/features/predictions/api'
import { isLocked, predictionErrorKey } from '@/features/predictions/errors'
import { PREDICTION_EVENTS } from '@/features/predictions/events'
import { outcomeLabelKey } from '@/features/predictions/labels'
import { formatScore, picksOf } from '@/features/predictions/status'
import type { MatchPrediction, PredictionInput } from '@/features/predictions/types'
import type { MatchType } from '@/features/steps/types'
import { formatDateTime, formatPoints } from '@/features/tournaments/format'
import { useAnnouncement } from '@/hooks/use-announcement'
import { useAsyncResource } from '@/hooks/use-async-resource'
import { useCountdown } from '@/hooks/use-countdown'
import { useLiveUpdates } from '@/hooks/use-live-updates'
import { useI18n, type MessageKey } from '@/i18n/context'
import { cn } from '@/lib/utils'
import { OutcomeBadge, StatusBadge } from './PredictionBadges'
import { PredictionDistribution } from './PredictionDistribution'
import { RankingEditor } from './RankingEditor'

interface Draft {
  winner: string
  ranking: string[]
  // Manches du perdant ; null : vainqueur seulement.
  loserGames: number | null
}

const draftOf = (mine: MatchPrediction | null): Draft => ({
  winner: mine?.winner_id ?? '',
  ranking: mine?.ranking ?? [],
  loserGames: mine?.score?.loser_games ?? null,
})

// Barème par défaut du serveur, pour un serveur qui ne renvoie pas le réglage effectif du match.
const WINNER_POINTS = 10
const EXACT_SCORE_BONUS = 5

const CHOICE =
  'flex min-h-10 min-w-0 cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm ring-1 ring-foreground/15 has-checked:bg-primary/5 has-checked:ring-2 has-checked:ring-primary has-focus-visible:ring-3 has-focus-visible:ring-ring/50 has-disabled:cursor-not-allowed has-disabled:opacity-60'

// Pronostic d'un match : saisie jusqu'au verrouillage (décidé par le serveur seul), puis état,
// points gagnés et répartition des pronostics des spectateurs. Identique pour un tournoi importé.
export function MatchPredictionPanel({
  tournamentId,
  match,
  matchType,
  nameOf,
  onChanged,
}: {
  tournamentId: string
  match: Match
  matchType: MatchType
  nameOf: (participantId: string) => string
  onChanged?: () => void
}) {
  const { t, lang } = useI18n()
  const prefix = useId()
  const { state, reload, refresh } = useAsyncResource(
    async (signal) => {
      const [mine, summary] = await Promise.all([
        getMyPrediction(tournamentId, match.id, signal),
        getMatchPredictions(tournamentId, match.id, signal),
      ])
      return { mine, summary }
    },
    // Un changement du match (lancement, résultat, horaire) peut verrouiller ou trancher.
    [tournamentId, match.id],
  )
  const data = state.status === 'success' ? state.data : null
  useLiveUpdates(
    `tournament:${tournamentId}`,
    PREDICTION_EVENTS,
    refresh,
    (event) => event.data.match_id === undefined || event.data.match_id === match.id,
  )
  const firstRender = useRef(true)
  useEffect(() => {
    if (firstRender.current) firstRender.current = false
    else refresh()
  }, [match.updated_at, match.status, refresh])

  // Pronostic à jour après une écriture, oublié dès que le serveur renvoie une nouvelle version.
  const [local, setLocal] = useState<{ base: typeof data; mine: MatchPrediction | null } | null>(null)
  const mine = local && local.base === data ? local.mine : (data?.mine ?? null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [busy, setBusy] = useState<'save' | 'delete' | null>(null)
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; key: MessageKey } | null>(null)
  // Refus d'écriture : verrouillé, même si la relecture échoue.
  const [refusedFor, setRefusedFor] = useState<typeof data>(null)
  const locked = data !== null && (data.summary.locked || Boolean(mine?.locked) || refusedFor === data)
  // Échéance effective : le match, ou toute la phase en mode `bracket` (le serveur reste seul juge).
  const deadline = data?.summary.locks_at ?? match.scheduled_at
  const remaining = useCountdown(data && !locked ? deadline : null, refresh)

  // Verrouillage et résultat annoncés (une seule fois chacun).
  const { message, announce } = useAnnouncement()
  const seen = useRef<{ locked: boolean; result: string } | null>(null)
  const outcome = mine?.outcome ?? 'pending'
  const points = mine?.points ?? 0
  useEffect(() => {
    if (!data) return
    const result = `${outcome} ${points}`
    const previous = seen.current
    seen.current = { locked, result }
    if (!previous) return
    if (outcome !== 'pending' && previous.result !== result) {
      announce(t('predictions.match.resolved', { result: t(outcomeLabelKey(outcome)), points: formatPoints(lang, points) }))
    } else if (locked && !previous.locked) {
      announce(t('predictions.match.nowLocked'))
    }
  }, [data, locked, outcome, points, announce, t, lang])

  if (!data) {
    return state.status === 'error' ? (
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
    ) : (
      <StateMessage kind="loading">{t('predictions.loading')}</StateMessage>
    )
  }

  const { summary } = data
  // Points du bon vainqueur, coefficient de ronde compris ; au-delà, le bonus de score exact a été
  // attribué. Un résultat officiel sans score ne donne que ces points, même avec un score pronostiqué.
  const winnerPoints = summary.winner_points ?? WINNER_POINTS
  const exactBonus = summary.exact_score_bonus ?? EXACT_SCORE_BONUS
  const pts = (value: number) => formatPoints(lang, value)
  const duel = matchType === 'duel'
  const participants = [...new Set(match.participants.map((participant) => participant.participant_id))]
  const selection = draft ?? draftOf(mine)
  const winner = participants.includes(selection.winner) ? selection.winner : ''
  const ranking = selection.ranking.filter((id) => participants.includes(id))
  const wins = summary.score_wins_required
  const enough = participants.length >= 2
  const canSave = !busy && !locked && enough && (duel ? winner !== '' : ranking.length > 0)

  function edit(changes: Partial<Draft>) {
    setFeedback(null)
    setDraft({ ...selection, ranking, ...changes })
  }

  async function write(action: 'save' | 'delete') {
    if (busy || locked || (action === 'save' && !canSave)) return
    setBusy(action)
    setFeedback(null)
    try {
      let next: MatchPrediction | null = null
      if (action === 'delete') {
        await deletePrediction(tournamentId, match.id)
      } else {
        const exact = wins !== null && selection.loserGames !== null && selection.loserGames < wins
        const body: PredictionInput = duel
          ? { winner_id: winner, ...(exact ? { score: { winner_games: wins, loser_games: selection.loserGames as number } } : {}) }
          : { ranking }
        next = await savePrediction(tournamentId, match.id, body)
      }
      setLocal({ base: data, mine: next })
      setDraft(null)
      setFeedback({ kind: 'success', key: action === 'delete' ? 'predictions.match.deleted' : 'predictions.match.saved' })
      onChanged?.()
    } catch (error) {
      setFeedback({ kind: 'error', key: predictionErrorKey(error) })
      if (isLocked(error)) {
        setRefusedFor(data)
        setDraft(null)
      }
    } finally {
      setBusy(null)
      refresh()
    }
  }

  let countdown: string | null = null
  if (remaining === 0) countdown = t('predictions.match.checking')
  else if (remaining !== null) {
    countdown =
      remaining >= 86_400
        ? t('predictions.match.closesDays', { days: Math.floor(remaining / 86_400), hours: Math.floor((remaining % 86_400) / 3_600) })
        : remaining >= 3_600
          ? t('predictions.match.closesHours', { hours: Math.floor(remaining / 3_600), minutes: Math.floor((remaining % 3_600) / 60) })
          : remaining >= 60
            ? t('predictions.match.closesMinutes', { minutes: Math.floor(remaining / 60) })
            : t('predictions.match.closesSeconds', { seconds: remaining })
  }

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-semibold">{t('predictions.match.yours')}</p>
        {locked && mine && mine.outcome !== 'pending' ? (
          <OutcomeBadge outcome={mine.outcome} points={mine.points} />
        ) : locked ? (
          <StatusBadge status="locked" />
        ) : (
          <StatusBadge status="open" label={countdown ?? undefined} />
        )}
      </div>
      <p role="status" className="sr-only">
        {message}
      </p>
      {feedback ? <StateMessage kind={feedback.kind}>{t(feedback.key)}</StateMessage> : null}
      {summary.mode === 'bracket' && !locked && summary.locks_at ? (
        <p className="text-sm text-muted-foreground">{t('predictions.match.phaseLocks', { date: formatDateTime(lang, summary.locks_at) })}</p>
      ) : null}

      {locked ? (
        mine ? (
          <div className="grid gap-1 text-sm">
            {mine.winner_id ? (
              <p className="font-medium">
                {nameOf(mine.winner_id)}
                {mine.score ? ` · ${formatScore(mine.score)}` : null}
              </p>
            ) : (
              <ol aria-label={t('predictions.match.rankingList')} className="grid gap-1">
                {picksOf(mine).map((id, index) => (
                  <li key={id}>{t('predictions.match.position', { rank: index + 1, name: nameOf(id) })}</li>
                ))}
              </ol>
            )}
            {mine.outcome === 'pending' ? <p className="text-muted-foreground">{t('predictions.outcome.pending')}</p> : null}
            {mine.outcome === 'correct' && mine.score && mine.points > winnerPoints ? (
              <p className="text-muted-foreground">{t('predictions.match.exactBonus', { winner: pts(winnerPoints), bonus: pts(exactBonus) })}</p>
            ) : null}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{t('predictions.match.none')}</p>
        )
      ) : !enough ? (
        <p className="text-sm text-muted-foreground">{t('predictions.match.waiting')}</p>
      ) : (
        <form
          className="grid gap-3"
          onSubmit={(event: FormEvent) => {
            event.preventDefault()
            void write('save')
          }}
        >
          {duel ? (
            <fieldset className="grid gap-2" aria-describedby={`${prefix}-help`}>
              <legend className="sr-only">{t('predictions.match.winner')}</legend>
              <p id={`${prefix}-help`} className="text-sm text-muted-foreground">
                {t('predictions.match.winnerHelp', { points: pts(winnerPoints) })}
              </p>
              <div className="grid gap-2 sm:grid-cols-2">
                {participants.map((id) => (
                  <label key={id} className={CHOICE}>
                    <input
                      type="radio"
                      name={`${prefix}-winner`}
                      value={id}
                      checked={winner === id}
                      disabled={busy !== null}
                      onChange={() => edit({ winner: id })}
                      className="size-4 shrink-0 accent-primary"
                    />
                    <span className="truncate">{nameOf(id)}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          ) : (
            <>
              <p className="text-sm text-muted-foreground">{t('predictions.match.rankingHelp')}</p>
              <RankingEditor
                participants={participants}
                ranking={ranking}
                nameOf={nameOf}
                disabled={busy !== null}
                onChange={(next) => edit({ ranking: next })}
              />
            </>
          )}
          {duel && winner && wins ? (
            <fieldset className="grid gap-2">
              <legend className="mb-2 text-sm font-medium">{t('predictions.match.score', { points: pts(exactBonus) })}</legend>
              <div className="flex flex-wrap gap-2">
                {[null, ...Array.from({ length: wins }, (_, games) => games)].map((games) => (
                  <label key={games ?? 'none'} className={cn(CHOICE, 'tabular-nums')}>
                    <input
                      type="radio"
                      name={`${prefix}-score`}
                      value={games ?? ''}
                      checked={selection.loserGames === games}
                      disabled={busy !== null}
                      onChange={() => edit({ loserGames: games })}
                      className="size-4 shrink-0 accent-primary"
                    />
                    {games === null ? t('predictions.match.noScore') : formatScore({ winner_games: wins, loser_games: games })}
                  </label>
                ))}
              </div>
            </fieldset>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={!canSave}>
              {busy === 'save' ? t('predictions.match.saving') : t(mine ? 'predictions.match.update' : 'predictions.match.save')}
            </Button>
            {mine ? (
              <ConfirmDeleteDialog
                label={t('predictions.match.delete')}
                busyLabel={t('predictions.match.deleting')}
                title={t('predictions.match.confirmDeleteTitle')}
                description={t('predictions.match.confirmDelete')}
                busy={busy !== null}
                onConfirm={() => void write('delete')}
              />
            ) : null}
          </div>
        </form>
      )}
      {summary.locked ? (
        <PredictionDistribution summary={summary} participants={participants} ffa={!duel} nameOf={nameOf} />
      ) : null}
    </div>
  )
}
