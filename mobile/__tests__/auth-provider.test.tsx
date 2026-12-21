import { act, renderHook, waitFor } from '@testing-library/react-native';
import * as SecureStore from 'expo-secure-store';
import { AppState } from 'react-native';
import { authenticatedRequest, peekSessionQuery } from '@/lib/api';
import { AuthProvider, useAuth } from '@/features/auth/session';
import { revokeCurrentPushToken } from '@/features/notifications/registration';
import { cancelGoogle } from '@/features/auth/google';

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));
jest.mock('@/features/notifications/registration', () => ({
  revokeCurrentPushToken: jest.fn(),
}));
jest.mock('@/features/auth/google', () => ({ cancelGoogle: jest.fn() }));

const originalFetch = globalThis.fetch;
const originalUrl = process.env.EXPO_PUBLIC_API_URL;
const profile = { id: 'alice', username: 'Alice', role: 'user' as const };
const tokens = {
  access_token: 'access',
  refresh_token: 'refresh',
  token_type: 'Bearer',
  expires_in: 300,
};
const credentials = { email: 'alice@example.test', password: 'testing' };

function respond(body: unknown, status = 200) {
  jest
    .mocked(fetch)
    .mockResolvedValueOnce(new Response(JSON.stringify(body), { status }));
}

beforeEach(() => {
  jest.clearAllMocks();
  jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation(() => ({ remove: jest.fn() }));
  jest.mocked(SecureStore.getItemAsync).mockResolvedValue(null);
  process.env.EXPO_PUBLIC_API_URL = 'https://api.example.test';
  globalThis.fetch = jest.fn();
  jest.mocked(revokeCurrentPushToken).mockResolvedValue(undefined);
});

afterEach(() => {
  jest.restoreAllMocks();
  globalThis.fetch = originalFetch;
  if (originalUrl === undefined) delete process.env.EXPO_PUBLIC_API_URL;
  else process.env.EXPO_PUBLIC_API_URL = originalUrl;
});

async function mount() {
  const { result } = await renderHook(useAuth, { wrapper: AuthProvider });
  await waitFor(() => expect(result.current.initializing).toBe(false));
  return result;
}

it('keeps the active session when a previous Android root unmounts late', async () => {
  const previous = await renderHook(useAuth, { wrapper: AuthProvider });
  await waitFor(() => expect(previous.result.current.initializing).toBe(false));

  jest
    .mocked(SecureStore.getItemAsync)
    .mockResolvedValue(
      JSON.stringify({ ...tokens, expiresAt: Date.now() + 60000 }),
    );
  respond(profile);
  const active = await mount();
  expect(active.current.user).toEqual(profile);
  await previous.unmount();

  respond({ two_factor_enabled: false });
  await authenticatedRequest('/account/security', {});
  expect(fetch).toHaveBeenLastCalledWith(
    'https://api.example.test/account/security',
    expect.objectContaining({
      headers: expect.objectContaining({ Authorization: 'Bearer access' }),
    }),
  );
  expect(peekSessionQuery(tokens.access_token, '/me')).toEqual(profile);
});

it('restores a stored session, refreshes the profile and clears stale push and login state on logout', async () => {
  jest
    .mocked(SecureStore.getItemAsync)
    .mockResolvedValue(
      JSON.stringify({ ...tokens, expiresAt: Date.now() + 60000 }),
    );
  respond(profile);
  const auth = await mount();
  expect(auth.current.user).toEqual(profile);
  expect(auth.current.token).toBe(tokens.access_token);
  const updated = { ...profile, username: 'Alice B.' };
  respond(updated);
  await act(() => auth.current.refreshUser(true));
  expect(auth.current.user).toEqual(updated);
  respond({});
  await act(() => auth.current.logout());
  expect(auth.current.user).toBeNull();
  expect(auth.current.token).toBeNull();
  expect(revokeCurrentPushToken).toHaveBeenCalledTimes(1);
  expect(cancelGoogle).toHaveBeenCalledTimes(1);
});

it('withholds the profile until a password login completes its second factor', async () => {
  const auth = await mount();
  respond({ mfa_required: true, mfa_token: 'challenge', expires_in: 300 });
  await act(() => auth.current.signIn(credentials));
  expect(auth.current.secondFactorRequired).toBe(true);
  expect(auth.current.user).toBeNull();
  respond(tokens);
  respond(profile);
  await act(() => auth.current.verifySecondFactor('123456'));
  expect(auth.current.secondFactorRequired).toBe(false);
  expect(auth.current.user).toEqual(profile);
});

