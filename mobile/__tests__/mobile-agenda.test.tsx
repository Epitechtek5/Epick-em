import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Platform } from 'react-native';
import { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { router } from 'expo-router';
import { listAgenda, type AgendaMatch } from '@/features/agenda/api';
import { useAuth } from '@/features/auth/session';
import { listGames } from '@/features/games/api';
import { listTournaments } from '@/features/tournaments/api';
import { useInvitationActivity } from '@/features/invitations/activity';
import { competitionTarget } from '@/features/invitations/navigation';
import AgendaScreen, { localDay } from '@/screens/agenda/AgendaScreen';
import HomeScreen from '@/screens/agenda/HomeScreen';
import i18n from '@/i18n';
import { session, tournament } from './fixtures/tournament';

jest.mock(
  'react-native/Libraries/Components/RefreshControl/RefreshControl',
  () => {
    const React = jest.requireActual<typeof import('react')>('react');
    const { View } =
      jest.requireActual<typeof import('react-native')>('react-native');
    return {
      __esModule: true,
      default: (props: import('react-native').RefreshControlProps) =>
        React.createElement(View, props),
    };
  },
);
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), navigate: jest.fn() },
  useFocusEffect: (callback: () => void | (() => void)) =>
    jest.requireActual('react').useEffect(callback, [callback]),
}));
jest.mock('@/features/agenda/api');
jest.mock('@/features/auth/session', () => ({ useAuth: jest.fn() }));
jest.mock('@/features/invitations/activity', () => ({
  useInvitationActivity: jest.fn(),
}));
jest.mock('@/features/games/api');
jest.mock('@/features/tournaments/api');

const match: AgendaMatch = {
  id: '11111111-1111-4111-8111-111111111111',
  tournament_id: tournament.id,
  tournament_name: 'Winter Open',
  step_id: '33333333-3333-4333-8333-333333333333',
  step_position: 2,
  step_format: 'single_elim',
  match_type: 'duel',
  game_id: tournament.game_id,
  game_name: 'Rocket League',
  status: 'ongoing',
  started_at: '2026-12-07T18:00:00Z',
  scheduled_at: null,
  number: 4,
  round: 2,
  best_of: 3,
  participants: ['Falcons', 'Lynx'].map((name, index) => ({
    participant_id: String(index),
    name,
    team_id: null,
    games_won: 1 - index,
    points: 0,
    rank: null,
    result: null,
  })),
};
const route = {
  pathname:
    '/(authenticated)/tournaments/[tournamentId]/steps/[stepId]/matches/[matchId]',
  params: {
    tournamentId: match.tournament_id,
    stepId: match.step_id,
    matchId: match.id,
  },
};
const empty = { items: [], next_cursor: null };
beforeEach(async () => {
  await i18n.changeLanguage('en');
  jest.mocked(useAuth).mockReturnValue(session);
  jest.mocked(useInvitationActivity).mockReturnValue({
    count: 2,
    responses: 0,
    notice: null,
    refresh: jest.fn(),
    acknowledge: jest.fn(),
    dismiss: jest.fn(),
  });
  jest.mocked(listAgenda).mockResolvedValue(empty);
});

it('links the featured live match and each personal destination from home', async () => {
  jest
    .mocked(listAgenda)
    .mockImplementation(async (_token, query) =>
      query?.status === 'ongoing'
        ? { items: [match], next_cursor: null }
        : empty,
    );
  await render(<HomeScreen />);
  expect(await screen.findByText('Hello, alice')).toBeOnTheScreen();
  await fireEvent.press(
    await screen.findByLabelText(/^Falcons.*Lynx.*In progress/),
  );
  expect(router.push).toHaveBeenLastCalledWith(route);
  expect(screen.getByText('1 – 0')).toBeOnTheScreen();
  for (const [label, target] of [
    ['Match schedule', 'matches'],
    ['My predictions', 'picks'],
    ['Explore tournaments', 'tournaments'],
  ]) {
    await fireEvent.press(screen.getByText(label));
    expect(router.navigate).toHaveBeenLastCalledWith(
      '/(authenticated)/(tabs)/' + target,
    );
  }
  await fireEvent.press(screen.getByText('Invitations'));
  expect(router.push).toHaveBeenLastCalledWith('/(authenticated)/invitations');
  expect(
    screen.getByText('Pending invitations and responses: 2'),
  ).toBeOnTheScreen();
});

it('opens discovery when there is no scheduled match and retries a failed request', async () => {
  jest.mocked(listAgenda).mockRejectedValueOnce(new Error('offline'));
  await render(<HomeScreen />);
  await fireEvent.press(await screen.findByText('Retry'));
  expect(
    await screen.findByText('No upcoming match on your schedule.'),
  ).toBeOnTheScreen();
  await fireEvent.press(screen.getAllByText('Explore tournaments')[0]);
  expect(router.navigate).toHaveBeenCalledWith(
    '/(authenticated)/(tabs)/tournaments',
  );
});

