import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { AppState } from 'react-native';
import { useAuth } from '../src/features/auth/session';
import { authenticatedRequest } from '../src/lib/api';
import {
  alertTarget,
  findPushAlert,
  type AlertItem,
} from '../src/features/notifications/inbox';
import {
  InvitationActivityProvider,
  InvitationActivityBanner,
} from '../src/features/invitations/activity';
import { ActivityBell } from '../src/components/ActivityBell';
import ActivityScreen from '../src/screens/invitations/ActivityScreen';
import i18n from '../src/i18n';

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), navigate: jest.fn() },
  useFocusEffect: (fn: () => void) =>
    jest.requireActual<typeof import('react')>('react').useEffect(fn, [fn]),
}));
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn().mockResolvedValue(null),
  setItemAsync: jest.fn().mockResolvedValue(null),
}));
jest.mock('expo-notifications', () => ({
  getPermissionsAsync: jest.fn().mockResolvedValue({ granted: false }),
  setBadgeCountAsync: jest.fn().mockResolvedValue(true),
  addNotificationReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
}));
jest.mock('../src/features/auth/session', () => ({ useAuth: jest.fn() }));
jest.mock('../src/lib/api', () => ({
  authenticatedRequest: jest.fn(),
  invalidateQueries: jest.fn(),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 0 }),
}));
const id = '22222222-2222-4222-8222-222222222222';
const second = '33333333-3333-4333-8333-333333333333';
const payload = {
  tournament_id: id,
  tournament_name: 'Arena',
  question_id: second,
  step_id: second,
  match_id: id,
  ledger_id: 12,
  reason: 'subject_removed',
  points: '10',
  locks_at: '2099-01-01T10:00:00Z',
};
const points: AlertItem = {
  id,
  kind: 'prediction.points',
  read_at: null,
  created_at: '2026-01-01T10:00:00Z',
  payload,
};
const cancelled = { ...points, id: second, kind: 'pickem.question_cancelled' };
const request = jest.mocked(authenticatedRequest);
let items: AlertItem[];
function login(account: string) {
  jest.mocked(useAuth).mockReturnValue({
    user: { id: account, username: 'Camille' },
    token: 'access',
  } as ReturnType<typeof useAuth>);
}
beforeEach(async () => {
  await i18n.changeLanguage('en');
  login(id);
  items = [points, cancelled];
  request.mockImplementation(async (path) => {
    if (path.startsWith('/invitations?'))
      return { items: [], total: path.includes('incoming') ? 1 : 0 };
    if (path.endsWith('/unread'))
      return { total: items.filter((i) => !i.read_at).length };
    if (path.endsWith('/read-all') || path.endsWith('/read')) {
      items = items.map((i) =>
        path.endsWith('/read-all') || path.endsWith('/' + i.id + '/read')
          ? { ...i, read_at: 'now' }
          : i,
      );
      return;
    }
    if (path.includes('/matches/'))
      return {
        id,
        status: 'finished',
        context: { names: { [id]: 'Nova', [second]: 'Wolves' } },
        participants: [
          { participant_id: id, result: 'win' },
          { participant_id: second },
        ],
      };
    return path.endsWith('offset=30') ? items.slice(30) : items.slice(0, 30);
  });
});
const app = (
  <InvitationActivityProvider>
    <ActivityBell />
    <ActivityScreen />
  </InvitationActivityProvider>
);
it('combines the server count with invitations once and preserves pending invitations on read-all', async () => {
  await render(app);
  await fireEvent.press(await screen.findByLabelText('Activity, 3 unread'));
  expect(router.navigate).toHaveBeenCalledWith('/(authenticated)/activity');
  expect(screen.getByText('In-app alerts only')).toBeTruthy();
  await fireEvent.press(screen.getByText('+10 pts'));
  await screen.findByLabelText('Activity, 2 unread');
  expect(router.push).toHaveBeenCalledWith({
    pathname: '/(authenticated)/score-history',
    params: { tournamentId: id, ledgerId: '12' },
  });
  expect(request).toHaveBeenCalledWith(
    '/me/notifications/' + id + '/read',
    expect.objectContaining({ method: 'POST' }),
  );
  await fireEvent.press(screen.getByText('Mark alerts read'));
  await screen.findByLabelText('Activity, 1 unread');
  expect(Notifications.setBadgeCountAsync).toHaveBeenLastCalledWith(1);
  await fireEvent.press(screen.getByText('Question cancelled'));
  expect(router.push).toHaveBeenCalledWith({
    pathname: '/(authenticated)/tournaments/[tournamentId]/pickem',
    params: { tournamentId: id, questionId: second },
  });
});
it('keeps unread items on failure, retries and resets for another account', async () => {
  const view = await render(app);
  await screen.findByLabelText('Activity, 3 unread');
  request.mockRejectedValueOnce(new Error('offline'));
  await fireEvent.press(screen.getByText('+10 pts'));
  await screen.findByText('Could not sync alerts.');
  expect(router.push).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByText('Retry'));
  items = [];
  login(second);
  await view.rerender(
    <InvitationActivityProvider>
      <ActivityBell />
      <ActivityScreen />
    </InvitationActivityProvider>,
  );
  await screen.findByLabelText('Activity, 1 unread');
  expect(screen.queryByText('+10 pts')).toBeNull();
  await view.unmount();
  expect(Notifications.setBadgeCountAsync).toHaveBeenLastCalledWith(0);
});
it('promotes only one open reminder and links to the match', async () => {
  items = [{ ...points, kind: 'prediction.reminder' }];
  await render(app);
  await screen.findByText('Nova');
  expect(screen.getAllByText('Wolves')).toHaveLength(1);
  await fireEvent.press(screen.getByText('Predict'));
  await waitFor(() =>
    expect(router.push).toHaveBeenCalledWith(alertTarget(items[0])),
  );
});
it('refreshes on resume and opens a foreground event once', async () => {
  const listener = jest.mocked(AppState.addEventListener);
  items = [];
  await render(
    <InvitationActivityProvider>
      <ActivityBell />
      <InvitationActivityBanner />
    </InvitationActivityProvider>,
  );
  await screen.findByLabelText('Activity, 1 unread');
  items = [cancelled];
  const resume = listener.mock.calls.find(([key]) => key === 'change')?.[1];
  await act(async () => {
    resume?.('active');
  });
  await screen.findByLabelText('Activity, 2 unread');
  const notify = jest.mocked(Notifications.addNotificationReceivedListener).mock
    .calls[0][0];
  await act(async () => {
    notify({} as Notifications.Notification);
  });
  await fireEvent.press(await screen.findByText('Question cancelled · Arena'));
  await screen.findByLabelText('Activity, 1 unread');
  expect(router.push).toHaveBeenCalledTimes(1);
});
it('matches only owned events across pages and rejects invalid destinations', async () => {
  const data = { ...payload, kind: points.kind, ledger_id: '12' };
  request
    .mockResolvedValueOnce(Array(30).fill(cancelled))
    .mockResolvedValueOnce([points]);
  expect(await findPushAlert('access', data, () => true)).toEqual(points);
  expect(
    await findPushAlert('access', { ...data, ledger_id: 13 }, () => true),
  ).toBeUndefined();
  expect(
    alertTarget({ ...points, payload: { ...payload, ledger_id: '../' } }),
  ).toBeNull();
  expect(alertTarget({ ...points, kind: 'award.granted' })).toBe(
    '/(authenticated)/awards',
  );
  expect(alertTarget({ ...points, kind: 'unsupported' })).toBeNull();
});

