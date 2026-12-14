import { duelScore, featuredDuel } from '@/features/matches/duel';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { apiRequest } from '@/lib/api';
import { Alert } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { router } from 'expo-router';
import i18n from '@/i18n';
import MatchEditorScreen from '@/screens/matches/MatchEditorScreen';
import MatchesScreen from '@/screens/matches/MatchesScreen';
import MatchDetailsScreen from '@/screens/matches/MatchDetailsScreen';
import MatchResultsScreen from '@/screens/matches/MatchResultsScreen';
import { useMatchContext, type MatchContext } from '@/features/matches/context';
import { useGameResource } from '@/features/games/use-game-resource';
import { useAuth } from '@/features/auth/session';
import type { Match } from '@/features/matches/types';

jest.mock('@/features/matches/context', () => ({
  ...jest.requireActual('@/features/matches/context'),
  useMatchContext: jest.fn(),
}));
jest.mock('@/features/games/use-game-resource', () => ({
  useGameResource: jest.fn(),
}));
jest.mock('@/components/matches/MatchPredictionPanel', () => ({
  MatchPredictionPanel: () => null,
}));
jest.mock('@/features/auth/session', () => ({ useAuth: jest.fn() }));
jest.mock('react-native-gesture-handler', () => {
  const { View } = jest.requireActual('react-native');
  const gesture = () => {
    const builder = {
      minDistance: () => builder,
      onBegin: () => builder,
      onStart: () => builder,
      onUpdate: () => builder,
    };
    return builder;
  };
  return {
    Gesture: {
      Pan: gesture,
      Pinch: gesture,
      Simultaneous: () => ({}),
    },
    GestureDetector: ({ children }: { children: React.ReactNode }) => children,
    GestureHandlerRootView: View,
  };
});
jest.mock('expo-router', () => ({
  useFocusEffect: jest.requireActual('react').useEffect,
  router: {
    navigate: jest.fn(),
    push: jest.fn(),
    replace: jest.fn(),
    back: jest.fn(),
  },
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
const tournamentId = '22222222-2222-4222-8222-222222222222';
const stepId = '33333333-3333-4333-8333-333333333333';
const matchId = '44444444-4444-4444-8444-444444444444';
const match: Match = {
  id: matchId,
  step_id: stepId,
  game_id: stepId,
  group_id: null,
  round: 1,
  bracket: null,
  next_match_id: null,
  scheduled_at: null,
  created_at: '',
  updated_at: '',
  started_at: null,
  ended_at: null,
  status: 'ongoing',
  participants: [],
};
const groupMatch = {
  ...match,
  participants: [tournamentId, stepId].map((id, index) => ({
    participant_id: id,
    match_id: matchId,
    points: index ? 0 : 3,
    stats: { kills: index ? 0 : 3 },
    rank: null,
    result: null,
  })),
};
const context: MatchContext = {
  playerNames: {},
  statDefinitions: [],
  step: {
    id: stepId,
    tournament_id: tournamentId,
    position: 1,
    format: 'single_elim',
    match_type: 'duel',
    group_count: 1,
    group_size: 2,
    matches_per_group: 1,
    advance_per_group: 1,
    tiebreak: [],
    status: 'ongoing',
    created_at: '',
    updated_at: '',
  },
  groups: [],
  participants: [],
  identities: {},
  names: { [tournamentId]: 'Falcons' },
  matches: [match],
  visible: [match],
  match,
};
const reload = jest.fn().mockResolvedValue(undefined);
function resource(data: MatchContext | null = context, error = '') {
  return {
    data,
    loading: !data && !error,
    error,
    reload,
    refreshing: false,
    setData: jest.fn(),
    matchId,
    tournamentId,
    stepId,
  };
}
function auth(role: 'admin' | 'user') {
  jest.mocked(useAuth).mockReturnValue({
    user: { id: tournamentId, username: 'alice', role },
    token: 'token',
    initializing: false,
    secondFactorRequired: false,
    verifySecondFactor: jest.fn(),
    completeGoogle: jest.fn(),
    signIn: jest.fn(),
    logout: jest.fn(),
    refreshUser: jest.fn(),
    updateCurrentUser: jest.fn(),
    clearSession: jest.fn(),
  });
}
function matchesScreen() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <MatchesScreen />
    </GestureHandlerRootView>
  );
}
beforeEach(async () => {
  jest.clearAllMocks();
  await i18n.changeLanguage('en');
  auth('user');
  jest.mocked(useMatchContext).mockReturnValue(resource());
  jest.mocked(useGameResource).mockReturnValue({ ...resource(), data: false });
  process.env.EXPO_PUBLIC_API_URL = 'http://localhost/api';
  globalThis.fetch = jest.fn();
});
afterEach(() => jest.restoreAllMocks());
it('opens the same match from the graph and accessible list, including unresolved slots', async () => {
  await render(matchesScreen());
  expect(screen.getAllByText('To be determined')).toHaveLength(2);
  expect(screen.queryByText('Schedule a match')).toBeNull();
  expect(screen.getByLabelText('Zoom out')).toBeTruthy();
  expect(screen.getByLabelText('Zoom in')).toBeTruthy();
  expect(screen.getByLabelText('Reset zoom to 100%')).toBeTruthy();
  expect(screen.getByLabelText('Fit bracket to screen')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText(/^Match 1, In progress/));
  expect(router.push).toHaveBeenLastCalledWith(
    expect.objectContaining({ params: { tournamentId, stepId, matchId } }),
  );
  await fireEvent.press(screen.getByLabelText('Show match list'));
  expect(screen.getByText('Elimination bracket')).toBeTruthy();
  await fireEvent.press(screen.getByText(/Match 1 · In progress/));
  expect(router.push).toHaveBeenCalledTimes(2);
});
it('keeps FFA elimination matches in the ranking-style list', async () => {
  jest.mocked(useMatchContext).mockReturnValue(
    resource({
      ...context,
      step: { ...context.step, match_type: 'ffa' },
    }),
  );

  await render(matchesScreen());

  expect(screen.queryByLabelText('Interactive tournament bracket')).toBeNull();
  expect(screen.getByText(/Match 1 · In progress/)).toBeTruthy();
  expect(screen.queryByLabelText('Show match list')).toBeNull();
});
it('renders loading, retry and localized empty states', async () => {
  jest.mocked(useMatchContext).mockReturnValue(resource(null));
  const view = await render(matchesScreen());
  expect(screen.getByLabelText(i18n.t('steps.loading'))).toBeTruthy();
  jest
    .mocked(useMatchContext)
    .mockReturnValue(resource(null, 'errors.network'));
  await view.rerender(matchesScreen());
  await fireEvent.press(screen.getByText('Retry'));
  expect(reload).toHaveBeenCalledTimes(1);
  await act(async () => {
    await i18n.changeLanguage('fr');
  });
  auth('admin');
  jest
    .mocked(useMatchContext)
    .mockReturnValue(resource({ ...context, visible: [], matches: [] }));
  await view.rerender(matchesScreen());
  expect(screen.getByText('Aucun match pour cette sélection.')).toBeTruthy();
  expect(screen.getByText('Programmer un match')).toBeTruthy();
});
it('shows the server winner, points and a neutral missing identity to readers', async () => {
  const finished: Match = {
    ...groupMatch,
    status: 'finished',
    participants: groupMatch.participants.map((p, i) => ({
      ...p,
      rank: i + 1,
      result: i ? 'loss' : 'win',
    })),
  };
  jest
    .mocked(useMatchContext)
    .mockReturnValue(resource({ ...context, match: finished }));
  await render(<MatchDetailsScreen />);
  expect(screen.getByRole('button', { name: 'Follow' })).toBeOnTheScreen();
  expect(screen.getByText('#1  Falcons')).toBeTruthy();
  expect(
    screen.getByText('#2  ' + i18n.t('steps.unknownParticipant')),
  ).toBeTruthy();
  expect(screen.getAllByText('Win').length).toBeGreaterThan(0);
  expect(screen.getByText('3 pts')).toBeTruthy();
  expect(screen.queryByText('Enter results')).toBeNull();
  expect(screen.queryByText('Delete match')).toBeNull();
});
it('submits finish once, reloads server progression and reports automatic stage closure', async () => {
  auth('admin');
  jest
    .mocked(useMatchContext)
    .mockReturnValue(resource({ ...context, match: groupMatch }));
  const dialog = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  jest.mocked(fetch).mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({
      ...groupMatch,
      status: 'finished',
      step_closed: {
        step: { ...context.step, status: 'finished' },
        next_step: null,
      },
    }),
  } as Response);
  await render(<MatchDetailsScreen />);
  await fireEvent.press(screen.getByText('Finish match'));
  const confirm = dialog.mock.calls[0][2]?.[1].onPress;
  await act(async () => {
    confirm?.();
    confirm?.();
  });
  await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(screen.getByText(/server closed this stage/)).toBeTruthy();
});
it('saves team totals and registered player stats without computing points', async () => {
  auth('admin');
  jest
    .mocked(useMatchContext)
    .mockReturnValue(resource({ ...context, match: groupMatch }));
  jest.mocked(useGameResource).mockReturnValue({
    ...resource(),
    data: {
      stats: [{ key: 'kills', name: 'Kills', id: matchId, type: 'flat' }],
      rules: [],
      rosters: {
        [tournamentId]: [{ id: matchId, name: 'Player One' }],
        [stepId]: null,
      },
    },
  });
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  jest.mocked(fetch).mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => groupMatch,
  } as Response);
  await render(<MatchResultsScreen />);
  await fireEvent.press(
    screen.getByLabelText('Enter statistics for: Team total'),
  );
  await fireEvent.press(screen.getByRole('radio', { name: 'Player One' }));
  await fireEvent.changeText(screen.getByLabelText('Player One · Kills'), '2');
  await fireEvent.press(screen.getByText('Save changes'));
  await waitFor(() => expect(router.back).toHaveBeenCalled());
  const body = JSON.parse(String(jest.mocked(fetch).mock.calls[0][1]?.body));
  expect(body.results[0]).toEqual({
    participant_id: tournamentId,
    rank: null,
    result: null,
    stats: { total: { kills: 3 }, players: { [matchId]: { kills: 2 } } },
  });
});

