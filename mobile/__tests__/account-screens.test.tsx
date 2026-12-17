import { listPictures, savePicture } from '@/features/pictures/api';
import { PreferencesProvider } from '../src/features/preferences/provider';
import {
  render,
  screen,
  fireEvent,
  waitFor,
  act,
} from '@testing-library/react-native';
import { Alert } from 'react-native';
import ProfileScreen from '../src/screens/account/ProfileScreen';
import UsersScreen from '../src/screens/users/UsersScreen';
import AdminUserScreen from '../src/screens/users/AdminUserScreen';
import UserDetailsScreen from '../src/screens/users/UserDetailsScreen';
import { useAuth } from '../src/features/auth/session';
import * as accounts from '../src/features/users/api';
import { router } from 'expo-router';
jest.mock('@/features/pictures/api', () => ({
  ...jest.requireActual('@/features/pictures/api'),
  listPictures: jest.fn(),
  savePicture: jest.fn(),
}));

// React Native's default refresh mock drops props, including its refresh callback.
jest.mock(
  'react-native/Libraries/Components/RefreshControl/RefreshControl',
  () => {
    const React = jest.requireActual<typeof import('react')>('react');
    const { View } =
      jest.requireActual<typeof import('react-native')>('react-native');
    return {
      __esModule: true,
      default: (props: import('react-native').RefreshControlProps) =>
        React.createElement(View, props),
    };
  },
);

