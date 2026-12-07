import {
  approveParticipant,
  closeCheckIn,
  createTournamentFromTemplate,
  deleteTournament,
  duplicateTournament,
  getPublicPlayerRanking,
  getPublicTeamRanking,
  inviteToTournament,
  listPublicMatches,
  listPublicParticipants,
  listPublicSteps,
  listPublicTournaments,
  listTournamentInvitations,
  listTournamentTemplates,
  rejectParticipant,
  revokeTournamentRole,
  saveTournamentTemplate,
  transferTournamentOwnership,
  uninviteFromTournament,
  assignTournamentRole,
  checkInParticipant,
  createScoringRule,
  createTournament,
  deleteScoringRule,
  exportTournaments,
  getPlayerRanking,
  getPublicTournament,
  getTeamRanking,
  importTournaments,
  listParticipants,
  listTournamentRoles,
  listScoringRules,
  listTournaments,
  registerParticipant,
  removeParticipant,
  promoteWaitingList,
  setTournamentStatus,
  updateParticipantStatus,
  updateScoringRule,
  updateTournament,
} from '../src/features/tournaments/api';
import { ApiError, configureSessionRequest } from '../src/lib/api';
import { tournamentErrorKey } from '../src/features/tournaments/errors';

const id = '22222222-2222-4222-8222-222222222222';
const other = '33333333-3333-4333-8333-333333333333';
const base = 'http://localhost:8080';
const input = {
  game_id: other,
  name: 'Open',
  description: null,
  start_date: '2026-11-14T18:00:00Z',
  end_date: '2026-11-15T18:00:00Z',
  registration_open_at: null,
  registration_close_at: null,
  participant_type: 'solo' as const,
  mode: 'online' as const,
  location: null,
  visibility: 'public' as const,
  rules: null,
  team_min_starters: null,
  team_max_starters: null,
  team_max_substitutes: null,
  registration_policy: 'open' as const,
  waiting_list_enabled: false,
  registration_fields: [],
  check_in_open_at: null,
  check_in_close_at: null,
  max_participants: 32,
  team_scoring_mode: 'none' as const,
  team_scoring_n: null,
};

function response(status: number, body?: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: jest.fn().mockResolvedValue(body),
    arrayBuffer: jest.fn().mockResolvedValue(new Uint8Array([1, 2]).buffer),
  } as unknown as Response;
}

beforeEach(() => {
  process.env.EXPO_PUBLIC_API_URL = base;
  globalThis.fetch = jest.fn();
  configureSessionRequest(null);
});
afterEach(() => configureSessionRequest(null));

it('paginates and filters the catalog by a real game UUID', async () => {
  jest.mocked(fetch).mockResolvedValue(response(200, []));
  await listTournaments('token', { game_id: other, limit: 20, offset: 40 });
  expect(fetch).toHaveBeenCalledWith(
    `${base}/tournaments?limit=20&offset=40&game_id=${other}`,
    expect.objectContaining({
      headers: expect.objectContaining({ Authorization: 'Bearer token' }),
    }),
  );
});

it('creates and patches only supplied fields including explicit null', async () => {
  jest.mocked(fetch).mockResolvedValue(response(201, { id, ...input }));
  await createTournament('token', input);
  expect(fetch).toHaveBeenLastCalledWith(
    `${base}/tournaments`,
    expect.objectContaining({ method: 'POST', body: JSON.stringify(input) }),
  );
  await updateTournament('token', id, { description: null });
  expect(fetch).toHaveBeenLastCalledWith(
    `${base}/tournaments/${id}`,
    expect.objectContaining({ method: 'PATCH', body: '{"description":null}' }),
  );
});

it('uses status, participant and check-in contracts without impersonation', async () => {
  jest.mocked(fetch).mockResolvedValue(response(200, {}));
  await setTournamentStatus('token', id, 'registration');
  expect(fetch).toHaveBeenLastCalledWith(
    `${base}/tournaments/${id}/status`,
    expect.objectContaining({
      method: 'POST',
      body: '{"status":"registration"}',
    }),
  );
  await registerParticipant('token', id);
  expect(fetch).toHaveBeenLastCalledWith(
    `${base}/tournaments/${id}/participants`,
    expect.objectContaining({ method: 'POST', body: '{"responses":{}}' }),
  );
  await registerParticipant('token', id, other);
  expect(fetch).toHaveBeenLastCalledWith(
    `${base}/tournaments/${id}/participants`,
    expect.objectContaining({
      body: JSON.stringify({ tournament_team_id: other, responses: {} }),
    }),
  );
  await listParticipants('token', id, 20, 40);
  expect(fetch).toHaveBeenLastCalledWith(
    `${base}/tournaments/${id}/participants?limit=20&offset=40`,
    expect.anything(),
  );
  await checkInParticipant('token', id, other);
  expect(fetch).toHaveBeenLastCalledWith(
    `${base}/tournaments/${id}/participants/${other}/check-in`,
    expect.objectContaining({ method: 'POST' }),
  );
  await updateParticipantStatus('token', id, other, 'withdrawn');
  expect(fetch).toHaveBeenLastCalledWith(
    `${base}/tournaments/${id}/participants/${other}`,
    expect.objectContaining({
      method: 'PATCH',
      body: '{"status":"withdrawn"}',
    }),
  );
  const noContent = response(204);
  jest.mocked(fetch).mockResolvedValue(noContent);
  await expect(removeParticipant('token', id, other)).resolves.toBeUndefined();
  expect(noContent.json).not.toHaveBeenCalled();
  expect(JSON.stringify(jest.mocked(fetch).mock.calls)).not.toContain(
    'X-User-Id',
  );
});

