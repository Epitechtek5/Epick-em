import { fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';
import {
  AgendaMatchCard,
  CompetitionHeading,
} from '@/components/agenda/AgendaMatchCard';
import type { AgendaMatch } from '@/features/agenda/api';
import { agendaRows } from '@/features/agenda/sections';
import i18n from '@/i18n';

jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));

const monday = new Date(2026, 11, 7, 9);
const at = (day: number, hour: number) =>
  new Date(2026, 11, day, hour).toISOString();
const participants = ['Orbit', 'Flare', 'Echo'].map((name, index) => ({
  participant_id: 'p' + index,
  team_id: null,
  name,
  rank: null,
  result: null,
  points: 0,
  games_won: null,
}));
function fixture(id: string, more: Partial<AgendaMatch> = {}): AgendaMatch {
  return {
    id,
    tournament_id: 'open',
    tournament_name: 'Lyon Open',
    game_id: 'rl',
    game_name: 'Rocket League',
    step_id: 'st',
    step_position: 1,
    step_format: 'single_elim',
    match_type: 'duel',
    status: 'scheduled',
    scheduled_at: at(7, 19),
    started_at: null,
    number: 2,
    round: 2,
    best_of: 3,
    participants: participants.slice(0, 2),
    ...more,
  };
}
const labels = {
  now: 'Now',
  upcoming: 'Upcoming',
  today: 'Today',
  tonight: 'Tonight',
  results: 'Results',
  cancelled: 'Cancelled',
};

it('groups one API page by status, local schedule and competition without losing any row', () => {
  const fixtures = [
    fixture('done', { status: 'finished' }),
    fixture('morning', { scheduled_at: at(7, 11) }),
    fixture('live', { status: 'ongoing' }),
    fixture('evening1'),
    fixture('other', { tournament_id: 'cup' }),
    fixture('evening2'),
    fixture('tomorrow', { scheduled_at: at(8, 19) }),
    fixture('unscheduled', { scheduled_at: null }),
    fixture('cancelled', { status: 'cancelled' }),
  ];
  const rows = agendaRows(fixtures, monday, 'en', labels);
  expect(rows.filter((r) => r.kind === 'section').map((r) => r.label)).toEqual([
    'Now',
    'Today',
    'Tonight',
    new Date(at(8, 19)).toLocaleDateString('en', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    }),
    'Upcoming',
    'Results',
    'Cancelled',
  ]);
  const matches = rows.filter((r) => r.kind === 'match');
  expect(matches.map((r) => r.match.id)).toEqual([
    'live',
    'morning',
    'evening1',
    'evening2',
    'other',
    'tomorrow',
    'unscheduled',
    'done',
    'cancelled',
  ]);
  expect(matches.filter((r) => r.first).map((r) => r.match.id)).toEqual([
    'live',
  ]);
  expect(matches.filter((r) => !r.last).map((r) => r.match.id)).toEqual([
    'evening1',
  ]);
  expect(rows.filter((r) => r.kind === 'competition')).toHaveLength(8);
  expect(new Set(rows.map((r) => r.key)).size).toBe(rows.length);
  expect(agendaRows([], monday, 'en', labels)).toEqual([]);
});

it('opens the competition and match independently and retains scores, FFA ranks and missing opponents', async () => {
  await i18n.changeLanguage('en');
  const duel = fixture('m', {
    status: 'finished',
    participants: participants
      .slice(0, 2)
      .map((p, i) => ({ ...p, points: 5 + i, games_won: 2 - i })),
  });
  const view = await render(
    <>
      <CompetitionHeading match={duel} />
      <AgendaMatchCard match={duel} showDate />
    </>,
  );
  await fireEvent.press(screen.getByLabelText('Lyon Open, Rocket League'));
  expect(router.push).toHaveBeenLastCalledWith({
    pathname: '/(authenticated)/tournaments/[tournamentId]',
    params: { tournamentId: 'open' },
  });
  await fireEvent.press(screen.getByLabelText(/^Orbit.*Flare.*2 – 1/));
  expect(router.push).toHaveBeenLastCalledWith({
    pathname:
      '/(authenticated)/tournaments/[tournamentId]/steps/[stepId]/matches/[matchId]',
    params: { tournamentId: 'open', stepId: 'st', matchId: 'm' },
  });
  expect(screen.getByText('2 – 1')).toBeOnTheScreen();

  await view.rerender(
    <AgendaMatchCard
      match={{
        ...duel,
        participants: duel.participants.map((p) => ({ ...p, games_won: null })),
      }}
    />,
  );
  expect(screen.getByText('5 – 6')).toBeOnTheScreen();

  const ffa = fixture('ffa', {
    status: 'finished',
    match_type: 'ffa',
    round: null,
    participants: participants.map((p, i) => ({ ...p, rank: i + 1 })),
  });
  await view.rerender(
    <>
      <CompetitionHeading match={ffa} fixed />
      <AgendaMatchCard match={ffa} />
    </>,
  );
  expect(screen.queryByLabelText('Lyon Open, Rocket League')).toBeNull();
  expect(screen.getByText('#3')).toBeOnTheScreen();
  expect(screen.getByText('Echo')).toBeOnTheScreen();
  expect(screen.getByText(/Stage 1$/)).toBeOnTheScreen();
  await view.rerender(
    <AgendaMatchCard
      match={fixture('unset', { scheduled_at: null, participants: [] })}
    />,
  );
  expect(
    screen.getByLabelText(/Participants to be confirmed.*Time to be confirmed/),
  ).toBeOnTheScreen();
});

it('distinguishes an unreported score from a confirmed 0–0 result, including unnamed entrants', async () => {
  const unknown = { ...participants[0], name: '' };
  const game = fixture('zero', {
    status: 'ongoing',
    started_at: null,
    scheduled_at: null,
    participants: [unknown, participants[1]],
  });
  const result = await render(<AgendaMatchCard match={game} />);
  const unknownLabel = i18n.t('steps.unknownParticipant');
  expect(screen.getByText(unknownLabel)).toBeOnTheScreen();
  expect(screen.queryByText('0 – 0')).toBeNull();
  await result.rerender(
    <AgendaMatchCard
      match={{
        ...game,
        status: 'finished',
        participants: game.participants.map((p) => ({ ...p, result: 'draw' })),
      }}
    />,
  );
  expect(screen.getByText('0 – 0')).toBeOnTheScreen();
  await result.rerender(
    <AgendaMatchCard match={{ ...game, match_type: 'ffa' }} />,
  );
  expect(screen.queryByText(/^#/)).toBeNull();
});