it('lets an administrator schedule empty slots and search registered group participants', async () => {
  auth('admin');
  const groups = [
    {
      group_id: stepId,
      index: 1,
      participants: [
        {
          participant_id: tournamentId,
          points: 0,
          rank: 1,
          status: 'in' as const,
        },
      ],
    },
  ];
  jest
    .mocked(useMatchContext)
    .mockReturnValue(resource({ ...context, match: null, groups }));
  jest.mocked(fetch).mockResolvedValue({
    ok: true,
    status: 201,
    json: async () => match,
  } as Response);
  await render(<MatchEditorScreen />);
  await fireEvent.changeText(
    screen.getByLabelText('Search participants'),
    'Fal',
  );
  expect(screen.getByRole('checkbox', { name: 'Falcons' })).toBeTruthy();
  await fireEvent.press(screen.getByText('Save changes'));
  await waitFor(() =>
    expect(router.replace).toHaveBeenCalledWith(
      expect.objectContaining({ params: { tournamentId, stepId, matchId } }),
    ),
  );
  const body = JSON.parse(String(jest.mocked(fetch).mock.calls[0][1]?.body));
  expect(body).toMatchObject({
    group_id: stepId,
    participant_ids: [],
    round: null,
    next_match_id: null,
  });
});

it('shows an advancing winner only after the server supplies the successor participant', async () => {
  const successor = {
    ...match,
    id: stepId,
    round: 2,
    status: 'scheduled' as const,
  };
  const first = { ...groupMatch, next_match_id: successor.id };
  const before = [first, successor];
  jest
    .mocked(useMatchContext)
    .mockReturnValue(
      resource({ ...context, matches: before, visible: before }),
    );
  const view = await render(matchesScreen());
  expect(screen.getByText('Winner of Match 1')).toBeTruthy();
  expect(screen.getByText('To be determined')).toBeTruthy();
  const winner = { ...first.participants[0], rank: 1, result: 'win' as const };
  const updated = [
    {
      ...first,
      status: 'finished' as const,
      participants: [winner, first.participants[1]],
    },
    {
      ...successor,
      participants: [
        {
          ...winner,
          match_id: successor.id,
          stats: {},
          points: 0,
          rank: null,
          result: null,
        },
      ],
    },
  ];
  jest
    .mocked(useMatchContext)
    .mockReturnValue(
      resource({ ...context, matches: updated, visible: updated }),
    );
  await view.rerender(matchesScreen());
  expect(screen.getAllByText('To be determined')).toHaveLength(1);
  expect(screen.getAllByText('Falcons')).toHaveLength(2);
  expect(screen.getByText('3 ★')).toBeTruthy();
});

