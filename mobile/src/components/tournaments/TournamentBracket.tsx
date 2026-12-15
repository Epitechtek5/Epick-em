import { useCallback, useState } from 'react';
import { View } from 'react-native';
import { ScreenState } from '@/components/ui/feedback';
import { SegmentBar } from '@/components/ui/navigation';
import { Text } from '@/components/ui/text';
import { useGameResource } from '@/features/games/use-game-resource';
import { elimination } from '@/features/matches/validation';
import { useTournamentLive } from '@/features/tournaments/live';
import { listSteps } from '@/features/steps/api';
import { useTranslation } from '@/i18n';
import MatchesScreen from '@/screens/matches/MatchesScreen';

export function TournamentBracket({
  tournamentId,
  initialStepId,
}: {
  tournamentId: string;
  initialStepId?: string;
}) {
  const { t } = useTranslation();
  const [selected, setSelected] = useState(initialStepId ?? '');
  const load = useCallback(
    async (token: string) => {
      const steps = await listSteps(token, tournamentId);
      return steps
        .filter((step) => step.match_type === 'duel' && elimination(step))
        .sort((a, b) => a.position - b.position);
    },
    [tournamentId],
  );
  const { data, error, loading, reload } = useGameResource(load);
  useTournamentLive(tournamentId, () => reload(false, true));
  const step =
    data?.find((item) => item.id === selected) ??
    data?.find((item) => item.status === 'ongoing') ??
    data?.[0];
  // Pin the first visible stage even when another stage starts during a live refresh.
  if (step && selected !== step.id) setSelected(step.id);
  if (!step)
    return (
      <ScreenState
        loading={loading}
        error={Boolean(error)}
        message={t(error || (loading ? 'common.loading' : 'navigation.noTree'))}
        onRetry={error ? () => void reload(true) : undefined}
      />
    );
  return (
    <View className="flex-1 bg-background">
      {(data?.length ?? 0) > 1 && (
        <View className="gap-1 px-5 pt-2">
          <Text variant="muted">{t('navigation.chooseStage')}</Text>
          <SegmentBar
            selected={step.id}
            onSelect={setSelected}
            options={data!.map((item) => ({
              key: item.id,
              label: t('steps.position', { position: item.position }),
            }))}
          />
        </View>
      )}
      <MatchesScreen key={step.id} scope={{ tournamentId, stepId: step.id }} />
    </View>
  );
}
