import { Slot, router } from 'expo-router';
import {
  renderRouter,
  fireEvent,
  screen,
  act,
} from 'expo-router/testing-library';
import { waitFor } from '@testing-library/react-native';
import { Text } from 'react-native';
import { SessionClient } from '@/features/auth/client';
import { useAuth } from '@/features/auth/session';
import { type AgendaMatch } from '@/features/agenda/api';
import { configureSessionRequest } from '@/lib/api';
import {
  EditTeamScreen,
  EditTournamentTeamScreen,
} from '@/screens/teams/TeamEditorScreen';
import HomeScreen from '@/screens/agenda/HomeScreen';
import AgendaScreen from '@/screens/agenda/AgendaScreen';
import i18n from '@/i18n';
import { session } from './fixtures/tournament';

jest.mock('@/features/auth/session', () => ({ useAuth: jest.fn() }));
jest.mock('@/features/agenda/live', () => ({
  useAgendaUpdates: () => undefined,
}));

const teamId = '11111111-1111-4111-8111-111111111111';
const tournamentTeamId = '22222222-2222-4222-8222-222222222222';
const before = 'https://logos.example.test/before.png';
const after = 'data:image/png;base64,test';
const routes = {
  _layout: Slot,
  '(authenticated)/(tabs)/home': HomeScreen,
  '(authenticated)/(tabs)/matches': AgendaScreen,
  '(authenticated)/teams/[id]/edit': EditTeamScreen,
  '(authenticated)/tournament-teams/[id]/edit': EditTournamentTeamScreen,
  '(authenticated)/teams/[id]/index': () => <Text>Team details</Text>,
  '(authenticated)/tournament-teams/[id]/index': () => (
    <Text>Team details</Text>
  ),
};
const fixture: AgendaMatch = {
  id: 'm',
  tournament_id: 't',
  step_id: 's',
  step_position: 1,
  step_format: 'single_elim',
  tournament_name: 'Winter Open',
  game_id: 'g',
  game_name: 'Rocket League',
  match_type: 'duel',
  status: 'ongoing',
  round: 1,
  number: 1,
  best_of: 3,
  scheduled_at: null,
  started_at: null,
  participants: [
    {
      participant_id: 'p',
      team_id: tournamentTeamId,
      name: 'Orbit',
      games_won: 0,
      points: 0,
      rank: null,
      result: null,
    },
  ],
};
function pictures() {
  return screen.container
    .queryAll((node) => node.type === 'Image')
    .map((node) => node.props.source.uri);
}
function response(data: unknown, status = 200) {
  return { ok: status < 400, status, json: async () => data } as Response;
}
beforeEach(async () => {
  await i18n.changeLanguage('en');
  jest.mocked(useAuth).mockReturnValue(session);
  process.env.EXPO_PUBLIC_API_URL = 'http://localhost:8080';
  const client = new SessionClient(jest.fn());
  client.session = {
    access_token: session.token,
    refresh_token: 'refresh',
    expires_in: 3600,
    expiresAt: Date.now() + 3600_000,
    token_type: 'Bearer',
  };
  configureSessionRequest(client.request, client.invalidate, client.peek);
});
afterEach(() => configureSessionRequest(null));

it.each([
  { kind: 'global team', id: teamId, path: '/teams', replacement: after },
  {
    kind: 'independent tournament team',
    id: tournamentTeamId,
    path: '/tournament-teams',
    replacement: '',
  },
])(
  'refreshes Home and Matches after saving the $kind logo through the editor',
  async ({ id, path, replacement }) => {
    let picture: string | null = before;
    const calls: string[] = [];
    globalThis.fetch = jest.fn(
      async (input: RequestInfo | URL, options?: RequestInit) => {
        const url = new URL(String(input));
        const method = options?.method ?? 'GET';
        calls.push(method + ' ' + url.pathname);
        if (url.pathname === '/pictures/defaults')
          return response([{ id: '1', data_url: after }]);
        if (url.pathname === '/pictures' + path + '/' + id) {
          if (method === 'PUT') {
            expect(JSON.parse(String(options?.body))).toEqual({ preset: '1' });
            picture = url.pathname;
            return response(null, 204);
          }
          if (method === 'DELETE') {
            picture = null;
            return response(null, 204);
          }
          return picture === url.pathname
            ? response({ data_url: after })
            : response(null, 204);
        }
        if (url.pathname.startsWith('/pictures/')) return response(null, 204);
        if (url.pathname === path + '/' + id) {
          return response({
            id,
            name: 'Orbit',
            tag: 'ORB',
            owner_id: session.user.id,
            team_id: null,
            picture_url: picture,
          });
        }
        if (url.pathname === '/agenda') {
          const match = {
            ...fixture,
            participants: fixture.participants.map((p) => ({
              ...p,
              image_url: picture,
            })),
          };
          return response({
            items:
              url.searchParams.get('status') === 'scheduled' ? [] : [match],
            next_cursor: null,
          });
        }
        throw new Error('Unexpected request: ' + url.pathname);
      },
    );
    await renderRouter(routes, { initialUrl: '/home' });
    await waitFor(() => expect(pictures()).toContain(before));
    await act(() => router.navigate('/(authenticated)/(tabs)/matches'));
    await waitFor(() => expect(pictures()).toContain(before));
    const baseline = calls.filter((call) => call === 'GET /agenda').length;
    expect(baseline).toBe(3);
    const editRoute =
      path === '/teams'
        ? '/(authenticated)/teams/[id]/edit'
        : '/(authenticated)/tournament-teams/[id]/edit';
    await act(() => router.push({ pathname: editRoute, params: { id } }));
    if (replacement) {
      await fireEvent.press(await screen.findByLabelText('Gallery'));
      await fireEvent.press(await screen.findByLabelText('Preset 1'));
    } else
      await fireEvent.press(await screen.findByLabelText('Remove picture'));
    await fireEvent.press(screen.getByText('Save changes'));
    expect(await screen.findByText('Team details')).toBeOnTheScreen();
    expect(calls.filter((call) => !call.startsWith('GET '))).toEqual([
      (replacement ? 'PUT ' : 'DELETE ') + '/pictures' + path + '/' + id,
    ]);
    for (const tab of [
      '/(authenticated)/(tabs)/home',
      '/(authenticated)/(tabs)/matches',
    ] as const) {
      await act(() => router.navigate(tab));
      await screen.findByRole('button', { name: /^Orbit,/ });
      if (replacement)
        await waitFor(() => expect(pictures()).toContain(replacement));
      await waitFor(() => expect(pictures()).not.toContain(before));
    }
    expect(calls.filter((call) => call === 'GET /agenda')).toHaveLength(
      baseline + 3,
    );
    expect(
      calls.filter((call) => call === 'GET ' + path + '/' + id),
    ).toHaveLength(1);
  },
);
