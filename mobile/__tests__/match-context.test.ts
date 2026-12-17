import { AccessibilityInfo, AppState } from 'react-native';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { useLocalSearchParams } from 'expo-router';
import { useAuth } from '@/features/auth/session';
import {
  loadIdentities,
  matchError,
  useMatchContext,
} from '@/features/matches/context';
import { loadResultConfig } from '@/features/matches/results';
import {
  historicalScores,
  describeValues,
} from '@/features/matches/workflow-types';
import { stepErrorKey } from '@/features/steps/errors';
import { ApiError, configureSessionRequest } from '@/lib/api';
import { session } from './fixtures/tournament';
import {
  alice,
  bob,
  context,
  game,
  match,
  matchId,
  player,
  stepId,
  tournamentId,
} from './fixtures/match-games';

jest.mock('expo-router', () => ({
  useLocalSearchParams: jest.fn(),
  useFocusEffect: (focus: () => void | (() => void)) =>
    jest.requireActual('react').useEffect(focus, [focus]),
}));
jest.mock('@/features/auth/session', () => ({ useAuth: jest.fn() }));

const base = '/tournaments/' + tournamentId;
const step = base + '/steps/' + stepId;
const matches = step + '/matches';
const stats = '/games/' + match.game_id + '/stats';
const participants = [
  { id: alice, tournament_team_id: stepId },
  { id: bob, user_id: bob },
  { id: 'guest', display_name: 'Guest' },
  { id: 'absent', user_id: alice },
];
const score = {
  participant_id: alice,
  stats: { total: { wins: 3 }, players: { [player]: { wins: 1 } } },
};
let routes: Record<string, unknown>;
beforeEach(() => {
  jest.clearAllMocks();
  process.env.EXPO_PUBLIC_API_URL = 'https://api.example.test';
  jest.mocked(useAuth).mockReturnValue({
    ...session,
    refreshUser: jest.fn().mockResolvedValue(undefined),
  });
  jest
    .mocked(useLocalSearchParams)
    .mockReturnValue({ tournamentId, stepId, matchId });
  routes = {
    [step]: context.step,
    [step + '/ranking']: [],
    [base + '/participants']: participants,
    [matches]: [match],
    [matches + '/' + matchId]: {
      ...match,
      participants: [score],
      games: [{ ...game, participants: [score] }],
    },
    [matches + '?status=finished']: [],
    [stats]: [{ key: 'wins' }],
    [base + '/scoring-rules']: [],
    ['/tournament-teams/' + stepId]: { name: 'Falcons' },
    ['/tournament-teams/' + stepId + '/members']: [
      { user_id: player },
      { user_id: alice },
    ],
    ['/user/' + player]: { username: 'Captain' },
    ['/user/' + bob]: { username: 'Bob' },
    ['/user/' + alice]: new ApiError(404, 'missing'),
  };
  globalThis.fetch = jest.fn(async (url: RequestInfo | URL) => {
    const { pathname, search } = new URL(String(url));
    const key = Object.hasOwn(routes, pathname + search)
      ? pathname + search
      : pathname;
    if (!Object.hasOwn(routes, key))
      throw new Error('Unexpected request ' + key);
    const value = routes[key];
    return {
      ok: !(value instanceof ApiError),
      status: value instanceof ApiError ? value.status : 200,
      json: async () => value,
    } as Response;
  });
});

