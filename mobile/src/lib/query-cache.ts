import type { ApiRequestOptions } from './api';

const MAX_ENTRIES = 192;
const REFERENCE_TTL = 10 * 60_000;
const PAGE_TTL = 30_000;
const MATCH_TTL = 15_000;

function hasCustomHeaders(headers?: HeadersInit) {
  let custom = false;
  new Headers(headers).forEach((_value, key) => {
    if (key !== 'authorization') custom = true;
  });
  return custom;
}

export function queryTtl(path: string, options: ApiRequestOptions) {
  const route = path.split('?')[0];
  if (
    (options.method ?? 'GET').toUpperCase() !== 'GET' ||
    options.cache === 'no-store' ||
    options.cache === 'reload' ||
    options.responseType === 'response' ||
    options.signal ||
    options.body ||
    hasCustomHeaders(options.headers)
  )
    return 0;
  if (route === '/me' || route === '/invitations') return 60_000;
  if (/^\/(games|stats|user)\/[^/]+$/.test(route) && !route.endsWith('/export'))
    return REFERENCE_TTL;
  if (
    !/^\/(agenda|matches|games|stats|teams|tournament-teams|tournaments|leaderboard|predictions|invitations)(\/|$)/.test(
      route,
    )
  )
    return 0;
  if (
    /\/(roles|export|workflow|audit|history|invitations|participants|registration-responses)(\/|$)/.test(
      route,
    ) &&
    route !== '/invitations'
  )
    return 0;
  return route.includes('/matches/') ? MATCH_TTL : PAGE_TTL;
}

function queryKey(path: string) {
  return `${process.env.EXPO_PUBLIC_API_URL}\n${path}`;
}

interface Entry {
  value?: unknown;
  promise: Promise<unknown>;
  expires: number;
  settled: boolean;
}

// One instance per authenticated session client. Only JSON business reads enter the map.
export class QueryCache {
  private entries = new Map<string, Entry>();

  invalidate(matches: (path: string) => boolean = () => true) {
    for (const key of this.entries.keys()) {
      if (matches(key.slice(key.indexOf('\n') + 1))) this.entries.delete(key);
    }
  }

  peek<T>(path: string): T | undefined {
    const entry = this.entries.get(queryKey(path));
    return entry?.settled && entry.expires > Date.now()
      ? (entry.value as T)
      : undefined;
  }

  read<T>(path: string, ttl: number, fetchValue: () => Promise<T>): Promise<T> {
    const key = queryKey(path);
    const existing = this.entries.get(key);
    if (existing && (!existing.settled || existing.expires > Date.now())) {
      this.entries.delete(key);
      this.entries.set(key, existing);
      return existing.promise as Promise<T>;
    }
    const entry: Entry = {
      settled: false,
      expires: 0,
      promise: Promise.resolve(),
    };
    this.entries.set(key, entry);
    const operation = fetchValue().then(
      (value) => {
        entry.value = value;
        entry.settled = true;
        entry.expires = Date.now() + ttl;
        // A mutation or a live update landed during this read. Reuse its replacement.
        if (this.entries.get(key) !== entry)
          return this.read(path, ttl, fetchValue);
        if (this.entries.size > MAX_ENTRIES) {
          for (const [oldKey, old] of this.entries) {
            if (old.settled && oldKey !== key) this.entries.delete(oldKey);
            if (this.entries.size <= MAX_ENTRIES) break;
          }
        }
        return value;
      },
      (error: unknown) => {
        if (this.entries.get(key) === entry) this.entries.delete(key);
        throw error;
      },
    );
    entry.promise = operation;
    return operation;
  }
}
