import {
  enter,
  press,
  setupTournamentScreen,
} from './fixtures/tournament-screen';
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Alert } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useAuth } from '../src/features/auth/session';
import * as teams from '../src/features/teams/api';
import * as api from '../src/features/tournaments/api';
import type { TournamentParticipant } from '../src/features/tournaments/types';
import { useTournamentAccess } from '@/features/tournaments/use-tournament-access';
import { getUser } from '../src/features/users/api';
import { ApiError } from '../src/lib/api';
import i18n from '../src/i18n';
import TournamentParticipantsScreen from '../src/screens/tournaments/TournamentParticipantsScreen';
import TournamentDetailsScreen from '../src/screens/tournaments/TournamentDetailsScreen';
import { id, session, tournament } from './fixtures/tournament';

jest.mock('@/components/matches/MatchBracket', () => ({
  MatchBracket: () => null,
}));
jest.mock('../src/features/teams/api');

const team = {
  id: 'blue',
  tournament_id: id,
  owner_id: id,
  team_id: null,
  tag: 'BL',
  name: 'Blue',
  picture_url: null,
  created_at: '',
};
const participant: TournamentParticipant = {
  id: 'p1',
  tournament_id: id,
  user_id: id,
  tournament_team_id: null,
  status: 'registered',
  registered_at: '',
  responses: {},
};

beforeEach(async () => {
  await setupTournamentScreen();
  jest
    .mocked(api.getTournament)
    .mockResolvedValue({ ...tournament, owner_id: id, status: 'registration' });
  jest.mocked(api.listParticipants).mockResolvedValue([]);
  jest.mocked(teams.listTournamentTeams).mockResolvedValue([]);
  jest.mocked(teams.getTournamentTeam).mockResolvedValue(team);
  jest
    .mocked(teams.listTournamentTeamMembers)
    .mockResolvedValue([{ user_id: id, role: 'owner' }]);
});

afterEach(() => jest.restoreAllMocks());

it('registers an eligible owned team with typed answers to the registration form', async () => {
  jest.mocked(useAuth).mockReturnValue(session);
  jest.mocked(api.getTournament).mockResolvedValue({
    ...tournament,
    status: 'registration',
    participant_type: 'team',
    team_min_starters: 1,
    team_max_starters: 2,
    registration_fields: [
      {
        key: 'city',
        label: 'Home city',
        field_type: 'text',
        required: true,
        options: [],
      },
      {
        key: 'rating',
        label: 'Rating',
        field_type: 'number',
        required: true,
        options: [],
      },
      {
        key: 'category',
        label: 'Division',
        field_type: 'select',
        required: true,
        options: ['Gold', 'Silver'],
      },
      {
        key: 'reserve',
        label: 'Reserve',
        field_type: 'boolean',
        required: true,
        options: [],
      },
    ],
  });
  jest
    .mocked(teams.listTournamentTeams)
    .mockResolvedValue([
      team,
      { ...team, id: 'foreign', owner_id: 'other', name: 'Red' },
    ]);
  await render(<TournamentParticipantsScreen />);
  const submit = () => screen.getByRole('button', { name: 'Register a team' });
  await screen.findByLabelText(i18n.t('tournaments.selectTeam'));
  expect(submit()).toBeDisabled();
  await fireEvent.press(
    screen.getByLabelText(i18n.t('tournaments.selectTeam')),
  );
  expect(await screen.findByText('Blue')).toBeTruthy();
  expect(screen.queryByText('Red')).toBeNull();
  await enter(i18n.t('tournaments.searchTeams'), 'blu');
  await press('Blue');
  await enter('Home city', 'Lyon');
  await enter('Rating', '7');
  await press('Silver');
  await press('No');
  await fireEvent.press(submit());
  expect(api.registerParticipant).toHaveBeenCalledWith('token', id, 'blue', {
    city: 'Lyon',
    rating: 7,
    category: 'Silver',
    reserve: false,
  });
  expect(
    await screen.findByText(i18n.t('tournaments.registration.success')),
  ).toBeTruthy();
});

