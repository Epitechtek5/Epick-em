import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { MatchFollowButton } from '@/components/matches/MatchFollowButton';
import { AppState } from 'react-native';
import { router } from 'expo-router';
import { useAuth } from '@/features/auth/session';
import { authenticatedRequest, ApiError } from '@/lib/api';
import { spectatorsApi, tournamentOptions } from '@/features/spectators/api';
import GroupsScreen from '@/app/(authenticated)/groups';
import AwardsScreen from '@/app/(authenticated)/awards';
import ScoreHistoryScreen from '@/app/(authenticated)/score-history';
import LeaderboardScreen from '@/screens/tournaments/LeaderboardScreen';
import i18n from '@/i18n';

let mockParams: Record<string, string> = {};
let mockRefresh: () => unknown;
let mockTopic: unknown;
jest.mock('expo-router', () => ({
  router: { push: jest.fn() },
  useLocalSearchParams: () => mockParams,
  useFocusEffect: (callback: React.EffectCallback) =>
    jest.requireActual('react').useEffect(callback, [callback]),
}));
jest.mock('@/features/auth/session', () => ({ useAuth: jest.fn() }));
jest.mock('@/features/predictions/live', () => ({
  useLiveUpdates: (
    _topic: unknown,
    _events: unknown,
    refresh: () => unknown,
  ) => {
    mockTopic = _topic;
    mockRefresh = refresh;
    return true;
  },
}));
jest.mock('@/lib/api', () => ({
  ...jest.requireActual('@/lib/api'),
  authenticatedRequest: jest.fn(),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

const me = '11111111-1111-4111-8111-111111111111';
const groupId = '22222222-2222-4222-8222-222222222222';
const tournamentId = '33333333-3333-4333-8333-333333333333';
const other = '44444444-4444-4444-8444-444444444444';
const group = {
  id: groupId,
  name: 'Challengers',
  owner_id: other,
  members: [{ user_id: me, username: 'Camille' }],
};
const cup = { id: tournamentId, name: 'Arena Cup' };
const request = jest.mocked(authenticatedRequest);
const row = { user_id: me, username: 'Camille', rank: 1, points: 40 };
let joined: boolean, corrected: boolean;

beforeEach(async () => {
  await i18n.changeLanguage('en');
  mockParams = {};
  joined = true;
  corrected = false;
  jest.mocked(useAuth).mockReturnValue({
    token: 'session',
    user: { id: me, username: 'Camille' },
  } as ReturnType<typeof useAuth>);
  request.mockImplementation(async (path, options) => {
    expect(options?.headers).toEqual(
      expect.objectContaining({ Authorization: 'Bearer session' }),
    );
    if (path === '/groups') return joined ? [group] : [];
    if (
      path === '/groups/' + groupId + '/members/' + me &&
      options?.method === 'DELETE'
    ) {
      joined = false;
      return undefined;
    }
    if (path === '/seasons')
      return [
        { id: other, name: 'Autumn' },
        { id: tournamentId, name: 'Winter' },
      ];
    if (path === '/tournaments/' + tournamentId) return cup;
    if (path === '/agenda?tournament_id=' + tournamentId)
      return {
        items: [
          { id: 'm', participants: [{ name: 'Falcons' }, { name: 'Wolves' }] },
        ],
      };
    if (path.startsWith('/tournaments?'))
      return [cup, { id: other, name: 'Summer Cup' }];
    if (path.includes('/leaderboard?'))
      return corrected
        ? [
            { ...row, user_id: other, username: 'Alex' },
            { ...row, rank: 2, points: 20 },
          ]
        : [
            row,
            { ...row, rank: 2, user_id: other, username: 'Alex', points: 20 },
          ];
    if (path === '/me/awards?include_revoked=true')
      return ['streak', 'best_predictor'].map((kind) => ({
        kind,
        level: kind === 'streak' ? 3 : 0,
        tournament_id: tournamentId,
        revoked_at: corrected ? '2026-10-12' : null,
      }));
    if (path.startsWith('/me/score-history?'))
      return [
        {
          id: 1,
          tournament_id: tournamentId,
          subject_id: 'match',
          old_points: 10,
          new_points: 0,
          source: 'prediction',
          reason: 'correction',
          created_at: '2026-10-11',
        },
        {
          id: 2,
          tournament_id: tournamentId,
          subject_id: 'question',
          old_points: 0,
          new_points: 4,
          source: 'answer',
          reason: 'result',
          created_at: '2026-10-12',
        },
      ];
    if (path === '/predictions?include_context=true')
      return [
        { match_id: 'match', context: { match_number: 7, step_id: groupId } },
      ];
    if (path === '/tournaments/' + tournamentId + '/pickem')
      return [{ id: 'question', kind: 'tournament_winner', params: {} }];
    throw new Error('Unexpected request ' + path);
  });
});
afterEach(() => jest.restoreAllMocks());

it('selects tournament, season and private ranks and reconciles corrections and revoked access', async () => {
  await render(<LeaderboardScreen />);
  await screen.findByText('Camille (you)');
  await fireEvent.press(screen.getByText('Tournament'));
  await screen.findByLabelText('Tournament: Arena Cup');
  await fireEvent.press(screen.getByText('Season'));
  await screen.findByLabelText('Season: Autumn');
  await fireEvent.press(screen.getByLabelText('Season: Autumn'));
  await fireEvent.press(screen.getByRole('radio', { name: 'Winter' }));
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith(
      '/seasons/' + tournamentId + '/leaderboard?limit=21&offset=0',
      expect.anything(),
    ),
  );
  await fireEvent.press(screen.getByText('Group'));
  await screen.findByText('Challengers');
  expect(screen.getByLabelText('#1, Camille, 40 pts')).toBeOnTheScreen();
  corrected = true;
  await act(async () => {
    await mockRefresh();
  });
  expect(screen.getByLabelText('#2, Camille, 20 pts')).toBeOnTheScreen();
  await fireEvent.press(screen.getByText('My points · -20 pts'));
  expect(router.push).toHaveBeenCalledWith(
    expect.objectContaining({ pathname: '/(authenticated)/score-history' }),
  );
  await fireEvent.press(screen.getByText('Camille (you)'));
  expect(router.push).toHaveBeenCalledWith(
    expect.objectContaining({ pathname: '/(authenticated)/score-history' }),
  );
  await fireEvent.press(screen.getByText('My groups'));
  expect(router.push).toHaveBeenCalledWith({
    pathname: '/(authenticated)/groups',
    params: { groupId },
  });
  await fireEvent.press(screen.getByText('Rewards'));
  expect(router.push).toHaveBeenCalledWith(
    expect.objectContaining({ pathname: '/(authenticated)/awards' }),
  );
  joined = false;
  await act(async () => {
    await mockRefresh();
  });
  expect(screen.queryByText('Challengers')).toBeNull();
  expect(screen.queryByText('Camille (you)')).toBeNull();
});
it('keeps live private standings, points and friend picks in the opened tournament', async () => {
  mockParams = { scope: 'group', tournamentId };
  await render(<LeaderboardScreen />);
  await screen.findByText('Challengers · Arena Cup');
  const path =
    '/groups/' +
    groupId +
    '/leaderboard?limit=21&offset=0&tournament_id=' +
    tournamentId;
  expect(request).toHaveBeenCalledWith(
    path,
    expect.objectContaining({ cache: 'no-store' }),
  );
  expect(mockTopic).toBe('tournament:' + tournamentId);
  corrected = true;
  await act(async () => {
    await mockRefresh();
  });
  expect(screen.getByLabelText('#2, Camille, 20 pts')).toBeOnTheScreen();
  const adjustment = screen.getByText('My points · -20 pts');
  expect(adjustment).toHaveProp('accessibilityLiveRegion', 'polite');
  await fireEvent.press(adjustment);
  expect(router.push).toHaveBeenCalledWith({
    pathname: '/(authenticated)/score-history',
    params: { tournamentId },
  });
  await fireEvent.press(screen.getByText('Rewards'));
  expect(router.push).toHaveBeenCalledWith({
    pathname: '/(authenticated)/awards',
    params: { tournamentId },
  });
  await fireEvent.press(screen.getByText('Tournament'));
  await screen.findByText('Arena Cup');
  await fireEvent.press(screen.getByText('Group'));
  await screen.findByText('Challengers · Arena Cup');
  await fireEvent.press(screen.getByText('Group predictions'));
  await screen.findByText('Falcons – Wolves');
  expect(request).not.toHaveBeenCalledWith(
    expect.stringMatching(/^\/tournaments\?/),
    expect.anything(),
  );
});

it('applies the tournament filter while looking up an off-page group rank', async () => {
  request
    .mockResolvedValueOnce(Array(21).fill({ ...row, user_id: other }))
    .mockResolvedValueOnce([{ ...row, rank: 22 }]);
  const api = spectatorsApi('session');
  const board = await api.rankings('group', groupId, 0, me, tournamentId);
  expect(board.mine?.rank).toEqual(22);
  expect(request).toHaveBeenLastCalledWith(
    '/groups/' +
      groupId +
      '/leaderboard?limit=100&offset=21&tournament_id=' +
      tournamentId,
    expect.objectContaining({ cache: 'no-store' }),
  );
  await expect(
    api.rankings('group', groupId, 0, me, '../other'),
  ).rejects.toThrow('Invalid UUID');
});

it('keeps a foreign group inaccessible even when another membership exists', async () => {
  mockParams = { scope: 'group', groupId: other };
  await render(<LeaderboardScreen />);
  await screen.findByText('Group unavailable');
  expect(request).not.toHaveBeenCalledWith(
    expect.stringContaining('/leaderboard'),
    expect.anything(),
  );
});
it('requires confirmation before leaving and clears the private view', async () => {
  await render(<GroupsScreen />);
  await fireEvent.press(await screen.findByText('Rankings'));
  expect(router.push).toHaveBeenCalledWith({
    pathname: '/(authenticated)/leaderboard',
    params: { scope: 'group', groupId },
  });
  await fireEvent.press(screen.getByText('Leave group'));
  expect(joined).toBe(true);
  expect(screen.getByText('Leave this group?')).toBeOnTheScreen();
  await fireEvent.press(screen.getByText('Cancel'));
  expect(joined).toBe(true);
  await fireEvent.press(screen.getByText('Leave group'));
  await fireEvent.press(screen.getByText('Leave group'));
  await screen.findByText('No groups yet');
  expect(screen.queryByText('Challengers')).toBeNull();
  expect(joined).toBe(false);
  await fireEvent.press(screen.getByText('Invitations'));
  expect(router.push).toHaveBeenCalledWith('/(authenticated)/invitations');
});
it('respects ownership and reports a failed departure', async () => {
  request.mockResolvedValueOnce([{ ...group, owner_id: me }]);
  const first = await render(<GroupsScreen />);
  await screen.findByText('Challengers');
  expect(screen.queryByText('Leave group')).toBeNull();
  await first.unmount();
  await render(<GroupsScreen />);
  await fireEvent.press(await screen.findByText('Leave group'));
  request.mockRejectedValueOnce(new ApiError(403, 'Forbidden'));
  await fireEvent.press(screen.getByText('Leave group'));
  expect(screen.getByText('Challengers')).toBeOnTheScreen();
  expect(
    screen.getByText('You do not have permission to perform this action.'),
  ).toBeOnTheScreen();
});
it('exposes changed streaks and titles to screen readers on resume', async () => {
  const listeners = jest.spyOn(AppState, 'addEventListener');
  await render(<AwardsScreen />);
  await screen.findByLabelText('3 in a row, Earned');
  expect(screen.getByLabelText('Best predictor, Earned')).toBeOnTheScreen();
  corrected = true;
  const callback = listeners.mock.calls.find(
    ([name]) => name === 'change',
  )?.[1];
  await act(async () => {
    callback?.('active');
  });
  expect(await screen.findByLabelText('3 in a row, Revoked')).toHaveProp(
    'accessibilityLiveRegion',
    'polite',
  );
  expect(
    screen.getByLabelText('Best predictor, Title revoked after correction'),
  ).toHaveProp('accessibilityLiveRegion', 'polite');
  await fireEvent.press(screen.getByText('My points'));
  expect(router.push).toHaveBeenCalledWith({
    pathname: '/(authenticated)/score-history',
    params: { tournamentId },
  });
});
it('explains awards and deductions from a question and a match', async () => {
  mockParams = { tournamentId };
  await render(<ScoreHistoryScreen />);
  await screen.findByText('Correction · 10 → 0 pts');
  expect(screen.getByText('-10 pts')).toBeOnTheScreen();
  expect(screen.getByText('+4 pts')).toBeOnTheScreen();
  await fireEvent.press(screen.getByText('Rewards'));
  expect(router.push).toHaveBeenCalledWith({
    pathname: '/(authenticated)/awards',
    params: { tournamentId },
  });
});
it('finds an off-page rank and reads full history using its server cursor', async () => {
  const api = spectatorsApi('session');
  const entry = { ...row, user_id: other };
  request
    .mockResolvedValueOnce(Array(21).fill(entry))
    .mockResolvedValueOnce([{ ...row, rank: 22 }]);
  const ranking = await api.rankings('group', groupId, 0, me);
  expect(ranking.mine?.rank).toBe(22);
  expect(ranking.rows).toHaveLength(20);
  expect(request).toHaveBeenLastCalledWith(
    '/groups/' + groupId + '/leaderboard?limit=100&offset=21',
    expect.objectContaining({ cache: 'no-store' }),
  );
  request
    .mockResolvedValueOnce(Array(500).fill({ id: 900 }))
    .mockResolvedValueOnce([{ id: 999 }]);
  expect((await api.history())[0].id).toBe(999);
  expect(request).toHaveBeenLastCalledWith(
    '/me/score-history?limit=500&after=900',
    expect.anything(),
  );
  request.mockResolvedValueOnce(Array(500).fill({ id: 0 }));
  await expect(api.history()).rejects.toThrow('Invalid score history cursor');
  request.mockResolvedValueOnce(Array(100).fill(cup)).mockResolvedValueOnce([]);
  expect(await tournamentOptions('session')).toHaveLength(100);
  expect(() => api.group('../outside')).toThrow();
});

it('follows and unfollows only the selected match and waits for acknowledgement', async () => {
  const followPath =
    '/tournaments/' + tournamentId + '/matches/' + other + '/follow';
  request.mockResolvedValueOnce([
    { tournament_id: tournamentId, match_id: null },
    { tournament_id: tournamentId, match_id: groupId },
  ]);
  await render(
    <MatchFollowButton tournamentId={tournamentId} matchId={other} />,
  );
  const button = await screen.findByRole('button', { name: 'Follow' });
  expect(request).toHaveBeenCalledWith(
    '/me/follows',
    expect.objectContaining({
      method: 'GET',
      headers: expect.objectContaining({ Authorization: 'Bearer session' }),
    }),
  );
  request.mockResolvedValueOnce(undefined);
  await fireEvent.press(button);
  expect(request).toHaveBeenLastCalledWith(
    followPath,
    expect.objectContaining({ method: 'PUT' }),
  );
  request.mockRejectedValueOnce(new ApiError(403, 'Denied'));
  await fireEvent.press(
    await screen.findByRole('button', { name: 'Following' }),
  );
  expect(await screen.findByRole('alert')).toBeOnTheScreen();
  request.mockResolvedValueOnce(undefined);
  await fireEvent.press(screen.getByRole('button', { name: 'Following' }));
  expect(request).toHaveBeenLastCalledWith(
    followPath,
    expect.objectContaining({ method: 'DELETE' }),
  );
  expect(await screen.findByText('Follow')).toBeOnTheScreen();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('restores a match follow and allows retry when the initial read fails', async () => {
  request
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce([{ tournament_id: tournamentId, match_id: other }]);
  await render(
    <MatchFollowButton tournamentId={tournamentId} matchId={other} />,
  );
  await fireEvent.press(await screen.findByText(i18n.t('common.retry')));
  expect(await screen.findByText('Following')).toBeOnTheScreen();
});

it('pins the exact ledger event and opens its question or tournament rank', async () => {
  mockParams = { tournamentId, ledgerId: '2' };
  await render(<ScoreHistoryScreen />);
  const entry = await screen.findByRole('button', { selected: true });
  expect(entry).toHaveTextContent(/\+4 pts$/);
  expect(screen.getAllByText('+4 pts')).toHaveLength(1);
  expect(screen.getByText('-10 pts')).toBeOnTheScreen();
  await fireEvent.press(entry);
  expect(router.push).toHaveBeenCalledWith({
    pathname: '/(authenticated)/tournaments/[tournamentId]/pickem',
    params: { tournamentId, questionId: 'question' },
  });
  await fireEvent.press(screen.getByText('My rank'));
  expect(router.push).toHaveBeenCalledWith({
    pathname: '/(authenticated)/tournaments/[tournamentId]/leaderboard',
    params: { tournamentId },
  });
});

it('does not silently select an unrelated ledger event', async () => {
  mockParams = { tournamentId, ledgerId: '42' };
  await render(<ScoreHistoryScreen />);
  expect(
    await screen.findByText('This points change is no longer available.'),
  ).toBeOnTheScreen();
  expect(screen.queryByRole('button', { selected: true })).toBeNull();
});

it('returns from the most recent points change to its match', async () => {
  mockParams = { tournamentId, matchId: 'match' };
  await render(<ScoreHistoryScreen />);
  const entry = await screen.findByRole('button', { selected: true });
  expect(entry).toHaveTextContent(/-10 pts$/);
  await fireEvent.press(entry);
  expect(router.push).toHaveBeenCalledWith({
    pathname:
      '/(authenticated)/tournaments/[tournamentId]/steps/[stepId]/matches/[matchId]',
    params: { tournamentId, stepId: groupId, matchId: 'match' },
  });
});
