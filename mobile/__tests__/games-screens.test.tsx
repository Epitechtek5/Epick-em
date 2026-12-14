import {
  listPictures,
  resolvePicture,
  savePicture,
} from '@/features/pictures/api';
import {
  render,
  screen,
  fireEvent,
  waitFor,
  act,
} from '@testing-library/react-native';
import { Alert } from 'react-native';
import { colorScheme } from 'nativewind';
import { router } from 'expo-router';
import GamesScreen from '../src/screens/games/GamesScreen';
import GameDetailsScreen from '../src/screens/games/GameDetailsScreen';
import {
  CreateGameScreen,
  EditGameScreen,
} from '../src/screens/games/GameEditorScreen';
import GameTransferScreen from '../src/screens/games/GameTransferScreen';
import { GameForm } from '../src/components/games/game-form';
import { useAuth } from '../src/features/auth/session';
import * as api from '../src/features/games/api';
import * as files from '../src/features/games/files';
import { ApiError } from '../src/lib/api';
import i18n from '../src/i18n';
jest.mock('@/features/pictures/api', () => ({
  ...jest.requireActual('@/features/pictures/api'),
  resolvePicture: jest.fn(),
  listPictures: jest.fn(),
  savePicture: jest.fn(),
}));

jest.mock('react-native-safe-area-context', () => ({
  ...jest.requireActual('react-native-safe-area-context'),
  useSafeAreaInsets: () => ({ top: 0, bottom: 24, left: 0, right: 0 }),
}));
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
jest.mock('../src/features/games/api');
jest.mock('../src/features/games/files');
jest.mock('expo-router', () => ({
  router: { replace: jest.fn(), push: jest.fn() },
  useLocalSearchParams: () => ({ id: '22222222-2222-4222-8222-222222222222' }),
  useFocusEffect: (callback: () => void) => {
    const { useEffect } = jest.requireActual<typeof import('react')>('react');
    useEffect(callback, [callback]);
  },
  Redirect: () => null,
}));
const id = '22222222-2222-4222-8222-222222222222';
const game = {
  id,
  name: 'Catalog entry',
  description: 'Backend description',
  images: ['https://example.org/primary.png', 'https://example.org/second.png'],
};
const session = {
  user: { id, username: 'alice', role: 'admin' as const },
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
beforeEach(async () => {
  jest.clearAllMocks();
  await i18n.changeLanguage('en');
  colorScheme.set('system');
  jest.mocked(useAuth).mockReturnValue(session);
  jest.mocked(api.listGames).mockResolvedValue([game]);
  jest.mocked(api.getGame).mockResolvedValue(game);
  jest.mocked(api.createGame).mockResolvedValue(game);
  jest.mocked(api.updateGame).mockResolvedValue(game);
});
it.each([
  [
    'en',
    'light',
    ['Create', 'Transfer', 'Stats'],
    ['Create game', 'Import / Export', 'Statistics'],
  ],
  [
    'en',
    'dark',
    ['Create', 'Transfer', 'Stats'],
    ['Create game', 'Import / Export', 'Statistics'],
  ],
  [
    'fr',
    'light',
    ['Créer', 'Transfert', 'Stats'],
    ['Créer un jeu', 'Importer / Exporter', 'Statistiques'],
  ],
  [
    'fr',
    'dark',
    ['Créer', 'Transfert', 'Stats'],
    ['Créer un jeu', 'Importer / Exporter', 'Statistiques'],
  ],
] as const)(
  'keeps compact Games actions in one flexible row in %s / %s',
  async (language, theme, labels, accessibleNames) => {
    await act(async () => i18n.changeLanguage(language));
    colorScheme.set(theme);
    await render(<GamesScreen />);

    const actionRow = screen.getByTestId('games-admin-actions');
    expect(actionRow.props.className).toContain('flex-row');
    expect(actionRow.props.className).not.toContain('flex-wrap');
    expect(actionRow.props.className).toContain('gap-2');

    for (const [index, accessibleName] of accessibleNames.entries()) {
      const button = screen.getByLabelText(accessibleName);
      expect(button.props.className).toContain('flex-1');
      expect(button.props.className).toContain('min-w-0');
      expect(button.props.className).toContain('min-h-14');
      expect(button.props.className).toContain('flex-col');
      const label = screen.getByText(labels[index]);
      expect(label.props.className).toContain('w-full');
      expect(label.props.numberOfLines).toBe(1);
      expect(label.props.adjustsFontSizeToFit).toBe(true);
    }

    await fireEvent.press(screen.getByLabelText(accessibleNames[0]));
    expect(router.push).toHaveBeenLastCalledWith(
      '/(authenticated)/games/create',
    );
    await fireEvent.press(screen.getByLabelText(accessibleNames[1]));
    expect(router.push).toHaveBeenLastCalledWith(
      '/(authenticated)/games/transfer',
    );
    await fireEvent.press(screen.getByLabelText(accessibleNames[2]));
    expect(router.push).toHaveBeenLastCalledWith('/(authenticated)/stats');
  },
);
it('lists games, opens UUID details, paginates and refreshes the current catalog', async () => {
  const page = Array.from({ length: 20 }, (_, index) => ({
    ...game,
    id: `${index}`.padStart(8, '0') + '-2222-4222-8222-222222222222',
    name: `Entry ${index}`,
  }));
  jest
    .mocked(api.listGames)
    .mockResolvedValueOnce(page)
    .mockResolvedValueOnce([game]);
  await render(<GamesScreen />);
  await screen.findByLabelText('View Entry 0');
  await fireEvent.press(screen.getByLabelText('View Entry 0'));
  expect(router.push).toHaveBeenCalledWith({
    pathname: '/(authenticated)/games/[id]',
    params: { id: page[0].id },
  });
  await fireEvent.press(screen.getByText('Next'));
  await screen.findByText('Backend description');
  expect(api.listGames).toHaveBeenLastCalledWith('test-token', {
    limit: 20,
    offset: 20,
  });
  await fireEvent(screen.getByLabelText('Refresh games'), 'refresh');
  await waitFor(() =>
    expect(api.listGames).toHaveBeenLastCalledWith('test-token', {
      limit: 20,
      offset: 0,
    }),
  );
});
it('shares in-flight refresh and ignores token rotation as a reason to refetch', async () => {
  let resolve!: (value: (typeof game)[]) => void;
  jest.mocked(api.listGames).mockReturnValue(
    new Promise((done) => {
      resolve = done;
    }),
  );
  const view = await render(<GamesScreen />);
  await fireEvent(screen.getByLabelText('Refresh games'), 'refresh');
  await fireEvent(screen.getByLabelText('Refresh games'), 'refresh');
  jest.mocked(useAuth).mockReturnValue({ ...session, token: 'rotated-token' });
  await view.rerender(<GamesScreen />);
  expect(api.listGames).toHaveBeenCalledTimes(1);
  await act(async () => resolve([game]));
  expect(await screen.findByText(game.name)).toBeOnTheScreen();
});
it('ignores an old request after leaving and reopening the catalog', async () => {
  let resolve!: (value: (typeof game)[]) => void;
  jest.mocked(api.listGames).mockReturnValueOnce(
    new Promise((done) => {
      resolve = done;
    }),
  );
  const view = await render(<GamesScreen />);
  await view.unmount();
  jest
    .mocked(api.listGames)
    .mockResolvedValue([{ ...game, name: 'Updated entry' }]);
  await render(<GamesScreen />);
  await screen.findByText('Updated entry');
  await act(async () => resolve([game]));
  expect(screen.queryByText('Catalog entry')).toBeNull();
});
it('shows an empty state and retries network errors', async () => {
  jest
    .mocked(api.listGames)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce([]);
  await render(<GamesScreen />);
  await screen.findByText('Unable to contact the server. Please try again.');
  await fireEvent.press(screen.getByText('Retry'));
  expect(await screen.findByText('No games found.')).toBeOnTheScreen();
});
it.each(['user', 'watcher'] as const)(
  'hides administration from %s and blocks editor / transfer rendering',
  async (role) => {
    jest
      .mocked(useAuth)
      .mockReturnValue({ ...session, user: { ...session.user, role } });
    const view = await render(<GamesScreen />);
    await screen.findByText(game.name);
    expect(screen.queryByText('Create game')).toBeNull();
    await view.rerender(<GameDetailsScreen />);
    await screen.findByText(game.name);
    expect(screen.queryByText('Edit game')).toBeNull();
    await view.rerender(<CreateGameScreen />);
    expect(screen.queryByLabelText('Name')).toBeNull();
    await view.rerender(<GameTransferScreen />);
    expect(files.pickAndImportGames).not.toHaveBeenCalled();
  },
);
it('displays details and additional images, handles broken URLs, and confirms deletion', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  await render(<GameDetailsScreen />);
  await screen.findByText(game.name);
  expect(api.getGame).toHaveBeenCalledWith('test-token', id);
  const images = screen.getAllByLabelText('Image for Catalog entry');
  expect(images).toHaveLength(2);
  await fireEvent(images[0], 'error');
  expect(
    screen.getByLabelText('Image unavailable for Catalog entry'),
  ).toBeOnTheScreen();
  await fireEvent.press(screen.getByText('Edit game'));
  expect(router.push).toHaveBeenCalledWith({
    pathname: '/(authenticated)/games/[id]/edit',
    params: { id },
  });
  await fireEvent.press(screen.getByText('Delete game'));
  expect(api.deleteGame).not.toHaveBeenCalled();
  const buttons = alert.mock.calls[0][2]!;
  await act(async () =>
    buttons.find((button) => button.style === 'destructive')!.onPress!(),
  );
  expect(api.deleteGame).toHaveBeenCalledWith('test-token', id);
  expect(router.replace).toHaveBeenCalledWith('/(authenticated)/(tabs)/games');
  alert.mockRestore();
});
it('shows unavailable details and a retry', async () => {
  jest.mocked(api.getGame).mockRejectedValueOnce(new ApiError(404, 'missing'));
  await render(<GameDetailsScreen />);
  await screen.findByText('This game could not be found.');
  await fireEvent.press(screen.getByText('Retry'));
  expect(await screen.findByText(game.name)).toBeOnTheScreen();
});
it('validates create inputs, submits real values and navigates to saved UUID', async () => {
  await render(<CreateGameScreen />);
  await fireEvent.press(screen.getByLabelText('Save changes'));
  expect(
    screen.getByText('Enter a name of 1–64 characters after trimming.'),
  ).toBeOnTheScreen();
  expect(api.createGame).not.toHaveBeenCalled();
  await fireEvent.changeText(screen.getByLabelText('Name'), ' Catalog entry ');
  await fireEvent.press(screen.getByLabelText('Save changes'));
  expect(api.createGame).toHaveBeenCalledWith('test-token', {
    name: game.name,
    description: '',
  });
  expect(router.replace).toHaveBeenCalledWith({
    pathname: '/(authenticated)/games/[id]',
    params: { id },
  });
});
it('prepopulates editing, sends only changed fields and supports image reordering / removal', async () => {
  jest
    .mocked(resolvePicture)
    .mockImplementation(
      async (path) => 'data:image/png;base64,' + path.slice(-1),
    );
  jest.mocked(api.getGame).mockResolvedValueOnce({
    ...game,
    images: [0, 1].map((slot) => '/pictures/games/' + id + '?slot=' + slot),
  });
  await render(<EditGameScreen />);
  await screen.findByLabelText('Name');
  expect(screen.getByLabelText('Name').props.value).toBe(game.name);
  await fireEvent.press(screen.getByLabelText('Move image 2 up'));
  await waitFor(() =>
    expect(screen.getAllByLabelText('Image preview')[0].props.source.uri).toBe(
      'data:image/png;base64,1',
    ),
  );
  await fireEvent.press(screen.getByLabelText('Remove image 2'));
  await fireEvent.press(screen.getByLabelText('Save changes'));
  expect(api.updateGame).not.toHaveBeenCalled();
  expect(savePicture).toHaveBeenCalledWith(
    session.token,
    'games',
    id,
    { data_url: 'data:image/png;base64,1' },
    0,
  );
  expect(savePicture).toHaveBeenCalledWith(session.token, 'games', id, null, 1);
});
it('maps backend duplicate-name errors to the name field and supports immediate French translation', async () => {
  const onSave = jest
    .fn()
    .mockRejectedValue(new ApiError(409, 'untrusted', 'game_name_taken'));
  await render(<GameForm initial={game} onSave={onSave} />);
  await fireEvent.press(screen.getByLabelText('Save changes'));
  expect(
    screen.getAllByText('A game with this name already exists.').length,
  ).toBeGreaterThan(0);
  await act(async () => i18n.changeLanguage('fr'));
  expect(screen.getByLabelText('Nom')).toBeOnTheScreen();
  expect(
    screen.getAllByText('Un jeu porte déjà ce nom.').length,
  ).toBeGreaterThan(0);
});
it('shows import result counts, returns to catalog and treats cancellation neutrally', async () => {
  jest
    .mocked(files.pickAndImportGames)
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ created: 2, updated: 1 });
  await render(<GameTransferScreen />);
  await fireEvent.press(screen.getByText('Choose JSON / CSV file'));
  expect(screen.queryByText('Return to catalog')).toBeNull();
  await fireEvent.press(screen.getByText('Choose JSON / CSV file'));
  expect(
    screen.getByText('Import complete: 2 created, 1 updated.'),
  ).toBeOnTheScreen();
  await fireEvent.press(screen.getByText('Return to catalog'));
  expect(router.replace).toHaveBeenCalledWith('/(authenticated)/(tabs)/games');
});
it('exports selected CSV and uses neutral share-sheet feedback', async () => {
  jest.mocked(files.saveGamesExport).mockResolvedValue();
  await render(<GameTransferScreen />);
  await fireEvent.press(screen.getByText('CSV'));
  await fireEvent.press(screen.getByText('Share file'));
  expect(files.saveGamesExport).toHaveBeenCalledWith(
    'test-token',
    'csv',
    true,
    'Export games',
  );
  expect(screen.getByText('Share sheet closed.')).toBeOnTheScreen();
});

