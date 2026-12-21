import { ArrowLeft01Icon, HelpCircleIcon } from '@hugeicons/core-free-icons'
import { useEffect, useMemo, useState } from 'react'
import { Link, useLocation, useParams } from 'react-router'

import { EmptyState, HERO_BACK, PageHero, SectionCard } from '@/components/common/page-blocks'
import { StateMessage } from '@/components/games/StateMessage'
import { BracketPredictionsSection } from '@/components/predictions/BracketPredictionsSection'
import { PickemBuilder, QuestionAdminActions } from '@/components/predictions/PickemBuilder'
import { PickemQuestionCard } from '@/components/predictions/PickemQuestionCard'
import { PredictionConfigSection } from '@/components/predictions/PredictionConfigSection'
import { LiveBadge } from '@/components/predictions/PredictionBadges'
import { TournamentPredictionNav } from '@/components/predictions/TournamentPredictionNav'
import { FriendPicks } from '@/components/spectators/FriendPicks'
import { Button } from '@/components/ui/button'
import { Icon } from '@/components/ui/icon'
import { listQuestions } from '@/features/predictions/api'
import { predictionErrorKey } from '@/features/predictions/errors'
import { PICKEM_EVENTS } from '@/features/predictions/events'
import { questionHeading } from '@/features/predictions/headings'
import { describeAnswer, formatAnswer } from '@/features/predictions/pickem'
import { answerIds } from '@/features/predictions/status'
import type { PickemQuestionView } from '@/features/predictions/types'
import { listSteps } from '@/features/steps/api'
import { isUuid } from '@/features/teams/validation'
import { getTournament } from '@/features/tournaments/api'
import { useAsyncResource } from '@/hooks/use-async-resource'
import { useDocumentTitle } from '@/hooks/use-document-title'
import { useLiveUpdates } from '@/hooks/use-live-updates'
import { useParticipantIdentities } from '@/hooks/use-participant-identities'
import { useMyGroups } from '@/hooks/use-spectator-scopes'
import { useI18n, type MessageKey } from '@/i18n/context'
import { ApiError } from '@/lib/api/http'
import { useAuth } from '@/lib/auth/auth-context'

// Inscriptions qui ne jouent pas : elles ne sont pas proposées (le serveur reste juge).
const OUT = new Set(['pending', 'rejected', 'waitlisted', 'withdrawn', 'disqualified'])

