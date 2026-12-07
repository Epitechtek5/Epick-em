import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Alert } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useAuth } from '@/features/auth/session';
import StepDetailsScreen from '@/screens/steps/StepDetailsScreen';
import StepEditorScreen from '@/screens/steps/StepEditorScreen';
import TournamentStepsScreen from '@/screens/steps/TournamentStepsScreen';
import { defaultStepRules } from '@/features/steps/types';
import { ApiError } from '@/lib/api';
import i18n from '@/i18n';
import {
  context,
  alice,
  bob,
  match,
  stepId,
  tournamentId,
} from './fixtures/match-games';
import { session, tournament } from './fixtures/tournament';

jest.mock('expo-router', () => ({
  useLocalSearchParams: jest.fn(),
  useFocusEffect: (focus: () => void | (() => void)) =>
    jest.requireActual('react').useEffect(focus, [focus]),
  router: { replace: jest.fn(), push: jest.fn() },
}));
jest.mock('@/features/auth/session', () => ({ useAuth: jest.fn() }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 0 }),
}));

const root = '/tournaments/' + tournamentId;
const steps = root + '/steps';
const path = steps + '/' + stepId;
const stage = {
  ...context.step,
  status: 'pending',
  format: 'pool',
  rules: defaultStepRules,
};
const event = { ...tournament, id: tournamentId, max_participants: 2 };
let routes: Record<string, unknown>;
const t = (key: string) => i18n.t(key);
const label = (key: string) => screen.getByLabelText(t(key));
const press = (key: string) => fireEvent.press(screen.getByText(t(key)));
const select = async (labelKey: string, value: string) => {
  await fireEvent.press(
    screen.getByLabelText(new RegExp('^' + t(labelKey) + ':')),
  );
  await fireEvent.press(screen.getByRole('radio', { name: value }));
};
function changes(method: string) {
  return jest
    .mocked(fetch)
    .mock.calls.filter(([, args]) => args?.method === method)
    .map(([url, args]) => ({
      path: new URL(String(url)).pathname,
      body: args?.body ? JSON.parse(String(args.body)) : null,
    }));
}
async function confirm(key: string) {
  const dialog = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await press(key);
  await act(async () => dialog.mock.calls.at(-1)?.[2]?.[1]?.onPress?.());
}

beforeEach(async () => {
  jest.clearAllMocks();
  await i18n.changeLanguage('en');
  process.env.EXPO_PUBLIC_API_URL = 'https://api.example.test';
  jest.mocked(useAuth).mockReturnValue({
    ...session,
    user: { ...session.user, role: 'admin' },
    refreshUser: jest.fn().mockResolvedValue(undefined),
  });
  jest.mocked(useLocalSearchParams).mockReturnValue({ tournamentId, stepId });
  routes = {
    ['GET ' + root]: event,
    ['GET ' + steps]: [stage],
    ['GET ' + path]: stage,
    ['GET ' + path + '/ranking']: [],
    ['GET ' + path + '/matches']: [],
    ['GET ' + root + '/participants']: [],
    ['POST ' + steps]: stage,
    ['PATCH ' + path]: stage,
    ['DELETE ' + path]: null,
  };
  globalThis.fetch = jest.fn(
    async (url: RequestInfo | URL, options?: RequestInit) => {
      const key =
        (options?.method ?? 'GET') + ' ' + new URL(String(url)).pathname;
      if (!Object.hasOwn(routes, key))
        throw new Error('Unexpected request ' + key);
      const value = routes[key];
      return {
        ok: !(value instanceof ApiError),
        status: value instanceof ApiError ? value.status : 200,
        json: async () =>
          value instanceof ApiError
            ? {
                errors: Object.fromEntries(
                  value.fields.map((field) => [field, 'invalid']),
                ),
              }
            : value,
      } as Response;
    },
  );
});
afterEach(() => jest.restoreAllMocks());

