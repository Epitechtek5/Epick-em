import {
  render,
  screen,
  fireEvent,
  waitFor,
  act,
} from '@testing-library/react-native';
import { Alert } from 'react-native';
import GameStatOptionsScreen from '@/screens/games/GameStatOptionsScreen';
import StatTransferScreen from '@/screens/stats/StatTransferScreen';
import { ApiError } from '@/lib/api';
import { GameFileError } from '@/features/games/files';
import * as statFiles from '@/features/stats/files';
import { router } from 'expo-router';
import GameDetailsScreen from '../src/screens/games/GameDetailsScreen';
import StatsScreen from '../src/screens/stats/StatsScreen';
import GameStatsManagementScreen from '../src/screens/games/GameStatsManagementScreen';
import {
  CreateStatScreen,
  EditStatScreen,
} from '../src/screens/stats/StatEditorScreen';
import { useAuth } from '../src/features/auth/session';
import * as gameApi from '../src/features/games/api';
import * as statsApi from '../src/features/stats/api';
import i18n from '../src/i18n';
jest.mock('@/features/stats/files');

jest.mock('react-native-safe-area-context', () => ({
  ...jest.requireActual('react-native-safe-area-context'),
  useSafeAreaInsets: () => ({ top: 0, bottom: 24, left: 0, right: 0 }),
}));
jest.mock('../src/features/auth/session', () => ({ useAuth: jest.fn() }));
jest.mock('../src/features/games/api');
jest.mock('../src/features/stats/api');
jest.mock('expo-router', () => ({
  router: { replace: jest.fn(), push: jest.fn(), back: jest.fn() },
  useLocalSearchParams: () => ({
    id: '22222222-2222-4222-8222-222222222222',
    statId: '33333333-3333-4333-8333-333333333333',
  }),
  useFocusEffect: (callback: () => void) => {
    const { useEffect } = jest.requireActual<typeof import('react')>('react');
    useEffect(callback, [callback]);
  },
  Redirect: () => null,
}));

