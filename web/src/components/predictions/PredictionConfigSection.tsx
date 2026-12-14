import { Settings02Icon } from '@hugeicons/core-free-icons'
import { useId, useState, type FormEvent, type ReactNode } from 'react'

import { Chip, SectionCard } from '@/components/common/page-blocks'
import { StateMessage } from '@/components/games/StateMessage'
import { Button } from '@/components/ui/button'
import { Icon } from '@/components/ui/icon'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { deleteStepPredictionConfig, getPredictionConfigs, savePredictionConfig } from '@/features/predictions/api'
import { configFieldErrors, isLocked, predictionErrorKey, type ConfigErrors, type ConfigField } from '@/features/predictions/errors'
import { modeHintKey, modeLabelKey } from '@/features/predictions/labels'
import { PREDICTION_MODES, type PredictionConfig, type PredictionMode } from '@/features/predictions/types'
import { CONFIG_POINTS_MAX, toConfigInput, validateConfig, WEIGHT_MAX, WEIGHTS_MAX, type ConfigValues } from '@/features/predictions/validation'
import type { Step } from '@/features/steps/types'
import { formatDateTime, formatPoints } from '@/features/tournaments/format'
import type { Tournament } from '@/features/tournaments/types'
import { toLocalInput } from '@/features/tournaments/validation'
import { useAsyncResource } from '@/hooks/use-async-resource'
import { useI18n, type MessageKey } from '@/i18n/context'
import { ApiError } from '@/lib/api/http'
import { useAuth } from '@/lib/auth/auth-context'

type Feedback = { kind: 'success' | 'error'; key: MessageKey; params?: Record<string, string | number> }

const FIELDS: readonly ConfigField[] = ['winner_points', 'exact_score_bonus', 'round_weights', 'locks_at']

const valuesOf = (config: PredictionConfig): ConfigValues => ({
  mode: config.mode,
  winner_points: String(config.winner_points),
  exact_score_bonus: String(config.exact_score_bonus),
  round_weights: config.round_weights.join(' '),
  locks_at: toLocalInput(config.locks_at),
})

