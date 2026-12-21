import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { router, usePathname } from 'expo-router';
import { AccessibilityInfo, Alert, Linking, Text } from 'react-native';
import ExternalImportsScreen from '@/screens/tournaments/ExternalImportsScreen';
import { useAuth } from '../src/features/auth/session';
import { useGameResource } from '../src/features/games/use-game-resource';
import {
  externalApi,
  type TournamentSource,
} from '../src/features/tournaments/external';
import { TournamentSourceContext } from '../src/features/tournaments/source-context';
import { withTournamentSource } from '../src/components/tournaments/TournamentSourceBoundary';
import ImportScreen from '../src/screens/tournaments/ExternalTournamentImportScreen';
import CompetitionScreen from '../src/screens/tournaments/ExternalCompetitionScreen';
import { ApiError, configureSessionRequest } from '../src/lib/api';
import i18n from '../src/i18n';

jest.mock('../src/features/auth/session', () => ({ useAuth: jest.fn() }));
jest.mock('../src/features/games/use-game-resource', () => ({
  useGameResource: jest.fn(),
}));
jest.mock('../src/features/tournaments/external', () => ({
  ...jest.requireActual('../src/features/tournaments/external'),
  externalApi: jest.fn(),
}));
jest.mock('expo-router', () => ({
  useFocusEffect: (effect: () => void | (() => void)) => {
    jest.requireActual('react').useEffect(effect, [effect]);
  },
  useLocalSearchParams: () => ({ tournamentId: 'tournament' }),
  usePathname: jest.fn(() => '/tournaments/tournament/external'),
  router: { push: jest.fn(), replace: jest.fn() },
}));
jest.mock('../src/components/teams/game-filter-select', () => ({
  GameFilterSelect: ({
    onSelect,
  }: {
    onSelect: (game: { id: string; name: string }) => void;
  }) => {
    const { Text } = jest.requireActual('react-native');
    return (
      <Text onPress={() => onSelect({ id: 'game', name: 'Smash' })}>
        Choose game
      </Text>
    );
  },
}));
const api = {
  connectors: jest.fn(),
  search: jest.fn(),
  resolve: jest.fn(),
  import: jest.fn(),
  list: jest.fn(),
  sync: jest.fn(),
  remove: jest.fn(),
  source: jest.fn(),
};
const source: TournamentSource = {
  id: 'source',
  provider: 'fake',
  provider_name: 'Example',
  url: 'https://example.test/cup',
  last_success_at: '2026-11-24T10:00:00Z',
  stale: false,
  capabilities: {
    phases: true,
    games: true,
    matches: true,
    standings: true,
    seeds: true,
    stages: true,
    characters: true,
  },
  snapshot: {
    provider: 'fake',
    external_id: 'cup',
    name: 'Cup',
    url: null,
    starts_at: null,
    ends_at: null,
    events: [
      {
        external_id: 'singles',
        name: 'Singles',
        game: 'Smash',
        url: null,
        starts_at: null,
        state: 'active',
        entrant_count: 2,
        phases: [],
        entrants: [
          { external_id: 'a', name: 'Alice', seed: 1 },
          { external_id: 'b', name: 'Bob', seed: null },
        ],
        standings: [{ entrant_id: 'a', placement: 1 }],
        matches: [
          {
            external_id: 'match',
            phase_id: null,
            group_id: null,
            round: null,
            round_label: 'Final',
            state: 'completed',
            slots: [
              { entrant_id: 'a', score: 3 },
              { entrant_id: 'b', score: null },
            ],
            winner_entrant_id: 'a',
            forfeit: false,
            games: [
              {
                external_id: null,
                order: 1,
                winner_entrant_id: 'a',
                stage: null,
                selections: [{ entrant_id: 'a', character: 'Mario' }],
              },
            ],
          },
        ],
      },
    ],
  },
};

beforeEach(async () => {
  jest.clearAllMocks();
  await i18n.changeLanguage('en');
  jest.mocked(useAuth).mockReturnValue({
    user: { id: 'admin', role: 'admin' },
    token: 'token',
  } as ReturnType<typeof useAuth>);
  jest.mocked(externalApi).mockReturnValue(api);
  api.source.mockResolvedValue(source);
  jest.mocked(useGameResource).mockReturnValue({
    data: [
      {
        id: 'fake',
        display_name: 'Example',
        capabilities: { search: true, url_resolution: true },
      },
    ],
    error: '',
    loading: false,
    refreshing: false,
    reload: jest.fn(),
    setData: jest.fn(),
  });
});

