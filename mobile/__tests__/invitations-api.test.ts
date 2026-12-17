import {
  acceptInvitationLink,
  actOnInvitation,
  createInvitation,
  invitationErrorKey,
  invitationNames,
  getInvitation,
  type Invitation,
  listInvitations,
  resolveInvitationLink,
} from '../src/features/invitations/api';
import { invitationTarget } from '../src/features/invitations/navigation';
import { ApiError, configureSessionRequest } from '../src/lib/api';

const id = '22222222-2222-4222-8222-222222222222';
const secret = 'a'.repeat(64);
beforeEach(() => {
  process.env.EXPO_PUBLIC_API_URL = 'https://api.example.com';
  configureSessionRequest(null);
  globalThis.fetch = jest
    .fn()
    .mockResolvedValue({ ok: true, status: 200, json: async () => ({ id }) });
});
afterEach(() => configureSessionRequest(null));

it('sends filters, pagination and authenticated creation using the backend contract', async () => {
  await listInvitations('access', {
    direction: 'outgoing',
    type: 'team',
    status: 'pending',
    offset: 20,
  });
  expect(fetch).toHaveBeenLastCalledWith(
    'https://api.example.com/invitations?direction=outgoing&limit=20&offset=20&status=pending&type=team',
    expect.objectContaining({
      headers: expect.objectContaining({ Authorization: 'Bearer access' }),
    }),
  );
  const input = {
    type: 'team' as const,
    resource_id: id,
    max_uses: 3,
    role: 'substitute' as const,
  };
  await createInvitation('access', input);
  expect(fetch).toHaveBeenLastCalledWith(
    'https://api.example.com/invitations',
    expect.objectContaining({ method: 'POST', body: JSON.stringify(input) }),
  );
});
it.each(['accept', 'decline', 'revoke', 'resend'] as const)(
  'uses POST for %s',
  async (action) => {
    await actOnInvitation('access', id, action);
    expect(fetch).toHaveBeenLastCalledWith(
      `https://api.example.com/invitations/${id}/${action}`,
      expect.objectContaining({ method: 'POST' }),
    );
  },
);
it('resolves and accepts secret links without sending them to another endpoint', async () => {
  await resolveInvitationLink('access', secret);
  expect(fetch).toHaveBeenLastCalledWith(
    `https://api.example.com/invitation-links/${secret}`,
    expect.anything(),
  );
  await acceptInvitationLink('access', secret);
  expect(fetch).toHaveBeenLastCalledWith(
    `https://api.example.com/invitation-links/${secret}/accept`,
    expect.objectContaining({ method: 'POST' }),
  );
  expect(() => resolveInvitationLink('access', '../unsafe')).toThrow();
});
it.each([
  null,
  '//evil.test/invite/a',
  'https://evil.test',
  '/invite/short',
  `/invite/${secret}?redirect=evil`,
  `/invitations/${id}/accept`,
  'invite/' + secret,
])('rejects unsafe navigation %s', (value) => {
  expect(invitationTarget(value)).toBeNull();
});
it('allows only recognized invitation routes', () => {
  expect(invitationTarget(`/invite/${secret}`)).toEqual({
    pathname: '/invite/[token]',
    params: { token: secret },
  });
  expect(invitationTarget(`/invitations/${id}`)).toEqual({
    pathname: '/invitations/[id]',
    params: { id },
  });
});
it.each([
  [403, 'forbidden'],
  [404, 'unavailable'],
  [409, 'conflict'],
  [410, 'expired'],
  [429, 'rateLimit'],
])('localizes HTTP %s', (code, key) => {
  expect(
    invitationErrorKey(new ApiError(Number(code), 'private backend text')),
  ).toBe(`invitations.errors.${key}`);
});

it.each([
  ['team', '/teams/'],
  ['tournament_team', '/tournament-teams/'],
  ['tournament', '/tournaments/'],
  ['group', '/groups/'],
] as const)(
  'resolves %s invitation names even when a user profile is unavailable',
  async (type, resourcePrefix) => {
    const sender = '33333333-3333-4333-8333-333333333333';
    const invitation = {
      id,
      type,
      resource_id: id,
      status: 'accepted',
      inviter_id: sender,
      recipient_id: null,
    } as Invitation;
    globalThis.fetch = jest.fn(async (request: URL | RequestInfo) => {
      const { pathname } = new URL(String(request));
      if (pathname === '/invitations/' + id)
        return {
          ok: true,
          status: 200,
          json: async () => invitation,
        } as Response;
      if (pathname === resourcePrefix + id)
        return {
          ok: true,
          status: 200,
          json: async () => ({ name: 'Spring Cup' }),
        } as Response;
      throw new Error('profile unavailable');
    });
    const result = await getInvitation('access', id);
    expect(await invitationNames('access', result)).toEqual({
      resource: 'Spring Cup',
      inviter: undefined,
      recipient: undefined,
    });
    expect(fetch).toHaveBeenCalledTimes(3);
  },
);

it('does not request private group details for a pending recipient', async () => {
  const invite = {
    id,
    type: 'group',
    resource_id: id,
    status: 'pending',
    inviter_id: id,
    recipient_id: '33333333-3333-4333-8333-333333333333',
  } as Invitation;
  expect((await invitationNames('access', invite)).resource).toBeUndefined();
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(fetch).not.toHaveBeenCalledWith(
    expect.stringContaining('/groups/'),
    expect.anything(),
  );
});

it.each([
  [401, 'errors.unauthorized'],
  [400, 'invitations.errors.validation'],
  [500, 'invitations.errors.network'],
])('provides a user-facing error for status %s', (status, key) => {
  expect(
    invitationErrorKey(new ApiError(Number(status), 'server message')),
  ).toBe(key);
});
