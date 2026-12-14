import { ArrowLeft01Icon, Tree06Icon } from '@hugeicons/core-free-icons'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useParams } from 'react-router'

import { HERO_BACK, PageHero, SectionCard } from '@/components/common/page-blocks'
import { StateMessage } from '@/components/games/StateMessage'
import { LiveBadge, OutcomeBadge, StatusBadge } from '@/components/predictions/PredictionBadges'
import { TournamentPredictionNav } from '@/components/predictions/TournamentPredictionNav'
import { Button } from '@/components/ui/button'
import { Icon } from '@/components/ui/icon'
import { bracketLabelKey } from '@/features/matches/labels'
import { getBracketPrediction, saveBracketPrediction } from '@/features/predictions/api'
import { groupByRound, resolveBracketDraft, savedBracketPicks, updateBracketDraft, type BracketPicks } from '@/features/predictions/bracket'
import { bracketErrorKey, isLocked } from '@/features/predictions/errors'
import { PICKEM_EVENTS } from '@/features/predictions/events'
import { outcomeLabelKey } from '@/features/predictions/labels'
import type { BracketPrediction } from '@/features/predictions/types'
import { isUuid } from '@/features/teams/validation'
import { getTournament } from '@/features/tournaments/api'
import { formatDateTime, formatPoints } from '@/features/tournaments/format'
import { useAnnouncement } from '@/hooks/use-announcement'
import { useAsyncResource } from '@/hooks/use-async-resource'
import { useCountdown } from '@/hooks/use-countdown'
import { useDocumentTitle } from '@/hooks/use-document-title'
import { useLiveUpdates } from '@/hooks/use-live-updates'
import { useParticipantIdentities } from '@/hooks/use-participant-identities'
import { useI18n, type MessageKey } from '@/i18n/context'
import { ApiError } from '@/lib/api/http'

const CHOICE =
  'flex min-h-10 min-w-0 cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm ring-1 ring-foreground/15 has-checked:bg-primary/5 has-checked:ring-2 has-checked:ring-primary has-disabled:cursor-not-allowed has-disabled:opacity-60 has-focus-visible:ring-3 has-focus-visible:ring-ring/50'

// Tableau complet d'une phase (/tournaments/:tournamentId/steps/:stepId/bracket-prediction) : un
// vainqueur par match, ronde par ronde, enregistré en une fois avant l'échéance de la phase ; puis
// issue et points de chaque choix. Des boutons radio natifs : tout se remplit au clavier.
export default function BracketPredictionPage() {
  const { tournamentId = '', stepId = '' } = useParams()
  const { t, lang } = useI18n()
  const valid = isUuid(tournamentId) && isUuid(stepId)
  const { state, reload, refresh } = useAsyncResource(
    async (signal) => {
      if (!valid) throw new ApiError(404, undefined)
      const [tournament, bracket] = await Promise.all([getTournament(tournamentId, signal), getBracketPrediction(tournamentId, stepId, signal)])
      return { tournament, bracket }
    },
    [tournamentId, stepId],
  )
  const data = state.status === 'success' ? state.data : null
  const live = useLiveUpdates(valid ? `tournament:${tournamentId}` : null, PICKEM_EVENTS, refresh)
  const people = useParticipantIdentities(data?.tournament ?? { id: tournamentId, participant_type: 'solo' }, valid)
  const title = data ? t('predictions.bracket.titleOf', { position: data.bracket.step_position }) : t('predictions.bracket.title')
  useDocumentTitle(data ? `${title} · ${data.tournament.name}` : title)

  return (
    <div className="grid w-full max-w-5xl gap-6 self-start">
      <PageHero
        icon={Tree06Icon}
        title={title}
        description={data ? data.tournament.name : t('predictions.bracket.description')}
        back={
          <Link to={valid ? `/tournaments/${tournamentId}/pickem` : '/tournaments'} className={HERO_BACK}>
            <Icon icon={ArrowLeft01Icon} size={16} />
            {t(valid ? 'predictions.bracket.back' : 'tournaments.returnToCatalog')}
          </Link>
        }
      />
      {valid ? <TournamentPredictionNav tournamentId={tournamentId} /> : <StateMessage kind="error">{t('tournaments.errors.invalidId')}</StateMessage>}
      {valid && state.status === 'loading' ? <StateMessage kind="loading">{t('predictions.bracket.loading')}</StateMessage> : null}
      {valid && state.status === 'error' ? (
        <StateMessage
          kind="error"
          action={
            <Button variant="outline" size="sm" onClick={reload}>
              {t('common.retry')}
            </Button>
          }
        >
          {t(bracketErrorKey(state.error))}
        </StateMessage>
      ) : null}
      {data ? (
        <BracketEditor
          key={data.bracket.step_id}
          tournamentId={tournamentId}
          bracket={data.bracket}
          live={live}
          nameOf={(id) => people.identity(id).name}
          onRefresh={refresh}
          lang={lang}
        />
      ) : null}
    </div>
  )
}

