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
import { getTournamentSource } from '@/features/external/api'
import { createQuestion, deleteQuestion, listTemplates, updateQuestion } from '@/features/predictions/api'
import {
  isLocked,
  predictionErrorKey,
  QUESTION_FIELDS,
  questionFieldErrors,
  type QuestionErrors,
  type QuestionField,
} from '@/features/predictions/errors'
import { questionHeading } from '@/features/predictions/headings'
import { familyLabelKey, metricLabelKey, predicateLabelKey, templateReasonKey } from '@/features/predictions/labels'
import { QUESTION_KINDS, type PickemQuestionView, type QuestionChanges, type QuestionKind } from '@/features/predictions/types'
import {
  needsStat,
  optionsOf,
  POINTS_MAX,
  POINTS_MIN,
  questionParams,
  RANKING_MIN,
  toQuestionInput,
  validateQuestion,
  validPoints,
  type QuestionValues,
} from '@/features/predictions/validation'
import { formatDateTime, formatPoints } from '@/features/tournaments/format'
import type { Tournament } from '@/features/tournaments/types'
import { fromLocalInput, toLocalInput } from '@/features/tournaments/validation'
import { useAsyncResource } from '@/hooks/use-async-resource'
import { useI18n, type I18nValue, type MessageKey } from '@/i18n/context'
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

const PARAM_FIELDS = ['step', 'stat', 'metric', 'predicate', 'at_least', 'size'] as const