it('queries a local calendar day, preserves the match destination and paginates independently of filters', async () => {
  jest
    .mocked(listAgenda)
    .mockImplementation(async (_token, query) =>
      query?.cursor ? empty : { items: [match], next_cursor: 'page-two' },
    );
  await render(<AgendaScreen />);
  await fireEvent.press(await screen.findByLabelText(/^Falcons.*Lynx/));
  expect(router.push).toHaveBeenCalledWith(route);
  const day = localDay(new Date());
  expect(listAgenda).toHaveBeenCalledWith(
    'token',
    expect.objectContaining({
      from: day.toISOString(),
      until: localDay(day, 1).toISOString(),
      mine: false,
    }),
  );
  await fireEvent.press(screen.getByText('More matches'));
  expect(
    await screen.findByText('No matches for this selection.'),
  ).toBeOnTheScreen();
  await fireEvent.press(screen.getByText('Previous'));
  await fireEvent.press(await screen.findByText('My matches'));
  await waitFor(() =>
    expect(listAgenda).toHaveBeenLastCalledWith(
      'token',
      expect.objectContaining({ mine: true, cursor: undefined }),
    ),
  );
  await fireEvent.press(screen.getByLabelText('Next day'));
  await waitFor(() =>
    expect(listAgenda).toHaveBeenLastCalledWith(
      'token',
      expect.objectContaining({ from: localDay(day, 1).toISOString() }),
    ),
  );
  await fireEvent.press(screen.getByLabelText('Previous day'));
  await fireEvent.press(screen.getByText('All dates'));
  await waitFor(() =>
    expect(listAgenda).toHaveBeenLastCalledWith(
      'token',
      expect.objectContaining({ from: undefined, until: undefined }),
    ),
  );
  await fireEvent.press(screen.getByText('Today'));
  await fireEvent.press(
    screen.getByLabelText(
      localDay(day, 2).toLocaleDateString('en', { dateStyle: 'full' }),
    ),
  );
  await waitFor(() =>
    expect(listAgenda).toHaveBeenLastCalledWith(
      'token',
      expect.objectContaining({ from: localDay(day, 2).toISOString() }),
    ),
  );
});

it('applies game, tournament and state together and discards cancelled filter changes', async () => {
  jest
    .mocked(listGames)
    .mockResolvedValue([
      { id: match.game_id, name: 'Rocket League', description: '', images: [] },
    ]);
  jest.mocked(listTournaments).mockResolvedValue([tournament]);
  await render(<AgendaScreen />);
  await fireEvent.press(await screen.findByText('Filters · 0'));
  await fireEvent.press(screen.getByText('Finished'));
  await fireEvent.press(screen.getByText(/^Game ·/));
  await fireEvent.press(await screen.findByText('Rocket League'));
  await fireEvent.press(screen.getByText(/^Tournament ·/));
  await fireEvent.press(await screen.findByText('Open'));
  await fireEvent.press(screen.getByText('Apply filters'));
  await waitFor(() =>
    expect(listAgenda).toHaveBeenLastCalledWith(
      'token',
      expect.objectContaining({
        game_id: match.game_id,
        tournament_id: tournament.id,
        status: 'finished',
      }),
    ),
  );
  await fireEvent.press(screen.getByText('Filters · 3'));
  await fireEvent.press(screen.getByText(i18n.t('tournaments.filters.reset')));
  await fireEvent.press(screen.getByText('Cancel'));
  expect(screen.getByText('Filters · 3')).toBeOnTheScreen();
  await fireEvent.press(screen.getByText('Filters · 3'));
  await fireEvent.press(screen.getByText(i18n.t('tournaments.filters.reset')));
  await fireEvent.press(screen.getByText('Apply filters'));
  await waitFor(() =>
    expect(listAgenda).toHaveBeenLastCalledWith(
      'token',
      expect.objectContaining({
        game_id: undefined,
        tournament_id: undefined,
        status: undefined,
      }),
    ),
  );
});

it('keeps the tournament fixed when showing its own all-date agenda', async () => {
  await render(<AgendaScreen tournamentId={tournament.id} />);
  await waitFor(() =>
    expect(listAgenda).toHaveBeenCalledWith(
      'token',
      expect.objectContaining({
        from: undefined,
        tournament_id: tournament.id,
      }),
    ),
  );
  await fireEvent.press(screen.getByText('Filters · 0'));
  expect(screen.queryByText(/^Tournament ·/)).toBeNull();
  await fireEvent.press(screen.getByText('Cancel'));
});

