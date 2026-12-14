import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import BracketPredictionScreen from '@/screens/tournaments/BracketPredictionScreen';
import { useAuth } from '@/features/auth/session';
import { useGameResource } from '@/features/games/use-game-resource';
import {
  bracketPredictionsApi,
  type BracketMatch,
  type BracketPrediction,
} from '@/features/predictions/bracket-api';
import { ApiError } from '@/lib/api';
import i18n from '@/i18n';
import { session, tournament } from './fixtures/tournament';

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ tournamentId: 'tournament', stepId: 'step' }),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('@/features/auth/session', () => ({ useAuth: jest.fn() }));
jest.mock('@/features/games/use-game-resource', () => ({
  useGameResource: jest.fn(),
}));
jest.mock('@/features/predictions/live', () => ({ useLiveUpdates: jest.fn() }));
jest.mock('@/features/predictions/bracket-api', () => ({
  bracketPredictionsApi: jest.fn(),
}));

const phase: BracketPrediction = {
  step_id: 'step',
  step_position: 1,
  locked: false,
  locks_at: '2099-12-15T18:00:00Z',
  matches: [
    {
      ...match('semi-1'),
      round: 1,
      number: 1,
      slots: [{ participant_id: 'orbit' }, { participant_id: 'flare' }],
    },
    {
      ...match('semi-2'),
      round: 1,
      number: 2,
      slots: [{ participant_id: 'volt' }, { participant_id: 'echo' }],
    },
    {
      ...match('final'),
      round: 2,
      number: 3,
      slots: [
        { match_id: 'semi-1', result: 'winner' },
        { match_id: 'semi-2', result: 'winner' },
      ],
    },
  ],
};

function match(id: string): BracketMatch {
  return {
    id,
    round: null,
    number: null,
    bracket: null,
    slots: [null, null],
    points: 10,
    winner_id: null,
    outcome: null,
    awarded_points: null,
  };
}

const save = jest.fn();
const reload = jest.fn().mockResolvedValue(undefined);
function provide(bracket: BracketPrediction) {
  jest.mocked(useGameResource).mockReturnValue({
    data: {
      bracket,
      tournament: { ...tournament, id: 'tournament' },
      identities: {
        orbit: { participant_id: 'orbit', name: 'Orbit' },
        flare: { participant_id: 'flare', name: 'Flare' },
        volt: { participant_id: 'volt', name: 'Volt' },
        echo: { participant_id: 'echo', name: 'Echo' },
      },
    },
    loading: false,
    error: '',
    refreshing: false,
    reload,
    setData: jest.fn(),
    lastReadAt: undefined,
  });
}

beforeEach(async () => {
  await i18n.changeLanguage('en');
  save.mockReset();
  reload.mockClear();
  jest.mocked(useAuth).mockReturnValue(session);
  jest
    .mocked(bracketPredictionsApi)
    .mockReturnValue({ save, get: jest.fn(), list: jest.fn() });
});

async function predict() {
  await fireEvent.press(screen.getByRole('radio', { name: 'Match 1 · Orbit' }));
  await fireEvent.press(screen.getByRole('radio', { name: 'Match 2 · Volt' }));
  expect(screen.getByText('2 / 3 matches')).toBeOnTheScreen();
  await fireEvent.press(screen.getByRole('radio', { name: 'Match 3 · Orbit' }));
}

it('only saves a complete board and drops the stale finalist after editing a semifinal', async () => {
  provide(phase);
  save.mockResolvedValue(phase);
  await render(<BracketPredictionScreen />);
  expect(screen.getByRole('button', { name: 'Save bracket' })).toBeDisabled();
  await predict();
  expect(screen.getByRole('button', { name: 'Save bracket' })).toBeEnabled();

  await fireEvent.press(
    screen.getByRole('button', { name: 'Edit Semifinals' }),
  );
  await fireEvent.press(screen.getByRole('radio', { name: 'Match 1 · Flare' }));
  expect(screen.getByRole('button', { name: 'Save bracket' })).toBeDisabled();
  expect(screen.queryByRole('radio', { name: 'Match 3 · Orbit' })).toBeNull();

  await fireEvent.press(screen.getByRole('radio', { name: 'Match 3 · Flare' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Save bracket' }));
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith('tournament', 'step', [
      { match_id: 'semi-1', winner_id: 'flare' },
      { match_id: 'semi-2', winner_id: 'volt' },
      { match_id: 'final', winner_id: 'flare' },
    ]),
  );
  expect(await screen.findByText('Bracket saved.')).toBeOnTheScreen();
});

it('reloads and retains the previously saved board after a rejection at the phase lock', async () => {
  provide({
    ...phase,
    matches: phase.matches.map((entry, index) => ({
      ...entry,
      winner_id: ['flare', 'volt', 'flare'][index],
      outcome: 'pending',
    })),
  });
  save.mockRejectedValue(new ApiError(409, 'locked', 'prediction_locked'));
  await render(<BracketPredictionScreen />);
  await fireEvent.press(
    screen.getByRole('button', { name: 'Edit Semifinals' }),
  );
  await predict();
  await fireEvent.press(screen.getByRole('button', { name: 'Save bracket' }));
  await waitFor(() => expect(reload).toHaveBeenCalledWith(true, true));
  expect(screen.queryByRole('button', { name: 'Save bracket' })).toBeNull();
  expect(screen.getAllByText('Flare')).toHaveLength(2);
});
