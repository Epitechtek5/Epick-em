import { useCallback, useEffect, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { useAuth } from '@/features/auth/session';
import { liveUrl, subscribeLive } from './live-channel';
export { liveUrl } from './live-channel';

export function useLiveUpdates(
  topic: string | readonly string[] | undefined,
  events: readonly string[],
  onUpdate: () => unknown,
  matchId?: string,
) {
  const topicsKey =
    typeof topic === 'string' ? topic : [...new Set(topic)].sort().join('\n');
  const { token, refreshUser } = useAuth();
  const [connected, setConnected] = useState(false);
  const update = useRef(onUpdate);
  useEffect(() => {
    update.current = onUpdate;
  }, [onUpdate]);
  useFocusEffect(
    useCallback(() => {
      const apiUrl = process.env.EXPO_PUBLIC_API_URL;
      if (!apiUrl || !token || !topicsKey) return;
      const topics = topicsKey.split('\n');
      const activeTopics = new Set<string>();
      const release = topics.map((name) =>
        subscribeLive(
          liveUrl(apiUrl),
          token,
          name,
          {
            events,
            matchId,
            update: () => {
              void update.current();
            },
            connected: (active) => {
              if (active) activeTopics.add(name);
              else activeTopics.delete(name);
              setConnected(activeTopics.size === topics.length);
            },
          },
          refreshUser,
        ),
      );
      return () => {
        for (const unsubscribe of release) unsubscribe();
        setConnected(false);
      };
    }, [events, matchId, refreshUser, token, topicsKey]),
  );
  return connected;
}