it('displays imported points even when the match has no statistic entries or placement', async () => {
  const imported = {
    ...groupMatch,
    participants: groupMatch.participants.map((p) => ({ ...p, stats: {} })),
  };
  jest
    .mocked(useMatchContext)
    .mockReturnValue(resource({ ...context, match: imported }));
  await render(<MatchDetailsScreen />);
  expect(screen.getByText('3 pts')).toBeTruthy();
});

it('uses game results for BO3 and locks the format after the first game starts', async () => {
  auth('admin');
  const series = {
    ...groupMatch,
    best_of: 3 as const,
    games: [
      {
        id: stepId,
        match_id: matchId,
        number: 1,
        status: 'ongoing' as const,
        attributes: {},
        started_at: null,
        ended_at: null,
        created_at: '',
        updated_at: '',
        participants: groupMatch.participants,
      },
    ],
  };
  jest
    .mocked(useMatchContext)
    .mockReturnValue(
      resource({ ...context, match: series, matches: [series] }),
    );
  const view = await render(<MatchDetailsScreen />);
  await fireEvent.press(screen.getByText(i18n.t('navigation.games')));
  expect(screen.getByText('Enter results')).toBeOnTheScreen();
  expect(screen.queryByText('Finish match')).toBeNull();
  await fireEvent.press(screen.getByText('Enter results'));
  expect(router.push).toHaveBeenLastCalledWith(
    expect.objectContaining({
      params: { tournamentId, stepId, matchId, number: 1 },
    }),
  );
  await view.rerender(<MatchEditorScreen />);
  expect(screen.getByLabelText(/^Match format:/)).toBeDisabled();
  await view.rerender(<MatchResultsScreen />);
  expect(screen.queryByText('Save changes')).toBeNull();
});

