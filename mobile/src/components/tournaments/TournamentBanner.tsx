import type { ReactNode } from 'react';
import { View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { HugeiconsIcon } from '@hugeicons/react-native';
import ArrowRight02Icon from '@hugeicons/core-free-icons/ArrowRight02Icon';
import Calendar03Icon from '@hugeicons/core-free-icons/Calendar03Icon';
import Globe02Icon from '@hugeicons/core-free-icons/Globe02Icon';
import Location01Icon from '@hugeicons/core-free-icons/Location01Icon';
import SnowflakeIcon from '@hugeicons/core-free-icons/SnowflakeIcon';
import SwordsIcon from '@hugeicons/core-free-icons/SwordsIcon';
import TrophyIcon from '@hugeicons/core-free-icons/TrophyIcon';
import UserGroupIcon from '@hugeicons/core-free-icons/UserGroupIcon';
import UserIcon from '@hugeicons/core-free-icons/UserIcon';
import { Picture } from '@/components/pictures/Picture';
import { ArenaBackground } from '@/components/agenda/HomeMatchHero';
import { ParticipantEmblem } from '@/components/agenda/ParticipantEmblem';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { tournamentLocale } from '@/features/tournaments/presentation';
import type {
  Tournament,
  TournamentParticipant,
  TournamentStatus,
} from '@/features/tournaments/types';
import { useTranslation } from '@/i18n';

const arena = {
  gradient: ['#39106f', '#622199', '#8837c5'],
  ink: '#ffdc86',
  icon: TrophyIcon,
} as const;
const artwork = {
  draft: arena,
  ongoing: arena,
  registration: {
    gradient: ['#12305e', '#14587a', '#16768d'],
    ink: '#acf4ff',
    icon: SnowflakeIcon,
  },
  finished: {
    gradient: ['#4d153b', '#792747', '#9d3e51'],
    ink: '#ffd1a6',
    icon: SwordsIcon,
  },
  cancelled: {
    gradient: ['#322f42', '#494263', '#635f79'],
    ink: '#eae2ff',
    icon: TrophyIcon,
  },
} as const;

export function ParticipantStack({
  participants,
}: {
  participants: readonly TournamentParticipant[];
}) {
  if (!participants.length)
    return (
      <View className="h-11 w-11 items-center justify-center rounded-xl bg-accent">
        <Icon icon={UserGroupIcon} tone="primary" size={23} />
      </View>
    );
  return (
    <View className="flex-row pl-2">
      {participants.slice(0, 4).map((participant) => (
        <View className="-ml-2" key={participant.id}>
          <ParticipantEmblem
            size="choice"
            participant={{
              participant_id: participant.id,
              user_id: participant.user_id,
              team_id: participant.tournament_team_id,
              name: participant.display_name ?? '',
            }}
          />
        </View>
      ))}
    </View>
  );
}

export function TournamentBanner({
  status,
  children,
}: {
  status: TournamentStatus;
  children: ReactNode;
}) {
  return (
    <View className="gap-3 overflow-hidden rounded-[19px] p-4">
      <ArenaBackground gradient={artwork[status].gradient} />
      {children}
    </View>
  );
}

export function TournamentArt({
  status,
  compact,
}: {
  status: TournamentStatus;
  compact: boolean;
}) {
  const { gradient, icon, ink } = artwork[status];
  if (compact)
    return (
      <View className="h-[69px] w-[59px] items-center justify-center overflow-hidden rounded-[14px]">
        <ArenaBackground gradient={gradient} />
        <View style={{ transform: [{ rotate: '-9deg' }] }}>
          <HugeiconsIcon icon={icon} size={32} color={ink} accessible={false} />
        </View>
      </View>
    );
  return (
    <View
      className="h-[101px] w-[32%] items-center justify-center"
      pointerEvents="none"
    >
      <View className="absolute inset-0">
        <Svg width="100%" height="100%" viewBox="0 0 110 110">
          <Path
            d="M64 7 L104 34 L85 79 L47 98 L18 68 L15 19 Z"
            fill="#ffffff"
            fillOpacity={0.14}
          />
          <Path
            d="M62 16 L95 38 L78 73 L49 88 L25 64 L24 26 Z"
            fill="#ffffff"
            fillOpacity={0.12}
          />
          <Path
            d="M98 1 Q99 10 107 11 Q99 12 98 21 Q97 12 89 11 Q97 10 98 1 M11 75 Q12 81 17 82 Q12 83 11 89 Q10 83 5 82 Q10 81 11 75"
            fill="#fff3c8"
          />
        </Svg>
      </View>
      <View style={{ transform: [{ rotate: '11deg' }] }}>
        <View className="absolute top-1">
          <HugeiconsIcon
            icon={icon}
            size={53}
            color="#29134d"
            accessible={false}
          />
        </View>
        <HugeiconsIcon icon={icon} size={53} color={ink} accessible={false} />
      </View>
    </View>
  );
}

function CompactStatus({
  status,
  label,
}: {
  status: TournamentStatus;
  label: string;
}) {
  const [background, foreground] =
    status === 'registration'
      ? [
          'bg-emerald-100 dark:bg-emerald-950',
          'text-emerald-800 dark:text-emerald-200',
        ]
      : status === 'ongoing'
        ? ['bg-accent', 'text-primary']
        : ['bg-muted', 'text-muted-foreground'];
  return (
    <View className={'max-w-[35%] rounded-full px-2 py-1 ' + background}>
      <Text className={'text-[11px] font-bold ' + foreground}>{label}</Text>
    </View>
  );
}

function TournamentPicture({
  tournament,
  provider,
  compact = false,
}: {
  tournament: Tournament;
  provider?: string | null;
  compact?: boolean;
}) {
  if (provider?.toLowerCase().replace('.', '') === 'startgg') {
    return (
      <View
        className="items-center justify-center rounded-2xl bg-[#30143d]"
        style={{ width: compact ? 59 : 92, height: compact ? 69 : 92 }}
      >
        <Text
          className="font-black text-white"
          style={{ fontSize: compact ? 13 : 19 }}
        >
          start
          <Text
            className="font-black text-[#ff5c6e]"
            style={{ fontSize: compact ? 13 : 19 }}
          >
            .gg
          </Text>
        </Text>
      </View>
    );
  }
  const fallback = (
    <TournamentArt status={tournament.status} compact={compact} />
  );
  if (provider || !tournament.picture_url) return fallback;
  return (
    <Picture
      kind="tournaments"
      record={tournament}
      id={tournament.id}
      size={compact ? 59 : 84}
      fallback={fallback}
    />
  );
}

export function TournamentCard({
  tournament,
  compact = false,
  link = false,
  gameName,
  provider = tournament.source_provider,
  startsAt,
}: {
  tournament: Tournament;
  compact?: boolean;
  link?: boolean;
  gameName?: string;
  provider?: string | null;
  startsAt?: number | null;
}) {
  const { t, i18n } = useTranslation();
  const { participant_type, status, mode } = tournament;
  const game = gameName ?? tournament.game_name ?? tournament.game_id;
  const statusLabel = t('tournaments.status.' + status);
  const kind = t('tournaments.participantType.' + participant_type);
  const start = provider
    ? startsAt == null
      ? null
      : new Date(startsAt * 1000)
    : new Date(tournament.start_date);
  const date = start?.toLocaleString(tournamentLocale(i18n.language), {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  if (compact) {
    return (
      <View className="flex-row items-center gap-2.5 rounded-2xl border border-border bg-card p-2.5">
        <TournamentPicture
          tournament={tournament}
          provider={provider}
          compact
        />
        <View className="min-w-0 flex-1">
          <Text className="text-[15px] font-bold">{tournament.name}</Text>
          <Text className="text-xs text-muted-foreground">{game}</Text>
          <View className="mt-1.5 flex-row items-center gap-1">
            <Icon icon={provider ? Globe02Icon : Calendar03Icon} size={15} />
            <Text className="shrink text-xs text-muted-foreground">
              {provider
                ? provider + ' · ' + t('external.readOnlyShort')
                : date + ' · ' + kind}
            </Text>
          </View>
        </View>
        <CompactStatus status={status} label={statusLabel} />
      </View>
    );
  }
  return (
    <TournamentBanner status={status}>
      <View className="flex-row items-center">
        <View className="min-w-0 flex-1 gap-1">
          <View className="flex-row items-center gap-1.5 self-start rounded-full border border-white/25 bg-[#1d123ba8] px-2.5 py-1">
            {status === 'ongoing' && (
              <View className="h-2 w-2 rounded-full bg-[#76f6c2]" />
            )}
            <Text className="shrink text-[11px] font-bold text-white">
              {statusLabel}
            </Text>
          </View>
          <Text className="text-[25px] font-extrabold tracking-tight text-white">
            {tournament.name}
          </Text>
          <Text className="text-[13px] font-medium text-[#f3eaff]">{game}</Text>
        </View>
        <TournamentPicture tournament={tournament} provider={provider} />
      </View>
      <View className="flex-row flex-wrap items-center gap-2.5 border-t border-white/20 pt-3">
        {date && <Meta icon={Calendar03Icon} label={date} />}
        {provider ? (
          <>
            <Meta icon={Globe02Icon} label={provider} />
            <Text className="text-xs font-medium text-white">
              {t('external.readOnlyShort')}
            </Text>
          </>
        ) : (
          <>
            <Meta
              icon={participant_type === 'team' ? UserGroupIcon : UserIcon}
              label={kind}
            />
            <Meta
              icon={mode === 'in_person' ? Location01Icon : Globe02Icon}
              label={t('tournaments.mode.' + mode)}
            />
          </>
        )}
        {link && (
          <View className="ml-auto">
            <Icon icon={ArrowRight02Icon} size={17} tone="primary-foreground" />
          </View>
        )}
      </View>
    </TournamentBanner>
  );
}

function Meta({
  icon,
  label,
}: {
  icon: Parameters<typeof Icon>[0]['icon'];
  label: string;
}) {
  return (
    <View className="flex-row items-center gap-1">
      <Icon icon={icon} size={16} tone="primary-foreground" />
      <Text className="shrink text-xs font-medium text-white">{label}</Text>
    </View>
  );
}