jest.mock('../src/features/auth/session', () => ({ useAuth: jest.fn() }));
jest.mock('../src/features/users/api');
jest.mock('expo-router', () => ({
  router: { replace: jest.fn(), push: jest.fn() },
  useLocalSearchParams: () => ({ id: '22222222-2222-4222-8222-222222222222' }),
  useFocusEffect: (callback: () => void) => {
    const { useEffect } = jest.requireActual('react');
    useEffect(callback, [callback]);
  },
  Redirect: () => null,
}));
const user = {
  id: '22222222-2222-4222-8222-222222222222',
  username: 'alice',
  role: 'user' as const,
  email: 'alice@example.com',
};
const auth = {
  token: 'test-token',
  user,
  initializing: false,
  secondFactorRequired: false,
  verifySecondFactor: jest.fn(),
  completeGoogle: jest.fn(),
  signIn: jest.fn(),
  logout: jest.fn(),
  refreshUser: jest.fn().mockResolvedValue(undefined),
  updateCurrentUser: jest.fn(),
  clearSession: jest.fn().mockResolvedValue(undefined),
};
beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(useAuth).mockReturnValue(auth);
  jest.mocked(accounts.getUser).mockResolvedValue(user);
});
it('updates own profile without a role field and refreshes displayed identity', async () => {
  jest
    .mocked(accounts.updateMe)
    .mockResolvedValue({ ...user, username: 'renamed' });
  await render(
    <PreferencesProvider>
      <ProfileScreen />
    </PreferencesProvider>,
  );
  await screen.findByText('Account');
  await fireEvent.press(screen.getByLabelText('Edit account'));
  expect(screen.queryByLabelText('Role: admin')).toBeNull();
  await fireEvent.changeText(screen.getByLabelText('Username'), 'renamed');
  await fireEvent.press(screen.getByLabelText('Save changes'));
  expect(accounts.updateMe).toHaveBeenCalledWith('test-token', {
    username: 'renamed',
  });
  expect(auth.updateCurrentUser).toHaveBeenCalledWith({
    ...user,
    username: 'renamed',
  });
  expect(auth.refreshUser).toHaveBeenCalled();
});
it('normalizes and updates only the current account recovery email', async () => {
  jest
    .mocked(accounts.updateMe)
    .mockResolvedValue({ ...user, pending_email: 'new@example.com' });
  await render(
    <PreferencesProvider>
      <ProfileScreen />
    </PreferencesProvider>,
  );
  await screen.findByText('Account');
  await fireEvent.press(screen.getByLabelText('Edit account'));
  await fireEvent.changeText(
    screen.getByLabelText('Email address'),
    ' New@Example.COM ',
  );
  await fireEvent.press(screen.getByLabelText('Save changes'));
  expect(accounts.updateMe).toHaveBeenCalledWith('test-token', {
    email: 'new@example.com',
  });
  expect(accounts.updateUser).not.toHaveBeenCalled();
});
it('saves a profile preset outside the account PATCH', async () => {
  jest
    .mocked(listPictures)
    .mockResolvedValue([{ id: '1', data_url: 'data:image/png;base64,test' }]);
  await render(
    <PreferencesProvider>
      <ProfileScreen />
    </PreferencesProvider>,
  );
  await screen.findByText('Account');
  await fireEvent.press(screen.getByLabelText('Edit account'));
  await fireEvent.press(screen.getByLabelText('Gallery'));
  await fireEvent.press(await screen.findByLabelText('Preset 1'));
  await fireEvent.press(screen.getByLabelText('Save changes'));
  expect(savePicture).toHaveBeenCalledWith(auth.token, 'users', user.id, {
    preset: '1',
    data_url: 'data:image/png;base64,test',
  });
  expect(accounts.updateMe).not.toHaveBeenCalled();
  expect(auth.updateCurrentUser).toHaveBeenCalledWith({
    ...user,
    picture_url: '/pictures/users/' + user.id,
  });
});
it('removes an existing profile picture with Delete', async () => {
  jest.mocked(useAuth).mockReturnValue({
    ...auth,
    user: { ...user, picture_url: 'https://cdn.example.com/alice.png' },
  });
  jest.mocked(accounts.updateMe).mockResolvedValue(user);
  await render(
    <PreferencesProvider>
      <ProfileScreen />
    </PreferencesProvider>,
  );
  await screen.findByText('Account');
  await fireEvent.press(screen.getByLabelText('Edit account'));
  await fireEvent.press(screen.getByLabelText('Remove picture'));
  await fireEvent.press(screen.getByLabelText('Save changes'));
  expect(savePicture).toHaveBeenCalledWith(auth.token, 'users', user.id, null);
  expect(accounts.updateMe).not.toHaveBeenCalled();
});
it('clears the revoked local session after changing the current password', async () => {
  jest.mocked(accounts.updateMe).mockResolvedValue(user);
  await render(
    <PreferencesProvider>
      <ProfileScreen />
    </PreferencesProvider>,
  );
  await screen.findByText('Account');
  await fireEvent.press(screen.getByLabelText('Edit account'));
  await fireEvent.changeText(
    screen.getByLabelText('New password'),
    'Password1!',
  );
  await fireEvent.changeText(
    screen.getByLabelText('Confirm new password'),
    'Password1!',
  );
  await fireEvent.press(screen.getByLabelText('Save changes'));
  await waitFor(() => expect(auth.clearSession).toHaveBeenCalled());
  expect(router.replace).toHaveBeenCalledWith('/login');
});
it('requires explicit confirmation before deleting the current account', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  await render(
    <PreferencesProvider>
      <ProfileScreen />
    </PreferencesProvider>,
  );
  await screen.findByText('Account');
  await fireEvent.press(screen.getByLabelText('Delete my account'));
  expect(accounts.deleteMe).not.toHaveBeenCalled();
  const buttons = alert.mock.calls[0][2]!;
  await act(async () => {
    buttons.find((button) => button.style === 'destructive')!.onPress!();
  });
  await waitFor(() => expect(auth.clearSession).toHaveBeenCalled());
  expect(accounts.deleteMe).toHaveBeenCalledWith('test-token');
  alert.mockRestore();
});
it('does not submit an invalid password', async () => {
  await render(
    <PreferencesProvider>
      <ProfileScreen />
    </PreferencesProvider>,
  );
  await screen.findByText('Account');
  await fireEvent.press(screen.getByLabelText('Edit account'));
  await fireEvent.changeText(screen.getByLabelText('New password'), 'short');
  await fireEvent.press(screen.getByLabelText('Save changes'));
  expect(
    screen.getByText('Password must contain 8–128 characters.'),
  ).toBeOnTheScreen();
  expect(accounts.updateMe).not.toHaveBeenCalled();
});
it('loads real pages and opens UUID details', async () => {
  jest
    .mocked(accounts.listUsers)
    .mockResolvedValueOnce(
      Array.from({ length: 20 }, (_, index) => ({
        ...user,
        id: `${index.toString(16).padStart(8, '0')}-2222-4222-8222-222222222222`,
      })),
    )
    .mockResolvedValueOnce([user]);
  await render(<UsersScreen />);
  await screen.findByText('Page 1');
  await waitFor(() => expect(screen.getByText('Next').parent).toBeTruthy());
  await fireEvent.press(screen.getByText('Next'));
  await waitFor(() =>
    expect(accounts.listUsers).toHaveBeenLastCalledWith('test-token', {
      limit: 20,
      offset: 20,
    }),
  );
  await fireEvent.press(await screen.findByLabelText('View profile for alice'));
  expect(router.push).toHaveBeenCalledWith({
    pathname: '/(authenticated)/user/[id]',
    params: { id: user.id },
  });
});
it.each(['user', 'watcher'] as const)(
  'hides administrative actions for %s profiles',
  async (role) => {
    jest.mocked(useAuth).mockReturnValue({ ...auth, user: { ...user, role } });
    await render(<UserDetailsScreen />);
    await screen.findByText('alice');
    expect(screen.queryByLabelText('Manage alice')).toBeNull();
  },
);
it('lets an admin change role and safely leaves admin navigation on self-demotion', async () => {
  jest
    .mocked(useAuth)
    .mockReturnValue({ ...auth, user: { ...user, role: 'admin' } });
  jest.mocked(accounts.getUser).mockResolvedValue({ ...user, role: 'admin' });
  jest.mocked(accounts.updateUser).mockResolvedValue(user);
  await render(<AdminUserScreen />);
  await fireEvent.press(await screen.findByLabelText('Role: user'));
  await fireEvent.press(screen.getByLabelText('Save changes'));
  expect(accounts.updateUser).toHaveBeenCalledWith('test-token', user.id, {
    role: 'user',
  });
  expect(router.replace).toHaveBeenCalledWith('/(authenticated)/(tabs)/users');
});

