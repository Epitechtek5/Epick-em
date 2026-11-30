import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { router } from 'expo-router';
import { Alert } from 'react-native';
import { MatchPredictionPanel } from '@/components/matches/MatchPredictionPanel';
import { useAuth } from '@/features/auth/session';
import type { Match } from '@/features/matches/types';
import type { MatchPrediction, PickemAnswer } from '@/features/predictions/api';
import { liveUrl } from '@/features/predictions/live';
import i18n from '@/i18n';
import LeaderboardScreen from '@/screens/tournaments/LeaderboardScreen';
import MyPredictionsScreen from '@/screens/tournaments/MyPredictionsScreen';
import PickemScreen from '@/screens/tournaments/PickemScreen';

jest.mock('expo-router', () => ({
  router: { push: jest.fn() },
  useLocalSearchParams: () => ({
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

function mockApi(handler: (path: string, options?: RequestInit) => Response) {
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
  await fireEvent.press(await screen.findByRole('button', { name: 'NAVI' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Save answer' }));
  expect(await screen.findByText('Answer saved.')).toBeOnTheScreen();
  resolved = true;
  await act(async () => TestSocket.opened[0].message({ type: 'resync' }));
  expect(await screen.findByText('Correct answer · NAVI')).toBeOnTheScreen();
  expect(screen.getByText('Correct · 30 pts')).toBeOnTheScreen();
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
  expect(await screen.findByText('61 pts')).toBeOnTheScreen();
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
