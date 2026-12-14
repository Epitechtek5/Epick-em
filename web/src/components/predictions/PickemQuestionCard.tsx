import { Cancel01Icon } from '@hugeicons/core-free-icons'
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'

import { StateMessage } from '@/components/games/StateMessage'
import { Button } from '@/components/ui/button'
import { Icon } from '@/components/ui/icon'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect } from '@/components/ui/native-select'
import { SearchableSelect } from '@/components/ui/searchable-select'
import { saveAnswer } from '@/features/predictions/api'
import { isLocked, predictionErrorKey } from '@/features/predictions/errors'
import { cancellationLabelKey, outcomeLabelKey } from '@/features/predictions/labels'
import {
  answerInput,
  correctAnswer,
  describeAnswer,
  initialDraft,
  needsParticipants,
  questionStatus,
  type AnswerDisplay,
  type PickemDraft,
} from '@/features/predictions/pickem'
import type { PickemAnswer, PickemQuestionView } from '@/features/predictions/types'
import { formatDateTime, formatPoints } from '@/features/tournaments/format'
import { useAnnouncement } from '@/hooks/use-announcement'
import { useCountdown } from '@/hooks/use-countdown'
import { useI18n, type MessageKey } from '@/i18n/context'
import { OutcomeBadge, StatusBadge } from './PredictionBadges'

// Au-delà, une liste filtrable remplace les choix affichés un par un.
const INLINE_CHOICES = 8

const CHOICE =
  'flex min-h-10 min-w-0 cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm ring-1 ring-foreground/15 has-checked:bg-primary/5 has-checked:ring-2 has-checked:ring-primary has-disabled:cursor-not-allowed has-disabled:opacity-60 has-focus-visible:ring-3 has-focus-visible:ring-ring/50'

