import {
  configureSessionRequest,
  invalidatePublicTournaments,
  publicTournamentRequest,
} from '@/lib/api';
import { QueryCache, queryTtl } from '@/lib/query-cache';

it('caches JSON business reads only, independently of signalling, custom headers and sensitive routes', () => {
  for (const options of [
    { signal: new AbortController().signal },
    { headers: { 'Accept-Language': 'fr' } },
    { method: 'DELETE' },
    { responseType: 'response' as const },
    { cache: 'no-store' as const },
  ]) {
    expect(queryTtl('/games/one', options)).toBe(0);
  }
  expect(queryTtl('/user/one', {})).toBe(600_000);
  expect(queryTtl('/games/export', {})).toBe(0);
  expect(queryTtl('/invitation-links/secret', {})).toBe(0);
  expect(queryTtl('/tournaments/a/participants', {})).toBe(0);
  expect(queryTtl('/tournaments/a/matches/test', {})).toBe(15_000);
  expect(queryTtl('/me', {})).toBe(60_000);
});

it('bounds completed entries and retains recently used references and pending reads', async () => {
  const cache = new QueryCache();
  const fetchValue = jest.fn(async () => true);
  let finish!: (value: boolean) => void;
  const pending = cache.read(
    '/pending',
    100_000,
    () =>
      new Promise<boolean>((resolve) => {
        finish = resolve;
      }),
  );
  for (let id = 0; id < 192; id++)
    await cache.read('/games/' + id, 100_000, fetchValue);
  await cache.read('/games/191', 100_000, fetchValue);
  await cache.read('/games/0', 100_000, fetchValue);
  expect(fetchValue).toHaveBeenCalledTimes(193);
  const again = cache.read('/pending', 100_000, fetchValue);
  finish(false);
  await expect(Promise.all([pending, again])).resolves.toEqual([false, false]);
});

it('isolates anonymous pages from private reads, and removes public siblings when visibility changes', async () => {
  const previous = globalThis.fetch;
  const previousUrl = process.env.EXPO_PUBLIC_API_URL;
  process.env.EXPO_PUBLIC_API_URL = 'https://public.example.test';
  const authenticated = jest.fn();
  const response = (value: unknown, status = 200) =>
    ({ ok: status < 400, status, json: async () => value }) as Response;
  const transport = jest
    .fn()
    .mockResolvedValueOnce(response(['open']))
    .mockResolvedValueOnce(response(null, 404))
    .mockResolvedValueOnce(response([]));
  globalThis.fetch = transport;
  configureSessionRequest(authenticated);
  try {
    await Promise.all([
      publicTournamentRequest('/public/tournaments'),
      publicTournamentRequest('/public/tournaments'),
    ]);
    await publicTournamentRequest('/public/tournaments');
    expect(transport).toHaveBeenCalledTimes(1);
    expect(authenticated).not.toHaveBeenCalled();
    await expect(
      publicTournamentRequest('/public/tournaments/removed'),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      publicTournamentRequest('/public/tournaments'),
    ).resolves.toEqual([]);
  } finally {
    configureSessionRequest(null);
    invalidatePublicTournaments();
    globalThis.fetch = previous;
    if (previousUrl === undefined) delete process.env.EXPO_PUBLIC_API_URL;
    else process.env.EXPO_PUBLIC_API_URL = previousUrl;
  }
});
