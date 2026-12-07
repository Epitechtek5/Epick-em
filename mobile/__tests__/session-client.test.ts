import * as SecureStore from 'expo-secure-store';
import { SessionClient, login } from '../src/features/auth/client';

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));
const id = '22222222-2222-4222-8222-222222222222';
const access = `header.${btoa(JSON.stringify({ sub: id, role: 'admin' }))}.signature`;
const tokens = {
  access_token: access,
  refresh_token: 'opaque-one',
  expires_in: 60,
  token_type: 'Bearer',
};
const profile = { id, username: 'alice', role: 'user' };
function response(status: number, body?: unknown) {
  return {
    status,
    ok: status < 400,
    json: jest.fn().mockResolvedValue(body),
  } as unknown as Response;
}
let client: SessionClient;
beforeEach(() => {
  jest.resetAllMocks();
  process.env.EXPO_PUBLIC_API_URL = 'http://localhost:8080';
  globalThis.fetch = jest.fn();
  client = new SessionClient(jest.fn());
});
async function authenticate() {
  jest.mocked(fetch).mockResolvedValueOnce(response(200, tokens));
  await client.authenticate({
    email: 'alice@example.com',
    password: 'password',
  });
}
it('sends the exact login contract and stores both tokens securely', async () => {
  await authenticate();
  expect(fetch).toHaveBeenCalledWith(
    'http://localhost:8080/login',
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({
        email: 'alice@example.com',
        password: 'password',
      }),
    }),
  );
  expect(SecureStore.setItemAsync).toHaveBeenCalledWith(
    'epickem.session',
    expect.stringContaining('opaque-one'),
  );
});
it('does not surface server-controlled credentials in errors', async () => {
  jest.mocked(fetch).mockResolvedValue(response(401, { message: 'secret' }));
  await expect(
    login({ email: 'alice@example.com', password: 'wrong' }),
  ).rejects.toMatchObject({ status: 401, message: 'HTTP error 401' });
});
it('restores storage and obtains the private self profile', async () => {
  jest
    .mocked(SecureStore.getItemAsync)
    .mockResolvedValue(
      JSON.stringify({ ...tokens, expiresAt: Date.now() + 60000 }),
    );
  await client.restore();
  jest.mocked(fetch).mockResolvedValue(response(200, profile));
  expect(await client.currentUser()).toEqual(profile);
  expect(fetch).toHaveBeenCalledWith(
    'http://localhost:8080/me',
    expect.objectContaining({
      headers: expect.objectContaining({ Authorization: `Bearer ${access}` }),
    }),
  );
});
it('clears corrupt secure storage', async () => {
  jest.mocked(SecureStore.getItemAsync).mockResolvedValue('invalid');
  await client.restore();
  expect(client.session).toBeNull();
  expect(SecureStore.deleteItemAsync).toHaveBeenCalled();
});
it('shares one rotation across concurrent expired requests', async () => {
  await authenticate();
  client.session!.expiresAt = 0;
  jest
    .mocked(fetch)
    .mockResolvedValueOnce(
      response(200, { ...tokens, refresh_token: 'opaque-two' }),
    )
    .mockResolvedValue(response(200, []));
  await Promise.all([
    client.request('/users'),
    client.request('/users'),
    client.request('/users'),
  ]);
  expect(
    jest
      .mocked(fetch)
      .mock.calls.filter(([url]) => String(url).endsWith('/refresh')),
  ).toHaveLength(1);
  expect(client.session?.refresh_token).toBe('opaque-two');
  expect(fetch).toHaveBeenCalledWith(
    'http://localhost:8080/refresh',
    expect.objectContaining({
      headers: expect.objectContaining({ Authorization: `Bearer ${access}` }),
      body: JSON.stringify({ refresh_token: 'opaque-one' }),
    }),
  );
});
it('retries a 401 once and clears a session if the retry fails', async () => {
  await authenticate();
  jest
    .mocked(fetch)
    .mockResolvedValueOnce(response(401))
    .mockResolvedValueOnce(
      response(200, { ...tokens, refresh_token: 'rotated' }),
    )
    .mockResolvedValueOnce(response(401));
  await expect(client.request('/users')).rejects.toMatchObject({ status: 401 });
  expect(fetch).toHaveBeenCalledTimes(4);
  expect(client.session).toBeNull();
});
it('clears revoked refresh credentials without retrying the request', async () => {
  await authenticate();
  client.session!.expiresAt = 0;
  jest.mocked(fetch).mockResolvedValue(response(401));
  await expect(client.request('/users')).rejects.toMatchObject({ status: 401 });
  expect(client.session).toBeNull();
});
it('logs out with Bearer and the rotated refresh token, parsing no JSON', async () => {
  await authenticate();
  const result = response(204);
  jest.mocked(fetch).mockResolvedValue(result);
  await client.logout();
  expect(fetch).toHaveBeenLastCalledWith(
    'http://localhost:8080/logout',
    expect.objectContaining({
      body: JSON.stringify({ refresh_token: 'opaque-one' }),
      headers: expect.objectContaining({ Authorization: `Bearer ${access}` }),
    }),
  );
  expect(result.json).not.toHaveBeenCalled();
  expect(client.session).toBeNull();
});
it('clears local storage when server logout fails', async () => {
  await authenticate();
  jest.mocked(fetch).mockRejectedValue(new Error('offline'));
  await expect(client.logout()).rejects.toThrow('offline');
  expect(client.session).toBeNull();
  expect(SecureStore.deleteItemAsync).toHaveBeenCalled();
});
it('cannot resurrect a session when logout overlaps refresh', async () => {
  await authenticate();
  let resolve!: (value: Response) => void;
  jest.mocked(fetch).mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  const refresh = client.refresh();
  await client.clear();
  resolve(response(200, { ...tokens, refresh_token: 'late' }));
  await refresh;
  expect(client.session).toBeNull();
});

