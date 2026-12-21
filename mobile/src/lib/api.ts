import {
  currentOutage,
  confirmReachability,
  isApiAvailable,
  reportUnavailable,
} from './api-availability';
import { QueryCache } from './query-cache';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code?: string,
    public readonly fields: string[] = [],
    public readonly fileDetails?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface ApiRequestOptions extends RequestInit {
  responseType?: 'json' | 'response';
}

export async function apiRequest<T>(
  path: string,
  options: ApiRequestOptions = {},
): Promise<T> {
  const apiUrl = process.env.EXPO_PUBLIC_API_URL;

  if (!apiUrl) {
    throw new Error('EXPO_PUBLIC_API_URL is not configured');
  }

  const { responseType = 'json', ...requestOptions } = options;
  const method = options.method?.toUpperCase() ?? 'GET';
  const reads = method === 'GET' || method === 'HEAD';
  if (
    !reads &&
    !isApiAvailable() &&
    /^\/tournaments\/[^/]+\/(?:steps\/[^/]+\/)?matches(?:\/|$)/.test(path)
  ) {
    throw new TypeError('Match changes require a connection');
  }
  const outage = currentOutage();
  const response = await fetch(`${apiUrl}${path}`, {
    ...requestOptions,
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...options.headers,
    },
  }).catch((error: unknown) => {
    if (!options.signal?.aborted) reportUnavailable();
    throw error;
  });
  if ([502, 503, 504].includes(response.status)) reportUnavailable();
  else if (reads) confirmReachability(outage);

  if (!response.ok) {
    // Never surface server-controlled text that could contain credentials.
    const message = `HTTP error ${response.status}`;

    const body: unknown = await response.json().catch(() => null);
    const metadata = body && typeof body === 'object' ? body : {};
    const code =
      'error' in metadata && typeof metadata.error === 'string'
        ? metadata.error
        : undefined;
    const errors = 'errors' in metadata ? metadata.errors : null;
    // Field identifiers are allowlisted; only import errors.file text is displayed.
    const fields =
      errors && typeof errors === 'object'
        ? Object.keys(errors).filter((field) =>
            [
              'rules',
              'seed_order',
              'pairing',
              'revision',
              'reason',
              'evidence',
              'schedule',
              'name',
              'key',
              'type',
              'description',
              'images',
              'file',
              'body',
              'game_id',
              'tag',
              'picture_url',
              'user_id',
              'role',
              'team_id',
              'member_ids',
              'start_date',
              'end_date',
              'registration_open_at',
              'registration_close_at',
              'participant_type',
              'team_size',
              'mode',
              'location',
              'visibility',
              'rules',
              'team_min_starters',
              'team_max_starters',
              'team_max_substitutes',
              'registration_policy',
              'registration_fields',
              'check_in_open_at',
              'check_in_close_at',
              'responses',
              'max_participants',
              'team_scoring_mode',
              'team_scoring_n',
              'tournament_team_id',
              'stat_id',
              'coefficient',
              'points_table',
              'status',
              'position',
              'format',
              'match_type',
              'group_count',
              'group_size',
              'matches_per_group',
              'advance_per_group',
              'tiebreak',
              'steps',
              'participants',
              'group_id',
              'round',
              'bracket',
              'next_match_id',
              'scheduled_at',
              'participant_ids',
              'results',
              'email',
              'password',
              'token',
            ].includes(field),
          )
        : [];
    const fileDetails =
      errors &&
      typeof errors === 'object' &&
      'file' in errors &&
      typeof errors.file === 'string'
        ? errors.file
        : undefined;
    throw new ApiError(response.status, message, code, fields, fileDetails);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  if (responseType === 'response') return response as T;

  return (await response.json()) as T;
}

// Public tournament responses never enter the cache owned by an authenticated client.
const publicTournaments = new QueryCache();

export function invalidatePublicTournaments() {
  publicTournaments.invalidate();
}

export function publicTournamentRequest<T>(
  path: `/public/tournaments${string}`,
): Promise<T> {
  return publicTournaments.read(path, 30_000, async () => {
    try {
      return await apiRequest<T>(path);
    } catch (error) {
      if (error instanceof ApiError && [401, 403, 404].includes(error.status)) {
        invalidatePublicTournaments();
      }
      throw error;
    }
  });
}

export type AuthenticatedRequest = <T>(
  path: string,
  options: ApiRequestOptions,
) => Promise<T>;
let sessionRequest: AuthenticatedRequest | null = null;

type InvalidateQueries = (path?: string) => void;
let invalidateSessionQueries: InvalidateQueries | undefined;
type PeekSessionQuery = <T>(
  token: string,
  path: string,
) => T | null | undefined;
let readSessionSnapshot: PeekSessionQuery | undefined;

export function peekSessionQuery<T>(
  token: string,
  path: string,
): T | null | undefined {
  return readSessionSnapshot?.<T>(token, path);
}

export function invalidateQueries(path?: string) {
  if (!path || path.startsWith('/tournaments')) invalidatePublicTournaments();
  invalidateSessionQueries?.(path);
}

export function configureSessionRequest(
  request: AuthenticatedRequest | null,
  invalidate?: InvalidateQueries,
  peek?: PeekSessionQuery,
) {
  sessionRequest = request;
  invalidateSessionQueries = invalidate;
  readSessionSnapshot = peek;
}

export function releaseSessionRequest(request: AuthenticatedRequest) {
  // An older Android root may unmount after its replacement has registered.
  if (sessionRequest === request) configureSessionRequest(null);
}

export function authenticatedRequest<T>(
  path: string,
  options: ApiRequestOptions,
): Promise<T> {
  return sessionRequest
    ? sessionRequest<T>(path, options)
    : apiRequest<T>(path, options);
}