const id = '22222222-2222-4222-8222-222222222222';
const stat = {
  id: '33333333-3333-4333-8333-333333333333',
  name: 'Eliminations',
  key: 'kills',
  type: 'flat' as const,
};
const game = { id, name: 'Valorant', description: '', images: [] };
const session = {
  user: { id, username: 'admin', role: 'admin' as const },
  token: 'token',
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

beforeEach(async () => {
  jest.clearAllMocks();
  await i18n.changeLanguage('en');
  jest.mocked(useAuth).mockReturnValue(session);
  jest.mocked(gameApi.getGame).mockResolvedValue(game);
  jest.mocked(statsApi.listGameStats).mockResolvedValue([stat]);
  jest.mocked(statsApi.listStats).mockResolvedValue([stat]);
  jest.mocked(statsApi.getStat).mockResolvedValue(stat);
  jest.mocked(statsApi.associateStat).mockResolvedValue(undefined);
  jest.mocked(statsApi.removeStatAssociation).mockResolvedValue(undefined);
});

it.each(['user', 'watcher'] as const)(
  'shows game definitions but blocks all management routes for %s',
  async (role) => {
    jest.mocked(useAuth).mockReturnValue({
      ...session,
      user: { ...session.user, role },
    });
    const view = await render(<GameDetailsScreen />);
    await screen.findByText('Eliminations');
    expect(screen.getByText('kills')).toBeOnTheScreen();
    expect(screen.getByText('· Number')).toBeOnTheScreen();
    expect(screen.queryByText('Manage statistics')).toBeNull();
    await view.rerender(<StatsScreen />);
    expect(screen.queryByText('Create statistic')).toBeNull();
    await view.rerender(<CreateStatScreen />);
    expect(screen.queryByLabelText('Key')).toBeNull();
    await view.rerender(<EditStatScreen />);
    expect(screen.queryByLabelText('Key')).toBeNull();
    await view.rerender(<GameStatsManagementScreen />);
    expect(screen.queryByText('Associate with game')).toBeNull();
    expect(statsApi.associateStat).not.toHaveBeenCalled();
  },
);

it('opens the admin catalog from Games and permits editing a selected definition', async () => {
  await render(<StatsScreen />);
  await screen.findByText('Eliminations');
  await fireEvent.press(screen.getByLabelText('Edit Eliminations'));
  expect(router.push).toHaveBeenCalledWith({
    pathname: '/(authenticated)/stats/[id]/edit',
    params: { id: stat.id },
  });
});

it('creates valid definitions and rejects invalid keys in the shared form', async () => {
  jest.mocked(statsApi.createStat).mockResolvedValue(stat);
  await render(<CreateStatScreen />);
  await fireEvent.changeText(screen.getByLabelText('Name'), 'Eliminations');
  await fireEvent.changeText(screen.getByLabelText('Key'), 'Invalid Key');
  await fireEvent.press(screen.getByText('Save changes'));
  expect(await screen.findByText(/Key must be at most/)).toBeOnTheScreen();
  expect(statsApi.createStat).not.toHaveBeenCalled();
  await fireEvent.changeText(screen.getByLabelText('Key'), 'kills');
  await fireEvent.press(screen.getByText('Save changes'));
  await waitFor(() =>
    expect(statsApi.createStat).toHaveBeenCalledWith('token', {
      name: 'Eliminations',
      key: 'kills',
      type: 'flat',
      scope: 'participant',
    }),
  );
});

it('confirms removal before changing a game association', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  jest
    .mocked(statsApi.listGameStats)
    .mockResolvedValueOnce([stat])
    .mockResolvedValueOnce([]);
  await render(<GameStatsManagementScreen />);
  await screen.findByLabelText('Remove Eliminations from this game');
  await fireEvent.press(
    screen.getByLabelText('Remove Eliminations from this game'),
  );
  expect(statsApi.removeStatAssociation).not.toHaveBeenCalled();
  const buttons = alert.mock.calls[0][2];
  buttons?.[1]?.onPress?.();
  await waitFor(() =>
    expect(statsApi.removeStatAssociation).toHaveBeenCalledWith(
      'token',
      id,
      stat.id,
    ),
  );
  await waitFor(() =>
    expect(
      screen.queryByLabelText('Remove Eliminations from this game'),
    ).toBeNull(),
  );
  alert.mockRestore();
});

it('creates game-level selections with an explicit scope and preserves numeric edit restrictions', async () => {
  jest
    .mocked(statsApi.createStat)
    .mockResolvedValue({ ...stat, type: 'select', scope: 'match' });
  const view = await render(<CreateStatScreen />);
  await fireEvent.changeText(screen.getByLabelText('Name'), 'Map');
  await fireEvent.changeText(screen.getByLabelText('Key'), 'map');
  await fireEvent.press(screen.getByRole('radio', { name: 'Selection' }));
  await fireEvent.press(
    screen.getByLabelText('Applies to: Participant or player'),
  );
  await fireEvent.press(screen.getByRole('radio', { name: 'Each game' }));
  await fireEvent.press(screen.getByText('Save changes'));
  expect(statsApi.createStat).toHaveBeenCalledWith('token', {
    name: 'Map',
    key: 'map',
    type: 'select',
    scope: 'match',
  });
  await view.rerender(<EditStatScreen />);
  await screen.findByLabelText('Name');
  expect(screen.queryByRole('radio', { name: 'Selection' })).toBeNull();
  expect(screen.queryByRole('radio', { name: 'MVP' })).toBeNull();
});