it('validates an edited match and patches only changed slots and schedule fields', async () => {
  auth('admin');
  const scheduled = {
    ...groupMatch,
    status: 'scheduled' as const,
    group_id: stepId,
  };
  const participants = [tournamentId, stepId, matchId].map((id, index) => ({
    participant_id: id,
    points: 0,
    rank: index + 1,
    status: 'in' as const,
  }));
  jest.mocked(useMatchContext).mockReturnValue(
    resource({
      ...context,
      match: scheduled,
      groups: [{ group_id: stepId, index: 1, participants }],
      names: {
        [tournamentId]: 'Falcons',
        [stepId]: 'Foxes',
        [matchId]: 'Wolves',
      },
    }),
  );
  jest.mocked(fetch).mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => scheduled,
  } as Response);
  await render(<MatchEditorScreen />);
  await fireEvent.changeText(
    screen.getByLabelText(i18n.t('matches.round')),
    '0',
  );
  await fireEvent.press(screen.getByText('Save changes'));
  expect(
    screen.getByText(i18n.t('matches.validation.round')),
  ).toBeOnTheScreen();
  expect(fetch).not.toHaveBeenCalled();
  await fireEvent.changeText(
    screen.getByLabelText(i18n.t('matches.round')),
    '2',
  );
  await fireEvent.press(screen.getByRole('checkbox', { name: /Falcons/ }));
  await fireEvent.press(screen.getByRole('checkbox', { name: 'Wolves' }));
  await fireEvent.press(screen.getByText('Save changes'));
  await waitFor(() => expect(router.back).toHaveBeenCalled());
  const [url, options] = jest.mocked(fetch).mock.calls[0];
  expect(url).toEqual(expect.stringContaining('/matches/' + matchId));
  expect(options?.method).toBe('PATCH');
  expect(JSON.parse(String(options?.body))).toEqual({
    round: 2,
    participant_ids: [stepId, matchId],
  });
});

