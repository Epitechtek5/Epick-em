import { QueryCache, queryTtl } from '@/lib/query-cache';
import * as SecureStore from 'expo-secure-store';
import { apiRequest, ApiError, invalidatePublicTournaments } from '@/lib/api';
import type { ApiRequestOptions } from '@/lib/api';
import type {
  AccountUser,
  LoginRequest,
  LoginResponse,
  MfaChallenge,
  StoredSession,
  TokenResponse,
} from './types';

const STORAGE_KEY = 'epickem.session';
const MISSING_QUERY = Symbol('missing query');
const RESTORE_TIMEOUT = 8000;

async function sessionRequest<T>(
  path: string,
  options: ApiRequestOptions,
  deadline?: number,
): Promise<T> {
  if (deadline === undefined) return apiRequest<T>(path, options);
  const controller = new AbortController();
  const remaining = deadline - Date.now();
  const expired = () => new Error('Session verification timed out');
  if (remaining <= 0) throw expired();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      apiRequest<T>(path, { ...options, signal: controller.signal }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(expired());
        }, remaining);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export function login(credentials: LoginRequest) {
  return apiRequest<LoginResponse>('/login', {
    method: 'POST',
    body: JSON.stringify(credentials),
  });
}

export class SessionClient {
  session: StoredSession | null = null;
  private refreshOperation: Promise<void> | null = null;
  private storageOperation: Promise<unknown> = Promise.resolve();
  private generation = 0;
  private readonly queries = new QueryCache();
  private previousToken?: string;
  private profileRole?: AccountUser['role'];

  invalidate = (path?: string) => {
    this.queries.invalidate(
      path
        ? (candidate) =>
            candidate.split('?')[0] === path || candidate.startsWith(path + '/')
        : undefined,
    );
  };

  peek = <T>(token: string, path: string): T | null | undefined => {
    if (
      !this.session ||
      this.signingOut ||
      this.session.access_token !== token ||
      this.session.expiresAt <= Date.now()
    )
      return undefined;
    const value = this.queries.peek<T | typeof MISSING_QUERY>(path);
    return value === MISSING_QUERY ? null : value;
  };

  challenge: (MfaChallenge & { expiresAt: number }) | null = null;
  private signingOut = false;

  constructor(
    private readonly onChange: (session: StoredSession | null) => void,
  ) {}

  private store(value: StoredSession | null) {
    // Serialize writes so a delayed rotation cannot overwrite a later logout.
    const operation = this.storageOperation
      .catch(() => undefined)
      .then(() =>
        value
          ? SecureStore.setItemAsync(STORAGE_KEY, JSON.stringify(value))
          : SecureStore.deleteItemAsync(STORAGE_KEY),
      );
    this.storageOperation = operation;
    return operation;
  }

  async clear() {
    this.generation++;
    this.invalidate();
    this.previousToken = undefined;
    this.profileRole = undefined;
    this.session = null;
    this.challenge = null;
    this.onChange(this.session);
    await this.store(null);
  }

  async authenticate(credentials: LoginRequest) {
    return this.authenticateWith(() => login(credentials));
  }

  async authenticateWith(request: () => Promise<LoginResponse>) {
    const generation = this.generation + 1;
    await this.clear();
    if (generation !== this.generation) return;
    let response: LoginResponse;
    try {
      response = await request();
    } catch (error) {
      if (generation !== this.generation) return;
      throw error;
    }
    if (generation !== this.generation) return;
    if ('mfa_required' in response) {
      if (
        response.mfa_required !== true ||
        !response.mfa_token ||
        !Number.isFinite(response.expires_in) ||
        response.expires_in <= 0
      )
        throw new Error('Invalid challenge response');
      this.challenge = {
        ...response,
        expiresAt: Date.now() + response.expires_in * 1000,
      };
      this.onChange(null);
      return;
    }
    await this.accept(response);
  }

