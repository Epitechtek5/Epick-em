import { useTournamentSource } from '@/features/tournaments/source-context';
import { useCallback, useState } from 'react';
import { Alert, FlatList, RefreshControl, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import UserAdd01Icon from '@hugeicons/core-free-icons/UserAdd01Icon';
import UserMinus01Icon from '@hugeicons/core-free-icons/UserMinus01Icon';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent } from '@/components/ui/card';
import { Icon } from '@/components/ui/icon';
import {
  RosterSummary,
  RosterSearch,
  ParticipantRow,
  type RosterFilter,
} from '@/components/tournaments/ParticipantRoster';
import { TournamentTeamSelect } from '@/components/tournaments/team-select';
import { FormMessage, ScreenState } from '@/components/ui/feedback';
import { Text } from '@/components/ui/text';
import { getGame } from '@/features/games/api';
import { useAuth } from '@/features/auth/session';
import { useGameResource } from '@/features/games/use-game-resource';
import {
  approveParticipant,
  closeCheckIn,
  getTournament,
  getTournamentAccess,
  listPublicParticipants,
  promoteWaitingList,
  registerParticipant,
  rejectParticipant,
  checkInParticipant,
  removeParticipant,
  updateParticipantStatus,
} from '@/features/tournaments/api';
import { tournamentErrorKey } from '@/features/tournaments/errors';
import { listAllTournamentParticipants } from '@/features/tournaments/catalog';
import type {
  ParticipantStatus,
  RegistrationField,
  TournamentParticipant,
  Tournament,
} from '@/features/tournaments/types';
import {
  getTournamentTeam,
  listTournamentTeamMembers,
  listTournamentTeams,
} from '@/features/teams/api';
import type { TournamentTeam } from '@/features/teams/types';
import { getUser } from '@/features/users/api';
import { formatTournamentDate } from '@/features/tournaments/presentation';
import { useTranslation } from '@/i18n';

const PAGE_SIZE = 20;

async function participantNames(
  token: string,
  tournament: Tournament,
  participants: TournamentParticipant[],
) {
  // Public solo events expose a paged name projection. Restricted entries may only have a user id.
  const projected = new Map<string, string>();
  if (
    tournament.visibility === 'public' &&
    tournament.participant_type === 'solo' &&
    participants.some((entry) => entry.user_id && !entry.display_name)
  ) {
    try {
      const limit = 100;
      for (let offset = 0; offset < participants.length; offset += limit) {
        const entries = await listPublicParticipants(
          tournament.id,
          limit,
          offset,
        );
        for (const entry of entries)
          if (entry.name) projected.set(entry.id, entry.name);
        if (entries.length < limit) break;
      }
    } catch {
      // The public view is not available for every tournament state.
    }
  }
  const names: (string | null)[] = [];
  for (let offset = 0; offset < participants.length; offset += PAGE_SIZE) {
    const page = participants.slice(offset, offset + PAGE_SIZE);
    names.push(
      ...(await Promise.all(
        page.map(async (participant) => {
          const name =
            participant.display_name || projected.get(participant.id);
          if (name) return name;
          if (!participant.user_id) return null;
          try {
            return (await getUser(token, participant.user_id)).username;
          } catch {
            return null;
          }
        }),
      )),
    );
  }
  return names;
}

function isActive(participant: TournamentParticipant) {
  return (
    participant.status === 'registered' || participant.status === 'checked_in'
  );
}