it('lets the owner moderate a pending participant and settle the waiting list', async () => {
  const entrant = {
    ...participant,
    user_id: 'entrant',
    status: 'pending' as const,
  };
  jest.mocked(api.listParticipants).mockResolvedValue([entrant]);
  jest.mocked(getUser).mockResolvedValue({ ...session.user, username: 'Ada' });
  jest
    .mocked(api.approveParticipant)
    .mockRejectedValueOnce(new Error('offline'));
  await render(<TournamentParticipantsScreen />);
  expect(await screen.findByText('Ada')).toBeTruthy();
  await press('Approve');
  expect(await screen.findByText(i18n.t('errors.network'))).toBeTruthy();
  await press('Approve');
  expect(api.approveParticipant).toHaveBeenCalledWith('token', id, entrant.id);
  await press('Reject');
  expect(api.rejectParticipant).toHaveBeenCalledWith('token', id, entrant.id);
  await press(i18n.t('tournaments.participantStatus.disqualified'));
  expect(api.updateParticipantStatus).toHaveBeenCalledWith(
    'token',
    id,
    entrant.id,
    'disqualified',
  );
  await press('Promote waiting list');
  expect(api.promoteWaitingList).toHaveBeenCalledWith('token', id);
  await press('Close check-in');
  expect(api.closeCheckIn).toHaveBeenCalledWith('token', id);
});

it('loads the selected waiting-list entry with its referenced team and shows its position', async () => {
  jest
    .mocked(useLocalSearchParams)
    .mockReturnValue({ tournamentId: id, participantId: participant.id });
  jest.mocked(api.listParticipants).mockResolvedValue([
    {
      ...participant,
      id: 'other',
      display_name: 'Other player',
      status: 'waitlisted',
    },
    {
      ...participant,
      user_id: null,
      tournament_team_id: team.id,
      status: 'waitlisted',
    },
  ]);
  await render(<TournamentParticipantsScreen />);
  expect(await screen.findByText('Blue')).toBeTruthy();
  expect(screen.getByText('Waiting-list position: 2')).toBeTruthy();
  expect(screen.queryByText('Other player')).toBeNull();
  expect(screen.queryByText('Next')).toBeNull();
  await press('Reject');
  expect(api.rejectParticipant).toHaveBeenCalledWith(
    'token',
    id,
    participant.id,
  );
});

async function confirmAction(label: string) {
  const buttons = jest.mocked(Alert.alert).mock.lastCall?.[2];
  const button = buttons?.find((item) => item.text === label);
  expect(button).toBeDefined();
  await act(async () => {
    await button!.onPress!();
  });
}

it.each(['registration', 'ongoing'] as const)(
  'withdraws a participant through the correct API during %s',
  async (status) => {
    jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    jest.mocked(api.getTournament).mockResolvedValue({ ...tournament, status });
    jest.mocked(api.listParticipants).mockResolvedValue([participant]);
    await render(<TournamentParticipantsScreen />);
    await press('Withdraw');
    expect(api.updateParticipantStatus).not.toHaveBeenCalled();
    expect(api.removeParticipant).not.toHaveBeenCalled();
    await confirmAction('Confirm');
    if (status === 'registration')
      expect(api.removeParticipant).toHaveBeenCalledWith(
        'token',
        id,
        participant.id,
      );
    else
      expect(api.updateParticipantStatus).toHaveBeenCalledWith(
        'token',
        id,
        participant.id,
        'withdrawn',
      );
  },
);