it('restores an expired session through a rotated refresh pair', async () => {
  jest
    .mocked(SecureStore.getItemAsync)
    .mockResolvedValue(JSON.stringify({ ...tokens, expiresAt: 0 }));
  jest
    .mocked(fetch)
    .mockResolvedValue(
      response(200, { ...tokens, refresh_token: 'restored-rotation' }),
    );
  await client.restore();
  expect(client.session?.refresh_token).toBe('restored-rotation');
  expect(SecureStore.setItemAsync).toHaveBeenCalledWith(
    'epickem.session',
    expect.stringContaining('restored-rotation'),
  );
});

it('reuses a completed rotation for a late 401 from a concurrent request', async () => {
  await authenticate();
  let resolveLate!: (value: Response) => void;
  jest
    .mocked(fetch)
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveLate = resolve;
        }),
    )
    .mockResolvedValueOnce(response(401))
    .mockResolvedValueOnce(
      response(200, { ...tokens, refresh_token: 'rotated' }),
    )
    .mockResolvedValue(response(200, []));
  const late = client.request('/users');
  await client.request('/users');
  resolveLate(response(401));
  await late;
  expect(
    jest
      .mocked(fetch)
      .mock.calls.filter(([url]) => String(url).endsWith('/refresh')),
  ).toHaveLength(1);
});

it('rejects a UUID lookup for a deleted current account and clears credentials', async () => {
  await authenticate();
  jest.mocked(fetch).mockResolvedValue(response(404));
  await expect(client.currentUser()).rejects.toMatchObject({ status: 404 });
  expect(client.session).toBeNull();
});

it('refreshes a server-expired access token before retrying logout with the new refresh token', async () => {
  await authenticate();
  jest
    .mocked(fetch)
    .mockResolvedValueOnce(response(401))
    .mockResolvedValueOnce(
      response(200, { ...tokens, refresh_token: 'logout-rotation' }),
    )
    .mockResolvedValueOnce(response(204));
  await client.logout();
  expect(fetch).toHaveBeenLastCalledWith(
    'http://localhost:8080/logout',
    expect.objectContaining({
      body: JSON.stringify({ refresh_token: 'logout-rotation' }),
    }),
  );
  expect(client.session).toBeNull();
});