it('navigates match administration and requires confirmation before deleting a match', async () => {
  auth('admin');
  const next = { ...match, id: stepId, round: 2 };
  const first = {
    ...groupMatch,
    status: 'scheduled' as const,
    next_match_id: stepId,
  };
  jest
    .mocked(useMatchContext)
    .mockReturnValue(
      resource({ ...context, match: first, matches: [first, next] }),
    );
  const dialog = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  jest.mocked(fetch).mockResolvedValue({ ok: true, status: 204 } as Response);
  await render(<MatchDetailsScreen />);
  jest.mocked(useGameResource).mockReturnValue({
    ...resource(),
    data: {
      workflow: { submissions: [], disputes: [] },
      can_manage: true,
      participant_id: null,
    },
  });
  await fireEvent.press(screen.getByText(i18n.t('navigation.follow')));
  await fireEvent.press(screen.getByText(i18n.t('matchWorkflow.title')));
  expect(router.push).toHaveBeenLastCalledWith(
    expect.objectContaining({ pathname: expect.stringMatching(/\/workflow$/) }),
  );
  await fireEvent.press(screen.getByText(i18n.t('navigation.score')));
  await fireEvent.press(
    screen.getByText(new RegExp(i18n.t('matches.next') + ' ·')),
  );
  expect(router.push).toHaveBeenLastCalledWith(
    expect.objectContaining({
      params: { tournamentId, stepId, matchId: stepId },
    }),
  );
  await fireEvent.press(screen.getByText(i18n.t('matches.results')));
  expect(router.push).toHaveBeenLastCalledWith(
    expect.objectContaining({ pathname: expect.stringMatching(/\/results$/) }),
  );
  await fireEvent.press(screen.getByText(i18n.t('matches.action.ongoing')));
  expect(dialog.mock.lastCall?.[0]).toBe(i18n.t('matches.action.ongoing'));
  await fireEvent.press(screen.getByText(i18n.t('matches.manage') + ' +'));
  await fireEvent.press(screen.getByText(i18n.t('matches.edit')));
  expect(router.push).toHaveBeenLastCalledWith(
    expect.objectContaining({ pathname: expect.stringMatching(/\/edit$/) }),
  );
  for (const action of ['finished', 'cancelled', 'delete']) {
    const label = i18n.t('matches.action.' + action);
    await fireEvent.press(screen.getByText(label));
    expect(dialog.mock.lastCall?.[0]).toBe(label);
    expect(fetch).not.toHaveBeenCalled();
  }
  await act(() =>
    dialog.mock.lastCall?.[2]
      ?.find((button) => button.style === 'destructive')
      ?.onPress?.(),
  );
  expect(fetch).toHaveBeenCalledWith(
    expect.stringContaining('/matches/' + matchId),
    expect.objectContaining({ method: 'DELETE' }),
  );
  expect(router.replace).toHaveBeenLastCalledWith(
    expect.objectContaining({ params: { tournamentId, stepId } }),
  );
});