// Question du Pick'em : réponse jusqu'à sa fermeture, puis bonne réponse et points gagnés. Toutes
// les familles : inscrit(s), classement ordonné, option, nombre entier, oui/non.
export function PickemQuestionCard({
  question,
  heading,
  choices,
  nameOf,
  onRefresh,
  actions,
}: {
  question: PickemQuestionView
  heading: string
  // Inscrits proposés.
  choices: readonly string[]
  nameOf: (participantId: string) => string
  onRefresh: () => void
  actions?: ReactNode
}) {
  const { t, lang } = useI18n()
  const prefix = useId()
  const [draft, setDraft] = useState<PickemDraft | undefined>(undefined)
  // Réponse à jour après une écriture, oubliée dès que le serveur renvoie une nouvelle version.
  const [local, setLocal] = useState<{ base: PickemQuestionView; answer: PickemAnswer } | null>(null)
  const [refusedFor, setRefusedFor] = useState<PickemQuestionView | null>(null)
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; key: MessageKey } | null>(null)

  const answer = local?.base === question ? local.answer : question.my_answer
  const current = { ...question, my_answer: answer }
  const status = questionStatus(question)
  const unsupported = question.supported === false
  const locked = question.locked || refusedFor === question || status !== 'pending'
  const correct = correctAnswer(question)
  const selected = draft === undefined ? initialDraft(current) : draft
  const body = answerInput(question, selected, choices)
  const canSave = !busy && !locked && !unsupported && body !== null
  // Ouverture ou fermeture : le serveur est relu à l'échéance.
  useCountdown(question.upcoming ? question.opens_at : locked ? null : question.locks_at, onRefresh)

  const { message, announce } = useAnnouncement()
  const seen = useRef<string | null>(null)
  const outcome = answer?.outcome ?? 'pending'
  const points = answer?.points ?? 0
  const closed = locked && !question.upcoming
  useEffect(() => {
    const now = `${closed} ${status} ${outcome} ${points}`
    const previous = seen.current
    seen.current = now
    if (previous === null || previous === now) return
    if (status === 'cancelled') {
      announce(`${heading} ${t('predictions.pickem.cancelled')}. ${t(cancellationLabelKey(question.cancellation_reason))}`)
    } else if (outcome !== 'pending') {
      announce(`${heading} ${t('predictions.resultPoints', { result: t(outcomeLabelKey(outcome)), points: formatPoints(lang, points) })}`)
    } else if (closed) {
      announce(`${heading} ${t('predictions.pickem.locked')}`)
    }
  }, [closed, status, outcome, points, heading, question.cancellation_reason, announce, t, lang])

  function change(next: PickemDraft) {
    setFeedback(null)
    setDraft(next)
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!canSave || !body) return
    setBusy(true)
    setFeedback(null)
    try {
      const saved = await saveAnswer(question.tournament_id, question.id, body)
      setLocal({ base: question, answer: saved })
      setDraft(undefined)
      setFeedback({ kind: 'success', key: 'predictions.pickem.saved' })
    } catch (error) {
      setFeedback({ kind: 'error', key: predictionErrorKey(error) })
      if (isLocked(error)) {
        setRefusedFor(question)
        setDraft(undefined)
      }
    } finally {
      setBusy(false)
      onRefresh()
    }
  }

  const badge = question.upcoming ? (
    <StatusBadge status="locked" label={t('predictions.pickem.opens', { date: formatDateTime(lang, question.opens_at) })} />
  ) : status === 'cancelled' ? (
    <StatusBadge status="resolved" label={t('predictions.pickem.cancelled')} />
  ) : status === 'resolved' ? (
    <StatusBadge status="resolved" label={t('predictions.pickem.resolved')} />
  ) : locked ? (
    <StatusBadge status="locked" label={t('predictions.pickem.locked')} />
  ) : (
    <StatusBadge status="open" label={t('predictions.pickem.closes', { date: formatDateTime(lang, question.locks_at) })} />
  )

  const format = (display: AnswerDisplay) => formatAnswer(question, display, nameOf, t, lang)
  const yours = describeAnswer(answer?.answer)
  const helpId = `${prefix}-help`
  return (
    <article aria-labelledby={`${prefix}-title`} className="grid content-start gap-3 rounded-xl bg-background/60 p-4 ring-1 ring-foreground/10 dark:bg-input/20">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 id={`${prefix}-title`} className="font-semibold">
          {heading}
        </h3>
        <div className="flex flex-wrap items-center gap-2">
          {badge}
          {answer && answer.outcome !== 'pending' ? <OutcomeBadge outcome={answer.outcome} points={answer.points} /> : null}
        </div>
      </div>
      <p role="status" className="sr-only">
        {message}
      </p>
      <p className="text-sm text-muted-foreground">
        {t('predictions.pickem.worth', { points: formatPoints(lang, question.points) })}
        {question.kind === 'step_qualifiers' && question.expected > 1 ? ` · ${t('predictions.pickem.shared', { count: question.expected })}` : null}
      </p>
      {actions}
      {feedback ? <StateMessage kind={feedback.kind}>{t(feedback.key)}</StateMessage> : null}
      {status === 'cancelled' ? (
        <p className="rounded-lg bg-muted p-3 text-sm">
          <span className="font-medium">{t('predictions.pickem.cancelledReason')}</span> {t(cancellationLabelKey(question.cancellation_reason))}
        </p>
      ) : null}

      {question.upcoming ? null : locked || unsupported ? (
        <div className="grid gap-2 text-sm">
          {unsupported && !locked ? <p className="text-muted-foreground">{t('predictions.pickem.unsupported')}</p> : null}
          <dl className="grid gap-2">
            <div>
              <dt className="text-muted-foreground">{t('predictions.pickem.yours')}</dt>
              <dd className="font-medium">{answer ? format(yours) : t('predictions.pickem.noAnswer')}</dd>
            </div>
            {correct && status === 'resolved' ? (
              <div>
                <dt className="text-muted-foreground">{t('predictions.pickem.correct')}</dt>
                <dd className="font-medium">{format(describeAnswer(correct))}</dd>
              </div>
            ) : null}
          </dl>
          {status === 'pending' && locked && answer ? <p className="text-muted-foreground">{t('predictions.outcome.pending')}</p> : null}
        </div>
      ) : needsParticipants(question) && choices.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('predictions.pickem.noParticipants')}</p>
      ) : (
        <form className="grid gap-3" onSubmit={(event) => void submit(event)}>
          <AnswerEditor
            question={question}
            draft={selected}
            choices={choices}
            nameOf={nameOf}
            disabled={busy}
            titleId={`${prefix}-title`}
            helpId={helpId}
            idPrefix={prefix}
            onChange={change}
          />
          <Button type="submit" className="justify-self-start" disabled={!canSave}>
            {t(busy ? 'predictions.pickem.saving' : answer ? 'predictions.pickem.update' : 'predictions.pickem.save')}
          </Button>
        </form>
      )}
    </article>
  )
}