it('does not store tokens before a password second-factor challenge succeeds', async () => {
  jest.mocked(fetch).mockResolvedValueOnce(
    response(200, {
      mfa_required: true,
      mfa_token: 'challenge',
      expires_in: 300,
    }),
  );
  await client.authenticate({
    email: 'alice@example.com',
    password: 'password',
  });
  expect(client.session).toBeNull();
  expect(client.challenge?.mfa_token).toBe('challenge');
  expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  jest.mocked(fetch).mockResolvedValueOnce(response(200, tokens));
  await client.verifySecondFactor(' 123456 ');
  expect(fetch).toHaveBeenLastCalledWith(
    'http://localhost:8080/login/2fa',
    expect.objectContaining({
      body: JSON.stringify({ mfa_token: 'challenge', code: '123456' }),
    }),
  );
  expect(client.challenge).toBeNull();
  expect(client.session?.access_token).toBe(access);
});

it('accepts recovery codes after a Google challenge and discards old-account tokens', async () => {
  await authenticate();
  jest.mocked(SecureStore.setItemAsync).mockClear();
  await client.authenticateWith(async () => ({
    mfa_required: true,
    mfa_token: 'google-challenge',
    expires_in: 300,
  }));
  expect(client.session).toBeNull();
  expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  jest.mocked(fetch).mockResolvedValueOnce(response(200, tokens));
  await client.verifySecondFactor('recovery-code');
  expect(fetch).toHaveBeenLastCalledWith(
    'http://localhost:8080/login/2fa',
    expect.objectContaining({
      body: JSON.stringify({
        mfa_token: 'google-challenge',
        code: 'recovery-code',
      }),
    }),
  );
});

it('preserves a challenge after an invalid code and rejects expired challenges locally', async () => {
  await client.authenticateWith(async () => ({
    mfa_required: true,
    mfa_token: 'challenge',
    expires_in: 300,
  }));
  jest
    .mocked(fetch)
    .mockResolvedValueOnce(response(401, { error: 'invalid_second_factor' }));
  await expect(client.verifySecondFactor('bad')).rejects.toMatchObject({
    code: 'invalid_second_factor',
  });
  expect(client.challenge).not.toBeNull();
  client.challenge!.expiresAt = 0;
  jest.mocked(fetch).mockClear();
  await expect(client.verifySecondFactor('123456')).rejects.toMatchObject({
    code: 'challenge_expired',
  });
  expect(fetch).not.toHaveBeenCalled();
  expect(client.challenge).toBeNull();
});

it('does not rotate or clear an authenticated session for an invalid management code', async () => {
  await authenticate();
  jest
    .mocked(fetch)
    .mockClear()
    .mockResolvedValueOnce(response(401, { error: 'invalid_second_factor' }));
  await expect(
    client.request('/2fa/disable', { method: 'POST' }),
  ).rejects.toMatchObject({ code: 'invalid_second_factor' });
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(client.session).not.toBeNull();
});

it('ignores late second-factor success after logout', async () => {
  await client.authenticateWith(async () => ({
    mfa_required: true,
    mfa_token: 'challenge',
    expires_in: 300,
  }));
  let finish!: (value: Response) => void;
  jest.mocked(fetch).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const pending = client.verifySecondFactor('123456');
  await client.clear();
  finish(response(200, tokens));
  await pending;
  expect(client.session).toBeNull();
  expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
});

it('does not expose a session when secure storage fails', async () => {
  jest.mocked(fetch).mockResolvedValueOnce(response(200, tokens));
  jest
    .mocked(SecureStore.setItemAsync)
    .mockRejectedValueOnce(new Error('Storage unavailable'));
  await expect(
    client.authenticate({ email: 'alice@example.com', password: 'password' }),
  ).rejects.toThrow('Storage unavailable');
  expect(client.session).toBeNull();
});