it('reconciles an open bracket on results, resync and resume and only announces changed scores', async () => {
  const socket = {
    close: jest.fn(),
    send: jest.fn(),
    onmessage: undefined as ((message: { data: string }) => void) | undefined,
  };
  const connection = jest
    .spyOn(globalThis, 'WebSocket')
    .mockImplementation(() => socket as unknown as WebSocket);
  const announce = jest
    .spyOn(AccessibilityInfo, 'announceForAccessibility')
    .mockImplementation(() => {});
  const states = jest.mocked(AppState.addEventListener);
  try {
    const topic = 'tournament:' + tournamentId;
    const event = async (message: object) =>
      act(async () => {
        socket.onmessage?.({ data: JSON.stringify(message) });
      });
    const { result, unmount } = await renderHook(() =>
      useMatchContext(undefined, undefined, { tournamentId, stepId }, 'list'),
    );
    await waitFor(() => expect(result.current.data?.visible).toEqual([match]));
    await event({ type: 'ready' });
    expect(socket.send).toHaveBeenCalledWith(
      JSON.stringify({ type: 'subscribe', topic }),
    );
    await event({ type: 'subscribed', topic });
    expect(result.current.live).toBe(true);
    const changed = (points: number) => [
      {
        ...match,
        participants: match.participants.map((p) => ({ ...p, points })),
      },
    ];
    routes[matches] = changed(10);
    await event({
      type: 'event',
      event: 'tournament.updated',
      topic: 'tournament:another',
    });
    await event({ type: 'event', event: 'predictions.updated', topic });
    expect(result.current.data?.visible).toEqual([match]);
    await event({ type: 'event', event: 'tournament.updated', topic });
    await waitFor(() =>
      expect(result.current.data?.visible).toEqual(changed(10)),
    );
    await event({ type: 'resync' });
    expect(announce).toHaveBeenCalledTimes(1);
    routes[matches] = changed(3);
    await event({ type: 'resync' });
    await waitFor(() =>
      expect(result.current.data?.visible).toEqual(changed(3)),
    );
    expect(announce).toHaveBeenCalledTimes(2);
    const changeState = async (state: 'background' | 'active') =>
      act(async () => {
        for (const [type, dispatch] of states.mock.calls)
          if (type === 'change') dispatch(state);
      });
    await changeState('background');
    routes[matches] = changed(5);
    await changeState('active');
    await waitFor(() =>
      expect(result.current.data?.visible).toEqual(changed(5)),
    );
    await unmount();
    expect(socket.close).toHaveBeenCalledTimes(2);
  } finally {
    connection.mockRestore();
    announce.mockRestore();
  }
});

it('keeps the filtered list separate and resolves team, player and game roster identities', async () => {
  const { result } = await renderHook(() =>
    useMatchContext(undefined, 'finished'),
  );
  await waitFor(() => expect(result.current.data).not.toBeNull());
  const loaded = result.current.data!;
  expect(loaded).toMatchObject({
    matches: [match],
    visible: [],
    names: { [alice]: 'Falcons', [bob]: 'Bob', guest: 'Guest' },
    playerNames: { [player]: 'Captain' },
    statDefinitions: [{ key: 'wins' }],
  });
  expect(loaded.names.absent).toBeUndefined();
  expect(
    jest
      .mocked(fetch)
      .mock.calls.filter(([url]) => String(url).endsWith('/user/' + player)),
  ).toHaveLength(1);
  await expect(loadResultConfig('token', loaded, match)).resolves.toMatchObject(
    {
      rosters: {
        [alice]: [
          { id: player, name: 'Captain' },
          { id: alice, name: null },
        ],
        [bob]: null,
      },
    },
  );
});

it('loads unfiltered matches without requesting an individual match', async () => {
  jest.mocked(useLocalSearchParams).mockReturnValue({ tournamentId, stepId });
  const { result } = await renderHook(() => useMatchContext());
  await waitFor(() => expect(result.current.data?.visible).toEqual([match]));
  expect(result.current.data).toMatchObject({
    match: null,
    playerNames: {},
    statDefinitions: [],
  });
});

it.each([stats, '/user/' + player, '/tournament-teams/' + stepId])(
  'propagates expired credentials from %s',
  async (path) => {
    routes[path] = new ApiError(401, 'expired');
    const { result } = await renderHook(() => useMatchContext());
    await waitFor(() =>
      expect(result.current.error).toBe('errors.unauthorized'),
    );
    expect(result.current.data).toBeNull();
  },
);

it('retains the match when optional statistics and player names are unavailable', async () => {
  routes[stats] = new ApiError(500, 'unavailable');
  routes['/user/' + player] = new ApiError(404, 'not found');
  const { result } = await renderHook(() => useMatchContext());
  await waitFor(() => expect(result.current.data?.match?.id).toBe(matchId));
  expect(result.current.data).toMatchObject({
    playerNames: {},
    statDefinitions: [],
  });
  routes[base + '/participants'] = new ApiError(500, 'unavailable');
  await expect(loadIdentities('token', tournamentId)).rejects.toMatchObject({
    status: 500,
  });
});

