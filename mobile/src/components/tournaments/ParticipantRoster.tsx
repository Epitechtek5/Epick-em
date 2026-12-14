import { useCallback } from 'react';
import { Pressable, View } from 'react-native';
import ArrowDown01Icon from '@hugeicons/core-free-icons/ArrowDown01Icon';
import ArrowUp01Icon from '@hugeicons/core-free-icons/ArrowUp01Icon';
import Calendar03Icon from '@hugeicons/core-free-icons/Calendar03Icon';
import Search01Icon from '@hugeicons/core-free-icons/Search01Icon';
import Tick02Icon from '@hugeicons/core-free-icons/Tick02Icon';
import UserGroupIcon from '@hugeicons/core-free-icons/UserGroupIcon';
import { HugeiconsIcon } from '@hugeicons/react-native';
import { ParticipantEmblem } from '@/components/agenda/ParticipantEmblem';
import {
  ParticipantStack,
  TournamentBanner,
} from '@/components/tournaments/TournamentBanner';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Input } from '@/components/ui/input';
import { StatusBadge } from '@/components/ui/status-badge';
import { Text } from '@/components/ui/text';
import { useGameResource } from '@/features/games/use-game-resource';
import type {
  TournamentTeam,
  TournamentTeamMember,
} from '@/features/teams/types';
import { formatTournamentDate } from '@/features/tournaments/presentation';
import type {
  Tournament,
  TournamentParticipant,
} from '@/features/tournaments/types';
import { getUser } from '@/features/users/api';
import { useTranslation } from '@/i18n';

const filters = ['all', 'registered', 'pending', 'waitlisted'] as const;
export type RosterFilter = (typeof filters)[number];

export function RosterSummary({
  tournament,
  gameName,
  active,
}: {
  tournament: Tournament;
  gameName?: string;
  active: TournamentParticipant[];
}) {
  const { t } = useTranslation();
  const capacity = tournament.max_participants;
  const count = active.length;
  const full = count >= capacity;
  const label =
    tournament.participant_type === 'team'
      ? 'tournaments.roster.teams'
      : 'tournaments.roster.players';
  return (
    <TournamentBanner status={tournament.status}>
      <View className="flex-row items-center gap-2">
        <View className="min-w-0 flex-1">
          {gameName ? (
            <Text className="text-sm text-white/85">{gameName}</Text>
          ) : null}
          <Text className="text-2xl font-bold text-white">
            {tournament.name}
          </Text>
        </View>
        <ParticipantStack participants={active} />
      </View>
      <View className="flex-row flex-wrap items-center justify-between gap-2">
        <Text className="text-sm font-bold text-white">
          {t(label, { count, capacity })}
        </Text>
        <View className="rounded-full border border-white/25 bg-black/30 px-2.5 py-1">
          <Text className="text-xs font-semibold text-white">
            {full
              ? t('tournaments.roster.full')
              : t(`tournaments.status.${tournament.status}`)}
          </Text>
        </View>
      </View>
      <View
        accessibilityRole="progressbar"
        accessibilityLabel={t('tournaments.detailsSections.capacity')}
        accessibilityValue={{
          min: 0,
          max: capacity,
          now: Math.min(count, capacity),
        }}
        className="h-1.5 overflow-hidden rounded-full bg-white/20"
      >
        <View
          className="h-full rounded-full bg-violet-200"
          style={{
            width: `${capacity ? Math.min(100, (100 * count) / capacity) : 0}%`,
          }}
        />
      </View>
    </TournamentBanner>
  );
}

