import AgendaScreen from '@/screens/agenda/AgendaScreen';
import TournamentRankingScreen from './TournamentRankingScreen';
import ExternalCompetitionScreen from './ExternalCompetitionScreen';
import { TournamentBracketPreview } from '@/components/predictions/TournamentBracketPreview';
import { TournamentBracket } from '@/components/tournaments/TournamentBracket';
import { SegmentBar, MenuRow } from '@/components/ui/navigation';
import HierarchySquare01Icon from '@hugeicons/core-free-icons/HierarchySquare01Icon';
import Layers01Icon from '@hugeicons/core-free-icons/Layers01Icon';
import RankingIcon from '@hugeicons/core-free-icons/RankingIcon';
import Target02Icon from '@hugeicons/core-free-icons/Target02Icon';
import { useTournamentSource } from '@/features/tournaments/source-context';
import { useCallback, useState } from 'react';
import { Alert, ScrollView, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Calendar03Icon from '@hugeicons/core-free-icons/Calendar03Icon';
import Settings02Icon from '@hugeicons/core-free-icons/Settings02Icon';
import UserGroupIcon from '@hugeicons/core-free-icons/UserGroupIcon';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { FormMessage, ScreenState } from '@/components/ui/feedback';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { StatusBadge } from '@/components/ui/status-badge';
import { useAuth } from '@/features/auth/session';
import { getGame } from '@/features/games/api';
import { useGameResource } from '@/features/games/use-game-resource';
import {
  getTournamentTeam,
  listTournamentTeamMembers,
} from '@/features/teams/api';
import {
  checkInParticipant,
  deleteTournament,
  getTournament,
  getTournamentAccess,
  removeParticipant,
  setTournamentStatus,
  updateParticipantStatus,
} from '@/features/tournaments/api';
import { listAllTournamentParticipants } from '@/features/tournaments/catalog';
import { tournamentErrorKey } from '@/features/tournaments/errors';
import { formatTournamentDate } from '@/features/tournaments/presentation';
import type {
  TournamentParticipant,
  TournamentStatus,
} from '@/features/tournaments/types';
import { allowedTransitions } from '@/features/tournaments/validation';
import { useTranslation } from '@/i18n';
import { getUser } from '@/features/users/api';

const sections = ['overview', 'matches', 'tree', 'ranking'] as const;
type Section = (typeof sections)[number];

export default function TournamentDetailsScreen() {
  const { t } = useTranslation();
  const { tournamentId, section, stepId } = useLocalSearchParams<{
    tournamentId: string;
    section?: string;
    stepId?: string;
  }>();
  const source = useTournamentSource();
  const [selected, setSelected] = useState<Section>(
    sections.find((item) => item === section) ?? 'overview',
  );
  return (
    <View className="flex-1 bg-background">
      <View className="border-b border-border bg-card px-3 py-2">
        <SegmentBar
          selected={selected}
          onSelect={setSelected}
          options={sections.map((key) => ({
            key,
            label: t('navigation.' + key),
          }))}
        />
      </View>
      {selected === 'overview' && (
        <TournamentOverview openTree={() => setSelected('tree')} />
      )}
      {selected === 'matches' &&
        (source ? (
          <ExternalCompetitionScreen initialTab="matches" />
        ) : (
          <AgendaScreen tournamentId={tournamentId} />
        ))}
      {selected === 'tree' && (
        <TournamentBracket tournamentId={tournamentId} initialStepId={stepId} />
      )}
      {selected === 'ranking' && <TournamentRankingScreen />}
    </View>
  );
}

function TournamentOverview({ openTree }: { openTree: () => void }) {
  const { t, i18n } = useTranslation();
  const source = useTournamentSource();
  const { token, user } = useAuth();
  const { tournamentId } = useLocalSearchParams<{ tournamentId: string }>();
  const insets = useSafeAreaInsets();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(
    async (accessToken: string) => {
      const tournament = await getTournament(accessToken, tournamentId);
      const [game, participants, access, owner] = await Promise.all([
        getGame(accessToken, tournament.game_id).catch(() => null),
        listAllTournamentParticipants(accessToken, tournamentId, true),
        getTournamentAccess(accessToken, tournamentId),
        tournament.owner_id
          ? getUser(accessToken, tournament.owner_id).catch(() => null)
          : Promise.resolve(null),
      ]);
      const teamIds = [
        ...new Set(
          participants
            .filter((participant) => participant.viewer_team_role === undefined)
            .map((participant) => participant.tournament_team_id)
            .filter((id): id is string => Boolean(id)),
        ),
      ];
      const teamRegistrations = await Promise.all(
        teamIds.map(async (id) => {
          try {
            const [team, members] = await Promise.all([
              getTournamentTeam(accessToken, id),
              listTournamentTeamMembers(accessToken, id),
            ]);
            return { team, members };
          } catch {
            return null;
          }
        }),
      );
      return {
        tournament,
        ownerName: owner?.username,
        gameName: game?.name ?? tournament.game_id,
        participants,
        teamRegistrations: teamRegistrations.filter(
          (registration) => registration !== null,
        ),
        loadedAt: Date.now(),
        access,
      };
    },
    [tournamentId],
  );
  const { data, loading, error, reload } = useGameResource(
    load,
    tournamentErrorKey,
  );

  async function mutate(
    operation: () => Promise<unknown>,
    errorFor?: (caught: unknown) => string,
  ) {
    if (busy) return;
    setBusy(true);
    setMessage('');
    try {
      await operation();
      await reload();
    } catch (caught) {
      setMessage(errorFor ? errorFor(caught) : tournamentErrorKey(caught));
    } finally {
      setBusy(false);
    }
  }

  async function transition(status: TournamentStatus) {
    if (!token) return;
    await mutate(
      () => setTournamentStatus(token, tournamentId, status),
      (caught) =>
        status === 'ongoing' && tournamentErrorKey(caught) === 'errors.invalid'
          ? 'tournaments.errors.startRequirements'
          : tournamentErrorKey(caught),
    );
  }

  function confirmTransition(status: TournamentStatus) {
    Alert.alert(
      t('tournaments.confirmTitle'),
      t('tournaments.confirmTransition', {
        status: t(`tournaments.status.${status}`),
      }),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t(`tournaments.transitions.${status}`),
          style: status === 'cancelled' ? 'destructive' : 'default',
          onPress: () => void transition(status),
        },
      ],
    );
  }

  function confirmDelete() {
    Alert.alert(t('tournaments.confirmTitle'), t('tournaments.confirmDelete'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('common.delete'),
        style: 'destructive',
        onPress: async () => {
          if (!token) return;
          try {
            await deleteTournament(token, tournamentId);
            router.replace('/(authenticated)/(tabs)/tournaments');
          } catch (caught) {
            setMessage(tournamentErrorKey(caught));
          }
        },
      },
    ]);
  }

  if (!data) {
    return (
      <ScreenState
        loading={loading}
        error={Boolean(error)}
        message={t(error || 'tournaments.loading')}
        onRetry={error ? () => void reload() : undefined}
      />
    );
  }

  const { tournament, participants, teamRegistrations, loadedAt } = data;
  const canManage =
    !error && !source && (data.access?.can_manage ?? user?.role === 'admin');
  const activeParticipants = participants.filter(
    (participant) =>
      participant.status === 'registered' ||
      participant.status === 'checked_in',
  );
  const ownedTeamIds = new Set(
    teamRegistrations
      .filter(({ team }) => team.owner_id === user?.id)
      .map(({ team }) => team.id),
  );
  const affiliatedTeamIds = new Set(
    teamRegistrations
      .filter(
        ({ team, members }) =>
          team.owner_id === user?.id ||
          members.some((member) => member.user_id === user?.id),
      )
      .map(({ team }) => team.id),
  );
  const myRegistration = participants.find(
    (participant) =>
      participant.user_id === user?.id ||
      Boolean(participant.viewer_team_role) ||
      (participant.tournament_team_id
        ? affiliatedTeamIds.has(participant.tournament_team_id)
        : false),
  );
  const canActOnRegistration = Boolean(
    !error &&
    !source &&
    myRegistration &&
    (user?.role === 'admin' ||
      myRegistration.user_id === user?.id ||
      myRegistration.viewer_team_role === 'owner' ||
      (myRegistration.tournament_team_id
        ? ownedTeamIds.has(myRegistration.tournament_team_id)
        : false)),
  );
  const registrationOpen =
    !error &&
    !source &&
    tournament.status === 'registration' &&
    (!tournament.registration_open_at ||
      loadedAt >= Date.parse(tournament.registration_open_at)) &&
    (!tournament.registration_close_at ||
      loadedAt <= Date.parse(tournament.registration_close_at));
  const isFull = activeParticipants.length >= tournament.max_participants;
  const checkInOpen =
    (!tournament.check_in_open_at ||
      loadedAt >= Date.parse(tournament.check_in_open_at)) &&
    (!tournament.check_in_close_at ||
      loadedAt <= Date.parse(tournament.check_in_close_at));

  const routes = {
    participants: '/(authenticated)/tournaments/[tournamentId]/participants',
    scoring: '/(authenticated)/tournaments/[tournamentId]/scoring',
    steps: '/(authenticated)/tournaments/[tournamentId]/steps',
    pickem: '/(authenticated)/tournaments/[tournamentId]/pickem',
    leaderboard: '/(authenticated)/tournaments/[tournamentId]/leaderboard',
    teams: '/(authenticated)/tournaments/[tournamentId]/teams',
    edit: '/(authenticated)/tournaments/[tournamentId]/edit',
    management: '/(authenticated)/tournaments/[tournamentId]/management',
  } as const;
  function open(section: keyof typeof routes) {
    router.push({ pathname: routes[section], params: { tournamentId } });
  }

  function withdraw(participant: TournamentParticipant) {
    if (!token) return;
    Alert.alert(
      t('tournaments.confirmTitle'),
      t('tournaments.confirmWithdrawal'),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('tournaments.withdraw'),
          style: 'destructive',
          onPress: () =>
            void mutate(() =>
              tournament.status === 'draft' ||
              tournament.status === 'registration'
                ? removeParticipant(token, tournamentId, participant.id)
                : updateParticipantStatus(
                    token,
                    tournamentId,
                    participant.id,
                    'withdrawn',
                  ),
            ),
        },
      ],
    );
  }

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName="gap-4 px-5 py-5"
      contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
    >
      {error ? (
        <FormMessage>{`${t(error)} · ${t('external.cached')}`}</FormMessage>
      ) : null}
      {message ? <FormMessage>{t(message)}</FormMessage> : null}
      {!error &&
      !source &&
      user?.role === 'admin' &&
      tournament.participant_type === 'solo' &&
      ['draft', 'registration'].includes(tournament.status) ? (
        <Button
          onPress={() =>
            router.push({
              pathname: '/(authenticated)/invitations/create',
              params: { type: 'tournament', resourceId: tournament.id },
            })
          }
        >
          <Icon icon={UserGroupIcon} tone="primary-foreground" size={18} />
          <Text>{t('invitations.inviteParticipants')}</Text>
        </Button>
      ) : null}
      <View className="gap-2">
        <View className="flex-row items-center gap-2">
          <StatusBadge
            status={tournament.status}
            label={t(`tournaments.status.${tournament.status}`)}
          />
          <Text variant="muted">
            {source
              ? t('external.readOnlyShort')
              : t(`tournaments.participantType.${tournament.participant_type}`)}
          </Text>
        </View>
        <Text className="text-2xl font-semibold">{tournament.name}</Text>
        <Text className="font-medium">{data.gameName}</Text>
        {!source && tournament.description ? (
          <Text variant="muted">{tournament.description}</Text>
        ) : null}
      </View>

      <TournamentBracketPreview
        tournamentId={tournamentId}
        participants={data.participants}
      />

      <MenuRow
        icon={HierarchySquare01Icon}
        label={t('navigation.openTree')}
        onPress={openTree}
      />

      <InfoCard
        icon={Calendar03Icon}
        title={t('tournaments.detailsSections.dates')}
      >
        <InfoLine
          label={t('tournaments.fields.startDate')}
          value={
            source
              ? source.snapshot?.starts_at == null
                ? t('external.notProvided')
                : new Date(source.snapshot.starts_at * 1000).toLocaleString(
                    i18n.language,
                  )
              : formatTournamentDate(tournament.start_date, i18n.language)
          }
        />
        <InfoLine
          label={t('tournaments.fields.endDate')}
          value={
            source
              ? source.snapshot?.ends_at == null
                ? t('external.notProvided')
                : new Date(source.snapshot.ends_at * 1000).toLocaleString(
                    i18n.language,
                  )
              : formatTournamentDate(tournament.end_date, i18n.language)
          }
        />
        {tournament.registration_open_at ? (
          <InfoLine
            label={t('tournaments.fields.registrationOpen')}
            value={formatTournamentDate(
              tournament.registration_open_at,
              i18n.language,
            )}
          />
        ) : null}
        {tournament.registration_close_at ? (
          <InfoLine
            label={t('tournaments.fields.registrationClose')}
            value={formatTournamentDate(
              tournament.registration_close_at,
              i18n.language,
            )}
          />
        ) : null}
      </InfoCard>

      {!source ? (
        <InfoCard
          icon={UserGroupIcon}
          title={t('tournaments.detailsSections.registration')}
        >
          <InfoLine
            label={t('tournaments.detailsSections.availability')}
            value={t(
              isFull
                ? 'tournaments.registrationStates.full'
                : registrationOpen
                  ? 'tournaments.registrationStates.open'
                  : 'tournaments.registrationStates.closed',
            )}
          />
          <InfoLine
            label={t('tournaments.detailsSections.capacity')}
            value={`${activeParticipants.length} / ${tournament.max_participants}`}
          />
          {tournament.team_min_starters ? (
            <InfoLine
              label={t('tournaments.fields.teamComposition')}
              value={`${tournament.team_min_starters}–${tournament.team_max_starters}`}
            />
          ) : null}
          <InfoLine
            label={t('tournaments.fields.mode')}
            value={t(`tournaments.mode.${tournament.mode}`)}
          />
          <InfoLine
            label={t('tournaments.fields.visibility')}
            value={t(`tournaments.visibility.${tournament.visibility}`)}
          />
          {tournament.location ? (
            <InfoLine
              label={t('tournaments.fields.location')}
              value={tournament.location}
            />
          ) : null}
          {tournament.rules ? (
            <View className="gap-2">
              <Text className="font-medium">
                {t('tournaments.fields.rules')}
              </Text>
              <Text variant="muted">{tournament.rules}</Text>
            </View>
          ) : null}
          <InfoLine
            label={t('tournaments.fields.owner')}
            value={data.ownerName ?? t('common.noData')}
          />
          {tournament.participant_type === 'solo' ? (
            <InfoLine
              label={t('tournaments.fields.teamScoringMode')}
              value={t(
                `tournaments.teamScoring.${tournament.team_scoring_mode}`,
              )}
            />
          ) : null}
        </InfoCard>
      ) : null}

      <View className="gap-2">
        {!myRegistration && registrationOpen && !isFull ? (
          <Button onPress={() => open('participants')}>
            <Text>
              {t(
                tournament.participant_type === 'team'
                  ? 'tournaments.registerTeam'
                  : 'tournaments.register',
              )}
            </Text>
          </Button>
        ) : null}
        {myRegistration?.status === 'registered' &&
        canActOnRegistration &&
        checkInOpen &&
        tournament.status === 'registration' ? (
          <Button
            disabled={busy}
            onPress={() =>
              token &&
              void mutate(() =>
                checkInParticipant(token, tournamentId, myRegistration.id),
              )
            }
          >
            <Text>{t('tournaments.checkIn')}</Text>
          </Button>
        ) : null}
        {myRegistration ? (
          <Button
            variant="default"
            onPress={() =>
              router.push({
                pathname:
                  '/(authenticated)/tournaments/[tournamentId]/participants',
                params: { tournamentId, participantId: myRegistration.id },
              })
            }
          >
            <Text>{t('tournaments.viewRegistration')}</Text>
          </Button>
        ) : null}
        {myRegistration &&
        canActOnRegistration &&
        !['withdrawn', 'disqualified'].includes(myRegistration.status) ? (
          <Button
            variant="outline"
            disabled={busy}
            onPress={() => withdraw(myRegistration)}
          >
            <Text>{t('tournaments.withdraw')}</Text>
          </Button>
        ) : null}
      </View>

      <View className="gap-2">
        <Text accessibilityRole="header" variant="h4">
          {t('tournaments.detailsSections.explore')}
        </Text>
        <MenuRow
          icon={UserGroupIcon}
          label={t('tournaments.participants')}
          onPress={() => open('participants')}
        />
        <MenuRow
          icon={Layers01Icon}
          tint="sky"
          label={t('steps.title')}
          onPress={() => open('steps')}
        />
        <MenuRow
          icon={Target02Icon}
          tint="green"
          label={t('predictions.pickem')}
          onPress={() => open('pickem')}
        />
        <MenuRow
          icon={RankingIcon}
          tint="amber"
          label={t('predictions.leaderboard')}
          onPress={() => open('leaderboard')}
        />
      </View>

      {canManage ? (
        <Card>
          <CardContent className="gap-2 pt-5">
            <View className="flex-row items-center gap-2">
              <Icon icon={Settings02Icon} size={20} />
              <Text className="font-semibold">
                {t('tournaments.detailsSections.administration')}
              </Text>
            </View>
            <Button variant="outline" onPress={() => open('edit')}>
              <Text>{t('tournaments.edit')}</Text>
            </Button>
            <Button variant="outline" onPress={() => open('scoring')}>
              <Text>{t('tournaments.scoring')}</Text>
            </Button>
            <Button variant="outline" onPress={() => open('participants')}>
              <Text>{t('tournaments.manageParticipants')}</Text>
            </Button>
            <Button variant="outline" onPress={() => open('teams')}>
              <Text>{t('teams.tournamentTeams')}</Text>
            </Button>
            <Button variant="outline" onPress={() => open('management')}>
              <Text>{t('tournaments.management.title')}</Text>
            </Button>
            {allowedTransitions(tournament.status).map((status) => (
              <Button
                key={status}
                disabled={busy}
                variant={status === 'cancelled' ? 'destructive' : 'outline'}
                onPress={() => confirmTransition(status)}
              >
                <Text>{t(`tournaments.transitions.${status}`)}</Text>
              </Button>
            ))}
            {tournament.status !== 'ongoing' ? (
              <Button variant="destructive" onPress={confirmDelete}>
                <Text>{t('common.delete')}</Text>
              </Button>
            ) : null}
          </CardContent>
        </Card>
      ) : null}
    </ScrollView>
  );
}

function InfoCard({
  icon,
  title,
  children,
}: {
  icon: Parameters<typeof Icon>[0]['icon'];
  title: string;
  children: React.ReactNode;
}) {
  return (
    <Card>
      <CardContent className="gap-3 pt-5">
        <View className="flex-row items-center gap-2">
          <Icon icon={icon} size={20} />
          <Text className="font-semibold">{title}</Text>
        </View>
        {children}
      </CardContent>
    </Card>
  );
}

function InfoLine({ label, value }: { label: string; value: string }) {
  return (
    <View className="flex-row justify-between gap-4">
      <Text className="flex-1" variant="muted">
        {label}
      </Text>
      <Text className="flex-1 text-right">{value}</Text>
    </View>
  );
}