it('resets filters when returning to the bracket and exposes scheduling and groups in both views', async () => {
  auth('admin');
  const groups = [{ group_id: stepId, index: 1, participants: [] }];
  jest
    .mocked(useMatchContext)
    .mockReturnValue(resource({ ...context, groups }));
  await render(matchesScreen());
  for (const layout of ['graph', 'list']) {
    await fireEvent.press(screen.getByText(i18n.t('matches.create')));
    expect(router.push).toHaveBeenLastCalledWith(
      expect.objectContaining({
        pathname: expect.stringMatching(/\/create$/),
        params: { tournamentId, stepId },
      }),
    );
    await fireEvent.press(
      layout === 'graph'
        ? screen.getByLabelText(i18n.t('steps.groups'))
        : screen.getByText(i18n.t('steps.groups')),
    );
    expect(router.navigate).toHaveBeenLastCalledWith(
      expect.objectContaining({ params: { tournamentId, stepId } }),
    );
    if (layout === 'graph')
      await fireEvent.press(screen.getByLabelText(i18n.t('matches.list')));
  }
  await fireEvent.press(screen.getByLabelText(/^Group:/));
  await fireEvent.press(
    screen.getByRole('radio', { name: i18n.t('steps.group', { index: 1 }) }),
  );
  expect(useMatchContext).toHaveBeenLastCalledWith(
    stepId,
    undefined,
    undefined,
    'list',
  );
  await fireEvent.press(screen.getByText(i18n.t('matches.bracket')));
  expect(useMatchContext).toHaveBeenLastCalledWith(
    undefined,
    undefined,
    undefined,
    'list',
  );
  expect(
    screen.getByLabelText('Interactive tournament bracket'),
  ).toBeOnTheScreen();
});
it('validates ranks and saves a participant selection with its outcome', async () => {
  auth('admin');
  jest.mocked(useMatchContext).mockReturnValue(
    resource({
      ...context,
      match: groupMatch,
      names: { ...context.names, [stepId]: 'Foxes' },
    }),
  );
  jest.mocked(useGameResource).mockReturnValue({
    ...resource(),
    data: {
      stats: [
        { id: 'kills', key: 'kills', name: 'Kills', type: 'flat' },
        {
          id: 'map',
          key: 'map',
          name: 'Map',
          type: 'select',
          options: [{ key: 'ice', label: 'Ice' }],
        },
      ],
      rules: [{ stat_id: 'map' }],
      rosters: { [stepId]: null },
    },
  });
  jest.mocked(fetch).mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => groupMatch,
  } as Response);
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await render(<MatchResultsScreen />);
  await fireEvent.press(screen.getByText('Foxes'));
  await fireEvent.press(screen.getByLabelText(/^Foxes · Map:/));
  await fireEvent.press(screen.getByRole('radio', { name: 'Ice' }));
  await fireEvent.changeText(
    screen.getByLabelText('Foxes · ' + i18n.t('matches.rank')),
    '3',
  );
  await fireEvent.press(screen.getByText('Save changes'));
  expect(screen.getByText(i18n.t('matches.invalidRank'))).toBeOnTheScreen();
  expect(fetch).not.toHaveBeenCalled();
  await fireEvent.changeText(
    screen.getByLabelText('Foxes · ' + i18n.t('matches.rank')),
    '1',
  );
  await fireEvent.press(
    screen.getByLabelText(
      i18n.t('matches.outcomeLabel') + ': ' + i18n.t('matches.unset'),
    ),
  );
  await fireEvent.press(
    screen.getByRole('radio', { name: i18n.t('matches.outcome.win') }),
  );
  await fireEvent.press(screen.getByText('Save changes'));
  await waitFor(() => expect(router.back).toHaveBeenCalled());
  expect(
    JSON.parse(String(jest.mocked(fetch).mock.calls[0][1]?.body)).results,
  ).toEqual([
    {
      participant_id: stepId,
      rank: 1,
      result: 'win',
      stats: { kills: 0, map: 'ice' },
    },
  ]);
});

