import { Fragment, useCallback, useState, type ReactNode } from 'react';
import { FlatList, Modal, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import ArrowLeft01Icon from '@hugeicons/core-free-icons/ArrowLeft01Icon';
import Clock01Icon from '@hugeicons/core-free-icons/Clock01Icon';
import SquareLock01Icon from '@hugeicons/core-free-icons/SquareLock01Icon';
import SquareUnlock01Icon from '@hugeicons/core-free-icons/SquareUnlock01Icon';
import UserGroupIcon from '@hugeicons/core-free-icons/UserGroupIcon';
import ChampionIcon from '@hugeicons/core-free-icons/ChampionIcon';
import { ArenaBackground } from '@/components/agenda/HomeMatchHero';
import { ParticipantEmblem } from '@/components/agenda/ParticipantEmblem';
import { StepOptionSelect } from '@/components/steps/option-select';
import { Button } from '@/components/ui/button';
import { ScreenState } from '@/components/ui/feedback';
import { Icon } from '@/components/ui/icon';
import { MenuRow } from '@/components/ui/navigation';
import { Text } from '@/components/ui/text';
import { useAuth } from '@/features/auth/session';
import { useGameResource } from '@/features/games/use-game-resource';
import {
  predictionError,
  type PickemQuestion,
} from '@/features/predictions/api';
import { useLiveUpdates } from '@/features/predictions/live';
import type { PredictionParticipant } from '@/features/predictions/participant';
import { describeAnswer } from '@/features/predictions/pickem';
import { summarizeAnswer } from '@/features/predictions/pickem-labels';
import { usePredictionDeadline } from '@/features/predictions/use-prediction-deadline';
import { spectatorsApi } from '@/features/spectators/api';
import {
  listFriendPicks,
  type FriendPick,
} from '@/features/spectators/friend-picks';
import { useTranslation } from '@/i18n';

export type FriendSubject = {
  tournamentId: string;
  tournamentName: string;
  id: string;
  deadline?: string | null;
} & (
  | { kind: 'match'; players: PredictionParticipant[] }
  | {
      kind: 'question';
      heading: string;
      question: PickemQuestion;
      participant: (id: string) => PredictionParticipant;
    }
);

const events = [
  'predictions.updated',
  'pickem.resolved',
  'pickem.question_cancelled',
  'tournament.updated',
  'tournament.deleted',
];

export function PicksDialog({
  title,
  back,
  children,
}: {
  title: string;
  back: () => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  return (
    <Modal animationType="slide" onRequestClose={back}>
      <View
        accessibilityViewIsModal
        className="flex-1 bg-background px-4"
        style={{ paddingTop: insets.top, paddingBottom: insets.bottom }}
      >
        <View className="flex-row items-center gap-1 pb-2">
          <Button
            size="icon"
            variant="ghost"
            accessibilityLabel={t('common.back')}
            onPress={back}
          >
            <Icon icon={ArrowLeft01Icon} tone="foreground" />
          </Button>
          <Text accessibilityRole="header" className="flex-1 text-lg font-bold">
            {title}
          </Text>
        </View>
        {children}
      </View>
    </Modal>
  );
}

export function FriendPicks({ subject }: { subject: FriendSubject }) {
  const { t } = useTranslation();
  const { token, user } = useAuth();
  const [open, setOpen] = useState(false);
  if (!token || !user) return null;
  const title = t('friendPicks.' + subject.kind);
  return (
    <>
      <MenuRow
        label={title}
        icon={UserGroupIcon}
        onPress={() => setOpen(true)}
      />
      {open && (
        <PicksDialog title={title} back={() => setOpen(false)}>
          <FriendResults subject={subject} />
        </PicksDialog>
      )}
    </>
  );
}

function SubjectHero({
  subject,
  locked,
}: {
  subject: FriendSubject;
  locked: boolean;
}) {
  return (
    <View className="gap-3 overflow-hidden rounded-[17px] bg-[#51178a] p-4">
      <ArenaBackground />
      <View className="flex-row items-center gap-2">
        <Text className="flex-1 text-xs font-semibold text-[#f4eaff]">
          {subject.tournamentName}
        </Text>
        <Icon
          icon={locked ? SquareUnlock01Icon : SquareLock01Icon}
          tone="primary-foreground"
        />
      </View>
      {subject.kind === 'question' ? (
        <View className="items-center gap-2 py-4">
          <Icon icon={ChampionIcon} tone="primary-foreground" size={24} />
          <Text className="text-center text-xl font-bold text-white">
            {subject.heading}
          </Text>
        </View>
      ) : (
        <View className="flex-row flex-wrap items-center justify-evenly gap-2 py-2">
          {subject.players.map((player, index) => (
            <Fragment key={player.participant_id}>
              {index === 1 && subject.players.length === 2 ? (
                <Text className="text-2xl font-extrabold text-white">VS</Text>
              ) : null}
              <View
                className={
                  subject.players.length === 2
                    ? 'min-w-0 flex-1 items-center gap-1'
                    : 'w-24 items-center gap-1'
                }
              >
                <ParticipantEmblem
                  participant={player}
                  fallbackKey={player.participant_id + player.name}
                  size="hero"
                />
                <Text className="text-center font-bold text-white">
                  {player.name}
                </Text>
              </View>
            </Fragment>
          ))}
        </View>
      )}
    </View>
  );
}

function FriendRow({
  pick,
  subject,
}: {
  pick: FriendPick;
  subject: FriendSubject;
}) {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const name =
    pick.user_id === user?.id
      ? t('friendPicks.you')
      : (pick.username ?? t('predictions.unknownUser'));
  let label: string;
  let emblem: PredictionParticipant | undefined;
  if ('answer' in pick && subject.kind === 'question') {
    const answer = describeAnswer(pick.answer);
    label = summarizeAnswer(
      answer,
      subject.question,
      subject.participant,
      t,
      i18n.language,
    );
    if (answer.participantIds?.length === 1)
      emblem = subject.participant(answer.participantIds[0]);
  } else if ('winner_id' in pick && subject.kind === 'match') {
    const player = (id: string) =>
      subject.players.find((p) => p.participant_id === id);
    if (pick.winner_id) {
      emblem = player(pick.winner_id);
      label = emblem?.name ?? t('steps.unknownParticipant');
      if (pick.score)
        label += ' · ' + pick.score.winner_games + '–' + pick.score.loser_games;
    } else {
      label = (pick.ranking ?? [])
        .map((id) => player(id)?.name ?? t('steps.unknownParticipant'))
        .join(' › ');
    }
  } else return null;
  return (
    <View
      accessible
      className="min-h-14 flex-row items-center gap-2 rounded-2xl border border-border bg-card px-3 py-2"
    >
      <ParticipantEmblem
        participant={{ participant_id: pick.user_id, name }}
        fallbackKey={pick.user_id + (pick.username ?? '')}
        size="choice"
      />
      <Text className="min-w-0 flex-1 font-semibold">{name}</Text>
      <Text className="max-w-[48%] text-right font-semibold">
        {label || t('common.noData')}
      </Text>
      {emblem && (
        <ParticipantEmblem
          participant={emblem}
          fallbackKey={emblem.participant_id + emblem.name}
          size="choice"
        />
      )}
    </View>
  );
}

export function FriendResults({
  subject,
  groupId,
}: {
  subject: FriendSubject;
  groupId?: string;
}) {
  const { t } = useTranslation();
  const { user, token } = useAuth();
  const [selection, setSelection] = useState(groupId);
  const { tournamentId, id, kind } = subject;
  const load = useCallback(
    async (access: string) => {
      const groups = await spectatorsApi(access).groups();
      const group = selection
        ? groups.find((g) => g.id === selection)
        : groups[0];
      if (!group) return null;
      const result = await listFriendPicks(
        access,
        group.id,
        tournamentId,
        kind,
        id,
      );
      return { groups, group, ...result };
    },
    [selection, tournamentId, id, kind],
  );
  const { data, error, loading, refreshing, reload } = useGameResource(
    load,
    predictionError,
    '/groups',
  );
  useLiveUpdates('tournament:' + tournamentId, events, () =>
    reload(false, true),
  );
  usePredictionDeadline(data?.locked ? null : subject.deadline, reload);

  if (!token || !user) return null;
  if (!data || error) {
    return (
      <ScreenState
        loading={loading}
        error={Boolean(error)}
        message={t(
          error || (loading ? 'common.loading' : 'friendPicks.noGroups'),
        )}
        onRetry={error ? () => void reload(true, true) : undefined}
      />
    );
  }

  return (
    <FlatList
      contentContainerClassName="gap-2 pb-5"
      data={data.picks}
      keyExtractor={(pick) => pick.id}
      refreshing={refreshing}
      onRefresh={() => void reload(true, true)}
      ListHeaderComponent={
        <View className="gap-4 pb-2">
          <SubjectHero subject={subject} locked={data.locked} />
          {data.groups.length > 1 ? (
            <StepOptionSelect
              hideLabel
              label={t('friendPicks.group')}
              value={data.group.id}
              options={data.groups.map((group) => group.id)}
              labelFor={(value) =>
                data.groups.find((group) => group.id === value)?.name ?? ''
              }
              renderAdornment={() => (
                <Icon icon={UserGroupIcon} tone="primary" />
              )}
              onSelect={setSelection}
            />
          ) : (
            <View className="min-h-14 flex-row items-center gap-3 rounded-2xl border border-border bg-card px-3 py-2">
              <View className="size-10 items-center justify-center rounded-xl bg-accent">
                <Icon icon={UserGroupIcon} tone="primary" />
              </View>
              <Text className="flex-1 font-semibold">{data.group.name}</Text>
            </View>
          )}
        </View>
      }
      ListEmptyComponent={
        <View
          className="items-center gap-3 px-3 py-6"
          accessibilityLiveRegion="polite"
        >
          {!data.locked && (
            <View className="size-10 items-center justify-center rounded-xl bg-amber-100 dark:bg-amber-950">
              <Icon icon={Clock01Icon} tone="foreground" />
            </View>
          )}
          <Text className="text-center text-lg font-semibold">
            {t(data.locked ? 'friendPicks.empty' : 'friendPicks.afterLock')}
          </Text>
        </View>
      }
      renderItem={({ item }) => <FriendRow pick={item} subject={subject} />}
    />
  );
}
