import { isRunningInExpoGo, requireOptionalNativeModule } from 'expo';
import Constants from 'expo-constants';
import * as SecureStore from 'expo-secure-store';
import * as WebBrowser from 'expo-web-browser';
import { Platform } from 'react-native';
import {
  consumeGoogle,
  startGoogle,
  cancelGoogle,
} from '../src/features/auth/google';
import { apiRequest } from '../src/lib/api';

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));
jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { expoConfig: { extra: {} } },
}));
jest.mock('expo', () => ({
  ...jest.requireActual('expo'),
  isRunningInExpoGo: jest.fn(),
  requireOptionalNativeModule: jest.fn(),
}));
jest.mock('expo-web-browser', () => ({
  openAuthSessionAsync: jest.fn(),
  openBrowserAsync: jest.fn(),
}));
jest.mock('../src/lib/api', () => ({
  ...jest.requireActual('../src/lib/api'),
  apiRequest: jest.fn(),
}));
const redirect = 'https://epickem.example/auth/google/callback';
const localRedirect = 'http://localhost:3000/auth/google/callback';
const localAppLink = 'epickem:///auth/google/callback';
const originalOS = Platform.OS;
const originalApiUrl = process.env.EXPO_PUBLIC_API_URL;
let saved: string | null;

function authorize(callback = redirect) {
  const url = `https://accounts.google.com/o/oauth2/v2/auth?state=expected&code_challenge_method=S256&redirect_uri=${encodeURIComponent(callback)}`;
  jest
    .mocked(apiRequest)
    .mockResolvedValue({ authorization_url: url, state: 'expected' });
  return url;
}

function seed(
  accountId: string | null = null,
  expiresAt = Date.now() + 600000,
  returnUrl = redirect,
) {
  saved = JSON.stringify({
    state: 'expected',
    redirect: returnUrl,
    accountId,
    expiresAt,
  });
}
beforeEach(async () => {
  jest.resetAllMocks();
  jest.mocked(requireOptionalNativeModule).mockReturnValue(null);
  Constants.expoConfig!.extra!.buildProfile = 'production';
  Constants.expoConfig!.extra!.googleRedirectUri = redirect;
  delete process.env.EXPO_PUBLIC_API_URL;
  jest.mocked(SecureStore.getItemAsync).mockImplementation(async () => saved);
  jest
    .mocked(SecureStore.setItemAsync)
    .mockImplementation(async (_key, value) => {
      saved = value;
    });
  jest.mocked(SecureStore.deleteItemAsync).mockImplementation(async () => {
    saved = null;
  });
  await cancelGoogle();
});
afterEach(() => {
  Platform.OS = originalOS;
  if (originalApiUrl === undefined) delete process.env.EXPO_PUBLIC_API_URL;
  else process.env.EXPO_PUBLIC_API_URL = originalApiUrl;
});

it('opens the system auth browser with server PKCE and retains no application tokens', async () => {
  const url = authorize();
  jest.mocked(WebBrowser.openAuthSessionAsync).mockImplementation(async () => {
    expect(JSON.parse(saved!)).toMatchObject({
      state: 'expected',
      accountId: null,
      redirect,
    });
    return { type: 'cancel' } as WebBrowser.WebBrowserAuthSessionResult;
  });
  expect(await startGoogle()).toBeNull();
  expect(WebBrowser.openAuthSessionAsync).toHaveBeenCalledWith(url, redirect, {
    preferUniversalLinks: true,
  });
  expect(saved).toBeNull();
});
it.each([
  'https://other.example/auth/google/callback',
  `${redirect}/other`,
  `${redirect}?unexpected=1`,
])(
  'rejects mismatched redirects before opening the browser: %s',
  async (url) => {
    authorize(url);
    await expect(startGoogle()).rejects.toMatchObject({
      code: 'oauth_configuration',
    });
    expect(WebBrowser.openAuthSessionAsync).not.toHaveBeenCalled();
    expect(saved).toBeNull();
  },
);
it('rejects Google sign-in when the build has no HTTPS application link', async () => {
  delete Constants.expoConfig!.extra!.googleRedirectUri;
  authorize();
  await expect(startGoogle()).rejects.toMatchObject({
    code: 'oauth_configuration',
  });
  expect(WebBrowser.openAuthSessionAsync).not.toHaveBeenCalled();
});
it('rejects Google sign-in in Expo Go even when the project declares a link', async () => {
  jest.mocked(isRunningInExpoGo).mockReturnValue(true);
  authorize();
  await expect(startGoogle()).rejects.toMatchObject({
    code: 'oauth_configuration',
  });
  expect(WebBrowser.openAuthSessionAsync).not.toHaveBeenCalled();
});
it('allows Android to deliver the application link after the browser reports dismissal', async () => {
  Platform.OS = 'android';
  authorize();
  jest.mocked(WebBrowser.openAuthSessionAsync).mockResolvedValue({
    type: 'dismiss',
  } as WebBrowser.WebBrowserAuthSessionResult);

  await expect(startGoogle()).resolves.toBeNull();
  await expect(
    consumeGoogle(`${redirect}?state=expected&code=code`, null),
  ).resolves.toEqual({ state: 'expected', code: 'code', linking: false });
  expect(saved).toBeNull();
});

