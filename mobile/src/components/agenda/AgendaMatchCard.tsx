import { router } from 'expo-router';
import { Pressable, View } from 'react-native';
import ArrowRight01Icon from '@hugeicons/core-free-icons/ArrowRight01Icon';
import Calendar03Icon from '@hugeicons/core-free-icons/Calendar03Icon';
import { Icon } from '@/components/ui/icon';
import { StatusBadge } from '@/components/ui/status-badge';
import { Text } from '@/components/ui/text';
import type { AgendaMatch } from '@/features/agenda/api';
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

export function AgendaMatchCard({
  match,
  featured = false,
}: {
  match: AgendaMatch;
  featured?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const status = t('matches.status.' + match.status);
  const title =
    match.participants
      .map((p) => p.name || t('steps.unknownParticipant'))
      .join(match.match_type === 'duel' ? '  ·  ' : ', ') ||
    t('navigation.byes');
  const startsAt = match.scheduled_at ?? match.started_at;
  const date = startsAt
    ? new Date(startsAt).toLocaleString(i18n.language, {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      })
    : t('navigation.undated');
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[title, status, date, match.tournament_name].join(
        ', ',
      )}
      onPress={() => openAgendaMatch(match)}
      className={
        'gap-3 rounded-2xl border p-4 active:opacity-80 ' +
        (featured ? 'border-violet-800 bg-violet-950' : 'border-border bg-card')
      }
    >
      <View className="flex-row flex-wrap items-center justify-between gap-2">
        <Text
          className={
            'flex-1 text-sm font-bold ' +
            (featured ? 'text-violet-200' : 'text-primary')
          }
        >
          {match.tournament_name} · {match.game_name}
        </Text>
        <StatusBadge status={match.status} label={status} />
      </View>
      {(match.status === 'ongoing' || match.status === 'finished') &&
        match.match_type === 'duel' &&
        match.participants.length === 2 &&
        match.participants.every((p) => p.games_won != null) && (
          <Text
            className={
              'text-2xl font-bold ' + (featured ? 'text-white' : 'text-primary')
            }
          >
            {match.participants.map((p) => p.games_won).join(' – ')}
          </Text>
        )}
      <Text
        className={
          'text-xl font-bold ' + (featured ? 'text-white' : 'text-foreground')
        }
      >
        {title}
      </Text>
      <View className="flex-row items-center gap-2">
        {!featured && <Icon icon={Calendar03Icon} size={16} />}
        <Text
          className={
            'flex-1 text-sm ' +
            (featured ? 'text-violet-100' : 'text-muted-foreground')
          }
        >
          {date} · {t('steps.position', { position: match.step_position })}
        </Text>
        {!featured && <Icon icon={ArrowRight01Icon} size={18} />}
      </View>
    </Pressable>
  );
}