it.each([
  [new Error(), 'errors.network', 'errors.network'],
  [
    new ApiError(400, '', '', ['unknown', 'round', 'rules']),
    'matches.validation.round',
    'steps.advanced.invalidRules',
  ],
  [new ApiError(400, ''), 'matches.invalidRequest', 'errors.invalid'],
  [new ApiError(401, ''), 'errors.unauthorized', 'errors.unauthorized'],
  [new ApiError(403, ''), 'errors.forbidden', 'errors.forbidden'],
  [new ApiError(404, ''), 'matches.notFound', 'steps.errors.notFound'],
  [new ApiError(409, ''), 'matches.conflict', 'steps.errors.conflict'],
  [
    new ApiError(409, '', 'externally_managed'),
    'external.readOnly',
    'steps.errors.conflict',
  ],
  [new ApiError(500, ''), 'errors.server', 'errors.server'],
])(
  'maps server errors to stage and match feedback (%#)',
  (error, matchKey, stepKey) => {
    expect(matchError(error)).toBe(matchKey);
    expect(stepErrorKey(error)).toBe(stepKey);
  },
);

it('reads current and historical score formats and displays named per-player statistics', () => {
  expect(historicalScores(null)).toEqual([]);
  expect(historicalScores({ results: false })).toEqual([]);
  expect(historicalScores({ participants: [null, {}, score] })).toEqual([
    score,
  ]);
  expect(historicalScores({ results: [score] })).toEqual([score]);
  expect(
    describeValues(
      {
        total: { mvp: player, map: 'a', malformed: false },
        players: {
          [bob]: { wins: 1 },
          outsider: { mvp: 'missing' },
          ignored: [],
        },
      },
      [
        { key: 'mvp', name: 'MVP', type: 'mvp' },
        { key: 'map', name: 'Map', options: [{ key: 'a', label: 'Arena' }] },
      ],
      { [player]: 'Captain', [bob]: 'Bob' },
    ),
  ).toEqual([
    { label: 'MVP', value: 'Captain' },
    { label: 'Map', value: 'Arena' },
    { label: 'Bob · wins', value: '1' },
    { label: '— · MVP', value: '—' },
  ]);
  expect(describeValues({ wins: 2 }, [], {})).toEqual([
    { label: 'wins', value: '2' },
  ]);
});

it('loads the match screen with a single projected GET without reading unrelated identities or fixtures', async () => {
  const matchPath = matches + '/' + matchId + '?include_context=true';
  routes = {
    [matchPath]: {
      ...match,
      group_id: 'g',
      context: {
        step: context.step,
        names: { [alice]: 'Alice' },
        numbers: { [matchId]: 7 },
        group_index: 2,
      },
    },
  };
  const { result } = await renderHook(() =>
    useMatchContext(undefined, undefined, undefined, 'detail'),
  );
  await waitFor(() => expect(result.current.data?.match?.id).toBe(matchId));
  expect(result.current.data).toMatchObject({
    groups: [{ group_id: 'g', index: 2 }],
    names: { [alice]: 'Alice' },
  });
  expect(fetch).toHaveBeenCalledTimes(1);
});

it.each([
  'complete',
  'missing-detail',
  'missing-stats',
  'missing-player',
] as const)(
  'uses only a complete fresh %s snapshot on the first match render',
  async (state) => {
    const matchPath = matches + '/' + matchId + '?include_context=true';
    const userPath = '/user/' + player;
    const cached = new Map<string, unknown>([
      [
        matchPath,
        {
          ...match,
          participants: [
            {
              ...match.participants[0],
              stats: {
                total: { kills: 3 },
                players: { [player]: { kills: 3 } },
              },
            },
          ],
          context: {
            step: context.step,
            names: { [alice]: 'Alice' },
            numbers: { [matchId]: 2 },
            group_index: null,
          },
        },
      ],
      [stats, [{ key: 'kills', name: 'Eliminations' }]],
      [userPath, { username: 'Captain' }],
    ]);
    if (state === 'missing-detail') cached.delete(matchPath);
    if (state === 'missing-stats') cached.delete(stats);
    if (state === 'missing-player') cached.delete(userPath);
    const read = <T>(token: string, path: string) =>
      token === session.token ? (cached.get(path) as T | undefined) : undefined;
    configureSessionRequest(
      () => new Promise<never>(() => {}),
      undefined,
      read,
    );
    try {
      const { result } = await renderHook(() =>
        useMatchContext(undefined, undefined, undefined, 'detail'),
      );
      if (state === 'complete') {
        expect(result.current.loading).toBe(false);
        expect(result.current.data).toMatchObject({
          match: { id: matchId, context: { numbers: { [matchId]: 2 } } },
          statDefinitions: [{ name: 'Eliminations' }],
          playerNames: { [player]: 'Captain' },
        });
      } else {
        expect(result.current.loading).toBe(true);
        expect(result.current.data).toBeNull();
      }
    } finally {
      configureSessionRequest(null);
    }
  },
);
