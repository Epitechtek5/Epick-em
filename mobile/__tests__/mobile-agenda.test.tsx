import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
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
import { MatchLink } from '@/components/tournaments/TournamentLinks';
import HomeScreen from '@/screens/agenda/HomeScreen';
import i18n from '@/i18n';
import { configureSessionRequest } from '@/lib/api';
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
    alerts: [],
    invitations: [],
    unread: 0,
    failed: false,
    loaded: true,
    banner: null,
    read: jest.fn(),
    count: 2,
    responses: 0,
    notice: null,
    refresh: jest.fn(),
    acknowledge: jest.fn(),
    dismiss: jest.fn(),
  });
  jest.mocked(listAgenda).mockResolvedValue(empty);
});

it('opens the live fixture, tournament, schedule and an eligible prediction from the home feed', async () => {
  const next = {
    ...match,
    id: 'later-match',
    status: 'scheduled' as const,
    scheduled_at: '2030-07-26T14:00:00Z',
    predictable: true,
  };
  jest.mocked(listAgenda).mockImplementation(async (_token, query) => ({
    items:
      query?.status === 'ongoing'
        ? [{ ...match, current_game_number: 2 }]
        : [next],
    next_cursor: null,
  }));
  await render(<HomeScreen />);
  expect(
    await screen.findByText(/(?:Hello|Good evening), alice\./),
  ).toBeOnTheScreen();
  const live = await screen.findByRole('button', {
    name: /Falcons.*Lynx.*Live.*1 – 0.*Game 2.*Open match/,
  });
  await fireEvent.press(live);
  expect(router.push).toHaveBeenLastCalledWith(route);
  await fireEvent.press(screen.getByRole('button', { name: 'Winter Open' }));
  expect(router.push).toHaveBeenLastCalledWith({
    pathname: '/(authenticated)/tournaments/[tournamentId]',
    params: { tournamentId: match.tournament_id },
  });
  await fireEvent.press(screen.getByRole('button', { name: 'Schedule' }));
  expect(router.navigate).toHaveBeenLastCalledWith(
    '/(authenticated)/(tabs)/matches',
  );
  await fireEvent.press(
    screen.getByRole('button', { name: /Make your prediction.*Falcons.*Lynx/ }),
  );
  expect(router.push).toHaveBeenLastCalledWith({
    ...route,
    params: { ...route.params, matchId: next.id },
  });
  expect(listAgenda).toHaveBeenCalledTimes(2);
  expect(listAgenda).toHaveBeenCalledWith(
    session.token,
    expect.objectContaining({ mine: true, status: 'scheduled', limit: 3 }),
  );
});

it.each([
  { format: 'single_elim', kind: 'duel', section: 'tree', live: true },
  { format: 'double_elim', kind: 'duel', section: 'tree', live: false },
  { format: 'pool', kind: 'duel', section: 'ranking', live: true },
  { format: 'swiss', kind: 'duel', section: 'ranking', live: false },
  { format: 'single_elim', kind: 'ffa', section: 'ranking', live: true },
] as const)(
  'opens the featured tournament for $format/$kind without additional reads',
  async ({ format, kind, section, live }) => {
    const featured: AgendaMatch = {
      ...match,
      step_format: format,
      match_type: kind,
      status: live ? 'ongoing' : 'scheduled',
    };
    const other: AgendaMatch = {
      ...match,
      id: 'other-match',
      tournament_id: 'other-tournament',
      tournament_name: 'Summer Cup',
      status: 'scheduled',
      predictable: true,
    };
    jest.mocked(listAgenda).mockImplementation(async (_token, query) => {
      if (query?.status === 'ongoing')
        return { items: live ? [featured] : [], next_cursor: null };
      return { items: live ? [other] : [featured, other], next_cursor: null };
    });
    await render(<HomeScreen />);
    const label = section === 'tree' ? 'View bracket' : 'View standings';
    expect(await screen.findByText('Your tournament')).toBeOnTheScreen();
    const action = screen.getByRole('button', {
      name: new RegExp('^(?=.*Winter Open)(?=.*' + label + ')', 'i'),
    });
    await fireEvent.press(action);
    expect(router.push).toHaveBeenLastCalledWith({
      pathname: '/(authenticated)/tournaments/[tournamentId]',
      params: expect.objectContaining({
        tournamentId: featured.tournament_id,
        section,
        ...(section === 'tree' ? { stepId: featured.step_id } : {}),
      }),
    });
    expect(listAgenda).toHaveBeenCalledTimes(2);
    expect(listTournaments).not.toHaveBeenCalled();
  },
);