it('ignores an old account login failure after a newer login succeeds', async () => {
  let rejectOld!: (reason: Error) => void;
  let started!: () => void;
  const ready = new Promise<void>((resolve) => {
    started = resolve;
  });
  const oldLogin = client.authenticateWith(() => {
    started();
    return new Promise((_resolve, reject) => {
      rejectOld = reject;
    });
  });
  await ready;
  await client.authenticateWith(async () => tokens);
  rejectOld(new Error('Old request failed'));
  await oldLogin;
  expect(client.session?.access_token).toBe(access);
});

it('rejects invalid authentication responses before persisting a session', async () => {
  const failure = new Error('offline');
  await expect(
    client.authenticateWith(async () => {
      throw failure;
    }),
  ).rejects.toBe(failure);
  await expect(
    client.authenticateWith(async () => ({
      mfa_required: true,
      mfa_token: '',
      expires_in: 30,
    })),
  ).rejects.toThrow('Invalid challenge response');
  await expect(
    client.authenticateWith(async () => ({ ...tokens, expires_in: 0 })),
  ).rejects.toThrow('Invalid session response');
  expect(client.challenge).toBeNull();
  expect(client.session).toBeNull();
  expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
});
it('removes incomplete sessions and can authenticate after a storage failure', async () => {
  jest
    .mocked(SecureStore.getItemAsync)
    .mockResolvedValue(JSON.stringify({ access_token: 'partial' }));
  await client.restore();
  expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith('epickem.session');
  await expect(client.request('/me')).rejects.toMatchObject({ status: 401 });
  expect(fetch).not.toHaveBeenCalled();
  jest
    .mocked(SecureStore.setItemAsync)
    .mockRejectedValueOnce(new Error('storage unavailable'));
  await expect(authenticate()).rejects.toThrow('storage unavailable');
  await authenticate();
  expect(client.session?.access_token).toBe(access);
});
it('rejects a stale profile after logout and never sends protected requests after a late refresh', async () => {
  await authenticate();
  let resolve!: (value: Response) => void;
  jest.mocked(fetch).mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  const profileRequest = client.currentUser();
  await client.clear();
  resolve(response(200, profile));
  await expect(profileRequest).rejects.toMatchObject({ status: 401 });
  await authenticate();
  client.session!.expiresAt = 0;
  jest.mocked(fetch).mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  const expiredRequest = client.request('/private');
  await client.clear();
  resolve(response(200, tokens));
  await expect(expiredRequest).rejects.toMatchObject({ status: 401 });
  expect(fetch).not.toHaveBeenCalledWith(
    expect.stringContaining('/private'),
    expect.anything(),
  );
});

it('shares an agenda page across screens and distinguishes filters, pages and environment', async () => {
  await authenticate();
  jest
    .mocked(fetch)
    .mockClear()
    .mockResolvedValue(response(200, ['item']));
  const agenda = '/agenda?status=ongoing&limit=20';
  await Promise.all([client.request(agenda), client.request(agenda)]);
  await client.request('/tournaments?offset=0');
  await client.request(agenda);
  expect(fetch).toHaveBeenCalledTimes(2);
  await client.request('/agenda?status=finished&limit=20');
  await client.request('/tournaments?offset=20');
  expect(fetch).toHaveBeenCalledTimes(4);
  process.env.EXPO_PUBLIC_API_URL = 'https://other.example.test';
  await client.request(agenda);
  expect(fetch).toHaveBeenCalledTimes(5);
});

it('bounds freshness and refreshes the changed tournament and aggregate views after mutation', async () => {
  await authenticate();
  const start = Date.now();
  const clock = jest.spyOn(Date, 'now').mockReturnValue(start);
  const path = '/tournaments/first/steps/one/matches/two';
  const unrelated = '/tournaments/second';
  const get = jest
    .mocked(fetch)
    .mockClear()
    .mockResolvedValue(response(200, { score: 0 }));
  try {
    await client.request(path);
    await client.request('/agenda');
    await client.request(unrelated);
    clock.mockReturnValue(start + 14_999);
    await client.request(path);
    expect(get).toHaveBeenCalledTimes(3);
    clock.mockReturnValue(start + 15_001);
    await client.request(path);
    expect(get).toHaveBeenCalledTimes(4);
    await client.request(path + '/results', { method: 'PUT' });
    await Promise.all([
      client.request(path),
      client.request('/agenda'),
      client.request(unrelated),
    ]);
    expect(get).toHaveBeenCalledTimes(7);
  } finally {
    clock.mockRestore();
  }
});

