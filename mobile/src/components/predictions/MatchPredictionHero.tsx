import { MatchFollowButton } from '@/components/matches/MatchFollowButton';
import { View } from 'react-native';
import { ParticipantEmblem } from '@/components/agenda/ParticipantEmblem';
import { PredictionHero } from '@/components/predictions/PredictionCards';
import { Text } from '@/components/ui/text';
import type { Match } from '@/features/matches/types';
import type { PredictionParticipant } from '@/features/predictions/participant';
import type { TournamentStep } from '@/features/steps/types';
import { useTranslation } from '@/i18n';

export function MatchPredictionHero({
  match,
  step,
  names,
  identities,
  locked,
}: {
  match: Match;
  step: TournamentStep;
  names: Record<string, string>;
  identities?: Record<string, PredictionParticipant>;
  locked: boolean;
}) {
  const { t, i18n } = useTranslation();
  const kickoff =
    match.scheduled_at &&
    new Intl.DateTimeFormat(i18n.language, {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(match.scheduled_at));
  const namesBySlot = [...match.participants].sort(
    (a, b) => (a.slot ?? 0) - (b.slot ?? 0),
  );
  const title =
    step.format === 'single_elim' && step.group_size === 4 && match.round
      ? t(
          match.round === 1
            ? 'predictions.bracketV2.semifinal'
            : 'predictions.bracketV2.final',
        )
      : match.round
        ? t('matches.roundNumber', { round: match.round })
        : t('matches.detail');
  return (
    <PredictionHero
      eyebrow={
        match.context?.tournament_name ??
        t('steps.position', { position: step.position })
      }
      title={title}
      detail={
        t('steps.position', { position: step.position }) +
        ' · BO' +
        match.best_of
      }
      status={locked ? t('predictions.locked') : undefined}
      action={
        <MatchFollowButton
          tournamentId={step.tournament_id}
          matchId={match.id}
        />
      }
    >
      <View className="mt-2 flex-row items-center gap-2">
        {[namesBySlot[0], null, namesBySlot[1]].map((entry) => {
          if (!entry)
            return (
              <View key="kickoff" className="min-w-[30%] items-center">
                <Text className="text-2xl font-extrabold tabular-nums text-white">
                  {kickoff || '—'}
                </Text>
                <Text className="text-center text-xs text-[#f5eaff]">
                  {t('predictions.bracketV2.kickoff')}
                </Text>
              </View>
            );
          const id = entry.participant_id;
          const name = names[id] ?? t('steps.unknownParticipant');
          return (
            <View key={id} className="min-w-0 flex-1 items-center gap-1">
              <ParticipantEmblem
                participant={identities?.[id] ?? { participant_id: id, name }}
                size="hero"
              />
              <Text className="text-center text-sm font-bold text-white">
                {name}
              </Text>
            </View>
          );
        })}
      </View>
    </PredictionHero>
  );
}
