import { RankingIcon } from '@hugeicons/core-free-icons'
import { useEffect } from 'react'

import { EmptyState, SectionCard } from '@/components/common/page-blocks'
import { StateMessage } from '@/components/games/StateMessage'
import { LeaderboardTable } from '@/components/predictions/LeaderboardTable'
import { FilterSelect } from '@/components/spectators/FilterSelect'
import { Button } from '@/components/ui/button'
import { DASHBOARD_LIMIT } from '@/features/dashboard/api'
import { rankingRows } from '@/features/dashboard/audience'
import { useLiveDashboard } from '@/features/dashboard/context'
import { useMyGroups } from '@/hooks/use-spectator-scopes'
import { useI18n } from '@/i18n/context'
import { cn } from '@/lib/utils'

// Classement des spectateurs : ce tournoi, tous les tournois ou un de mes groupes privés. Seuls
// mes groupes sont proposés ; le serveur refuse les autres. Le titre nomme le classement projeté.
export function AudienceRankings() {
  const { t } = useI18n()
  const dashboard = useLiveDashboard()
  const { state, reload, refresh } = useMyGroups()
  const unavailable = dashboard?.groupUnavailable ?? false
  // Groupe refusé : la liste de mes groupes n'est plus à jour.
  useEffect(() => {
    if (unavailable) refresh()
  }, [unavailable, refresh])
  if (!dashboard) return null

  const { snapshot, ranking, groupId, groupPending, projection } = dashboard
  const groups = state.status === 'success' ? state.data : []
  const groupName = groups.find((group) => group.id === groupId)?.name ?? t('liveDashboard.audience.privateGroup')
  const groupOptions = groups.map((group) => ({ value: group.id, label: group.name }))
  // Groupe de l'adresse absent de la liste (pas encore chargée) : le choix courant reste affiché.
  if (groupId && !groups.some((group) => group.id === groupId)) groupOptions.unshift({ value: groupId, label: groupName })
  const title =
    ranking === 'group'
      ? t('liveDashboard.audience.groupRanking', { name: groupName })
      : t(ranking === 'overall' ? 'liveDashboard.audience.overallRanking' : 'liveDashboard.audience.tournamentRanking')
  const rows = rankingRows(snapshot, ranking) ?? []

  return (
    <SectionCard
      id="live-rankings-title"
      icon={RankingIcon}
      title={t('liveDashboard.audience.rankingsTitle')}
      subtitle={t('liveDashboard.audience.rankingsHint', { count: DASHBOARD_LIMIT })}
      actions={
        <FilterSelect
          label={t('liveDashboard.audience.rankingShown')}
          value={groupId ?? ranking}
          options={[
            { value: 'tournament', label: t('liveDashboard.audience.tournamentOption') },
            { value: 'overall', label: t('liveDashboard.audience.overallOption') },
            { label: t('liveDashboard.audience.myGroups'), options: groupOptions },
          ]}
          onChange={(value) => {
            if (value === 'tournament') dashboard.selectTournamentRanking()
            else if (value === 'overall') dashboard.selectOverallRanking()
            else dashboard.selectGroupRanking(value)
          }}
        />
      }
    >
      {unavailable ? <StateMessage kind="error">{t('liveDashboard.groupUnavailable')}</StateMessage> : null}
      {state.status === 'error' ? (
        <StateMessage
          kind="error"
          action={
            <Button variant="outline" size="sm" onClick={reload}>
              {t('common.retry')}
            </Button>
          }
        >
          {t('liveDashboard.audience.groupsError')}
        </StateMessage>
      ) : null}
      <h3 className={cn('font-semibold', projection ? 'text-2xl' : 'text-base')}>{title}</h3>
      {groupPending ? (
        <StateMessage kind="loading">{t('predictions.leaderboard.loading')}</StateMessage>
      ) : rows.length === 0 ? (
        <EmptyState icon={RankingIcon}>{t('predictions.leaderboard.empty')}</EmptyState>
      ) : (
        <LeaderboardTable rows={rows} caption={title} large={projection} />
      )}
    </SectionCard>
  )
}
