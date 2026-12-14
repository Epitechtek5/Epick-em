import { useCallback } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { ParticipantEmblem } from '@/components/agenda/ParticipantEmblem';
import { BracketProgress } from '@/components/predictions/BracketProgress';
import { PredictionHero } from '@/components/predictions/PredictionCards';
import { Button } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { useGameResource } from '@/features/games/use-game-resource';
import { resolvePredictionIdentities } from '@/features/matches/context';
import { predictionError } from '@/features/predictions/api';
import { bracketPredictionsApi } from '@/features/predictions/bracket-api';
import { useLiveUpdates } from '@/features/predictions/live';
import { formatTournamentDate } from '@/features/tournaments/presentation';
import type { TournamentParticipant } from '@/features/tournaments/types';
import { useTranslation } from '@/i18n';

const events = ['predictions.updated', 'tournament.updated', 'pickem.resolved'];

export function TournamentBracketPreview({
  tournamentId,
  participants,
}: {
  tournamentId: string;
  participants: readonly TournamentParticipant[];
}) {
  const { t, i18n } = useTranslation();
  const load = useCallback(
    async (token: string) => {
      const brackets = await bracketPredictionsApi(token).list(tournamentId);
      if (!Array.isArray(brackets) || !brackets.length) return null;
      const preview = participants
        .filter(
          ({ status }) => status === 'registered' || status === 'checked_in',
        )
        .slice(0, 4);
      const { identities } = await resolvePredictionIdentities(token, preview);
      return { brackets, identities: Object.values(identities) };
    },
    [participants, tournamentId],
  );
  const { data, reload } = useGameResource(load, predictionError);
  useLiveUpdates('tournament:' + tournamentId, events, () =>
    reload(false, true),
  );
  if (!data?.brackets?.length) return null;

  return data.brackets.map((bracket) => (
    <PredictionHero
      key={bracket.step_id}
      eyebrow={t('predictions.bracketV2.phase', {
        phase: bracket.step_position,
      })}
      title={t('predictions.bracketV2.predict')}
      status={t(
        bracket.locked ? 'predictions.locked' : 'predictions.bracketV2.open',
      )}
      detail={
        bracket.locks_at
          ? t(
              bracket.locked
                ? 'predictions.bracketV2.closedAt'
                : 'predictions.bracketV2.closesAt',
              {
                date: formatTournamentDate(bracket.locks_at, i18n.language),
              },
            )
          : undefined
      }
    >
      {data.identities.length ? (
        <View className="mt-2 flex-row flex-wrap gap-2">
          {data.identities.map((identity) => (
            <ParticipantEmblem
              key={identity.participant_id}
              participant={identity}
              size="choice"
            />
          ))}
        </View>
      ) : null}
      <BracketProgress picked={bracket.picked} total={bracket.total} />
      <Button
        className="mt-2 justify-between rounded-[10px] bg-[#f8f2ff] active:bg-[#e2d4f0]"
        accessibilityLabel={t('predictions.bracketV2.openForPhase', {
          phase: bracket.step_position,
        })}
        onPress={() =>
          router.push({
            pathname:
              '/(authenticated)/tournaments/[tournamentId]/steps/[stepId]/bracket-prediction',
            params: { tournamentId, stepId: bracket.step_id },
          })
        }
      >
        <Text className="font-bold text-[#391158]">
          {t('predictions.bracketV2.openBracket')}
        </Text>
        <Text className="text-[#391158]" aria-hidden>
          ↗
        </Text>
      </Button>
    </PredictionHero>
  ));
}
