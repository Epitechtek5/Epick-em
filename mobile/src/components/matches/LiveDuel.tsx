import { Pressable, View } from 'react-native';
import { ArenaBackground } from '@/components/agenda/HomeMatchHero';
import { ParticipantEmblem } from '@/components/agenda/ParticipantEmblem';
import { Text } from '@/components/ui/text';
import type { MatchContext } from '@/features/matches/context';
import { duelScore } from '@/features/matches/duel';
import type { Match } from '@/features/matches/types';
import { useTournamentSource } from '@/features/tournaments/source-context';
import { useTranslation } from '@/i18n';
import { useApiAvailable } from '@/lib/api-availability';
import { matchNumber } from './MatchCard';

export function LiveDuel({
  match,
  data,
  live,
  open,
  follow,
}: {
  follow?: React.ReactNode;
  match: Match;
  data: MatchContext;
  live: boolean;
  open?: () => void;
}) {
  const { t } = useTranslation();
  const imported = Boolean(useTournamentSource());
  const available = useApiAvailable();
  const sides = [...match.participants].sort(
    (a, b) => (a.slot ?? Infinity) - (b.slot ?? Infinity),
  );
  const winner =
    match.status === 'finished' &&
    sides.find((p) => p.result === 'win' || p.rank === 1);
  const scores = sides.map((p) => duelScore(match, p, imported));
  const score = scores.every((value) => value === '—')
    ? 'VS'
    : scores.join(' : ');
  function side(index: number) {
    const id = sides[index].participant_id;
    const won = winner && winner.participant_id === id;
    const name = data.names[id] || t('steps.unknownParticipant');
    return (
      <View className="min-w-0 flex-1 items-center gap-1.5">
        <View>
          <ParticipantEmblem
            participant={data.identities[id] ?? { participant_id: id, name }}
            size="hero"
          />
          {won && (
            <View
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              className="absolute -right-2 -top-1 h-6 w-6 items-center justify-center rounded-full bg-amber-300"
            >
              <Text className="text-sm font-bold text-amber-950">★</Text>
            </View>
          )}
        </View>
        <Text
          accessibilityLabel={won ? name + ', ' + t('matches.winner') : name}
          numberOfLines={2}
          className="w-full text-center font-bold text-white"
        >
          {name}
        </Text>
      </View>
    );
  }
  const number =
    match.context?.numbers[match.id] ?? matchNumber(data.matches, match.id);
  const title = [
    match.context?.tournament_name,
    data.step.format === 'single_elim' &&
    data.step.group_size === 4 &&
    match.round
      ? t(
          match.round === 1
            ? 'predictions.bracketV2.semifinal'
            : 'predictions.bracketV2.final',
        )
      : null,
    number && t('matches.number', { number }),
    (match.best_of ?? 1) > 1 && 'BO' + match.best_of,
  ]
    .filter(Boolean)
    .join(' · ');
  const content = (
    <View className="gap-2 overflow-hidden rounded-[17px] bg-[#51178a] p-3">
      <ArenaBackground />
      <View className="flex-row items-center justify-between gap-2">
        <Text
          numberOfLines={1}
          className="flex-1 text-xs font-semibold text-violet-100"
        >
          {title}
        </Text>
        <Text
          accessibilityLiveRegion="polite"
          className="rounded-full bg-[#32105f] px-2 py-1 text-xs font-semibold text-white"
        >
          {!available
            ? t('spectators.offline')
            : live
              ? '● ' +
                t(
                  match.status === 'ongoing'
                    ? 'predictions.live'
                    : 'spectators.synced',
                )
              : t('spectators.connecting')}
        </Text>
        {follow}
      </View>
      <View className="flex-row items-center justify-between gap-1">
        {side(0)}
        <View className="items-center gap-1">
          <Text className="text-2xl font-extrabold text-white">{score}</Text>
          <Text className="text-xs text-violet-100">
            {t('matches.status.' + match.status)}
          </Text>
        </View>
        {side(1)}
      </View>
    </View>
  );
  return open ? (
    <Pressable
      accessibilityRole="button"
      accessibilityHint={t('matches.openDetails')}
      onPress={open}
    >
      {content}
    </Pressable>
  ) : (
    content
  );
}