it('preserves stable selection keys after deletion, relabeling, and a failed save', async () => {
  const definition = {
    ...stat,
    type: 'select' as const,
    options: [
      { key: 'map', label: 'Map' },
      { key: 'old', label: 'Old' },
    ],
  };
  jest.mocked(statsApi.listGameStats).mockResolvedValue([definition]);
  jest
    .mocked(statsApi.setStatOptions)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue([]);
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  try {
    await render(<GameStatOptionsScreen />);
    await screen.findByText(definition.name);
    await fireEvent.press(screen.getByText(i18n.t('stats.addOption')));
    expect(
      screen.getByText(i18n.t('stats.validation.options')),
    ).toBeOnTheScreen();
    await fireEvent.changeText(
      screen.getByLabelText(i18n.t('stats.optionLabel', { number: 2 })),
      '  Renamed  ',
    );
    await fireEvent.press(
      screen.getByLabelText(i18n.t('stats.removeOption', { name: 'Map' })),
    );
    await act(() =>
      alert.mock.lastCall?.[2]
        ?.find((button) => button.style === 'destructive')
        ?.onPress?.(),
    );
    await fireEvent.changeText(
      screen.getByLabelText(i18n.t('stats.newOption')),
      ' Máp ',
    );
    expect(screen.getByText(i18n.t('stats.addBeforeSave'))).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(i18n.t('stats.addOption')));
    await fireEvent.press(screen.getByText(i18n.t('common.save')));
    expect(await screen.findByText(i18n.t('errors.network'))).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(i18n.t('common.save')));
    expect(statsApi.setStatOptions).toHaveBeenLastCalledWith(
      'token',
      id,
      stat.id,
      [
        { key: 'old', label: 'Renamed' },
        { key: 'map_2', label: 'Máp' },
      ],
    );
    expect(router.back).toHaveBeenCalledTimes(1);
  } finally {
    alert.mockRestore();
  }
});

it('recovers when a statistic no longer exists on the selected game', async () => {
  jest
    .mocked(statsApi.listGameStats)
    .mockResolvedValueOnce([])
    .mockResolvedValue([{ ...stat, type: 'select' }]);
  await render(<GameStatOptionsScreen />);
  expect(
    await screen.findByText(i18n.t('stats.errors.notFound')),
  ).toBeOnTheScreen();
  await fireEvent.press(screen.getByText(i18n.t('common.retry')));
  expect(await screen.findByText(i18n.t('stats.noOptions'))).toBeOnTheScreen();
});

it('reports import cancellation, invalid file details and successful statistics transfers', async () => {
  jest
    .mocked(statFiles.pickAndImportStats)
    .mockRejectedValueOnce(new GameFileError('games.transferCanceled'))
    .mockRejectedValueOnce(
      new ApiError(400, 'invalid', undefined, ['file'], 'Line 2: missing key'),
    )
    .mockResolvedValueOnce({ created: 2, updated: 1 });
  await render(<StatTransferScreen />);
  for (const message of [
    i18n.t('stats.transferCanceled'),
    'Line 2: missing key',
    i18n.t('stats.importResult', { created: 2, updated: 1 }),
  ]) {
    await fireEvent.press(screen.getByText(i18n.t('stats.chooseFile')));
    expect(await screen.findByText(message)).toBeOnTheScreen();
  }
  await fireEvent.press(screen.getByText(i18n.t('stats.returnToCatalog')));
  expect(router.replace).toHaveBeenCalledWith('/(authenticated)/stats');
  await fireEvent.press(screen.getByText('CSV'));
  for (const [button, message, share] of [
    ['stats.shareFile', 'stats.shareClosed', true],
    ['stats.saveFile', 'stats.exportSaved', false],
  ] as const) {
    await fireEvent.press(screen.getByText(i18n.t(button)));
    expect(await screen.findByText(i18n.t(message))).toBeOnTheScreen();
    expect(statFiles.saveStatsExport).toHaveBeenLastCalledWith(
      'token',
      'csv',
      share,
      i18n.t('stats.export'),
    );
  }
});

