import { HelpCircleIcon } from '@hugeicons/core-free-icons'

import { EmptyState, SectionCard } from '@/components/common/page-blocks'
import { StatusBadge } from '@/components/predictions/PredictionBadges'
import { ShareList, type ShareEntry } from '@/components/predictions/ShareList'
import { decidedAnswers, isClosed } from '@/features/dashboard/audience'
import { useLiveDashboard } from '@/features/dashboard/context'
import type { QuestionState, QuestionStats } from '@/features/dashboard/types'
import { listQuestions } from '@/features/predictions/api'
import { questionHeading } from '@/features/predictions/headings'
import { cancellationLabelKey } from '@/features/predictions/labels'
import type { PredictionStatus } from '@/features/predictions/status'
import type { PickemQuestionView } from '@/features/predictions/types'
import { formatPoints } from '@/features/tournaments/format'
import { useAsyncResource } from '@/hooks/use-async-resource'
import type { Identity } from '@/hooks/use-participant-identities'
import { useI18n, type MessageKey } from '@/i18n/context'
import { cn } from '@/lib/utils'

// Choix affichés par question : au-delà, un écran projeté ne se lit plus.
const MAX_CHOICES = 5

const STATES: Record<QuestionState, { status: PredictionStatus; label: MessageKey }> = {
  upcoming: { status: 'locked', label: 'liveDashboard.audience.state.upcoming' },
  open: { status: 'open', label: 'liveDashboard.audience.state.open' },
  pending: { status: 'locked', label: 'liveDashboard.audience.state.pending' },
  resolved: { status: 'resolved', label: 'liveDashboard.audience.state.resolved' },
  cancelled: { status: 'resolved', label: 'liveDashboard.audience.state.cancelled' },
}

const COUNTS = [
  ['correct', 'predictions.outcome.correct'],
  ['partial', 'predictions.outcome.partial'],
  ['incorrect', 'predictions.outcome.incorrect'],
  ['pending', 'predictions.outcome.pending'],
  ['void', 'predictions.outcome.void'],
] as const

