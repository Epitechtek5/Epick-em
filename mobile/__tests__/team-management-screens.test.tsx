import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Alert } from 'react-native';
import { router } from 'expo-router';
import TeamCopyScreen from '@/screens/teams/TeamCopyScreen';
import TournamentTeamsScreen from '@/screens/teams/TournamentTeamsScreen';
import TeamTransferScreen from '@/screens/teams/TeamTransferScreen';
import * as nativeFiles from '@/features/games/files';
import { useAuth } from '../src/features/auth/session';
import * as gameApi from '../src/features/games/api';
import * as teamApi from '../src/features/teams/api';
import * as userApi from '../src/features/users/api';
import {
  TeamDetailsScreen,
  TournamentTeamDetailsScreen,
} from '../src/screens/teams/TeamDetailsScreen';
import { TeamMembersScreen } from '../src/screens/teams/TeamMembersScreen';
import i18n from '../src/i18n';

jest.mock('@/features/games/files', () => ({
  ...jest.requireActual('@/features/games/files'),
  pickAndImportFile: jest.fn(),
  saveExportFile: jest.fn(),
}));

jest.mock('react-native-safe-area-context', () => ({
  ...jest.requireActual('react-native-safe-area-context'),
  useSafeAreaInsets: () => ({ top: 0, bottom: 24, left: 0, right: 0 }),
}));
jest.mock('../src/features/auth/session', () => ({ useAuth: jest.fn() }));
jest.mock('../src/features/games/api');
jest.mock('../src/features/teams/api');
jest.mock('../src/features/users/api');
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn() },
  useLocalSearchParams: () => ({
    id: '33333333-3333-4333-8333-333333333333',
    tournamentId: 'tournament',
  }),
  useFocusEffect: (callback: () => void) => {
    const { useEffect } = jest.requireActual<typeof import('react')>('react');
    useEffect(callback, [callback]);
  },
}));

const teamId = '33333333-3333-4333-8333-333333333333';
const gameId = '22222222-2222-4222-8222-222222222222';
const ownerId = '55555555-5555-4555-8555-555555555555';
const otherUserId = '66666666-6666-4666-8666-666666666666';
const selectedUserId = '77777777-7777-4777-8777-777777777777';
const newUserId = '99999999-9999-4999-8999-999999999999';
const team = {
  id: teamId,
  game_id: gameId,
  name: 'Vitality',
  tag: 'VIT',
  picture_url: null,
  owner_id: ownerId,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};
const session = {
  user: { id: ownerId, username: 'alice', role: 'user' as const },
  token: 'test-token',
  initializing: false,
  secondFactorRequired: false,
  verifySecondFactor: jest.fn(),
  completeGoogle: jest.fn(),
  signIn: jest.fn(),
  logout: jest.fn(),
  refreshUser: jest.fn().mockResolvedValue(undefined),
  updateCurrentUser: jest.fn(),
  clearSession: jest.fn(),
};
const account = (id: string, username: string) => ({
  id,
  username,
  role: 'user' as const,
});

beforeEach(async () => {
  jest.clearAllMocks();
  await i18n.changeLanguage('en');
  jest.mocked(useAuth).mockReturnValue(session);
  jest.mocked(teamApi.getTeam).mockResolvedValue(team);
  jest.mocked(teamApi.listTeamMembers).mockResolvedValue([
    {
      user_id: ownerId,
      role: 'owner',
      joined_at: '2026-01-01T00:00:00Z',
      left_at: null,
    },
    {
      user_id: otherUserId,
      role: 'member',
      joined_at: '2026-01-02T00:00:00Z',
      left_at: null,
    },
    {
      user_id: selectedUserId,
      role: 'substitute',
      joined_at: '2026-01-03T00:00:00Z',
      left_at: null,
    },
    {
      user_id: '88888888-8888-4888-8888-888888888888',
      role: 'member',
      joined_at: '2026-01-04T00:00:00Z',
      left_at: '2026-02-01T00:00:00Z',
    },
  ]);
  jest.mocked(teamApi.listTournamentTeamMembers).mockResolvedValue([]);
  jest.mocked(teamApi.updateTeamMember).mockResolvedValue({
    user_id: otherUserId,
    role: 'substitute',
    joined_at: '2026-01-02T00:00:00Z',
    left_at: null,
  });
  jest.mocked(teamApi.removeTeamMember).mockResolvedValue(undefined);
  jest
    .mocked(userApi.listUsers)
    .mockResolvedValue([
      account(ownerId, 'alice'),
      account(otherUserId, 'bob'),
    ]);
  jest
    .mocked(userApi.getUser)
    .mockImplementation(async (_token, id) =>
      account(id, id === ownerId ? 'alice' : 'player'),
    );
  jest.mocked(gameApi.getGame).mockResolvedValue({
    id: gameId,
    name: 'Counter-Strike 2',
    description: '',
    images: [],
  });
});

