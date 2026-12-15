import { act, render, waitFor } from '@testing-library/react-native';
import { authenticatedRequest } from '../src/lib/api';
import { isRunningInExpoGo } from 'expo';
import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import {
  PushNotificationsProvider,
  notificationPath,
} from '../src/features/notifications/provider';
import {
  rememberPushToken,
  revokeCurrentPushToken,
} from '../src/features/notifications/registration';
import { useAuth } from '../src/features/auth/session';
import { usePreferences } from '../src/features/preferences/provider';
import * as settingsApi from '../src/features/preferences/api';

jest.mock('../src/lib/api', () => ({
  ...jest.requireActual('../src/lib/api'),
  authenticatedRequest: jest.fn(),
}));
jest.mock('expo', () => ({
  ...jest.requireActual('expo'),
  isRunningInExpoGo: jest.fn(),
}));
jest.mock('expo-device', () => ({ isDevice: true }));
jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { easConfig: { projectId: 'project-id' } },
}));
jest.mock('expo-notifications', () => ({
  AndroidImportance: { DEFAULT: 3 },
  setNotificationHandler: jest.fn(),
  getPermissionsAsync: jest.fn(),
  requestPermissionsAsync: jest.fn(),
  setNotificationChannelAsync: jest.fn(),
  getExpoPushTokenAsync: jest.fn(),
  addNotificationResponseReceivedListener: jest.fn(() => ({
    remove: jest.fn(),
  })),
  getLastNotificationResponseAsync: jest.fn().mockResolvedValue(null),
  addPushTokenListener: jest.fn(() => ({ remove: jest.fn() })),
}));
jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));
jest.mock('../src/features/auth/session', () => ({ useAuth: jest.fn() }));
jest.mock('../src/features/preferences/provider', () => ({
  usePreferences: jest.fn(),
}));
jest.mock('../src/features/preferences/api', () => ({
  registerPushToken: jest.fn(),
  revokePushToken: jest.fn(),
}));

const user = {
  id: '22222222-2222-4222-8222-222222222222',
  username: 'alice',
  role: 'user' as const,
};
it('keeps Android Expo Go usable when remote push listeners are unavailable', async () => {
  jest.mocked(isRunningInExpoGo).mockReturnValueOnce(true);
  await render(<PushNotificationsProvider />);
  expect(Notifications.addPushTokenListener).not.toHaveBeenCalled();
  expect(settingsApi.registerPushToken).not.toHaveBeenCalled();
});

const enabled = {
  tournaments: { email: true, push: true },
};

beforeEach(() => {
  jest.clearAllMocks();
  Object.defineProperty(Platform, 'OS', { value: 'android' });
  jest.mocked(useAuth).mockReturnValue({ user } as ReturnType<typeof useAuth>);
  jest.mocked(usePreferences).mockReturnValue({
    notifications: enabled,
    accountReady: true,
  } as ReturnType<typeof usePreferences>);
  jest.mocked(Notifications.getPermissionsAsync).mockResolvedValue({
    status: 'granted',
  } as Notifications.NotificationPermissionsStatus);
  jest
    .mocked(Notifications.getExpoPushTokenAsync)
    .mockResolvedValue({ data: 'ExpoPushToken[device]', type: 'expo' });
  jest.mocked(settingsApi.registerPushToken).mockResolvedValue({
    id: 'registration-id',
    platform: 'android',
  });
});

it('registers a physical device after permission is granted', async () => {
  render(<PushNotificationsProvider />);
  await waitFor(() =>
    expect(settingsApi.registerPushToken).toHaveBeenCalledWith(
      'ExpoPushToken[device]',
      'android',
    ),
  );
  expect(Notifications.getExpoPushTokenAsync).toHaveBeenCalledWith({
    projectId: 'project-id',
  });
});

it('does not register when notification permission is denied', async () => {
  jest.mocked(Notifications.getPermissionsAsync).mockResolvedValue({
    status: 'denied',
  } as Notifications.NotificationPermissionsStatus);
  render(<PushNotificationsProvider />);
  await waitFor(() =>
    expect(Notifications.getPermissionsAsync).toHaveBeenCalled(),
  );
  expect(settingsApi.registerPushToken).not.toHaveBeenCalled();
});

it('waits for account settings before requesting notification permission', async () => {
  jest.mocked(usePreferences).mockReturnValue({
    notifications: enabled,
    accountReady: false,
  } as ReturnType<typeof usePreferences>);
  render(<PushNotificationsProvider />);
  await waitFor(() =>
    expect(
      Notifications.addNotificationResponseReceivedListener,
    ).toHaveBeenCalled(),
  );
  expect(Notifications.getPermissionsAsync).not.toHaveBeenCalled();
  expect(settingsApi.registerPushToken).not.toHaveBeenCalled();
});

it('opens only supported authenticated notification paths', async () => {
  render(<PushNotificationsProvider />);
  await waitFor(() =>
    expect(
      Notifications.addNotificationResponseReceivedListener,
    ).toHaveBeenCalled(),
  );
  const listener = jest.mocked(
    Notifications.addNotificationResponseReceivedListener,
  ).mock.calls[0][0];
  const response = (path: string) =>
    ({
      notification: {
        request: {
          identifier: path,
          content: { data: { path } },
        },
      },
    }) as unknown as Notifications.NotificationResponse;

  listener(response('/tournaments/22222222-2222-4222-8222-222222222222'));
  listener(response('https://example.com/unsafe'));
  expect(router.push).toHaveBeenCalledTimes(1);
  expect(router.push).toHaveBeenCalledWith(
    '/tournaments/22222222-2222-4222-8222-222222222222',
  );
});

