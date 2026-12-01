import { Add01Icon, Edit02Icon, Wrench01Icon } from '@hugeicons/core-free-icons'
import { useId, useState, type FormEvent, type ReactNode } from 'react'

import { EmptyState, SectionCard } from '@/components/common/page-blocks'
import { ConfirmDeleteDialog } from '@/components/common/ConfirmDeleteDialog'
import { StateMessage } from '@/components/games/StateMessage'
import { Button } from '@/components/ui/button'
import { Icon } from '@/components/ui/icon'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect } from '@/components/ui/native-select'
import { createQuestion, deleteQuestion, listTemplates, updateQuestion } from '@/features/predictions/api'
import { isLocked, predictionErrorKey, questionFieldErrors, type QuestionErrors, type QuestionField } from '@/features/predictions/errors'
import { questionLabelKey } from '@/features/predictions/labels'
import type { PickemQuestionView, QuestionChanges, QuestionKind } from '@/features/predictions/types'
import { POINTS_MAX, POINTS_MIN, toQuestionInput, validateQuestion, validPoints, type QuestionValues } from '@/features/predictions/validation'
import type { Tournament } from '@/features/tournaments/types'
import { fromLocalInput, toLocalInput } from '@/features/tournaments/validation'
import { useAsyncResource } from '@/hooks/use-async-resource'
import { useI18n, type MessageKey } from '@/i18n/context'
import { ApiError } from '@/lib/api/http'
import { useAuth } from '@/lib/auth/auth-context'

type Feedback = { kind: 'success' | 'error'; key: MessageKey }