it('shows team identity, game, membership counts, and owner actions', async () => {
  await render(<TeamDetailsScreen />);

  expect(await screen.findByText('Vitality')).toBeOnTheScreen();
  expect(screen.getByText('Game: Counter-Strike 2')).toBeOnTheScreen();
  expect(screen.getByText('Owner: alice')).toBeOnTheScreen();
  expect(screen.getByText('3')).toBeOnTheScreen();
  expect(screen.getByText('1', { exact: true })).toBeOnTheScreen();
  expect(screen.getByText('Edit team')).toBeOnTheScreen();
  expect(screen.getByText('Delete team')).toBeOnTheScreen();
  expect(teamApi.listTeamMembers).toHaveBeenCalledWith('test-token', teamId);
});

it('does not show owner actions to a non-owner, including an application admin', async () => {
  jest.mocked(useAuth).mockReturnValue({
    ...session,
    user: { ...session.user, id: otherUserId, role: 'admin' },
  });
  await render(<TeamDetailsScreen />);

  expect(await screen.findByText('Vitality')).toBeOnTheScreen();
  expect(screen.queryByText('Edit team')).toBeNull();
  expect(screen.queryByText('Delete team')).toBeNull();
  expect(screen.getByText('Members')).toBeOnTheScreen();
});

it('searches usernames, exposes later user pages, and excludes active members', async () => {
  jest
    .mocked(useAuth)
    .mockReturnValue({ ...session, user: { ...session.user, role: 'admin' } });
  jest
    .mocked(userApi.listUsers)
    .mockImplementation(async (_token, query) =>
      query?.offset === 20
        ? [account(newUserId, 'zara')]
        : [
            account(ownerId, 'alice'),
            account(otherUserId, 'bob'),
            account(newUserId, 'carol'),
            ...Array.from({ length: 17 }, (_, index) =>
              account(`first-page-${index}`, `user-${index}`),
            ),
          ],
    );
  await render(<TeamMembersScreen />);

  await screen.findByText('Active members');
  await fireEvent.press(screen.getByLabelText('Selected user: Choose a user'));
  const searchInput = screen.getByLabelText('Search usernames');
  await fireEvent.changeText(searchInput, 'bob');
  expect(
    screen.getByText('No usernames match your search on this page.'),
  ).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'alice' })).toBeNull();

  await fireEvent.changeText(searchInput, 'carol');
  expect(screen.getByText('carol')).toBeOnTheScreen();

  await fireEvent.press(screen.getByText('Next'));
  await waitFor(() =>
    expect(userApi.listUsers).toHaveBeenLastCalledWith('test-token', {
      limit: 20,
      offset: 20,
    }),
  );
  await fireEvent.changeText(screen.getByLabelText('Search usernames'), 'zara');
  await fireEvent.press(screen.getByText('zara'));

  expect(screen.getByLabelText('Selected user: zara')).toBeOnTheScreen();
});

it('selects a supported role and adds the selected account', async () => {
  jest
    .mocked(useAuth)
    .mockReturnValue({ ...session, user: { ...session.user, role: 'admin' } });
  jest
    .mocked(userApi.listUsers)
    .mockResolvedValue([account(newUserId, 'zara')]);
  jest.mocked(teamApi.addTeamMember).mockResolvedValue({
    user_id: newUserId,
    role: 'substitute',
    joined_at: '2026-01-04T00:00:00Z',
    left_at: null,
  });
  await render(<TeamMembersScreen />);

  await screen.findByText('Active members');
  await fireEvent.press(screen.getByLabelText('Selected user: Choose a user'));
  await fireEvent.press(await screen.findByText('zara'));
  await fireEvent.press(screen.getAllByText('Substitute')[0]);
  await fireEvent.press(
    screen.getAllByRole('button', { name: 'Add member' }).at(-1)!,
  );

  await waitFor(() =>
    expect(teamApi.addTeamMember).toHaveBeenCalledWith(
      'test-token',
      teamId,
      newUserId,
      'substitute',
    ),
  );
});