export default function TournamentParticipantsScreen() {
  const { t, i18n } = useTranslation();
  const source = useTournamentSource();
  const { token, user } = useAuth();
  const { tournamentId, participantId } = useLocalSearchParams<{
    tournamentId: string;
    participantId?: string;
  }>();
  const [page, setPage] = useState(0);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<RosterFilter>('all');
  const [expandedId, setExpandedId] = useState<string | null>();
  const [showRegistration, setShowRegistration] = useState(false);
  const [teamPage, setTeamPage] = useState(0);
  const [selectedTeam, setSelectedTeam] = useState<string | null>(null);
  const [responses, setResponses] = useState<
    Record<string, string | number | boolean>
  >({});
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [success, setSuccess] = useState(false);
  const load = useCallback(
    async (accessToken: string) => {
      const [tournament, allParticipants, teams, access] = await Promise.all([
        getTournament(accessToken, tournamentId),
        listAllTournamentParticipants(accessToken, tournamentId),
        listTournamentTeams(accessToken, tournamentId, {
          limit: PAGE_SIZE,
          offset: teamPage * PAGE_SIZE,
        }),
        getTournamentAccess(accessToken, tournamentId, true),
      ]);
      const participants = participantId
        ? allParticipants.filter(
            (participant) => participant.id === participantId,
          )
        : allParticipants;
      const [names, gameName] = await Promise.all([
        participantNames(accessToken, tournament, participants),
        tournament.game_name ??
          getGame(accessToken, tournament.game_id)
            .then((game) => game.name)
            .catch(() => undefined),
      ]);
      const knownIds = new Set(teams.map((team) => team.id));
      const missingIds = [
        ...new Set(
          allParticipants
            .map((participant) => participant.tournament_team_id)
            .filter((id): id is string => id !== null && !knownIds.has(id)),
        ),
      ];
      const referencedTeams = await Promise.all(
        missingIds.map(async (id) => {
          try {
            return await getTournamentTeam(accessToken, id);
          } catch {
            return null;
          }
        }),
      );
      const availableTeams = [...teams, ...referencedTeams].filter(
        (team): team is TournamentTeam => team !== null,
      );
      const registeredTeamMembers = Object.fromEntries(
        await Promise.all(
          availableTeams.map(async (team) => {
            try {
              const members = await listTournamentTeamMembers(
                accessToken,
                team.id,
              );
              return [team.id, members] as const;
            } catch {
              return [team.id, undefined] as const;
            }
          }),
        ),
      );
      const teamOptions = (
        await Promise.all(
          teams.map(async (team) => {
            if (tournament.status !== 'registration') return null;
            if (
              tournament.participant_type === 'team' &&
              user?.role !== 'admin' &&
              team.owner_id !== user?.id
            ) {
              return null;
            }
            const members = registeredTeamMembers[team.id];
            if (!members)
              return {
                team,
                members: [],
                memberNames: [],
                starters: 0,
                eligible: false,
              };
            if (
              tournament.participant_type === 'solo' &&
              !members.some((member) => member.user_id === user?.id)
            ) {
              return null;
            }
            const starters = members.filter(
              (member) => member.role !== 'substitute',
            ).length;
            const eligible =
              tournament.participant_type === 'solo' ||
              (starters >= (tournament.team_min_starters ?? 0) &&
                starters <= (tournament.team_max_starters ?? starters));
            const memberNames = await Promise.all(
              members.map(async (member) => {
                try {
                  return (await getUser(accessToken, member.user_id)).username;
                } catch {
                  return member.user_id;
                }
              }),
            );
            return { team, members, memberNames, starters, eligible };
          }),
        )
      ).filter((option) => option !== null);
      return {
        tournament,
        participants,
        allParticipants,
        teams,
        teamOptions,
        names,
        gameName,
        loadedAt: Date.now(),
        registeredTeamMembers,
        referencedTeams: referencedTeams.filter(
          (team): team is TournamentTeam => team !== null,
        ),
        access,
      };
    },
    [participantId, tournamentId, teamPage, user?.id, user?.role],
  );
  const { data, loading, refreshing, error, reload } = useGameResource(
    load,
    tournamentErrorKey,
  );

  async function mutate(operation: () => Promise<unknown>, success?: string) {
    if (busy) return;
    setBusy(true);
    setMessage('');
    try {
      await operation();
      await reload();
      setSuccess(false);
      if (success) {
        setSuccess(true);
        setMessage(success);
      }
    } catch (caught) {
      setMessage(tournamentErrorKey(caught));
      setSuccess(false);
      await reload();
    } finally {
      setBusy(false);
    }
  }

  function withdraw(participant: TournamentParticipant) {
    if (!token) return;
    Alert.alert(
      t('tournaments.confirmTitle'),
      t(
        participant.user_id === user?.id
          ? 'tournaments.confirmSelfWithdrawal'
          : 'tournaments.confirmWithdrawal',
      ),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('common.confirm'),
          style: 'destructive',
          onPress: () =>
            void mutate(() =>
              data?.tournament.status === 'draft' ||
              data?.tournament.status === 'registration'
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

  if (!data || (!source && error))
    return (
      <ScreenState
        loading={loading}
        error={Boolean(error)}
        message={t(error || 'tournaments.loading')}
        onRetry={error ? () => void reload() : undefined}
      />
    );
  const { tournament, participants, teams, names } = data;
  const canManage =
    !source && (data.access?.can_manage ?? user?.role === 'admin');
  const teamById = new Map(
    [...teams, ...data.referencedTeams].map((team) => [team.id, team]),
  );
  const ownedTeamIds = new Set(
    [...teams, ...data.referencedTeams]
      .filter((team) => team.owner_id === user?.id)
      .map((team) => team.id),
  );
  const hasRegistration = data.allParticipants.some(
    (participant) =>
      participant.status !== 'withdrawn' &&
      (participant.user_id === user?.id ||
        (participant.tournament_team_id
          ? ownedTeamIds.has(participant.tournament_team_id) ||
            data.registeredTeamMembers[participant.tournament_team_id]?.some(
              (member) => member.user_id === user?.id,
            )
          : false)),
  );
  const registrationOpen =
    !tournament.registration_open_at ||
    data.loadedAt >= Date.parse(tournament.registration_open_at);
  const registrationActive =
    !tournament.registration_close_at ||
    data.loadedAt <= Date.parse(tournament.registration_close_at);
  const active = data.allParticipants.filter(isActive);
  const full = active.length >= tournament.max_participants;
  const isTeam = tournament.participant_type === 'team';
  const registrationOpenByDefault = !data.allParticipants.length;
  const ownedRegistration =
    !source &&
    isTeam &&
    !participantId &&
    data.allParticipants.find(
      (entry) =>
        entry.tournament_team_id &&
        ownedTeamIds.has(entry.tournament_team_id) &&
        entry.status !== 'withdrawn' &&
        entry.status !== 'disqualified' &&
        entry.status !== 'rejected',
    );
  const search = query.trim().toLocaleLowerCase();
  const results = participants
    .map((item, index) => {
      const team = item.tournament_team_id
        ? teamById.get(item.tournament_team_id)
        : undefined;
      const name = names[index] ?? team?.name ?? t('common.noData');
      return { participant: item, team, name };
    })
    .filter(({ participant: item, name, team }) => {
      if (participantId) return true;
      if (filter === 'registered' && !isActive(item)) return false;
      if (
        (filter === 'pending' || filter === 'waitlisted') &&
        item.status !== filter
      )
        return false;
      return (
        !search ||
        [name, team?.name, team?.tag].some((value) =>
          value?.toLocaleLowerCase().includes(search),
        )
      );
    });
  const currentPage = Math.min(
    page,
    Math.max(0, Math.ceil(results.length / PAGE_SIZE) - 1),
  );
  const registerable =
    !source &&
    tournament.status === 'registration' &&
    registrationOpen &&
    registrationActive &&
    !hasRegistration &&
    (!full || tournament.waiting_list_enabled);
  const missingRequiredResponse = tournament.registration_fields.some(
    (field) =>
      field.required &&
      (responses[field.key] === undefined || responses[field.key] === ''),
  );
  const checkInOpen =
    (!tournament.check_in_open_at ||
      data.loadedAt >= Date.parse(tournament.check_in_open_at)) &&
    (!tournament.check_in_close_at ||
      data.loadedAt <= Date.parse(tournament.check_in_close_at));

  return (
    <FlatList
      className="flex-1 bg-background"
      contentContainerClassName="gap-2.5 px-4 pt-4 pb-8"
      keyboardShouldPersistTaps="handled"
      data={results.slice(
        currentPage * PAGE_SIZE,
        (currentPage + 1) * PAGE_SIZE,
      )}
      keyExtractor={({ participant }) => participant.id}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => void reload(true)}
        />
      }
      ListHeaderComponent={
        <View>
          {message ? (
            <FormMessage success={success}>{t(message)}</FormMessage>
          ) : null}
          <View className="mb-3">
            <RosterSummary
              tournament={tournament}
              gameName={data.gameName}
              active={active}
            />
          </View>
          {error ? <FormMessage>{t(error)}</FormMessage> : null}
          {tournament.status === 'registration' &&
          tournament.check_in_open_at &&
          tournament.check_in_close_at ? (
            <Text variant="muted" className="mb-3">
              {t(
                checkInOpen
                  ? 'tournaments.registration.checkInAvailable'
                  : data.loadedAt < Date.parse(tournament.check_in_open_at)
                    ? 'tournaments.registration.checkInUpcoming'
                    : 'tournaments.registration.checkInClosed',
              )}
            </Text>
          ) : null}
          {tournament.status === 'registration' &&
          tournament.check_in_close_at ? (
            <Text variant="muted" className="mb-3">
              {t('tournaments.fields.checkInClose')}:{' '}
              {formatTournamentDate(
                tournament.check_in_close_at,
                i18n.language,
              )}
            </Text>
          ) : null}
          {tournament.status === 'registration' &&
          (!registrationOpen || !registrationActive) &&
          !hasRegistration ? (
            <Text className="mb-3" variant="muted">
              {t('tournaments.registration.unavailable')}
            </Text>
          ) : null}
          {ownedRegistration ? (
            <Button
              className="mb-3 rounded-xl"
              variant="secondary"
              disabled={busy}
              onPress={() => withdraw(ownedRegistration)}
            >
              <Icon icon={UserMinus01Icon} tone="primary" />
              <Text className="text-primary-text">
                {t('tournaments.roster.leave')}
              </Text>
            </Button>
          ) : null}
          {registerable && !registrationOpenByDefault ? (
            <Button
              className="mb-3 rounded-xl"
              accessibilityState={{ expanded: showRegistration }}
              onPress={() => setShowRegistration(!showRegistration)}
            >
              <Icon icon={UserAdd01Icon} tone="primary-foreground" />
              <Text>
                {t(
                  isTeam
                    ? 'tournaments.roster.join'
                    : 'tournaments.registration.soloTitle',
                )}
              </Text>
            </Button>
          ) : null}
          {registerable && (registrationOpenByDefault || showRegistration) ? (
            <Card className="mb-4">
              <CardContent className="gap-3 pt-5">
                {registrationOpenByDefault ? (
                  <Text className="text-lg font-semibold">
                    {t(
                      tournament.participant_type === 'team'
                        ? 'tournaments.registration.teamTitle'
                        : 'tournaments.registration.soloTitle',
                    )}
                  </Text>
                ) : null}
                <Text variant="muted">
                  {t(
                    tournament.participant_type === 'team'
                      ? 'tournaments.registration.teamHelp'
                      : 'tournaments.registration.soloHelp',
                  )}
                </Text>
                {tournament.participant_type === 'team' ||
                data.teamOptions.length ? (
                  <TournamentTeamSelect
                    teams={data.teamOptions.map((option) => option.team)}
                    selectedId={selectedTeam}
                    onSelect={setSelectedTeam}
                    page={teamPage}
                    hasNext={teams.length === PAGE_SIZE}
                    onPageChange={setTeamPage}
                    allowNoTeam={tournament.participant_type === 'solo'}
                    disabledIds={
                      new Set(
                        data.teamOptions
                          .filter((option) => !option.eligible)
                          .map((option) => option.team.id),
                      )
                    }
                    descriptions={Object.fromEntries(
                      data.teamOptions.map((option) => [
                        option.team.id,
                        `${t('tournaments.registration.teamSummary', {
                          starters: option.starters,
                          required: `${tournament.team_min_starters ?? 0}–${tournament.team_max_starters ?? option.starters}`,
                          members: option.members.length,
                        })}\n${t('tournaments.registration.teamMembers', {
                          names: (option.memberNames ?? []).join(', '),
                        })}`,
                      ]),
                    )}
                  />
                ) : null}
                {tournament.participant_type === 'team' ? (
                  <Button
                    variant="outline"
                    onPress={() =>
                      router.push({
                        pathname:
                          '/(authenticated)/tournaments/[tournamentId]/teams',
                        params: { tournamentId },
                      })
                    }
                  >
                    <Text>{t('teams.tournamentTeams')}</Text>
                  </Button>
                ) : null}
                {tournament.participant_type === 'team' &&
                !data.teamOptions.some((option) => option.eligible) ? (
                  <FormMessage>
                    {t('tournaments.registration.noEligibleTeam')}
                  </FormMessage>
                ) : null}
                {tournament.participant_type === 'solo' ? (
                  <Text variant="muted">
                    {selectedTeam
                      ? t('tournaments.registration.soloWithTeam')
                      : t('tournaments.registration.soloWithoutTeam')}
                  </Text>
                ) : null}
                {tournament.registration_fields.length ? (
                  <RegistrationFields
                    fields={tournament.registration_fields}
                    values={responses}
                    onChange={setResponses}
                  />
                ) : null}
                <Button
                  disabled={
                    busy ||
                    missingRequiredResponse ||
                    (tournament.participant_type === 'team' &&
                      (!selectedTeam ||
                        !data.teamOptions.some(
                          (option) =>
                            option.team.id === selectedTeam && option.eligible,
                        )))
                  }
                  onPress={() =>
                    token &&
                    void mutate(
                      () =>
                        registerParticipant(
                          token,
                          tournamentId,
                          selectedTeam ?? undefined,
                          responses,
                        ),
                      'tournaments.registration.success',
                    )
                  }
                >
                  <Text>
                    {t(
                      tournament.participant_type === 'team'
                        ? 'tournaments.registerTeam'
                        : 'tournaments.register',
                    )}
                  </Text>
                </Button>
              </CardContent>
            </Card>
          ) : null}
          {!participantId ? (
            <RosterSearch
              team={isTeam}
              query={query}
              filter={filter}
              onChange={(value, next) => {
                setQuery(value);
                setFilter(next);
                setPage(0);
                setExpandedId(null);
              }}
            />
          ) : null}
        </View>
      }
      ListEmptyComponent={
        <ScreenState
          message={t(
            search || filter !== 'all'
              ? 'tournaments.roster.empty'
              : 'tournaments.emptyParticipants',
          )}
        />
      }
      renderItem={({ item: { participant: item, team, name } }) => {
        const actor =
          !source &&
          (canManage ||
            item.user_id === user?.id ||
            (item.user_id === null && team?.owner_id === user?.id));
        const expanded =
          expandedId === undefined
            ? Boolean(participantId || (actor && participants.length === 1))
            : expandedId === item.id;
        return (
          <Card className="gap-0 rounded-2xl py-0">
            <ParticipantRow
              participant={item}
              name={name}
              team={team}
              members={team ? data.registeredTeamMembers[team.id] : undefined}
              expanded={expanded}
              onToggle={() => setExpandedId(expanded ? null : item.id)}
            />
            {expanded ? (
              <CardContent className="gap-3 px-3 pb-3">
                {item.status === 'waitlisted' ? (
                  <Text variant="muted">
                    {t('tournaments.registration.waitingPosition', {
                      position:
                        data.allParticipants
                          .filter((entry) => entry.status === 'waitlisted')
                          .findIndex((entry) => entry.id === item.id) + 1,
                    })}
                  </Text>
                ) : null}
                {tournament.registration_fields
                  .filter((field) => item.responses[field.key] !== undefined)
                  .map((field) => (
                    <Text key={field.key} variant="muted">
                      {field.label}:{' '}
                      {typeof item.responses[field.key] === 'boolean'
                        ? t(`common.${String(item.responses[field.key])}`)
                        : typeof item.responses[field.key] === 'number'
                          ? Number(item.responses[field.key]).toLocaleString(
                              i18n.language,
                            )
                          : String(item.responses[field.key])}
                    </Text>
                  ))}
                {canManage && item.status === 'pending' ? (
                  <View className="flex-row gap-2">
                    <Button
                      className="flex-1"
                      size="sm"
                      disabled={busy}
                      onPress={() =>
                        token &&
                        void mutate(() =>
                          approveParticipant(token, tournamentId, item.id),
                        )
                      }
                    >
                      <Text>{t('tournaments.registration.approve')}</Text>
                    </Button>
                    <Button
                      className="flex-1"
                      size="sm"
                      variant="destructive"
                      disabled={busy}
                      onPress={() =>
                        token &&
                        void mutate(() =>
                          rejectParticipant(token, tournamentId, item.id),
                        )
                      }
                    >
                      <Text>{t('tournaments.registration.reject')}</Text>
                    </Button>
                  </View>
                ) : null}
                {canManage && item.status === 'waitlisted' ? (
                  <Button
                    size="sm"
                    variant="destructive"
                    disabled={busy}
                    onPress={() =>
                      token &&
                      void mutate(() =>
                        rejectParticipant(token, tournamentId, item.id),
                      )
                    }
                  >
                    <Text>{t('tournaments.registration.reject')}</Text>
                  </Button>
                ) : null}
                {actor &&
                item.status === 'registered' &&
                checkInOpen &&
                tournament.status === 'registration' ? (
                  <Button
                    size="sm"
                    disabled={busy}
                    onPress={() =>
                      token &&
                      void mutate(
                        () => checkInParticipant(token, tournamentId, item.id),
                        'tournaments.registration.checkedIn',
                      )
                    }
                  >
                    <Text>{t('tournaments.checkIn')}</Text>
                  </Button>
                ) : null}
                {actor &&
                (!ownedRegistration || ownedRegistration.id !== item.id) &&
                item.status !== 'withdrawn' &&
                item.status !== 'disqualified' ? (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onPress={() => withdraw(item)}
                  >
                    <Text className="text-destructive">
                      {t(
                        item.user_id === user?.id
                          ? 'tournaments.withdraw'
                          : 'tournaments.removeParticipant',
                      )}
                    </Text>
                  </Button>
                ) : null}
                {canManage ? (
                  <View className="flex-row flex-wrap gap-2">
                    {(
                      [
                        'registered',
                        'checked_in',
                        'disqualified',
                        'withdrawn',
                      ] as ParticipantStatus[]
                    )
                      .filter((status) => status !== item.status)
                      .map((status) => (
                        <Button
                          key={status}
                          size="sm"
                          variant="secondary"
                          disabled={busy}
                          onPress={() =>
                            token &&
                            void mutate(() =>
                              updateParticipantStatus(
                                token,
                                tournamentId,
                                item.id,
                                status,
                              ),
                            )
                          }
                        >
                          <Text>
                            {t(`tournaments.participantStatus.${status}`)}
                          </Text>
                        </Button>
                      ))}
                  </View>
                ) : null}
              </CardContent>
            ) : null}
          </Card>
        );
      }}
      ListFooterComponent={
        <View>
          {!participantId && results.length > PAGE_SIZE ? (
            <View className="flex-row items-center justify-between border-t border-border py-4">
              <Button
                size="sm"
                variant="outline"
                disabled={currentPage === 0}
                onPress={() => setPage(currentPage - 1)}
              >
                <Text>{t('users.previous')}</Text>
              </Button>
              <Text variant="muted">
                {t('users.page', { page: currentPage + 1 })}
              </Text>
              <Button
                size="sm"
                variant="outline"
                disabled={(currentPage + 1) * PAGE_SIZE >= results.length}
                onPress={() => setPage(currentPage + 1)}
              >
                <Text>{t('users.next')}</Text>
              </Button>
            </View>
          ) : null}
          {canManage && tournament.status === 'registration' ? (
            <View className="gap-2 pb-4">
              <Button
                className="flex-1"
                variant="outline"
                disabled={busy}
                onPress={() =>
                  token &&
                  void mutate(() => promoteWaitingList(token, tournamentId))
                }
              >
                <Text>{t('tournaments.registration.promote')}</Text>
              </Button>
              <Button
                className="flex-1"
                variant="outline"
                disabled={busy}
                onPress={() =>
                  token && void mutate(() => closeCheckIn(token, tournamentId))
                }
              >
                <Text>{t('tournaments.registration.closeCheckIn')}</Text>
              </Button>
            </View>
          ) : null}
        </View>
      }
    />
  );
}

function RegistrationFields({
  fields,
  values,
  onChange,
}: {
  fields: RegistrationField[];
  values: Record<string, string | number | boolean>;
  onChange: React.Dispatch<
    React.SetStateAction<Record<string, string | number | boolean>>
  >;
}) {
  const { t } = useTranslation();
  const setValue = (key: string, value: string | number | boolean) =>
    onChange((current) => ({ ...current, [key]: value }));

  return (
    <View className="gap-3">
      {fields.map((field) => (
        <View key={field.key} className="gap-1">
          <Text className="font-medium">
            {field.label}
            {field.required ? ' *' : ''}
          </Text>
          {field.field_type === 'select' || field.field_type === 'boolean' ? (
            <View className="flex-row flex-wrap gap-2">
              {(field.field_type === 'boolean'
                ? ['true', 'false']
                : field.options
              ).map((option) => (
                <Button
                  key={option}
                  size="sm"
                  variant={
                    String(values[field.key]) === option ? 'default' : 'outline'
                  }
                  onPress={() =>
                    setValue(
                      field.key,
                      field.field_type === 'boolean'
                        ? option === 'true'
                        : option,
                    )
                  }
                >
                  <Text>
                    {field.field_type === 'boolean'
                      ? t(`common.${option}`)
                      : option}
                  </Text>
                </Button>
              ))}
            </View>
          ) : (
            <Input
              accessibilityLabel={field.label}
              keyboardType={
                field.field_type === 'number' ? 'numeric' : 'default'
              }
              value={
                values[field.key] === undefined ? '' : String(values[field.key])
              }
              onChangeText={(value) =>
                setValue(
                  field.key,
                  field.field_type === 'number' && value.trim() !== ''
                    ? Number(value)
                    : value,
                )
              }
            />
          )}
        </View>
      ))}
    </View>
  );
}
