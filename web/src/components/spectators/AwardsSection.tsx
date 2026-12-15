import { Award01Icon, ChampionIcon, FireIcon, Sun03Icon, ZapIcon } from '@hugeicons/core-free-icons'
import type { IconSvgElement } from '@hugeicons/react'
import { Link } from 'react-router'

import { EmptyState, SectionCard } from '@/components/common/page-blocks'
import { Icon } from '@/components/ui/icon'
import { awardState, type AwardState } from '@/features/spectators/awards'
import type { Award } from '@/features/spectators/types'
import { formatDay } from '@/features/tournaments/format'
import { useI18n, type MessageKey } from '@/i18n/context'
import { cn } from '@/lib/utils'

// Paliers de série du serveur (docs/pickem.md).
const STREAK_LEVELS: ReadonlyArray<{ level: number; icon: IconSvgElement; tone: string }> = [
  { level: 3, icon: FireIcon, tone: 'bg-rose-100 text-rose-800 ring-rose-600/30 dark:bg-rose-500/20 dark:text-rose-100 dark:ring-rose-400/40' },
  { level: 5, icon: ZapIcon, tone: 'bg-lime-100 text-lime-900 ring-lime-600/30 dark:bg-lime-500/20 dark:text-lime-100 dark:ring-lime-400/40' },
  { level: 10, icon: Sun03Icon, tone: 'bg-amber-100 text-amber-900 ring-amber-600/30 dark:bg-amber-500/20 dark:text-amber-100 dark:ring-amber-400/40' },
]

const LOCKED_TONE = 'bg-muted text-muted-foreground ring-foreground/15'
const TITLE_TONE = 'bg-violet-100 text-violet-800 ring-violet-600/30 dark:bg-violet-500/25 dark:text-violet-100 dark:ring-violet-400/40'

const STATE_LABELS: Record<AwardState, MessageKey> = {
  earned: 'spectators.awards.earned',
  revoked: 'spectators.awards.revoked',
  locked: 'spectators.awards.locked',
}

// Badges de série et titre de meilleur pronostiqueur, par tournoi. Une récompense retirée par une
// correction reste listée avec sa date de retrait et un lien vers l'historique qui l'explique.
// L'état est écrit en toutes lettres, pas seulement porté par la couleur.
export function AwardsSection({
  awards,
  tournamentIds,
  nameOf,
}: {
  awards: readonly Award[]
  // Tournois affichés, dans l'ordre.
  tournamentIds: readonly string[]
  nameOf: (tournamentId: string) => string
}) {
  const { t } = useI18n()
  return (
    <SectionCard id="awards-title" icon={Award01Icon} title={t('spectators.awards.title')} subtitle={t('spectators.awards.description')}>
      {tournamentIds.length === 0 ? <EmptyState icon={Award01Icon}>{t('spectators.awards.empty')}</EmptyState> : null}
      {tournamentIds.length > 0 ? (
        <ul className="grid gap-4">
          {tournamentIds.map((tournamentId) => (
            <li key={tournamentId}>
              <TournamentAwards
                tournamentId={tournamentId}
                name={nameOf(tournamentId)}
                awards={awards.filter((award) => award.tournament_id === tournamentId)}
              />
            </li>
          ))}
        </ul>
      ) : null}
    </SectionCard>
  )
}

function TournamentAwards({ tournamentId, name, awards }: { tournamentId: string; name: string; awards: readonly Award[] }) {
  const { t } = useI18n()
  const title = awards.find((award) => award.kind === 'best_predictor')
  const headingId = `awards-${tournamentId}`
  return (
    <article aria-labelledby={headingId} className="grid gap-3 rounded-xl bg-background/60 p-4 ring-1 ring-foreground/10 dark:bg-input/20">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={headingId} className="font-semibold break-words">
          {name}
        </h3>
        <Link
          to={`/tournaments/${tournamentId}/leaderboard`}
          className="text-sm font-medium text-primary underline underline-offset-4 dark:text-violet-300"
        >
          {t('spectators.awards.leaderboard')}
        </Link>
      </div>
      <ul aria-label={t('spectators.awards.badges')} className="grid gap-2 sm:grid-cols-4">
        {STREAK_LEVELS.map(({ level, icon, tone }) => (
          <AwardTile
            key={level}
            icon={icon}
            tone={tone}
            label={t('spectators.awards.streak', { count: level })}
            award={awards.find((award) => award.kind === 'streak' && award.level === level)}
            tournamentId={tournamentId}
          />
        ))}
        <AwardTile icon={ChampionIcon} tone={TITLE_TONE} label={t('spectators.awards.bestPredictor')} award={title} tournamentId={tournamentId} />
      </ul>
    </article>
  )
}

function AwardTile({
  icon,
  tone,
  label,
  award,
  tournamentId,
}: {
  icon: IconSvgElement
  tone: string
  label: string
  award: Award | undefined
  tournamentId: string
}) {
  const { t, lang } = useI18n()
  const state = awardState(award)
  return (
    <li className="grid content-start justify-items-center gap-1.5 rounded-xl p-3 text-center ring-1 ring-foreground/10">
      <span
        aria-hidden="true"
        className={cn('grid size-12 place-items-center rounded-full ring-2 ring-inset', state === 'earned' ? tone : LOCKED_TONE, state === 'revoked' && 'opacity-70')}
      >
        <Icon icon={icon} size={24} />
      </span>
      <span className="text-sm font-semibold">{label}</span>
      <span className={cn('text-xs', state === 'revoked' ? 'font-medium text-destructive' : 'text-muted-foreground')}>{t(STATE_LABELS[state])}</span>
      {award && state === 'earned' ? (
        <span className="text-xs text-muted-foreground">{t('spectators.awards.since', { date: formatDay(lang, award.awarded_at) })}</span>
      ) : null}
      {award?.revoked_at ? (
        <>
          <span className="text-xs text-muted-foreground">{t('spectators.awards.revokedOn', { date: formatDay(lang, award.revoked_at) })}</span>
          <Link
            to={`/rewards?tournament=${tournamentId}#score-history-title`}
            className="text-xs font-medium text-primary underline underline-offset-4 dark:text-violet-300"
          >
            {t('spectators.awards.why')}
          </Link>
        </>
      ) : null}
    </li>
  )
}