it('links the owner to tournament sections and requires confirmation for lifecycle and deletion', async () => {
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  jest
    .mocked(api.listParticipants)
    .mockResolvedValue([
      { ...participant, user_id: null, tournament_team_id: team.id },
    ]);
  jest
    .mocked(api.setTournamentStatus)
    .mockRejectedValueOnce(new ApiError(400, 'Invalid transition'));
  await render(<TournamentDetailsScreen />);
  expect(await screen.findByText('Chess')).toBeTruthy();
  await press(i18n.t('tournaments.detailsSections.administration'));
  for (const [label, section] of [
    ['tournaments.edit', 'edit'],
    ['tournaments.scoring', 'scoring'],
    ['tournaments.manageParticipants', 'participants'],
    ['teams.tournamentTeams', 'teams'],
    ['tournaments.management.title', 'management'],
    ['predictions.pickem', 'pickem'],
    ['spectators.myRank', 'leaderboard'],
  ]) {
    await press(i18n.t(label));
    expect(router.push).toHaveBeenLastCalledWith({
      pathname: '/(authenticated)/tournaments/[tournamentId]/' + section,
      params: { tournamentId: id },
    });
  }
  jest.mocked(api.getPlayerRanking).mockResolvedValue([]);
  jest.mocked(api.getTeamRanking).mockResolvedValue([]);
  await press(i18n.t('navigation.ranking'));
  expect(
    await screen.findByText(i18n.t('tournaments.individualRanking')),
  ).toBeOnTheScreen();
  await press(i18n.t('navigation.overview'));
  await press(i18n.t('tournaments.detailsSections.administration'));
  await press(i18n.t('invitations.inviteParticipants'));
  expect(router.push).toHaveBeenLastCalledWith({
    pathname: '/(authenticated)/invitations/create',
    params: { type: 'tournament', resourceId: id },
  });
  await press('Check in');
  expect(api.checkInParticipant).toHaveBeenCalledWith(
    'token',
    id,
    participant.id,
  );
  await press('Withdraw');
  await confirmAction('Withdraw');
  expect(api.removeParticipant).toHaveBeenCalledWith(
    'token',
    id,
    participant.id,
  );
  await press('Start tournament');
  expect(api.setTournamentStatus).not.toHaveBeenCalled();
  await confirmAction('Start tournament');
  expect(
    await screen.findByText(i18n.t('tournaments.errors.startRequirements')),
  ).toBeTruthy();
  await press('Start tournament');
  await confirmAction('Start tournament');
  expect(api.setTournamentStatus).toHaveBeenCalledWith('token', id, 'ongoing');
  await press('Delete');
  expect(api.deleteTournament).not.toHaveBeenCalled();
  await confirmAction('Delete');
  expect(api.deleteTournament).toHaveBeenCalledWith('token', id);
  expect(router.replace).toHaveBeenCalledWith(
    '/(authenticated)/(tabs)/tournaments',
  );
});

