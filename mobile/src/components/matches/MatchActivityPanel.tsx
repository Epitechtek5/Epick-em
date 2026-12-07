import { useCallback } from 'react';
import { router } from 'expo-router';
import { View } from 'react-native';
import Calendar03Icon from '@hugeicons/core-free-icons/Calendar03Icon';
import Layers01Icon from '@hugeicons/core-free-icons/Layers01Icon';
import { Button } from '@/components/ui/button';
import { ScreenState } from '@/components/ui/feedback';
import { MenuRow } from '@/components/ui/navigation';
import { Text } from '@/components/ui/text';
import { useGameResource } from '@/features/games/use-game-resource';
import { matchApi } from '@/features/matches/api';
import { matchError } from '@/features/matches/context';
import type { MatchStatus } from '@/features/matches/types';
import { useTranslation } from '@/i18n';

export function MatchActivityPanel({
  tournamentId,
  stepId,
  matchId,
  status,
  readOnly = false,
}: {
  tournamentId: string;
  stepId: string;
  matchId: string;
  status: MatchStatus;
  readOnly?: boolean;
}) {
  const { t } = useTranslation();
  const load = useCallback(
    (token: string) => matchApi(token, tournamentId, stepId).workflow(matchId),
    [tournamentId, stepId, matchId],
  );
  const { data, error, loading, reload } = useGameResource(load, matchError);
  const open = status === 'scheduled' || status === 'ongoing';
  function go(section: string) {
    router.push({
      pathname:
        '/(authenticated)/tournaments/[tournamentId]/steps/[stepId]/matches/[matchId]/workflow',
      params: { tournamentId, stepId, matchId, section },
    });
  }
  if (!data)
    return (
      <ScreenState
        loading={loading}
        error={Boolean(error)}
        message={t(error || 'common.loading')}
        onRetry={() => void reload(true)}
      />
    );
  const pending = data.workflow.submissions.some(
    (s) =>
      s.status === 'pending' &&
      data.participant_id &&
      !s.confirmations[data.participant_id],
  );
  const dispute = data.workflow.disputes.some((d) => !d.decision);
  const action =
    data.can_manage && open && dispute
      ? ['matchWorkflow.disputes', 'disputes']
      : open && data.participant_id
        ? [
            pending ? 'matchWorkflow.reports' : 'matchWorkflow.submit',
            pending ? 'reports' : 'submit',
          ]
        : data.can_manage && (open || status === 'finished')
          ? [
              open ? 'matchWorkflow.adjudicate' : 'matchWorkflow.correct',
              'adjudicate',
            ]
          : undefined;
  return (
    <View className="gap-2">
      {action && (
        <Button
          disabled={readOnly || Boolean(error)}
          onPress={() => go(action[1])}
        >
          <Text>{t(action[0])}</Text>
        </Button>
      )}
      <MenuRow
        tint="sky"
        icon={Calendar03Icon}
        label={t('matchWorkflow.schedule')}
        onPress={() => go('schedule')}
      />
      <MenuRow
        icon={Layers01Icon}
        label={t('matchWorkflow.history')}
        onPress={() => go('history')}
      />
      <MenuRow
        tint="amber"
        icon={Layers01Icon}
        label={t('matchWorkflow.title')}
        onPress={() => go('reports')}
      />
    </View>
  );
}