it('displays the winner and map of a completed game and starts the next game of its series', async () => {
  auth('admin');
  const participants = groupMatch.participants.map((p, index) => ({
    ...p,
    result: index === 0 ? ('win' as const) : ('loss' as const),
  }));
  const completed = {
    id: stepId,
    match_id: matchId,
    number: 1,
    status: 'finished' as const,
    attributes: { map: 'ice' },
    participants,
    started_at: null,
    ended_at: null,
    created_at: '',
    updated_at: '',
  };
  const series = { ...groupMatch, best_of: 3 as const, games: [completed] };
  jest.mocked(useMatchContext).mockReturnValue(
    resource({
      ...context,
      match: series,
      statDefinitions: [
        {
          id: 'map',
          key: 'map',
          type: 'select',
          name: 'Map',
          scope: 'match',
          options: [{ key: 'ice', label: 'Ice Arena' }],
        },
      ],
    }),
  );
  jest.mocked(fetch).mockResolvedValue({
    ok: true,
    status: 201,
    json: async () => ({ ...completed, number: 2, status: 'ongoing' }),
  } as Response);
  await render(<MatchDetailsScreen />);
  await fireEvent.press(screen.getByText(i18n.t('navigation.games')));
  expect(screen.getByText('Map · Ice Arena')).toBeOnTheScreen();
  expect(
    screen.getByText(i18n.t('matchGames.wonBy', { name: 'Falcons' })),
  ).toBeOnTheScreen();
  await fireEvent.press(
    screen.getByText(i18n.t('matchGames.start', { number: 2 })),
  );
  await waitFor(() =>
    expect(router.push).toHaveBeenLastCalledWith(
      expect.objectContaining({
        params: { tournamentId, stepId, matchId, number: 2 },
      }),
    ),
  );
  expect(reload).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledWith(
    expect.stringContaining('/games'),
    expect.objectContaining({ method: 'POST' }),
  );
});

it('keeps a dated score through an outage and rejects an open confirmation until the user acts again after recovery', async () => {
  auth('admin');
  const updated = '2025-11-26T14:20:00Z';
  jest.mocked(useMatchContext).mockReturnValue(
    resource({
      ...context,
      match: { ...groupMatch, updated_at: updated, status: 'scheduled' },
    }),
  );
  const dialog = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await render(<MatchDetailsScreen />);
  await fireEvent.press(screen.getByText('Start match'));
  const confirm = dialog.mock.calls[0][2]?.[1].onPress;
  const path =
    '/tournaments/' + tournamentId + '/steps/' + stepId + '/matches/' + matchId;
  jest
    .mocked(fetch)
    .mockRejectedValueOnce(new TypeError('Network request failed'));
  await act(async () => {
    await expect(apiRequest(path)).rejects.toThrow();
  });
  expect(
    screen.getByText(
      i18n.t('navigation.updated', {
        date: new Date(updated).toLocaleString('en'),
      }),
    ),
  ).toBeOnTheScreen();
  expect(screen.getByText('3 pts')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Start match' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Enter results' })).toBeDisabled();
  await act(async () => {
    confirm?.();
  });
  await expect(apiRequest(path, { method: 'PUT' })).rejects.toThrow(
    'require a connection',
  );
  expect(fetch).toHaveBeenCalledTimes(1);
  await fireEvent.press(screen.getByRole('button', { name: 'Retry' }));
  expect(reload).toHaveBeenCalledWith(true);
  jest.mocked(fetch).mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({}),
  } as Response);
  await act(async () => {
    await apiRequest(path);
  });
  expect(screen.queryByText(i18n.t('navigation.cachedScore'))).toBeNull();
  expect(screen.getByRole('button', { name: 'Start match' })).toBeEnabled();
  expect(fetch).toHaveBeenCalledTimes(2);
  await fireEvent.press(screen.getByText('Start match'));
  await act(async () => {
    dialog.mock.calls[1][2]?.[1].onPress?.();
  });
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(3));
});

it('orders cached pool fixtures by group and opens the prediction controls without navigating away', async () => {
  auth('admin');
  const first = { ...groupMatch, id: stepId, group_id: 'group-one' };
  const second = { ...groupMatch, id: matchId, group_id: 'group-two' };
  const visible = [second, first];
  jest.mocked(useMatchContext).mockReturnValue(
    resource(
      {
        ...context,
        step: { ...context.step, format: 'pool' },
        groups: [
          { group_id: 'group-two', index: 2, participants: [] },
          { group_id: 'group-one', index: 1, participants: [] },
        ],
        matches: visible,
        visible,
      },
      'errors.network',
    ),
  );
  await render(matchesScreen());
  const sections = screen.getAllByText(/Group [12] · Round 1/);
  expect(sections[0]).toHaveTextContent('Group 1 · Round 1');
  expect(sections.at(-1)).toHaveTextContent('Group 2 · Round 1');
  await fireEvent.press(
    screen.getAllByRole('button', { name: 'Match predictions' })[0],
  );
  expect(
    screen.getByRole('button', {
      name: i18n.t('predictions.hideMatchPrediction'),
    }),
  ).toBeOnTheScreen();
  expect(router.push).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByText(i18n.t('common.retry')));
  expect(reload).toHaveBeenCalledWith(true);
});

