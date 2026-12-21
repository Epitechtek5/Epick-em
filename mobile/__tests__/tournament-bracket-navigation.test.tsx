import { fireEvent, render, screen } from '@testing-library/react-native';
import { StageLinks } from '@/components/tournaments/TournamentLinks';
import { router, useLocalSearchParams } from 'expo-router';
import { TournamentBracket } from '@/components/tournaments/TournamentBracket';
import TournamentDetailsScreen from '@/screens/tournaments/TournamentDetailsScreen';
import { useGameResource } from '@/features/games/use-game-resource';
import { useAuth } from '@/features/auth/session';
import { listSteps } from '@/features/steps/api';
import type { TournamentStep } from '@/features/steps/types';
import { session, tournament } from './fixtures/tournament';
import i18n from '@/i18n';
jest.mock('@/features/auth/session', () => ({ useAuth: jest.fn() }));
jest.mock('@/features/games/use-game-resource', () => ({
  useGameResource: jest.fn(),
}));
jest.mock('@/features/steps/api', () => ({ listSteps: jest.fn() }));
jest.mock('expo-router', () => ({
  router: { push: jest.fn() },
  useLocalSearchParams: jest.fn(),
  useFocusEffect: jest.requireActual('react').useEffect,
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('@/screens/matches/MatchesScreen', () => {
  const RN = jest.requireActual('react-native');
  return {
    __esModule: true,
    default: ({ scope }: { scope: { stepId: string } }) => (
      <RN.Text>{'bracket ' + scope.stepId}</RN.Text>
    ),
  };
});
const stage = {
  id: 'stage-a',
  position: 1,
  status: 'finished',
  match_type: 'duel',
  format: 'single_elim',
} as TournamentStep;
const active = {
  ...stage,
  id: 'stage-b',
  position: 2,
  status: 'ongoing',
} as TournamentStep;
function resource(data: unknown, error = '') {
  return {
    data,
    loading: false,
    refreshing: false,
    error,
    reload: jest.fn(),
    setData: jest.fn(),
  };
}
beforeEach(async () => {
  await i18n.changeLanguage('en');
  jest.mocked(useAuth).mockReturnValue(session);
  jest
    .mocked(useLocalSearchParams)
    .mockReturnValue({ tournamentId: tournament.id });
});
it('selects the current elimination stage and lets the user open earlier stages', async () => {
  jest.mocked(useGameResource).mockReturnValue(resource([stage, active]));
  jest
    .mocked(listSteps)
    .mockResolvedValue([
      { ...stage, format: 'pool' },
      { ...stage, match_type: 'ffa' },
      active,
      stage,
    ]);
  await render(<TournamentBracket tournamentId={tournament.id} />);
  const load = jest.mocked(useGameResource).mock.calls[0][0];
  await expect(load('token')).resolves.toEqual([stage, active]);
  expect(await screen.findByText('bracket stage-b')).toBeOnTheScreen();
  await fireEvent.press(
    screen.getByText(i18n.t('steps.position', { position: 1 })),
  );
  expect(await screen.findByText('bracket stage-a')).toBeOnTheScreen();
});
it.each([
  { requested: stage.id, expected: stage.id },
  { requested: 'unavailable-stage', expected: active.id },
])(
  'shows the linked stage or falls back to the current bracket ($requested)',
  async ({ requested, expected }) => {
    jest.mocked(useLocalSearchParams).mockReturnValue({
      tournamentId: tournament.id,
      section: 'tree',
      stepId: requested,
    });
    jest.mocked(useGameResource).mockReturnValue(resource([stage, active]));
    await render(<TournamentDetailsScreen />);
    expect(screen.getByText('bracket ' + expected)).toBeOnTheScreen();
    const alternate = expected === stage.id ? active : stage;
    await fireEvent.press(
      screen.getByText(
        i18n.t('steps.position', { position: alternate.position }),
      ),
    );
    expect(screen.getByText('bracket ' + alternate.id)).toBeOnTheScreen();
  },
);

it('retains the open stage when a live result moves the competition on', async () => {
  jest.mocked(useGameResource).mockReturnValue(resource([stage, active]));
  const view = await render(<TournamentBracket tournamentId={tournament.id} />);
  expect(screen.getByText('bracket stage-b')).toBeOnTheScreen();
  jest.mocked(useGameResource).mockReturnValue(
    resource([
      { ...stage, status: 'ongoing' },
      { ...active, status: 'finished' },
    ]),
  );
  await view.rerender(<TournamentBracket tournamentId={tournament.id} />);
  expect(screen.getByText('bracket stage-b')).toBeOnTheScreen();
  jest.mocked(useGameResource).mockReturnValue(resource([stage]));
  await view.rerender(<TournamentBracket tournamentId={tournament.id} />);
  expect(screen.getByText('bracket stage-a')).toBeOnTheScreen();
});

it('offers a retry when bracket data cannot be loaded', async () => {
  const state = resource(null, 'errors.network');
  jest.mocked(useGameResource).mockReturnValue(state);
  await render(<TournamentBracket tournamentId={tournament.id} />);
  await fireEvent.press(screen.getByText('Retry'));
  expect(state.reload).toHaveBeenCalledWith(true);
});
it('opens the bracket from a shared tournament link and switches back to the overview', async () => {
  jest
    .mocked(useLocalSearchParams)
    .mockReturnValue({ tournamentId: tournament.id, section: 'tree' });
  jest.mocked(useGameResource).mockReturnValue(resource([]));
  await render(<TournamentDetailsScreen />);
  expect(
    screen.getByText('No elimination bracket for this tournament.'),
  ).toBeOnTheScreen();
  jest.mocked(useGameResource).mockReturnValue(
    resource({
      tournament,
      gameName: 'Rocket League',
      participants: [],
      teamRegistrations: [],
      loadedAt: Date.now(),
    }),
  );
  await fireEvent.press(screen.getByText('Overview'));
  expect(screen.getByText('Rocket League')).toBeOnTheScreen();
  jest.mocked(useGameResource).mockReturnValue(resource([stage]));
  await fireEvent.press(
    screen.getByRole('button', { name: i18n.t('navigation.tree') }),
  );
  expect(await screen.findByText('bracket stage-a')).toBeOnTheScreen();
});

it('retries the stage list and opens the exact stage from its overview link', async () => {
  const failed = resource(null, 'errors.network');
  jest.mocked(useGameResource).mockReturnValue(failed);
  const links = <StageLinks tournamentId={tournament.id} onPress={jest.fn()} />;
  const view = await render(links);
  await fireEvent.press(screen.getByText('Retry'));
  expect(failed.reload).toHaveBeenCalledWith(true);
  jest.mocked(listSteps).mockResolvedValue([stage]);
  const load = jest.mocked(useGameResource).mock.calls[0][0];
  await expect(load('token')).resolves.toEqual([stage]);
  expect(listSteps).toHaveBeenCalledWith('token', tournament.id);
  jest.mocked(useGameResource).mockReturnValue(resource([stage]));
  await view.rerender(
    <StageLinks tournamentId={tournament.id} onPress={jest.fn()} />,
  );
  await fireEvent.press(
    screen.getByText(
      i18n.t('steps.position', { position: 1 }) +
        ' · ' +
        i18n.t('steps.format.single_elim'),
    ),
  );
  expect(router.push).toHaveBeenLastCalledWith({
    pathname: '/(authenticated)/tournaments/[tournamentId]/steps/[stepId]',
    params: { tournamentId: tournament.id, stepId: stage.id },
  });
});
