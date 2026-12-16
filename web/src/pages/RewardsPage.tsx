import { Award01Icon, ChampionIcon, FireIcon, RankingIcon, Target02Icon } from '@hugeicons/core-free-icons'
import { useEffect, useRef } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router'

import { FactTile, HERO_ACTION, PageHero } from '@/components/common/page-blocks'
import { StateMessage } from '@/components/games/StateMessage'
import { LiveBadge } from '@/components/predictions/PredictionBadges'
import { AwardsSection } from '@/components/spectators/AwardsSection'
import { FilterSelect } from '@/components/spectators/FilterSelect'
import { ScoreHistorySection, type SubjectInfo } from '@/components/spectators/ScoreHistorySection'
import { Button, buttonVariants } from '@/components/ui/button'
import { Icon } from '@/components/ui/icon'
import { matchesPath } from '@/features/matches/organize'
import { listPredictionHistory, listQuestions } from '@/features/predictions/api'
import { predictionErrorKey } from '@/features/predictions/errors'
import { REWARD_EVENTS } from '@/features/predictions/events'
import { questionHeading } from '@/features/predictions/headings'
import type { PickemQuestionView, PredictionHistory } from '@/features/predictions/types'
import { findMyRow, listMyAwards, listScoreHistory } from '@/features/spectators/api'
import { awardState } from '@/features/spectators/awards'
import type { ScoreChange } from '@/features/spectators/types'
import { isUuid } from '@/features/teams/validation'
import { formatPoints } from '@/features/tournaments/format'
import { useAnnouncement } from '@/hooks/use-announcement'
import { useAsyncResource } from '@/hooks/use-async-resource'
import { useDocumentTitle } from '@/hooks/use-document-title'
import { useLiveUpdates } from '@/hooks/use-live-updates'
import { useScopeOptions } from '@/hooks/use-spectator-scopes'
import { useI18n } from '@/i18n/context'
import { useAuth } from '@/lib/auth/auth-context'

// Sujets temps réel au plus (limite du serveur : 50 par connexion, `leaderboard` compris).
const MAX_TOPICS = 40