it('uses approval, waiting-list, scoped-role and unauthenticated public contracts', async () => {
  jest.mocked(fetch).mockResolvedValue(response(200, {}));
  await approveParticipant('token', id, other);
  expect(fetch).toHaveBeenLastCalledWith(
    `${base}/tournaments/${id}/participants/${other}/approve`,
    expect.objectContaining({ method: 'POST' }),
  );
  await promoteWaitingList('token', id);
  expect(fetch).toHaveBeenLastCalledWith(
    `${base}/tournaments/${id}/waiting-list/promote`,
    expect.objectContaining({ method: 'POST' }),
  );
  await listTournamentRoles('token', id);
  expect(fetch).toHaveBeenLastCalledWith(
    `${base}/tournaments/${id}/roles`,
    expect.objectContaining({
      headers: expect.objectContaining({ Authorization: 'Bearer token' }),
    }),
  );
  await assignTournamentRole('token', id, other, 'referee');
  expect(fetch).toHaveBeenLastCalledWith(
    `${base}/tournaments/${id}/roles/${other}`,
    expect.objectContaining({
      method: 'PUT',
      body: '{"role":"referee"}',
    }),
  );
  await getPublicTournament(id);
  expect(fetch).toHaveBeenLastCalledWith(
    `${base}/public/tournaments/${id}`,
    expect.not.objectContaining({
      headers: expect.objectContaining({ Authorization: expect.anything() }),
    }),
  );
});

it('uses scoring and ranking endpoints with mode-specific bodies', async () => {
  jest.mocked(fetch).mockResolvedValue(response(200, []));
  await listScoringRules('token', id);
  await createScoringRule('token', id, other, {
    mode: 'linear',
    coefficient: 2,
  });
  expect(fetch).toHaveBeenLastCalledWith(
    `${base}/tournaments/${id}/scoring-rules`,
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ stat_id: other, mode: 'linear', coefficient: 2 }),
    }),
  );
  await updateScoringRule('token', id, other, {
    mode: 'table',
    points_table: { '1': 8 },
  });
  expect(fetch).toHaveBeenLastCalledWith(
    `${base}/tournaments/${id}/scoring-rules/${other}`,
    expect.objectContaining({
      method: 'PATCH',
      body: '{"mode":"table","points_table":{"1":8}}',
    }),
  );
  await getPlayerRanking('token', id);
  await getTeamRanking('token', id);
  expect(jest.mocked(fetch).mock.calls.map(([url]) => url)).toContain(
    `${base}/tournaments/${id}/team-ranking`,
  );
  const noContent = response(204);
  jest.mocked(fetch).mockResolvedValue(noContent);
  await deleteScoringRule('token', id, other);
  expect(noContent.json).not.toHaveBeenCalled();
});

it('transfers raw bounded files with the backend formats', async () => {
  jest
    .mocked(fetch)
    .mockResolvedValue(response(200, { created: 1, updated: 0 }));
  await importTournaments(
    'token',
    'json',
    new TextEncoder().encode('{"version":1,"tournaments":[]}'),
  );
  expect(fetch).toHaveBeenLastCalledWith(
    `${base}/tournaments/import?format=json`,
    expect.objectContaining({
      method: 'POST',
      headers: expect.objectContaining({ 'Content-Type': 'application/json' }),
    }),
  );
  expect(() => importTournaments('token', 'csv', new Uint8Array())).toThrow();
  await exportTournaments('token', 'csv');
  expect(fetch).toHaveBeenLastCalledWith(
    `${base}/tournaments/export?format=csv`,
    expect.objectContaining({
      headers: expect.objectContaining({ Accept: 'text/csv' }),
    }),
  );
});

