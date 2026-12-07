import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type SetStateAction,
} from 'react';
import { AppState } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { useAuth } from '@/features/auth/session';
import { useTournamentSource } from '@/features/tournaments/source-context';
import { ApiError, invalidateQueries } from '@/lib/api';
import { gameErrorKey } from './errors';

export function useGameResource<T>(
  load: (token: string) => Promise<T>,
  errorKey: (error: unknown) => string = gameErrorKey,
  refreshPath?: string,
  readFresh?: (token: string) => T | undefined,
) {
  const { token, user } = useAuth();
  const source = useTournamentSource();
  const tokenRef = useRef(token);
  const scope = useMemo(
    () => ({ load, userId: user?.id, role: user?.role }),
    [load, user?.id, user?.role],
  );
  const retainedScope = useRef(scope);
  const synchronizedAt = useRef(source?.last_success_at);
  const generation = useRef(0);
  const lastReadAt = useRef<number | undefined>(undefined);
  const pending = useRef<Promise<void> | null>(null);
  const [snapshot, setSnapshot] = useState<{
    scope: typeof scope;
    value: T | null;
  } | null>(() => {
    const value = token ? readFresh?.(token) : undefined;
    return value === undefined ? null : { scope, value };
  });
  const hasData = useRef(snapshot !== null);
  const data = snapshot?.scope === scope ? snapshot.value : null;
  const setData = useCallback(
    (update: SetStateAction<T | null>) => {
      setSnapshot((previous) => {
        const current = previous?.scope === scope ? previous.value : null;
        const value =
          typeof update === 'function'
            ? (update as (value: T | null) => T | null)(current)
            : update;
        return { scope, value };
      });
    },
    [scope],
  );

  const [loading, setLoading] = useState(snapshot === null);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    tokenRef.current = token;
  }, [token]);

  const reload = useCallback(
    function reloadResource(
      refresh = false,
      afterPending = false,
    ): Promise<void> {
      if (pending.current) {
        if (!refresh && !afterPending) return pending.current;
        const requestGeneration = generation.current;
        return pending.current.then(() => {
          if (generation.current === requestGeneration)
            return reloadResource(refresh);
        });
      }
      const requestGeneration = generation.current;
      const accessToken = tokenRef.current;
      if (!accessToken) return Promise.resolve();
      if (refresh) invalidateQueries(refreshPath);
      setLoading(!hasData.current);
      setRefreshing(refresh);
      const operation = (async () => {
        try {
          const result = await Promise.resolve().then(() => load(accessToken));
          if (generation.current === requestGeneration) {
            hasData.current = true;
            lastReadAt.current = Date.now();
            setError('');
            setData(result);
          }
        } catch (caught) {
          if (generation.current === requestGeneration) {
            if (
              caught instanceof ApiError &&
              [401, 403, 404].includes(caught.status)
            ) {
              hasData.current = false;
              setData(null);
            }
            setError(errorKey(caught));
          }
        } finally {
          if (generation.current === requestGeneration) {
            setLoading(false);
            setRefreshing(false);
            pending.current = null;
          }
        }
      })();
      pending.current = operation;
      return operation;
    },
    [load, errorKey, refreshPath, setData],
  );

  useFocusEffect(
    useCallback(() => {
      if (retainedScope.current !== scope) {
        hasData.current = false;
        lastReadAt.current = undefined;
        setError('');
        retainedScope.current = scope;
      }
      if (synchronizedAt.current !== source?.last_success_at)
        invalidateQueries();
      synchronizedAt.current = source?.last_success_at;
      void reload();
      const subscription = AppState.addEventListener('change', (state) => {
        if (state === 'active') void reload();
      });
      return () => {
        subscription.remove();
        // A response from a previous page, route or session must never replace this one.
        generation.current++;
        pending.current = null;
      };
    }, [reload, scope, source?.last_success_at]),
  );

  return {
    data,
    loading,
    refreshing,
    error,
    reload,
    setData,
    ...(lastReadAt.current ? { lastReadAt: lastReadAt.current } : {}),
  };
}