// Récompenses et points (/rewards, `?tournament=` pour un tournoi) : mon rang et mes points,
// badges de série et titres (retraits compris), puis l'historique de chaque changement de points
// avec son match ou sa question. Tenu à jour par le temps réel (résultat, correction, récompense) ;
// la relecture est silencieuse, le focus clavier reste en place.
export default function RewardsPage() {
  const { t, lang } = useI18n()
  const { userId } = useAuth()
  const [params, setParams] = useSearchParams()
  const rawTournament = params.get('tournament')
  const tournamentId = rawTournament && isUuid(rawTournament) ? rawTournament : null
  useDocumentTitle(t('spectators.rewards.title'))

  const scopes = useScopeOptions()
  const tournaments = scopes.state.status === 'success' ? scopes.state.data.tournaments : []
  const tournamentNames = new Map(tournaments.map((tournament) => [tournament.id, tournament.name]))
  const nameOf = (id: string) => tournamentNames.get(id) ?? t('spectators.unknownTournament')

  const { state, reload, refresh } = useAsyncResource(
    async (signal) => {
      const [awards, history, predictions, mine] = await Promise.all([
        listMyAwards(signal),
        listScoreHistory(tournamentId, signal),
        listPredictionHistory(signal),
        userId ? findMyRow(tournamentId ? { kind: 'tournament', id: tournamentId } : { kind: 'global' }, userId, signal) : null,
      ])
      // Intitulés des questions du Pick'em présentes dans l'historique : une lecture par tournoi.
      const withAnswers = [...new Set(history.filter((entry) => entry.source === 'answer').map((entry) => entry.tournament_id))]
      const lists = await Promise.allSettled(withAnswers.map((id) => listQuestions(id, signal)))
      const questions = new Map<string, PickemQuestionView>()
      for (const list of lists) if (list.status === 'fulfilled') for (const question of list.value) questions.set(question.id, question)
      const matches = new Map<string, PredictionHistory>(predictions.map((prediction) => [prediction.match_id, prediction]))
      return { awards: tournamentId ? awards.filter((award) => award.tournament_id === tournamentId) : awards, history, questions, matches, mine }
    },
    [tournamentId, userId],
  )
  const data = state.status === 'success' ? state.data : null

  const topics = [
    'leaderboard',
    ...(tournamentId ? [tournamentId] : [...new Set(data?.awards.map((award) => award.tournament_id) ?? [])].slice(0, MAX_TOPICS)).map(
      (id) => `tournament:${id}`,
    ),
  ]
  const live = useLiveUpdates(topics, REWARD_EVENTS, refresh)

  // Une récompense gagnée ou retirée, ou un nouveau changement de points, est annoncé une fois.
  const { message, announce } = useAnnouncement()
  const seen = useRef<{ key: string | null; awards: Map<string, string>; head: number | null } | null>(null)
  useEffect(() => {
    if (!data) return
    const awards = new Map(data.awards.map((award) => [award.id, awardState(award)]))
    const head = data.history[0]?.id ?? null
    const previous = seen.current
    seen.current = { key: tournamentId, awards, head }
    if (!previous || previous.key !== tournamentId) return
    const revoked = data.awards.some((award) => award.revoked_at && previous.awards.get(award.id) === 'earned')
    const granted = data.awards.some((award) => !award.revoked_at && previous.awards.get(award.id) !== 'earned')
    if (revoked) announce(t('spectators.rewards.announceRevoked'))
    else if (granted) announce(t('spectators.rewards.announceGranted'))
    else if (head !== previous.head) announce(t('spectators.rewards.announcePoints'))
  }, [data, tournamentId, announce, t])

  // Lien vers une section (#score-history-title, #awards-title) : montrée une fois chargée.
  const { hash } = useLocation()
  const ready = data !== null
  useEffect(() => {
    if (!ready || !hash) return
    document.getElementById(hash.slice(1))?.scrollIntoView({ block: 'start' })
  }, [ready, hash])

  const subjectOf = (entry: ScoreChange): SubjectInfo => {
    if (entry.source === 'prediction') {
      const prediction = data?.matches.get(entry.subject_id)
      const context = prediction?.context
      const label =
        context?.match_number != null ? t('matches.number', { number: context.match_number }) : t('spectators.history.match')
      const names = context ? Object.values(context.names).join(' – ') : ''
      return {
        label: names ? `${label} · ${names}` : label,
        href: context?.step_id ? `${matchesPath(entry.tournament_id, context.step_id)}/${entry.subject_id}` : null,
      }
    }
    const question = data?.questions.get(entry.subject_id)
    return {
      label: question ? questionHeading({ t, lang }, question) : t('spectators.history.question'),
      href: `/tournaments/${entry.tournament_id}/pickem#question-${entry.subject_id}`,
    }
  }

  // Tournois proposés : ceux qui ont des récompenses ou des points, puis tous les autres.
  const awardTournaments = data ? [...new Set(data.awards.map((award) => award.tournament_id))] : []
  const shownTournaments = tournamentId ? [tournamentId] : awardTournaments
  const earned = data?.awards.filter((award) => !award.revoked_at) ?? []

  return (
    <div className="grid w-full max-w-5xl gap-6 self-start">
      <PageHero icon={Award01Icon} title={t('spectators.rewards.title')} description={t('spectators.rewards.description')}>
        <div className="flex flex-wrap items-center gap-2">
          <LiveBadge live={live} />
          <Link
            to={tournamentId ? `/tournaments/${tournamentId}/leaderboard` : '/leaderboard'}
            className={buttonVariants({ variant: 'outline', className: HERO_ACTION })}
          >
            <Icon icon={RankingIcon} />
            {t('nav.leaderboard')}
          </Link>
        </div>
      </PageHero>

      <p role="status" className="sr-only">
        {message}
      </p>

      <div className="flex flex-wrap items-end gap-3">
        <FilterSelect
          label={t('spectators.filters.tournament')}
          value={tournamentId ?? ''}
          disabled={scopes.state.status === 'loading'}
          options={[
            { value: '', label: t('spectators.filters.allTournaments') },
            ...(tournamentId && !tournamentNames.has(tournamentId) ? [{ value: tournamentId, label: nameOf(tournamentId) }] : []),
            ...tournaments.map((tournament) => ({ value: tournament.id, label: tournament.name })),
          ]}
          onChange={(value) =>
            setParams((current) => {
              const next = new URLSearchParams(current)
              if (value) next.set('tournament', value)
              else next.delete('tournament')
              return next
            })
          }
        />
      </div>

      {state.status === 'loading' ? <StateMessage kind="loading">{t('spectators.rewards.loading')}</StateMessage> : null}
      {state.status === 'error' ? (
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
      ) : null}

      {data ? (
        <>
          <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <FactTile icon={RankingIcon} label={t(tournamentId ? 'spectators.rewards.tournamentRank' : 'spectators.rewards.globalRank')}>
              {data.mine ? t('spectators.rewards.rankValue', { rank: data.mine.rank }) : t('spectators.rewards.unranked')}
            </FactTile>
            <FactTile icon={Target02Icon} label={t('spectators.rewards.points')}>
              {t('predictions.points', { points: formatPoints(lang, data.mine?.points ?? 0) })}
            </FactTile>
            <FactTile icon={FireIcon} label={t('spectators.rewards.bestStreak')}>
              {Math.max(0, ...earned.filter((award) => award.kind === 'streak').map((award) => award.level)) || '—'}
            </FactTile>
            <FactTile icon={ChampionIcon} label={t('spectators.rewards.titles')}>
              {earned.filter((award) => award.kind === 'best_predictor').length}
            </FactTile>
          </dl>
          <AwardsSection awards={data.awards} tournamentIds={shownTournaments} nameOf={nameOf} />
          <ScoreHistorySection entries={data.history} subjectOf={subjectOf} tournamentName={nameOf} showTournament={!tournamentId} />
        </>
      ) : null}
    </div>
  )
}