it('opens Chrome with the loopback redirect and completes the Android app return once', async () => {
  Platform.OS = 'android';
  Constants.expoConfig!.extra!.buildProfile = 'demo-emulator';
  const url = authorize(localRedirect);
  jest.mocked(WebBrowser.openBrowserAsync).mockResolvedValue({
    type: 'opened' as WebBrowser.WebBrowserResultType.OPENED,
  });

  expect(await startGoogle()).toBeNull();
  expect(WebBrowser.openBrowserAsync).toHaveBeenCalledWith(url);
  expect(WebBrowser.openAuthSessionAsync).not.toHaveBeenCalled();
  expect(JSON.parse(saved!)).toMatchObject({ redirect: localAppLink });
  for (const forged of [
    `${localRedirect}?state=expected&code=code`,
    'other:///auth/google/callback?state=expected&code=code',
    'epickem://unexpected/auth/google/callback?state=expected&code=code',
  ]) {
    await expect(consumeGoogle(forged, null)).rejects.toMatchObject({
      code: 'invalid_oauth_state',
    });
  }
  await expect(
    consumeGoogle(`${localAppLink}?state=expected&code=code`, null),
  ).resolves.toEqual({ state: 'expected', code: 'code', linking: false });
  expect(saved).toBeNull();
});

it('returns from a supported Android Auth Tab with the callback URL', async () => {
  Platform.OS = 'android';
  Constants.expoConfig!.extra!.buildProfile = 'demo-emulator';
  delete Constants.expoConfig!.extra!.googleRedirectUri;
  const authorizationUrl = authorize(localRedirect);
  const callbackUrl = `${localAppLink}?state=expected&code=code`;
  const openAsync = jest.fn().mockResolvedValue({
    type: 'success',
    url: callbackUrl,
  });
  jest.mocked(requireOptionalNativeModule).mockReturnValue({ openAsync });

  await expect(startGoogle()).resolves.toBe(callbackUrl);
  expect(openAsync).toHaveBeenCalledWith(
    `${localRedirect}#authorize=${encodeURIComponent(authorizationUrl)}`,
  );
  expect(WebBrowser.openBrowserAsync).not.toHaveBeenCalled();
  await expect(consumeGoogle(callbackUrl, null)).resolves.toEqual({
    state: 'expected',
    code: 'code',
    linking: false,
  });
});

it('clears the pending request when the Android Auth Tab is cancelled', async () => {
  Platform.OS = 'android';
  Constants.expoConfig!.extra!.buildProfile = 'demo-emulator';
  authorize(localRedirect);
  jest.mocked(requireOptionalNativeModule).mockReturnValue({
    openAsync: jest.fn().mockResolvedValue({ type: 'cancel' }),
  });

  await expect(startGoogle()).resolves.toBeNull();
  expect(saved).toBeNull();
  expect(WebBrowser.openBrowserAsync).not.toHaveBeenCalled();
});

it.each([
  ['android', 'production', localRedirect],
  ['ios', 'demo-emulator', localRedirect],
  ['android', 'demo-emulator', 'http://10.0.2.2:3000/auth/google/callback'],
  ['android', 'demo-emulator', `${localRedirect}?unexpected=1`],
] as const)(
  'rejects an unsafe HTTP redirect on %s with %s: %s',
  async (os, profile, callback) => {
    Platform.OS = os;
    Constants.expoConfig!.extra!.buildProfile = profile;
    authorize(callback);

    await expect(startGoogle()).rejects.toMatchObject({
      code: 'oauth_configuration',
    });
    expect(WebBrowser.openBrowserAsync).not.toHaveBeenCalled();
    expect(WebBrowser.openAuthSessionAsync).not.toHaveBeenCalled();
    expect(saved).toBeNull();
  },
);

