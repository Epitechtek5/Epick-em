import { useEffect, useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';
import ProfileHomeScreen from '@/screens/account/ProfileHomeScreen';
import PredictionsHubScreen from '@/screens/tournaments/PredictionsHubScreen';
import { useAuth } from '@/features/auth/session';
import { listAgenda, type AgendaPage } from '@/features/agenda/api';
import Account from '@/app/(authenticated)/account';
import MyTeams from '@/app/(authenticated)/my-teams';
import { useGameResource } from '@/features/games/use-game-resource';
jest.mock('expo-router', () => ({
  router: { push: jest.fn() },
  Stack: { Screen: () => null },
}));
jest.mock('@/features/auth/session', () => ({ useAuth: jest.fn() }));
jest.mock('@/features/invitations/activity', () => ({
  useInvitationActivity: () => ({ count: 2 }),
}));
jest.mock('@/features/agenda/live', () => ({ useAgendaUpdates: jest.fn() }));
jest.mock('@/features/agenda/api', () => ({ listAgenda: jest.fn() }));
jest.mock('@/features/games/use-game-resource', () => ({
  useGameResource: jest.fn(),
}));
jest.mock(
  '@/screens/tournaments/MyPredictionsScreen',
  () =>
    function History() {
      const { Text } = jest.requireActual('react-native');
      return <Text>history entries</Text>;
    },
);
jest.mock(
  '@/screens/account/ProfileScreen',
  () =>
    function Settings() {
      const { Text } = jest.requireActual('react-native');
      return <Text>account settings</Text>;
    },
);
jest.mock(
  '@/screens/teams/TeamsScreen',
  () =>
    function Teams({ mine }: { mine?: boolean }) {
      const { Text } = jest.requireActual('react-native');
      return <Text>{mine ? 'member teams' : 'all teams'}</Text>;
    },
);
function mockAccount(role: 'user' | 'admin') {
  jest.mocked(useAuth).mockReturnValue({
    user: { id: 'u', username: 'Alice', role },
  } as ReturnType<typeof useAuth>);
}
it('exposes personal destinations, invitation counts and role-gated administration', async () => {
  mockAccount('user');
  const view = await render(<ProfileHomeScreen />);
  expect(screen.queryByText('User administration')).toBeNull();
  for (const [label, href] of [
    ['My teams', '/(authenticated)/my-teams'],
    ['Invitations', '/(authenticated)/invitations'],
    ['Account and settings', '/(authenticated)/account'],
    ['Help centre', '/help'],
  ]) {
    await fireEvent.press(screen.getByText(label));
    expect(router.push).toHaveBeenLastCalledWith(href);
  }
  expect(screen.getByText(/2.*invitation|invitation.*2/i)).toBeOnTheScreen();
  mockAccount('admin');
  await view.rerender(<ProfileHomeScreen />);
  await fireEvent.press(screen.getByText('User administration'));
  expect(router.push).toHaveBeenLastCalledWith('/(authenticated)/(tabs)/users');
});
it('keeps the existing account editor and passes the membership scope to the team list', async () => {
  const v = await render(<Account />);
  expect(screen.getByText('account settings')).toBeOnTheScreen();
  await v.rerender(<MyTeams />);
  expect(screen.getByText('member teams')).toBeOnTheScreen();
});
it('pages between eligible fixtures and preserves access to history and leaderboard', async () => {
  const api = jest.mocked(listAgenda);
  api.mockImplementation(async (_token, q) => ({
    items: [],
    next_cursor: q?.cursor ? null : 'next',
  }));
  jest
    .mocked(useGameResource)
    .mockImplementation(function useTestResource(load) {
      const [data, setData] = useState<AgendaPage | null>(null);
      useEffect(() => {
        void load('token').then((value) => setData(value as AgendaPage));
      }, [load]);
      return {
        data,
        error: '',
        loading: false,
        refreshing: false,
        reload: jest.fn(),
        setData: jest.fn(),
      } as ReturnType<typeof useGameResource<unknown>>;
    });
  await render(<PredictionsHubScreen />);
  expect(
    await screen.findByText('No matches are open for predictions.'),
  ).toBeOnTheScreen();
  await fireEvent.press(screen.getByText('Next'));
  expect(api).toHaveBeenLastCalledWith('token', {
    predictable: true,
    limit: 20,
    cursor: 'next',
  });
  await fireEvent.press(screen.getByText('Previous'));
  expect(api).toHaveBeenLastCalledWith('token', {
    predictable: true,
    limit: 20,
    cursor: undefined,
  });
  await fireEvent.press(screen.getByText('Prediction leaderboard'));
  expect(router.push).toHaveBeenCalledWith('/(authenticated)/leaderboard');
  await fireEvent.press(screen.getByRole('tab', { name: 'History' }));
  expect(screen.getByText('history entries')).toBeOnTheScreen();
});