it('resumes only a recognized internal read destination after sign-in', () => {
  const base = '/tournaments/' + match.tournament_id;
  const stage = base + '/steps/' + match.step_id + '/matches';
  expect(competitionTarget(stage + '/' + match.id)).toEqual(route);
  expect(competitionTarget(base + '?section=tree')).toMatchObject({
    params: { section: 'tree' },
  });
  expect(competitionTarget(stage)).toMatchObject({
    params: { stepId: match.step_id },
  });
  expect(competitionTarget(stage + '/' + match.id + '/workflow')).toMatchObject(
    { pathname: expect.stringMatching(/workflow$/) },
  );
  for (const path of [
    '//host',
    base + '/edit',
    stage + '/broken',
    stage + '/' + match.id + '/edit',
    stage + '/' + match.id + '/workflow/extra',
  ])
    expect(competitionTarget(path)).toBeNull();
});

it('retries the agenda offline, refreshes the selected day and keeps a tournament match readable', async () => {
  jest
    .mocked(listAgenda)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue({ items: [match], next_cursor: null });
  await render(<AgendaScreen tournamentId={tournament.id} />);
  await fireEvent.press(await screen.findByText('Retry'));
  await fireEvent.press(await screen.findByLabelText(/^Falcons.*Lynx/));
  expect(router.push).toHaveBeenLastCalledWith(route);
  const calls = jest.mocked(listAgenda).mock.calls.length;
  await act(async () =>
    screen.getByLabelText('Refresh matches').props.onRefresh(),
  );
  await waitFor(() => expect(listAgenda).toHaveBeenCalledTimes(calls + 1));
});

it('refreshes the home preview and uses the next scheduled fixture when no match is live', async () => {
  jest.mocked(listAgenda).mockImplementation(async (_token, query) =>
    query?.status === 'scheduled'
      ? {
          items: [
            {
              ...match,
              status: 'scheduled',
              scheduled_at: null,
              started_at: null,
              participants: [],
            },
          ],
          next_cursor: null,
        }
      : empty,
  );
  await render(<HomeScreen />);
  expect(
    await screen.findByLabelText(
      /Participants to be confirmed.*Time to be confirmed/,
    ),
  ).toBeOnTheScreen();
  const calls = jest.mocked(listAgenda).mock.calls.length;
  await act(async () =>
    screen.getByLabelText('Refresh matches').props.onRefresh(),
  );
  await waitFor(() => expect(listAgenda).toHaveBeenCalledTimes(calls + 2));
});

it('retries and pages the filter directory, clears one selection and handles the Android back button', async () => {
  const games = Array.from({ length: 20 }, (_, index) => ({
    id: 'id' + index,
    name: 'Game ' + index,
    description: '',
    images: [],
  }));
  jest
    .mocked(listGames)
    .mockRejectedValueOnce(new Error('reconnect'))
    .mockImplementation(async (_token, query) => (query?.offset ? [] : games));
  await render(<AgendaScreen />);
  await fireEvent.press(await screen.findByText('Filters · 0'));
  await fireEvent.press(screen.getByText(/^Game ·/));
  await fireEvent.press(await screen.findByText('Retry'));
  expect(await screen.findByText('Game 0')).toBeOnTheScreen();
  await fireEvent.press(screen.getByText('Next'));
  await waitFor(() =>
    expect(listGames).toHaveBeenLastCalledWith('token', {
      limit: 20,
      offset: 20,
    }),
  );
  await fireEvent.press(screen.getByText('Previous'));
  await fireEvent.press(await screen.findByText('Game 0'));
  await fireEvent.press(screen.getByText(/^Game ·/));
  await fireEvent.press(screen.getByText('All games'));
  expect(screen.getByText(/^Game · All/)).toBeOnTheScreen();
  await fireEvent(screen.getByLabelText('Filter matches'), 'requestClose');
  expect(screen.queryByText('Filter matches')).toBeNull();
});

it('loads the chosen calendar date without stepping through intermediate weeks', async () => {
  const previous = Platform.OS;
  Platform.OS = 'android';
  const open = jest
    .spyOn(DateTimePickerAndroid, 'open')
    .mockImplementation(() => {});
  try {
    await render(<AgendaScreen />);
    await fireEvent.press(
      await screen.findByLabelText(i18n.t('tournaments.chooseDate')),
    );
    const date = new Date(2028, 9, 23, 15, 30);
    await act(() =>
      open.mock.calls[0][0].onValueChange!(
        { nativeEvent: { timestamp: date.getTime(), utcOffset: 0 } },
        date,
      ),
    );
    await waitFor(() =>
      expect(listAgenda).toHaveBeenLastCalledWith(
        'token',
        expect.objectContaining({
          from: localDay(date).toISOString(),
          until: localDay(date, 1).toISOString(),
        }),
      ),
    );
    expect(open).toHaveBeenCalledTimes(1);
  } finally {
    Platform.OS = previous;
    open.mockRestore();
  }
});
