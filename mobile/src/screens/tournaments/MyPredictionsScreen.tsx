import { useState } from 'react';
import { RefreshControl, SectionList, View } from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { StepOptionSelect } from '@/components/steps/option-select';
import { Button } from '@/components/ui/button';
import { FormMessage, ScreenState } from '@/components/ui/feedback';
import { Text } from '@/components/ui/text';
import { useGameResource } from '@/features/games/use-game-resource';
import {
  predictionError,
  predictionsApi,
  type PredictionHistory,
} from '@/features/predictions/api';
import { formatTournamentDate } from '@/features/tournaments/presentation';
import { useTranslation } from '@/i18n';

const statuses = ['all', 'open', 'locked', 'resolved'] as const;

function statusOf(prediction: PredictionHistory) {
  if (prediction.outcome !== 'pending') return 'resolved';
  return prediction.context.locked ? 'locked' : 'open';
}

const load = (token: string) => predictionsApi(token).history();

export default function MyPredictionsScreen() {
  const { t, i18n } = useTranslation();
  const insets = useSafeAreaInsets();
  const [tournament, setTournament] = useState('');
  const [status, setStatus] = useState<(typeof statuses)[number]>('all');
  const { data, error, loading, refreshing, reload } = useGameResource(
    load,
    predictionError,
  );
  const names = new Map<string, string>();
  const groups = new Map<string, PredictionHistory[]>();
  for (const entry of data ?? []) {
    names.set(entry.tournament_id, entry.context.tournament_name);
    if (
      (tournament && tournament !== entry.tournament_id) ||
      (status !== 'all' && status !== statusOf(entry))
    )
      continue;
    const group = groups.get(entry.tournament_id) ?? [];
    if (!groups.has(entry.tournament_id))
      groups.set(entry.tournament_id, group);
    group.push(entry);
  }

  return (
    <SectionList
      className="flex-1 bg-background"
      contentContainerClassName="gap-2 px-5 pt-5"
      contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
      stickySectionHeadersEnabled={false}
      sections={[...groups].map(([key, items]) => ({
        key,
        title: names.get(key),
        data: items,
      }))}
      keyExtractor={(item) => item.id}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => void reload(true, true)}
        />
      }
      ListHeaderComponent={
        <View className="gap-3 pb-2">
          <StepOptionSelect
            label={t('predictions.tournamentScope')}
            value={tournament}
            options={['', ...names.keys()]}
            labelFor={(id) => names.get(id) ?? t('predictions.allTournaments')}
            onSelect={setTournament}
          />
          <StepOptionSelect
            label={t('predictions.status')}
            value={status}
            options={[...statuses]}
            labelFor={(value) => t(`predictions.filter.${value}`)}
            onSelect={setStatus}
          />
          {error && data ? <FormMessage>{t(error)}</FormMessage> : null}
        </View>
      }
      ListEmptyComponent={
        <ScreenState
          loading={loading}
          error={Boolean(error)}
          message={t(
            error || (loading ? 'common.loading' : 'predictions.emptyHistory'),
          )}
          onRetry={error ? () => void reload() : undefined}
        />
      }
      renderSectionHeader={({ section }) => (
        <Text accessibilityRole="header" className="pt-3 font-semibold">
          {section.title}
        </Text>
      )}
      renderItem={({ item }) => {
        const { context } = item;
        const stepId = context.step_id;
        const title =
          context.match_number === null
            ? t('matches.detail')
            : t('matches.number', { number: context.match_number });
        const picks = item.winner_id ? [item.winner_id] : (item.ranking ?? []);
        const result =
          item.outcome === 'pending'
            ? t(context.locked ? 'predictions.locked' : 'predictions.open')
            : t('predictions.resultPoints', {
                result: t(`predictions.outcome.${item.outcome}`),
                points: item.points.toLocaleString(i18n.language),
              });
        const body = (
          <View className="w-full gap-1">
            <View className="flex-row flex-wrap justify-between gap-2">
              <Text className="font-semibold">{title}</Text>
              <Text className="rounded-full bg-muted px-2 py-1">{result}</Text>
            </View>
            <Text>
              {picks
                .map((id) => context.names[id] ?? t('steps.unknownParticipant'))
                .join(' · ')}
              {item.score
                ? ` · ${item.score.winner_games}–${item.score.loser_games}`
                : ''}
            </Text>
            {context.scheduled_at ? (
              <Text variant="muted">
                {formatTournamentDate(context.scheduled_at, i18n.language)}
              </Text>
            ) : null}
          </View>
        );
        return stepId ? (
          <Button
            variant="outline"
            className="min-h-12 justify-start bg-card p-3"
            onPress={() =>
              router.push({
                pathname:
                  '/(authenticated)/tournaments/[tournamentId]/steps/[stepId]/matches/[matchId]',
                params: {
                  tournamentId: item.tournament_id,
                  stepId,
                  matchId: item.match_id,
                },
              })
            }
          >
            {body}
          </Button>
        ) : (
          <View className="rounded-md border border-border bg-card p-3">
            {body}
          </View>
        );
      }}
    />
  );
}