it('rejects unauthorized discovery without loading connectors', async () => {
  jest.mocked(useAuth).mockReturnValue({
    user: { id: 'user', role: 'user' },
    token: 'token',
  } as ReturnType<typeof useAuth>);
  await render(<ImportScreen />);
  expect(screen.queryByText('Find a tournament')).toBeNull();
  expect(useGameResource).not.toHaveBeenCalled();
});

it('resolves, selects events, previews and imports only after explicit confirmation', async () => {
  api.resolve.mockResolvedValue({
    tournament: source.snapshot,
    events: source.snapshot!.events,
    already_imported: null,
  });
  api.import.mockResolvedValue({ tournament_id: 'imported' });
  await render(<ImportScreen />);
  await fireEvent.changeText(
    screen.getByLabelText('Tournament URL'),
    'https://example.test/cup',
  );
  await fireEvent.press(screen.getByText('Find by URL'));
  await waitFor(() => expect(screen.getByText('Singles')).toBeTruthy());
  await fireEvent.press(screen.getByText('Select'));
  await fireEvent.press(screen.getByText('Choose game'));
  await fireEvent.press(screen.getByText('Review import'));
  expect(api.import).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByText('Confirm import'));
  await waitFor(() =>
    expect(api.import).toHaveBeenCalledWith({
      url: 'https://example.test/cup',
      event_ids: ['singles'],
      game_id: 'game',
    }),
  );
  expect(router.replace).toHaveBeenCalledWith(
    expect.objectContaining({ params: { tournamentId: 'imported' } }),
  );
});

it('opens an existing import without offering another confirmation', async () => {
  api.resolve.mockResolvedValue({
    tournament: source.snapshot,
    events: [],
    already_imported: 'existing',
  });
  await render(<ImportScreen />);
  await fireEvent.changeText(
    screen.getByLabelText('Tournament URL'),
    'https://example.test/cup',
  );
  await fireEvent.press(screen.getByText('Find by URL'));
  await waitFor(() =>
    expect(
      screen.getByText('This tournament is already imported.'),
    ).toBeTruthy(),
  );
  expect(screen.queryByText('Confirm import')).toBeNull();
  await fireEvent.press(screen.getByText('View tournament'));
  expect(router.replace).toHaveBeenCalledWith(
    expect.objectContaining({ params: { tournamentId: 'existing' } }),
  );
});

it('renders canonical games, seeds and standings without inventing missing scores or maps', async () => {
  await render(
    <TournamentSourceContext.Provider value={source}>
      <CompetitionScreen />
    </TournamentSourceContext.Provider>,
  );
  await fireEvent.press(screen.getByText('Participants'));
  expect(screen.getByText('Seed 1')).toBeTruthy();
  expect(screen.getByText('Not provided')).toBeTruthy();
  await fireEvent.press(screen.getByText('Standings'));
  expect(screen.getByText('#1')).toBeTruthy();
  await fireEvent.press(screen.getByText('Matches'));
  expect(screen.getByText('—')).toBeTruthy();
  await fireEvent.press(screen.getByText('Individual games'));
  expect(screen.getByText('Stage: Not provided')).toBeTruthy();
  expect(screen.getByText('Alice · Mario')).toBeTruthy();
});

it('reconciles an imported result during a pending read without resetting the standings tab', async () => {
  const original = process.env.EXPO_PUBLIC_API_URL;
  process.env.EXPO_PUBLIC_API_URL = 'https://api.example.test';
  const socket = {
    close: jest.fn(),
    send: jest.fn(),
    onmessage: undefined as ((message: { data: string }) => void) | undefined,
  };
  const transport = jest
    .spyOn(globalThis, 'WebSocket')
    .mockImplementation(() => socket as unknown as WebSocket);
  const announce = jest
    .spyOn(AccessibilityInfo, 'announceForAccessibility')
    .mockImplementation(() => {});
  try {
    const Reader = withTournamentSource(CompetitionScreen);
    await render(<Reader />);
    await fireEvent.press(
      await screen.findByText(i18n.t('external.standings')),
    );
    expect(await screen.findByText('Alice')).toBeOnTheScreen();
    const snapshot = source.snapshot!;
    const event = snapshot.events[0];
    let settle!: (value: TournamentSource) => void;
    api.source
      .mockReturnValueOnce(
        new Promise<TournamentSource>((resolve) => {
          settle = resolve;
        }),
      )
      .mockResolvedValueOnce({
        ...source,
        snapshot: {
          ...snapshot,
          events: [
            { ...event, standings: [{ entrant_id: 'b', placement: 1 }] },
          ],
        },
      });
    const sync = async () =>
      act(async () => {
        socket.onmessage?.({
          data: JSON.stringify({
            type: 'event',
            topic: 'tournament:tournament',
            event: 'tournament.updated',
            data: { cause: 'external_sync' },
          }),
        });
      });
    await sync();
    await sync();
    expect(api.source).toHaveBeenCalledTimes(2);
    await act(async () => settle(source));
    expect(await screen.findByText('Bob')).toBeOnTheScreen();
    expect(screen.queryByText('Alice')).toBeNull();
    expect(announce).toHaveBeenCalledTimes(1);
  } finally {
    transport.mockRestore();
    announce.mockRestore();
    if (original === undefined) delete process.env.EXPO_PUBLIC_API_URL;
    else process.env.EXPO_PUBLIC_API_URL = original;
  }
});

