import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Alert } from 'react-native';
import { id, session, tournament } from './fixtures/tournament';
import { router } from 'expo-router';
import TournamentsScreen from '../src/screens/tournaments/TournamentsScreen';
import TournamentDetailsScreen from '../src/screens/tournaments/TournamentDetailsScreen';
import TournamentParticipantsScreen from '../src/screens/tournaments/TournamentParticipantsScreen';
import TournamentRankingScreen from '../src/screens/tournaments/TournamentRankingScreen';
import TournamentScoringScreen from '../src/screens/tournaments/TournamentScoringScreen';
import TournamentTransferScreen from '../src/screens/tournaments/TournamentTransferScreen';
import { useAuth } from '../src/features/auth/session';
import { useGameResource } from '../src/features/games/use-game-resource';
import * as tournamentApi from '../src/features/tournaments/api';
import { pickImportFile } from '../src/features/games/files';
import i18n from '../src/i18n';

jest.mock('@/components/matches/MatchBracket', () => ({
  MatchBracket: () => null,
}));
jest.mock('../src/features/auth/session', () => ({ useAuth: jest.fn() }));
jest.mock('../src/features/games/use-game-resource', () => ({
  useGameResource: jest.fn(),
}));
jest.mock('../src/features/tournaments/api');
jest.mock('../src/features/tournaments/files');
jest.mock('../src/features/games/files', () => ({
  pickImportFile: jest.fn(),
  GameFileError: class extends Error {},
  fileErrorKey: jest.fn(() => null),
}));
jest.mock('../src/components/teams/game-filter-select', () => ({
  GameFilterSelect: () => null,
}));
jest.mock('expo-router', () => ({
  useFocusEffect: jest.requireActual('react').useEffect,
  router: { push: jest.fn(), replace: jest.fn() },
  useLocalSearchParams: () => ({
    tournamentId: '22222222-2222-4222-8222-222222222222',
  }),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

beforeEach(async () => {
  jest.clearAllMocks();
  await i18n.changeLanguage('en');
  jest.mocked(useAuth).mockReturnValue(session);
  jest.mocked(useGameResource).mockReturnValue({
    data: {
      tournaments: [{ ...tournament, game_name: 'Counter-Strike' }],
    },
    loading: false,
    refreshing: false,
    error: '',
    reload: jest.fn(),
    setData: jest.fn(),
  });
});

it('shows a paginated catalog and navigates to the selected tournament', async () => {
  await render(<TournamentsScreen />);
  expect(screen.getByText('Counter-Strike')).toBeTruthy();
  expect(screen.getByText('Draft')).toBeTruthy();
  expect(screen.getByText('Solo')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Create tournament'));
  expect(router.push).toHaveBeenCalledWith(
    '/(authenticated)/tournaments/create',
  );
  fireEvent.press(screen.getByLabelText('Open Open'));
  expect(router.push).toHaveBeenCalledWith({
    pathname: '/(authenticated)/tournaments/[tournamentId]',
    params: { tournamentId: id },
  });
});

it('hides lifecycle and delete controls from regular users', async () => {
  jest.mocked(useGameResource).mockReturnValue({
    data: {
      tournament,
      gameName: 'Counter-Strike',
      participants: [],
      teamRegistrations: [],
      loadedAt: Date.now(),
    },
    loading: false,
    refreshing: false,
    error: '',
    reload: jest.fn(),
    setData: jest.fn(),
  });
  await render(<TournamentDetailsScreen />);
  expect(screen.queryByText('Tournament stages')).toBeNull();
  expect(
    screen.queryByText(i18n.t('tournaments.detailsSections.administration')),
  ).toBeNull();
  jest.mocked(useGameResource).mockReturnValueOnce({
    data: [],
    loading: false,
    refreshing: false,
    error: '',
    reload: jest.fn(),
    setData: jest.fn(),
  });
  await fireEvent.press(
    screen.getByText(i18n.t('navigation.tournamentStages')),
  );
  expect(screen.getByText(i18n.t('steps.empty'))).toBeOnTheScreen();
  await fireEvent.press(screen.getByText('Tournament stages'));
  expect(router.push).toHaveBeenCalledWith({
    pathname: '/(authenticated)/tournaments/[tournamentId]/steps',
    params: { tournamentId: id },
  });

  expect(screen.getByText('Participants')).toBeTruthy();
  expect(screen.queryByText('Move to Registration')).toBeNull();
  expect(screen.queryByText('Delete')).toBeNull();
});

it('shows a registered team member their enrollment without owner actions', async () => {
  const participant = {
    id,
    tournament_id: id,
    user_id: null,
    tournament_team_id: '44444444-4444-4444-8444-444444444444',
    status: 'registered' as const,
    registered_at: '',
    responses: {},
  };
  jest.mocked(useGameResource).mockReturnValue({
    data: {
      tournament: {
        ...tournament,
        status: 'registration',
        participant_type: 'team',
        team_min_starters: 2,
        team_max_starters: 2,
      },
      gameName: 'Counter-Strike',
      participants: [participant],
      teamRegistrations: [
        {
          team: {
            id: participant.tournament_team_id,
            tournament_id: id,
            team_id: null,
            name: 'Blue',
            tag: null,
            picture_url: null,
            owner_id: '55555555-5555-4555-8555-555555555555',
            created_at: '',
          },
          members: [{ user_id: id, role: 'member' }],
        },
      ],
      loadedAt: Date.now(),
    },
    loading: false,
    refreshing: false,
    error: '',
    reload: jest.fn(),
    setData: jest.fn(),
  });
  await render(<TournamentDetailsScreen />);
  expect(screen.getByText('1 / 32 · Team')).toBeOnTheScreen();
  await fireEvent.press(screen.getByText('Participants'));
  expect(router.push).toHaveBeenLastCalledWith({
    pathname: '/(authenticated)/tournaments/[tournamentId]/participants',
    params: { tournamentId: id },
  });
  expect(screen.getByText('View my registration')).toBeTruthy();
  fireEvent.press(screen.getByText('View my registration'));
  expect(router.push).toHaveBeenCalledWith({
    pathname: '/(authenticated)/tournaments/[tournamentId]/participants',
    params: { tournamentId: id, participantId: participant.id },
  });

  expect(screen.queryByText('Check in')).toBeNull();
  expect(screen.queryByText('Withdraw')).toBeNull();
});

it('localizes tournament status in French', async () => {
  await i18n.changeLanguage('fr');
  await render(<TournamentsScreen />);
  expect(screen.getByText('Brouillon')).toBeTruthy();
  expect(screen.getByText('Solo')).toBeTruthy();
});

it('shows backend ranks and points without calculating standings', async () => {
  jest.mocked(useGameResource).mockReturnValue({
    data: {
      tournament,
      players: [
        {
          rank: 2,
          participant_id: id,
          user_id: id,
          tournament_team_id: null,
          points: 7.5,
        },
      ],
      teams: [],
      names: ['alice'],
    },
    loading: false,
    refreshing: false,
    error: '',
    reload: jest.fn(),
    setData: jest.fn(),
  });
  await render(<TournamentRankingScreen />);
  expect(screen.getByText('#2 alice')).toBeTruthy();
  expect(screen.getByText('7.5 points')).toBeTruthy();
});

it('hides scoring actions when the tournament is locked', async () => {
  jest
    .mocked(useAuth)
    .mockReturnValue({ ...session, user: { ...session.user, role: 'admin' } });
  jest.mocked(useGameResource).mockReturnValue({
    data: {
      tournament: { ...tournament, status: 'ongoing' },
      rules: [
        { id, stat_id: id, mode: 'linear', coefficient: 2, points_table: null },
      ],
      stats: [{ id, name: 'Kills' }],
    },
    loading: false,
    refreshing: false,
    error: '',
    reload: jest.fn(),
    setData: jest.fn(),
  });
  await render(<TournamentScoringScreen />);
  expect(screen.getByText('Kills')).toBeTruthy();
  expect(screen.queryByText('Add rule')).toBeNull();
});

it('checks in the signed-in participant through the API', async () => {
  const participant = {
    id,
    tournament_id: id,
    user_id: id,
    tournament_team_id: null,
    status: 'registered' as const,
    registered_at: '',
    responses: {},
  };
  jest.mocked(tournamentApi.checkInParticipant).mockResolvedValue(participant);
  jest.mocked(useGameResource).mockReturnValue({
    data: {
      tournament: { ...tournament, status: 'registration' },
      participants: [participant],
      allParticipants: [participant],
      teams: [],
      teamOptions: [],
      referencedTeams: [],
      names: ['alice'],
      loadedAt: Date.now(),
    },
    loading: false,
    refreshing: false,
    error: '',
    reload: jest.fn(),
    setData: jest.fn(),
  });
  await render(<TournamentParticipantsScreen />);
  await act(async () => {
    fireEvent.press(screen.getByText('Check in'));
  });
  await waitFor(() =>
    expect(tournamentApi.checkInParticipant).toHaveBeenCalledWith(
      'token',
      id,
      id,
    ),
  );
});

it.each([
  ['other-user', 'Retirer'],
  [id, 'Se retirer'],
])(
  'uses readable response labels and the correct removal action for %s',
  async (userId, action) => {
    await i18n.changeLanguage('fr');
    jest.mocked(useAuth).mockReturnValue({
      ...session,
      user: { ...session.user, role: 'admin' },
    });
    const participant = {
      id,
      user_id: userId,
      tournament_team_id: null,
      status: 'registered',
      responses: { ingame_name: 'Alice', accepted: false },
    };
    jest.mocked(useGameResource).mockReturnValue({
      data: {
        tournament: {
          ...tournament,
          status: 'registration',
          registration_fields: [
            {
              key: 'ingame_name',
              label: 'Pseudo en jeu',
              field_type: 'text',
              required: true,
              options: [],
            },
            {
              key: 'accepted',
              label: 'Accord',
              field_type: 'boolean',
              required: false,
              options: [],
            },
          ],
        },
        participants: [participant],
        allParticipants: [participant],
        teams: [],
        teamOptions: [],
        referencedTeams: [],
        names: ['Alice'],
        loadedAt: Date.now(),
      },
      loading: false,
      refreshing: false,
      error: '',
      reload: jest.fn(),
      setData: jest.fn(),
    });
    await render(<TournamentParticipantsScreen />);
    expect(screen.getByText('Pseudo en jeu: Alice')).toBeTruthy();
    expect(screen.queryByText(/ingame_name:/)).toBeNull();
    expect(screen.getByText(action)).toBeTruthy();
    expect(screen.queryByText('Accord: false')).toBeNull();
  },
);

it('displays the owner name instead of their identifier', async () => {
  jest.mocked(useGameResource).mockReturnValue({
    data: {
      tournament: { ...tournament, owner_id: 'owner-identifier' },
      ownerName: 'Tournament owner',
      gameName: 'Game',
      participants: [],
      teamRegistrations: [],
      loadedAt: Date.now(),
    },
    loading: false,
    refreshing: false,
    error: '',
    reload: jest.fn(),
    setData: jest.fn(),
  });
  await render(<TournamentDetailsScreen />);
  const dates = screen.getByRole('button', {
    name: i18n.t('navigation.tournamentDates'),
    expanded: false,
  });
  expect(screen.queryByText(i18n.t('tournaments.fields.startDate'))).toBeNull();
  await fireEvent.press(dates);
  expect(
    screen.getByText(i18n.t('tournaments.fields.startDate')),
  ).toBeOnTheScreen();
  await fireEvent.press(dates);
  expect(screen.queryByText(i18n.t('tournaments.fields.endDate'))).toBeNull();
  expect(screen.queryByText('Tournament owner')).toBeNull();
  await fireEvent.press(screen.getByText(i18n.t('navigation.tournamentRules')));
  expect(screen.getByText('Tournament owner')).toBeTruthy();
  expect(screen.queryByText('owner-identifier')).toBeNull();
});

it('registers the current solo player without requiring a team', async () => {
  const reload = jest.fn().mockResolvedValue(undefined);
  jest.mocked(tournamentApi.registerParticipant).mockResolvedValue({
    id,
    tournament_id: id,
    user_id: id,
    tournament_team_id: null,
    status: 'registered',
    registered_at: '',
    responses: {},
  });
  jest.mocked(useGameResource).mockReturnValue({
    data: {
      tournament: { ...tournament, status: 'registration' },
      participants: [],
      allParticipants: [],
      teams: [],
      teamOptions: [],
      referencedTeams: [],
      names: [],
      loadedAt: Date.now(),
    },
    loading: false,
    refreshing: false,
    error: '',
    reload,
    setData: jest.fn(),
  });
  await render(<TournamentParticipantsScreen />);
  expect(
    screen.getByText(
      'Your account will be registered without a team affiliation.',
    ),
  ).toBeTruthy();
  await act(async () => fireEvent.press(screen.getByText('Register')));
  expect(tournamentApi.registerParticipant).toHaveBeenCalledWith(
    'token',
    id,
    undefined,
    {},
  );
});

it('explains why an owned team with the wrong starter count is ineligible', async () => {
  const team = {
    id: '44444444-4444-4444-8444-444444444444',
    tournament_id: id,
    team_id: null,
    name: 'Blue',
    tag: null,
    picture_url: null,
    owner_id: id,
    created_at: '',
  };
  jest.mocked(useGameResource).mockReturnValue({
    data: {
      tournament: {
        ...tournament,
        status: 'registration',
        participant_type: 'team',
        team_min_starters: 3,
        team_max_starters: 3,
      },
      participants: [],
      allParticipants: [],
      teams: [team],
      teamOptions: [{ team, members: [], starters: 0, eligible: false }],
      referencedTeams: [],
      names: [],
      loadedAt: Date.now(),
    },
    loading: false,
    refreshing: false,
    error: '',
    reload: jest.fn(),
    setData: jest.fn(),
  });
  await render(<TournamentParticipantsScreen />);
  expect(screen.getByText(/No eligible team is available/)).toBeTruthy();
  expect(
    screen
      .getAllByText('Register a team')
      .find((node) => Boolean(node.parent?.props.accessibilityState))?.parent,
  ).toBeDisabled();
});

it('blocks transfer controls for a regular account', async () => {
  const alert = jest.spyOn(Alert, 'alert');
  await render(<TournamentTransferScreen />);
  expect(
    screen.getByText('You do not have permission to perform this action.'),
  ).toBeTruthy();
  expect(alert).not.toHaveBeenCalled();
  alert.mockRestore();
});

it('opens the picker without a destructive confirmation and does not import on cancellation', async () => {
  jest
    .mocked(useAuth)
    .mockReturnValue({ ...session, user: { ...session.user, role: 'admin' } });
  jest.mocked(pickImportFile).mockResolvedValue(null);
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  await render(<TournamentTransferScreen />);
  await act(async () =>
    fireEvent.press(screen.getByText('Choose JSON / CSV file')),
  );
  expect(pickImportFile).toHaveBeenCalledWith('tournaments');
  expect(alert).not.toHaveBeenCalled();
  expect(tournamentApi.importTournaments).not.toHaveBeenCalled();
  alert.mockRestore();
});