it('adds a stage with seeded placement and per-round overrides', async () => {
  jest.mocked(useLocalSearchParams).mockReturnValue({ tournamentId });
  routes['GET ' + steps] = [];
  routes['GET ' + root] = { ...event, max_participants: 4 };
  await render(<StepEditorScreen />);
  await screen.findByText(t('steps.editor.format'));
  await fireEvent.changeText(label('steps.fields.position'), '2');
  await press('common.save');
  expect(
    screen.getByText(t('steps.validation.positionSequence')),
  ).toBeOnTheScreen();
  await fireEvent.changeText(label('steps.fields.position'), '1');
  await fireEvent.changeText(label('steps.fields.groupCount'), '2');
  await fireEvent.changeText(label('steps.fields.groupSize'), '2');
  await fireEvent.changeText(label('steps.fields.matchesPerGroup'), '2');
  await fireEvent.changeText(label('steps.fields.advancePerGroup'), '1');
  await select(
    'steps.advanced.seeding',
    t('steps.advanced.seedingOptions.manual'),
  );
  await select(
    'steps.advanced.qualification',
    t('steps.advanced.qualificationOptions.rank'),
  );
  await select('steps.advanced.defaultSeries', 'BO3');
  await press('steps.advanced.addRound');
  await press('steps.advanced.addRound');
  await fireEvent.changeText(
    screen.getAllByLabelText(t('steps.advanced.round'))[1],
    '3',
  );
  await fireEvent.press(
    screen.getByLabelText(
      i18n.t('steps.advanced.roundSeries', { round: 3 }) + ': BO3',
    ),
  );
  await fireEvent.press(screen.getByRole('radio', { name: 'BO5' }));
  await fireEvent.press(screen.getAllByText(t('common.delete'))[0]);
  await press('common.save');
  await waitFor(() =>
    expect(router.replace).toHaveBeenCalledWith(
      expect.objectContaining({ params: { tournamentId, stepId } }),
    ),
  );
  expect(changes('POST')).toEqual([
    {
      path: steps,
      body: expect.objectContaining({
        position: 1,
        group_count: 2,
        group_size: 2,
        rules: {
          seeding: 'manual',
          qualification: 'rank',
          best_of: 3,
          best_of_by_round: { 3: 5 },
          scoring: null,
        },
      }),
    },
  ]);
}, 15000);

it('rejects duplicate tie breaks and saves their revised order', async () => {
  await render(<StepEditorScreen />);
  await screen.findByText(t('steps.editor.format'));
  for (const criterion of ['head_to_head', 'game_differential']) {
    await select(
      'steps.tiebreak.criterion',
      t('steps.advanced.criteria.' + criterion),
    );
    await press('steps.tiebreak.add');
  }
  await select(
    'steps.tiebreak.criterion',
    t('steps.advanced.criteria.head_to_head'),
  );
  await press('steps.tiebreak.add');
  expect(
    screen.getByText(t('steps.validation.tiebreakDuplicate')),
  ).toBeOnTheScreen();
  await fireEvent.press(
    screen.getByLabelText(
      i18n.t('steps.tiebreak.moveUp', { item: 'game_differential' }),
    ),
  );
  await fireEvent.press(
    screen.getByLabelText(
      i18n.t('steps.tiebreak.moveDown', { item: 'game_differential' }),
    ),
  );
  await fireEvent.press(
    screen.getByLabelText(
      i18n.t('steps.tiebreak.remove', { item: 'head_to_head' }),
    ),
  );
  await press('common.save');
  await waitFor(() =>
    expect(router.replace).toHaveBeenCalledWith(
      expect.objectContaining({ params: { tournamentId, stepId } }),
    ),
  );
  expect(changes('PATCH')).toEqual([
    { path, body: { tiebreak: ['game_differential'] } },
  ]);
});

