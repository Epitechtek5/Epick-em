import { useCallback, useState } from 'react';
import { Image, RefreshControl, ScrollView, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import FireIcon from '@hugeicons/core-free-icons/FireIcon';
import ZapIcon from '@hugeicons/core-free-icons/ZapIcon';
import Sun03Icon from '@hugeicons/core-free-icons/Sun03Icon';
import TransactionHistoryIcon from '@hugeicons/core-free-icons/TransactionHistoryIcon';
import { HugeiconsIcon } from '@hugeicons/react-native';
import { ArenaBackground } from '@/components/agenda/HomeMatchHero';
import { MenuRow } from '@/components/ui/navigation';
import { ScreenState } from '@/components/ui/feedback';
import { Text } from '@/components/ui/text';
import { StepOptionSelect } from '@/components/steps/option-select';
import { useGameResource } from '@/features/games/use-game-resource';
import { predictionError } from '@/features/predictions/api';
import { useLiveUpdates } from '@/features/predictions/live';
import { spectatorsApi, tournamentOptions } from '@/features/spectators/api';
import { useTranslation } from '@/i18n';

const events = [
  'award.granted',
  'award.revoked',
  'leaderboard.updated',
  'tournament.deleted',
];
const badges = [
  [3, FireIcon, '#ffafa2', '#451b28'],
  [5, ZapIcon, '#c5ec8e', '#243512'],
  [10, Sun03Icon, '#ffd18a', '#433316'],
] as const;

export default function AwardsScreen() {
  const { tournamentId } = useLocalSearchParams<{ tournamentId?: string }>();
  const [selected, setSelected] = useState(tournamentId);
  const { t } = useTranslation();
  const load = useCallback(
    async (token: string) => {
      const [awards, tournaments] = await Promise.all([
        spectatorsApi(token).awards(),
        tournamentOptions(token),
      ]);
      const target = selected ?? awards[0]?.tournament_id ?? tournaments[0]?.id;
      return {
        awards: awards.filter((award) => award.tournament_id === target),
        tournaments,
        target,
      };
    },
    [selected],
  );
  const { data, loading, error, refreshing, reload } = useGameResource(
    load,
    predictionError,
  );
  const target = data?.target;
  useLiveUpdates(
    target ? ['leaderboard', 'tournament:' + target] : 'leaderboard',
    events,
    () => reload(false, true),
  );
  if (!data || error || !target)
    return (
      <ScreenState
        loading={loading}
        error={!!error}
        message={t(
          error || (loading ? 'common.loading' : 'spectators.noAwards'),
        )}
        onRetry={error ? () => void reload() : undefined}
      />
    );
  const { awards, tournaments } = data;
  const label = (id: string) =>
    tournaments.find((item) => item.id === id)?.name ??
    t('predictions.tournamentScope');
  const level = Math.max(
    0,
    ...awards
      .filter((item) => item.kind === 'streak' && !item.revoked_at)
      .map((item) => item.level),
  );
  const title = awards.find((item) => item.kind === 'best_predictor');
  const status = title?.revoked_at ? 'removed' : title ? 'earned' : 'locked';
  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName="gap-4 px-4 pt-3 pb-12"
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => void reload(true, true)}
        />
      }
    >
      {tournaments.length > 1 && (
        <StepOptionSelect
          hideLabel
          label={t('predictions.tournamentScope')}
          value={target}
          options={tournaments.map((item) => item.id)}
          labelFor={label}
          onSelect={setSelected}
        />
      )}
      <View className="gap-4 overflow-hidden rounded-2xl p-4">
        <ArenaBackground />
        <Text className="text-sm font-bold text-white">{label(target)}</Text>
        <View className="mb-2 flex-row items-center gap-3">
          <View className="h-14 w-14 -rotate-6 items-center justify-center rounded-2xl border border-[#ffafa2] bg-[#451b28]">
            <HugeiconsIcon
              icon={FireIcon}
              size={32}
              color="#ffafa2"
              accessible={false}
            />
          </View>
          <View className="flex-1" accessible accessibilityLiveRegion="polite">
            <Text className="text-3xl font-bold text-white">
              {level || '—'}
            </Text>
            <Text className="text-sm text-violet-100">
              {t('spectators.streak')}
            </Text>
          </View>
        </View>
      </View>
      <Text accessibilityRole="header" className="text-xl font-bold">
        {t('spectators.badges')}
      </Text>
      <View className="flex-row rounded-2xl border border-border bg-card p-3">
        {badges.map(([threshold, icon, ink, fill]) => {
          const award = awards.find(
            (item) => item.kind === 'streak' && item.level === threshold,
          );
          const state = award?.revoked_at
            ? 'revoked'
            : award
              ? 'earned'
              : 'locked';
          const name = t('spectators.level', { count: threshold });
          const detail = t('spectators.' + state);
          return (
            <View
              key={threshold}
              accessible
              accessibilityLabel={name + ', ' + detail}
              accessibilityLiveRegion="polite"
              className="flex-1 items-center gap-1"
            >
              <View
                style={{
                  backgroundColor: state === 'earned' ? fill : '#37333d',
                  borderColor: state === 'earned' ? ink : '#b0abb8',
                }}
                className="mb-1 h-14 w-14 items-center justify-center rounded-full border-2"
              >
                <HugeiconsIcon
                  icon={icon}
                  color={state === 'earned' ? ink : '#dedbe5'}
                  size={26}
                  accessible={false}
                />
              </View>
              <Text className="text-center text-xs font-bold">{name}</Text>
              <Text className="text-center text-xs text-muted-foreground">
                {detail}
              </Text>
            </View>
          );
        })}
      </View>
      <Text accessibilityRole="header" className="text-xl font-bold">
        {t('spectators.titleAward')}
      </Text>
      <View
        accessible
        accessibilityLiveRegion="polite"
        accessibilityLabel={
          t('spectators.best') + ', ' + t('spectators.' + status)
        }
        className="flex-row items-center gap-3 rounded-2xl border border-border bg-card p-3"
      >
        <Image
          source={require('@/components/assets/Epickem-logo.png')}
          resizeMode="contain"
          className={status === 'earned' ? 'h-12 w-12' : 'h-12 w-12 opacity-40'}
        />
        <View className="flex-1">
          <Text className="font-bold">{t('spectators.best')}</Text>
          <Text variant="muted">{t('spectators.' + status)}</Text>
        </View>
      </View>
      <MenuRow
        label={t('spectators.points')}
        icon={TransactionHistoryIcon}
        onPress={() =>
          router.push({
            pathname: '/(authenticated)/score-history',
            params: { tournamentId: target },
          })
        }
      />
    </ScrollView>
  );
}