function QuestionCard({
  question,
  details,
  stepPosition,
  identity,
  projection,
}: {
  question: QuestionStats
  // Libellés de la statistique et des options, quand ils ont pu être lus.
  details: PickemQuestionView | undefined
  stepPosition: number | undefined
  identity: (participantId: string) => Identity
  projection: boolean
}) {
  const i18n = useI18n()
  const { t, lang } = i18n
  const percent = new Intl.NumberFormat(lang, { style: 'percent', maximumFractionDigits: 1 })
  const id = `audience-question-${question.question_id}`
  const closed = isClosed(question)
  const decided = decidedAnswers(question)
  const small = projection ? 'text-base' : 'text-sm'

  const choiceName = (key: string): string => {
    switch (question.kind) {
      case 'most_picked':
        return details?.options?.find((option) => option.key === key)?.label ?? key
      case 'total':
        return formatPoints(lang, Number(key))
      case 'yes_no':
        return t(key === 'true' ? 'predictions.pickem.yes' : 'predictions.pickem.no')
      default:
        return identity(key).name
    }
  }
  const choices: ShareEntry[] = closed
    ? Object.entries(question.split)
        .map(([key, count]) => ({ key, name: choiceName(key), count }))
        .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, lang, { numeric: true }))
    : []
  const multiple = question.kind === 'step_qualifiers' || question.kind === 'ranking'

  return (
    <article aria-labelledby={id} className="grid h-full grid-cols-1 content-start gap-3 rounded-xl bg-background/70 p-4 ring-1 ring-foreground/10 dark:bg-input/20">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 id={id} className={cn('min-w-0 font-semibold', projection && 'text-lg')}>
          {questionHeading(i18n, question, { stepPosition, statLabel: details?.stat_label })}
        </h3>
        <StatusBadge status={STATES[question.state].status} label={t(STATES[question.state].label)} />
      </div>
      <p className={cn('text-muted-foreground', small)}>
        {question.answers > 0 ? t('liveDashboard.audience.answers', { count: question.answers }) : t('liveDashboard.audience.noAnswers')}
      </p>
      {question.state === 'cancelled' ? (
        <p className={small}>
          {t('predictions.pickem.cancelledReason')} {t(cancellationLabelKey(question.cancellation_reason))}
        </p>
      ) : null}
      {question.state === 'open' ? <p className={small}>{t('liveDashboard.audience.answersHidden')}</p> : null}
      {question.state === 'pending' ? <p className={small}>{t('liveDashboard.audience.ratePending')}</p> : null}

      {question.state === 'resolved' && question.success_rate !== null ? (
        <div className="grid gap-1">
          <p className="flex flex-wrap items-baseline gap-x-2">
            <span className={cn('font-bold tabular-nums', projection ? 'text-5xl' : 'text-3xl')}>{percent.format(question.success_rate)}</span>
            <span className={small}>{t('liveDashboard.audience.successRate')}</span>
          </p>
          <p className={cn('text-muted-foreground', small)}>
            {t('liveDashboard.audience.successDetail', { correct: question.correct, decided })}
          </p>
        </div>
      ) : null}
      {question.state === 'resolved' && question.success_rate === null && question.answers > 0 ? (
        <p className={small}>{t('liveDashboard.audience.noDecided')}</p>
      ) : null}

      {closed && question.answers > 0 ? (
        <dl className={cn('flex flex-wrap gap-x-4 gap-y-1', small)}>
          {COUNTS.filter(([key]) => question[key] > 0).map(([key, label]) => (
            <div key={key} className="flex gap-1.5">
              <dt className="text-muted-foreground">{t(label)}</dt>
              <dd className="font-semibold tabular-nums">{question[key]}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      {choices.length > 0 ? (
        <div className="grid grid-cols-1 gap-2 border-t pt-3">
          <p className={cn('font-medium', small)}>{t('liveDashboard.audience.choices')}</p>
          {multiple ? <p className="text-sm text-muted-foreground">{t('liveDashboard.audience.multipleChoices')}</p> : null}
          <ShareList label={t('liveDashboard.audience.choices')} entries={choices.slice(0, MAX_CHOICES)} total={question.answers} large={projection} />
          {choices.length > MAX_CHOICES ? (
            <p className="text-sm text-muted-foreground">{t('liveDashboard.audience.otherChoices', { count: choices.length - MAX_CHOICES })}</p>
          ) : null}
        </div>
      ) : null}
    </article>
  )
}

// Réussite de l'audience à chaque question du Pick'em. Les nombres et le taux sont ceux du
// serveur ; les choix n'apparaissent qu'une fois la question fermée.
export function AudienceQuestions({ identity }: { identity: (participantId: string) => Identity }) {
  const { t } = useI18n()
  const dashboard = useLiveDashboard()
  const questions = dashboard?.snapshot.questions ?? []
  const tournamentId = dashboard?.tournamentId ?? ''
  // L'instantané ne donne que la clé d'une statistique ou d'une option : leurs libellés viennent
  // de la liste des questions. Sans elle, la clé reste lisible.
  const labelled = questions.filter((question) => question.kind === 'most_picked' || question.params.stat).map((question) => question.question_id)
  const { state } = useAsyncResource<PickemQuestionView[]>(
    (signal) => (labelled.length > 0 ? listQuestions(tournamentId, signal) : Promise.resolve([])),
    [tournamentId, labelled.join(' ')],
  )
  if (!dashboard) return null
  const details = new Map((state.status === 'success' ? state.data : []).map((question) => [question.id, question]))
  const positions = new Map(dashboard.snapshot.steps.map((step) => [step.id, step.position]))

  return (
    <SectionCard
      id="live-questions-title"
      icon={HelpCircleIcon}
      title={t('liveDashboard.audience.questionsTitle')}
      subtitle={t('liveDashboard.audience.questionsHint')}
    >
      {questions.length === 0 ? (
        <EmptyState icon={HelpCircleIcon}>{t('predictions.pickem.empty')}</EmptyState>
      ) : (
        <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {questions.map((question) => (
            <li key={question.question_id} className="min-w-0">
              <QuestionCard
                question={question}
                details={details.get(question.question_id)}
                stepPosition={question.params.step_id ? positions.get(question.params.step_id) : undefined}
                identity={identity}
                projection={dashboard.projection}
              />
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  )
}