it('keeps agenda reads warm on team lookups and rejected logo edits', async () => {
  await authenticate();
  const agenda = '/agenda?mine=true&status=ongoing';
  const team = '/teams/' + id;
  const get = jest
    .mocked(fetch)
    .mockClear()
    .mockResolvedValueOnce(response(200, ['original']))
    .mockResolvedValueOnce(
      response(200, { picture_url: 'https://images.test/a.png' }),
    )
    .mockResolvedValueOnce(response(422));
  await client.request(agenda);
  await client.request(team);
  await expect(client.request(agenda)).resolves.toEqual(['original']);
  await expect(
    client.request(team, {
      method: 'PATCH',
      body: JSON.stringify({ picture_url: 'invalid' }),
    }),
  ).rejects.toMatchObject({ status: 422 });
  await expect(client.request(agenda)).resolves.toEqual(['original']);
  expect(get).toHaveBeenCalledTimes(3);
});

it('never returns a pre-mutation answer from a slow request that outlives the write', async () => {
  await authenticate();
  let resolve!: (value: Response) => void;
  jest
    .mocked(fetch)
    .mockClear()
    .mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    )
    .mockResolvedValueOnce(response(204))
    .mockResolvedValue(response(200, { score: 2 }));
  const original = client.request('/tournaments/first');
  await client.request('/tournaments/first', { method: 'PATCH' });
  const updated = client.request('/tournaments/first');
  resolve(response(200, { score: 0 }));
  await expect(Promise.all([original, updated])).resolves.toEqual([
    { score: 2 },
    { score: 2 },
  ]);
  expect(fetch).toHaveBeenCalledTimes(3);
});

it('drops private siblings when the server withdraws access, and does not cache failures', async () => {
  await authenticate();
  jest
    .mocked(fetch)
    .mockClear()
    .mockResolvedValueOnce(response(200, ['private']))
    .mockResolvedValueOnce(response(403))
    .mockResolvedValueOnce(response(404))
    .mockResolvedValueOnce(response(200, []));
  await client.request('/agenda');
  await expect(client.request('/tournaments/private')).rejects.toMatchObject({
    status: 403,
  });
  await expect(client.request('/tournaments/private')).rejects.toMatchObject({
    status: 404,
  });
  await expect(client.request('/agenda')).resolves.toEqual([]);
  expect(fetch).toHaveBeenCalledTimes(4);
});

it('remembers optional missing data without leaking another account or caching a secret', async () => {
  await authenticate();
  jest.mocked(fetch).mockClear().mockResolvedValueOnce(response(404));
  const path = '/tournaments/a/matches/b/prediction';
  for (let index = 0; index < 2; index++) {
    await expect(client.request(path)).rejects.toMatchObject({ status: 404 });
  }
  expect(fetch).toHaveBeenCalledTimes(1);
  jest.mocked(fetch).mockResolvedValue(response(200, []));
  await client.request('/2fa/status');
  await client.request('/2fa/status');
  await client.request('/tournaments/a/roles');
  await client.request('/tournaments/a/roles');
  expect(fetch).toHaveBeenCalledTimes(5);
  await client.clear();
  await client.authenticateWith(async () => ({
    ...tokens,
    access_token: 'second-account',
    token_type: 'Bearer',
  }));
  await expect(
    client.request(path, { headers: { Authorization: 'Bearer ' + access } }),
  ).rejects.toMatchObject({ status: 401 });
  expect(fetch).toHaveBeenCalledTimes(5);
  await expect(client.request(path)).resolves.toEqual([]);
});

