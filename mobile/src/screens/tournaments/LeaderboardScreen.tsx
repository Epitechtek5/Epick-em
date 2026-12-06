import { useCallback, useState } from 'react';
import { FlatList, RefreshControl, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button } from '@/components/ui/button';
import { FormMessage, ScreenState } from '@/components/ui/feedback';
import { Text } from '@/components/ui/text';
import { useAuth } from '@/features/auth/session';
import { useGameResource } from '@/features/games/use-game-resource';
import { predictionError, predictionsApi } from '@/features/predictions/api';
import { useLiveUpdates } from '@/features/predictions/live';
import { getTournament } from '@/features/tournaments/api';
import { useTranslation } from '@/i18n';

const PAGE_SIZE = 20;
const events = ['leaderboard.updated', 'tournament.deleted'];

export default function LeaderboardScreen() {
  const { tournamentId } = useLocalSearchParams<{ tournamentId?: string }>();
  const { user } = useAuth();
  const { t, i18n } = useTranslation();
  const insets = useSafeAreaInsets();
  const [global, setGlobal] = useState(!tournamentId);
  const [page, setPage] = useState(0);
  const scopedId = global ? undefined : tournamentId;
  const load = useCallback(
    async (token: string) => {
      const [rows, tournament] = await Promise.all([
        predictionsApi(token).leaderboard(
          scopedId,
          PAGE_SIZE + 1,
          page * PAGE_SIZE,
        ),
        scopedId ? getTournament(token, scopedId) : null,
      ]);
      return { rows, tournament };
    },
    [page, scopedId],
  );
  const { data, error, loading, reload, refreshing } = useGameResource(
    load,
    predictionError,
  );
  const connected = useLiveUpdates(
    scopedId ? `tournament:${scopedId}` : 'leaderboard',
    events,
    () => reload(false, true),
  );

  function changeScope(scope: boolean) {
    if (scope === global) return;
    setGlobal(scope);
    setPage(0);
  }

  return (
    <FlatList
      className="flex-1 bg-background"
      contentContainerClassName="gap-2 px-5 pt-5"
      contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
      data={data?.rows.slice(0, PAGE_SIZE) ?? []}
      keyExtractor={(row) => row.user_id}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => void reload(true, true)}
        />
      }
      ListHeaderComponent={
        <View className="gap-3 pb-3">
          {tournamentId ? (
            <View className="flex-row flex-wrap gap-2">
              <Button
                size="sm"
                variant={global ? 'outline' : 'default'}
                accessibilityState={{ selected: !global }}
                onPress={() => changeScope(false)}
              >
                <Text>{t('predictions.tournamentScope')}</Text>
              </Button>
              <Button
                size="sm"
                variant={global ? 'default' : 'outline'}
                accessibilityState={{ selected: global }}
                onPress={() => changeScope(true)}
              >
                <Text>{t('predictions.globalScope')}</Text>
              </Button>
            </View>
          ) : null}
          <View className="flex-row flex-wrap items-center justify-between gap-2">
            <Text
              accessibilityRole="header"
              className="flex-shrink text-2xl font-semibold"
            >
              {data?.tournament?.name ??
                t(
                  scopedId
                    ? 'predictions.leaderboard'
                    : 'predictions.globalLeaderboard',
                )}
            </Text>
            {connected ? (
              <Text className="rounded-full bg-muted px-3 py-1">
                {t('predictions.live')}
              </Text>
            ) : null}
          </View>
          <Text variant="muted">{t('predictions.leaderboardHelp')}</Text>
          {error && data ? <FormMessage>{t(error)}</FormMessage> : null}
        </View>
      }
      ListEmptyComponent={
        <ScreenState
          loading={loading}
          error={Boolean(error)}
          message={t(
            error ||
              (loading ? 'common.loading' : 'predictions.emptyLeaderboard'),
          )}
          onRetry={error ? () => void reload() : undefined}
        />
      }
      renderItem={({ item }) => {
        const mine = item.user_id === user?.id;
        const username = item.username ?? t('predictions.unknownUser');
        return (
          <View
            className={`flex-row flex-wrap items-center gap-x-3 gap-y-1 rounded-md border p-3 ${mine ? 'border-primary bg-muted' : 'border-border bg-card'}`}
          >
            <Text className="font-semibold">
              #{item.rank.toLocaleString(i18n.language)}
            </Text>
            <Text className="min-w-24 flex-1">
              {mine ? t('predictions.you', { name: username }) : username}
            </Text>
            <Text className="font-semibold">
              {t('predictions.points', {
                points: item.points.toLocaleString(i18n.language),
              })}
            </Text>
          </View>
        );
      }}
      ListFooterComponent={
        data && (page > 0 || data.rows.length > PAGE_SIZE) ? (
          <View className="flex-row flex-wrap items-center justify-between gap-2 pt-3">
            <Button
              size="sm"
              variant="outline"
              disabled={page === 0 || loading}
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
              disabled={data.rows.length <= PAGE_SIZE || loading}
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