it('retries a missing game, skips unchanged edits, and preserves changes after a rejected save', async () => {
  jest
    .mocked(api.getGame)
    .mockRejectedValueOnce(new ApiError(404, 'missing'))
    .mockResolvedValue(game);
  jest
    .mocked(api.updateGame)
    .mockRejectedValueOnce(new ApiError(403, 'forbidden'))
    .mockResolvedValue(game);
  await render(<EditGameScreen />);
  await fireEvent.press(await screen.findByText(i18n.t('common.retry')));
  await screen.findByDisplayValue(game.name);
  await fireEvent.press(screen.getByLabelText('Save changes'));
  expect(await screen.findByText(i18n.t('form.noChanges'))).toBeOnTheScreen();
  expect(api.updateGame).not.toHaveBeenCalled();
  await fireEvent.changeText(screen.getByLabelText('Name'), 'Renamed');
  await fireEvent.press(screen.getByLabelText('Save changes'));
  expect(
    (await screen.findAllByText(i18n.t('errors.forbidden'))).length,
  ).toBeGreaterThan(0);
  await fireEvent.press(screen.getByLabelText('Save changes'));
  expect(api.updateGame).toHaveBeenLastCalledWith(session.token, id, {
    name: 'Renamed',
  });
});

it('lets an administrator retry a failed file export and distinguishes picker cancellation', async () => {
  jest
    .mocked(files.saveGamesExport)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue(undefined);
  jest
    .mocked(files.fileErrorKey)
    .mockReturnValueOnce(null)
    .mockReturnValueOnce('games.transferCanceled');
  jest
    .mocked(files.pickAndImportGames)
    .mockRejectedValueOnce(new Error('dismissed'));
  await render(<GameTransferScreen />);
  await fireEvent.press(screen.getByText(i18n.t('games.saveFile')));
  expect(await screen.findByText(i18n.t('errors.network'))).toBeOnTheScreen();
  await fireEvent.press(screen.getByText(i18n.t('games.chooseFile')));
  expect(
    await screen.findByText(i18n.t('games.transferCanceled')),
  ).toBeOnTheScreen();
  await fireEvent.press(screen.getByText(i18n.t('games.saveFile')));
  expect(
    await screen.findByText(i18n.t('games.exportSaved')),
  ).toBeOnTheScreen();
  expect(files.saveGamesExport).toHaveBeenCalledWith(
    session.token,
    'json',
    false,
    i18n.t('games.export'),
  );
});