it('preserves HTTP authorization and conflict errors', async () => {
  jest.mocked(fetch).mockResolvedValue(response(403, { error: 'forbidden' }));
  await expect(createTournament('token', input)).rejects.toMatchObject({
    status: 403,
  });
  jest
    .mocked(fetch)
    .mockResolvedValue(response(409, { error: 'tournament_full' }));
  await expect(registerParticipant('token', id)).rejects.toBeInstanceOf(
    ApiError,
  );
  expect(
    tournamentErrorKey(new ApiError(409, 'Conflict', 'tournament_full')),
  ).toBe('tournaments.errors.full');
  jest.mocked(fetch).mockResolvedValue(
    response(400, {
      error: 'invalid_request',
      errors: { tournament_team_id: 'Invalid team' },
    }),
  );
  await expect(registerParticipant('token', id, other)).rejects.toMatchObject({
    fields: ['tournament_team_id'],
  });
});

it.each([
  [
    'catalog',
    '/public/tournaments?limit=8&offset=16',
    () => listPublicTournaments(8, 16),
  ],
  [
    'entrants',
    '/public/tournaments/' + id + '/participants?limit=12&offset=24',
    () => listPublicParticipants(id, 12, 24),
  ],
  [
    'players',
    '/public/tournaments/' + id + '/ranking',
    () => getPublicPlayerRanking(id),
  ],
  [
    'teams',
    '/public/tournaments/' + id + '/team-ranking',
    () => getPublicTeamRanking(id),
  ],
  ['steps', '/public/tournaments/' + id + '/steps', () => listPublicSteps(id)],
  [
    'matches',
    '/public/tournaments/' + id + '/steps/' + other + '/matches',
    () => listPublicMatches(id, other),
  ],
] as const)(
  'reads public %s without sending credentials',
  async (_label, path, read) => {
    jest.mocked(fetch).mockResolvedValue(response(200, []));
    await expect(read()).resolves.toEqual([]);
    expect(fetch).toHaveBeenLastCalledWith(
      base + path,
      expect.objectContaining({
        headers: expect.not.objectContaining({
          Authorization: expect.anything(),
        }),
      }),
    );
  },
);

it.each([
  [
    'remove tournament',
    'DELETE',
    '/tournaments/' + id,
    () => deleteTournament('token', id),
  ],
  [
    'reject entrant',
    'POST',
    '/tournaments/' + id + '/participants/' + other + '/reject',
    () => rejectParticipant('token', id, other),
  ],
  [
    'close check-in',
    'POST',
    '/tournaments/' + id + '/check-in/close',
    () => closeCheckIn('token', id),
  ],
  [
    'revoke role',
    'DELETE',
    '/tournaments/' + id + '/roles/' + other,
    () => revokeTournamentRole('token', id, other),
  ],
  [
    'invite',
    'PUT',
    '/tournaments/' + id + '/invitations/' + other,
    () => inviteToTournament('token', id, other),
  ],
  [
    'uninvite',
    'DELETE',
    '/tournaments/' + id + '/invitations/' + other,
    () => uninviteFromTournament('token', id, other),
  ],
] as const)(
  'authenticates the %s request to its tournament',
  async (_label, method, path, mutate) => {
    jest.mocked(fetch).mockResolvedValue(response(200, {}));
    await mutate();
    expect(fetch).toHaveBeenCalledWith(
      base + path,
      expect.objectContaining({
        method,
        headers: expect.objectContaining({ Authorization: 'Bearer token' }),
      }),
    );
  },
);

it('posts typed copy and transfer requests to their scoped resources', async () => {
  jest.mocked(fetch).mockResolvedValue(response(200, {}));
  const copy = { name: 'New open', start_date: '2027-01-01T10:00:00Z' };
  const copies = [
    [
      '/tournaments/' + id + '/duplicate',
      () => duplicateTournament('token', id, copy),
    ],
    [
      '/tournaments/' + id + '/templates',
      () => saveTournamentTemplate('token', id, copy),
    ],
    [
      '/tournament-templates/' + other + '/tournaments',
      () => createTournamentFromTemplate('token', other, copy),
    ],
  ] as const;
  for (const [path, makeCopy] of copies) {
    await makeCopy();
    expect(fetch).toHaveBeenLastCalledWith(
      base + path,
      expect.objectContaining({ method: 'POST', body: JSON.stringify(copy) }),
    );
  }
  await transferTournamentOwnership('token', id, other);
  expect(fetch).toHaveBeenLastCalledWith(
    base + '/tournaments/' + id + '/transfer-ownership',
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ user_id: other }),
    }),
  );
});

it.each([
  ['/tournament-templates', () => listTournamentTemplates('token')],
  [
    '/tournaments/' + id + '/invitations',
    () => listTournamentInvitations('token', id),
  ],
] as const)('requires the current account to read %s', async (path, read) => {
  jest.mocked(fetch).mockResolvedValue(response(200, []));
  await expect(read()).resolves.toEqual([]);
  expect(fetch).toHaveBeenCalledWith(
    base + path,
    expect.objectContaining({
      headers: expect.objectContaining({ Authorization: 'Bearer token' }),
    }),
  );
});