it('loads the next inbox page, shows corrections and retries a failed request', async () => {
  items = [
    ...Array.from({ length: 30 }, (_, index) => ({
      ...points,
      id: String(index),
    })),
    {
      ...cancelled,
      kind: 'pickem.points',
      payload: { ...payload, old_points: '15' },
    },
  ];
  await render(app);
  const more = await screen.findByText('Show more');
  request.mockRejectedValueOnce(new Error('offline'));
  await fireEvent.press(more);
  await screen.findByText('Could not sync alerts.');
  await fireEvent.press(screen.getByText('Show more'));
  await fireEvent.press(await screen.findByText('-5 pts'));
  await screen.findByLabelText('Activity, 31 unread');
  expect(router.push).toHaveBeenCalledWith(alertTarget(items[30]));
  await fireEvent.press(screen.getByText('Invitations'));
  expect(router.push).toHaveBeenLastCalledWith('/(authenticated)/invitations');
});

it('identifies the latest result and opens the followed match', async () => {
  items = [{ ...points, kind: 'match.followed_result' }];
  await render(app);
  await fireEvent.press(
    await screen.findByText(i18n.t('matchGames.wonBy', { name: 'Nova' })),
  );
  expect(router.push).toHaveBeenCalledWith(alertTarget(items[0]));
  expect(screen.getByText('Nova – Wolves · Arena')).toBeTruthy();
});