it('renders every stop in the featured match gradient on native', async () => {
  jest.mocked(listAgenda).mockResolvedValue({
    items: [match],
    next_cursor: null,
  });
  const warnings = jest.spyOn(console, 'warn');
  try {
    await render(<HomeScreen />);
    await screen.findByRole('button', { name: /Live.*Open match/ });
    expect(warnings).not.toHaveBeenCalledWith(
      expect.stringContaining('is not a valid number or percentage string'),
    );
  } finally {
    warnings.mockRestore();
  }
});

it('opens discovery when there is no scheduled match and retries a failed request', async () => {
  jest.mocked(listAgenda).mockRejectedValueOnce(new Error('offline'));
  await render(<HomeScreen />);
  await fireEvent.press(await screen.findByText('Retry'));
  expect(await screen.findByText('Your first match awaits')).toBeOnTheScreen();
  expect(screen.queryByText('Your tournament')).toBeNull();
  expect(
    screen.queryByRole('button', { name: /view (?:standings|bracket)/i }),
  ).toBeNull();
  await fireEvent.press(screen.getByText('Invitations'));
  expect(router.push).toHaveBeenLastCalledWith('/(authenticated)/invitations');
  expect(
    screen.getByText('Pending invitations and responses: 2'),
  ).toBeOnTheScreen();
  await fireEvent.press(screen.getAllByText('Explore tournaments')[0]);
  expect(router.navigate).toHaveBeenCalledWith(
    '/(authenticated)/(tabs)/tournaments',
  );
});

it.each([false, true])(
  'uses the cached personal prediction and today’s cutoff without a read (locked=%s)',
  async (locked) => {
    const cutoff = new Date();
    cutoff.setHours(19, 30, 0, 0);
    const next = {
      ...match,
      status: 'scheduled' as const,
      scheduled_at: cutoff.toISOString(),
      predictable: true,
    };
    jest
      .mocked(listAgenda)
      .mockImplementation(async (_token, query) =>
        query?.status === 'scheduled'
          ? { items: [next], next_cursor: null }
          : empty,
      );
    const seen: string[] = [];
    configureSessionRequest(
      null,
      undefined,
      <T,>(token: string, path: string) => {
        if (token !== session.token) return undefined;
        seen.push(path);
        return { locked } as T;
      },
    );
    try {
      await render(<HomeScreen />);
      await screen.findByRole('button', {
        name: /Falcons.*Lynx.*Scheduled.*Open match/,
      });
      expect(seen).toContain(
        `/tournaments/${next.tournament_id}/matches/${next.id}/prediction`,
      );
      if (locked) {
        expect(screen.queryByText('Your prediction is saved')).toBeNull();
        expect(screen.queryByText('Make your prediction')).toBeNull();
      } else {
        const expected = cutoff.toLocaleTimeString('en', {
          hour: '2-digit',
          minute: '2-digit',
        });
        const button = screen.getByRole('button', {
          name: /Your prediction is saved.*Until/,
        });
        expect(button.props.accessibilityLabel).toContain('Until ' + expected);
        await fireEvent.press(button);
        expect(router.push).toHaveBeenLastCalledWith(route);
      }
      expect(listAgenda).toHaveBeenCalledTimes(2);
    } finally {
      configureSessionRequest(null);
    }
  },
);