function BracketEditor({
  tournamentId,
  bracket: served,
  live,
  nameOf,
  onRefresh,
  lang,
}: {
  tournamentId: string
  bracket: BracketPrediction
  live: boolean
  nameOf: (id: string) => string
  onRefresh: () => void
  lang: string
}) {
  const { t } = useI18n()
  // Tableau à jour après une écriture, oublié dès que le serveur renvoie une nouvelle version.
  const [local, setLocal] = useState<{ base: BracketPrediction; bracket: BracketPrediction } | null>(null)
  const bracket = local?.base === served ? local.bracket : served
  const [draft, setDraft] = useState<BracketPicks | null>(null)
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; key: MessageKey } | null>(null)
  const [refusedFor, setRefusedFor] = useState<BracketPrediction | null>(null)
  const locked = bracket.locked || refusedFor === served
  const remaining = useCountdown(locked ? null : bracket.locks_at, onRefresh)

  const saved = savedBracketPicks(bracket.matches)
  const selected = locked ? saved : (draft ?? saved)
  const { rows, picks, total } = resolveBracketDraft(bracket.matches, selected)
  const rounds = groupByRound(rows)
  const hasSaved = Object.keys(saved).length > 0
  const complete = total > 0 && picks.length === total
  const awarded = bracket.matches.reduce((sum, match) => sum + (match.awarded_points ?? 0), 0)
  const possible = bracket.matches.reduce((sum, match) => sum + match.points, 0)
  const numbers = new Map(bracket.matches.map((match, index) => [match.id, match.number ?? index + 1]))

  // Correction officielle ou verrouillage : annoncés une fois chacun.
  const { message, announce } = useAnnouncement()
  const [corrected, setCorrected] = useState(false)
  const seen = useRef<{ locked: boolean; results: Map<string, string> } | null>(null)
  useEffect(() => {
    const results = new Map(
      bracket.matches.filter((match) => match.outcome && match.outcome !== 'pending').map((match) => [match.id, `${match.outcome} ${match.awarded_points}`]),
    )
    const previous = seen.current
    seen.current = { locked, results }
    if (!previous) return
    const changed = [...results].some(([id, value]) => previous.results.has(id) && previous.results.get(id) !== value)
    // Message visible (zone `status`) : déjà lu par les lecteurs d'écran.
    if (changed) setCorrected(true)
    else if (results.size > previous.results.size) {
      announce(t('predictions.bracket.resultsIn', { points: formatPoints(lang, awarded) }))
    } else if (locked && !previous.locked) {
      announce(t('predictions.bracket.nowLocked'))
    }
  }, [bracket, locked, awarded, announce, t, lang])

  function choose(matchId: string, participantId: string) {
    setFeedback(null)
    setDraft(updateBracketDraft(bracket.matches, selected, matchId, participantId))
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy || locked || !complete) return
    setBusy(true)
    setFeedback(null)
    try {
      const next = await saveBracketPrediction(tournamentId, bracket.step_id, picks)
      setLocal({ base: served, bracket: next })
      setDraft(null)
      setFeedback({ kind: 'success', key: 'predictions.bracket.saved' })
    } catch (error) {
      setFeedback({ kind: 'error', key: bracketErrorKey(error) })
      if (isLocked(error)) {
        setRefusedFor(served)
        setDraft(null)
      }
    } finally {
      setBusy(false)
      onRefresh()
    }
  }

  let countdown: string | null = null
  if (remaining === 0) countdown = t('predictions.match.checking')
  else if (remaining !== null && bracket.locks_at) countdown = t('predictions.bracket.closes', { date: formatDateTime(lang, bracket.locks_at) })

  return (
    <SectionCard
      id="bracket-prediction-title"
      icon={Tree06Icon}
      title={t('predictions.bracket.yours')}
      subtitle={t(locked ? 'predictions.bracket.lockedHint' : 'predictions.bracket.hint')}
      actions={
        <>
          <LiveBadge live={live} />
          {locked ? <StatusBadge status="locked" /> : <StatusBadge status="open" label={countdown ?? undefined} />}
        </>
      }
    >
      <p role="status" className="sr-only">
        {message}
      </p>
      {feedback ? <StateMessage kind={feedback.kind}>{t(feedback.key)}</StateMessage> : null}
      {corrected ? <StateMessage kind="success">{t('predictions.bracket.corrected')}</StateMessage> : null}
      <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
        <div>
          <dt className="text-muted-foreground">{t('predictions.bracket.deadline')}</dt>
          <dd className="font-medium">{bracket.locks_at ? formatDateTime(lang, bracket.locks_at) : t('predictions.bracket.firstMatch')}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t('predictions.bracket.progress')}</dt>
          <dd className="font-medium">{t('predictions.bracket.picked', { picked: picks.length, total })}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t(locked ? 'predictions.bracket.awarded' : 'predictions.bracket.possible')}</dt>
          <dd className="font-medium">
            {locked
              ? t('predictions.bracket.awardedValue', { points: formatPoints(lang, awarded), total: formatPoints(lang, possible) })
              : t('predictions.points', { points: formatPoints(lang, possible) })}
          </dd>
        </div>
      </dl>
      {locked && !hasSaved ? <p className="text-sm text-muted-foreground">{t('predictions.bracket.none')}</p> : null}
      {total === 0 ? <p className="text-sm text-muted-foreground">{t('predictions.bracket.empty')}</p> : null}

      <form noValidate className="grid gap-6" onSubmit={(event) => void submit(event)}>
        {rounds.map(({ key, rows: roundRows }, index) => {
          const first = roundRows[0].match
          const label = [
            first.bracket ? t(bracketLabelKey(first.bracket)) : null,
            t('matches.roundNumber', { round: first.round ?? index + 1 }),
          ]
            .filter(Boolean)
            .join(' · ')
          const headingId = `bracket-round-${index}`
          return (
            <section key={key} aria-labelledby={headingId} className="grid gap-3">
              <h3 id={headingId} className="text-base font-semibold">
                {label}
              </h3>
              <ol className="grid gap-3 sm:grid-cols-2">
                {roundRows.map(({ match, choices, winner, bye }) => {
                  const name = `${t('matches.number', { number: numbers.get(match.id) ?? 0 })}${match.conditional ? ` · ${t('predictions.bracket.conditional')}` : ''}`
                  const known = choices.every(Boolean)
                  return (
                    <li key={match.id} className="grid content-start gap-2 rounded-xl bg-background/60 p-3 ring-1 ring-foreground/10 dark:bg-input/20">
                      {bye ? (
                        <p className="text-sm">
                          <span className="font-medium">{name}</span>
                          {t('common.colon')} {winner ? t('predictions.bracket.bye', { name: nameOf(winner) }) : t('predictions.bracket.waiting')}
                        </p>
                      ) : locked ? (
                        <div className="grid gap-1 text-sm">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-medium">{name}</span>
                            {match.outcome && match.outcome !== 'pending' ? (
                              <OutcomeBadge outcome={match.outcome} points={match.awarded_points ?? 0} />
                            ) : null}
                          </div>
                          <p>
                            {match.winner_id ? t('predictions.bracket.yourWinner', { name: nameOf(match.winner_id) }) : t('predictions.bracket.noPick')}
                          </p>
                          <p className="text-muted-foreground">
                            {!match.outcome || match.outcome === 'pending' ? `${t(outcomeLabelKey('pending'))} · ` : null}
                            {t('predictions.pickem.worth', { points: formatPoints(lang, match.points) })}
                          </p>
                        </div>
                      ) : (
                        <fieldset className="grid gap-2" disabled={busy}>
                          <legend className="mb-1 flex w-full flex-wrap justify-between gap-2 text-sm">
                            <span className="font-medium">{name}</span>
                            <span className="text-muted-foreground">{t('predictions.points', { points: formatPoints(lang, match.points) })}</span>
                          </legend>
                          {known ? (
                            choices.map((id) =>
                              id ? (
                                <label key={id} className={CHOICE}>
                                  <input
                                    type="radio"
                                    name={`bracket-${match.id}`}
                                    value={id}
                                    checked={winner === id}
                                    onChange={() => choose(match.id, id)}
                                    className="size-4 shrink-0 accent-primary"
                                  />
                                  <span className="truncate">{nameOf(id)}</span>
                                </label>
                              ) : null,
                            )
                          ) : (
                            <p className="text-sm text-muted-foreground">{t('predictions.bracket.waiting')}</p>
                          )}
                        </fieldset>
                      )}
                    </li>
                  )
                })}
              </ol>
            </section>
          )
        })}
        {!locked && total > 0 ? (
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={busy || !complete} aria-describedby="bracket-save-help">
              {t(busy ? 'predictions.bracket.saving' : hasSaved ? 'predictions.bracket.update' : 'predictions.bracket.save')}
            </Button>
            <p id="bracket-save-help" className="text-sm text-muted-foreground" aria-live="polite">
              {complete ? t('predictions.bracket.ready') : t('predictions.bracket.missing', { count: total - picks.length })}
            </p>
          </div>
        ) : null}
      </form>
    </SectionCard>
  )
}
