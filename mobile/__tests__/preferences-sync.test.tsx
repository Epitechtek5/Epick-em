import {
  act,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Text } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import {
  PreferencesProvider,
  usePreferences,
} from '../src/features/preferences/provider';
import {
  defaultNotifications,
  getSettings,
  updateSettings,
} from '../src/features/preferences/api';

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));
jest.mock('expo-localization', () => ({
  getLocales: () => [{ languageCode: 'en' }],
}));
jest.mock('../src/features/preferences/api', () => {
  const actual = jest.requireActual('../src/features/preferences/api');
  return {
    ...actual,
    getSettings: jest.fn(),
    updateSettings: jest.fn(),
  };
});

function Probe() {
  const { theme, language } = usePreferences();
  return <Text>{`${theme}/${language}`}</Text>;
}

const notifications = defaultNotifications();
const storage = new Map<string, string>();

beforeEach(() => {
  jest.clearAllMocks();
  storage.clear();
  jest
    .mocked(SecureStore.getItemAsync)
    .mockImplementation(async (key) => storage.get(key) ?? null);
  jest
    .mocked(SecureStore.setItemAsync)
    .mockImplementation(async (key, value) => {
      storage.set(key, value);
    });
  jest.mocked(SecureStore.deleteItemAsync).mockImplementation(async (key) => {
    storage.delete(key);
  });
});

it('does not start a settings request when storage resolves after unmount', async () => {
  let resolveRead!: (value: string | null) => void;
  const pending = new Promise<string | null>((resolve) => {
    resolveRead = resolve;
  });
  jest
    .mocked(SecureStore.getItemAsync)
    .mockResolvedValueOnce(null)
    .mockReturnValueOnce(pending);
  const view = await render(
    <PreferencesProvider accountId="account-a">
      <Probe />
    </PreferencesProvider>,
  );
  await waitFor(() =>
    expect(SecureStore.getItemAsync).toHaveBeenCalledTimes(2),
  );
  await view.unmount();
  await act(async () => {
    resolveRead(JSON.stringify({ theme: 'dark', language: 'es' }));
  });
  expect(getSettings).not.toHaveBeenCalled();
  expect(updateSettings).not.toHaveBeenCalled();
});

it('migrates legacy local preferences once and scopes them to the account', async () => {
  storage.set(
    'epickem.preferences',
    JSON.stringify({ theme: 'dark', language: 'es' }),
  );
  jest.mocked(updateSettings).mockResolvedValue({
    theme: 'dark',
    language: 'es',
    notifications,
  });

  await render(
    <PreferencesProvider accountId="account-a">
      <Probe />
    </PreferencesProvider>,
  );

  expect(await screen.findByText('dark/es')).toBeOnTheScreen();
  await waitFor(() =>
    expect(updateSettings).toHaveBeenCalledWith({
      theme: 'dark',
      language: 'es',
    }),
  );
  await waitFor(() =>
    expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith(
      'epickem.preferences',
    ),
  );
  expect(storage.has('epickem.preferences.account-a')).toBe(true);
});

it('loads server defaults for an account without scoped or legacy settings', async () => {
  jest.mocked(getSettings).mockResolvedValue({
    theme: 'light',
    language: 'fr',
    notifications,
  });

  await render(
    <PreferencesProvider accountId="account-b">
      <Probe />
    </PreferencesProvider>,
  );

  expect(await screen.findByText('light/fr')).toBeOnTheScreen();
  expect(updateSettings).not.toHaveBeenCalled();
  expect(getSettings).toHaveBeenCalledTimes(1);
});

it('serializes account preference writes, keeps optimistic changes on failure and clears the error after retry', async () => {
  const initial = {
    theme: 'light' as const,
    language: 'en' as const,
    notifications,
  };
  storage.set('epickem.preferences.account-a', JSON.stringify(initial));
  jest.mocked(getSettings).mockResolvedValue(initial);
  let release!: () => void;
  jest
    .mocked(updateSettings)
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ ...initial, theme: 'dark' });
        }),
    )
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({
      ...initial,
      theme: 'dark',
      language: 'es',
      notifications: {
        ...notifications,
        matches: { ...notifications.matches, push: false },
      },
    });
  const { result } = await renderHook(usePreferences, {
    wrapper: ({ children }) => (
      <PreferencesProvider accountId="account-a">
        {children}
      </PreferencesProvider>
    ),
  });
  await waitFor(() => expect(result.current.accountReady).toBe(true));
  await act(() => {
    result.current.setTheme('dark');
    result.current.setLanguage('es');
  });
  expect(updateSettings).toHaveBeenCalledTimes(1);
  expect(result.current.language).toBe('es');
  await act(() => release());
  await waitFor(() => expect(result.current.error).toBe('settings.syncFailed'));
  expect(updateSettings).toHaveBeenNthCalledWith(2, { language: 'es' });
  expect(result.current.theme).toBe('dark');
  await act(() => result.current.setNotification('matches', 'push', false));
  await waitFor(() => expect(result.current.syncing).toBe(false));
  expect(result.current.error).toBe('');
  expect(updateSettings).toHaveBeenLastCalledWith({
    notifications: { matches: { push: false } },
  });
  expect(
    JSON.parse(storage.get('epickem.preferences.account-a')!).notifications
      .matches.push,
  ).toBe(false);
});

it('reports storage failure while restoring local defaults', async () => {
  jest
    .mocked(SecureStore.getItemAsync)
    .mockRejectedValueOnce(new Error('storage offline'));
  const { result } = await renderHook(usePreferences, {
    wrapper: PreferencesProvider,
  });
  await waitFor(() =>
    expect(result.current.error).toBe('settings.storageFailed'),
  );
  expect(result.current.theme).toBe('system');
});
it('keeps cached preferences when the account cannot load its remote settings', async () => {
  storage.set(
    'epickem.preferences.account-offline',
    JSON.stringify({ theme: 'dark', language: 'fr', notifications }),
  );
  jest.mocked(getSettings).mockRejectedValueOnce(new Error('offline'));
  const { result } = await renderHook(usePreferences, {
    wrapper: ({ children }) => (
      <PreferencesProvider accountId="account-offline">
        {children}
      </PreferencesProvider>
    ),
  });
  await waitFor(() => expect(result.current.accountReady).toBe(true));
  expect(result.current.theme).toBe('dark');
  expect(result.current.error).toBe('settings.syncFailed');
});
