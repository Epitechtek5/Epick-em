import { Cancel01Icon, CheckmarkCircle02Icon, Clock01Icon, Edit02Icon, LiveStreaming01Icon, LockedIcon, MinusSignCircleIcon } from '@hugeicons/core-free-icons'
import type { IconSvgElement } from '@hugeicons/react'
import type { ReactNode } from 'react'

import { Icon } from '@/components/ui/icon'
import { outcomeLabelKey, statusLabelKey } from '@/features/predictions/labels'
import type { PredictionStatus } from '@/features/predictions/status'
import type { Outcome } from '@/features/predictions/types'
import { formatPoints } from '@/features/tournaments/format'
import { useI18n } from '@/i18n/context'
import { cn } from '@/lib/utils'

// Teintes alignées sur les autres statuts (contraste AA en clair comme en sombre) ; le texte porte
// toujours le sens (WCAG 1.4.1).
const NEUTRAL = 'bg-muted text-foreground/80 ring-foreground/15'
const VIOLET = 'bg-violet-50 text-violet-800 ring-violet-600/30 dark:bg-violet-500/20 dark:text-violet-100 dark:ring-violet-400/40'
const GREEN = 'bg-emerald-50 text-emerald-800 ring-emerald-600/30 dark:bg-emerald-500/15 dark:text-emerald-200 dark:ring-emerald-400/30'
const AMBER = 'bg-amber-50 text-amber-900 ring-amber-600/30 dark:bg-amber-500/15 dark:text-amber-100 dark:ring-amber-400/30'
const RED = 'bg-red-50 text-red-800 ring-red-600/30 dark:bg-red-500/15 dark:text-red-200 dark:ring-red-400/30'
const SKY = 'bg-sky-50 text-sky-800 ring-sky-600/30 dark:bg-sky-500/15 dark:text-sky-200 dark:ring-sky-400/30'

const OUTCOMES: Record<Outcome, { tone: string; icon: IconSvgElement }> = {
  pending: { tone: NEUTRAL, icon: Clock01Icon },
  correct: { tone: GREEN, icon: CheckmarkCircle02Icon },
  partial: { tone: AMBER, icon: CheckmarkCircle02Icon },
  incorrect: { tone: RED, icon: Cancel01Icon },
  void: { tone: NEUTRAL, icon: MinusSignCircleIcon },
}

const STATUSES: Record<PredictionStatus, { tone: string; icon: IconSvgElement }> = {
  open: { tone: VIOLET, icon: Edit02Icon },
  locked: { tone: AMBER, icon: LockedIcon },
  resolved: { tone: SKY, icon: CheckmarkCircle02Icon },
}

export function PredictionBadge({ icon, tone, children }: { icon: IconSvgElement; tone: string; children: ReactNode }) {
  return (
    <span className={cn('inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset', tone)}>
      <Icon icon={icon} size={14} />
      {children}
    </span>
  )
}

export function StatusBadge({ status, label }: { status: PredictionStatus; label?: string }) {
  const { t } = useI18n()
  return <PredictionBadge {...STATUSES[status]}>{label ?? t(statusLabelKey(status))}</PredictionBadge>
}

// Issue d'un pronostic ou d'une réponse, avec ses points une fois tranchée.
export function OutcomeBadge({ outcome, points }: { outcome: Outcome; points: number }) {
  const { t, lang } = useI18n()
  const label = t(outcomeLabelKey(outcome))
  return (
    <PredictionBadge {...OUTCOMES[outcome]}>
      {outcome === 'pending' || outcome === 'void'
        ? label
        : t('predictions.resultPoints', { result: label, points: formatPoints(lang, points) })}
    </PredictionBadge>
  )
}

// Connexion temps réel établie.
export function LiveBadge({ live }: { live: boolean }) {
  const { t } = useI18n()
  return live ? (
    <span title={t('predictions.liveHint')}>
      <PredictionBadge icon={LiveStreaming01Icon} tone={GREEN}>
        {t('predictions.live')}
      </PredictionBadge>
    </span>
  ) : null
}
