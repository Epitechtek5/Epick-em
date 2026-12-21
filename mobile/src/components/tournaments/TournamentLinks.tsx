import { useCallback, type ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import { router } from 'expo-router';
import ArrowRight01Icon from '@hugeicons/core-free-icons/ArrowRight01Icon';
import HierarchySquare01Icon from '@hugeicons/core-free-icons/HierarchySquare01Icon';
import { openAgendaMatch } from '@/components/agenda/AgendaMatchCard';
import { ParticipantEmblem } from '@/components/agenda/ParticipantEmblem';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { listAgenda } from '@/features/agenda/api';
import { useAgendaUpdates } from '@/features/agenda/live';
import { useGameResource } from '@/features/games/use-game-resource';
import { listSteps } from '@/features/steps/api';
import { stepErrorKey } from '@/features/steps/errors';
import type {
  ParticipantType,
  TournamentParticipant,
} from '@/features/tournaments/types';
import { useTranslation } from '@/i18n';
import { ParticipantStack } from './TournamentBanner';

function OverviewLink({
  children,
  title,
  detail,
  onPress,
}: {
  children: ReactNode;
  title: string;
  detail: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      className="min-h-[68px] flex-row items-center gap-3 rounded-2xl border border-border bg-card p-3 active:bg-accent"
      onPress={onPress}
    >
      {children}
      <View className="min-w-0 flex-1 gap-0.5">
        <Text className="text-[14px] font-bold">{title}</Text>
        <Text className="text-xs text-muted-foreground">{detail}</Text>
      </View>
      <Icon icon={ArrowRight01Icon} size={17} />
    </Pressable>
  );
}

export function ParticipantsLink({
  participants,
  capacity,
  kind,
  onPress,
}: {
  participants: readonly TournamentParticipant[];
  capacity?: number;
  kind?: ParticipantType;
  onPress: () => void;
}) {
  const { t } = useTranslation();
  const detail =
    capacity && kind
      ? `${participants.length} / ${capacity} · ${t('tournaments.participantType.' + kind)}`
      : String(participants.length);
  return (
    <OverviewLink
      title={t('tournaments.participants')}
      detail={detail}
      onPress={onPress}
    >
      <ParticipantStack participants={participants} />
    </OverviewLink>
  );
}

export function MatchLink({ tournamentId }: { tournamentId: string }) {
  const { t } = useTranslation();
  const load = useCallback(
    async (token: string) => {
      const query = { tournament_id: tournamentId, limit: 1 };
      const live = await listAgenda(token, { ...query, status: 'ongoing' });
      if (live.items.length) return live;
      return listAgenda(token, { ...query, status: 'scheduled' });
    },
    [tournamentId],
  );
  const { data, reload, error } = useGameResource(load, undefined, '/agenda');
  useAgendaUpdates(data?.items ?? [], () => reload(false, true), tournamentId);
  const match = data?.items[0];
  if (!match || error) return null;
  const [first, second] = match.participants;
  const name =
    match.match_type === 'duel'
      ? [first, second]
          .map((entry) => entry?.name || t('steps.unknownParticipant'))
          .join(' – ')
      : t('navigation.homeView.ffa', { count: match.participants.length });
  const phase =
    match.round != null
      ? t('matches.roundNumber', { round: match.round })
      : t('steps.position', { position: match.step_position });
  return (
    <OverviewLink
      title={name}
      detail={phase + ' · ' + t('matches.status.' + match.status)}
      onPress={() => openAgendaMatch(match)}
    >
      {first ? (
        <ParticipantEmblem participant={first} size="hero" />
      ) : (
        <Icon icon={HierarchySquare01Icon} tone="primary" />
      )}
    </OverviewLink>
  );
}

export function StageLinks({
  tournamentId,
  onPress,
}: {
  tournamentId: string;
  onPress: () => void;
}) {
  const { t } = useTranslation();
  const load = useCallback(
    (token: string) => listSteps(token, tournamentId),
    [tournamentId],
  );
  const { data, error, reload, loading } = useGameResource(load, stepErrorKey);
  return (
    <>
      {loading && <Text variant="muted">{t('steps.loading')}</Text>}
      {error ? (
        <View className="gap-1">
          <Text variant="muted">{t(error)}</Text>
          <Button size="sm" variant="outline" onPress={() => void reload(true)}>
            <Text>{t('common.retry')}</Text>
          </Button>
        </View>
      ) : null}
      {data?.length === 0 && <Text variant="muted">{t('steps.empty')}</Text>}
      {data?.map((step) => (
        <Pressable
          key={step.id}
          accessibilityRole="button"
          className="min-h-12 flex-row items-center gap-2"
          onPress={() =>
            router.push({
              pathname:
                '/(authenticated)/tournaments/[tournamentId]/steps/[stepId]',
              params: { tournamentId, stepId: step.id },
            })
          }
        >
          <Icon icon={HierarchySquare01Icon} tone="primary" size={18} />
          <Text className="flex-1 text-[13px]">
            {t('steps.position', { position: step.position }) +
              ' · ' +
              t('steps.format.' + step.format)}
          </Text>
          <Icon icon={ArrowRight01Icon} size={16} />
        </Pressable>
      ))}
      <Button size="sm" variant="outline" onPress={onPress}>
        <Text>{t('steps.title')}</Text>
      </Button>
    </>
  );
}