it('revokes the remembered device token during logout cleanup', async () => {
  rememberPushToken('ExpoPushToken[device]');
  jest.mocked(settingsApi.revokePushToken).mockResolvedValue(undefined);
  await revokeCurrentPushToken();
  expect(settingsApi.revokePushToken).toHaveBeenCalledWith(
    'ExpoPushToken[device]',
  );
});

it('opens invitation notifications on cold start and foreground taps', async () => {
  const id = '33333333-3333-4333-8333-333333333333';
  const response = {
    notification: {
      request: {
        identifier: 'cold-invitation',
        content: { data: { path: `/invitations/${id}` } },
      },
    },
  } as unknown as Notifications.NotificationResponse;
  jest
    .mocked(Notifications.getLastNotificationResponseAsync)
    .mockResolvedValueOnce(response);
  await render(<PushNotificationsProvider />);
  await waitFor(() =>
    expect(router.push).toHaveBeenCalledWith({
      pathname: '/invitations/[id]',
      params: { id },
    }),
  );
  const listener = jest.mocked(
    Notifications.addNotificationResponseReceivedListener,
  ).mock.calls[0][0];
  const token = 'a'.repeat(64);
  listener({
    notification: {
      request: {
        identifier: 'foreground-link',
        content: { data: { path: `/invite/${token}` } },
      },
    },
  } as unknown as Notifications.NotificationResponse);
  expect(router.push).toHaveBeenLastCalledWith({
    pathname: '/invite/[token]',
    params: { token },
  });
});

it('accepts match workflow links and rejects external or malformed destinations', () => {
  const base =
    '/tournaments/11111111-1111-4111-8111-111111111111/steps/22222222-2222-4222-8222-222222222222/matches/33333333-3333-4333-8333-333333333333';
  expect(notificationPath({ path: base })).toBe(base);
  expect(notificationPath({ path: base + '/workflow' })).toBe(
    base + '/workflow',
  );
  expect(notificationPath({ path: 'https://example.com' + base })).toBeNull();
  expect(notificationPath({ path: base + '/../settings' })).toBeNull();
});

it('revokes an enrolled device after push is disabled in account preferences', async () => {
  rememberPushToken('ExpoPushToken[opt-out]');
  jest.mocked(settingsApi.revokePushToken).mockResolvedValue(undefined);
  jest.mocked(usePreferences).mockReturnValue({
    notifications: { tournaments: { email: true, push: false } },
    accountReady: true,
  } as ReturnType<typeof usePreferences>);
  await render(<PushNotificationsProvider />);
  await waitFor(() =>
    expect(settingsApi.revokePushToken).toHaveBeenCalledWith(
      'ExpoPushToken[opt-out]',
    ),
  );
  expect(Notifications.getPermissionsAsync).not.toHaveBeenCalled();
});

it('registers a rotated token and detaches the listener at unmount', async () => {
  const view = await render(<PushNotificationsProvider />);
  await waitFor(() =>
    expect(settingsApi.registerPushToken).toHaveBeenCalledTimes(1),
  );
  jest
    .mocked(Notifications.getExpoPushTokenAsync)
    .mockResolvedValue({ data: 'ExpoPushToken[new]', type: 'expo' });
  const listener = jest.mocked(Notifications.addPushTokenListener).mock
    .calls[0][0];
  listener({ type: 'android', data: 'rotated' });
  await waitFor(() =>
    expect(settingsApi.registerPushToken).toHaveBeenCalledWith(
      'ExpoPushToken[new]',
      'android',
    ),
  );
  await view.unmount();
  expect(
    jest.mocked(Notifications.addPushTokenListener).mock.results[0].value
      .remove,
  ).toHaveBeenCalled();
  listener({ type: 'android', data: 'later' });
  expect(Notifications.getExpoPushTokenAsync).toHaveBeenCalledTimes(2);
});

it('waits for the restored account before resolving a cold points notification and ignores a duplicate tap', async () => {
  const payload = {
    ledger_id: 12,
    tournament_id: user.id,
    tournament_name: 'Arena Cup',
  };
  const kind = 'prediction.points';
  const response = {
    notification: {
      request: {
        identifier: 'cold-points',
        content: { data: { ...payload, kind } },
      },
    },
  } as unknown as Notifications.NotificationResponse;
  jest
    .mocked(Notifications.getLastNotificationResponseAsync)
    .mockResolvedValueOnce(response);
  jest
    .mocked(authenticatedRequest)
    .mockResolvedValueOnce([{ id: user.id, kind, payload, read_at: null }])
    .mockResolvedValueOnce(undefined);
  jest
    .mocked(useAuth)
    .mockReturnValue({ user: null, initializing: true } as ReturnType<
      typeof useAuth
    >);
  const view = await render(<PushNotificationsProvider />);
  expect(router.push).not.toHaveBeenCalled();
  expect(authenticatedRequest).not.toHaveBeenCalled();
  jest.mocked(useAuth).mockReturnValue({
    user,
    token: 'access',
    initializing: false,
  } as ReturnType<typeof useAuth>);
  await view.rerender(<PushNotificationsProvider />);
  await waitFor(() =>
    expect(router.push).toHaveBeenCalledWith({
      pathname: '/(authenticated)/score-history',
      params: { tournamentId: user.id, ledgerId: '12' },
    }),
  );
  expect(authenticatedRequest).toHaveBeenLastCalledWith(
    '/me/notifications/' + user.id + '/read',
    expect.objectContaining({ method: 'POST' }),
  );
  const listener = jest
    .mocked(Notifications.addNotificationResponseReceivedListener)
    .mock.calls.at(-1)?.[0];
  await act(async () => {
    listener?.(response);
  });
  expect(router.push).toHaveBeenCalledTimes(1);
});