it('blocks mutation deep links and allows local routes after authoritative attribution', async () => {
  const Guarded = withTournamentSource(
    () => <Text>Edit competition</Text>,
    true,
  );
  const view = await render(<Guarded />);
  await waitFor(() =>
    expect(
      screen.getByText(
        'This competition is managed by its original source and cannot be modified here.',
      ),
    ).toBeTruthy(),
  );
  expect(screen.queryByText('Edit competition')).toBeNull();
  await view.unmount();
  api.source.mockResolvedValue(null);
  await render(<Guarded />);
  await waitFor(() =>
    expect(screen.getByText('Edit competition')).toBeTruthy(),
  );
});

it('keeps already loaded competition during temporary outages but removes it on access denial', async () => {
  jest.useFakeTimers();
  try {
    const Reader = withTournamentSource(() => <Text>Loaded competition</Text>);
    await render(<Reader />);
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByText('Loaded competition')).toBeTruthy();
    api.source.mockRejectedValueOnce(new Error('offline'));
    await act(async () => {
      jest.advanceTimersByTime(30_000);
      await Promise.resolve();
    });
    expect(screen.getByText('Loaded competition')).toBeTruthy();
    expect(screen.getByText(/Previously loaded data/)).toBeTruthy();
    api.source.mockRejectedValueOnce(new ApiError(403, 'denied'));
    await act(async () => {
      jest.advanceTimersByTime(30_000);
      await Promise.resolve();
    });
    expect(screen.queryByText('Loaded competition')).toBeNull();
  } finally {
    jest.useRealTimers();
  }
});

it('shows background import status and opens the competition after synchronization', async () => {
  jest.useFakeTimers();
  try {
    api.source.mockResolvedValue({
      ...source,
      last_success_at: null,
      snapshot: null,
    });
    const Reader = withTournamentSource(() => <Text>Ready competition</Text>);
    await render(<Reader />);
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByText(/Import in progress/)).toBeTruthy();
    expect(screen.queryByText('Ready competition')).toBeNull();
    expect(screen.getByRole('button', { name: 'Refresh' })).toBeDisabled();
    api.source.mockResolvedValue(source);
    await act(async () => {
      jest.advanceTimersByTime(5_000);
      await Promise.resolve();
    });
    expect(screen.getByText('Ready competition')).toBeTruthy();
    expect(screen.queryByText(/Import in progress/)).toBeNull();
  } finally {
    jest.useRealTimers();
  }
});

