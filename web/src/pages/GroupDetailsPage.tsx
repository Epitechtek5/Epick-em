import {
  ArrowLeft01Icon,
  CrownIcon,
  Edit02Icon,
  Logout01Icon,
  Target02Icon,
  UserMultiple02Icon,
  UserRemove01Icon,
} from '@hugeicons/core-free-icons'
import { useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router'

import { ConfirmDeleteDialog } from '@/components/common/ConfirmDeleteDialog'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { Avatar, Chip, HERO_ACTION, HERO_BACK, PageHero, SectionCard } from '@/components/common/page-blocks'
import { StateMessage } from '@/components/games/StateMessage'
import { InvitationsSection } from '@/components/invitations/InvitationsSection'
import { GroupLeaderboard } from '@/components/spectators/GroupLeaderboard'
import { GroupNameForm } from '@/components/spectators/GroupNameForm'
import { Button } from '@/components/ui/button'
import { Icon } from '@/components/ui/icon'
import { readNotice } from '@/features/games/notice'
import { deleteGroup, getGroup, removeGroupMember, renameGroup } from '@/features/spectators/api'
import { groupErrorKey, isGroupGone } from '@/features/spectators/errors'
import type { Group } from '@/features/spectators/types'
import { isUuid } from '@/features/teams/validation'
import { useAsyncResource } from '@/hooks/use-async-resource'
import { useDocumentTitle } from '@/hooks/use-document-title'
import { useI18n, type MessageKey, type Params } from '@/i18n/context'
import { useAuth } from '@/lib/auth/auth-context'

// Groupe privé (/groups/:id), réservé à ses membres : membres, classement du groupe et, pour le
// propriétaire, renommage, invitations, retrait d'un membre et suppression. Un membre quitte le
// groupe ; il perd alors l'accès à ses données privées (le serveur répond 404).
export default function GroupDetailsPage() {
  const { id = '' } = useParams()
  const { t } = useI18n()
  const valid = isUuid(id)
  const { state, reload, refresh } = useAsyncResource((signal) => (valid ? getGroup(id, signal) : Promise.resolve(null)), [id])
  const group = state.status === 'success' ? state.data : null
  useDocumentTitle(group?.name ?? t('spectators.groups.title'))

  const back = (
    <Link to="/groups" className={HERO_BACK}>
      <Icon icon={ArrowLeft01Icon} size={16} />
      {t('spectators.groups.back')}
    </Link>
  )

  if (!valid || (state.status === 'error' && isGroupGone(state.error))) {
    return (
      <div className="grid w-full max-w-5xl gap-6 self-start">
        <PageHero icon={UserMultiple02Icon} title={t('spectators.groups.title')} back={back} />
        <StateMessage kind="error">{t('spectators.errors.groupNotFound')}</StateMessage>
      </div>
    )
  }

  return (
    <div className="grid w-full max-w-5xl gap-6 self-start">
      {state.status === 'loading' ? (
        <>
          <PageHero icon={UserMultiple02Icon} title={t('spectators.groups.title')} back={back} />
          <StateMessage kind="loading">{t('common.loading')}</StateMessage>
        </>
      ) : null}
      {state.status === 'error' ? (
        <>
          <PageHero icon={UserMultiple02Icon} title={t('spectators.groups.title')} back={back} />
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
        </>
      ) : null}
      {/* Relecture silencieuse après un changement : la page (et le focus) reste en place. */}
      {group ? <GroupView key={group.id} group={group} back={back} onChanged={refresh} /> : null}
    </div>
  )
}

function GroupView({ group, back, onChanged }: { group: Group; back: React.ReactNode; onChanged: () => void }) {
  const { t } = useI18n()
  const { userId } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [notice, setNotice] = useState(() => readNotice(location.state))
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; key: MessageKey; params?: Params } | null>(null)
  const [renaming, setRenaming] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const owner = group.owner_id === userId
  const ownerName = group.members.find((member) => member.user_id === group.owner_id)?.username ?? t('predictions.unknownUser')

  async function run(key: string, action: () => Promise<void>) {
    setBusy(key)
    setFeedback(null)
    setNotice(null)
    try {
      await action()
    } catch (caught) {
      setFeedback({ kind: 'error', key: groupErrorKey(caught) })
      if (isGroupGone(caught)) onChanged()
    } finally {
      setBusy(null)
    }
  }

  const leave = () =>
    run('leave', async () => {
      await removeGroupMember(group.id, userId ?? '')
      navigate('/groups', { replace: true, state: { notice: { key: 'spectators.groups.left', params: { name: group.name } } } })
    })

  const remove = () =>
    run('delete', async () => {
      await deleteGroup(group.id)
      navigate('/groups', { replace: true, state: { notice: { key: 'spectators.groups.deleted', params: { name: group.name } } } })
    })

  const kick = (memberId: string, name: string) =>
    run(memberId, async () => {
      await removeGroupMember(group.id, memberId)
      setFeedback({ kind: 'success', key: 'spectators.groups.memberRemoved', params: { name } })
      onChanged()
    })

  return (
    <>
      <PageHero
        icon={UserMultiple02Icon}
        media={<Avatar name={group.name} className="size-14 text-lg ring-2 ring-white/40" />}
        title={group.name}
        description={t('spectators.groups.summary', { count: group.members.length, owner: ownerName })}
        back={back}
      >
        <div className="flex flex-wrap gap-2">
          {owner ? (
            <>
              <Button variant="outline" className={HERO_ACTION} aria-expanded={renaming} onClick={() => setRenaming((open) => !open)}>
                <Icon icon={Edit02Icon} />
                {t('spectators.groups.rename')}
              </Button>
              <ConfirmDeleteDialog
                label={t('spectators.groups.delete')}
                busyLabel={t('spectators.groups.deleting')}
                title={t('spectators.groups.confirmDeleteTitle')}
                description={t('spectators.groups.confirmDelete', { name: group.name })}
                busy={busy === 'delete'}
                onConfirm={() => void remove()}
              />
            </>
          ) : (
            <ConfirmDialog
              label={t('spectators.groups.leave')}
              busyLabel={t('spectators.groups.leaving')}
              title={t('spectators.groups.confirmLeaveTitle')}
              description={t('spectators.groups.confirmLeave', { name: group.name })}
              icon={Logout01Icon}
              variant="destructive"
              busy={busy === 'leave'}
              onConfirm={() => void leave()}
            />
          )}
        </div>
      </PageHero>

      {notice ? <StateMessage kind="success">{t(notice.key, notice.params)}</StateMessage> : null}
      {feedback ? <StateMessage kind={feedback.kind}>{t(feedback.key, feedback.params)}</StateMessage> : null}

      {owner && renaming ? (
        <SectionCard id="group-rename-title" icon={Edit02Icon} title={t('spectators.groups.rename')}>
          <GroupNameForm
            label={t('spectators.groups.name')}
            submitLabel={t('spectators.groups.renameSubmit')}
            busyLabel={t('spectators.groups.renaming')}
            icon={Edit02Icon}
            initial={group.name}
            onCancel={() => setRenaming(false)}
            onSubmit={async (name) => {
              await renameGroup(group.id, name)
              setRenaming(false)
              setFeedback({ kind: 'success', key: 'spectators.groups.renamed', params: { name } })
              onChanged()
            }}
          />
        </SectionCard>
      ) : null}

      <GroupLeaderboard groupId={group.id} title={t('spectators.groupLeaderboard.title', { name: group.name })} />

      <SectionCard
        id="group-members-title"
        icon={UserMultiple02Icon}
        title={t('spectators.groups.membersTitle')}
        subtitle={t('spectators.groups.members', { count: group.members.length })}
      >
        <ul className="grid gap-2 sm:grid-cols-2">
          {group.members.map((member) => {
            const name = member.username ?? t('predictions.unknownUser')
            const isOwner = member.user_id === group.owner_id
            return (
              <li key={member.user_id} className="flex min-h-14 items-center justify-between gap-3 rounded-xl bg-background/60 px-3 py-2 ring-1 ring-foreground/10 dark:bg-input/20">
                <span className="flex min-w-0 items-center gap-3">
                  <Avatar name={name} />
                  <span className="grid min-w-0 gap-0.5">
                    <span className="font-medium break-words">
                      {name}
                      {member.user_id === userId ? ` (${t('predictions.leaderboard.you')})` : null}
                    </span>
                    {isOwner ? (
                      <Chip className="justify-self-start">
                        <Icon icon={CrownIcon} size={12} />
                        {t('spectators.groups.owner')}
                      </Chip>
                    ) : null}
                  </span>
                </span>
                {owner && !isOwner ? (
                  <ConfirmDialog
                    label={t('spectators.groups.removeMember')}
                    busyLabel={t('spectators.groups.removing')}
                    triggerAriaLabel={t('spectators.groups.removeMemberFor', { name })}
                    title={t('spectators.groups.confirmRemoveTitle')}
                    description={t('spectators.groups.confirmRemove', { name })}
                    icon={UserRemove01Icon}
                    variant="outline"
                    size="sm"
                    busy={busy === member.user_id}
                    disabled={busy !== null}
                    onConfirm={() => void kick(member.user_id, name)}
                  />
                ) : null}
              </li>
            )
          })}
        </ul>
      </SectionCard>

      <SectionCard id="group-picks-title" icon={Target02Icon} title={t('spectators.friendPicks.title')} subtitle={t('spectators.friendPicks.where')}>
        <div className="flex flex-wrap gap-2">
          <Link to="/predictions" className="text-sm font-medium text-primary underline underline-offset-4 dark:text-violet-300">
            {t('spectators.friendPicks.openPredictions')}
          </Link>
          <Link to="/tournaments" className="text-sm font-medium text-primary underline underline-offset-4 dark:text-violet-300">
            {t('spectators.friendPicks.openTournaments')}
          </Link>
        </div>
      </SectionCard>

      {owner ? (
        <InvitationsSection
          type="group"
          resourceId={group.id}
          resourceName={group.name}
          hint={t('invitations.manage.groupHint')}
          loadExcluded={() => Promise.resolve(group.members.map((member) => member.user_id))}
        />
      ) : null}
    </>
  )
}