it.each([
  ['owner', true, true],
  ['admin', true, true],
  ['referee', false, true],
  ['visitor', false, false],
] as const)(
  'grants the proper tournament permissions for %s',
  async (role, canManage, canReferee) => {
    jest.mocked(useAuth).mockReturnValue(session);
    jest.mocked(api.getTournamentAccess).mockResolvedValue({
      role: role === 'visitor' ? null : role,
      global_admin: false,
      can_manage: canManage,
      can_referee: canReferee,
      can_assign_roles: role === 'owner',
      can_duplicate: false,
    });
    const { result } = await renderHook(() => useTournamentAccess(id));
    await waitFor(() =>
      expect(api.getTournamentAccess).toHaveBeenCalledWith(
        session.token,
        id,
        false,
      ),
    );
    expect(result.current).toEqual({
      role: role === 'visitor' ? null : role,
      canManage,
      canReferee,
    });
  },
);
it('pages through a solo roster after retrying an outage even when optional team and user profiles are unavailable', async () => {
  jest.mocked(useAuth).mockReturnValue(session);
  const roster = Array.from({ length: 21 }, (_, n) => ({
    ...participant,
    id: 'p' + n,
    user_id: 'user' + n,
    display_name: n === 1 ? undefined : 'Entrant ' + (n + 1),
    tournament_team_id: n === 1 ? 'unknown-team' : null,
  }));
  jest.mocked(api.getTournament).mockRejectedValueOnce(new Error('offline'));
  jest.mocked(api.listParticipants).mockResolvedValue(roster);
  jest.mocked(api.listTournamentRoles).mockRejectedValue(new Error('no roles'));
  jest
    .mocked(teams.listTournamentTeams)
    .mockResolvedValue([team, { ...team, id: 'other' }]);
  jest
    .mocked(teams.getTournamentTeam)
    .mockRejectedValue(new Error('unavailable'));
  jest
    .mocked(teams.listTournamentTeamMembers)
    .mockImplementation(async (_token, teamId) => {
      if (teamId === 'other') throw new Error('unavailable');
      return [{ user_id: 'other-user', role: 'owner' }];
    });
  jest.mocked(getUser).mockRejectedValue(new Error('unavailable'));
  await render(<TournamentParticipantsScreen />);
  await press(i18n.t('common.retry'));
  expect(await screen.findByText('Entrant 1')).toBeOnTheScreen();
  expect(screen.queryByText('Entrant 21')).toBeNull();
  await press(i18n.t('users.next'));
  expect(await screen.findByText('Entrant 21')).toBeOnTheScreen();
  await press(i18n.t('users.previous'));
  expect(await screen.findByText('Entrant 1')).toBeOnTheScreen();
});

it('reads the viewer team role from the overview page without fetching rosters', async () => {
  jest.mocked(useAuth).mockReturnValue(session);
  jest.mocked(api.getTournamentAccess).mockResolvedValue({
    role: null,
    global_admin: false,
    can_manage: false,
    can_referee: false,
    can_assign_roles: false,
    can_duplicate: false,
  });
  jest.mocked(api.listParticipants).mockResolvedValue([
    {
      ...participant,
      user_id: null,
      tournament_team_id: team.id,
      viewer_team_role: 'member',
    },
  ]);
  await render(<TournamentDetailsScreen />);
  expect(await screen.findByText('View my registration')).toBeOnTheScreen();
  expect(screen.queryByText('Withdraw')).toBeNull();
  expect(teams.getTournamentTeam).not.toHaveBeenCalled();
  expect(teams.listTournamentTeamMembers).not.toHaveBeenCalled();
});

it('searches names across pages and keeps the total independent of the search', async () => {
  jest.mocked(useAuth).mockReturnValue(session);
  jest.mocked(api.getTournament).mockResolvedValue({
    ...tournament,
    status: 'ongoing',
    max_participants: 21,
  });
  const roster = Array.from({ length: 21 }, (_, n) => ({
    ...participant,
    id: 'p' + n,
    user_id: 'user' + n,
    registered_at: '2026-12-10T12:00:00Z',
  }));
  jest.mocked(api.listParticipants).mockResolvedValue(roster);
  jest.mocked(api.listPublicParticipants).mockResolvedValue(
    roster.map((row, index) => ({
      id: row.id,
      status: row.status,
      kind: 'player',
      name: index === 20 ? 'Nova' : 'Player ' + index,
      team: null,
    })),
  );
  await render(<TournamentParticipantsScreen />);
  expect(await screen.findByText('21 / 21 players')).toBeOnTheScreen();
  expect(screen.getByText('Full')).toBeOnTheScreen();
  expect(screen.queryByText('Nova')).toBeNull();
  await enter('Search for a player', '  nOvA ');
  await press('Nova');
  expect(await screen.findByText(/Registered · 10 Dec/)).toBeOnTheScreen();
  expect(screen.getByText('21 / 21 players')).toBeOnTheScreen();
  expect(screen.queryByText('Next')).toBeNull();
  expect(screen.queryByText('Remove')).toBeNull();
  await enter('Search for a player', 'missing');
  expect(screen.getByText('No participants found.')).toBeOnTheScreen();
  expect(api.listParticipants).toHaveBeenCalledTimes(1);
  expect(getUser).not.toHaveBeenCalled();
});