it('lets administrators resynchronize a stale import, open its tournament, and confirm its deletion', async () => {
  jest.mocked(useAuth).mockReturnValue({
    ...useAuth(),
    refreshUser: jest.fn().mockResolvedValue(undefined),
  });
  jest
    .mocked(useGameResource)
    .mockImplementation(
      jest.requireActual('../src/features/games/use-game-resource')
        .useGameResource,
    );
  const stale = {
    ...source,
    name: 'Spring Open',
    tournament_id: 'tournament',
    event_ids: ['singles'],
    stale: true,
  };
  const synced = { ...stale, stale: false };
  api.list
    .mockResolvedValueOnce([stale])
    .mockResolvedValueOnce([synced])
    .mockResolvedValue([]);
  api.sync
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(synced);
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  try {
    await render(<ExternalImportsScreen />);
    await screen.findByText('Spring Open');
    await fireEvent.press(screen.getByText(i18n.t('external.view')));
    expect(router.push).toHaveBeenLastCalledWith({
      pathname: '/(authenticated)/tournaments/[tournamentId]',
      params: { tournamentId: 'tournament' },
    });
    await fireEvent.press(screen.getByText(i18n.t('external.sync')));
    expect(await screen.findByText(i18n.t('errors.network'))).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(i18n.t('external.sync')));
    expect(
      await screen.findByText('fake · ' + i18n.t('external.readOnlyShort')),
    ).toBeOnTheScreen();
    expect(api.sync).toHaveBeenLastCalledWith(stale.id);
    await fireEvent.press(screen.getByText(i18n.t('external.remove')));
    expect(api.remove).not.toHaveBeenCalled();
    await act(() =>
      alert.mock.lastCall?.[2]
        ?.find((button) => button.style === 'destructive')
        ?.onPress?.(),
    );
    expect(api.remove).toHaveBeenCalledWith(stale.id);
    expect(
      await screen.findByText(i18n.t('external.noImports')),
    ).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(i18n.t('external.import')));
    expect(router.push).toHaveBeenLastCalledWith(
      '/(authenticated)/tournaments/external-import',
    );
  } finally {
    alert.mockRestore();
  }
});

it('recovers connector discovery, switches providers and reviews selected search results', async () => {
  jest.mocked(useAuth).mockReturnValue({
    ...useAuth(),
    refreshUser: jest.fn().mockResolvedValue(undefined),
  });
  jest
    .mocked(useGameResource)
    .mockImplementation(
      jest.requireActual('../src/features/games/use-game-resource')
        .useGameResource,
    );
  const capabilities = { search: true, url_resolution: true };
  api.connectors
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce([])
    .mockResolvedValue([
      { id: 'one', display_name: 'Provider one', capabilities },
      { id: 'two', display_name: 'Provider two', capabilities },
    ]);
  api.search
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([
      { ...source.snapshot, starts_at: 1730000000, url: source.url },
    ]);
  api.resolve.mockResolvedValue({
    tournament: source.snapshot,
    events: source.snapshot!.events,
    already_imported: null,
  });
  await render(<ImportScreen />);
  await fireEvent.press(await screen.findByText(i18n.t('common.retry')));
  expect(
    await screen.findByText(i18n.t('external.noConnectors')),
  ).toBeOnTheScreen();
  await fireEvent.press(screen.getByText(i18n.t('common.retry')));
  await fireEvent.changeText(
    await screen.findByLabelText(i18n.t('external.name')),
    'Cup',
  );
  await fireEvent.press(screen.getByText(i18n.t('external.search')));
  expect(
    await screen.findByText(i18n.t('external.noResults')),
  ).toBeOnTheScreen();
  await fireEvent.press(screen.getByText('Provider two'));
  expect(screen.queryByText(i18n.t('external.noResults'))).toBeNull();
  await fireEvent.press(screen.getByText(i18n.t('external.search')));
  expect(api.search).toHaveBeenLastCalledWith('two', 'Cup');
  await fireEvent.press(await screen.findByText(i18n.t('external.select')));
  await fireEvent.press(await screen.findByText(i18n.t('external.select')));
  await fireEvent.press(screen.getByText(i18n.t('external.selected')));
  expect(screen.getByText(i18n.t('external.review'))).toBeDisabled();
  await fireEvent.press(screen.getByText(i18n.t('external.select')));
  await fireEvent.press(screen.getByText('Choose game'));
  await fireEvent.press(screen.getByText(i18n.t('external.review')));
  api.import.mockResolvedValueOnce({ tournament_id: null });
  await fireEvent.press(screen.getByText(i18n.t('external.confirm')));
  expect(await screen.findByText(i18n.t('external.invalid'))).toBeOnTheScreen();
  await fireEvent.press(screen.getByText(i18n.t('common.back')));
  expect(screen.getByText(i18n.t('external.selected'))).toBeOnTheScreen();
  await fireEvent.press(screen.getByText(i18n.t('external.newSearch')));
  expect(screen.getByLabelText(i18n.t('external.name'))).toBeOnTheScreen();
});