it('publishes the authenticated Google profile and clears it even when push revocation fails', async () => {
  const auth = await mount();
  respond(profile);
  await act(() => auth.current.completeGoogle(async () => tokens));
  expect(auth.current.user).toEqual(profile);
  await act(() =>
    auth.current.updateCurrentUser({ ...profile, username: 'Renamed' }),
  );
  expect(auth.current.user?.username).toBe('Renamed');
  jest
    .mocked(revokeCurrentPushToken)
    .mockRejectedValueOnce(new Error('offline'));
  await act(() => auth.current.clearSession());
  expect(auth.current.user).toBeNull();
  expect(auth.current.token).toBeNull();
});

it('keeps credentials on server failures and retries once while navigation waits for a verified profile', async () => {
  jest
    .mocked(SecureStore.getItemAsync)
    .mockResolvedValue(
      JSON.stringify({ ...tokens, expiresAt: Date.now() + 60000 }),
    );
  respond({}, 500);
  const auth = await mount();
  expect(auth.current.user).toBeNull();
  expect(auth.current.token).toBeNull();
  expect(auth.current.restoreError).toBe(true);
  expect(peekSessionQuery(tokens.access_token, '/me')).toBeUndefined();
  expect(SecureStore.deleteItemAsync).not.toHaveBeenCalled();
  await expect(authenticatedRequest('/agenda', {})).rejects.toMatchObject({
    status: 401,
  });
  expect(fetch).toHaveBeenCalledTimes(1);
  respond(profile);
  await act(async () => {
    await Promise.all([
      auth.current.retryRestore?.(),
      auth.current.retryRestore?.(),
    ]);
  });
  expect(auth.current.restoreError).toBe(false);
  expect(auth.current.user).toEqual(profile);
  expect(auth.current.token).toBe(tokens.access_token);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(peekSessionQuery(tokens.access_token, '/me')).toEqual(profile);
  expect(SecureStore.getItemAsync).toHaveBeenCalledTimes(1);
});

it('cancels a stalled identity request, ignores its late response and recovers on foreground without repeating /me', async () => {
  jest.useFakeTimers();
  try {
    jest
      .mocked(SecureStore.getItemAsync)
      .mockResolvedValue(
        JSON.stringify({ ...tokens, expiresAt: Date.now() + 60000 }),
      );
    const events = jest.mocked(AppState.addEventListener);
    let complete: ((value: Response) => void) | undefined;
    jest.mocked(fetch).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    const { result, unmount } = await renderHook(useAuth, {
      wrapper: AuthProvider,
    });
    const onForeground = events.mock.calls.find(
      ([event]) => event === 'change',
    )?.[1];
    await act(async () => onForeground?.('active'));
    expect(fetch).toHaveBeenCalledTimes(1);
    const signal = jest.mocked(fetch).mock.calls[0][1]?.signal;
    expect(signal?.aborted).toBe(false);
    await act(async () => jest.advanceTimersByTimeAsync(8000));
    expect(signal?.aborted).toBe(true);
    expect(result.current.initializing).toBe(false);
    expect(result.current.restoreError).toBe(true);
    expect(result.current.token).toBeNull();
    expect(SecureStore.deleteItemAsync).not.toHaveBeenCalled();
    respond(profile);
    await act(async () => onForeground?.('active'));
    expect(result.current.user).toEqual(profile);
    await act(async () =>
      complete?.(
        new Response(JSON.stringify({ ...profile, username: 'Late profile' })),
      ),
    );
    await act(async () => onForeground?.('active'));
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(result.current.user).toEqual(profile);
    await unmount();
  } finally {
    jest.useRealTimers();
  }
});

it.each([403, 404])(
  'clears a confirmed unavailable account (%i) without entering retry mode',
  async (status) => {
    jest
      .mocked(SecureStore.getItemAsync)
      .mockResolvedValue(
        JSON.stringify({ ...tokens, expiresAt: Date.now() + 60000 }),
      );
    respond({}, status);
    const auth = await mount();
    expect(auth.current.user).toBeNull();
    expect(auth.current.restoreError).toBe(false);
    expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith('epickem.session');
  },
);