it('retries the image after creation and keeps the saved game ID', async () => {
  jest
    .mocked(listPictures)
    .mockResolvedValue([{ id: '2', data_url: 'data:image/png;base64,test' }]);
  jest
    .mocked(savePicture)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(undefined);
  await render(<CreateGameScreen />);
  await fireEvent.changeText(screen.getByLabelText('Name'), 'Example');
  await fireEvent.press(screen.getByText(i18n.t('games.addImage')));
  await fireEvent.press(screen.getByLabelText('Gallery'));
  await fireEvent.press(await screen.findByLabelText('Preset 2'));
  await fireEvent.press(screen.getByLabelText('Save changes'));
  expect(
    await screen.findByText(i18n.t('pictures.saveFailed')),
  ).toBeOnTheScreen();
  expect(router.replace).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByLabelText('Save changes'));
  expect(savePicture).toHaveBeenCalledTimes(2);
  expect(api.createGame).toHaveBeenCalledTimes(1);
  expect(router.replace).toHaveBeenCalledWith({
    pathname: '/(authenticated)/games/[id]',
    params: { id },
  });
});
it('asks for confirmation by replacement before discarding legacy gallery entries', async () => {
  await render(<EditGameScreen />);
  await fireEvent.press(await screen.findByLabelText('Remove image 2'));
  await fireEvent.press(screen.getByLabelText('Save changes'));
  expect(screen.getByText(i18n.t('pictures.replaceLegacy'))).toBeOnTheScreen();
  expect(savePicture).not.toHaveBeenCalled();
});