it('keeps the owner immutable and confirms before removing another member', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  await render(<TeamMembersScreen />);

  await screen.findByText('Former members');
  const memberRows = screen.getAllByRole('button', { name: 'Change role' });
  expect(memberRows).toHaveLength(2);
  await fireEvent.press(memberRows[0]);
  await waitFor(() =>
    expect(teamApi.updateTeamMember).toHaveBeenCalledWith(
      'test-token',
      teamId,
      otherUserId,
      'substitute',
    ),
  );

  await fireEvent.press(
    screen.getAllByRole('button', { name: 'Remove member' })[0],
  );
  expect(alert).toHaveBeenCalled();
  const buttons = alert.mock.calls[0][2];
  buttons?.[1]?.onPress?.();
  await waitFor(() =>
    expect(teamApi.removeTeamMember).toHaveBeenCalledWith(
      'test-token',
      teamId,
      otherUserId,
    ),
  );
  alert.mockRestore();
});

it('localizes member headings and searchable selection in French', async () => {
  jest
    .mocked(useAuth)
    .mockReturnValue({ ...session, user: { ...session.user, role: 'admin' } });
  await i18n.changeLanguage('fr');
  await render(<TeamMembersScreen />);

  expect(await screen.findByText('Membres actifs')).toBeOnTheScreen();
  await fireEvent.press(
    screen.getByLabelText('Utilisateur sélectionné : Choisir un utilisateur'),
  );
  expect(
    screen.getByLabelText('Rechercher un nom d’utilisateur'),
  ).toBeOnTheScreen();
});

const enrolledTeam = {
  ...team,
  id: 'enrolled',
  tournament_id: 'tournament',
  team_id: team.id,
};

it.each([true, false])(
  'copies an owned team with a custom selection: %s',
  async (custom) => {
    jest
      .mocked(teamApi.listTeams)
      .mockResolvedValue([
        team,
        { ...team, id: 'foreign', name: 'Another team', owner_id: newUserId },
      ]);
    jest.mocked(teamApi.createTournamentTeam).mockResolvedValue(enrolledTeam);
    jest
      .mocked(userApi.getUser)
      .mockImplementation(async (_token, id) =>
        account(id, id === otherUserId ? 'Bob' : 'Eve'),
      );
    await render(<TeamCopyScreen />);
    expect(screen.queryByText('Another team')).toBeNull();
    await fireEvent.press(await screen.findByText(team.name));
    const bob = await screen.findByText('Bob');
    if (custom) await fireEvent.press(bob);
    await fireEvent.press(screen.getByText(i18n.t('teams.copy')));
    expect(teamApi.createTournamentTeam).toHaveBeenCalledWith(
      session.token,
      'tournament',
      custom
        ? { team_id: team.id, member_ids: [selectedUserId] }
        : { team_id: team.id },
    );
    expect(router.replace).toHaveBeenCalledWith({
      pathname: '/(authenticated)/tournament-teams/[id]',
      params: { id: 'enrolled' },
    });
  },
);

it('opens tournament-specific team actions and pages back to the original roster', async () => {
  const fullPage = Array.from({ length: 20 }, (_, i) => ({
    ...enrolledTeam,
    id: String(i),
    name: 'Team ' + i,
  }));
  jest
    .mocked(teamApi.listTournamentTeams)
    .mockImplementation(async (_token, _id, query) =>
      query?.offset ? [enrolledTeam] : fullPage,
    );
  await render(<TournamentTeamsScreen />);
  await screen.findByText('Team 0', { exact: true });
  await fireEvent.press(screen.getByText(i18n.t('teams.create')));
  expect(router.push).toHaveBeenLastCalledWith({
    pathname: '/(authenticated)/tournaments/[tournamentId]/teams/create',
    params: { tournamentId: 'tournament' },
  });
  await fireEvent.press(screen.getByText(i18n.t('teams.copy')));
  expect(router.push).toHaveBeenLastCalledWith({
    pathname: '/(authenticated)/tournaments/[tournamentId]/teams/copy',
    params: { tournamentId: 'tournament' },
  });
  await fireEvent.press(screen.getByText(i18n.t('users.next')));
  await fireEvent.press(await screen.findByText(enrolledTeam.name));
  expect(router.push).toHaveBeenLastCalledWith({
    pathname: '/(authenticated)/tournament-teams/[id]',
    params: { id: 'enrolled' },
  });
  await fireEvent.press(screen.getByText(i18n.t('users.previous')));
  expect(await screen.findByText('Team 0', { exact: true })).toBeOnTheScreen();
});

