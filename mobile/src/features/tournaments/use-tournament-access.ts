import { useCallback, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { useAuth } from '@/features/auth/session';
import { useTournamentSource } from './source-context';
import { getTournamentAccess } from './api';
import type { TournamentRole } from './types';

export function useTournamentAccess(tournamentId: string, verify = false) {
  const { token, user } = useAuth();
  const source = useTournamentSource();
  const [role, setRole] = useState<'owner' | TournamentRole | null>(null);

  useFocusEffect(
    useCallback(() => {
      setRole(null);
      if (!token || !user || user.role === 'admin') return;
      let active = true;
      void Promise.resolve()
        .then(() => getTournamentAccess(token, tournamentId, verify))
        .then(
          (access) => {
            if (active) setRole(access?.role ?? null);
          },
          () => {
            if (active) setRole(null);
          },
        );
      return () => {
        active = false;
      };
    }, [token, tournamentId, user, verify]),
  );

  return {
    role: user?.role === 'admin' ? 'owner' : role,
    canManage:
      !source &&
      (user?.role === 'admin' || role === 'owner' || role === 'admin'),
    canReferee:
      !source &&
      (user?.role === 'admin' ||
        role === 'owner' ||
        role === 'admin' ||
        role === 'referee'),
  };
}
