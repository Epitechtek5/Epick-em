import { useCallback, useEffect, useRef } from 'react';
import { AccessibilityInfo, AppState } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { useLiveUpdates } from '@/features/predictions/live';
import { invalidateQueries } from '@/lib/api';
import i18n from '@/i18n';

const events = ['tournament.updated', 'tournament.deleted'];

export function useTournamentLive(
  tournamentId: string | undefined,
  refresh: () => unknown,
) {
  // Resource reads on focus and resume must not replay cached scores from
  // before the subscription was paused, even if the socket is still offline.
  useFocusEffect(
    useCallback(() => {
      if (!tournamentId) return;
      const invalidate = () =>
        invalidateQueries('/tournaments/' + tournamentId);
      invalidate();
      const subscription = AppState.addEventListener('change', (state) => {
        if (state === 'active') invalidate();
      });
      return () => subscription.remove();
    }, [tournamentId]),
  );
  return useLiveUpdates(
    tournamentId ? 'tournament:' + tournamentId : undefined,
    events,
    refresh,
  );
}

export function useResultAnnouncement(
  scope: string,
  scores: string | undefined,
) {
  const previous = useRef<{ scope: string; scores: string } | null>(null);
  useEffect(() => {
    const last = previous.current;
    previous.current = scores === undefined ? null : { scope, scores };
    if (
      last?.scope === scope &&
      scores !== undefined &&
      last.scores !== scores
    ) {
      AccessibilityInfo.announceForAccessibility(i18n.t('matches.liveUpdated'));
    }
  }, [scope, scores]);
}
