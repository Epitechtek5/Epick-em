import { colors } from '../src/theme/colors';
import { useSyncExternalStore } from 'react';
import ProfileScreen from '../src/screens/account/ProfileScreen';
import { PreferencesProvider } from '../src/features/preferences/provider';
import {
  renderRouter,
  screen,
  fireEvent,
  act,
} from 'expo-router/testing-library';
import {
  InvitationReturnProvider,
  useInvitationReturn,
} from '@/features/invitations/navigation';
import { Redirect, Slot, router } from 'expo-router';
import {
  ThemeProvider,
  DefaultTheme,
  DarkTheme,
} from '@react-navigation/native';
import { Text } from 'react-native';
import AuthenticatedLayout from '../src/app/(authenticated)/_layout';
import TabsLayout from '../src/app/(authenticated)/(tabs)/_layout';
import {
  CreateGameScreen,
  EditGameScreen,
} from '../src/screens/games/GameEditorScreen';
import GameTransferScreen from '../src/screens/games/GameTransferScreen';
import StatsScreen from '../src/screens/stats/StatsScreen';
import StatTransferScreen from '../src/screens/stats/StatTransferScreen';
import GameStatsManagementScreen from '../src/screens/games/GameStatsManagementScreen';
import {
  CreateStatScreen,
  EditStatScreen,
} from '../src/screens/stats/StatEditorScreen';
import AdminUserScreen from '../src/screens/users/AdminUserScreen';
import { useAuth } from '../src/features/auth/session';

jest.mock('../src/features/games/files', () => ({
  pickAndImportGames: jest.fn(),
  saveGamesExport: jest.fn(),
}));
jest.mock('../src/features/auth/session', () => ({ useAuth: jest.fn() }));
const user = {
  id: '22222222-2222-4222-8222-222222222222',
  username: 'alice',
  role: 'user' as const,
};
const refreshUser = jest.fn().mockResolvedValue(undefined);
function session(
  role: 'admin' | 'user' | 'watcher' | null,
  initializing = false,
) {
  jest.mocked(useAuth).mockReturnValue({
    user: role ? { ...user, role } : null,
    token: role ? 'test' : null,
    initializing,
    secondFactorRequired: false,
    verifySecondFactor: jest.fn(),
    completeGoogle: jest.fn(),
    signIn: jest.fn(),
    logout: jest.fn(),
    refreshUser,
    updateCurrentUser: jest.fn(),
    clearSession: jest.fn(),
  });
}
const routes = {
  _layout: () => (
    <ThemeProvider value={DefaultTheme}>
      <Slot />
    </ThemeProvider>
  ),
  '(authenticated)/(tabs)/home': () => <Text>Home content</Text>,
  '(authenticated)/(tabs)/matches': () => <Text>Agenda content</Text>,
  '(authenticated)/(tabs)/tournaments': () => <Text>Tournaments content</Text>,
  '(authenticated)/(tabs)/picks': () => <Text>Predictions content</Text>,
  '(authenticated)/(tabs)/games': () => <Text>Games content</Text>,
  '(authenticated)/(tabs)/teams': () => <Text>Teams content</Text>,
  '(authenticated)/games/[id]/index': () => <Text>Game details</Text>,
  '(authenticated)/games/create': CreateGameScreen,
  '(authenticated)/games/[id]/edit': EditGameScreen,
  '(authenticated)/games/transfer': GameTransferScreen,
  '(authenticated)/games/[id]/stats': GameStatsManagementScreen,
  '(authenticated)/stats/index': StatsScreen,
  '(authenticated)/stats/create': CreateStatScreen,
  '(authenticated)/stats/[id]/edit': EditStatScreen,
  '(authenticated)/stats/transfer': StatTransferScreen,
  '(authenticated)/user/[id]': () => <Text>User detail</Text>,
  '(authenticated)/_layout': AuthenticatedLayout,
  '(authenticated)/(tabs)/_layout': TabsLayout,
  '(authenticated)/(tabs)/profile': () => <Text>Profile content</Text>,
  '(authenticated)/(tabs)/users': () => <Text>Users content</Text>,
  '(authenticated)/admin/[id]': AdminUserScreen,
  login: () => <Text>Login content</Text>,
};
it('redirects a protected deep link to login', async () => {
  session(null);
  await renderRouter(routes, { initialUrl: '/profile' });
  expect(await screen.findByText('Login content')).toBeOnTheScreen();
});
it('returns from the calendar to Home through the branded header', async () => {
  session('user');
  await renderRouter(routes, { initialUrl: '/matches' });
  expect(await screen.findByText('Agenda content')).toBeOnTheScreen();
  await fireEvent.press(
    screen.getByRole('button', { name: 'Epick’em · Home' }),
  );
  expect(await screen.findByText('Home content')).toBeOnTheScreen();
});