it('filters teams by status, expands rosters, and preserves the waiting-list position', async () => {
  jest.mocked(useAuth).mockReturnValue(session);
  jest.mocked(api.getTournament).mockResolvedValue({
    ...tournament,
    status: 'registration',
    participant_type: 'team',
    waiting_list_enabled: true,
  });
  const roster = (
    ['registered', 'checked_in', 'pending', 'waitlisted', 'waitlisted'] as const
  ).map((status, n) => ({
    ...participant,
    id: 'p' + n,
    user_id: null,
    tournament_team_id: 'team' + n,
    status,
  }));
  jest.mocked(api.listParticipants).mockResolvedValue(roster);
  jest.mocked(teams.listTournamentTeams).mockResolvedValue(
    roster.map((entry, index) => ({
      ...team,
      id: entry.tournament_team_id,
      owner_id: 'other',
      tag: 'TEAM' + index,
      name: ['Blue Shift', 'Volt', 'Pulse', 'Solar', 'Frost'][index],
    })),
  );
  jest.mocked(teams.listTournamentTeamMembers).mockResolvedValue([
    { user_id: 'lina', role: 'owner' },
    { user_id: 'sol', role: 'substitute' },
  ]);
  jest.mocked(getUser).mockImplementation(async (_token, userId) => ({
    ...session.user,
    username: userId === 'lina' ? 'Lina' : 'Sol',
  }));
  await render(<TournamentParticipantsScreen />);
  expect(await screen.findByText('2 / 32 teams')).toBeOnTheScreen();
  expect(screen.getAllByText('1 starter · 1 substitute')).toHaveLength(5);
  await press('Register my team');
  expect(
    await screen.findByLabelText(i18n.t('tournaments.selectTeam')),
  ).toBeOnTheScreen();
  await press('Register my team');
  await fireEvent.press(screen.getByRole('button', { name: 'Registered' }));
  expect(screen.getByText('Blue Shift')).toBeOnTheScreen();
  expect(screen.getByText('Volt')).toBeOnTheScreen();
  expect(screen.queryByText('Frost')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Pending' }));
  expect(screen.getByText('Pulse')).toBeOnTheScreen();
  expect(screen.queryByText('Approve')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Waiting list' }));
  expect(screen.getByText('Solar')).toBeOnTheScreen();
  await enter('Search for a team', 'fros');
  expect(screen.queryByText('Solar')).toBeNull();
  await press('Frost');
  expect(await screen.findByText(/Lina, Sol/)).toBeOnTheScreen();
  expect(screen.getByText('Waiting-list position: 2')).toBeOnTheScreen();
  expect(screen.queryByText('Reject')).toBeNull();
  await press('Frost');
  expect(screen.queryByText(/Lina, Sol/)).toBeNull();
  expect(teams.listTournamentTeamMembers).toHaveBeenCalledTimes(5);
});

it('requires confirmation before withdrawing the viewer’s team from the roster', async () => {
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  jest.mocked(useAuth).mockReturnValue(session);
  jest.mocked(api.getTournament).mockResolvedValue({
    ...tournament,
    status: 'registration',
    participant_type: 'team',
  });
  jest
    .mocked(api.listParticipants)
    .mockResolvedValue([
      { ...participant, user_id: null, tournament_team_id: team.id },
    ]);
  jest.mocked(teams.listTournamentTeams).mockResolvedValue([team]);
  await render(<TournamentParticipantsScreen />);
  await press('Withdraw my team');
  expect(api.removeParticipant).not.toHaveBeenCalled();
  await confirmAction('Confirm');
  expect(api.removeParticipant).toHaveBeenCalledWith(
    'token',
    id,
    participant.id,
  );
});
