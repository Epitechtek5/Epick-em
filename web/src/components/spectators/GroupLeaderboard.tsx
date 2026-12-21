import type { ReactNode } from 'react'
import { useSearchParams } from 'react-router'

import { LeaderboardView } from '@/components/predictions/LeaderboardView'
import { parsePeriod } from '@/features/spectators/period'
import type { LeaderboardSource } from '@/features/spectators/types'
import { useScopeOptions } from '@/hooks/use-spectator-scopes'
import { useI18n } from '@/i18n/context'
import { FilterSelect } from './FilterSelect'

// Classement d'un groupe privé : ses seuls membres, sur tous les tournois, une saison ou un
// tournoi. Lisible par les membres uniquement (le serveur répond 404 aux autres).
export function GroupLeaderboard({ groupId, title, extraFilters }: { groupId: string; title: string; extraFilters?: ReactNode }) {
  const { t } = useI18n()
  const [params, setParams] = useSearchParams()
  const { state } = useScopeOptions()
  const raw = params.get('period') ?? ''
  const source: LeaderboardSource = { kind: 'group', id: groupId, ...parsePeriod(raw) }
  const options = state.status === 'success' ? state.data : { seasons: [], tournaments: [] }

  return (
    <LeaderboardView
      source={source}
      title={title}
      subtitle={t('spectators.groupLeaderboard.description')}
      filters={
        <div className="flex flex-wrap items-end gap-3">
          {extraFilters}
          <FilterSelect
            label={t('spectators.filters.period')}
            value={raw}
            disabled={state.status === 'loading'}
            options={[
              { value: '', label: t('spectators.filters.allTournaments') },
              {
                label: t('spectators.filters.seasons'),
                options: options.seasons.map((season) => ({ value: `season:${season.id}`, label: season.name })),
              },
              {
                label: t('spectators.filters.tournaments'),
                options: options.tournaments.map((tournament) => ({ value: `tournament:${tournament.id}`, label: tournament.name })),
              },
            ]}
            onChange={(value) =>
              setParams((current) => {
                const next = new URLSearchParams(current)
                if (value) next.set('period', value)
                else next.delete('period')
                next.delete('page')
                return next
              })
            }
          />
        </div>
      }
    />
  )
}