  async verifySecondFactor(code: string) {
    const challenge = this.challenge;
    const generation = this.generation;
    if (!challenge || challenge.expiresAt <= Date.now()) {
      this.challenge = null;
      this.onChange(this.session);
      throw new ApiError(401, 'Challenge expired', 'challenge_expired');
    }
    try {
      const tokens = await apiRequest<TokenResponse>('/login/2fa', {
        method: 'POST',
        body: JSON.stringify({
          mfa_token: challenge.mfa_token,
          code: code.trim(),
        }),
      });
      if (generation !== this.generation || this.challenge !== challenge)
        return;
      this.challenge = null;
      await this.accept(tokens);
    } catch (error) {
      if (
        generation === this.generation &&
        error instanceof ApiError &&
        error.code === 'unauthorized'
      ) {
        this.challenge = null;
        this.onChange(this.session);
      }
      throw error;
    }
  }

  private async accept(tokens: TokenResponse) {
    if (
      !tokens.access_token ||
      !tokens.refresh_token ||
      tokens.token_type !== 'Bearer' ||
      !Number.isFinite(tokens.expires_in) ||
      tokens.expires_in <= 0
    ) {
      throw new Error('Invalid session response');
    }
    const generation = this.generation;
    const next = {
      ...tokens,
      expiresAt: Date.now() + tokens.expires_in * 1000,
    };
    await this.store(next);
    if (generation !== this.generation) return;
    this.previousToken = this.session?.access_token;
    this.session = next;
    this.onChange(next);
  }

  async restore(deadline?: number) {
    const generation = this.generation;
    if (!this.session) {
      const stored = await SecureStore.getItemAsync(STORAGE_KEY);
      if (!stored || generation !== this.generation) return;
      try {
        const value: StoredSession = JSON.parse(stored);
        if (
          !value.access_token ||
          !value.refresh_token ||
          !Number.isFinite(value.expiresAt)
        ) {
          throw new Error('Invalid stored session');
        }
        this.session = value;
      } catch {
        await this.clear();
        return;
      }
    }
    if (this.session.expiresAt <= Date.now()) await this.refresh(deadline);
  }

  async restoreIdentity(): Promise<AccountUser | null> {
    const deadline = Date.now() + RESTORE_TIMEOUT;
    await this.restore(deadline);
    return this.session ? this.currentUser(false, deadline) : null;
  }