it('has one Settings logout control and delegates to the existing session logout', async () => {
  auth.logout.mockResolvedValue(undefined);
  await render(
    <PreferencesProvider>
      <ProfileScreen />
    </PreferencesProvider>,
  );
  await screen.findByText('Account');
  expect(screen.getAllByLabelText('Log out')).toHaveLength(1);
  expect(screen.getByText('Account')).toBeOnTheScreen();
  expect(screen.getByText('Appearance')).toBeOnTheScreen();
  expect(screen.getByText('Language')).toBeOnTheScreen();
  expect(screen.getByText('Session')).toBeOnTheScreen();
  await fireEvent.press(screen.getByLabelText('Log out'));
  expect(auth.logout).toHaveBeenCalledTimes(1);
});

it('keeps the populated user list visible during pull-to-refresh', async () => {
  let completeRefresh!: (users: (typeof user)[]) => void;
  jest
    .mocked(accounts.listUsers)
    .mockResolvedValueOnce([user])
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          completeRefresh = resolve;
        }),
    );
  await render(<UsersScreen />);
  await screen.findByLabelText('View profile for alice');
  await act(async () => {
    void screen.getByLabelText('Refresh users').props.onRefresh();
  });
  expect(screen.getByLabelText('View profile for alice')).toBeOnTheScreen();
  expect(screen.getByLabelText('Refresh users').props.refreshing).toBe(true);
  await act(async () => {
    completeRefresh([user]);
  });
  expect(screen.getByLabelText('Refresh users').props.refreshing).toBe(false);
});

it('retains the verified address while showing a resend action for its replacement', async () => {
  jest.mocked(useAuth).mockReturnValue({
    ...auth,
    user: {
      ...user,
      email_verified_at: '2026-11-03T12:00:00Z',
      pending_email: 'pending@example.com',
    },
  });
  await render(
    <PreferencesProvider>
      <ProfileScreen />
    </PreferencesProvider>,
  );
  expect(await screen.findByText('Verified email')).toBeOnTheScreen();
  expect(screen.getByText('alice@example.com')).toBeOnTheScreen();
  expect(
    screen.getByText(/Unverified email.*pending@example.com/),
  ).toBeOnTheScreen();
  await fireEvent.press(screen.getByText('Resend verification email'));
  expect(router.push).toHaveBeenCalledWith({
    pathname: '/verification-pending',
    params: { email: 'pending@example.com' },
  });
});

