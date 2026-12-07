import { useCallback, useState } from 'react';
import { router } from 'expo-router';
import { FlatList, Pressable, RefreshControl, View } from 'react-native';
import TrophyIcon from '@hugeicons/core-free-icons/TrophyIcon';
import { AgendaMatchCard } from '@/components/agenda/AgendaMatchCard';
import { Button } from '@/components/ui/button';
import { ScreenState } from '@/components/ui/feedback';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { useAgendaUpdates } from '@/features/agenda/live';
import { listAgenda } from '@/features/agenda/api';
import { useGameResource } from '@/features/games/use-game-resource';
import { useGuideCopy } from '@/features/guide/content';
import { useTranslation } from '@/i18n';
import MyPredictionsScreen from './MyPredictionsScreen';

function OpenPredictions() {
  const copy = useGuideCopy();
  const { t } = useTranslation();
  const [pages, setPages] = useState<(string | undefined)[]>([undefined]);
  const cursor = pages[pages.length - 1];
  const load = useCallback(
    (token: string) =>
      listAgenda(token, { predictable: true, limit: 20, cursor }),
    [cursor],
  );
  const { data, error, loading, refreshing, reload } = useGameResource(
    load,
    undefined,
    '/agenda',
  );
  useAgendaUpdates(data?.items ?? [], reload);
  return (
    <FlatList
      data={data?.items ?? []}
      contentContainerClassName="gap-3 px-5 pb-6"
      keyExtractor={(item) => item.id}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => void reload(true, true)}
        />
      }
      ListHeaderComponent={
        error && data ? (
          <Button variant="outline" onPress={() => void reload()}>
            <Text>{t(error)}</Text>
          </Button>
        ) : undefined
      }
      renderItem={({ item }) => <AgendaMatchCard match={item} />}
      ListEmptyComponent={
        <ScreenState
          loading={loading}
          error={Boolean(error)}
          message={
            error ? t(error) : loading ? t('common.loading') : copy.noOpen
          }
          onRetry={error ? () => void reload() : undefined}
        />
      }
      ListFooterComponent={
        <View className="flex-row flex-wrap justify-between">
          {pages.length > 1 && (
            <Button
              variant="outline"
              onPress={() => setPages((previous) => previous.slice(0, -1))}
            >
              <Text>{copy.previous}</Text>
            </Button>
          )}
          {data?.next_cursor && (
            <Button
              variant="outline"
              onPress={() =>
                setPages((previous) => [...previous, data.next_cursor!])
              }
            >
              <Text>{copy.next}</Text>
            </Button>
          )}
        </View>
      }
    />
  );
}
export default function PredictionsHubScreen() {
  const copy = useGuideCopy();
  const [history, setHistory] = useState(false);
  return (
    <View className="flex-1 bg-background">
      <View className="gap-3 p-5">
        <Button
          variant="outline"
          onPress={() => router.push('/(authenticated)/leaderboard')}
        >
          <Icon icon={TrophyIcon} tone="primary" />
          <Text>{copy.leaderboard}</Text>
        </Button>
        <View className="flex-row gap-2 rounded-2xl bg-muted p-1">
          {[copy.open, copy.history].map((label, index) => {
            const selected = history === Boolean(index);
            return (
              <Pressable
                key={label}
                accessibilityRole="tab"
                accessibilityState={{ selected }}
                className={
                  'min-h-12 flex-1 items-center justify-center rounded-xl px-2 ' +
                  (selected ? 'bg-primary' : '')
                }
                onPress={() => setHistory(Boolean(index))}
              >
                <Text
                  className={
                    selected
                      ? 'font-bold text-primary-foreground'
                      : 'font-medium'
                  }
                >
                  {label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
      {history ? <MyPredictionsScreen /> : <OpenPredictions />}
    </View>
  );
}