it('imports and exports team files using the selected format and opens the updated catalog', async () => {
  jest
    .mocked(useAuth)
    .mockReturnValue({ ...session, user: { ...session.user, role: 'admin' } });
  jest
    .mocked(nativeFiles.pickAndImportFile)
    .mockResolvedValue({ created: 3, updated: 1 });
  await render(<TeamTransferScreen />);
  await fireEvent.press(screen.getByText(i18n.t('games.chooseFile')));
  expect(
    await screen.findByText(
      i18n.t('teams.importResult', { created: 3, updated: 1 }),
    ),
  ).toBeOnTheScreen();
  expect(nativeFiles.pickAndImportFile).toHaveBeenCalledWith(
    session.token,
    teamApi.importTeams,
    'teams',
  );
  await fireEvent.press(screen.getByText('CSV'));
  for (const [action, message, share] of [
    ['games.saveFile', 'teams.exportSaved', false],
    ['games.shareFile', 'teams.shareClosed', true],
  ] as const) {
    await fireEvent.press(screen.getByText(i18n.t(action)));
    expect(await screen.findByText(i18n.t(message))).toBeOnTheScreen();
    expect(nativeFiles.saveExportFile).toHaveBeenLastCalledWith(
      session.token,
      'csv',
      share,
      i18n.t('teams.transfer'),
      expect.stringMatching(/^teams-\d+$/),
      teamApi.exportTeams,
      'teams',
    );
  }
  await fireEvent.press(screen.getByText(i18n.t('teams.returnToCatalog')));
  expect(router.replace).toHaveBeenCalledWith('/(authenticated)/(tabs)/teams');
});

it('distinguishes an import cancellation from a transfer error and allows retry', async () => {
  jest
    .mocked(useAuth)
    .mockReturnValue({ ...session, user: { ...session.user, role: 'admin' } });
  jest
    .mocked(nativeFiles.pickAndImportFile)
    .mockRejectedValueOnce(
      new nativeFiles.GameFileError('games.transferCanceled'),
    )
    .mockRejectedValueOnce(new Error('offline'));
  await render(<TeamTransferScreen />);
  await fireEvent.press(screen.getByText(i18n.t('games.chooseFile')));
  expect(
    await screen.findByText(i18n.t('games.transferCanceled')),
  ).toBeOnTheScreen();
  await fireEvent.press(screen.getByText(i18n.t('games.chooseFile')));
  expect(await screen.findByText(i18n.t('errors.network'))).toBeOnTheScreen();
  expect(screen.queryByText(i18n.t('games.transferCanceled'))).toBeNull();
});

it.each([false, true])(
  'deletes only the selected team and returns to the correct catalog, tournament scoped: %s',
  async (tournament) => {
    jest
      .mocked(teamApi.getTournamentTeam)
      .mockResolvedValue({ ...team, team_id: teamId, tournament_id: 'cup' });
    const remove = tournament
      ? teamApi.deleteTournamentTeam
      : teamApi.deleteTeam;
    jest
      .mocked(remove)
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(undefined);
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    try {
      await render(
        tournament ? <TournamentTeamDetailsScreen /> : <TeamDetailsScreen />,
      );
      await fireEvent.press(await screen.findByText(i18n.t('teams.delete')));
      expect(remove).not.toHaveBeenCalled();
      await act(() =>
        alert.mock.lastCall?.[2]
          ?.find((button) => button.style === 'destructive')
          ?.onPress?.(),
      );
      expect(
        await screen.findByText(i18n.t('errors.network')),
      ).toBeOnTheScreen();
      await fireEvent.press(screen.getByText(i18n.t('teams.delete')));
      await act(() =>
        alert.mock.lastCall?.[2]
          ?.find((button) => button.style === 'destructive')
          ?.onPress?.(),
      );
      expect(remove).toHaveBeenLastCalledWith(session.token, team.id);
      expect(router.replace).toHaveBeenLastCalledWith(
        tournament
          ? {
              pathname: '/(authenticated)/tournaments/[tournamentId]/teams',
              params: { tournamentId: 'cup' },
            }
          : '/(authenticated)/(tabs)/teams',
      );
    } finally {
      alert.mockRestore();
    }
  },
);