it('keeps an FFA fixture readable without inventing team scores, game numbers or a prediction', async () => {
  const participants = ['Aster', 'Birch', 'Cedar', 'Drake'].map(
    (name, index) => ({
      ...match.participants[0],
      name,
      participant_id: String(index),
    }),
  );
  jest.mocked(listAgenda).mockImplementation(async (_token, q) =>
    q?.status === 'ongoing'
      ? {
          items: [
            {
              ...match,
              match_type: 'ffa',
              participants,
              current_game_number: null,
            },
          ],
          next_cursor: null,
        }
      : empty,
  );
  await render(<HomeScreen />);
  const cta = await screen.findByRole('button', {
    name: /Aster.*Birch.*Cedar.*Drake.*Live.*Open match/,
  });
  expect(cta.props.accessibilityLabel).not.toMatch(/Game \d|\d – \d/);
  expect(screen.queryByText('Make your prediction')).toBeNull();
  expect(
    screen.getByText('No other match is scheduled yet.'),
  ).toBeOnTheScreen();
  await fireEvent.press(cta);
  expect(router.push).toHaveBeenLastCalledWith(route);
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
  await fireEvent.press(screen.getByLabelText('All matches'));
  await fireEvent.press(await screen.findByText('My matches'));
  await waitFor(() =>
    expect(listAgenda).toHaveBeenLastCalledWith(
      'token',
      expect.objectContaining({ mine: true, cursor: undefined }),
    ),
  );
  await fireEvent.press(screen.getByLabelText('Today'));
  await fireEvent.press(screen.getByLabelText('Next day'));
  await waitFor(() =>
    expect(listAgenda).toHaveBeenLastCalledWith(
      'token',
      expect.objectContaining({ from: localDay(day, 1).toISOString() }),
    ),
  );
  await fireEvent.press(screen.getByLabelText('Tomorrow'));
  await fireEvent.press(screen.getByLabelText('Previous day'));
  await fireEvent.press(screen.getByLabelText('Today'));
  await fireEvent.press(screen.getByText('All dates'));
  await waitFor(() =>
    expect(listAgenda).toHaveBeenLastCalledWith(
      'token',
      expect.objectContaining({ from: undefined, until: undefined }),
    ),
  );
  await fireEvent.press(screen.getByLabelText('All dates'));
  await fireEvent.press(screen.getByText('Today'));
  await waitFor(() =>
    expect(listAgenda).toHaveBeenLastCalledWith(
      'token',
      expect.objectContaining({ from: day.toISOString() }),
    ),
  );
  await fireEvent.press(screen.getByLabelText('Today'));
  await fireEvent.press(screen.getByText('Tomorrow'));
  await fireEvent.press(screen.getByLabelText('Tomorrow'));
  await fireEvent.press(screen.getByLabelText('Next day'));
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
  await fireEvent.press(await screen.findByLabelText('All matches'));
  await fireEvent.press(
    within(screen.getByLabelText('Filter matches')).getByText('Finished'),
  );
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
  await fireEvent.press(screen.getByLabelText('All matches · 2'));
  await fireEvent.press(screen.getByText(i18n.t('tournaments.filters.reset')));
  await fireEvent.press(screen.getByText('Cancel'));
  expect(screen.getByLabelText('All matches · 2')).toBeOnTheScreen();
  await fireEvent.press(screen.getByLabelText('All matches · 2'));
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
  await fireEvent.press(screen.getByLabelText('All matches'));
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
  await fireEvent.press(await screen.findByLabelText('All matches'));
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
    await fireEvent.press(screen.getByLabelText('Today'));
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

it('exposes an independent match route, tournament route and four server-side status shortcuts', async () => {
  jest
    .mocked(listAgenda)
    .mockResolvedValue({ items: [match], next_cursor: null });
  await render(<AgendaScreen />);
  expect(screen.getByText('Calendar')).toBeOnTheScreen();
  const heading = await screen.findByLabelText('Winter Open, Rocket League');
  await fireEvent.press(heading);
  expect(router.push).toHaveBeenLastCalledWith({
    pathname: '/(authenticated)/tournaments/[tournamentId]',
    params: { tournamentId: match.tournament_id },
  });
  const calls = jest.mocked(listAgenda).mock.calls.length;
  await fireEvent.press(screen.getByRole('tab', { name: 'All' }));
  expect(listAgenda).toHaveBeenCalledTimes(calls);
  for (const [name, status] of [
    ['Live', 'ongoing'],
    ['Upcoming', 'scheduled'],
    ['Finished', 'finished'],
    ['All', undefined],
  ] as const) {
    await fireEvent.press(screen.getByRole('tab', { name }));
    await waitFor(() =>
      expect(listAgenda).toHaveBeenLastCalledWith(
        'token',
        expect.objectContaining({ status }),
      ),
    );
    expect(screen.getByRole('tab', { name, selected: true })).toBeOnTheScreen();
  }
  expect(listGames).not.toHaveBeenCalled();
  expect(listTournaments).not.toHaveBeenCalled();
});

it.each(['ongoing', 'scheduled'] as const)(
  'opens the %s match shortcut for this tournament, prioritizing live games',
  async (status) => {
    jest
      .mocked(listAgenda)
      .mockImplementation(async (_token, query) =>
        query?.status === status
          ? { items: [{ ...match, status }], next_cursor: null }
          : empty,
      );
    await render(<MatchLink tournamentId={tournament.id} />);
    await fireEvent.press(await screen.findByText('Falcons – Lynx'));
    expect(router.push).toHaveBeenLastCalledWith(route);
    const query = { tournament_id: tournament.id, limit: 1 };
    expect(listAgenda).toHaveBeenCalledWith('token', {
      ...query,
      status: 'ongoing',
    });
    expect(listAgenda).toHaveBeenLastCalledWith('token', { ...query, status });
  },
);
