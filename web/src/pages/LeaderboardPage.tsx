import { Award01Icon, Calendar03Icon, Globe02Icon, RankingIcon, UserMultiple02Icon } from '@hugeicons/core-free-icons'
import type { IconSvgElement } from '@hugeicons/react'
import { Link, useSearchParams } from 'react-router'

import { EmptyState, HERO_ACTION, PageHero } from '@/components/common/page-blocks'
import { StateMessage } from '@/components/games/StateMessage'
import { LeaderboardView } from '@/components/predictions/LeaderboardView'
import { FilterSelect } from '@/components/spectators/FilterSelect'
import { GroupLeaderboard } from '@/components/spectators/GroupLeaderboard'
import { Button, buttonVariants } from '@/components/ui/button'
import { Icon } from '@/components/ui/icon'
import { predictionErrorKey } from '@/features/predictions/errors'
import { useDocumentTitle } from '@/hooks/use-document-title'
import { useMyGroups, useScopeOptions } from '@/hooks/use-spectator-scopes'
import { useI18n, type MessageKey } from '@/i18n/context'
import { cn } from '@/lib/utils'

type Scope = 'global' | 'season' | 'group'

const SCOPES: Array<{ scope: Scope; label: MessageKey; icon: IconSvgElement }> = [
  { scope: 'global', label: 'spectators.scopes.global', icon: Globe02Icon },
  { scope: 'season', label: 'spectators.scopes.season', icon: Calendar03Icon },
  { scope: 'group', label: 'spectators.scopes.group', icon: UserMultiple02Icon },
]

const readScope = (raw: string | null): Scope => (raw === 'season' || raw === 'group' ? raw : 'global')

// Classements des spectateurs (/leaderboard) : général, par saison ou par groupe privé (filtré par
// saison ou tournoi). La portée et ses filtres sont dans l'URL ; le classement d'un tournoi est sur
// sa page (/tournaments/:id/leaderboard).
export default function LeaderboardPage() {
  const { t } = useI18n()
  const [params, setParams] = useSearchParams()
  const scope = readScope(params.get('scope'))
  useDocumentTitle(t('predictions.leaderboard.globalTitle'))

  const update = (changes: Record<string, string | null>) =>
    setParams((current) => {
      const next = new URLSearchParams(current)
      for (const [key, value] of Object.entries(changes)) {
        if (value) next.set(key, value)
        else next.delete(key)
      }
      next.delete('page')
      return next
    })

  return (
    <div className="grid w-full max-w-5xl gap-6 self-start">
      <PageHero icon={RankingIcon} title={t('predictions.leaderboard.globalTitle')} description={t('spectators.leaderboardDescription')}>
        <div className="flex flex-wrap gap-2">
          <Link to="/groups" className={buttonVariants({ variant: 'outline', className: HERO_ACTION })}>
            <Icon icon={UserMultiple02Icon} />
            {t('spectators.groups.title')}
          </Link>
          <Link to="/rewards" className={buttonVariants({ variant: 'outline', className: HERO_ACTION })}>
            <Icon icon={Award01Icon} />
            {t('spectators.rewards.title')}
          </Link>
        </div>
      </PageHero>

      <nav aria-label={t('spectators.scopes.label')}>
        <ul className="flex flex-wrap gap-2">
          {SCOPES.map((item) => (
            <li key={item.scope}>
              <Link
                to={item.scope === 'global' ? '/leaderboard' : `/leaderboard?scope=${item.scope}`}
                aria-current={scope === item.scope ? 'page' : undefined}
                className={cn(
                  'inline-flex min-h-10 items-center gap-2 rounded-xl px-4 text-sm font-semibold ring-1 ring-foreground/10 outline-none hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50',
                  scope === item.scope ? 'bg-primary text-primary-foreground hover:bg-primary/90' : 'bg-card',
                )}
              >
                <Icon icon={item.icon} size={18} />
                {t(item.label)}
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      {scope === 'global' ? <LeaderboardView source={{ kind: 'global' }} title={t('predictions.leaderboard.title')} /> : null}
      {scope === 'season' ? <SeasonScope selected={params.get('season')} onSelect={(id) => update({ season: id })} /> : null}
      {scope === 'group' ? <GroupScope selected={params.get('group')} onSelect={(id) => update({ group: id })} /> : null}
    </div>
  )
}

function SeasonScope({ selected, onSelect }: { selected: string | null; onSelect: (id: string) => void }) {
  const { t } = useI18n()
  // Une liste de saisons indisponible se lit comme vide (useScopeOptions ne rejette jamais).
  const { state } = useScopeOptions()
  if (state.status !== 'success') return <StateMessage kind="loading">{t('common.loading')}</StateMessage>
  const seasons = state.data.seasons
  if (seasons.length === 0) return <EmptyState icon={Calendar03Icon}>{t('spectators.noSeasons')}</EmptyState>
  const season = seasons.find((candidate) => candidate.id === selected) ?? seasons[0]
  return (
    <LeaderboardView
      source={{ kind: 'season', id: season.id }}
      title={t('spectators.seasonLeaderboard', { name: season.name })}
      subtitle={t('spectators.seasonDescription', { count: season.tournament_ids.length })}
      filters={
        <FilterSelect
          label={t('spectators.filters.season')}
          value={season.id}
          options={seasons.map((candidate) => ({ value: candidate.id, label: candidate.name }))}
          onChange={onSelect}
        />
      }
    />
  )
}

function GroupScope({ selected, onSelect }: { selected: string | null; onSelect: (id: string) => void }) {
  const { t } = useI18n()
  const { state, reload } = useMyGroups()
  if (state.status === 'loading') return <StateMessage kind="loading">{t('common.loading')}</StateMessage>
  if (state.status === 'error') return <Failure error={state.error} onRetry={reload} />
  const groups = state.data
  if (groups.length === 0) {
    return (
      <div className="grid gap-3">
        <EmptyState icon={UserMultiple02Icon}>{t('spectators.groups.empty')}</EmptyState>
        <Link to="/groups" className={buttonVariants({ className: 'justify-self-center' })}>
          <Icon icon={UserMultiple02Icon} />
          {t('spectators.groups.create')}
        </Link>
      </div>
    )
  }
  const group = groups.find((candidate) => candidate.id === selected) ?? groups[0]
  return (
    <GroupLeaderboard
      groupId={group.id}
      title={t('spectators.groupLeaderboard.title', { name: group.name })}
      extraFilters={
        <FilterSelect
          label={t('spectators.filters.group')}
          value={group.id}
          options={groups.map((candidate) => ({ value: candidate.id, label: candidate.name }))}
          onChange={onSelect}
        />
      }
    />
  )
}

function Failure({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const { t } = useI18n()
  return (
    <StateMessage
      kind="error"
      action={
        <Button variant="outline" size="sm" onClick={onRetry}>
          {t('common.retry')}
        </Button>
      }
    >
      {t(predictionErrorKey(error))}
    </StateMessage>
  )
}