// Pick'em d'un tournoi, local ou importé (/tournaments/:tournamentId/pickem) : réponses des
// spectateurs, résultats, et construction par les administrateurs.
export default function PickemPage() {
  const { tournamentId = '' } = useParams()
  const { t, lang } = useI18n()
  const { isAdmin } = useAuth()
  const valid = isUuid(tournamentId)
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; key: MessageKey } | null>(null)
  // Réglage des pronostics changé : les tableaux proposés sont relus.
  const [configVersion, setConfigVersion] = useState(0)

  const { state, reload, refresh } = useAsyncResource(
    async (signal) => {
      if (!valid) throw new ApiError(404, undefined)
      const [tournament, questions, steps] = await Promise.all([
        getTournament(tournamentId, signal),
        listQuestions(tournamentId, signal),
        listSteps(tournamentId, signal),
      ])
      return { tournament, questions, steps }
    },
    [tournamentId],
  )
  const data = state.status === 'success' ? state.data : null
  // Mes groupes, lus une fois pour toutes les questions : leurs membres comparent leurs réponses.
  const myGroups = useMyGroups()
  const groups = myGroups.state.status === 'success' ? myGroups.state.data : []
  const live = useLiveUpdates(
    valid ? `tournament:${tournamentId}` : null,
    PICKEM_EVENTS,
    refresh,
    // Pronostic d'un autre spectateur sur un match : sans effet sur le Pick'em.
    (event) => event.event !== 'predictions.updated' || event.data.match_id === undefined,
  )
  const people = useParticipantIdentities(
    data?.tournament ?? { id: tournamentId, participant_type: 'solo' },
    valid,
  )
  // Inscrits ajoutés (synchronisation, inscription) : relus sans masquer les questions.
  useLiveUpdates(valid ? `tournament:${tournamentId}` : null, ['tournament.updated'], people.refresh)
  useDocumentTitle(data ? `${t('predictions.pickem.title')} · ${data.tournament.name}` : t('predictions.pickem.title'))

  const eligible = useMemo(
    () => people.participants.filter((participant) => !OUT.has(participant.status)).map((participant) => participant.id),
    [people.participants],
  )
  const nameOf = (id: string) => people.identity(id).name

  // Lien vers une question précise (historique des points) : elle est montrée et reçoit le focus
  // une fois les questions affichées.
  const { hash } = useLocation()
  const shown = data !== null && people.state.status !== 'loading'
  useEffect(() => {
    if (!shown || !hash.startsWith('#question-')) return
    const target = document.getElementById(hash.slice(1))
    target?.scrollIntoView({ block: 'start' })
    target?.focus({ preventScroll: true })
  }, [shown, hash])
  const headingOf = (question: PickemQuestionView) =>
    questionHeading({ t, lang }, question, {
      stepPosition: data?.steps.find((candidate) => candidate.id === question.params.step_id)?.position,
    })

  return (
    <div className="grid w-full max-w-5xl gap-6 self-start">
      <PageHero
        icon={HelpCircleIcon}
        title={t('predictions.pickem.title')}
        description={data ? data.tournament.name : t('predictions.pickem.description')}
        back={
          <Link to={valid ? `/tournaments/${tournamentId}` : '/tournaments'} className={HERO_BACK}>
            <Icon icon={ArrowLeft01Icon} size={16} />
            {t(valid ? 'tournaments.returnToTournament' : 'tournaments.returnToCatalog')}
          </Link>
        }
      />
      {valid ? <TournamentPredictionNav tournamentId={tournamentId} /> : <StateMessage kind="error">{t('tournaments.errors.invalidId')}</StateMessage>}
      {feedback ? <StateMessage kind={feedback.kind}>{t(feedback.key)}</StateMessage> : null}
      {valid && state.status === 'loading' ? <StateMessage kind="loading">{t('predictions.pickem.loading')}</StateMessage> : null}
      {valid && state.status === 'error' ? (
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

      {valid ? <BracketPredictionsSection tournamentId={tournamentId} version={configVersion} /> : null}
      {data ? (
        <SectionCard
          id="pickem-questions-title"
          icon={HelpCircleIcon}
          title={t('predictions.pickem.questions')}
          subtitle={t('predictions.pickem.description')}
          actions={<LiveBadge live={live} />}
        >
          {people.state.status === 'error' ? (
            <StateMessage
              kind="error"
              action={
                <Button variant="outline" size="sm" onClick={people.reload}>
                  {t('common.retry')}
                </Button>
              }
            >
              {t('predictions.pickem.participantsUnavailable')}
            </StateMessage>
          ) : null}
          {data.questions.length === 0 ? <EmptyState icon={HelpCircleIcon}>{t('predictions.pickem.empty')}</EmptyState> : null}
          {data.questions.length > 0 && people.state.status === 'loading' ? (
            <StateMessage kind="loading">{t('predictions.pickem.loading')}</StateMessage>
          ) : null}
          {people.state.status !== 'loading'
            ? data.questions.map((question) => {
                const heading = headingOf(question)
                // Un inscrit déjà choisi reste affiché même s'il ne joue plus.
                const choices = [...new Set([...eligible, ...answerIds(question.my_answer?.answer)])]
                return (
                  <PickemQuestionCard
                    key={question.id}
                    question={question}
                    heading={heading}
                    choices={choices}
                    nameOf={nameOf}
                    onRefresh={refresh}
                    footer={
                      groups.length > 0 && question.locked && !question.upcoming ? (
                        <FriendPicks
                          tournamentId={tournamentId}
                          groups={groups}
                          subject={{
                            kind: 'question',
                            id: question.id,
                            describe: (friend) => formatAnswer(question, describeAnswer(friend.answer), nameOf, t, lang),
                          }}
                        />
                      ) : null
                    }
                    actions={
                      isAdmin ? (
                        <QuestionAdminActions question={question} heading={heading} onChanged={refresh} onFeedback={setFeedback} />
                      ) : null
                    }
                  />
                )
              })
            : null}
        </SectionCard>
      ) : null}
      {data && isAdmin ? <PickemBuilder tournament={data.tournament} onChanged={refresh} /> : null}
      {data && isAdmin ? (
        <PredictionConfigSection tournament={data.tournament} steps={data.steps} onChanged={() => setConfigVersion((v) => v + 1)} />
      ) : null}
    </div>
  )
}
