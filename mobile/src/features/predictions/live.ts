import { useCallback, useEffect, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { AppState } from 'react-native';
import { useAuth } from '@/features/auth/session';

interface LiveMessage {
  type?: string;
  topic?: string;
  event?: string;
}

export function liveUrl(apiUrl: string) {
  return `${apiUrl.replace(/^http/, 'ws').replace(/\/$/, '')}/ws`;
}

export function useLiveUpdates(
  topic: string | undefined,
  events: readonly string[],
  onUpdate: () => unknown,
) {
  const { token, refreshUser } = useAuth();
  const [connected, setConnected] = useState(false);
  const update = useRef(onUpdate);
  useEffect(() => {
    update.current = onUpdate;
  }, [onUpdate]);

  useFocusEffect(
    useCallback(() => {
      const apiUrl = process.env.EXPO_PUBLIC_API_URL;
      if (!apiUrl || !token || !topic) return;
      let active = true;
      let foreground = AppState.currentState !== 'background';
      let retries = 0;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let socket: WebSocket | undefined;

      function disconnect() {
        clearTimeout(timer);
        timer = undefined;
        const previous = socket;
        socket = undefined;
        previous?.close();
        setConnected(false);
      }

      function retry() {
        if (!active || !foreground || timer) return;
        const delay = Math.min(1000 * 2 ** retries++, 30_000);
        timer = setTimeout(() => {
          timer = undefined;
          connect();
        }, delay);
      }

      function connect() {
        if (!active || !foreground || socket || !apiUrl) return;
        let connection: WebSocket;
        try {
          connection = new WebSocket(liveUrl(apiUrl));
        } catch {
          retry();
          return;
        }
        socket = connection;
        connection.onopen = () => {
          if (socket === connection)
            connection.send(JSON.stringify({ type: 'auth', token }));
        };
        connection.onmessage = ({ data }) => {
          if (socket !== connection || typeof data !== 'string') return;
          let message: LiveMessage | null;
          try {
            message = JSON.parse(data);
          } catch {
            return;
          }
          if (message?.type === 'ready') {
            connection.send(JSON.stringify({ type: 'subscribe', topic }));
          }
          if (message?.type === 'subscribed' && message.topic === topic) {
            retries = 0;
            setConnected(true);
            void update.current();
          }
          if (
            message?.type === 'resync' ||
            (message?.type === 'event' &&
              message.topic === topic &&
              message.event &&
              events.includes(message.event))
          ) {
            void update.current();
          }
        };
        connection.onclose = ({ code }) => {
          if (socket !== connection) return;
          socket = undefined;
          setConnected(false);
          if (code === 4001) {
            void refreshUser()
              .catch(() => undefined)
              .finally(retry);
          } else {
            retry();
          }
        };
        connection.onerror = () => {
          if (socket === connection) connection.close();
        };
      }

      const subscription = AppState.addEventListener('change', (state) => {
        foreground = state === 'active';
        if (foreground) connect();
        else disconnect();
      });
      connect();
      return () => {
        active = false;
        subscription.remove();
        disconnect();
      };
    }, [events, refreshUser, token, topic]),
  );

  return connected;
}