it('keeps the active match and tournament when opening spectator screens', async () => {
  jest.mocked(useMatchContext).mockReturnValue({
    ...resource({ ...context, match: groupMatch }),
    live: true,
  });
  await render(<MatchDetailsScreen />);
  for (const [label, path, params] of [
    ['predictions.pickem', 'pickem', { tournamentId }],
    ['spectators.myRank', 'leaderboard', { tournamentId }],
    ['spectators.group', 'leaderboard', { tournamentId, scope: 'group' }],
    [
      'navigation.tree',
      'steps/[stepId]/matches',
      { tournamentId, stepId, selectedMatchId: matchId },
    ],
  ] as const) {
    await fireEvent.press(screen.getByText(i18n.t(label)));
    expect(router.push).toHaveBeenLastCalledWith({
      pathname: '/(authenticated)/tournaments/[tournamentId]/' + path,
      params,
    });
  }
});

it('retains the selected duel when a different match goes live and ignores byes', () => {
  const scheduled = { ...groupMatch, status: 'scheduled' as const, id: 'next' };
  const done = { ...groupMatch, status: 'finished' as const, id: 'done' };
  expect(featuredDuel([match])).toBeUndefined();
  expect(featuredDuel([match, done])).toBe(done);
  expect(featuredDuel([match, done, scheduled])).toBe(scheduled);
  expect(featuredDuel([scheduled, groupMatch])).toBe(groupMatch);
  expect(featuredDuel([groupMatch, done], done.id)).toBe(done);
  const first = groupMatch.participants[0];
  expect(duelScore(scheduled, first, false)).toBe('—');
  expect(
    duelScore({ ...groupMatch, best_of: 3 }, { ...first, games_won: 1 }, false),
  ).toBe('1');
  expect(duelScore(groupMatch, { ...first, stats: { score: 0 } }, true)).toBe(
    '0',
  );
  expect(duelScore(groupMatch, first, true)).toBe('—');
  expect(duelScore(done, first, false)).toBe('3');
});

it('shows the winner name independently of the emblem and preserves it after a live correction', async () => {
  const completed = (first: boolean) => ({
    ...groupMatch,
    status: 'finished' as const,
    participants: groupMatch.participants.map((p, i) => ({
      ...p,
      points: 0,
      rank: (i === 0) === first ? 1 : 2,
    })),
  });
  const show = (first: boolean) => {
    const duel = completed(first);
    jest.mocked(useMatchContext).mockReturnValue({
      ...resource({
        ...context,
        match: duel,
        matches: [duel],
        names: { [tournamentId]: 'Nova', [stepId]: 'Phoenix' },
      }),
      live: true,
    });
  };
  show(false);
  const view = await render(<MatchDetailsScreen />);
  expect(
    screen.getByLabelText('Phoenix, ' + i18n.t('matches.winner')),
  ).toHaveTextContent(/^Phoenix$/);
  expect(screen.getByLabelText('Nova')).toHaveTextContent(/^Nova$/);
  expect(screen.getByText('VS')).toBeOnTheScreen();
  show(true);
  await view.rerender(<MatchDetailsScreen />);
  expect(
    screen.getByLabelText('Nova, ' + i18n.t('matches.winner')),
  ).toHaveTextContent(/^Nova$/);
  expect(screen.getByLabelText('Phoenix')).toHaveTextContent(/^Phoenix$/);
  expect(
    screen.queryByLabelText('Phoenix, ' + i18n.t('matches.winner')),
  ).toBeNull();
});
