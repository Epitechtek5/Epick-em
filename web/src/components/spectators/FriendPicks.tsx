import { Clock01Icon, UserMultiple02Icon } from '@hugeicons/core-free-icons'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'

import { Avatar } from '@/components/common/page-blocks'
import { StateMessage } from '@/components/games/StateMessage'
import { OutcomeBadge } from '@/components/predictions/PredictionBadges'
import { Button } from '@/components/ui/button'
import { Icon } from '@/components/ui/icon'
import { PICKEM_EVENTS, PREDICTION_EVENTS } from '@/features/predictions/events'
import { formatScore, picksOf } from '@/features/predictions/status'
import type { Outcome } from '@/features/predictions/types'
import { getGroupMatchPredictions, getGroupQuestionAnswers } from '@/features/spectators/api'
import { groupErrorKey, isGroupGone } from '@/features/spectators/errors'
import type { FriendAnswer, FriendPrediction, Group } from '@/features/spectators/types'
import { useAnnouncement } from '@/hooks/use-announcement'
import { useAsyncResource } from '@/hooks/use-async-resource'
import { useLiveUpdates } from '@/hooks/use-live-updates'
import { useMyGroups } from '@/hooks/use-spectator-scopes'
import { useI18n } from '@/i18n/context'
import { useAuth } from '@/lib/auth/auth-context'
import { FilterSelect } from './FilterSelect'

type Subject =
  | { kind: 'match'; id: string; nameOf: (participantId: string) => string }
  | { kind: 'question'; id: string; describe: (answer: FriendAnswer) => string }

interface FriendRow {
  user_id: string
  username: string | null
  label: string
  outcome: Outcome
  points: number
}

function describePrediction(prediction: FriendPrediction, nameOf: (id: string) => string) {
  const names = picksOf(prediction).map(nameOf).join(' › ')
  return prediction.score ? `${names} · ${formatScore(prediction.score)}` : names
}

// Choix nommés des membres de mes groupes pour un match ou une question du Pick'em. Rien n'est
// demandé tant que le bloc est replié ; le serveur ne les donne qu'une fois le choix fermé
// (`locked`), et seulement aux membres du groupe. `groups` : mes groupes déjà chargés par la page
// (sinon ils sont lus ici).
export function FriendPicks({ tournamentId, subject, groups }: { tournamentId: string; subject: Subject; groups?: readonly Group[] }) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  return (
    <details
      className="group/friends rounded-xl ring-1 ring-foreground/10"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="flex min-h-10 cursor-pointer items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold outline-none hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50">
        <Icon icon={UserMultiple02Icon} size={18} className="text-primary dark:text-violet-300" />
        {t('spectators.friendPicks.title')}
      </summary>
      {open ? (
        <div className="grid gap-3 px-3 pt-1 pb-3">
          {groups ? (
            <FriendPicksBody tournamentId={tournamentId} subject={subject} groups={groups} />
          ) : (
            <LoadedGroups tournamentId={tournamentId} subject={subject} />
          )}
        </div>
      ) : null}
    </details>
  )
}

function LoadedGroups({ tournamentId, subject }: { tournamentId: string; subject: Subject }) {
  const { t } = useI18n()
  const { state, reload } = useMyGroups()
  if (state.status === 'loading') return <StateMessage kind="loading">{t('common.loading')}</StateMessage>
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
  return <FriendPicksBody tournamentId={tournamentId} subject={subject} groups={state.data} />
}

function FriendPicksBody({ tournamentId, subject, groups }: { tournamentId: string; subject: Subject; groups: readonly Group[] }) {
  const { t } = useI18n()
  const [selected, setSelected] = useState<string | null>(null)
  if (groups.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        {t('spectators.friendPicks.noGroups')}{' '}
        <Link to="/groups" className="font-medium text-primary underline underline-offset-4 dark:text-violet-300">
          {t('spectators.groups.title')}
        </Link>
      </p>
    )
  }
  const group = groups.find((candidate) => candidate.id === selected) ?? groups[0]
  return (
    <>
      {groups.length > 1 ? (
        <FilterSelect
          label={t('spectators.filters.group')}
          value={group.id}
          options={groups.map((candidate) => ({ value: candidate.id, label: candidate.name }))}
          onChange={setSelected}
        />
      ) : (
        <p className="text-sm text-muted-foreground">{t('spectators.friendPicks.groupName', { name: group.name })}</p>
      )}
      <GroupPicksList tournamentId={tournamentId} subject={subject} groupId={group.id} />
    </>
  )
}

