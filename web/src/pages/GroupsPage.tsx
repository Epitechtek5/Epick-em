import { Add01Icon, ArrowRight01Icon, CrownIcon, Mail01Icon, RankingIcon, UserMultiple02Icon } from '@hugeicons/core-free-icons'
import { Link, useLocation, useNavigate } from 'react-router'

import { Avatar, Chip, EmptyState, HERO_ACTION, PageHero, SectionCard } from '@/components/common/page-blocks'
import { StateMessage } from '@/components/games/StateMessage'
import { GroupNameForm } from '@/components/spectators/GroupNameForm'
import { Button, buttonVariants } from '@/components/ui/button'
import { Icon } from '@/components/ui/icon'
import { readNotice } from '@/features/games/notice'
import { createGroup } from '@/features/spectators/api'
import { groupErrorKey } from '@/features/spectators/errors'
import { useDocumentTitle } from '@/hooks/use-document-title'
import { useMyGroups } from '@/hooks/use-spectator-scopes'
import { useI18n } from '@/i18n/context'
import { useAuth } from '@/lib/auth/auth-context'

// Mes groupes privés (/groups) : création, puis accès à chaque groupe (membres, invitations,
// classement). On rejoint un groupe en acceptant une invitation de son propriétaire.
export default function GroupsPage() {
  const { t } = useI18n()
  const { userId } = useAuth()
  const navigate = useNavigate()
  const notice = readNotice(useLocation().state)
  useDocumentTitle(t('spectators.groups.title'))
  const { state, reload } = useMyGroups()

  return (
    <div className="grid w-full max-w-5xl gap-6 self-start">
      <PageHero icon={UserMultiple02Icon} title={t('spectators.groups.title')} description={t('spectators.groups.description')}>
        <div className="flex flex-wrap gap-2">
          <Link to="/leaderboard?scope=group" className={buttonVariants({ variant: 'outline', className: HERO_ACTION })}>
            <Icon icon={RankingIcon} />
            {t('spectators.groups.rankings')}
          </Link>
          <Link to="/invitations?direction=incoming&type=group" className={buttonVariants({ variant: 'outline', className: HERO_ACTION })}>
            <Icon icon={Mail01Icon} />
            {t('spectators.groups.invitations')}
          </Link>
        </div>
      </PageHero>

      {notice ? <StateMessage kind="success">{t(notice.key, notice.params)}</StateMessage> : null}

      <SectionCard id="group-create-title" icon={Add01Icon} title={t('spectators.groups.create')} subtitle={t('spectators.groups.createHint')}>
        <GroupNameForm
          label={t('spectators.groups.name')}
          submitLabel={t('spectators.groups.createSubmit')}
          busyLabel={t('spectators.groups.creating')}
          icon={Add01Icon}
          onSubmit={async (name) => {
            const group = await createGroup(name)
            navigate(`/groups/${group.id}`, { state: { notice: { key: 'spectators.groups.created', params: { name: group.name } } } })
          }}
        />
      </SectionCard>

      <SectionCard id="group-list-title" icon={UserMultiple02Icon} title={t('spectators.groups.mine')}>
        {state.status === 'loading' ? <StateMessage kind="loading">{t('spectators.groups.loading')}</StateMessage> : null}
        {state.status === 'error' ? (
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
        ) : null}
        {state.status === 'success' && state.data.length === 0 ? (
          <EmptyState icon={UserMultiple02Icon}>{t('spectators.groups.empty')}</EmptyState>
        ) : null}
        {state.status === 'success' && state.data.length > 0 ? (
          <ul className="grid gap-3 sm:grid-cols-2">
            {state.data.map((group) => (
              <li key={group.id}>
                <Link
                  to={`/groups/${group.id}`}
                  className="group grid h-full gap-3 rounded-xl bg-background/60 p-4 ring-1 ring-foreground/10 outline-none transition-shadow hover:shadow-md focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/20"
                >
                  <span className="flex items-start justify-between gap-3">
                    <span className="flex min-w-0 items-center gap-3">
                      <Avatar name={group.name} className="size-10" />
                      <span className="grid min-w-0 gap-0.5">
                        <span className="font-semibold break-words">{group.name}</span>
                        <span className="text-sm text-muted-foreground">
                          {t('spectators.groups.members', { count: group.members.length })}
                        </span>
                      </span>
                    </span>
                    <Icon icon={ArrowRight01Icon} size={18} className="mt-1 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
                  </span>
                  {group.owner_id === userId ? (
                    <Chip className="justify-self-start">
                      <Icon icon={CrownIcon} size={12} />
                      {t('spectators.groups.owner')}
                    </Chip>
                  ) : null}
                </Link>
              </li>
            ))}
          </ul>
        ) : null}
      </SectionCard>
    </div>
  )
}