function Field({ id, label, hint, error, children }: { id: string; label: string; hint?: string; error?: MessageKey; children: ReactNode }) {
  const { t } = useI18n()
  return (
    <div className="grid content-start gap-1">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint ? (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-error`} className="text-sm text-destructive">
          <span className="sr-only">{t('common.error')} </span>
          {t(error)}
        </p>
      ) : null}
    </div>
  )
}

const describedBy = (id: string, hint: boolean, error?: MessageKey) =>
  [hint ? `${id}-hint` : '', error ? `${id}-error` : ''].filter(Boolean).join(' ') || undefined

// Construction du Pick'em (administrateur) : modèles que le serveur sait résoudre pour ce tournoi.
export function PickemBuilder({ tournament, onChanged }: { tournament: Tournament; onChanged: () => void }) {
  const { t } = useI18n()
  const { refreshRole } = useAuth()
  const prefix = useId()
  const { state, reload, refresh } = useAsyncResource((signal) => listTemplates(tournament.id, signal), [tournament.id])
  const templates = state.status === 'success' ? state.data : []
  const available = templates.filter((template) => template.available)
  const unavailable = templates.filter((template) => !template.available)

  // Par défaut comme le serveur : points du modèle, fermeture au début du tournoi s'il est à venir.
  const [edited, setEdited] = useState<Partial<QuestionValues>>({})
  const [now] = useState(() => Date.now())
  const kind = available.some((template) => template.kind === edited.kind) ? (edited.kind as QuestionKind) : (available[0]?.kind ?? '')
  const template = available.find((candidate) => candidate.kind === kind)
  const steps = template?.steps ?? []
  const values: QuestionValues = {
    kind,
    step_id: steps.some((step) => step.step_id === edited.step_id) ? (edited.step_id as string) : (steps[0]?.step_id ?? ''),
    points: edited.points ?? String(template?.default_points ?? ''),
    opens_at: edited.opens_at ?? '',
    locks_at: edited.locks_at ?? (Date.parse(tournament.start_date) > now ? toLocalInput(tournament.start_date) : ''),
  }
  const [errors, setErrors] = useState<QuestionErrors>({})
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState<Feedback | null>(null)

  const id = (field: QuestionField) => `${prefix}-${field}`
  function edit(changes: Partial<QuestionValues>) {
    setFeedback(null)
    setEdited((current) => ({ ...current, ...changes }))
  }

  function fail(found: QuestionErrors) {
    setErrors(found)
    const first = (['kind', 'step', 'points', 'opens_at', 'locks_at'] as const).find((field) => found[field])
    if (first) document.getElementById(id(first))?.focus()
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    setFeedback(null)
    const found = validateQuestion(values, steps)
    if (Object.keys(found).length > 0) {
      fail(found)
      return
    }
    setErrors({})
    setBusy(true)
    try {
      await createQuestion(tournament.id, toQuestionInput(values))
      setEdited({})
      setFeedback({ kind: 'success', key: 'predictions.builder.added' })
      onChanged()
    } catch (error) {
      if (error instanceof ApiError && error.status === 403) void refreshRole()
      const fields = questionFieldErrors(error)
      if (fields) fail(fields)
      else setFeedback({ kind: 'error', key: predictionErrorKey(error) })
      refresh()
    } finally {
      setBusy(false)
    }
  }

  return (
    <SectionCard id="pickem-builder-title" icon={Wrench01Icon} title={t('predictions.builder.title')} subtitle={t('predictions.builder.hint')}>
      {feedback ? <StateMessage kind={feedback.kind}>{t(feedback.key)}</StateMessage> : null}
      {state.status === 'loading' ? <StateMessage kind="loading">{t('predictions.builder.loading')}</StateMessage> : null}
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
      {state.status === 'success' && available.length === 0 ? <EmptyState icon={Wrench01Icon}>{t('predictions.builder.none')}</EmptyState> : null}
      {available.length > 0 ? (
        <form noValidate className="grid gap-4" onSubmit={(event) => void submit(event)}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id={id('kind')} label={t('predictions.builder.template')} error={errors.kind}>
              <NativeSelect
                id={id('kind')}
                value={values.kind}
                aria-invalid={errors.kind ? true : undefined}
                aria-describedby={describedBy(id('kind'), false, errors.kind)}
                // Les points par défaut suivent le modèle.
                onChange={(event) => edit({ kind: event.target.value as QuestionKind, points: undefined })}
              >
                {available.map((candidate) => (
                  <option key={candidate.kind} value={candidate.kind}>
                    {t(questionLabelKey(candidate.kind))}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            {values.kind === 'step_qualifiers' ? (
              <Field id={id('step')} label={t('predictions.builder.step')} error={errors.step}>
                <NativeSelect
                  id={id('step')}
                  value={values.step_id}
                  aria-invalid={errors.step ? true : undefined}
                  aria-describedby={describedBy(id('step'), false, errors.step)}
                  onChange={(event) => edit({ step_id: event.target.value })}
                >
                  {steps.map((step) => (
                    <option key={step.step_id} value={step.step_id}>
                      {t('predictions.builder.stepOption', { position: step.position, count: step.expected })}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
            ) : null}
            <Field id={id('points')} label={t('predictions.builder.points')} error={errors.points}>
              <Input
                id={id('points')}
                type="number"
                inputMode="numeric"
                min={POINTS_MIN}
                max={POINTS_MAX}
                value={values.points}
                aria-invalid={errors.points ? true : undefined}
                aria-describedby={describedBy(id('points'), false, errors.points)}
                onChange={(event) => edit({ points: event.target.value })}
              />
            </Field>
            <Field id={id('opens_at')} label={t('predictions.builder.opensAt')} hint={t('predictions.builder.opensAtHint')} error={errors.opens_at}>
              <Input
                id={id('opens_at')}
                type="datetime-local"
                value={values.opens_at}
                aria-invalid={errors.opens_at ? true : undefined}
                aria-describedby={describedBy(id('opens_at'), true, errors.opens_at)}
                onChange={(event) => edit({ opens_at: event.target.value })}
              />
            </Field>
            <Field id={id('locks_at')} label={t('predictions.builder.locksAt')} error={errors.locks_at}>
              <Input
                id={id('locks_at')}
                type="datetime-local"
                required
                value={values.locks_at}
                aria-invalid={errors.locks_at ? true : undefined}
                aria-describedby={describedBy(id('locks_at'), false, errors.locks_at)}
                onChange={(event) => edit({ locks_at: event.target.value })}
              />
            </Field>
          </div>
          <Button type="submit" className="justify-self-start" disabled={busy}>
            <Icon icon={Add01Icon} />
            {t(busy ? 'predictions.builder.adding' : 'predictions.builder.add')}
          </Button>
        </form>
      ) : null}
      {unavailable.length > 0 ? (
        <div className="grid gap-1 text-sm text-muted-foreground">
          <p className="font-medium">{t('predictions.builder.unavailable')}</p>
          {/* Raison du serveur, affichée telle quelle. */}
          <ul className="list-disc pl-5">
            {unavailable.map((candidate) => (
              <li key={candidate.kind}>
                {t(questionLabelKey(candidate.kind))}
                {candidate.reason ? ` ${candidate.reason}` : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </SectionCard>
  )
}

// Modification et suppression d'une question, possibles seulement avant son ouverture.
export function QuestionAdminActions({
  question,
  heading,
  onChanged,
  onFeedback,
}: {
  question: PickemQuestionView
  heading: string
  onChanged: () => void
  onFeedback: (feedback: Feedback) => void
}) {
  const { t } = useI18n()
  const { refreshRole } = useAuth()
  const prefix = useId()
  const [editing, setEditing] = useState(false)
  const [points, setPoints] = useState('')
  const [locksAt, setLocksAt] = useState('')
  const [errors, setErrors] = useState<QuestionErrors>({})
  const [busy, setBusy] = useState<'save' | 'delete' | null>(null)

  if (!question.upcoming) return null

  function failed(error: unknown) {
    if (error instanceof ApiError && error.status === 403) void refreshRole()
    onFeedback({ kind: 'error', key: predictionErrorKey(error) })
    if (isLocked(error)) setEditing(false)
    onChanged()
  }

  async function save(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    const found: QuestionErrors = {}
    const iso = fromLocalInput(locksAt)
    if (!validPoints(points)) found.points = 'predictions.builder.errors.points'
    if (!iso || Date.parse(iso) <= Math.max(Date.now(), Date.parse(question.opens_at))) found.locks_at = 'predictions.builder.errors.locksAt'
    setErrors(found)
    if (Object.keys(found).length > 0) {
      document.getElementById(`${prefix}-${found.points ? 'points' : 'locks'}`)?.focus()
      return
    }
    const changes: QuestionChanges = {
      ...(Number(points) !== question.points ? { points: Number(points) } : {}),
      ...(iso && locksAt !== toLocalInput(question.locks_at) ? { locks_at: iso } : {}),
    }
    setBusy('save')
    try {
      if (Object.keys(changes).length > 0) await updateQuestion(question.tournament_id, question.id, changes)
      setEditing(false)
      onFeedback({ kind: 'success', key: 'predictions.builder.saved' })
      onChanged()
    } catch (error) {
      const fields = questionFieldErrors(error)
      if (fields) setErrors(fields)
      else failed(error)
    } finally {
      setBusy(null)
    }
  }

  async function remove() {
    if (busy) return
    setBusy('delete')
    try {
      await deleteQuestion(question.tournament_id, question.id)
      onFeedback({ kind: 'success', key: 'predictions.builder.deleted' })
      onChanged()
    } catch (error) {
      failed(error)
    } finally {
      setBusy(null)
    }
  }

  return editing ? (
    <form noValidate className="grid gap-3 rounded-lg bg-muted/40 p-3" onSubmit={(event) => void save(event)}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id={`${prefix}-points`} label={t('predictions.builder.points')} error={errors.points}>
          <Input
            id={`${prefix}-points`}
            type="number"
            inputMode="numeric"
            min={POINTS_MIN}
            max={POINTS_MAX}
            value={points}
            aria-invalid={errors.points ? true : undefined}
            aria-describedby={describedBy(`${prefix}-points`, false, errors.points)}
            onChange={(event) => setPoints(event.target.value)}
          />
        </Field>
        <Field id={`${prefix}-locks`} label={t('predictions.builder.locksAt')} error={errors.locks_at}>
          <Input
            id={`${prefix}-locks`}
            type="datetime-local"
            required
            value={locksAt}
            aria-invalid={errors.locks_at ? true : undefined}
            aria-describedby={describedBy(`${prefix}-locks`, false, errors.locks_at)}
            onChange={(event) => setLocksAt(event.target.value)}
          />
        </Field>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={busy !== null}>
          {t(busy === 'save' ? 'predictions.builder.saving' : 'predictions.builder.save')}
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => setEditing(false)}>
          {t('common.cancel')}
        </Button>
      </div>
    </form>
  ) : (
    <div className="flex flex-wrap gap-2">
      <Button
        variant="outline"
        size="sm"
        aria-label={t('predictions.builder.editOf', { question: heading })}
        onClick={() => {
          setPoints(String(question.points))
          setLocksAt(toLocalInput(question.locks_at))
          setErrors({})
          setEditing(true)
        }}
      >
        <Icon icon={Edit02Icon} />
        {t('predictions.builder.edit')}
      </Button>
      <ConfirmDeleteDialog
        label={t('predictions.builder.delete')}
        busyLabel={t('predictions.builder.deleting')}
        title={t('predictions.builder.confirmDeleteTitle')}
        description={t('predictions.builder.confirmDelete', { question: heading })}
        triggerAriaLabel={t('predictions.builder.deleteOf', { question: heading })}
        size="sm"
        busy={busy !== null}
        onConfirm={() => void remove()}
      />
    </div>
  )
}