it('sends only modified statistic fields and requires confirmation before retrying deletion', async () => {
  jest
    .mocked(statsApi.updateStat)
    .mockRejectedValueOnce(new ApiError(403, 'denied'))
    .mockResolvedValue(stat);
  jest
    .mocked(statsApi.deleteStat)
    .mockRejectedValueOnce(new ApiError(409, 'used', 'stat_in_use'))
    .mockResolvedValue(undefined);
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  try {
    await render(<EditStatScreen />);
    await screen.findByDisplayValue(stat.name);
    await fireEvent.press(screen.getByText('Save changes'));
    expect(await screen.findByText(i18n.t('form.noChanges'))).toBeOnTheScreen();
    await fireEvent.changeText(screen.getByLabelText('Name'), 'New name');
    await fireEvent.press(screen.getByText('Save changes'));
    expect(
      await screen.findByText(i18n.t('errors.forbidden')),
    ).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Save changes'));
    expect(statsApi.updateStat).toHaveBeenLastCalledWith('token', stat.id, {
      name: 'New name',
    });
    await fireEvent.press(screen.getByText(i18n.t('stats.delete')));
    expect(statsApi.deleteStat).not.toHaveBeenCalled();
    await act(() =>
      alert.mock.lastCall?.[2]
        ?.find((button) => button.style === 'destructive')
        ?.onPress?.(),
    );
    expect(
      await screen.findByText(i18n.t('stats.errors.inUse')),
    ).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(i18n.t('stats.delete')));
    await act(() =>
      alert.mock.lastCall?.[2]
        ?.find((button) => button.style === 'destructive')
        ?.onPress?.(),
    );
    expect(statsApi.deleteStat).toHaveBeenLastCalledWith('token', stat.id);
    expect(router.replace).toHaveBeenLastCalledWith('/(authenticated)/stats');
  } finally {
    alert.mockRestore();
  }
});

it('links available statistics on later pages and opens selection options for the current game', async () => {
  const fullPage = Array.from({ length: 20 }, (_, i) => ({
    ...stat,
    id: 'stat-' + i,
    name: 'Stat ' + i,
  }));
  const linked = {
    ...stat,
    id: 'option',
    name: 'Competition map',
    type: 'select' as const,
  };
  const candidate = { ...stat, id: 'candidate', name: 'Points' };
  jest
    .mocked(statsApi.listStats)
    .mockImplementation(async (_token, query) =>
      query?.offset ? [candidate] : fullPage,
    );
  jest
    .mocked(statsApi.listGameStats)
    .mockResolvedValueOnce([linked])
    .mockResolvedValue([linked, candidate]);
  jest
    .mocked(statsApi.associateStat)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue(undefined);
  await render(<GameStatsManagementScreen />);
  await fireEvent.press(
    await screen.findByText(i18n.t('stats.configureOptions')),
  );
  expect(router.push).toHaveBeenLastCalledWith({
    pathname: '/(authenticated)/games/[id]/stat-options/[statId]',
    params: { id, statId: linked.id },
  });
  await fireEvent.press(screen.getByText(i18n.t('users.next')));
  const add = () =>
    screen.getByLabelText(i18n.t('stats.addNamed', { name: candidate.name }));
  await screen.findByText('Points');
  await fireEvent.press(add());
  expect(await screen.findByText(i18n.t('errors.network'))).toBeOnTheScreen();
  await fireEvent.press(add());
  expect(statsApi.associateStat).toHaveBeenLastCalledWith(
    'token',
    id,
    candidate.id,
  );
  await waitFor(() => expect(add()).toBeDisabled());
  await fireEvent.press(screen.getByText(i18n.t('users.previous')));
  await screen.findByText('Stat 0');
  await fireEvent.press(screen.getByText(i18n.t('stats.create')));
  expect(router.push).toHaveBeenLastCalledWith('/(authenticated)/stats/create');
});

it('navigates through statistic catalog pages and the import and create routes', async () => {
  const fullPage = Array.from({ length: 20 }, (_, i) => ({
    ...stat,
    id: 'stat-' + i,
    name: 'Stat ' + i,
  }));
  jest
    .mocked(statsApi.listStats)
    .mockImplementation(async (_token, query) =>
      query?.offset ? [stat] : fullPage,
    );
  await render(<StatsScreen />);
  await screen.findByText('Stat 0');
  await fireEvent.press(screen.getByText(i18n.t('users.next')));
  expect(await screen.findByText(stat.name)).toBeOnTheScreen();
  await fireEvent.press(screen.getByText(i18n.t('users.previous')));
  await screen.findByText('Stat 0');
  for (const [key, path] of [
    ['stats.create', 'create'],
    ['stats.transfer', 'transfer'],
  ] as const) {
    await fireEvent.press(screen.getByText(i18n.t(key)));
    expect(router.push).toHaveBeenLastCalledWith(
      '/(authenticated)/stats/' + path,
    );
  }
});
