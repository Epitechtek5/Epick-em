import { useCallback } from 'react';
import { FlatList, RefreshControl, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import Target01Icon from '@hugeicons/core-free-icons/Target01Icon';
import Award01Icon from '@hugeicons/core-free-icons/Award01Icon';
import TransactionHistoryIcon from '@hugeicons/core-free-icons/TransactionHistoryIcon';
import { ArenaBackground } from '@/components/agenda/HomeMatchHero';
import { MenuRow } from '@/components/ui/navigation';
import { ScreenState } from '@/components/ui/feedback';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { useGameResource } from '@/features/games/use-game-resource';
import { predictionError, predictionsApi } from '@/features/predictions/api';
import { pickemLabels } from '@/features/predictions/pickem-labels';
import { useLiveUpdates } from '@/features/predictions/live';
import { spectatorsApi, tournamentOptions } from '@/features/spectators/api';
import { useAuth } from '@/features/auth/session';
import { useTranslation } from '@/i18n';

const events = ['leaderboard.updated', 'pickem.resolved', 'tournament.deleted'];
export default function ScoreHistoryScreen() {
  const { tournamentId } = useLocalSearchParams<{ tournamentId?: string }>();
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const userId = user?.id;
  const load = useCallback(
    async (token: string) => {
      const api = spectatorsApi(token);
      const predictions = predictionsApi(token);
      const [entries, tournaments, picks, questions, board] = await Promise.all(
        [
          api.history(tournamentId),
          tournamentOptions(token),
          predictions.history(),
          tournamentId ? predictions.questions(tournamentId) : [],
          api.rankings(
            tournamentId ? 'tournament' : 'global',
            tournamentId ?? '',
            0,
            userId ?? '',
          ),
        ],
      );
      return {
        entries,
        points: board.mine?.points,
        tournaments: new Map(tournaments.map((item) => [item.id, item.name])),
        matches: new Map(picks.map((item) => [item.match_id, item.context])),
        questions: new Map(questions.map((item) => [item.id, item])),
      };
    },
    [tournamentId, userId],
  );
  const { data, error, loading, refreshing, reload } = useGameResource(
    load,
    predictionError,
  );
  useLiveUpdates(
    tournamentId ? 'tournament:' + tournamentId : 'leaderboard',
    events,
    () => reload(false, true),
  );
  const pts = (value: number) =>
    t('predictions.points', { points: value.toLocaleString(i18n.language) });
  return (
    <FlatList
      className="flex-1 bg-background"
      contentContainerClassName="gap-3 px-4 pt-3 pb-12"
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => void reload(true, true)}
        />
      }
      data={data?.entries ?? []}
      keyExtractor={(item) => String(item.id)}
      ListHeaderComponent={
        <View className="gap-4">
          <View className="gap-3 overflow-hidden rounded-2xl p-4">
            <ArenaBackground />
            <Text className="text-sm font-semibold text-white">
              {tournamentId
                ? data?.tournaments.get(tournamentId)
                : t('predictions.allTournaments')}
            </Text>
            <View className="mb-2 flex-row items-center gap-3">
              <Icon icon={Target01Icon} tone="primary-foreground" size={28} />
              <Text
                accessibilityLiveRegion="polite"
                className="text-3xl font-bold text-white"
              >
                {data?.points == null ? '—' : pts(data.points)}
              </Text>
            </View>
          </View>
          <MenuRow
            tint="amber"
            icon={Award01Icon}
            label={t('spectators.awards')}
            onPress={() =>
              router.push({
                pathname: '/(authenticated)/awards',
                params: tournamentId ? { tournamentId } : {},
              })
            }
          />
          <Text accessibilityRole="header" className="text-xl font-bold">
            {t('spectators.history')}
          </Text>
        </View>
      }
      ListEmptyComponent={
        <ScreenState
          loading={loading}
          error={!!error}
          message={t(
            error || (loading ? 'common.loading' : 'spectators.emptyHistory'),
          )}
          onRetry={error ? () => void reload() : undefined}
        />
      }
      renderItem={({ item }) => {
        const delta = item.new_points - item.old_points;
        const tournament =
          data?.tournaments.get(item.tournament_id) ??
          t('predictions.tournamentScope');
        const match = data?.matches.get(item.subject_id);
        const question = data?.questions.get(item.subject_id);
        let label =
          t(
            item.source === 'prediction'
              ? 'spectators.match'
              : 'spectators.question',
          ) +
          ' · ' +
          item.subject_id.slice(0, 8);
        if (match?.match_number != null)
          label = t('matches.number', { number: match.match_number });
        if (match?.names && Object.keys(match.names).length)
          label += ' · ' + Object.values(match.names).join(', ');
        if (question)
          label = pickemLabels(question, tournament, undefined, t).heading;
        return (
          <View
            accessible
            className="flex-row items-center gap-3 rounded-2xl border border-border bg-card p-3"
          >
            <View
              className={
                item.reason === 'correction'
                  ? 'rounded-xl bg-amber-100 p-2 dark:bg-amber-950'
                  : 'rounded-xl bg-accent p-2'
              }
            >
              <Icon
                icon={
                  item.reason === 'correction'
                    ? TransactionHistoryIcon
                    : Target01Icon
                }
                tone="foreground"
              />
            </View>
            <View className="flex-1 gap-0.5">
              <Text className="text-sm font-bold">{label}</Text>
              <Text className="text-xs text-muted-foreground">
                {tournament} ·{' '}
                {new Date(item.created_at).toLocaleDateString(i18n.language)}
              </Text>
              <Text className="text-xs text-muted-foreground">
                {t('spectators.' + item.reason)} ·{' '}
                {item.old_points.toLocaleString(i18n.language)} →{' '}
                {pts(item.new_points)}
              </Text>
            </View>
            <Text
              className={
                'text-sm font-bold ' +
                (delta < 0 ? 'text-destructive' : 'text-primary')
              }
            >
              {delta > 0 ? '+' : ''}
              {pts(delta)}
            </Text>
          </View>
        );
      }}
    />
  );
}