// Mode et barème des pronostics de match (administrateur) : défaut du tournoi, puis réglage
// propre à une étape, qui l'emporte. Une étape commencée ou un tournoi terminé ne changent plus.
export function PredictionConfigSection({ tournament, steps, onChanged }: { tournament: Tournament; steps: readonly Step[]; onChanged: () => void }) {
  const { t } = useI18n()
  const { state, reload, refresh } = useAsyncResource((signal) => getPredictionConfigs(tournament.id, signal), [tournament.id])
  const [feedback, setFeedback] = useState<Feedback | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const configs = state.status === 'success' ? state.data : []
  const base = configs.find((config) => config.step_id === null)
  const over = tournament.status === 'finished' || tournament.status === 'cancelled'
  const ordered = [...steps].sort((a, b) => a.position - b.position)

  function changed(next: Feedback) {
    setFeedback(next)
    setEditing(null)
    refresh()
    onChanged()
  }

  return (
    <SectionCard id="prediction-config-title" icon={Settings02Icon} title={t('predictions.config.title')} subtitle={t('predictions.config.hint')}>
      {feedback ? <StateMessage kind={feedback.kind}>{t(feedback.key, feedback.params)}</StateMessage> : null}
      {state.status === 'loading' ? <StateMessage kind="loading">{t('predictions.config.loading')}</StateMessage> : null}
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
      {base ? (
        <div className="grid gap-4">
          <div className="grid gap-3 rounded-xl bg-background/60 p-4 ring-1 ring-foreground/10 dark:bg-input/20">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <h3 className="font-semibold">{t('predictions.config.tournamentDefault')}</h3>
              {!over && editing !== 'tournament' ? (
                <Button variant="outline" size="sm" onClick={() => setEditing('tournament')} aria-label={t('predictions.config.editTournament')}>
                  {t('predictions.config.edit')}
                </Button>
              ) : null}
            </div>
            {editing === 'tournament' ? (
              <ConfigForm
                tournamentId={tournament.id}
                stepId={null}
                initial={valuesOf(base)}
                onCancel={() => setEditing(null)}
                onSaved={() => changed({ kind: 'success', key: 'predictions.config.saved' })}
                onFailed={(key) => changed({ kind: 'error', key })}
              />
            ) : (
              <ConfigSummary config={base} />
            )}
            {over ? <p className="text-sm text-muted-foreground">{t('predictions.config.over')}</p> : null}
          </div>

          {ordered.length > 0 ? (
            <ul aria-label={t('predictions.config.steps')} className="grid gap-3">
              {ordered.map((step) => {
                const config = configs.find((candidate) => candidate.step_id === step.id)
                if (!config) return null
                const open = !over && step.status === 'pending'
                const title = t('steps.positionTitle', { position: step.position })
                return (
                  <li key={step.id} className="grid gap-3 rounded-xl bg-background/60 p-4 ring-1 ring-foreground/10 dark:bg-input/20">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-semibold">{title}</h3>
                        <Chip>{t(config.configured ? 'predictions.config.own' : 'predictions.config.inherited')}</Chip>
                      </div>
                      {open && editing !== step.id ? (
                        <div className="flex flex-wrap gap-2">
                          <Button
                            variant="outline"
                            size="sm"
                            aria-label={t('predictions.config.editStep', { position: step.position })}
                            onClick={() => setEditing(step.id)}
                          >
                            {t('predictions.config.edit')}
                          </Button>
                          {config.configured ? (
                            <ResetStep
                              tournamentId={tournament.id}
                              step={step}
                              onDone={(next) => changed(next)}
                            />
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                    {editing === step.id ? (
                      <ConfigForm
                        tournamentId={tournament.id}
                        stepId={step.id}
                        initial={valuesOf(config)}
                        onCancel={() => setEditing(null)}
                        onSaved={() => changed({ kind: 'success', key: 'predictions.config.savedStep', params: { position: step.position } })}
                        onFailed={(key) => changed({ kind: 'error', key })}
                      />
                    ) : (
                      <ConfigSummary config={config} />
                    )}
                    {!open && !over ? <p className="text-sm text-muted-foreground">{t('predictions.config.stepStarted')}</p> : null}
                  </li>
                )
              })}
            </ul>
          ) : null}
        </div>
      ) : null}
    </SectionCard>
  )
}

function ConfigSummary({ config }: { config: PredictionConfig }) {
  const { t, lang } = useI18n()
  const points = (value: number) => formatPoints(lang, value)
  return (
    <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
      <div>
        <dt className="text-muted-foreground">{t('predictions.config.mode')}</dt>
        <dd className="font-medium">{t(modeLabelKey(config.mode))}</dd>
      </div>
      <div>
        <dt className="text-muted-foreground">{t('predictions.config.scoring')}</dt>
        <dd className="font-medium">
          {t('predictions.config.scoringValue', { winner: points(config.winner_points), bonus: points(config.exact_score_bonus) })}
        </dd>
      </div>
      <div>
        <dt className="text-muted-foreground">{t('predictions.config.roundWeights')}</dt>
        <dd className="font-medium">
          {config.round_weights.length > 0
            ? config.round_weights.map((weight, index) => t('predictions.config.weightValue', { round: index + 1, weight: points(weight) })).join(', ')
            : t('predictions.config.noWeights')}
        </dd>
      </div>
      {config.step_id !== null && config.mode !== 'match' ? (
        <div>
          <dt className="text-muted-foreground">{t('predictions.config.phaseLocks')}</dt>
          <dd className="font-medium">{config.phase_locks_at ? formatDateTime(lang, config.phase_locks_at) : t('predictions.config.noPhaseLocks')}</dd>
        </div>
      ) : null}
    </dl>
  )
}

function ResetStep({ tournamentId, step, onDone }: { tournamentId: string; step: Step; onDone: (feedback: Feedback) => void }) {
  const { t } = useI18n()
  const { refreshRole } = useAuth()
  const [busy, setBusy] = useState(false)
  async function reset() {
    if (busy) return
    setBusy(true)
    try {
      await deleteStepPredictionConfig(tournamentId, step.id)
      onDone({ kind: 'success', key: 'predictions.config.resetDone', params: { position: step.position } })
    } catch (error) {
      if (error instanceof ApiError && error.status === 403) void refreshRole()
      onDone({ kind: 'error', key: isLocked(error) ? 'predictions.config.errors.locked' : predictionErrorKey(error) })
    } finally {
      setBusy(false)
    }
  }
  return (
    <Button variant="outline" size="sm" disabled={busy} onClick={() => void reset()} aria-label={t('predictions.config.resetStep', { position: step.position })}>
      {t('predictions.config.reset')}
    </Button>
  )
}

function ConfigForm({
  tournamentId,
  stepId,
  initial,
  onCancel,
  onSaved,
  onFailed,
}: {
  tournamentId: string
  stepId: string | null
  initial: ConfigValues
  onCancel: () => void
  onSaved: () => void
  onFailed: (key: MessageKey) => void
}) {
  const { t } = useI18n()
  const { refreshRole } = useAuth()
  const prefix = useId()
  const [values, setValues] = useState(initial)
  const [errors, setErrors] = useState<ConfigErrors>({})
  const [busy, setBusy] = useState(false)
  const step = stepId !== null
  const id = (field: ConfigField | 'mode') => `${prefix}-${field}`

  function fail(found: ConfigErrors) {
    setErrors(found)
    const first = FIELDS.find((field) => found[field])
    if (first) document.getElementById(id(first))?.focus()
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    const found = validateConfig(values, step)
    if (Object.keys(found).length > 0) {
      fail(found)
      return
    }
    setErrors({})
    setBusy(true)
    try {
      await savePredictionConfig(tournamentId, stepId, toConfigInput(values, step))
      onSaved()
    } catch (error) {
      if (error instanceof ApiError && error.status === 403) void refreshRole()
      const fields = configFieldErrors(error)
      if (fields) fail(fields)
      else onFailed(isLocked(error) ? 'predictions.config.errors.locked' : predictionErrorKey(error))
    } finally {
      setBusy(false)
    }
  }

  const field = (name: ConfigField, label: string, hint: string, input: ReactNode) => (
    <div className="grid content-start gap-1">
      <Label htmlFor={id(name)}>{label}</Label>
      {input}
      <p id={`${id(name)}-hint`} className="text-xs text-muted-foreground">
        {hint}
      </p>
      {errors[name] ? (
        <p id={`${id(name)}-error`} className="text-sm text-destructive">
          <span className="sr-only">{t('common.error')} </span>
          {t(errors[name])}
        </p>
      ) : null}
    </div>
  )
  const described = (name: ConfigField) => [`${id(name)}-hint`, errors[name] ? `${id(name)}-error` : ''].filter(Boolean).join(' ')
  const text = (name: Exclude<ConfigField, 'locks_at'>, inputMode: 'decimal' | 'text' = 'decimal') => (
    <Input
      id={id(name)}
      inputMode={inputMode}
      value={values[name]}
      aria-invalid={errors[name] ? true : undefined}
      aria-describedby={described(name)}
      onChange={(event) => setValues({ ...values, [name]: event.target.value })}
    />
  )

  return (
    <form noValidate className="grid gap-4" onSubmit={(event) => void submit(event)}>
      <fieldset className="grid gap-2">
        <legend className="mb-1 text-sm font-medium">{t('predictions.config.mode')}</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {PREDICTION_MODES.map((mode: PredictionMode) => (
            <label
              key={mode}
              className="grid min-w-0 cursor-pointer gap-1 rounded-lg px-3 py-2 text-sm ring-1 ring-foreground/15 has-checked:bg-primary/5 has-checked:ring-2 has-checked:ring-primary has-focus-visible:ring-3 has-focus-visible:ring-ring/50"
            >
              <span className="flex items-center gap-2 font-medium">
                <input
                  type="radio"
                  name={id('mode')}
                  value={mode}
                  checked={values.mode === mode}
                  onChange={() => setValues({ ...values, mode })}
                  className="size-4 shrink-0 accent-primary"
                />
                {t(modeLabelKey(mode))}
              </span>
              <span className="text-xs text-muted-foreground">{t(modeHintKey(mode))}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-2">
        {field('winner_points', t('predictions.config.winnerPoints'), t('predictions.config.winnerPointsHint', { max: CONFIG_POINTS_MAX }), text('winner_points'))}
        {field('exact_score_bonus', t('predictions.config.exactBonus'), t('predictions.config.exactBonusHint', { max: CONFIG_POINTS_MAX }), text('exact_score_bonus'))}
        {field(
          'round_weights',
          t('predictions.config.roundWeights'),
          t('predictions.config.roundWeightsHint', { count: WEIGHTS_MAX, max: WEIGHT_MAX }),
          text('round_weights', 'text'),
        )}
        {step
          ? field(
              'locks_at',
              t('predictions.config.locksAt'),
              t('predictions.config.locksAtHint'),
              <Input
                id={id('locks_at')}
                type="datetime-local"
                value={values.locks_at}
                aria-invalid={errors.locks_at ? true : undefined}
                aria-describedby={described('locks_at')}
                onChange={(event) => setValues({ ...values, locks_at: event.target.value })}
              />,
            )
          : null}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={busy}>
          <Icon icon={Settings02Icon} />
          {t(busy ? 'predictions.config.saving' : 'predictions.config.save')}
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={onCancel}>
          {t('common.cancel')}
        </Button>
      </div>
    </form>
  )
}