function formatAnswer(
  question: PickemQuestionView,
  { participantIds, choices, value }: AnswerDisplay,
  nameOf: (id: string) => string,
  t: (key: MessageKey, params?: Record<string, string | number>) => string,
  lang: string,
): string {
  if (participantIds) {
    return question.kind === 'ranking'
      ? participantIds.map((id, index) => t('predictions.match.position', { rank: index + 1, name: nameOf(id) })).join(', ')
      : participantIds.map(nameOf).join(', ')
  }
  if (choices) return choices.map((key) => question.options?.find((option) => option.key === key)?.label ?? key).join(', ')
  if (typeof value === 'boolean') return t(value ? 'predictions.pickem.yes' : 'predictions.pickem.no')
  if (typeof value === 'number') return formatPoints(lang, value)
  return t('predictions.pickem.noAnswer')
}

function AnswerEditor({
  question,
  draft,
  choices,
  nameOf,
  disabled,
  titleId,
  helpId,
  idPrefix,
  onChange,
}: {
  question: PickemQuestionView
  draft: PickemDraft
  choices: readonly string[]
  nameOf: (id: string) => string
  disabled: boolean
  titleId: string
  helpId: string
  idPrefix: string
  onChange: (draft: PickemDraft) => void
}) {
  const { t } = useI18n()
  const help = (key: MessageKey, params?: Record<string, string | number>) => (
    <p id={helpId} className="text-sm text-muted-foreground">
      {t(key, params)}
    </p>
  )

  if (question.kind === 'yes_no') {
    return (
      <fieldset aria-labelledby={titleId} className="grid gap-2 sm:grid-cols-2">
        {[true, false].map((yes) => (
          <label key={String(yes)} className={CHOICE}>
            <input
              type="radio"
              name={`${idPrefix}-answer`}
              checked={draft === yes}
              disabled={disabled}
              onChange={() => onChange(yes)}
              className="size-4 shrink-0 accent-primary"
            />
            {t(yes ? 'predictions.pickem.yes' : 'predictions.pickem.no')}
          </label>
        ))}
      </fieldset>
    )
  }

  if (question.kind === 'total') {
    const value = typeof draft === 'string' ? draft : ''
    const invalid = value.trim() !== '' && answerInput(question, value, choices) === null
    return (
      <div className="grid gap-1">
        <Label htmlFor={`${idPrefix}-count`}>{t('predictions.pickem.count')}</Label>
        <Input
          id={`${idPrefix}-count`}
          type="number"
          inputMode="numeric"
          min={0}
          step={1}
          className="max-w-48"
          value={value}
          disabled={disabled}
          aria-invalid={invalid ? true : undefined}
          aria-describedby={helpId}
          onChange={(event) => onChange(event.target.value)}
        />
        <p id={helpId} className={invalid ? 'text-sm text-destructive' : 'text-sm text-muted-foreground'}>
          {t(invalid ? 'predictions.pickem.countInvalid' : 'predictions.pickem.countHelp')}
        </p>
      </div>
    )
  }

  if (question.kind === 'most_picked') {
    const options = question.options ?? []
    if (options.length === 0) return <p className="text-sm text-muted-foreground">{t('predictions.pickem.noOptions')}</p>
    return (
      <fieldset aria-labelledby={titleId} className="grid gap-2 sm:grid-cols-2">
        {options.map((option) => (
          <label key={option.key} className={CHOICE}>
            <input
              type="radio"
              name={`${idPrefix}-answer`}
              value={option.key}
              checked={draft === option.key}
              disabled={disabled}
              onChange={() => onChange(option.key)}
              className="size-4 shrink-0 accent-primary"
            />
            <span className="truncate">{option.label}</span>
          </label>
        ))}
      </fieldset>
    )
  }

  if (question.kind === 'ranking') {
    const picked = Array.isArray(draft) ? draft : []
    const ranks = Array.from({ length: question.expected }, (_, index) => (choices.includes(picked[index]) ? picked[index] : ''))
    const filled = ranks.filter(Boolean).length
    return (
      <fieldset aria-labelledby={titleId} aria-describedby={helpId} className="grid gap-2">
        {help('predictions.pickem.rankingHelp', { count: question.expected })}
        <ol className="grid gap-2">
          {ranks.map((value, index) => (
            <li key={index} className="flex items-center gap-3">
              <Label htmlFor={`${idPrefix}-rank-${index}`} className="w-20 shrink-0">
                {t('predictions.pickem.rank', { rank: index + 1 })}
              </Label>
              <NativeSelect
                id={`${idPrefix}-rank-${index}`}
                className="h-9 w-full max-w-sm"
                value={value}
                disabled={disabled}
                onChange={(event) => onChange(ranks.map((previous, i) => (i === index ? event.target.value : previous === event.target.value ? '' : previous)))}
              >
                <option value="">{t('predictions.pickem.choose')}</option>
                {choices.map((id) => (
                  <option key={id} value={id}>
                    {nameOf(id)}
                  </option>
                ))}
              </NativeSelect>
            </li>
          ))}
        </ol>
        <p className="text-sm text-muted-foreground" aria-live="polite">
          {t('predictions.pickem.ranksFilled', { filled, total: ranks.length })}
        </p>
      </fieldset>
    )
  }

  const multiple = question.kind === 'step_qualifiers'
  const selected = Array.isArray(draft) ? draft : typeof draft === 'string' && draft ? [draft] : []
  function pick(id: string) {
    if (!multiple) onChange(id)
    else if (selected.includes(id)) onChange(selected.filter((other) => other !== id))
    else if (selected.length < question.expected) onChange([...selected, id])
  }
  const helpText = multiple
    ? help('predictions.pickem.chooseUpTo', { count: question.expected, selected: selected.length })
    : help('predictions.pickem.chooseOne')

  if (choices.length > INLINE_CHOICES) {
    return (
      <div className="grid gap-2">
        {helpText}
        {multiple && selected.length > 0 ? (
          <ul aria-label={t('predictions.pickem.yours')} className="flex flex-wrap gap-2">
            {selected.map((id) => (
              <li key={id}>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  aria-label={t('predictions.pickem.remove', { name: nameOf(id) })}
                  disabled={disabled}
                  onClick={() => pick(id)}
                >
                  {nameOf(id)}
                  <Icon icon={Cancel01Icon} />
                </Button>
              </li>
            ))}
          </ul>
        ) : null}
        <div className="grid gap-1">
          <Label htmlFor={`${idPrefix}-choice`}>{t('predictions.pickem.choose')}</Label>
          <SearchableSelect
            id={`${idPrefix}-choice`}
            options={choices.filter((id) => !multiple || !selected.includes(id)).map((id) => ({ value: id, label: nameOf(id) }))}
            value={multiple ? '' : (selected[0] ?? '')}
            placeholder={t('predictions.pickem.choose')}
            noResultsLabel={t('common.noResults')}
            disabled={disabled || (multiple && selected.length >= question.expected)}
            aria-describedby={helpId}
            onChange={pick}
          />
        </div>
      </div>
    )
  }

  return (
    <>
      {helpText}
      <fieldset aria-labelledby={titleId} aria-describedby={helpId} className="grid gap-2 sm:grid-cols-2">
        {choices.map((id) => (
          <label key={id} className={CHOICE}>
            <input
              type={multiple ? 'checkbox' : 'radio'}
              name={`${idPrefix}-answer`}
              value={id}
              checked={selected.includes(id)}
              disabled={disabled || (multiple && !selected.includes(id) && selected.length >= question.expected)}
              onChange={() => pick(id)}
              className="size-4 shrink-0 accent-primary"
            />
            <span className="truncate">{nameOf(id)}</span>
          </label>
        ))}
      </fieldset>
    </>
  )
}