// Construction du Pick'em (administrateur) : modèles que le serveur sait résoudre pour ce tournoi,
// leurs réglages permis (statistiques, mesures, événements) et un aperçu avant publication.
export function PickemBuilder({ tournament, onChanged }: { tournament: Tournament; onChanged: () => void }) {
  const { t, lang } = useI18n()
  const { refreshRole } = useAuth()
  const prefix = useId()
  const { state, reload, refresh } = useAsyncResource(
    async (signal) => {
      const [templates, source] = await Promise.all([
        listTemplates(tournament.id, signal),
        // Origine des données : sans elle, l'aperçu reste juste mais ne nomme pas la source.
        getTournamentSource(tournament.id, { signal }).catch(() => null),
      ])
      return { templates, source }
    },
    [tournament.id],
  )
  const templates = state.status === 'success' ? state.data.templates : []
  const source = state.status === 'success' ? state.data.source : null
  const available = QUESTION_KINDS.flatMap((kind) => templates.filter((template) => template.kind === kind && template.available))
  const unavailable = templates.filter((template) => !template.available)

  // Par défaut comme le serveur : points du modèle, fermeture au début du tournoi s'il est à venir.
  const [edited, setEdited] = useState<Partial<QuestionValues>>({})
  const [now] = useState(() => Date.now())
  const kind = available.some((template) => template.kind === edited.kind) ? (edited.kind as QuestionKind) : (available[0]?.kind ?? '')
  const template = available.find((candidate) => candidate.kind === kind)
  const steps = template?.steps ?? []
  const metrics = optionsOf(template, 'metric')
  const predicates = optionsOf(template, 'predicate')
  const stats = optionsOf(template, 'stat')
  const pick = (value: string | undefined, options: readonly { key: string }[], fallback = options[0]?.key ?? '') =>
    value !== undefined && options.some((option) => option.key === value) ? value : fallback
  const metric = pick(edited.metric, metrics)
  const predicate = pick(edited.predicate, predicates)
  const partial = { kind, metric, predicate }
  const values: QuestionValues = {
    kind,
    step_id: pick(edited.step_id, steps.map((step) => ({ key: step.step_id }))),
    metric,
    predicate,
    // `top_scorer` : vide = points du tournoi.
    stat: kind === 'top_scorer' ? (edited.stat !== undefined && (edited.stat === '' || stats.some((o) => o.key === edited.stat)) ? edited.stat : '') : pick(edited.stat, stats),
    at_least: edited.at_least ?? '1',
    size: edited.size ?? String(Math.min(3, template?.max_size ?? 3)),
    points: edited.points ?? String(template?.default_points ?? ''),
    opens_at: edited.opens_at ?? '',
    locks_at: edited.locks_at ?? (Date.parse(tournament.start_date) > now ? toLocalInput(tournament.start_date) : ''),
  }
  const [errors, setErrors] = useState<QuestionErrors>({})
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState<Feedback | null>(null)

  const id = (field: QuestionField) => `${prefix}-${field}`
  const shownParams = PARAM_FIELDS.filter((field) => {
    if (field === 'step') return kind === 'step_qualifiers'
    if (field === 'metric') return kind === 'total'
    if (field === 'predicate') return kind === 'yes_no'
    if (field === 'size') return kind === 'ranking'
    if (field === 'at_least') return kind === 'yes_no' && predicate === 'stat_threshold'
    return kind === 'top_scorer' ? stats.length > 0 : needsStat(partial)
  })

  function edit(changes: Partial<QuestionValues>) {
    setFeedback(null)
    setEdited((current) => ({ ...current, ...changes }))
  }

  function fail(found: QuestionErrors) {
    // Réglage refusé par le serveur : rattaché au premier réglage affiché.
    const placed: QuestionErrors = { ...found }
    if (placed.params) {
      const target = shownParams[0] ?? 'kind'
      placed[target] = placed[target] ?? placed.params
      delete placed.params
    }
    setErrors(placed)
    const first = QUESTION_FIELDS.find((field) => placed[field])
    if (first) document.getElementById(id(first))?.focus()
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    setFeedback(null)
    const found = validateQuestion(values, template)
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

  const select = (field: 'step' | 'stat' | 'metric' | 'predicate', value: string, onChange: (value: string) => void, children: ReactNode) => (
    <NativeSelect
      id={id(field)}
      value={value}
      aria-invalid={errors[field] ? true : undefined}
      aria-describedby={describedBy(id(field), false, errors[field])}
      onChange={(event) => onChange(event.target.value)}
    >
      {children}
    </NativeSelect>
  )

  // Aperçu : ce que verront les spectateurs, avec la donnée qui tranchera la question.
  const statLabel = stats.find((option) => option.key === values.stat)?.label
  const preview = kind
    ? questionHeading({ t, lang }, { kind, params: questionParams(values) ?? {} }, {
        stepPosition: steps.find((step) => step.step_id === values.step_id)?.position,
        statLabel,
      })
    : ''
  const opensIso = values.opens_at.trim() ? fromLocalInput(values.opens_at) : null
  const locksIso = fromLocalInput(values.locks_at)
  const pointsValid = validPoints(values.points)
  const stepPosition = steps.find((step) => step.step_id === values.step_id)?.position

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
                onChange={(event) => {
                  setErrors({})
                  edit({ kind: event.target.value as QuestionKind, points: undefined })
                }}
              >
                {available.map((candidate) => (
                  <option key={candidate.kind} value={candidate.kind}>
                    {t(familyLabelKey(candidate.kind))}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            {shownParams.includes('step') ? (
              <Field id={id('step')} label={t('predictions.builder.step')} error={errors.step}>
                {select(
                  'step',
                  values.step_id,
                  (step_id) => edit({ step_id }),
                  steps.map((step) => (
                    <option key={step.step_id} value={step.step_id}>
                      {t('predictions.builder.stepOption', { position: step.position, count: step.expected })}
                    </option>
                  )),
                )}
              </Field>
            ) : null}
            {shownParams.includes('metric') ? (
              <Field id={id('metric')} label={t('predictions.builder.metric')} error={errors.metric}>
                {select(
                  'metric',
                  values.metric,
                  (value) => edit({ metric: value }),
                  metrics.map((option) => (
                    <option key={option.key} value={option.key}>
                      {metricLabelKey(option.key) ? t(metricLabelKey(option.key)!) : option.label}
                    </option>
                  )),
                )}
              </Field>
            ) : null}
            {shownParams.includes('predicate') ? (
              <Field id={id('predicate')} label={t('predictions.builder.predicate')} error={errors.predicate}>
                {select(
                  'predicate',
                  values.predicate,
                  (value) => edit({ predicate: value }),
                  predicates.map((option) => (
                    <option key={option.key} value={option.key}>
                      {predicateLabelKey(option.key) ? t(predicateLabelKey(option.key)!) : option.label}
                    </option>
                  )),
                )}
              </Field>
            ) : null}
            {shownParams.includes('stat') ? (
              <Field
                id={id('stat')}
                label={t(kind === 'most_picked' ? 'predictions.builder.choiceStat' : 'predictions.builder.stat')}
                error={errors.stat}
              >
                {select(
                  'stat',
                  values.stat,
                  (value) => edit({ stat: value }),
                  <>
                    {kind === 'top_scorer' ? <option value="">{t('predictions.builder.tournamentPoints')}</option> : null}
                    {stats.map((option) => (
                      <option key={option.key} value={option.key}>
                        {option.label}
                      </option>
                    ))}
                  </>,
                )}
              </Field>
            ) : null}
            {shownParams.includes('at_least') ? (
              <Field id={id('at_least')} label={t('predictions.builder.atLeast')} hint={t('predictions.builder.atLeastHint')} error={errors.at_least}>
                <Input
                  id={id('at_least')}
                  inputMode="decimal"
                  value={values.at_least}
                  aria-invalid={errors.at_least ? true : undefined}
                  aria-describedby={describedBy(id('at_least'), true, errors.at_least)}
                  onChange={(event) => edit({ at_least: event.target.value })}
                />
              </Field>
            ) : null}
            {shownParams.includes('size') ? (
              <Field
                id={id('size')}
                label={t('predictions.builder.size')}
                hint={t('predictions.builder.sizeHint', { max: template?.max_size ?? RANKING_MIN })}
                error={errors.size}
              >
                <Input
                  id={id('size')}
                  type="number"
                  inputMode="numeric"
                  min={RANKING_MIN}
                  max={template?.max_size ?? RANKING_MIN}
                  value={values.size}
                  aria-invalid={errors.size ? true : undefined}
                  aria-describedby={describedBy(id('size'), true, errors.size)}
                  onChange={(event) => edit({ size: event.target.value })}
                />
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

          <section aria-labelledby={`${prefix}-preview`} className="grid gap-3 rounded-xl bg-muted/40 p-4 ring-1 ring-foreground/10">
            <h3 id={`${prefix}-preview`} className="text-sm font-semibold">
              {t('predictions.builder.preview.title')}
            </h3>
            <p className="font-medium">{preview}</p>
            <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-muted-foreground">{t('predictions.builder.preview.source')}</dt>
                <dd>
                  {source
                    ? t('predictions.builder.preview.imported', { provider: source.provider_name })
                    : t('predictions.builder.preview.local')}
                  {' · '}
                  {t(dataKey(values))}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{t('predictions.builder.preview.params')}</dt>
                <dd>{paramsSummary(t, lang, values, statLabel, stepPosition)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{t('predictions.builder.points')}</dt>
                <dd>{pointsValid ? t('predictions.pickem.worth', { points: formatPoints(lang, Number(values.points)) }) : '—'}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{t('predictions.builder.preview.window')}</dt>
                <dd>
                  {t('predictions.builder.preview.windowValue', {
                    opens: opensIso ? formatDateTime(lang, opensIso) : t('predictions.builder.preview.now'),
                    closes: locksIso ? formatDateTime(lang, locksIso) : '—',
                  })}
                </dd>
              </div>
            </dl>
          </section>

          <Button type="submit" className="justify-self-start" disabled={busy}>
            <Icon icon={Add01Icon} />
            {t(busy ? 'predictions.builder.adding' : 'predictions.builder.add')}
          </Button>
        </form>
      ) : null}
      {unavailable.length > 0 ? (
        <div className="grid gap-1 text-sm text-muted-foreground">
          <p className="font-medium">{t('predictions.builder.unavailable')}</p>
          <ul className="list-disc pl-5">
            {unavailable.map((candidate) => (
              <li key={candidate.kind}>
                {t(familyLabelKey(candidate.kind))}
                {t('common.colon')} {candidate.reason ? t(templateReasonKey(candidate.reason)) : t('predictions.builder.reasons.other')}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </SectionCard>
  )
}

// Donnée qui tranchera la question.
function dataKey(values: QuestionValues): MessageKey {
  switch (values.kind) {
    case 'step_qualifiers':
      return 'predictions.builder.data.qualifiers'
    case 'top_scorer':
      return values.stat ? 'predictions.builder.data.stats' : 'predictions.builder.data.points'
    case 'most_picked':
      return 'predictions.builder.data.games'
    case 'total':
      return values.metric === 'matches' ? 'predictions.builder.data.matches' : values.metric === 'games' ? 'predictions.builder.data.games' : 'predictions.builder.data.stats'
    case 'ranking':
      return 'predictions.builder.data.ranking'
    case 'yes_no':
      return values.predicate === 'decider_game' ? 'predictions.builder.data.series' : 'predictions.builder.data.stats'
    default:
      return 'predictions.builder.data.ranking'
  }
}

function paramsSummary(t: I18nValue['t'], lang: string, values: QuestionValues, statLabel: string | undefined, stepPosition: number | undefined): string {
  switch (values.kind) {
    case 'step_qualifiers':
      return stepPosition === undefined ? '—' : t('predictions.builder.preview.step', { position: stepPosition })
    case 'top_scorer':
      return statLabel ?? t('predictions.builder.tournamentPoints')
    case 'most_picked':
      return statLabel ?? '—'
    case 'total':
      return values.metric === 'stat' ? (statLabel ?? '—') : metricLabelKey(values.metric) ? t(metricLabelKey(values.metric)!) : '—'
    case 'ranking':
      return t('predictions.builder.preview.size', { count: values.size })
    case 'yes_no':
      return values.predicate === 'stat_threshold'
        ? t('predictions.builder.preview.threshold', {
            stat: statLabel ?? '—',
            value: Number.isFinite(Number(values.at_least.replace(',', '.'))) ? formatPoints(lang, Number(values.at_least.replace(',', '.'))) : values.at_least,
          })
        : t('predictions.builder.predicates.decider_game')
    default:
      return t('predictions.builder.preview.none')
  }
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