it('patches just changed FFA scoring and recovers after a rejected save', async () => {
  await render(<StepEditorScreen />);
  await screen.findByText(t('steps.editor.format'));
  await press('common.save');
  expect(screen.getByText(t('tournaments.noChanges'))).toBeOnTheScreen();
  await select('steps.fields.matchType', t('steps.matchType.ffa'));
  await press('steps.advanced.customScoring');
  await fireEvent.changeText(label('steps.advanced.points.win'), '4,5');
  await press('steps.advanced.addPlacement');
  await fireEvent.changeText(
    screen.getByLabelText(i18n.t('steps.advanced.rankPoints', { rank: 1 })),
    '10',
  );
  routes['PATCH ' + path] = new ApiError(409, 'conflict');
  await press('common.save');
  expect(await screen.findByText(t('steps.errors.conflict'))).toBeOnTheScreen();
  routes['PATCH ' + path] = stage;
  await press('common.save');
  await waitFor(() => expect(router.replace).toHaveBeenCalled());
  expect(changes('PATCH').at(-1)?.body).toEqual({
    match_type: 'ffa',
    rules: {
      ...defaultStepRules,
      scoring: { win: 4.5, draw: 1, loss: 0, placement: [10] },
    },
  });
});

it('retries listing stages and navigates to create, edit and confirmed delete', async () => {
  routes['GET ' + steps] = new ApiError(500, 'offline');
  const view = await render(<TournamentStepsScreen />);
  await screen.findByText(t('errors.server'));
  routes['GET ' + steps] = [stage];
  await fireEvent.press(screen.getByText('Retry'));
  await screen.findByText(t('steps.create'));
  await press('steps.create');
  expect(router.push).toHaveBeenCalledWith(
    expect.objectContaining({
      pathname: expect.stringMatching(/steps\/create$/),
    }),
  );
  await view.rerender(<StepDetailsScreen />);
  await screen.findByText(t('steps.edit'));
  await press('steps.edit');
  expect(router.push).toHaveBeenLastCalledWith(
    expect.objectContaining({ params: { tournamentId, stepId } }),
  );
  routes['DELETE ' + path] = new ApiError(403, 'denied');
  await confirm('common.delete');
  expect(await screen.findByText(t('errors.forbidden'))).toBeOnTheScreen();
  routes['DELETE ' + path] = null;
  await confirm('common.delete');
  await waitFor(() =>
    expect(router.replace).toHaveBeenCalledWith(
      expect.objectContaining({ params: { tournamentId } }),
    ),
  );
});

it('generates a Swiss rematch only after confirmation and reports a failed stage closure', async () => {
  const swiss = {
    ...stage,
    format: 'swiss',
    position: 3,
    status: 'ongoing',
    matches_per_group: 3,
  };
  routes['GET ' + root] = { ...event, status: 'ongoing' };
  routes['GET ' + steps] = [
    swiss,
    { ...stage, id: alice, position: 1, status: 'finished' },
    { ...stage, id: bob, position: 2, status: 'finished' },
  ];
  routes['GET ' + path] = swiss;
  routes['GET ' + steps + '/' + bob + '/ranking'] = [
    {
      index: 1,
      participants: [
        { participant_id: alice, status: 'qualified' },
        { participant_id: bob, status: 'eliminated' },
      ],
    },
  ];
  routes['GET ' + path + '/matches'] = [
    { ...match, round: 1, status: 'finished' },
  ];
  routes['POST ' + path + '/rounds'] = new ApiError(400, 'pairing', undefined, [
    'pairing',
  ]);
  routes['POST ' + path + '/close'] = new ApiError(409, 'conflict');
  await render(<StepDetailsScreen />);
  await screen.findByText(t('steps.advanced.nextRound'));
  await press('steps.advanced.nextRound');
  await screen.findByText(t('steps.advanced.allowRematches'));
  routes['POST ' + path + '/rounds'] = { matches: [] };
  await confirm('steps.advanced.allowRematches');
  expect(changes('POST').map((c) => c.body)).toEqual([
    { allow_rematches: false },
    { allow_rematches: true },
  ]);
  await confirm('steps.close');
  expect(await screen.findByText(t('steps.errors.conflict'))).toBeOnTheScreen();
});
