import {
  useCallback,
  createContext,
  useContext,
  useEffect,
  useState,
  useRef,
  type PropsWithChildren,
} from 'react';
import { AppState } from 'react-native';
import {
  ApiError,
  type AuthenticatedRequest,
  configureSessionRequest,
  releaseSessionRequest,
} from '@/lib/api';
import { revokeCurrentPushToken } from '@/features/notifications/registration';
import { SessionClient } from './client';
import { cancelGoogle } from './google';
import type { AccountUser, LoginRequest, LoginResponse } from './types';

interface AuthSession {
  token: string | null;
  secondFactorRequired: boolean;
  verifySecondFactor: (code: string) => Promise<void>;
  completeGoogle: (request: () => Promise<LoginResponse>) => Promise<void>;
  user: AccountUser | null;
  initializing: boolean;
  restoreError?: boolean;
  retryRestore?: () => Promise<void>;
  signIn: (credentials: LoginRequest) => Promise<void>;
  logout: () => Promise<void>;
  refreshUser: (force?: boolean) => Promise<void>;
  updateCurrentUser: (user: AccountUser) => void;
  clearSession: () => Promise<void>;
}
const AuthContext = createContext<AuthSession | null>(null);

export function AuthProvider({ children }: PropsWithChildren) {
  const [user, setUser] = useState<AccountUser | null>(null);
  const [initializing, setInitializing] = useState(true);
  const [restoreError, setRestoreError] = useState(false);
  const verifyingIdentity = useRef(true);
  const restoring = useRef<Promise<void> | null>(null);
  const [, rerender] = useState(0);
  const [client] = useState(
    () =>
      new SessionClient((session) => {
        if (!session) setUser(null);
        rerender((value) => value + 1);
      }),
  );

  const refreshUser = useCallback(
    async (force = false) => {
      if (client.session) setUser(await client.currentUser(force));
    },
    [client],
  );

  const retryRestore = useCallback(() => {
    if (restoring.current) return restoring.current;
    verifyingIdentity.current = true;
    setInitializing(true);
    setRestoreError(false);
    const attempt = client
      .restoreIdentity()
      .then((profile) => {
        verifyingIdentity.current = false;
        setUser(profile);
      })
      .catch((error: unknown) => {
        const denied =
          error instanceof ApiError && [401, 403, 404].includes(error.status);
        verifyingIdentity.current = !denied;
        setUser(null);
        setRestoreError(!denied);
      })
      .finally(() => {
        restoring.current = null;
        setInitializing(false);
      });
    restoring.current = attempt;
    return attempt;
  }, [client]);

  useEffect(() => {
    const request: AuthenticatedRequest = (path, options) => {
      if (verifyingIdentity.current)
        return Promise.reject(
          new ApiError(401, 'Session verification is required'),
        );
      return client.request(path, options);
    };
    configureSessionRequest(
      request,
      client.invalidate,
      <T,>(token: string, path: string) =>
        verifyingIdentity.current ? undefined : client.peek<T>(token, path),
    );
    void retryRestore();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active' || restoring.current) return;
      if (verifyingIdentity.current) void retryRestore();
      else if (client.session) void refreshUser().catch(() => undefined);
    });
    return () => {
      releaseSessionRequest(request);
      subscription.remove();
    };
  }, [client, refreshUser, retryRestore]);

  return (
    <AuthContext.Provider
      value={{
        token: user ? (client.session?.access_token ?? null) : null,
        secondFactorRequired: Boolean(client.challenge),
        async verifySecondFactor(code) {
          await client.verifySecondFactor(code);
          if (client.session) setUser(await client.currentUser());
        },
        async completeGoogle(request) {
          await client.authenticateWith(request);
          if (client.session) setUser(await client.currentUser());
        },
        user,
        initializing,
        restoreError,
        retryRestore,
        async signIn(credentials) {
          try {
            await cancelGoogle();
            await client.authenticate(credentials);
            if (client.session) setUser(await client.currentUser());
          } catch (error) {
            await client.clear();
            throw error;
          }
        },
        async logout() {
          await cancelGoogle();
          await revokeCurrentPushToken().catch(() => undefined);
          await client.logout();
        },
        refreshUser,
        updateCurrentUser: setUser,
        async clearSession() {
          await cancelGoogle();
          await revokeCurrentPushToken().catch(() => undefined);
          await client.clear();
        },
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthSession {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used within AuthProvider');
  return value;
}
