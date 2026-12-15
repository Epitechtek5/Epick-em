import {
  enter,
  press,
  setupTournamentScreen,
} from './fixtures/tournament-screen';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Alert } from 'react-native';
import { router } from 'expo-router';
import * as live from '@/features/predictions/live';
import { ApiError } from '@/lib/api';
import { getGame, listGames } from '../src/features/games/api';
import { listGameStats } from '../src/features/stats/api';
import * as api from '../src/features/tournaments/api';
import { getUser } from '../src/features/users/api';
import i18n from '../src/i18n';
import TournamentsScreen from '../src/screens/tournaments/TournamentsScreen';
import TournamentRankingScreen from '../src/screens/tournaments/TournamentRankingScreen';
import TournamentScoringScreen from '../src/screens/tournaments/TournamentScoringScreen';
import { id, tournament } from './fixtures/tournament';

jest.mock('../src/features/stats/api');
const mockSource = jest.fn().mockResolvedValue(null);
jest.mock('../src/features/tournaments/external', () => ({
  externalApi: () => ({ source: mockSource }),
}));

beforeEach(setupTournamentScreen);
afterEach(() => jest.restoreAllMocks());

it('paginates the catalog, filters registrations, and restores the unfiltered first page', async () => {
  const entries = Array.from({ length: 21 }, (_, n) => ({
    ...tournament,
    id: 'event-' + n,
    name: 'Cup ' + n,
  }));
  jest
    .mocked(api.listTournaments)
    .mockImplementation(async (_token, query) =>
      entries.slice(
        query?.offset ?? 0,
        (query?.offset ?? 0) + (query?.limit ?? 20),
      ),
    );
  jest.mocked(api.listParticipants).mockResolvedValue([]);
  jest
    .mocked(listGames)
    .mockResolvedValue([
      { id: tournament.game_id, name: 'Chess', images: [], description: '' },
    ]);
  await render(<TournamentsScreen />);
  expect(await screen.findByText('Cup 0')).toBeTruthy();
  expect(api.listTournaments).toHaveBeenCalledTimes(1);
  await press('Next');
  expect(await screen.findByText('Cup 20')).toBeTruthy();
  await press('Previous');
  expect(await screen.findByText('Cup 0')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Show tournament filters'));
  await press(i18n.t('tournaments.status.ongoing'));
  expect(api.listTournaments).toHaveBeenLastCalledWith(
    'token',
    expect.objectContaining({ status: 'ongoing', offset: 0 }),
  );
  await fireEvent.press(screen.getByRole('button', { name: 'All' }));
  expect(api.listTournaments).toHaveBeenLastCalledWith(
    'token',
    expect.objectContaining({ status: undefined, offset: 0 }),
  );
  await fireEvent.press(screen.getByLabelText('Advanced filters'));
  await fireEvent.press(
    screen.getByLabelText(
      i18n.t('teams.filterSelection', { game: i18n.t('teams.allGames') }),
    ),
  );
  await fireEvent.press(await screen.findByRole('radio', { name: 'Chess' }));
  expect(api.listTournaments).toHaveBeenLastCalledWith(
    'token',
    expect.objectContaining({ game_id: tournament.game_id, offset: 0 }),
  );
  await press('Finished');
  expect(api.listTournaments).toHaveBeenLastCalledWith(
    'token',
    expect.objectContaining({ status: 'finished' }),
  );
  await press('Team');
  expect(await screen.findByText('No tournaments found.')).toBeTruthy();
  await press(i18n.t('common.confirm'));
  await fireEvent.press(screen.getByRole('tab', { name: 'My tournaments' }));
  await waitFor(() => expect(api.listParticipants).toHaveBeenCalled());
  await fireEvent.press(screen.getByLabelText('Advanced filters'));
  await press('Reset all filters');
  await press(i18n.t('common.confirm'));
  await enter('Search tournaments', 'Cup 20');
  expect(await screen.findByText('Cup 20')).toBeTruthy();
  expect(screen.queryByText('Cup 0')).toBeNull();
  await fireEvent.press(screen.getByLabelText('Advanced filters'));
  await press('Reset all filters');
  await press(i18n.t('common.confirm'));
  expect(await screen.findByText('Cup 0')).toBeTruthy();
  for (const [label, path] of [
    ['games.title', '(tabs)/games'],
    ['teams.title', '(tabs)/teams'],
    ['navigation.catalogCreate', 'tournaments/create'],
    ['tournaments.transfer', 'tournaments/transfer'],
    ['external.import', 'tournaments/external-import'],
    ['external.imports', 'tournaments/external-imports'],
  ]) {
    await press(i18n.t(label));
    expect(router.push).toHaveBeenLastCalledWith('/(authenticated)/' + path);
  }
});

it('features an ongoing tournament once and keeps the remaining order and links', async () => {
  jest.mocked(api.listTournaments).mockResolvedValue([
    { ...tournament, id: 'old', name: 'Old Cup', status: 'finished' },
    { ...tournament, id: 'live', name: 'Live Cup', status: 'ongoing' },
    { ...tournament, id: 'next', name: 'Next Cup', status: 'registration' },
  ]);
  await render(<TournamentsScreen />);
  expect(
    (await screen.findAllByText(/ Cup$/)).map((item) => item.props.children),
  ).toEqual(['Live Cup', 'Old Cup', 'Next Cup']);
  await press('Old Cup');
  expect(router.push).toHaveBeenLastCalledWith({
    pathname: '/(authenticated)/tournaments/[tournamentId]',
    params: { tournamentId: 'old' },
  });
});

it('creates, edits and removes a scoring rule and keeps validation failures visible', async () => {
  const rule = {
    id: 'rule',
    tournament_id: id,
    stat_id: 'win',
    mode: 'linear' as const,
    coefficient: 2,
    points_table: null,
  };
  jest.mocked(api.listScoringRules).mockResolvedValue([rule]);
  jest.mocked(listGameStats).mockResolvedValue([
    { id: 'win', key: 'wins', name: 'Wins', type: 'flat' },
    { id: 'ratio', key: 'ratio', name: 'Ratio', type: 'percent' },
    { id: 'medal', key: 'medal', name: 'Medal', type: 'select' },
  ]);
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await render(<TournamentScoringScreen />);
  await press('Save changes');
  expect(
    await screen.findByText(i18n.t('tournaments.validation.scoring')),
  ).toBeTruthy();
  expect(api.createScoringRule).not.toHaveBeenCalled();
  await enter(i18n.t('tournaments.searchStats'), 'Rat');
  expect(screen.queryByText('Medal')).toBeNull();
  await press('Ratio');
  await press('Table');
  await enter(i18n.t('tournaments.pointsTable'), '{"1":10,"2":5}');
  await press('Save changes');
  expect(api.createScoringRule).toHaveBeenCalledWith('token', id, 'ratio', {
    mode: 'table',
    points_table: { 1: 10, 2: 5 },
  });
  await press(i18n.t('tournaments.edit'));
  await press('Cancel');
  expect(screen.queryByText(i18n.t('tournaments.editRule'))).toBeNull();
  await press(i18n.t('tournaments.edit'));
  await enter('Coefficient', '3.5');
  jest
    .mocked(api.updateScoringRule)
    .mockRejectedValueOnce(new Error('offline'));
  await press('Save changes');
  expect(await screen.findByText(i18n.t('errors.network'))).toBeTruthy();
  await press('Save changes');
  expect(api.updateScoringRule).toHaveBeenLastCalledWith('token', id, 'rule', {
    mode: 'linear',
    coefficient: 3.5,
  });
  await press('Delete');
  expect(api.deleteScoringRule).not.toHaveBeenCalled();
  const confirm = alert.mock.lastCall?.[2]?.find(
    (button) => button.text === 'Delete',
  );
  expect(confirm).toBeDefined();
  await act(async () => {
    confirm!.onPress!();
  });
  expect(api.deleteScoringRule).toHaveBeenCalledWith('token', id, 'rule');
});

it('retains standings through an outage, retries current points and clears them after a revoked permission', async () => {
  const updates = jest.spyOn(live, 'useLiveUpdates').mockReturnValue(true);
  const rank = {
    rank: 1,
    participant_id: 'p1',
    display_name: 'Alice',
    user_id: null,
    tournament_team_id: null,
    points: 10,
  };
  jest
    .mocked(api.getPlayerRanking)
    .mockResolvedValueOnce([rank])
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce([{ ...rank, points: 12 }])
    .mockRejectedValueOnce(new ApiError(403, 'forbidden'));
  jest.mocked(api.getTeamRanking).mockResolvedValue([]);
  await render(<TournamentRankingScreen />);
  expect(await screen.findByText('10 points')).toBeOnTheScreen();
  expect(updates.mock.lastCall?.[0]).toBe('tournament:' + id);
  const update = async () =>
    act(async () => {
      await updates.mock.lastCall![2]();
    });
  await update();
  expect(screen.getByText('10 points')).toBeOnTheScreen();
  await press(i18n.t('common.retry'));
  expect(await screen.findByText('12 points')).toBeOnTheScreen();
  await update();
  expect(screen.queryByText('12 points')).toBeNull();
  expect(screen.getByText(i18n.t('errors.forbidden'))).toBeOnTheScreen();
});

it('keeps individual ranks when a user lookup fails and displays the aggregate team ranking', async () => {
  jest
    .mocked(api.getTournament)
    .mockResolvedValue({ ...tournament, team_scoring_mode: 'sum' });
  const rank = {
    rank: 1,
    participant_id: 'p1',
    user_id: null,
    tournament_team_id: null,
    points: 9,
  };
  jest.mocked(api.getPlayerRanking).mockResolvedValue([
    { ...rank, display_name: 'External player' },
    { ...rank, rank: 2, participant_id: 'p2', user_id: 'removed' },
    { ...rank, rank: 3, participant_id: 'p3', user_id: id },
  ]);
  jest.mocked(getUser).mockRejectedValueOnce(new Error('missing'));
  jest
    .mocked(api.getTeamRanking)
    .mockResolvedValue([
      { rank: 1, tournament_team_id: 'blue', name: 'Blue', points: 18 },
    ]);
  await render(<TournamentRankingScreen />);
  for (const label of [
    '#1 External player',
    '#2 removed',
    '#3 alice',
    '#1 Blue',
    '18 points',
  ]) {
    expect(await screen.findByText(label)).toBeTruthy();
  }
});

it('retries a denied catalog and renders game and source attribution from one page', async () => {
  jest
    .mocked(api.listTournaments)
    .mockRejectedValueOnce(new ApiError(403, 'private'))
    .mockResolvedValue([
      { ...tournament, source_provider: 'Example', game_name: 'Chess' },
      { ...tournament, id: 'community', name: 'Community Cup' },
    ]);
  await render(<TournamentsScreen />);
  await fireEvent.press(await screen.findByText(i18n.t('common.retry')));
  expect(await screen.findByText(tournament.name)).toBeOnTheScreen();
  expect(screen.getByText('Chess')).toBeOnTheScreen();
  expect(screen.getByText('Example')).toBeOnTheScreen();
  expect(screen.getByText('Community Cup')).toBeOnTheScreen();
  expect(screen.getByText(tournament.game_id)).toBeOnTheScreen();
  expect(getGame).not.toHaveBeenCalled();
  expect(mockSource).not.toHaveBeenCalled();
});