it('purges previous privileges when profile reconciliation confirms a demotion', async () => {
  await authenticate();
  jest
    .mocked(fetch)
    .mockClear()
    .mockResolvedValueOnce(response(200, { ...profile, role: 'admin' }))
    .mockResolvedValueOnce(response(200, { can_manage: true }))
    .mockResolvedValueOnce(response(200, { ...profile, role: 'watcher' }))
    .mockResolvedValueOnce(response(200, { can_manage: false }));
  await client.currentUser();
  const path = '/tournaments/first/access';
  await expect(client.request(path)).resolves.toEqual({ can_manage: true });
  await client.currentUser(true);
  await expect(client.request(path)).resolves.toEqual({ can_manage: false });
});

it('retains the expired pair after a transient rotation error and uses the next successful rotation for exactly one profile read', async () => {
  jest
    .mocked(SecureStore.getItemAsync)
    .mockResolvedValue(JSON.stringify({ ...tokens, expiresAt: 0 }));
  jest
    .mocked(fetch)
    .mockRejectedValueOnce(new TypeError('Network unavailable'));
  await expect(client.restoreIdentity()).rejects.toThrow('Network unavailable');
  expect(SecureStore.deleteItemAsync).not.toHaveBeenCalled();
  expect(client.session?.refresh_token).toBe(tokens.refresh_token);
  jest
    .mocked(fetch)
    .mockResolvedValueOnce(
      response(200, { ...tokens, refresh_token: 'new-pair' }),
    )
    .mockResolvedValueOnce(response(200, profile));
  await expect(client.restoreIdentity()).resolves.toEqual(profile);
  await expect(client.currentUser()).resolves.toEqual(profile);
  expect(
    jest.mocked(fetch).mock.calls.map(([url]) => new URL(String(url)).pathname),
  ).toEqual(['/refresh', '/refresh', '/me']);
  expect(client.session?.refresh_token).toBe('new-pair');
});

it('exposes only fresh completed snapshots for the exact active token, request and API origin', async () => {
  const match = '/tournaments/cup/steps/round/matches/one?include_context=true';
  const data = { id: 'one' };
  expect(client.peek(access, match)).toBeUndefined();
  await authenticate();
  let resolve!: (value: Response) => void;
  jest.mocked(fetch).mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  const pending = client.request(match);
  expect(client.peek(access, match)).toBeUndefined();
  resolve(response(200, data));
  await pending;
  expect(client.peek(access, match)).toBe(data);
  expect(client.peek('other-token', match)).toBeUndefined();
  expect(client.peek(access, match.replace('true', 'false'))).toBeUndefined();
  const apiUrl = process.env.EXPO_PUBLIC_API_URL;
  process.env.EXPO_PUBLIC_API_URL = 'https://other.example.test';
  try {
    expect(client.peek(access, match)).toBeUndefined();
  } finally {
    process.env.EXPO_PUBLIC_API_URL = apiUrl;
  }
  const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 16000);
  try {
    expect(client.peek(access, match)).toBeUndefined();
  } finally {
    clock.mockRestore();
  }
  client.invalidate('/tournaments/cup');
  expect(client.peek(access, match)).toBeUndefined();
});

it('represents an absent optional source distinctly and hides snapshots during expiry and logout', async () => {
  const path = '/tournaments/cup/source';
  await authenticate();
  jest.mocked(fetch).mockResolvedValueOnce(response(404));
  await expect(client.request(path)).rejects.toMatchObject({ status: 404 });
  expect(client.peek(access, path)).toBeNull();
  const expiry = client.session!.expiresAt;
  client.session!.expiresAt = 0;
  expect(client.peek(access, path)).toBeUndefined();
  client.session!.expiresAt = expiry;
  let finish!: (value: Response) => void;
  jest.mocked(fetch).mockImplementationOnce(
    () =>
      new Promise((done) => {
        finish = done;
      }),
  );
  const logout = client.logout();
  expect(client.peek(access, path)).toBeUndefined();
  finish(response(204));
  await logout;
  expect(client.peek(access, path)).toBeUndefined();
});