function GroupPicksList({ tournamentId, subject, groupId }: { tournamentId: string; subject: Subject; groupId: string }) {
  const { t } = useI18n()
  const { userId } = useAuth()
  const { state, reload, refresh } = useAsyncResource(
    async (signal): Promise<{ locked: boolean; rows: FriendRow[] }> => {
      if (subject.kind === 'match') {
        const result = await getGroupMatchPredictions(groupId, tournamentId, subject.id, signal)
        return {
          locked: result.locked,
          rows: result.predictions.map((prediction) => ({
            user_id: prediction.user_id,
            username: prediction.username,
            label: describePrediction(prediction, subject.nameOf),
            outcome: prediction.outcome,
            points: prediction.points,
          })),
        }
      }
      const result = await getGroupQuestionAnswers(groupId, tournamentId, subject.id, signal)
      return {
        locked: result.locked,
        rows: result.answers.map((answer) => ({
          user_id: answer.user_id,
          username: answer.username,
          label: subject.describe(answer),
          outcome: answer.outcome,
          points: answer.points,
        })),
      }
    },
    [groupId, tournamentId, subject.kind, subject.id],
  )
  // Fermeture, résultat ou correction : relecture silencieuse (la liste et le focus restent).
  useLiveUpdates(
    `tournament:${tournamentId}`,
    subject.kind === 'match' ? [...PREDICTION_EVENTS, 'leaderboard.updated'] : [...PICKEM_EVENTS, 'leaderboard.updated'],
    refresh,
    (event) => subject.kind !== 'match' || event.data.match_id === undefined || event.data.match_id === subject.id,
  )

  const data = state.status === 'success' ? state.data : null
  const { message, announce } = useAnnouncement()
  const seen = useRef<string | null>(null)
  useEffect(() => {
    if (!data) return
    const now = JSON.stringify(data)
    const previous = seen.current
    seen.current = now
    if (previous !== null && previous !== now) announce(t('spectators.friendPicks.updated'))
  }, [data, announce, t])

  return (
    <>
      <p role="status" className="sr-only">
        {message}
      </p>
      {state.status === 'loading' ? <StateMessage kind="loading">{t('common.loading')}</StateMessage> : null}
      {state.status === 'error' ? (
        <StateMessage
          kind="error"
          action={
            isGroupGone(state.error) ? undefined : (
              <Button variant="outline" size="sm" onClick={reload}>
                {t('common.retry')}
              </Button>
            )
          }
        >
          {t(groupErrorKey(state.error))}
        </StateMessage>
      ) : null}
      {data && !data.locked ? (
        <p className="flex items-center gap-2 rounded-lg bg-muted p-3 text-sm">
          <Icon icon={Clock01Icon} size={16} className="shrink-0" />
          {t('spectators.friendPicks.afterLock')}
        </p>
      ) : null}
      {data && data.locked && data.rows.length === 0 ? <p className="text-sm text-muted-foreground">{t('spectators.friendPicks.empty')}</p> : null}
      {data && data.locked && data.rows.length > 0 ? (
        <ul aria-label={t('spectators.friendPicks.title')} className="grid gap-2">
          {data.rows.map((row) => {
            const name = row.username ?? t('predictions.unknownUser')
            const mine = row.user_id === userId
            return (
              <li
                key={row.user_id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-background/60 px-3 py-2 text-sm ring-1 ring-foreground/10 dark:bg-input/20"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <Avatar name={name} className="size-7" />
                  <span className="grid min-w-0">
                    <span className="font-semibold break-words">
                      {name}
                      {mine ? ` (${t('predictions.leaderboard.you')})` : null}
                    </span>
                    <span className="break-words">{row.label || t('predictions.pickem.noAnswer')}</span>
                  </span>
                </span>
                <OutcomeBadge outcome={row.outcome} points={row.points} />
              </li>
            )
          })}
        </ul>
      ) : null}
    </>
  )
}
