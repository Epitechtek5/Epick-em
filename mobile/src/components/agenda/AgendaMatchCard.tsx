import { memo } from 'react';
import { router } from 'expo-router';
import { Pressable, View } from 'react-native';
import ArrowRight01Icon from '@hugeicons/core-free-icons/ArrowRight01Icon';
import ChampionIcon from '@hugeicons/core-free-icons/ChampionIcon';
import { ParticipantEmblem } from '@/components/agenda/ParticipantEmblem';
import { Text } from '@/components/ui/text';
import type { AgendaMatch } from '@/features/agenda/api';
import { Icon } from '@/components/ui/icon';
import { useTranslation } from '@/i18n';

export function openAgendaMatch(match: AgendaMatch) {
  router.push({
    pathname:
      '/(authenticated)/tournaments/[tournamentId]/steps/[stepId]/matches/[matchId]',
    params: {
      tournamentId: match.tournament_id,
      stepId: match.step_id,
      matchId: match.id,
    },
  });
}

export function CompetitionHeading({
  match,
  fixed = false,
}: {
  match: AgendaMatch;
  fixed?: boolean;
}) {
  const contents = (
    <>
      <Icon icon={ChampionIcon} size={15} tone="primary" />
      <Text
        numberOfLines={2}
        className="min-w-0 flex-1 text-[13px] font-semibold"
      >
        {match.tournament_name}
      </Text>
      <Text
        numberOfLines={1}
        className="max-w-[40%] text-[11px] text-muted-foreground"
      >
        {match.game_name}
      </Text>
      {!fixed && <Icon icon={ArrowRight01Icon} size={15} tone="primary" />}
    </>
  );
  const style =
    'min-h-11 flex-row items-center gap-1.5 rounded-t-[15px] border border-border bg-muted px-3 py-2';
  if (fixed) return <View className={style}>{contents}</View>;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={match.tournament_name + ', ' + match.game_name}
      className={style + ' active:bg-accent'}
      onPress={() =>
        router.push({
          pathname: '/(authenticated)/tournaments/[tournamentId]',
          params: { tournamentId: match.tournament_id },
        })
      }
    >
      {contents}
    </Pressable>
  );
}

function duelScore(match: AgendaMatch) {
  if (
    match.match_type !== 'duel' ||
    match.participants.length !== 2 ||
    (match.status !== 'ongoing' && match.status !== 'finished')
  )
    return;
  if (match.participants.every((p) => p.games_won != null)) {
    return match.participants.map((p) => p.games_won).join(' – ');
  }
  if (
    match.participants.some(
      (p) => p.points !== 0 || p.result != null || p.rank != null,
    )
  )
    return match.participants.map((p) => p.points).join(' – ');
}

export const AgendaMatchCard = memo(function AgendaMatchCard({
  match,
  grouped,
  showDate = false,
}: {
  match: AgendaMatch;
  grouped?: 'middle' | 'last';
  showDate?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const status = t('matches.status.' + match.status);
  const title =
    match.participants
      .map((p) => p.name || t('steps.unknownParticipant'))
      .join(match.match_type === 'duel' ? '  ·  ' : ', ') ||
    t('navigation.byes');
  const timestamp = match.scheduled_at ?? match.started_at;
  const start = timestamp ? new Date(timestamp) : undefined;
  const day = start?.toLocaleDateString(i18n.language, {
    day: 'numeric',
    month: 'short',
  });
  const time = start?.toLocaleTimeString(i18n.language, {
    hour: '2-digit',
    minute: '2-digit',
  });
  const score = duelScore(match);
  const summary =
    score ??
    (match.status === 'scheduled' ? (time ?? t('navigation.undated')) : status);
  const includeDate =
    showDate ||
    (!grouped && start && start.toDateString() !== new Date().toDateString());
  const phase =
    match.round != null
      ? t('matches.roundNumber', { round: match.round })
      : t('steps.position', { position: match.step_position });
  const accessibilityLabel = [
    title,
    status,
    day,
    time ?? t('navigation.undated'),
    score,
    match.tournament_name,
    phase,
  ]
    .filter(Boolean)
    .join(', ');
  const border = grouped
    ? 'border-x border-b ' + (grouped === 'last' ? 'rounded-b-[15px]' : '')
    : 'rounded-[15px] border';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={() => openAgendaMatch(match)}
      className={
        'min-h-[71px] flex-row items-center gap-2 border-border bg-card px-3 py-2.5 active:bg-accent ' +
        border
      }
    >
      <View className="min-w-0 flex-1 gap-[3px]">
        {match.participants.length ? (
          match.participants.map((p) => (
            <View
              key={p.participant_id}
              className="flex-row items-center gap-2"
            >
              <ParticipantEmblem participant={p} />
              <Text
                numberOfLines={2}
                className="min-w-0 flex-1 text-sm font-semibold"
              >
                {p.name || t('steps.unknownParticipant')}
              </Text>
              {match.match_type === 'ffa' && p.rank != null && (
                <Text className="text-xs font-semibold text-muted-foreground">
                  #{p.rank}
                </Text>
              )}
            </View>
          ))
        ) : (
          <Text className="text-sm font-semibold">{title}</Text>
        )}
      </View>
      <View className="max-w-[39%] items-end gap-[3px]">
        <Text className="text-right text-sm font-bold tabular-nums">
          {summary}
        </Text>
        <Text className="text-right text-[11px] text-muted-foreground">
          {includeDate && day ? day + ' · ' : ''}
          {phase}
        </Text>
      </View>
      <Icon icon={ArrowRight01Icon} size={15} />
    </Pressable>
  );
});