export function RosterSearch({
  team,
  query,
  filter,
  onChange,
}: {
  team: boolean;
  query: string;
  filter: RosterFilter;
  onChange: (query: string, filter: RosterFilter) => void;
}) {
  const { t } = useTranslation();
  const placeholder = t(
    team ? 'tournaments.roster.searchTeam' : 'tournaments.roster.searchPlayer',
  );
  return (
    <View className="gap-3">
      <View className="flex-row items-center rounded-2xl border border-input bg-card px-3">
        <Icon icon={Search01Icon} size={19} />
        <Input
          className="flex-1 border-0 bg-transparent text-sm shadow-none dark:bg-transparent"
          placeholder={placeholder}
          accessibilityLabel={placeholder}
          autoCorrect={false}
          value={query}
          onChangeText={(value) => onChange(value, filter)}
        />
      </View>
      {team ? (
        <View className="flex-row flex-wrap gap-1.5">
          {filters.map((value) => {
            const selected = filter === value;
            return (
              <Button
                key={value}
                variant="outline"
                size="sm"
                accessibilityState={{ selected }}
                className={
                  selected
                    ? 'rounded-full border-primary bg-accent px-2.5 dark:border-primary-text dark:bg-accent'
                    : 'rounded-full bg-card px-2.5 dark:bg-card'
                }
                onPress={() => onChange(query, value)}
              >
                <Text
                  className={
                    selected
                      ? 'text-xs font-semibold text-primary-text'
                      : 'text-xs text-muted-foreground'
                  }
                >
                  {t(`tournaments.roster.${value}`)}
                </Text>
              </Button>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

function ParticipantStatusLabel({
  participant,
  team,
}: {
  participant: TournamentParticipant;
  team: boolean;
}) {
  const { t } = useTranslation();
  const { status } = participant;
  if (status === 'registered' || status === 'checked_in') {
    const label =
      status === 'checked_in'
        ? 'tournaments.roster.checkedIn'
        : team
          ? 'tournaments.roster.registeredTeam'
          : 'tournaments.participantStatus.registered';
    return (
      <View className="flex-row items-center gap-1 rounded-full bg-emerald-100 px-2 py-1 dark:bg-emerald-950">
        <HugeiconsIcon
          icon={Tick02Icon}
          color="#059669"
          size={14}
          accessible={false}
        />
        <Text className="text-xs font-semibold text-emerald-800 dark:text-emerald-200">
          {t(label)}
        </Text>
      </View>
    );
  }
  const label =
    status === 'pending' || status === 'waitlisted'
      ? `tournaments.roster.${status}`
      : `tournaments.participantStatus.${status}`;
  return (
    <StatusBadge
      className="self-center"
      status={status === 'waitlisted' ? 'registration' : status}
      label={t(label)}
    />
  );
}

function MemberNames({ members }: { members: TournamentTeamMember[] }) {
  const { t } = useTranslation();
  const load = useCallback(
    (token: string) =>
      Promise.all(
        members.map(async (member) => {
          try {
            return (await getUser(token, member.user_id)).username;
          } catch {
            return null;
          }
        }),
      ),
    [members],
  );
  const { data } = useGameResource(load);
  const names = data?.map((name) => name ?? t('common.noData')).join(', ');
  return (
    <View className="flex-row items-center gap-2">
      <Icon icon={UserGroupIcon} size={18} tone="primary" />
      <Text className="flex-1 text-sm">
        {data
          ? t('tournaments.registration.teamMembers', {
              names: names || t('common.noData'),
            })
          : t('tournaments.loading')}
      </Text>
    </View>
  );
}

export function ParticipantRow({
  participant,
  name,
  team,
  members,
  expanded,
  onToggle,
}: {
  participant: TournamentParticipant;
  name: string;
  team?: TournamentTeam;
  members?: TournamentTeamMember[];
  expanded: boolean;
  onToggle: () => void;
}) {
  const { t, i18n } = useTranslation();
  const isTeam =
    participant.user_id === null && !!participant.tournament_team_id;
  let subtitle = t('tournaments.participantType.solo');
  if (team) subtitle = team.tag ? '#' + team.tag : team.name;
  if (isTeam && members) {
    const substitutes = members.filter(
      (member) => member.role === 'substitute',
    ).length;
    subtitle = t('tournaments.roster.starters', {
      count: members.length - substitutes,
    });
    if (substitutes)
      subtitle +=
        ' · ' + t('tournaments.roster.substitutes', { count: substitutes });
  }
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={onToggle}
        className="min-h-[68px] flex-row items-center gap-2.5 p-3 active:opacity-70"
      >
        <ParticipantEmblem
          size="choice"
          participant={{
            participant_id: participant.id,
            user_id: participant.user_id,
            team_id: participant.tournament_team_id,
            name,
            image_url: team?.picture_url,
          }}
        />
        <View className="min-w-0 flex-1 gap-0.5">
          <Text className="text-sm font-semibold">{name}</Text>
          <Text variant="muted" className="text-xs">
            {subtitle}
          </Text>
        </View>
        <ParticipantStatusLabel participant={participant} team={isTeam} />
        <Icon icon={expanded ? ArrowUp01Icon : ArrowDown01Icon} size={17} />
      </Pressable>
      {expanded ? (
        <View className="gap-2 border-t border-border p-3">
          {isTeam && members ? (
            <MemberNames members={members} />
          ) : (
            <View className="flex-row items-center gap-2">
              <Icon icon={Calendar03Icon} size={18} tone="primary" />
              <Text className="flex-1 text-sm">
                {t('tournaments.roster.registeredAt', {
                  date: Number.isFinite(Date.parse(participant.registered_at))
                    ? formatTournamentDate(
                        participant.registered_at,
                        i18n.language,
                      )
                    : t('common.noData'),
                })}
              </Text>
            </View>
          )}
        </View>
      ) : null}
    </>
  );
}
