import type { PropsWithChildren } from 'react';
import { render, screen } from '@testing-library/react-native';
import { useTheme } from '@react-navigation/native';
import { Stack, Redirect } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { useColorScheme } from 'nativewind';
import { Text } from 'react-native';
import RootLayout from '@/app/_layout';
import IndexScreen from '@/app/index';
import { useAuth } from '@/features/auth/session';
import { useInvitationReturn } from '@/features/invitations/navigation';
import { PreferencesProvider } from '@/features/preferences/provider';
import { colors } from '@/theme/colors';

jest.mock('@/features/guide/Tour', () => ({
  TourProvider: ({ children }: PropsWithChildren) => children,
}));
jest.mock('../global.css', () => ({}));
jest.mock('react-native-gesture-handler', () => ({
  GestureHandlerRootView: jest.requireActual('react-native').View,
}));
jest.mock('@/features/auth/session', () => ({
  AuthProvider: ({ children }: PropsWithChildren) => children,
  useAuth: jest.fn(),
}));
jest.mock('@/features/invitations/navigation', () => ({
  InvitationReturnProvider: ({ children }: PropsWithChildren) => children,
  useInvitationReturn: jest.fn(),
}));
jest.mock('@/features/preferences/provider', () => ({
  PreferencesProvider: jest.fn(({ children }: PropsWithChildren) => children),
}));
jest.mock('@/features/invitations/activity', () => ({
  InvitationActivityProvider: ({ children }: PropsWithChildren) => children,
  InvitationActivityBanner: () => null,
}));
jest.mock('@/features/notifications/provider', () => ({
  PushNotificationsProvider: () => null,
}));
jest.mock('@rn-primitives/portal', () => ({ PortalHost: () => null }));
jest.mock('expo-router', () => ({
  Stack: jest.fn(),
  Redirect: jest.fn(() => null),
}));
jest.mock('expo-status-bar', () => ({ StatusBar: jest.fn(() => null) }));
jest.mock('expo-system-ui', () => ({
  setBackgroundColorAsync: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('nativewind', () => ({
  ...jest.requireActual('nativewind'),
  useColorScheme: jest.fn(),
}));

function ThemeProbe() {
  const theme = useTheme();
  return (
    <Text>
      {[theme.colors.background, theme.colors.text, theme.colors.card].join(
        '/',
      )}
    </Text>
  );
}

it.each(['light', 'dark'] as const)(
  'keeps the navigation and native bars in sync with the %s palette',
  async (scheme) => {
    jest.mocked(Stack).mockImplementation(ThemeProbe);
    jest.mocked(useColorScheme).mockReturnValue({
      colorScheme: scheme,
      setColorScheme: jest.fn(),
      toggleColorScheme: jest.fn(),
    });
    jest
      .mocked(useAuth)
      .mockReturnValue({ user: { id: 'account' } } as ReturnType<
        typeof useAuth
      >);
    await render(<RootLayout />);
    const palette = colors[scheme];
    expect(
      screen.getByText(
        [palette.background, palette.foreground, palette.card].join('/'),
      ),
    ).toBeOnTheScreen();
    expect(SystemUI.setBackgroundColorAsync).toHaveBeenLastCalledWith(
      palette.background,
    );
    expect(jest.mocked(StatusBar).mock.lastCall?.[0].style).toBe(
      scheme === 'dark' ? 'light' : 'dark',
    );
    expect(jest.mocked(PreferencesProvider).mock.lastCall?.[0].accountId).toBe(
      'account',
    );
  },
);

it('waits for restoration before opening login, the account, or a pending invitation', async () => {
  const auth = { user: null, initializing: true } as ReturnType<typeof useAuth>;
  jest.mocked(useAuth).mockReturnValue(auth);
  jest
    .mocked(useInvitationReturn)
    .mockReturnValue({ target: null } as ReturnType<
      typeof useInvitationReturn
    >);
  const view = await render(<IndexScreen />);
  expect(screen.getByLabelText('Restoring session')).toBeOnTheScreen();
  expect(Redirect).not.toHaveBeenCalled();
  jest.mocked(useAuth).mockReturnValue({ ...auth, initializing: false });
  await view.rerender(<IndexScreen />);
  expect(jest.mocked(Redirect).mock.lastCall?.[0].href).toBe('/login');
  jest.mocked(useAuth).mockReturnValue({
    ...auth,
    initializing: false,
    user: { id: 'account', role: 'user', username: 'Alice' },
  });
  await view.rerender(<IndexScreen />);
  expect(jest.mocked(Redirect).mock.lastCall?.[0].href).toBe(
    '/(authenticated)/(tabs)/home',
  );
  const target = {
    pathname: '/invite/[token]' as const,
    params: { token: 'pending' },
  };
  jest
    .mocked(useInvitationReturn)
    .mockReturnValue({ ...useInvitationReturn(), target });
  await view.rerender(<IndexScreen />);
  expect(jest.mocked(Redirect).mock.lastCall?.[0].href).toEqual(target);
});