describe('account management failure and recovery', () => {
  function asAdmin(id = user.id) {
    jest
      .mocked(useAuth)
      .mockReturnValue({ ...auth, user: { ...user, id, role: 'admin' } });
  }

  it.each([true, false])(
    'confirms deletion and selects the correct session destination (self: %s)',
    async (self) => {
      asAdmin(self ? user.id : 'admin-id');
      const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
      try {
        jest.mocked(accounts.deleteUser).mockResolvedValue(undefined);
        await render(<AdminUserScreen />);
        await fireEvent.press(
          await screen.findByLabelText('Delete user alice'),
        );
        expect(accounts.deleteUser).not.toHaveBeenCalled();
        await act(async () =>
          alert.mock.calls[0][2]
            ?.find((button) => button.style === 'destructive')
            ?.onPress?.(),
        );
        expect(accounts.deleteUser).toHaveBeenCalledWith(auth.token, user.id);
        expect(auth.clearSession).toHaveBeenCalledTimes(self ? 1 : 0);
        expect(router.replace).toHaveBeenCalledWith(
          self ? '/login' : '/(authenticated)/(tabs)/users',
        );
      } finally {
        alert.mockRestore();
      }
    },
  );

  it('can retry loading a user and open the administration screen', async () => {
    asAdmin();
    jest.mocked(accounts.getUser).mockRejectedValueOnce(new Error('offline'));
    await render(<UserDetailsScreen />);
    await fireEvent.press(await screen.findByText('Retry'));
    await fireEvent.press(await screen.findByLabelText('Manage alice'));
    expect(router.push).toHaveBeenCalledWith({
      pathname: '/(authenticated)/admin/[id]',
      params: { id: user.id },
    });
  });

  it('keeps the administrative form after a failed save and allows a retry', async () => {
    asAdmin('admin-id');
    jest.mocked(accounts.getUser).mockRejectedValueOnce(new Error('offline'));
    jest
      .mocked(accounts.updateUser)
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ ...user, username: 'renamed' });
    await render(<AdminUserScreen />);
    await fireEvent.press(await screen.findByText('Retry'));
    await fireEvent.changeText(
      await screen.findByLabelText('Username'),
      'renamed',
    );
    await fireEvent.press(screen.getByLabelText('Save changes'));
    await waitFor(() => expect(accounts.updateUser).toHaveBeenCalledTimes(1));
    expect(router.replace).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByLabelText('Save changes'));
    expect(await screen.findByText('renamed')).toBeOnTheScreen();
    expect(accounts.updateUser).toHaveBeenCalledTimes(2);
  });

  it('restores directory results after a failed first load', async () => {
    jest
      .mocked(accounts.listUsers)
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce([user]);
    await render(<UsersScreen />);
    await fireEvent.press(await screen.findByText('Retry'));
    expect(
      await screen.findByLabelText('View profile for alice'),
    ).toBeOnTheScreen();
  });
});

it('keeps the session and lets the user retry a failed account deletion', async () => {
  jest.mocked(accounts.deleteMe).mockRejectedValueOnce(new Error('offline'));
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  try {
    await render(
      <PreferencesProvider>
        <ProfileScreen />
      </PreferencesProvider>,
    );
    await fireEvent.press(await screen.findByLabelText('Delete my account'));
    await act(async () =>
      alert.mock.lastCall?.[2]
        ?.find((button) => button.style === 'destructive')
        ?.onPress?.(),
    );
    expect(
      await screen.findByText(
        'Unable to contact the server. Please try again.',
      ),
    ).toBeOnTheScreen();
    expect(auth.clearSession).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByLabelText('Delete my account'));
    expect(alert).toHaveBeenCalledTimes(2);
  } finally {
    alert.mockRestore();
  }
});

it('reloads retained user rows when a refresh fails', async () => {
  jest
    .mocked(accounts.listUsers)
    .mockResolvedValueOnce([user])
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce([{ ...user, username: 'renamed' }]);
  await render(<UsersScreen />);
  await screen.findByLabelText('View profile for alice');
  await act(async () => {
    await screen.getByLabelText('Refresh users').props.onRefresh();
  });
  expect(screen.getByLabelText('View profile for alice')).toBeOnTheScreen();
  await fireEvent.press(await screen.findByText('Retry'));
  expect(
    await screen.findByLabelText('View profile for renamed'),
  ).toBeOnTheScreen();
});

it('allows an administrator to remove an avatar and retry after a rejected request', async () => {
  const admin = {
    ...user,
    role: 'admin' as const,
    picture_url: 'https://example.test/legacy.png',
  };
  jest.mocked(useAuth).mockReturnValue({ ...auth, user: admin });
  jest.mocked(accounts.getUser).mockResolvedValue(admin);
  jest
    .mocked(savePicture)
    .mockRejectedValueOnce(new Error('invalid'))
    .mockResolvedValueOnce(undefined);
  await render(<AdminUserScreen />);
  await fireEvent.press(await screen.findByLabelText('Remove picture'));
  await fireEvent.press(screen.getByLabelText('Save changes'));
  expect(await screen.findByText(/Image not saved/)).toBeOnTheScreen();
  await fireEvent.press(screen.getByLabelText('Save changes'));
  expect(savePicture).toHaveBeenLastCalledWith(
    auth.token,
    'users',
    user.id,
    null,
  );
  expect(auth.updateCurrentUser).toHaveBeenCalledWith({
    ...admin,
    picture_url: null,
  });
  expect(accounts.updateUser).not.toHaveBeenCalled();
});
