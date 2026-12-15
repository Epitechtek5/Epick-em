import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import {
  FriendPicks,
  type FriendSubject,
} from '@/components/predictions/FriendPicks';
import { GroupPicks } from '@/components/predictions/GroupPicks';
import { useAuth } from '@/features/auth/session';
import { listFriendPicks } from '@/features/spectators/friend-picks';
import i18n from '@/i18n';

jest.mock('expo-router', () => ({
  useFocusEffect: (callback: React.EffectCallback) => {
    jest.requireActual('react').useEffect(callback, [callback]);
  },
}));
jest.mock('@/features/auth/session', () => ({ useAuth: jest.fn() }));
jest.mock('@/features/predictions/live', () => ({ useLiveUpdates: jest.fn() }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

const previousUrl = process.env.EXPO_PUBLIC_API_URL;
const tournamentId = '3f0e4567-e89b-42d3-a456-426614174000';
const players = [
  { participant_id: 'a', name: 'Falcons' },
  { participant_id: 'b', name: 'Wolves' },
];
const match: FriendSubject = {
  kind: 'match',
  id: 'm',
  tournamentId,
  tournamentName: 'Arena Cup',
  players,
};
const groups = [
  { id: 'friends', name: 'Challengers' },
  { id: 'rivals', name: 'Rivals' },
];
const prediction = {
  id: 'p',
  user_id: 'other',
  username: 'Alice',
  winner_id: 'b',
  score: { winner_games: 2, loser_games: 1 },
};

beforeEach(async () => {
  await i18n.changeLanguage('en');
  process.env.EXPO_PUBLIC_API_URL = 'https://epickem.test/api';
  jest.mocked(useAuth).mockReturnValue({
    token: 'session-token',
    user: { id: 'me', username: 'Camille', role: 'watcher' },
    initializing: false,
    secondFactorRequired: false,
    refreshUser: jest.fn(),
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
  if (previousUrl === undefined) delete process.env.EXPO_PUBLIC_API_URL;
  else process.env.EXPO_PUBLIC_API_URL = previousUrl;
});

function respond(value: unknown, status = 200) {
  return { status, ok: status === 200, json: async () => value } as Response;
}

function mockApi(handler: (path: string) => Response) {
  return jest
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async (request, init) => {
      expect(init?.headers).toEqual(
        expect.objectContaining({ Authorization: 'Bearer session-token' }),
      );
      const path = String(request).replace('https://epickem.test/api', '');
      if (path.startsWith('/groups')) expect(init?.cache).toBe('no-store');
      return handler(path);
    });
}

it.each(['match', 'question'] as const)(
  'requires an explicit lock before returning named %s picks',
  async (kind) => {
    const request = mockApi(() =>
      respond({
        locked: false,
        predictions: [prediction],
        answers: [prediction],
      }),
    );
    const result = await listFriendPicks(
      'session-token',
      'friends',
      tournamentId,
      kind,
      'entry',
    );
    expect(result).toEqual({ locked: false, picks: [] });
    const suffix =
      kind === 'match'
        ? 'matches/entry/predictions'
        : 'pickem/questions/entry/answers';
    expect(request.mock.calls[0][0]).toBe(
      'https://epickem.test/api/groups/friends/tournaments/' +
        tournamentId +
        '/' +
        suffix,
    );
  },
);

it('loads only on demand and updates the named picks after changing groups', async () => {
  const request = mockApi((path) => {
    if (path === '/groups') return respond(groups);
    if (path.startsWith('/groups/friends/'))
      return respond({ locked: true, predictions: [prediction] });
    return respond({
      locked: true,
      predictions: [
        { id: 'p2', user_id: 'me', winner_id: null, ranking: ['a', 'b'] },
      ],
    });
  });
  await render(<FriendPicks subject={match} />);
  expect(request).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByText('Group predictions'));
  expect(await screen.findByText('Wolves · 2–1')).toBeOnTheScreen();
  await fireEvent.press(screen.getByText('Challengers'));
  await fireEvent.press(await screen.findByText('Rivals'));
  expect(await screen.findByText('Falcons › Wolves')).toBeOnTheScreen();
  expect(screen.getByText('You')).toBeOnTheScreen();
  expect(screen.queryByText('Alice')).toBeNull();
});

it('removes private data on resume when membership has been revoked', async () => {
  let removed = false;
  mockApi((path) => {
    if (path === '/groups') return respond(groups);
    return removed
      ? respond({}, 404)
      : respond({ locked: true, predictions: [prediction] });
  });
  const spy = jest.spyOn(AppState, 'addEventListener');
  await render(<FriendPicks subject={match} />);
  await fireEvent.press(screen.getByText('Group predictions'));
  expect(await screen.findByText('Alice')).toBeOnTheScreen();
  removed = true;
  await act(async () => {
    for (const [event, callback] of spy.mock.calls)
      if (event === 'change') callback('active');
  });
  await waitFor(() => expect(screen.queryByText('Alice')).toBeNull());
  expect(screen.queryByText('Challengers')).toBeNull();
  removed = false;
  await fireEvent.press(screen.getByText('Retry'));
  expect(await screen.findByText('Alice')).toBeOnTheScreen();
});

it('renders closed Pick’em booleans and numeric zero without dropping falsy answers', async () => {
  mockApi((path) =>
    path === '/groups'
      ? respond(groups)
      : respond({
          locked: true,
          answers: [
            { id: '1', user_id: 'me', answer: { value: false } },
            { id: '2', user_id: 'other', answer: { value: 0 } },
          ],
        }),
  );
  await render(
    <FriendPicks
      subject={{
        kind: 'question',
        tournamentId,
        tournamentName: 'Arena Cup',
        id: 'q',
        heading: 'Tie-break?',
        question: {
          id: 'q',
          kind: 'yes_no',
          params: {},
          points: 1,
          opens_at: '',
          locks_at: '',
          locked: true,
          upcoming: false,
          expected: 1,
          my_answer: null,
          correct_participant_ids: null,
        },
        participant: () => players[0],
      }}
    />,
  );
  await fireEvent.press(screen.getByText('Group answers'));
  expect(await screen.findByText('No')).toBeOnTheScreen();
  expect(screen.getByText('0')).toBeOnTheScreen();
});

it('keeps the hub group when choosing a match and shows only a lock notice before closure', async () => {
  const request = mockApi((path) => {
    if (path.startsWith('/tournaments?'))
      return respond([{ id: tournamentId, name: 'Arena Cup' }]);
    if (path.startsWith('/agenda?'))
      return respond({
        items: [{ id: 'm', participants: players }],
        next_cursor: null,
      });
    if (path === '/groups') return respond(groups);
    return respond({ locked: false, predictions: [prediction] });
  });
  await render(<GroupPicks groupId="rivals" />);
  await fireEvent.press(screen.getByText('Group predictions'));
  await fireEvent.press(await screen.findByText('Falcons – Wolves'));
  expect(await screen.findByText('Visible after lock')).toBeOnTheScreen();
  expect(screen.queryByText('Alice')).toBeNull();
  expect(request).toHaveBeenCalledWith(
    expect.stringContaining('/groups/rivals/tournaments/'),
    expect.anything(),
  );
});

it('does not show private entry points without a session', async () => {
  const auth = useAuth();
  jest.mocked(useAuth).mockReturnValue({ ...auth, token: null, user: null });
  const request = mockApi(() => respond(groups));
  await render(
    <>
      <FriendPicks subject={match} />
      <GroupPicks groupId="friends" />
    </>,
  );
  expect(screen.queryByText('Group predictions')).toBeNull();
  expect(request).not.toHaveBeenCalled();
});

it('opens an answer from the group, resolves the player name and returns to the question list', async () => {
  mockApi((path) => {
    if (path.startsWith('/tournaments?'))
      return respond([{ id: tournamentId, name: 'Arena Cup' }]);
    if (path.endsWith('/pickem'))
      return respond([{ id: 'q', kind: 'tournament_winner', params: {} }]);
    if (path.includes('/participants?'))
      return respond([{ id: 'a', display_name: 'Falcons' }]);
    if (path === '/groups') return respond([groups[0]]);
    return respond({
      locked: true,
      answers: [{ id: 'p', user_id: 'other', answer: { participant_id: 'a' } }],
    });
  });
  await render(<GroupPicks groupId="friends" />);
  await fireEvent.press(screen.getByText('Pick’em'));
  await fireEvent.press(await screen.findByText('Who will win Arena Cup?'));
  expect(await screen.findByText('Falcons')).toBeOnTheScreen();
  expect(screen.getByText('Challengers')).toBeOnTheScreen();
  await fireEvent.press(screen.getByLabelText('Back'));
  expect(screen.queryByText('Falcons')).toBeNull();
  await fireEvent.press(screen.getByLabelText('Back'));
  expect(screen.queryByText('Group answers')).toBeNull();
});

it('recovers the tournament list and paginates through matches in both directions', async () => {
  let failed = true;
  mockApi((path) => {
    if (path.startsWith('/tournaments?'))
      return failed
        ? respond({}, 400)
        : respond([{ id: tournamentId, name: 'Arena Cup' }]);
    if (path.includes('cursor=second'))
      return respond({
        items: [{ id: 'm2', participants: players.slice(0, 1) }],
      });
    return respond({
      items: [{ id: 'm', participants: players }],
      next_cursor: 'second',
    });
  });
  await render(<GroupPicks groupId="friends" />);
  await fireEvent.press(screen.getByText('Group predictions'));
  const retry = await screen.findByText('Retry');
  failed = false;
  await fireEvent.press(retry);
  await fireEvent.press(await screen.findByText('Next'));
  expect(await screen.findByText('Falcons')).toBeOnTheScreen();
  await fireEvent.press(screen.getByText('Previous'));
  expect(await screen.findByText('Falcons – Wolves')).toBeOnTheScreen();
});

it('skips all named picks for an account outside private groups', async () => {
  const request = mockApi(() => respond([]));
  await render(<FriendPicks subject={match} />);
  await fireEvent.press(screen.getByText('Group predictions'));
  expect(await screen.findByText('No groups yet')).toBeOnTheScreen();
  expect(request).toHaveBeenCalledTimes(1);
  await fireEvent.press(screen.getByLabelText('Back'));
  expect(screen.queryByText('No groups yet')).toBeNull();
});
