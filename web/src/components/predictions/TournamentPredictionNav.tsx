import { ChampionIcon, HelpCircleIcon, RankingIcon } from '@hugeicons/core-free-icons'
import type { IconSvgElement } from '@hugeicons/react'
import { NavLink } from 'react-router'

import { buttonVariants } from '@/components/ui/button'
import { Icon } from '@/components/ui/icon'
import { useI18n, type MessageKey } from '@/i18n/context'
import { cn } from '@/lib/utils'

const TABS: Array<{ path: string; label: MessageKey; icon: IconSvgElement }> = [
  { path: '', label: 'predictions.overview', icon: ChampionIcon },
  { path: '/pickem', label: 'predictions.pickem.title', icon: HelpCircleIcon },
  { path: '/leaderboard', label: 'predictions.leaderboard.title', icon: RankingIcon },
]

// Onglets d'un tournoi côté spectateurs : fiche, Pick'em, classement des pronostics.
export function TournamentPredictionNav({ tournamentId }: { tournamentId: string }) {
  const { t } = useI18n()
  return (
    <nav aria-label={t('predictions.sections')}>
      <ul className="flex flex-wrap gap-2">
        {TABS.map((tab) => (
          <li key={tab.path}>
            <NavLink
              to={`/tournaments/${tournamentId}${tab.path}`}
              end
              className={({ isActive }) => cn(buttonVariants({ variant: isActive ? 'default' : 'outline' }))}
            >
              <Icon icon={tab.icon} />
              {t(tab.label)}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  )
}