it('supports Metro debug on the Android emulator', async () => {
  Platform.OS = 'android';
  process.env.EXPO_PUBLIC_API_URL = 'http://10.0.2.2:8080';
  const url = authorize(localRedirect);
  jest.mocked(WebBrowser.openBrowserAsync).mockResolvedValue({
    type: 'opened' as WebBrowser.WebBrowserResultType.OPENED,
  });

  await startGoogle();
  expect(WebBrowser.openBrowserAsync).toHaveBeenCalledWith(url);
});

it('rejects a pending emulator callback after switching to a production APK', async () => {
  Platform.OS = 'android';
  seed(null, undefined, localAppLink);
  await expect(
    consumeGoogle(`${localAppLink}?state=expected&code=code`, null),
  ).rejects.toMatchObject({ code: 'invalid_oauth_state' });
});

it('restores a cold-start callback and consumes state once', async () => {
  seed();
  expect(
    await consumeGoogle(`${redirect}?state=expected&code=code`, null),
  ).toEqual({ state: 'expected', code: 'code', linking: false });
  await expect(
    consumeGoogle(`${redirect}?state=expected&code=code`, null),
  ).rejects.toMatchObject({ code: 'invalid_oauth_state' });
});
it.each([
  `${redirect}?state=wrong&code=code`,
  `${redirect}?state=expected&state=expected&code=code`,
  'https://evil.example/auth/google/callback?state=expected&code=code',
  `${redirect}/other?state=expected&code=code`,
])('rejects a forged callback: %s', async (url) => {
  seed();
  await expect(consumeGoogle(url, null)).rejects.toMatchObject({
    code: 'invalid_oauth_state',
  });
});
it('rejects expired states and cross-account linking', async () => {
  seed(null, 0);
  await expect(
    consumeGoogle(`${redirect}?state=expected&code=code`, null),
  ).rejects.toMatchObject({ code: 'invalid_oauth_state' });
  seed('first-account');
  await expect(
    consumeGoogle(`${redirect}?state=expected&code=code`, 'second-account'),
  ).rejects.toMatchObject({ code: 'invalid_oauth_state' });
});
it('consumes Google cancellation without exchanging tokens', async () => {
  seed();
  await expect(
    consumeGoogle(`${redirect}?state=expected&error=access_denied`, null),
  ).rejects.toMatchObject({ code: 'oauth_cancelled' });
  expect(saved).toBeNull();
  expect(apiRequest).not.toHaveBeenCalled();
});
it('allows only one concurrent callback to consume the state', async () => {
  seed();
  const results = await Promise.allSettled([
    consumeGoogle(`${redirect}?state=expected&code=code`, null),
    consumeGoogle(`${redirect}?state=expected&code=code`, null),
  ]);
  expect(
    results.filter((result) => result.status === 'fulfilled'),
  ).toHaveLength(1);
});

it('refuses to open a provider response with a mismatched OAuth state', async () => {
  const url = authorize();
  jest
    .mocked(apiRequest)
    .mockResolvedValueOnce({ authorization_url: url, state: 'different' });
  await expect(startGoogle()).rejects.toMatchObject({
    code: 'invalid_oauth_state',
  });
  expect(WebBrowser.openAuthSessionAsync).not.toHaveBeenCalled();
  expect(saved).toBeNull();
});
it('clears pending OAuth state when the system browser fails', async () => {
  authorize();
  const failure = new Error('Browser unavailable');
  jest.mocked(WebBrowser.openAuthSessionAsync).mockRejectedValueOnce(failure);
  await expect(startGoogle()).rejects.toBe(failure);
  expect(saved).toBeNull();
  await expect(
    consumeGoogle(redirect + '?state=expected&code=code', null),
  ).rejects.toMatchObject({ code: 'invalid_oauth_state' });
});
it.each(['', '&code=one&code=two'])(
  'consumes valid callback state once even when the code is invalid (%s)',
  async (query) => {
    seed();
    await expect(
      consumeGoogle(redirect + '?state=expected' + query, null),
    ).rejects.toMatchObject({ code: 'invalid_oauth_state' });
    expect(saved).toBeNull();
  },
);