it('waits for restoration before rendering protected navigation', async () => {
  session(null, true);
  await renderRouter(routes, { initialUrl: '/profile' });
  expect(screen.getByLabelText('Restoring session')).toBeOnTheScreen();
  expect(screen.queryByText('Profile content')).toBeNull();
});
it.each([DefaultTheme, DarkTheme])(
  'mounts native vector tab icons with active and inactive theme colors (dark: $dark)',
  async (theme) => {
    session('user');
    await renderRouter(
      {
        ...routes,
        _layout: () => (
          <ThemeProvider value={theme}>
            <Slot />
          </ThemeProvider>
        ),
      },
      { initialUrl: '/profile' },
    );
    expect(await screen.findByText('Profile content')).toBeOnTheScreen();
    for (const [label, name] of [
      ['Home', 'home'],
      ['Matches', 'matches'],
      ['Tournaments', 'tournaments'],
      ['Picks', 'picks'],
      ['Profile', 'profile'],
    ]) {
      expect(screen.getByLabelText(label)).toBeOnTheScreen();
      expect(screen.getAllByTestId(name + '-tab-icon')[0].props).toMatchObject({
        vbWidth: 24,
        vbHeight: 24,
      });
    }
    for (const label of ['Games', 'Teams', 'Users'])
      expect(screen.queryByLabelText(label)).toBeNull();
    expect(screen.queryByTestId('users-tab-icon')).toBeNull();
    expect(screen.queryByText('⏷')).toBeNull();
    expect(screen.getAllByTestId('profile-tab-icon')[0].props).toMatchObject({
      vbWidth: 24,
      vbHeight: 24,
    });
    expect(
      screen.getAllByTestId('profile-tab-icon').map((icon) => icon.props.color),
    ).toContain(colors[theme.dark ? 'dark' : 'light']['primary-text']);
  },
);
it.each(['user', 'watcher'] as const)(
  'blocks administrative deep links for %s',
  async (role) => {
    session(role);
    await renderRouter(routes, { initialUrl: `/admin/${user.id}` });
    expect(await screen.findByText('Games content')).toBeOnTheScreen();
    expect(screen.queryByText('Manage user')).toBeNull();
  },
);

it('returns from Settings to Login after logout and rejects subsequent protected navigation', async () => {
  session('user');
  let snapshot = jest.mocked(useAuth)();
  const listeners = new Set<() => void>();
  snapshot = {
    ...snapshot,
    logout: async () => {
      snapshot = { ...snapshot, user: null, token: null };
      listeners.forEach((listener) => listener());
    },
  };
  jest.mocked(useAuth).mockImplementation(() =>
    useSyncExternalStore(
      (listener) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      () => snapshot,
    ),
  );
  await renderRouter(
    {
      ...routes,
      _layout: () => (
        <PreferencesProvider>
          <ThemeProvider value={DefaultTheme}>
            <Slot />
          </ThemeProvider>
        </PreferencesProvider>
      ),
      '(authenticated)/(tabs)/profile': ProfileScreen,
    },
    { initialUrl: '/profile' },
  );
  await fireEvent.press(await screen.findByLabelText('Log out'));
  expect(await screen.findByText('Login content')).toBeOnTheScreen();
  await act(async () => {
    router.push('/profile');
  });
  expect(await screen.findByText('Login content')).toBeOnTheScreen();
});

it.each(['user', 'watcher'] as const)(
  'blocks all Games administration deep links for %s',
  async (role) => {
    session(role);
    await renderRouter(routes, { initialUrl: '/games/create' });
    expect(await screen.findByText('Games content')).toBeOnTheScreen();
    await act(async () => {
      router.push(`/games/${user.id}/edit`);
    });
    expect(await screen.findByText('Games content')).toBeOnTheScreen();
    await act(async () => {
      router.push('/games/transfer');
    });
    expect(await screen.findByText('Games content')).toBeOnTheScreen();
    expect(screen.queryByLabelText('Name')).toBeNull();
  },
);
it('protects Games details and administration after session loss', async () => {
  session(null);
  await renderRouter(routes, { initialUrl: `/games/${user.id}` });
  expect(await screen.findByText('Login content')).toBeOnTheScreen();
});

it.each(['user', 'watcher'] as const)(
  'blocks statistics administration deep links for %s',
  async (role) => {
    session(role);
    await renderRouter(routes, { initialUrl: '/stats' });
    expect(await screen.findByText('Games content')).toBeOnTheScreen();

    for (const path of [
      '/stats/create',
      `/stats/${user.id}/edit`,
      '/stats/transfer',
      `/games/${user.id}/stats`,
    ] as const) {
      await act(async () => {
        router.push(path);
      });
      expect(await screen.findByText('Games content')).toBeOnTheScreen();
    }
  },
);

it('resumes a shared match after authentication and clears the pending destination on arrival', async () => {
  session(null);
  let snapshot = jest.mocked(useAuth)();
  const listeners = new Set<() => void>();
  jest.mocked(useAuth).mockImplementation(() =>
    useSyncExternalStore(
      (callback) => {
        listeners.add(callback);
        return () => {
          listeners.delete(callback);
        };
      },
      () => snapshot,
    ),
  );
  function Login() {
    const { target } = useInvitationReturn();
    const { user: current } = useAuth();
    return current ? (
      <Redirect href={target ?? '/(authenticated)/(tabs)/home'} />
    ) : (
      <Text>Awaiting sign-in</Text>
    );
  }
  function Destination() {
    const { target } = useInvitationReturn();
    return <Text>{target ? 'Opening fixture' : 'Requested fixture'}</Text>;
  }
  await renderRouter(
    {
      ...routes,
      _layout: () => (
        <InvitationReturnProvider>
          <Slot />
        </InvitationReturnProvider>
      ),
      login: Login,
      '(authenticated)/tournaments/[tournamentId]/steps/[stepId]/matches/[matchId]/index':
        Destination,
    },
    {
      initialUrl:
        '/tournaments/' + user.id + '/steps/' + user.id + '/matches/' + user.id,
    },
  );
  expect(await screen.findByText('Awaiting sign-in')).toBeOnTheScreen();
  await act(async () => {
    snapshot = { ...snapshot, user, token: 'test' };
    listeners.forEach((callback) => callback());
  });
  expect(await screen.findByText('Requested fixture')).toBeOnTheScreen();
});