it('recovers an unavailable source, refreshes the snapshot and routes to its competition', async () => {
  const path = jest.mocked(usePathname);
  path.mockReturnValue('/tournaments/tournament');
  const open = jest
    .spyOn(Linking, 'openURL')
    .mockRejectedValueOnce(new Error('no handler'));
  try {
    api.source.mockRejectedValueOnce(new Error('offline'));
    api.sync
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(source);
    const Reader = withTournamentSource(() => (
      <Text>Competition snapshot</Text>
    ));
    await render(<Reader />);
    await fireEvent.press(await screen.findByText(i18n.t('common.retry')));
    await fireEvent.press(await screen.findByText(i18n.t('external.sync')));
    expect(await screen.findByText(/Previously loaded data/)).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(i18n.t('common.retry')));
    await fireEvent.press(screen.getByText(i18n.t('external.sync')));
    await waitFor(() => expect(api.source).toHaveBeenCalledTimes(4));
    await fireEvent.press(
      screen.getByText(i18n.t('external.openSource', { source: 'Example' })),
    );
    expect(open).toHaveBeenCalledWith(source.url);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      new RegExp(i18n.t('external.linkError')),
    );
    await fireEvent.press(screen.getByText(i18n.t('external.competition')));
    expect(router.push).toHaveBeenLastCalledWith(
      expect.objectContaining({ params: { tournamentId: 'tournament' } }),
    );
  } finally {
    open.mockRestore();
    path.mockReturnValue('/tournaments/tournament/external');
  }
});

it('switches external events and opens their stage and match routes', async () => {
  const snapshot = source.snapshot!;
  const singles = snapshot.events[0];
  const doubles = {
    ...singles,
    name: 'Doubles',
    external_id: 'doubles',
    phases: [
      {
        external_id: 'p',
        name: 'Pools',
        format: 'pool',
        groups: [{ external_id: 'g', label: 'Group A' }],
      },
    ],
    standings: [
      { entrant_id: 'b', placement: 2 },
      { entrant_id: 'a', placement: 1 },
    ],
  };
  await render(
    <TournamentSourceContext.Provider
      value={{
        ...source,
        snapshot: { ...snapshot, events: [singles, doubles] },
        match_routes: {
          doubles: { match: { step_id: 'stage-id', match_id: 'local-match' } },
        },
      }}
    >
      <CompetitionScreen />
    </TournamentSourceContext.Provider>,
  );
  await fireEvent.press(screen.getByText('Doubles'));
  expect(screen.getByText('Pools')).toBeOnTheScreen();
  expect(screen.getByText(/Group A/)).toBeOnTheScreen();
  await fireEvent.press(screen.getByText(i18n.t('external.brackets')));
  expect(router.push).toHaveBeenLastCalledWith(
    expect.objectContaining({ pathname: expect.stringMatching(/\/steps$/) }),
  );
  await fireEvent.press(screen.getByText('Standings'));
  expect(
    screen.getAllByText(/^#[12]$/).map((item) => item.props.children),
  ).toEqual(['#1', '#2']);
  await fireEvent.press(screen.getByText('Matches'));
  await fireEvent.press(
    screen.getByText(i18n.t('predictions.matchPredictions')),
  );
  expect(router.push).toHaveBeenLastCalledWith(
    expect.objectContaining({
      params: {
        tournamentId: 'tournament',
        stepId: 'stage-id',
        matchId: 'local-match',
      },
    }),
  );
});

it.each(['imported', 'local', 'write'] as const)(
  'renders the fresh %s attribution before the pending refresh, keeping write deep links guarded',
  async (mode) => {
    api.source.mockReturnValue(new Promise(() => {}));
    const cached = mode === 'local' ? null : source;
    const read = jest.fn<void, [string, string]>();
    function peek<T>(token: string, path: string) {
      read(token, path);
      return token === 'token' &&
        path === '/tournaments/tournament/source?details=true'
        ? (cached as T | null)
        : undefined;
    }
    configureSessionRequest(null, undefined, peek);
    try {
      const Reader = withTournamentSource(
        () => <Text>Fixture controls</Text>,
        mode === 'write',
      );
      await render(<Reader />);
      if (mode === 'write') {
        expect(screen.queryByText('Fixture controls')).toBeNull();
        expect(read).not.toHaveBeenCalled();
      } else {
        expect(screen.getByText('Fixture controls')).toBeOnTheScreen();
        expect(read).toHaveBeenCalledWith(
          'token',
          '/tournaments/tournament/source?details=true',
        );
        if (mode === 'imported')
          expect(
            screen.getByText(i18n.t('external.readOnlyShort')),
          ).toBeOnTheScreen();
      }
    } finally {
      configureSessionRequest(null);
    }
  },
);
