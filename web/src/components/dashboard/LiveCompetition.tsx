import { GridViewIcon, HierarchyIcon, ListViewIcon, SwordIcon } from '@hugeicons/core-free-icons'

import { EmptyState } from '@/components/common/page-blocks'
import { MatchBoard } from '@/components/matches/MatchBoard'
import { MatchBracket } from '@/components/matches/MatchBracket'
import type { MatchDisplay } from '@/components/matches/MatchCard'
import { StepParticipantBadge, StepStatusBadge } from '@/components/steps/StepBadges'
import { Button } from '@/components/ui/button'
import { Icon } from '@/components/ui/icon'
import type { DashboardStep } from '@/features/dashboard/types'
import { isElimination } from '@/features/matches/validation'
import { formatLabelKey } from '@/features/steps/labels'
import { formatPoints } from '@/features/tournaments/format'
import type { Identity } from '@/hooks/use-participant-identities'
import { useI18n } from '@/i18n/context'
import { cn } from '@/lib/utils'

export type CompetitionView = 'visual' | 'list'

// Classement des groupes d'une étape (poules, suisse), tel que l'instantané le donne.
function Standings({ step, identity, projection }: { step: DashboardStep; identity: (id: string) => Identity; projection: boolean }) {
  const { t, lang } = useI18n()
  if (step.groups.length === 0) return <EmptyState icon={GridViewIcon}>{t('liveDashboard.competition.noStandings')}</EmptyState>
  return (
    <div className={cn('grid gap-4', step.groups.length > 1 && 'lg:grid-cols-2')}>
      {step.groups.map((group) => {
        const id = `live-group-${group.group_id}`
        return (
          <section key={group.group_id} aria-labelledby={id} className="grid content-start gap-2">
            <h3 id={id} className={cn('font-semibold', projection && 'text-xl')}>
              {step.groups.length > 1 ? t('steps.groups.group', { index: group.index }) : t('liveDashboard.competition.standings')}
            </h3>
            <div className="overflow-x-auto rounded-xl ring-1 ring-foreground/10">
              <table className={cn('w-full text-left', projection ? 'text-lg' : 'text-sm')}>
                <caption className="sr-only">
                  {step.groups.length > 1 ? t('steps.groups.group', { index: group.index }) : t('liveDashboard.competition.standings')}
                </caption>
                <thead>
                  <tr className="border-b bg-muted/60">
                    <th scope="col" className="px-3 py-2 font-medium">{t('steps.groups.rank')}</th>
                    <th scope="col" className="px-3 py-2 font-medium">{t('steps.groups.participant')}</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">{t('steps.groups.points')}</th>
                    <th scope="col" className="px-3 py-2 font-medium">{t('steps.groups.status')}</th>
                  </tr>
                </thead>
                <tbody>
                  {group.participants.map((row) => (
                    <tr key={row.participant_id} className="border-b last:border-b-0">
                      <td className="px-3 py-2 font-mono tabular-nums">{row.rank}</td>
                      <th scope="row" className="px-3 py-2 font-medium">
                        {identity(row.participant_id).name}
                      </th>
                      <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums">{formatPoints(lang, row.points)}</td>
                      <td className="px-3 py-2">
                        <StepParticipantBadge status={row.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )
      })}
    </div>
  )
}

// Compétition : choix de l'étape, puis son tableau (élimination) ou son classement (poules,
// suisse), avec en alternative la liste des matchs par ronde (clavier, lecteurs d'écran).
export function LiveCompetition({
  steps,
  step,
  onSelectStep,
  view,
  onView,
  display,
  identity,
  projection,
}: {
  steps: readonly DashboardStep[]
  step: DashboardStep | null
  onSelectStep: (stepId: string) => void
  view: CompetitionView
  onView: (view: CompetitionView) => void
  display: MatchDisplay
  identity: (participantId: string) => Identity
  projection: boolean
}) {
  const { t } = useI18n()
  if (steps.length === 0 || !step) return <EmptyState icon={HierarchyIcon}>{t('liveDashboard.competition.noSteps')}</EmptyState>
  const elimination = isElimination(step)
  return (
    <div className="grid gap-4">
      {steps.length > 1 ? (
        <div role="group" aria-label={t('liveDashboard.competition.steps')} className="flex flex-wrap gap-2">
          {steps.map((candidate) => (
            <Button
              key={candidate.id}
              variant={candidate.id === step.id ? 'default' : 'outline'}
              size={projection ? 'lg' : 'sm'}
              aria-pressed={candidate.id === step.id}
              onClick={() => onSelectStep(candidate.id)}
            >
              {t('liveDashboard.competition.stepLabel', { position: candidate.position, format: t(formatLabelKey(candidate.format)) })}
            </Button>
          ))}
        </div>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className={cn('flex flex-wrap items-center gap-2 font-semibold', projection && 'text-xl')}>
          {t('liveDashboard.competition.stepLabel', { position: step.position, format: t(formatLabelKey(step.format)) })}
          <StepStatusBadge status={step.status} />
        </p>
        <div role="group" aria-label={t('liveDashboard.competition.view')} className="inline-flex w-fit max-w-full flex-wrap rounded-lg bg-muted p-1">
          {(
            [
              ['visual', elimination ? HierarchyIcon : GridViewIcon, elimination ? 'liveDashboard.competition.bracket' : 'liveDashboard.competition.standings'],
              ['list', ListViewIcon, 'liveDashboard.competition.list'],
            ] as const
          ).map(([value, icon, label]) => (
            <Button
              key={value}
              variant="ghost"
              size="sm"
              aria-pressed={view === value}
              className={cn(view === value && 'bg-background shadow-sm')}
              onClick={() => onView(value)}
            >
              <Icon icon={icon} />
              {t(label)}
            </Button>
          ))}
        </div>
      </div>
      {view === 'visual' ? (
        elimination ? (
          step.matches.length === 0 ? (
            <EmptyState icon={SwordIcon}>{t('liveDashboard.competition.noMatches')}</EmptyState>
          ) : (
            <MatchBracket step={step} matches={step.matches} display={display} />
          )
        ) : (
          <Standings step={step} identity={identity} projection={projection} />
        )
      ) : step.matches.length === 0 ? (
        <EmptyState icon={SwordIcon}>{t('liveDashboard.competition.noMatches')}</EmptyState>
      ) : (
        <MatchBoard step={step} matches={step.matches} groups={step.groups} display={display} />
      )}
    </div>
  )
}