  async refresh(deadline?: number) {
    if (this.refreshOperation) return this.refreshOperation;
    const previous = this.session;
    const generation = this.generation;
    if (!previous) throw new ApiError(401, 'Authentication is required');
    this.refreshOperation = (async () => {
      try {
        const tokens = await sessionRequest<TokenResponse>(
          '/refresh',
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${previous.access_token}` },
            body: JSON.stringify({ refresh_token: previous.refresh_token }),
          },
          deadline,
        );
        if (generation === this.generation) await this.accept(tokens);
      } catch (error) {
        if (
          error instanceof ApiError &&
          [401, 403, 404].includes(error.status)
        ) {
          if (generation === this.generation) await this.clear();
          throw new ApiError(401, 'Session expired. Please sign in again.');
        }
        throw error;
      }
    })().finally(() => {
      this.refreshOperation = null;
    });
    return this.refreshOperation;
  }

  private invalidateMutation(route: string) {
    if (route === '/me/push-tokens') return;
    invalidatePublicTournaments();
    const tournament = route.match(/^\/tournaments\/([^/]+)/);
    if (!tournament) {
      this.invalidate();
      return;
    }
    this.invalidate('/tournaments/' + tournament[1]);
    this.queries.invalidate(
      (candidate) => candidate.split('?')[0] === '/tournaments',
    );
    for (const related of [
      '/agenda',
      '/predictions',
      '/leaderboard',
      '/invitations',
    ]) {
      this.invalidate(related);
    }
  }

  request = async <T>(
    path: string,
    options: ApiRequestOptions = {},
    deadline?: number,
  ): Promise<T> => {
    if (this.signingOut || !this.session)
      throw new ApiError(401, 'Authentication is required');
    const authorization = new Headers(options.headers).get('authorization');
    if (
      authorization &&
      authorization !== 'Bearer ' + this.session.access_token &&
      (!this.previousToken || authorization !== 'Bearer ' + this.previousToken)
    ) {
      throw new ApiError(401, 'Session changed');
    }
    const generation = this.generation;
    if (this.session.expiresAt <= Date.now()) await this.refresh(deadline);
    if (generation !== this.generation)
      throw new ApiError(401, 'Session changed');
    const used = this.session;
    if (!used) throw new ApiError(401, 'Authentication is required');
    const send = async () => {
      if (generation !== this.generation || !this.session)
        throw new ApiError(401, 'Authentication is required');
      const value = await sessionRequest<T>(
        path,
        {
          ...options,
          headers: {
            ...options.headers,
            Authorization: `Bearer ${this.session?.access_token}`,
          },
        },
        deadline,
      );
      if (generation !== this.generation || this.signingOut)
        throw new ApiError(401, 'Session changed');
      return value;
    };
    const requestWithRotation = async () => {
      try {
        return await send();
      } catch (error) {
        if (
          !(error instanceof ApiError) ||
          error.status !== 401 ||
          error.code === 'invalid_second_factor'
        )
          throw error;
        // A late 401 from the old token must reuse the rotation already completed.
        if (generation !== this.generation || this.signingOut) throw error;
        if (this.session === used) await this.refresh(deadline);
        if (!this.session) throw error;
        try {
          return await send();
        } catch (retryError) {
          if (
            generation === this.generation &&
            retryError instanceof ApiError &&
            retryError.status === 401
          )
            await this.clear();
          throw retryError;
        }
      }
    };
    const ttl = queryTtl(path, options);
    const route = path.split('?')[0];
    const optional = /\/(prediction|source)$/.test(route);
    const execute = async () => {
      try {
        const result = await requestWithRotation();
        if ((options.method ?? 'GET').toUpperCase() !== 'GET')
          this.invalidateMutation(route);
        if (options.cache === 'no-store' || options.cache === 'reload')
          this.invalidate(route);
        return result;
      } catch (error) {
        if (
          generation === this.generation &&
          error instanceof ApiError &&
          (error.status === 403 || error.status === 404)
        ) {
          // A personal prediction or optional source may legitimately be absent.
          if (error.status === 404 && optional && ttl) return MISSING_QUERY;
          this.invalidate();
        }
        throw error;
      }
    };
    const value = await (ttl
      ? this.queries.read(path, ttl, execute)
      : execute());
    if (generation !== this.generation || this.signingOut)
      throw new ApiError(401, 'Session changed');
    if (value === MISSING_QUERY) throw new ApiError(404, 'Resource not found');
    return value as T;
  };

  async currentUser(force = false, deadline?: number): Promise<AccountUser> {
    if (!this.session) throw new ApiError(401, 'Authentication is required');
    const generation = this.generation;
    try {
      if (force) this.invalidate('/me');
      const user = await this.request<AccountUser>('/me', {}, deadline);
      if (generation !== this.generation)
        throw new ApiError(401, 'Session changed');
      if (this.profileRole && this.profileRole !== user.role) this.invalidate();
      this.profileRole = user.role;
      return user;
    } catch (error) {
      if (
        generation === this.generation &&
        error instanceof ApiError &&
        [403, 404].includes(error.status)
      )
        await this.clear();
      throw error;
    }
  }

  async logout() {
    if (this.signingOut) return;
    this.signingOut = true;
    try {
      if (this.refreshOperation) await this.refreshOperation;
      if (!this.session) return;
      if (this.session.expiresAt <= Date.now()) await this.refresh();
      if (!this.session) return;
      const revoke = () =>
        apiRequest<void>('/logout', {
          method: 'POST',
          headers: { Authorization: `Bearer ${this.session?.access_token}` },
          body: JSON.stringify({ refresh_token: this.session?.refresh_token }),
        });
      try {
        await revoke();
      } catch (error) {
        if (
          !(error instanceof ApiError) ||
          error.status !== 401 ||
          error.code === 'invalid_second_factor'
        )
          throw error;
        // Server expiry can precede our local timestamp slightly; revoke the rotated pair.
        await this.refresh();
        await revoke();
      }
    } finally {
      try {
        await this.clear();
      } finally {
        this.signingOut = false;
      }
    }
  }
}
