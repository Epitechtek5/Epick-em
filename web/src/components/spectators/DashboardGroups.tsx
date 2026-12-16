import { Award01Icon, UserMultiple02Icon } from '@hugeicons/core-free-icons'
import { Link } from 'react-router'

import { Avatar } from '@/components/common/page-blocks'
import { StateMessage } from '@/components/games/StateMessage'
import { Button, buttonVariants } from '@/components/ui/button'
import { Icon } from '@/components/ui/icon'
import { groupErrorKey } from '@/features/spectators/errors'
import { useMyGroups } from '@/hooks/use-spectator-scopes'
import { useI18n } from '@/i18n/context'

const SHOWN = 5

// Bloc « mes groupes » du tableau de bord : mes groupes privés, puis l'accès aux récompenses.
export function DashboardGroups() {
  const { t } = useI18n()
  const { state, reload } = useMyGroups()
  if (state.status === 'loading') return <StateMessage kind="loading">{t('spectators.groups.loading')}</StateMessage>
  if (state.status === 'error') {
    return (
      <StateMessage
        kind="error"
        action={
          <Button variant="outline" size="sm" onClick={reload}>
            {t('common.retry')}
          </Button>
        }
      >
        {t(groupErrorKey(state.error))}
      </StateMessage>
    )
  }
  return (
    <div className="grid content-start gap-3">
      {state.data.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('home.groups.empty')}</p>
      ) : (
        <ul className="grid gap-2">
          {state.data.slice(0, SHOWN).map((group) => (
            <li key={group.id}>
              <Link
                to={`/groups/${group.id}`}
                className="flex items-center gap-3 rounded-xl bg-background/60 p-3 text-sm ring-1 ring-foreground/10 outline-none hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/20"
              >
                <Avatar name={group.name} />
                <span className="grid min-w-0">
                  <span className="font-semibold break-words">{group.name}</span>
                  <span className="text-muted-foreground">{t('spectators.groups.members', { count: group.members.length })}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        <Link to="/groups" className={buttonVariants({ variant: 'outline' })}>
          <Icon icon={UserMultiple02Icon} />
          {t(state.data.length === 0 ? 'spectators.groups.create' : 'spectators.groups.viewAll')}
        </Link>
        <Link to="/rewards" className={buttonVariants({ variant: 'outline' })}>
          <Icon icon={Award01Icon} />
          {t('spectators.rewards.title')}
        </Link>
      </div>
    </div>
  )
}
