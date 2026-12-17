import { useCallback, useState } from 'react';
import { FlatList, Pressable, RefreshControl, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import TransactionHistoryIcon from '@hugeicons/core-free-icons/TransactionHistoryIcon';
import ArrowRight01Icon from '@hugeicons/core-free-icons/ArrowRight01Icon';
import Globe02Icon from '@hugeicons/core-free-icons/Globe02Icon';
import TrophyIcon from '@hugeicons/core-free-icons/TrophyIcon';
import Calendar03Icon from '@hugeicons/core-free-icons/Calendar03Icon';
import UserGroupIcon from '@hugeicons/core-free-icons/UserGroupIcon';
import Award01Icon from '@hugeicons/core-free-icons/Award01Icon';
import { Podium, SpectatorEmblem } from '@/components/predictions/Podium';
import { GroupPicks } from '@/components/predictions/GroupPicks';
import { StepOptionSelect } from '@/components/steps/option-select';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { ScreenState } from '@/components/ui/feedback';
import { Text } from '@/components/ui/text';
import { useAuth } from '@/features/auth/session';
import { useGameResource } from '@/features/games/use-game-resource';
import { predictionError } from '@/features/predictions/api';
import { useLiveUpdates } from '@/features/predictions/live';
import {
  spectatorsApi,
  tournamentOptions,
  type Scope,
  type NamedScope,
} from '@/features/spectators/api';
import { getTournament } from '@/features/tournaments/api';
import { useTranslation } from '@/i18n';

function PointAdjustment({
  points,
  tournamentId,
}: {
  points: number;
  tournamentId?: string;
}) {
  const { t, i18n } = useTranslation();
  const [previous, setPrevious] = useState(points);
  const [change, setChange] = useState(0);
  if (points !== previous) {
    setChange(points - previous);
    setPrevious(points);
  }
  if (!change) return null;
  return (
    <Pressable
      accessibilityRole="button"
      className="min-h-12 flex-row items-center justify-center gap-2 rounded-2xl bg-accent px-3"
      onPress={() =>
        router.push({
          pathname: '/(authenticated)/score-history',
          params: tournamentId ? { tournamentId } : {},
        })
      }
    >
      <Icon icon={TransactionHistoryIcon} tone="primary" />
      <Text
        accessibilityLiveRegion="polite"
        className="font-semibold text-primary"
      >
        {t('spectators.points')} · {change > 0 ? '+' : ''}
        {t('predictions.points', {
          points: change.toLocaleString(i18n.language),
        })}
      </Text>
      <Icon icon={ArrowRight01Icon} tone="primary" />
    </Pressable>
  );
}
const events = [
  'leaderboard.updated',
  'tournament.updated',
  'tournament.deleted',
];
const scopes = [
  ['global', Globe02Icon, 'spectators.global'],
  ['tournament', TrophyIcon, 'predictions.tournamentScope'],
  ['season', Calendar03Icon, 'spectators.season'],
  ['group', UserGroupIcon, 'spectators.group'],
] as const;

export default function LeaderboardScreen() {
  const params = useLocalSearchParams<{
    tournamentId?: string;
    scope?: string;
    groupId?: string;
  }>();
  const { user } = useAuth();
  const { t, i18n } = useTranslation();
  const insets = useSafeAreaInsets();
  const [scope, setScope] = useState<Scope>(
    params.scope === 'group'
      ? 'group'
      : params.tournamentId
        ? 'tournament'
        : 'global',
  );
  const [selection, setSelection] = useState<Partial<Record<Scope, string>>>({
    tournament: params.tournamentId,
    group: params.groupId,
  });
  const [page, setPage] = useState(0);
  const selected = selection[scope];
  const userId = user?.id;
  const load = useCallback(
    async (token: string) => {
      const api = spectatorsApi(token);
      let options: NamedScope[] = [];
      if (scope === 'tournament') {
        if (params.tournamentId) {
          const tournament = await getTournament(token, params.tournamentId);
          options = [{ id: params.tournamentId, name: tournament.name }];
        } else options = await tournamentOptions(token);
      } else if (scope === 'group') options = await api.groups();
      else if (scope === 'season') options = await api.seasons();
      const target = selected
        ? options.find((option) => option.id === selected)
        : options[0];
      if (!userId || (!target && scope !== 'global'))
        return { options, target, board: null };
      const groupTournamentId =
        scope === 'group' ? params.tournamentId : undefined;
      const [board, groupTournament] = await Promise.all([
        api.rankings(scope, target?.id ?? '', page, userId, groupTournamentId),
        groupTournamentId ? getTournament(token, groupTournamentId) : undefined,
      ]);
      return { options, target, board, groupTournament };
    },
    [scope, params.tournamentId, selected, page, userId],
  );
  const { data, error, loading, refreshing, reload } = useGameResource(
    load,
    predictionError,
  );
  const tournamentId =
    scope === 'tournament'
      ? (data?.target?.id ?? selected)
      : scope === 'group'
        ? params.tournamentId
        : undefined;
  const connected = useLiveUpdates(
    tournamentId ? 'tournament:' + tournamentId : 'leaderboard',
    events,
    () => reload(false, true),
  );
  const board = data?.board;
  const groupId = scope === 'group' ? data?.target?.id : undefined;
  const empty = {
    group: selected ? 'spectators.unavailable' : 'friendPicks.noGroups',
    season: 'spectators.emptySeason',
    tournament: 'spectators.emptyTournament',
    global: 'predictions.emptyLeaderboard',
  };
  const rows = board?.rows ?? [];
  const withPodium = page === 0 && rows.length > 0;
  const rest = withPodium
    ? rows.slice(3).filter((row) => row.user_id !== userId)
    : rows;
  return (
    <FlatList
      className="flex-1 bg-background"
      contentContainerClassName="gap-2 px-4 pt-3"
      contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
      data={rest}
      keyExtractor={(row) => row.user_id}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => void reload(true, true)}
        />
      }
      ListHeaderComponent={
        <View className="gap-3">
          <View className="flex-row gap-1">
            {scopes.map(([key, icon, label]) => (
              <Pressable
                key={key}
                accessibilityRole="button"
                accessibilityState={{ selected: key === scope }}
                onPress={() => {
                  setScope(key);
                  setPage(0);
                }}
                className={
                  'min-h-16 flex-1 items-center justify-center gap-1 rounded-2xl py-2 ' +
                  (scope === key ? 'bg-accent' : '')
                }
              >
                <Icon
                  icon={icon}
                  size={22}
                  tone={scope === key ? 'primary' : 'muted-foreground'}
                />
                <Text
                  className={
                    'text-center text-xs font-semibold ' +
                    (scope === key ? 'text-primary' : 'text-muted-foreground')
                  }
                >
                  {t(label)}
                </Text>
              </Pressable>
            ))}
          </View>
          {data && data.options.length > 1 && (
            <StepOptionSelect
              hideLabel
              label={t(scopes.find(([key]) => key === scope)![2])}
              value={data.target?.id ?? ''}
              options={data.options.map((o) => o.id)}
              labelFor={(id) =>
                data.options.find((o) => o.id === id)?.name ??
                t('spectators.unavailable')
              }
              onSelect={(id) => {
                setSelection({ ...selection, [scope]: id });
                setPage(0);
              }}
            />
          )}
          {withPodium && (
            <Podium
              rows={rows}
              mine={board?.mine}
              title={
                data?.groupTournament
                  ? data.target?.name + ' · ' + data.groupTournament.name
                  : (data?.target?.name ?? t('predictions.allTournaments'))
              }
              connected={connected}
              tournamentId={tournamentId}
            />
          )}
          <View className="flex-row gap-2">
            <Pressable
              accessibilityRole="button"
              className="min-h-14 flex-1 flex-row items-center gap-2 rounded-2xl border border-border bg-card p-2"
              onPress={() =>
                router.push({
                  pathname: '/(authenticated)/groups',
                  params: groupId ? { groupId } : {},
                })
              }
            >
              <View className="rounded-xl bg-accent p-2">
                <Icon icon={UserGroupIcon} tone="primary" />
              </View>
              <Text className="flex-1 text-sm font-semibold">
                {t('spectators.groups')}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              className="min-h-14 flex-1 flex-row items-center gap-2 rounded-2xl border border-border bg-card p-2"
              onPress={() =>
                router.push({
                  pathname: '/(authenticated)/awards',
                  params: tournamentId ? { tournamentId } : {},
                })
              }
            >
              <View className="rounded-xl bg-amber-100 dark:bg-amber-950 p-2">
                <Icon icon={Award01Icon} tone="foreground" />
              </View>
              <Text className="flex-1 text-sm font-semibold">
                {t('spectators.awards')}
              </Text>
            </Pressable>
          </View>
          {board?.mine && withPodium && (
            <PointAdjustment
              key={[scope, data?.target?.id, userId].join(':')}
              points={board.mine.points}
              tournamentId={tournamentId}
            />
          )}
          {groupId && board && (
            <GroupPicks
              key={groupId}
              groupId={groupId}
              tournament={data?.groupTournament}
            />
          )}
          {(error || !rows.length) && (
            <ScreenState
              loading={loading}
              error={!!error}
              message={t(
                error ||
                  (loading
                    ? 'common.loading'
                    : board
                      ? 'predictions.emptyLeaderboard'
                      : empty[scope]),
              )}
              onRetry={error ? () => void reload() : undefined}
            />
          )}
        </View>
      }
      renderItem={({ item }) => (
        <View className="min-h-14 flex-row items-center gap-3 rounded-2xl border border-border bg-card px-3 py-2">
          <Text variant="muted">{item.rank}</Text>
          <SpectatorEmblem id={item.user_id} name={item.username ?? ''} />
          <Text className="flex-1 text-sm font-semibold">
            {item.username ?? t('predictions.unknownUser')}
          </Text>
          <Text className="text-sm font-bold">
            {t('predictions.points', {
              points: item.points.toLocaleString(i18n.language),
            })}
          </Text>
        </View>
      )}
      ListFooterComponent={
        board && (page > 0 || board.more) ? (
          <View className="flex-row flex-wrap items-center justify-between gap-2 pt-3">
            <Button
              size="sm"
              variant="outline"
              disabled={!page || loading}
              onPress={() => setPage(page - 1)}
            >
              <Text>{t('predictions.previous')}</Text>
            </Button>
            <Text accessibilityLiveRegion="polite">
              {t('predictions.page', { page: page + 1 })}
            </Text>
            <Button
              size="sm"
              variant="outline"
              disabled={!board.more || loading}
              onPress={() => setPage(page + 1)}
            >
              <Text>{t('predictions.next')}</Text>
            </Button>
          </View>
        ) : undefined
      }
    />
  );
}
