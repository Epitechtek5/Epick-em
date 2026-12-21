import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { router } from 'expo-router';
import { Alert, AppState } from 'react-native';
import { MatchPredictionPanel } from '@/components/matches/MatchPredictionPanel';
import { useAuth } from '@/features/auth/session';
import type { Match } from '@/features/matches/types';
import type { MatchPrediction, PickemAnswer } from '@/features/predictions/api';
import { predictionError } from '@/features/predictions/api';
import { apiRequest, ApiError } from '@/lib/api';
import { liveUrl, useLiveUpdates } from '@/features/predictions/live';
import i18n from '@/i18n';
import LeaderboardScreen from '@/screens/tournaments/LeaderboardScreen';
import MyPredictionsScreen from '@/screens/tournaments/MyPredictionsScreen';
import PickemScreen from '@/screens/tournaments/PickemScreen';

let mockQuestionId: string | undefined;
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), setParams: jest.fn() },
  useLocalSearchParams: () => ({
    questionId: mockQuestionId,
    tournamentId: '3f0e4567-e89b-42d3-a456-426614174000',
  }),
  useFocusEffect: (callback: React.EffectCallback) => {
    jest.requireActual('react').useEffect(callback, [callback]);
  },
}));
jest.mock('@/features/auth/session', () => ({ useAuth: jest.fn() }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

const match: Match = {
  id: 'match',
  game_id: 'game',
  step_id: 'step',
  group_id: 'group',
  best_of: 3,
  round: 1,
  bracket: null,
  scheduled_at: null,
  next_match_id: null,
  status: 'scheduled',
  started_at: null,
  ended_at: null,
  created_at: '',
  updated_at: '',
  participants: ['vitality', 'navi', 'solary'].map((id) => ({
    participant_id: id,
    match_id: 'match',
    points: 0,
    stats: {},
    result: null,
    rank: null,
  })),
};
const names = { vitality: 'Team Vitality', navi: 'NAVI', solary: 'Solary' };
const basePrediction: MatchPrediction = {
  id: 'prediction',
  match_id: 'match',
  tournament_id: '3f0e4567-e89b-42d3-a456-426614174000',
  winner_id: null,
  score: null,
  ranking: null,
  outcome: 'pending',
  points: 0,
  locked: false,
  updated_at: '',
};
const previousFetch = globalThis.fetch;
const previousUrl = process.env.EXPO_PUBLIC_API_URL;

function response(value: unknown, status = 200) {
  return {
    status,
    ok: status >= 200 && status < 300,
    json: async () => value,
  } as Response;
}

function mockApi(
  handler: (
    path: string,
    options?: RequestInit,
  ) => Response | Promise<Response>,
) {
  globalThis.fetch = jest.fn(
    async (request: URL | RequestInfo, options?: RequestInit) => {
      const url = new URL(String(request));
      expect(options?.headers).toEqual(
        expect.objectContaining({ Authorization: 'Bearer session-token' }),
      );
      return handler(url.pathname.replace(/^\/api/, '') + url.search, options);
    },
  );
}

class TestSocket {
  static opened: TestSocket[] = [];
  onopen?: () => void;
  onmessage?: (message: { data: string }) => void;
  onerror?: () => void;
  onclose?: (event: { code: number }) => void;
  send = jest.fn();
  close = jest.fn();

  constructor(readonly url: string) {
    TestSocket.opened.push(this);
  }

  message(message: object) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }
}

beforeEach(async () => {
  mockQuestionId = undefined;
  jest.clearAllMocks();
  await i18n.changeLanguage('en');
  TestSocket.opened = [];
  process.env.EXPO_PUBLIC_API_URL = 'https://epickem.test/api';
  jest
    .spyOn(globalThis, 'WebSocket')
    .mockImplementation(
      (url) => new TestSocket(String(url)) as unknown as WebSocket,
    );
  jest.mocked(useAuth).mockReturnValue({
    token: 'session-token',
    user: { id: 'me', username: 'Alex', role: 'watcher' },
    initializing: false,
    secondFactorRequired: false,
    refreshUser: jest.fn().mockResolvedValue(undefined),
    signIn: jest.fn(),
    completeGoogle: jest.fn(),
    verifySecondFactor: jest.fn(),
    updateCurrentUser: jest.fn(),
    clearSession: jest.fn(),
    logout: jest.fn(),
  });
});

afterEach(() => {
  jest.restoreAllMocks();
  globalThis.fetch = previousFetch;
  if (previousUrl === undefined) delete process.env.EXPO_PUBLIC_API_URL;
  else process.env.EXPO_PUBLIC_API_URL = previousUrl;
});

it('saves an exact score, edits it to winner only and deletes the prediction', async () => {
  let saved: MatchPrediction | null = null;
  const write = jest.fn();
  mockApi((path, options) => {
    if (path.endsWith('/predictions'))
      return response({
        locked: false,
        count: 1,
        distribution: { navi: 1 },
        score_wins_required: 2,
      });
    if (options?.method === 'PUT') {
      const body = JSON.parse(String(options.body));
      write(body);
      saved = { ...basePrediction, ...body };
      return response(saved);
    }
    if (options?.method === 'DELETE') {
      saved = null;
      return response(undefined, 204);
    }
    return saved ? response(saved) : response({ error: 'not_found' }, 404);
  });
  jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => {
    buttons?.find((button) => button.style === 'destructive')?.onPress?.();
  });

  await render(
    <MatchPredictionPanel
      tournamentId="3f0e4567-e89b-42d3-a456-426614174000"
      match={{ ...match, participants: match.participants.slice(0, 2) }}
      type="duel"
      names={names}
    />,
  );
  expect(screen.queryByText('Spectator predictions')).toBeNull();
  await fireEvent.press(
    await screen.findByRole('button', { name: 'Team Vitality' }),
  );
  await fireEvent.press(screen.getByRole('button', { name: '2–1' }));
  await fireEvent.press(
    screen.getByRole('button', { name: 'Save prediction' }),
  );
  expect(await screen.findByText('Prediction saved.')).toBeOnTheScreen();
  expect(write).toHaveBeenLastCalledWith({
    winner_id: 'vitality',
    score: { winner_games: 2, loser_games: 1 },
  });
  await fireEvent.press(screen.getByRole('button', { name: 'Winner only' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Update' }));
  await waitFor(() =>
    expect(write).toHaveBeenLastCalledWith({ winner_id: 'vitality' }),
  );
  await screen.findByText('Prediction saved.');
  await fireEvent.press(
    screen.getByRole('button', { name: 'Delete prediction' }),
  );
  expect(await screen.findByText('Prediction deleted.')).toBeOnTheScreen();
  expect(
    screen.getByRole('button', { name: 'Save prediction' }),
  ).toBeDisabled();
});

it('sends ordered FFA choices and handles server locking despite a future local countdown', async () => {
  let locked = false;
  const write = jest.fn();
  mockApi((path, options) => {
    if (path.endsWith('/predictions'))
      return response({
        locked,
        count: 4,
        distribution: locked ? { navi: 3, solary: 1 } : {},
        score_wins_required: null,
      });
    if (options?.method === 'PUT') {
      write(JSON.parse(String(options.body)));
      locked = true;
      return response({ error: 'prediction_locked' }, 409);
    }
    return response({ error: 'not_found' }, 404);
  });
  const scheduled = new Date(Date.now() + 90 * 60_000).toISOString();
  await render(
    <MatchPredictionPanel
      tournamentId="3f0e4567-e89b-42d3-a456-426614174000"
      match={{ ...match, scheduled_at: scheduled }}
      type="ffa"
      names={names}
    />,
  );
  expect(await screen.findByText('Closes in 1 h 30 min')).toBeOnTheScreen();
  await fireEvent.press(
    await screen.findByRole('button', { name: 'Add NAVI to the ranking' }),
  );
  await fireEvent.press(
    screen.getByRole('button', { name: 'Add Solary to the ranking' }),
  );
  expect(screen.getByText('2. Solary')).toBeOnTheScreen();
  await fireEvent.press(
    screen.getByRole('button', { name: 'Save prediction' }),
  );
  expect(write).toHaveBeenCalledWith({ ranking: ['navi', 'solary'] });
  expect(
    await screen.findByText(
      'The server has locked this entry. Your changes could not be saved.',
    ),
  ).toBeOnTheScreen();
  expect(await screen.findByText('75%')).toBeOnTheScreen();
  expect(screen.queryByText('Save prediction')).toBeNull();
});

it('groups history by tournament and opens the selected match after filtering', async () => {
  mockApi(() =>
    response([
      {
        ...basePrediction,
        winner_id: 'vitality',
        context: {
          tournament_name: 'Paris Open',
          step_id: 'step',
          locked: false,
          match_number: 1,
          names,
          scheduled_at: null,
        },
      },
      {
        ...basePrediction,
        id: 'second',
        tournament_id: 'imported',
        match_id: 'final',
        winner_id: 'navi',
        outcome: 'correct',
        points: 10,
        context: {
          tournament_name: 'Imported Open',
          step_id: 'bracket',
          locked: true,
          match_number: 2,
          names,
          scheduled_at: null,
        },
      },
    ]),
  );
  await render(<MyPredictionsScreen />);
  expect(await screen.findByText('Paris Open')).toBeOnTheScreen();
  expect(screen.getByText('Imported Open')).toBeOnTheScreen();
  await fireEvent.press(screen.getByLabelText('Status: All statuses'));
  await fireEvent.press(screen.getByRole('radio', { name: 'Resolved' }));
  expect(screen.queryByText('Paris Open')).toBeNull();
  await fireEvent.press(screen.getByText('Match 2'));
  expect(router.push).toHaveBeenCalledWith(
    expect.objectContaining({
      params: { tournamentId: 'imported', stepId: 'bracket', matchId: 'final' },
    }),
  );
});

it('answers an imported tournament Pick’em and shows the official result after invalidation', async () => {
  let resolved = false;
  let answer: PickemAnswer | null = null;
  mockApi((path, options) => {
    if (path === '/tournaments/3f0e4567-e89b-42d3-a456-426614174000')
      return response({ name: 'Imported Open' });
    if (path.endsWith('/source')) return response({ provider: 'jsonfile' });
    if (
      path.startsWith(
        '/tournaments/3f0e4567-e89b-42d3-a456-426614174000/participants?',
      )
    )
      return response([
        { id: 'navi', display_name: 'NAVI' },
        { id: 'solary', display_name: 'Solary' },
      ]);
    if (path.endsWith('/answer')) {
      const body = JSON.parse(String(options?.body));
      expect(body).toEqual({ participant_id: 'navi' });
      answer = {
        id: 'answer',
        answer: body,
        outcome: 'pending',
        points: 0,
        updated_at: '',
      };
      return response(answer);
    }
    return response([
      {
        id: 'question',
        kind: 'tournament_winner',
        params: {},
        points: 30,
        opens_at: '2026-11-25T09:00:00Z',
        locks_at: '2026-12-13T18:00:00Z',
        expected: 1,
        locked: resolved,
        upcoming: false,
        correct_participant_ids: resolved ? ['navi'] : null,
        my_answer: resolved
          ? { ...answer, outcome: 'correct', points: 30 }
          : answer,
      },
    ]);
  });
  await render(<PickemScreen />);
  expect(await screen.findByText('Imported competition')).toBeOnTheScreen();
  await fireEvent.press(await screen.findByRole('radio', { name: 'NAVI' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Save answer' }));
  expect(await screen.findByText('Saved answer')).toBeOnTheScreen();
  resolved = true;
  await act(async () => TestSocket.opened[0].message({ type: 'resync' }));
  expect(await screen.findByText('Correct answer')).toBeOnTheScreen();
  expect(screen.getByText('+30 pts')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Update' })).toBeNull();
});

it('authenticates the live connection, refreshes matching events and paginates both leaderboards', async () => {
  const paths = jest.fn();
  let points = 54;
  mockApi((path) => {
    paths(path);
    if (path === '/tournaments/3f0e4567-e89b-42d3-a456-426614174000')
      return response({ name: 'Paris Open' });
    const offset = Number(path.split('offset=')[1]);
    return response(
      Array.from({ length: offset ? 1 : 21 }, (_, index) => ({
        rank: offset + index + 1,
        user_id: index === 0 ? 'me' : `user-${index}`,
        username: index === 0 ? 'Alex' : `User ${index}`,
        points: index === 0 ? points : 0,
        correct: 0,
        resolved: 1,
      })),
    );
  });
  expect(liveUrl('http://10.0.2.2:8080')).toBe('ws://10.0.2.2:8080/ws');
  const mounted = await render(<LeaderboardScreen />);
  expect(await screen.findByText('Alex (you)')).toBeOnTheScreen();
  const socket = TestSocket.opened[0];
  expect(socket.url).toBe('wss://epickem.test/api/ws');
  await act(async () => {
    socket.onopen?.();
    socket.message({ type: 'ready' });
    socket.message({
      type: 'subscribed',
      topic: 'tournament:3f0e4567-e89b-42d3-a456-426614174000',
    });
  });
  expect(socket.send).toHaveBeenNthCalledWith(
    1,
    JSON.stringify({ type: 'auth', token: 'session-token' }),
  );
  expect(socket.send).toHaveBeenNthCalledWith(
    2,
    JSON.stringify({
      type: 'subscribe',
      topic: 'tournament:3f0e4567-e89b-42d3-a456-426614174000',
    }),
  );
  expect(await screen.findByText('Live')).toBeOnTheScreen();
  points = 61;
  await act(async () =>
    socket.message({
      type: 'event',
      topic: 'tournament:3f0e4567-e89b-42d3-a456-426614174000',
      event: 'leaderboard.updated',
    }),
  );
  expect(await screen.findAllByText('61 pts')).toHaveLength(2);
  expect(screen.getByLabelText('#1, Alex, 61 pts')).toBeOnTheScreen();
  await fireEvent.press(screen.getByRole('button', { name: 'Next' }));
  expect(await screen.findByText('Page 2')).toBeOnTheScreen();
  expect(paths).toHaveBeenCalledWith(
    '/tournaments/3f0e4567-e89b-42d3-a456-426614174000/leaderboard?limit=21&offset=20',
  );
  await fireEvent.press(screen.getByRole('button', { name: 'Global' }));
  await waitFor(() =>
    expect(paths).toHaveBeenCalledWith('/leaderboard?limit=21&offset=0'),
  );
  expect(socket.close).toHaveBeenCalled();
  await mounted.unmount();
  expect(TestSocket.opened.at(-1)?.close).toHaveBeenCalled();
});

it.each([
  [400, 'predictions.invalid'],
  [401, 'errors.unauthorized'],
  [403, 'errors.forbidden'],
  [404, 'predictions.unavailable'],
  [500, 'errors.server'],
])('maps rejected predictions with status %s', (status, key) => {
  expect(predictionError(new ApiError(Number(status), 'server error'))).toBe(
    key,
  );
});

it('reconnects live predictions after a token refresh and pauses while in the background', async () => {
  jest.useFakeTimers();
  try {
    const listeners = jest.spyOn(AppState, 'addEventListener');
    const events = ['prediction_resolved'];
    const update = jest.fn();
    const refresh = jest.mocked(useAuth)().refreshUser;
    const hook = await renderHook(() =>
      useLiveUpdates('tournament:cup', events, update),
    );
    const onState = listeners.mock.calls.find(
      ([type]) => type === 'change',
    )?.[1];
    const first = TestSocket.opened[0];
    await act(async () => first.onmessage?.({ data: '{' }));
    expect(update).not.toHaveBeenCalled();
    await act(async () => first.onclose?.({ code: 4001 }));
    expect(refresh).toHaveBeenCalledTimes(1);
    await act(async () => jest.advanceTimersByTimeAsync(999));
    expect(TestSocket.opened).toHaveLength(1);
    await act(async () => jest.advanceTimersByTimeAsync(1));
    expect(TestSocket.opened).toHaveLength(2);
    const second = TestSocket.opened[1];
    await act(async () =>
      second.message({ type: 'subscribed', topic: 'tournament:cup' }),
    );
    expect(hook.result.current).toBe(true);
    await act(async () => onState?.('background'));
    expect(second.close).toHaveBeenCalledTimes(1);
    expect(hook.result.current).toBe(false);
    await act(async () => second.onclose?.({ code: 1006 }));
    await act(async () => jest.advanceTimersByTimeAsync(30000));
    expect(TestSocket.opened).toHaveLength(2);
    await act(async () => onState?.('active'));
    const third = TestSocket.opened[2];
    await act(async () => third.onerror?.());
    expect(third.close).toHaveBeenCalledTimes(1);
    await act(async () => third.onclose?.({ code: 1006 }));
    await hook.unmount();
    await act(async () => jest.advanceTimersByTimeAsync(30000));
    expect(TestSocket.opened).toHaveLength(3);
  } finally {
    jest.useRealTimers();
  }
});

it('limits qualifier selections across a large roster and handles an answer locked by the server', async () => {
  const people = Array.from({ length: 10 }, (_, n) => ({
    id: 'player-' + n,
    display_name: 'Player ' + n,
  }));
  const submitted = jest.fn();
  const question = {
    id: 'qualifiers',
    kind: 'step_qualifiers',
    params: { step_id: 'pools' },
    points: 2,
    opens_at: '2025-01-01T10:00:00Z',
    locks_at: '2099-01-01T10:00:00Z',
    expected: 2,
    locked: false,
    upcoming: false,
    correct_participant_ids: null,
    my_answer: null,
  };
  mockApi((path, options) => {
    if (path.endsWith('/pickem')) return response([question]);
    if (path.endsWith('/steps'))
      return response([{ id: 'pools', position: 1 }]);
    if (path.includes('/participants?')) return response(people);
    if (path.endsWith('/answer')) {
      submitted(JSON.parse(String(options?.body)));
      return response({ error: 'pickem_locked' }, 409);
    }
    return response({ name: 'Winter Open' });
  });
  await render(<PickemScreen />);
  const choose = async (label: string) => {
    await fireEvent.press(
      await screen.findByLabelText('Participant: Select a participant'),
    );
    await fireEvent.press(await screen.findByRole('radio', { name: label }));
  };
  await choose('Player 0');
  await choose('Player 1');
  expect(
    screen.getByLabelText('Participant: Select a participant'),
  ).toBeDisabled();
  await fireEvent.press(screen.getByText('Remove Player 0'));
  await choose('Player 2');
  await fireEvent.press(screen.getByRole('button', { name: 'Save answer' }));
  expect(submitted).toHaveBeenCalledWith({
    participant_ids: ['player-1', 'player-2'],
  });
  expect(
    await screen.findByText(i18n.t('predictions.closedWhileEditing')),
  ).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Save answer' })).toBeNull();
});

it('rechecks the match deadline with the server and displays the official ranking', async () => {
  jest.useFakeTimers();
  try {
    const start = Date.UTC(2026, 8, 1, 12);
    jest.setSystemTime(start);
    let unavailable = true;
    let locked = false;
    const loads = jest.fn();
    mockApi((path) => {
      if (path.endsWith('/predictions')) {
        loads();
        return response({
          locked,
          count: 1,
          distribution: {},
          score_wins_required: null,
        });
      }
      if (unavailable) return response({ error: 'unavailable' }, 503);
      return response({
        ...basePrediction,
        ranking: ['navi', 'solary'],
        locked,
      });
    });
    const advance = async (ms: number) =>
      act(async () => jest.advanceTimersByTimeAsync(ms));
    await render(
      <MatchPredictionPanel
        tournamentId="cup"
        match={{
          ...match,
          scheduled_at: new Date(start + 61000).toISOString(),
        }}
        type="ffa"
        names={names}
      />,
    );
    unavailable = false;
    await fireEvent.press(await screen.findByText(i18n.t('common.retry')));
    await advance(0);
    expect(screen.getByText('Closes in 2 min')).toBeOnTheScreen();
    await advance(2000);
    expect(screen.getByText('Closes in 59 s')).toBeOnTheScreen();
    await advance(59000);
    expect(
      screen.getByText(i18n.t('predictions.checkingDeadline')),
    ).toBeOnTheScreen();
    const readsAtExpiry = loads.mock.calls.length;
    locked = true;
    await advance(15000);
    expect(loads.mock.calls.length).toBeGreaterThan(readsAtExpiry);
    expect(
      screen.getByText(
        i18n.t('predictions.position', { rank: 1, name: 'NAVI' }),
      ),
    ).toBeOnTheScreen();
    expect(
      screen.getByText(
        i18n.t('predictions.position', { rank: 2, name: 'Solary' }),
      ),
    ).toBeOnTheScreen();
  } finally {
    jest.useRealTimers();
  }
});

it('shares a socket between topics, skips the first acknowledgement and batches relevant match events', async () => {
  const left = jest.fn();
  const right = jest.fn();
  const events = ['tournament.updated'];
  const first = await renderHook(() =>
    useLiveUpdates('tournament:a', events, left, 'one'),
  );
  const second = await renderHook(() =>
    useLiveUpdates('tournament:a', events, right, 'two'),
  );
  const third = await renderHook(() =>
    useLiveUpdates('leaderboard', events, right),
  );
  expect(TestSocket.opened).toHaveLength(1);
  const socket = TestSocket.opened[0];
  await act(async () => {
    socket.message({ type: 'ready' });
    socket.message({ type: 'subscribed', topic: 'tournament:a' });
    socket.message({ type: 'subscribed', topic: 'leaderboard' });
  });
  expect(left).not.toHaveBeenCalled();
  expect(right).not.toHaveBeenCalled();
  const change = {
    type: 'event',
    topic: 'tournament:a',
    event: 'tournament.updated',
    data: { match_id: 'one' },
  };
  await act(async () => {
    socket.message(change);
    socket.message(change);
  });
  expect(left).toHaveBeenCalledTimes(1);
  expect(right).not.toHaveBeenCalled();
  await act(async () => socket.message({ type: 'resync' }));
  expect(left).toHaveBeenCalledTimes(2);
  expect(right).toHaveBeenCalledTimes(2);
  await second.unmount();
  expect(socket.close).not.toHaveBeenCalled();
  await first.unmount();
  expect(socket.send).toHaveBeenCalledWith(
    JSON.stringify({ type: 'unsubscribe', topic: 'tournament:a' }),
  );
  await third.unmount();
  expect(socket.close).toHaveBeenCalledTimes(1);
});

it('subscribes an agenda page to each visible tournament once and catches up only the interrupted topics', async () => {
  const events = ['tournament.updated'];
  const update = jest.fn();
  const hook = await renderHook(() =>
    useLiveUpdates(
      ['tournament:a', 'tournament:b', 'tournament:a'],
      events,
      update,
    ),
  );
  const socket = TestSocket.opened[0];
  await act(async () => {
    socket.message({ type: 'ready' });
    socket.message({ type: 'subscribed', topic: 'tournament:a' });
  });
  expect(hook.result.current).toBe(false);
  await act(async () =>
    socket.message({ type: 'subscribed', topic: 'tournament:b' }),
  );
  expect(hook.result.current).toBe(true);
  expect(socket.send).toHaveBeenCalledTimes(2);
  expect(update).not.toHaveBeenCalled();
  await act(async () =>
    socket.message({
      type: 'event',
      topic: 'tournament:b',
      event: 'tournament.updated',
    }),
  );
  expect(update).toHaveBeenCalledTimes(1);
  await hook.unmount();
});

it('retains the saved pick offline and never replays a pending deletion when the service recovers', async () => {
  let reachable = true;
  const writes = jest.fn();
  mockApi((path, options) => {
    if (!reachable) return response(null, 503);
    if (path.endsWith('/predictions'))
      return response({
        locked: false,
        count: 0,
        distribution: {},
        score_wins_required: 2,
      });
    if (options?.method === 'DELETE') {
      writes();
      return response(null, 204);
    }
    return response({ ...basePrediction, winner_id: 'vitality' });
  });
  const dialogs = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await render(
    <MatchPredictionPanel
      tournamentId="cup"
      match={match}
      type="duel"
      names={names}
    />,
  );
  const label = { name: 'Delete prediction' };
  await fireEvent.press(await screen.findByRole('button', label));
  const pending = dialogs.mock.calls[0][2]?.[1].onPress;
  reachable = false;
  const probe = () =>
    apiRequest('/tournaments/cup/matches/match/predictions', {
      headers: { Authorization: 'Bearer session-token' },
    });
  await act(async () => {
    await expect(probe()).rejects.toMatchObject({ status: 503 });
  });
  expect(screen.getByRole('button', label)).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Team Vitality' })).toBeSelected();
  expect(screen.getByRole('button', { name: 'Update' })).toBeDisabled();
  await act(async () => {
    pending?.();
  });
  reachable = true;
  await act(async () => {
    await probe();
  });
  expect(screen.getByRole('button', label)).toBeEnabled();
  expect(writes).not.toHaveBeenCalled();
});

it.each(['before', 'after', 'missing'] as const)(
  'reconciles once when the prediction event is %s the HTTP response and accepts subsequent external updates',
  async (timing) => {
    jest.useFakeTimers();
    try {
      const cup = basePrediction.tournament_id;
      const topic = 'tournament:' + cup;
      const reads = jest.fn();
      let mine: MatchPrediction | null = null;
      let commit: (() => void) | undefined;
      mockApi((path, options) => {
        if (options?.method === 'PUT') {
          return new Promise<Response>((resolve) => {
            commit = () => {
              mine = { ...basePrediction, winner_id: 'navi' };
              resolve(response(mine));
            };
          });
        }
        reads(path);
        if (path.endsWith('/predictions'))
          return response({
            locked: false,
            count: Number(Boolean(mine)),
            distribution: {},
            score_wins_required: 2,
          });
        return mine ? response(mine) : response({}, 404);
      });
      const view = await render(
        <MatchPredictionPanel
          tournamentId={cup}
          match={match}
          type="duel"
          names={names}
        />,
      );
      const socket = TestSocket.opened[0];
      const emit = () =>
        socket.message({
          type: 'event',
          topic,
          event: 'predictions.updated',
          data: { match_id: match.id },
        });
      await act(async () => socket.message({ type: 'subscribed', topic }));
      await fireEvent.press(
        await screen.findByRole('button', { name: 'NAVI' }),
      );
      reads.mockClear();
      await fireEvent.press(
        screen.getByRole('button', { name: 'Save prediction' }),
      );
      expect(commit).toBeDefined();
      if (timing === 'before') {
        await act(async () => {
          emit();
          await jest.advanceTimersByTimeAsync(0);
        });
        expect(reads).not.toHaveBeenCalled();
      }
      await act(async () => commit?.());
      expect(screen.getByText('Prediction saved.')).toBeOnTheScreen();
      if (timing === 'after') {
        expect(reads).not.toHaveBeenCalled();
        await act(async () => {
          emit();
          await jest.advanceTimersByTimeAsync(0);
        });
      }
      await act(async () => jest.advanceTimersByTimeAsync(2000));
      const path = '/tournaments/' + cup + '/matches/match/prediction';
      expect(reads.mock.calls.map(([url]) => url).sort()).toEqual([
        path,
        path + 's',
      ]);
      await act(async () => {
        emit();
        await jest.advanceTimersByTimeAsync(0);
      });
      expect(reads).toHaveBeenCalledTimes(4);
      await view.unmount();
    } finally {
      jest.useRealTimers();
    }
  },
);

it('rechecks revoked access while a prediction write is still waiting for its HTTP response', async () => {
  jest.useFakeTimers();
  try {
    let access = true;
    let finish: (() => void) | undefined;
    const reads = jest.fn();
    mockApi((path, options) => {
      if (options?.method === 'PUT')
        return new Promise<Response>((resolve) => {
          finish = () => resolve(response({}, 403));
        });
      reads(path);
      if (!access) return response({}, 403);
      if (path.endsWith('/predictions'))
        return response({
          locked: false,
          count: 0,
          distribution: {},
          score_wins_required: 2,
        });
      return response({}, 404);
    });
    const view = await render(
      <MatchPredictionPanel
        tournamentId="cup"
        match={match}
        type="duel"
        names={names}
      />,
    );
    const socket = TestSocket.opened[0];
    await act(async () =>
      socket.message({ type: 'subscribed', topic: 'tournament:cup' }),
    );
    await fireEvent.press(await screen.findByRole('button', { name: 'NAVI' }));
    await fireEvent.press(
      screen.getByRole('button', { name: 'Save prediction' }),
    );
    expect(finish).toBeDefined();
    access = false;
    reads.mockClear();
    await act(async () => {
      socket.message({ type: 'resync' });
      await jest.advanceTimersByTimeAsync(2000);
    });
    expect(reads).toHaveBeenCalledTimes(2);
    expect(screen.getByText(i18n.t('errors.forbidden'))).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'NAVI' })).toBeNull();
    await view.unmount();
    await act(async () => finish?.());
    expect(reads).toHaveBeenCalledTimes(2);
  } finally {
    jest.useRealTimers();
  }
});

const pickemQuestion = {
  id: 'question',
  params: {},
  points: 10,
  opens_at: '2025-01-01T10:00:00Z',
  locks_at: '2099-01-01T11:00:00Z',
  locked: false,
  upcoming: false,
  expected: 1,
  my_answer: null,
  correct_participant_ids: null,
};

it.each([
  {
    question: { ...pickemQuestion, kind: 'yes_no' },
    label: 'No',
    request: { yes: false },
    stored: { value: false },
  },
  {
    question: {
      ...pickemQuestion,
      kind: 'most_picked',
      params: { stat: 'arena' },
      stat_label: 'Arena',
      options: [{ key: 'dfh', label: 'DFH Stadium' }],
    },
    label: 'DFH Stadium',
    request: { choice: 'dfh' },
    stored: { choice: 'dfh' },
  },
])(
  'writes Pick’em choices by their wire value ($label)',
  async ({ question, request, label, stored }) => {
    const submitted = jest.fn();
    mockApi((path, options) => {
      if (path.endsWith('/pickem')) return response([question]);
      if (path.includes('/participants?')) return response([]);
      if (path.endsWith('/answer')) {
        submitted(JSON.parse(String(options?.body)));
        return response({
          id: 'answer',
          answer: stored,
          outcome: 'pending',
          points: 0,
          updated_at: '',
        });
      }
      return response({ name: 'Lyon Open' });
    });
    await render(<PickemScreen />);
    await fireEvent.press(await screen.findByRole('radio', { name: label }));
    const selected = screen.getByRole('radio', { name: label });
    expect(selected.props.accessibilityState.checked).toBe(true);
    await fireEvent.press(screen.getByRole('button', { name: 'Save answer' }));
    expect(submitted).toHaveBeenCalledWith(request);
  },
);

it('uses a labelled numeric field, saves zero and shows a corrected award', async () => {
  let phase: 'open' | 'resolved' | 'corrected' = 'open';
  let saved: PickemAnswer | null = null;
  mockApi((path, options) => {
    if (path.endsWith('/pickem')) {
      const locked = phase !== 'open';
      const myAnswer =
        locked && saved
          ? {
              ...saved,
              outcome: phase === 'corrected' ? 'correct' : 'incorrect',
              points: phase === 'corrected' ? 10 : 0,
            }
          : saved;
      return response([
        {
          ...pickemQuestion,
          kind: 'total',
          params: { metric: 'matches' },
          locked,
          status: locked ? 'resolved' : 'pending',
          correct_answer: locked
            ? { value: phase === 'corrected' ? 0 : 1 }
            : null,
          my_answer: myAnswer,
        },
      ]);
    }
    if (path.includes('/participants?')) return response([]);
    if (path.endsWith('/answer')) {
      expect(JSON.parse(String(options?.body))).toEqual({ count: 0 });
      saved = {
        id: 'answer',
        answer: { value: 0 },
        outcome: 'pending',
        points: 0,
        updated_at: '',
      };
      return response(saved);
    }
    return response({ name: 'Lyon Open' });
  });
  await render(<PickemScreen />);
  const input = await screen.findByLabelText('Total matches');
  await fireEvent.changeText(input, '-1');
  expect(screen.getByRole('button', { name: 'Save answer' })).toBeDisabled();
  await fireEvent.changeText(input, '0');
  await fireEvent.press(screen.getByRole('button', { name: 'Save answer' }));
  expect(await screen.findByText('Saved answer')).toBeOnTheScreen();

  phase = 'resolved';
  await act(async () => TestSocket.opened[0].message({ type: 'resync' }));
  expect(await screen.findByText('0 pts')).toBeOnTheScreen();
  expect(
    screen.queryByText('Points recalculated after a correction.'),
  ).toBeNull();

  phase = 'corrected';
  await act(async () => TestSocket.opened[0].message({ type: 'resync' }));
  expect(
    await screen.findByText('Points recalculated after a correction.'),
  ).toBeOnTheScreen();
  expect(screen.getByText('+10 pts')).toBeOnTheScreen();
  expect(screen.getByText('Correct answer')).toBeOnTheScreen();
});

it('only offers supported imported questions and retains cancelled saved answers', async () => {
  mockApi((path) => {
    if (path.endsWith('/pickem'))
      return response([
        {
          ...pickemQuestion,
          kind: 'most_picked',
          supported: false,
          stat_label: 'Map',
        },
        {
          ...pickemQuestion,
          id: 'cancelled',
          kind: 'yes_no',
          supported: false,
          locked: true,
          status: 'cancelled',
          cancellation_reason: 'data_unavailable',
          my_answer: {
            id: 'answer',
            answer: { value: false },
            outcome: 'void',
            points: 0,
            updated_at: '',
          },
        },
      ]);
    if (path.includes('/participants?')) return response([]);
    return response({ name: 'Winter Open', source_provider: 'external' });
  });
  await render(<PickemScreen />);
  expect(await screen.findByText('Imported competition')).toBeOnTheScreen();
  expect(
    screen.getByText(
      'Cancelled · Game data was unavailable at the end of the tournament.',
    ),
  ).toBeOnTheScreen();
  expect(screen.getByText('No')).toBeOnTheScreen();
  expect(screen.queryByText('Which Map will be picked most often?')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Save answer' })).toBeNull();
});

it('fills explicitly labelled ranking positions with distinct participants', async () => {
  const submitted = jest.fn();
  mockApi((path, options) => {
    if (path.endsWith('/pickem'))
      return response([
        {
          ...pickemQuestion,
          kind: 'ranking',
          expected: 2,
          params: { size: 2 },
        },
      ]);
    if (path.includes('/participants?'))
      return response([
        { id: 'orbit', display_name: 'Orbit' },
        { id: 'flare', display_name: 'Flare' },
      ]);
    if (path.endsWith('/answer')) {
      const answer = JSON.parse(String(options?.body));
      submitted(answer);
      return response({
        id: 'answer',
        answer,
        outcome: 'pending',
        points: 0,
        updated_at: '',
      });
    }
    return response({ name: 'Lyon Open', participant_type: 'team' });
  });
  await render(<PickemScreen />);
  await fireEvent.press(
    await screen.findByLabelText('Position 2: Choose a team'),
  );
  await fireEvent.press(await screen.findByRole('radio', { name: 'Orbit' }));
  expect(screen.getByRole('button', { name: 'Save answer' })).toBeDisabled();
  await fireEvent.press(screen.getByLabelText('Position 1: Choose a team'));
  expect(screen.queryByRole('radio', { name: 'Orbit' })).toBeNull();
  await fireEvent.press(screen.getByRole('radio', { name: 'Flare' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Save answer' }));
  expect(submitted).toHaveBeenCalledWith({
    participant_ids: ['flare', 'orbit'],
  });
});
it('keeps the previous answer when an open editor loses the server lock', async () => {
  mockApi((path, options) => {
    if (path.endsWith('/pickem')) {
      return response([
        {
          ...pickemQuestion,
          kind: 'yes_no',
          my_answer: {
            id: 'existing',
            answer: { value: false },
            outcome: 'pending',
            points: 0,
            updated_at: '',
          },
        },
      ]);
    }
    if (path.includes('/participants?')) return response([]);
    if (path.endsWith('/answer')) {
      expect(JSON.parse(String(options?.body))).toEqual({ yes: true });
      return response({ error: 'pickem_locked' }, 409);
    }
    return response({ name: 'Lyon Open' });
  });
  await render(<PickemScreen />);
  await fireEvent.press(await screen.findByRole('radio', { name: 'Yes' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Update' }));
  expect(
    await screen.findByText(
      'The question closed while you were editing. Your previous answer was kept.',
    ),
  ).toBeOnTheScreen();
  expect(screen.getByText('No')).toBeOnTheScreen();
  expect(screen.queryByRole('radio')).toBeNull();
});

it('opens only the question from an alert and explains the cancelled answer', async () => {
  mockQuestionId = 'void';
  mockApi((path) => {
    if (path.endsWith('/pickem'))
      return response([
        { ...pickemQuestion, kind: 'tournament_winner' },
        {
          ...pickemQuestion,
          id: 'void',
          kind: 'yes_no',
          locked: true,
          status: 'cancelled',
          cancellation_reason: 'data_unavailable',
          my_answer: {
            id: 'saved',
            answer: { value: false },
            outcome: 'void',
            points: 0,
            updated_at: '',
          },
        },
      ]);
    if (path.includes('/participants?')) return response([]);
    return response({ name: 'Winter Open' });
  });
  await render(<PickemScreen />);
  expect(
    await screen.findByText(
      'Your answer no longer counts towards the leaderboard.',
    ),
  ).toBeOnTheScreen();
  expect(
    screen.getByText(
      'Cancelled · Game data was unavailable at the end of the tournament.',
    ),
  ).toBeOnTheScreen();
  expect(screen.getByText('No')).toBeOnTheScreen();
  expect(screen.queryByText('Who will win Winter Open?')).toBeNull();
  await fireEvent.press(screen.getByText('All questions'));
  expect(router.setParams).toHaveBeenCalledWith({ questionId: undefined });
});

it('explains a missing question without opening another one', async () => {
  mockQuestionId = 'missing';
  mockApi((path) => {
    if (path.endsWith('/pickem'))
      return response([{ ...pickemQuestion, kind: 'tournament_winner' }]);
    if (path.includes('/participants?')) return response([]);
    return response({ name: 'Winter Open' });
  });
  await render(<PickemScreen />);
  expect(
    await screen.findByText('This question is no longer available.'),
  ).toBeOnTheScreen();
  expect(screen.queryByText('Who will win Winter Open?')).toBeNull();
});

it('opens points for the resolved match from its prediction', async () => {
  mockApi((path) =>
    path.endsWith('/predictions')
      ? response({
          locked: true,
          count: 1,
          distribution: { navi: 1 },
          score_wins_required: null,
        })
      : response({
          ...basePrediction,
          locked: true,
          points: 10,
          winner_id: 'navi',
          outcome: 'correct',
        }),
  );
  await render(
    <MatchPredictionPanel
      tournamentId={basePrediction.tournament_id}
      match={{
        ...match,
        status: 'finished',
        participants: match.participants.slice(0, 2),
      }}
      type="duel"
      names={names}
    />,
  );
  await fireEvent.press(await screen.findByText('+10 pts'));
  expect(router.push).toHaveBeenCalledWith({
    pathname: '/(authenticated)/score-history',
    params: { tournamentId: basePrediction.tournament_id, matchId: match.id },
  });
});
