import { Cancel01Icon } from '@hugeicons/core-free-icons'
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'

import { StateMessage } from '@/components/games/StateMessage'
import { Button } from '@/components/ui/button'
import { Icon } from '@/components/ui/icon'
import { Label } from '@/components/ui/label'
import { SearchableSelect } from '@/components/ui/searchable-select'
import { saveAnswer } from '@/features/predictions/api'
import { isLocked, predictionErrorKey } from '@/features/predictions/errors'
import { outcomeLabelKey } from '@/features/predictions/labels'
import { answerIds } from '@/features/predictions/status'
import type { PickemAnswer, PickemQuestionView } from '@/features/predictions/types'
import { formatDateTime, formatPoints } from '@/features/tournaments/format'
import { useAnnouncement } from '@/hooks/use-announcement'
import { useCountdown } from '@/hooks/use-countdown'
import { useI18n, type MessageKey } from '@/i18n/context'
import { OutcomeBadge, StatusBadge } from './PredictionBadges'

// Au-delà, une liste filtrable remplace les choix affichés un par un.
const INLINE_CHOICES = 8

// Question du Pick'em : réponse jusqu'à sa fermeture, puis bonne réponse et points gagnés.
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
  const [draft, setDraft] = useState<string[] | null>(null)
  // Réponse à jour après une écriture, oubliée dès que le serveur renvoie une nouvelle version.
  const [local, setLocal] = useState<{ base: PickemQuestionView; answer: PickemAnswer } | null>(null)
  const [refusedFor, setRefusedFor] = useState<PickemQuestionView | null>(null)
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; key: MessageKey } | null>(null)

  const answer = local?.base === question ? local.answer : question.my_answer
  const answered = answerIds(answer?.answer)
  const multiple = question.kind === 'step_qualifiers'
  const locked = question.locked || refusedFor === question
  const correct = question.correct_participant_ids
  const selected = draft ?? answered
  const canSave = !busy && !locked && selected.length > 0 && selected.length <= question.expected
  // Ouverture ou fermeture : le serveur est relu à l'échéance.
  useCountdown(question.upcoming ? question.opens_at : locked ? null : question.locks_at, onRefresh)

  const { message, announce } = useAnnouncement()
  const seen = useRef<string | null>(null)
  const outcome = answer?.outcome ?? 'pending'
  const points = answer?.points ?? 0
  const closed = locked && !question.upcoming
  useEffect(() => {
    const current = `${closed} ${outcome} ${points}`
    const previous = seen.current
    seen.current = current
    if (previous === null || previous === current) return
    if (outcome !== 'pending') {
      announce(`${heading} ${t('predictions.resultPoints', { result: t(outcomeLabelKey(outcome)), points: formatPoints(lang, points) })}`)
    } else if (closed) {
      announce(`${heading} ${t('predictions.pickem.locked')}`)
    }
  }, [closed, outcome, points, heading, announce, t, lang])

  function pick(id: string) {
    setFeedback(null)
    if (!multiple) setDraft([id])
    else if (selected.includes(id)) setDraft(selected.filter((other) => other !== id))
    else if (selected.length < question.expected) setDraft([...selected, id])
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!canSave) return
    setBusy(true)
    setFeedback(null)
    try {
      const saved = await saveAnswer(
        question.tournament_id,
        question.id,
        multiple ? { participant_ids: selected } : { participant_id: selected[0] },
      )
      setLocal({ base: question, answer: saved })
      setDraft(null)
      setFeedback({ kind: 'success', key: 'predictions.pickem.saved' })
    } catch (error) {
      setFeedback({ kind: 'error', key: predictionErrorKey(error) })
      if (isLocked(error)) {
        setRefusedFor(question)
        setDraft(null)
      }
    } finally {
      setBusy(false)
      onRefresh()
    }
  }

  const status = question.upcoming ? (
    <StatusBadge status="locked" label={t('predictions.pickem.opens', { date: formatDateTime(lang, question.opens_at) })} />
  ) : correct ? (
    <StatusBadge status="resolved" label={t(correct.length > 0 ? 'predictions.pickem.resolved' : 'predictions.pickem.void')} />
  ) : locked ? (
    <StatusBadge status="locked" label={t('predictions.pickem.locked')} />
  ) : (
    <StatusBadge status="open" label={t('predictions.pickem.closes', { date: formatDateTime(lang, question.locks_at) })} />
  )

  const names = (ids: readonly string[]) => ids.map(nameOf).join(', ')
  const helpId = `${prefix}-help`
  return (
    <article aria-labelledby={`${prefix}-title`} className="grid content-start gap-3 rounded-xl bg-background/60 p-4 ring-1 ring-foreground/10 dark:bg-input/20">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 id={`${prefix}-title`} className="font-semibold">
          {heading}
        </h3>
        <div className="flex flex-wrap items-center gap-2">
          {status}
          {answer && answer.outcome !== 'pending' ? <OutcomeBadge outcome={answer.outcome} points={answer.points} /> : null}
        </div>
      </div>
      <p role="status" className="sr-only">
        {message}
      </p>
      <p className="text-sm text-muted-foreground">{t('predictions.pickem.worth', { points: formatPoints(lang, question.points) })}</p>
      {actions}
      {feedback ? <StateMessage kind={feedback.kind}>{t(feedback.key)}</StateMessage> : null}

      {question.upcoming ? null : locked ? (
        <dl className="grid gap-2 text-sm">
          <div>
            <dt className="text-muted-foreground">{t('predictions.pickem.yours')}</dt>
            <dd className="font-medium">{answered.length > 0 ? names(answered) : t('predictions.pickem.noAnswer')}</dd>
          </div>
          {correct && correct.length > 0 ? (
            <div>
              <dt className="text-muted-foreground">{t('predictions.pickem.correct')}</dt>
              <dd className="font-medium">{names(correct)}</dd>
            </div>
          ) : null}
        </dl>
      ) : choices.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('predictions.pickem.noParticipants')}</p>
      ) : (
        <form className="grid gap-3" onSubmit={(event) => void submit(event)}>
          <p id={helpId} className="text-sm text-muted-foreground">
            {multiple
              ? t('predictions.pickem.chooseUpTo', { count: question.expected, selected: selected.length })
              : t('predictions.pickem.chooseOne')}
          </p>
          {choices.length > INLINE_CHOICES ? (
            <div className="grid gap-2">
              {multiple && selected.length > 0 ? (
                <ul aria-label={t('predictions.pickem.yours')} className="flex flex-wrap gap-2">
                  {selected.map((id) => (
                    <li key={id}>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        aria-label={t('predictions.pickem.remove', { name: nameOf(id) })}
                        disabled={busy}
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
                <Label htmlFor={`${prefix}-choice`}>{t('predictions.pickem.choose')}</Label>
                <SearchableSelect
                  id={`${prefix}-choice`}
                  options={choices.filter((id) => !multiple || !selected.includes(id)).map((id) => ({ value: id, label: nameOf(id) }))}
                  value={multiple ? '' : (selected[0] ?? '')}
                  placeholder={t('predictions.pickem.choose')}
                  noResultsLabel={t('common.noResults')}
                  disabled={busy || (multiple && selected.length >= question.expected)}
                  aria-describedby={helpId}
                  onChange={pick}
                />
              </div>
            </div>
          ) : (
            <fieldset aria-labelledby={`${prefix}-title`} aria-describedby={helpId} className="grid gap-2 sm:grid-cols-2">
              {choices.map((id) => (
                <label
                  key={id}
                  className="flex min-h-10 min-w-0 cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm ring-1 ring-foreground/15 has-checked:bg-primary/5 has-checked:ring-2 has-checked:ring-primary has-disabled:cursor-not-allowed has-disabled:opacity-60 has-focus-visible:ring-3 has-focus-visible:ring-ring/50"
                >
                  <input
                    type={multiple ? 'checkbox' : 'radio'}
                    name={`${prefix}-answer`}
                    value={id}
                    checked={selected.includes(id)}
                    disabled={busy || (multiple && !selected.includes(id) && selected.length >= question.expected)}
                    onChange={() => pick(id)}
                    className="size-4 shrink-0 accent-primary"
                  />
                  <span className="truncate">{nameOf(id)}</span>
                </label>
              ))}
            </fieldset>
          )}
          <Button type="submit" className="justify-self-start" disabled={!canSave}>
            {t(busy ? 'predictions.pickem.saving' : answer ? 'predictions.pickem.update' : 'predictions.pickem.save')}
          </Button>
        </form>
      )}
    </article>
  )
}
