import { act, renderHook, waitFor } from '@testing-library/react-native';
import * as SecureStore from 'expo-secure-store';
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
  jest.mocked(SecureStore.getItemAsync).mockResolvedValue(null);
  process.env.EXPO_PUBLIC_API_URL = 'https://api.example.test';
  globalThis.fetch = jest.fn();
  jest.mocked(revokeCurrentPushToken).mockResolvedValue(undefined);
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  if (originalUrl === undefined) delete process.env.EXPO_PUBLIC_API_URL;
  else process.env.EXPO_PUBLIC_API_URL = originalUrl;
});

async function mount() {
  const { result } = await renderHook(useAuth, { wrapper: AuthProvider });
  await waitFor(() => expect(result.current.initializing).toBe(false));
  return result;
}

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
  await act(() => auth.current.refreshUser());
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

it('returns to signed out when the private profile cannot be restored', async () => {
  jest
    .mocked(SecureStore.getItemAsync)
    .mockResolvedValue(
      JSON.stringify({ ...tokens, expiresAt: Date.now() + 60000 }),
    );
  respond({}, 500);
  const auth = await mount();
  expect(auth.current.user).toBeNull();
  expect(auth.current.token).toBeNull();
  expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith('epickem.session');
});
