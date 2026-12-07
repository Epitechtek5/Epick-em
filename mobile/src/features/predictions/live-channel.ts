import { isApiAvailable, reportUnavailable } from '@/lib/api-availability';
import { AppState } from 'react-native';
import { invalidateQueries } from '@/lib/api';

export function liveUrl(apiUrl: string) {
  return `${apiUrl.replace(/^http/, 'ws').replace(/\/$/, '')}/ws`;
}

interface Subscriber {
  events: readonly string[];
  matchId?: string;
  connected: (active: boolean) => void;
  update: () => void;
}

interface Message {
  type?: string;
  topic?: string;
  event?: string;
  data?: { match_id?: string };
}

function invalidateTopic(topic: string) {
  if (topic.startsWith('tournament:')) {
    invalidateQueries('/tournaments/' + topic.slice('tournament:'.length));
    invalidateQueries('/agenda');
    invalidateQueries('/predictions');
  }
  invalidateQueries('/leaderboard');
}

class LiveChannel {
  private socket?: WebSocket;
  private retryTimer?: ReturnType<typeof setTimeout>;
  private fallbackTimer: ReturnType<typeof setInterval>;
  private retries = 0;
  private ready = false;
  private readonly recovering = new Set<string>();
  private foreground =
    AppState.currentState !== 'background' &&
    AppState.currentState !== 'inactive';
  private readonly acknowledged = new Set<string>();
  private readonly topics = new Map<string, Set<Subscriber>>();
  private readonly pending = new Map<string, Set<Subscriber>>();
  private readonly stateListener;

  constructor(
    private url: string,
    private token: string,
    private refresh: () => Promise<void>,
  ) {
    this.stateListener = AppState.addEventListener('change', (state) => {
      this.foreground = state === 'active';
      if (this.foreground) this.connect();
      else this.disconnect();
    });
    this.fallbackTimer = setInterval(() => {
      if (!this.foreground) return;
      for (const topic of this.topics.keys()) {
        if (!this.acknowledged.has(topic) || !isApiAvailable())
          this.schedule(topic);
      }
    }, 15_000);
  }

  add(topic: string, listener: Subscriber) {
    const listeners = this.topics.get(topic) ?? new Set();
    if (!listeners.size && this.ready) this.send('subscribe', topic);
    listeners.add(listener);
    this.topics.set(topic, listeners);
    listener.connected(this.acknowledged.has(topic));
    this.connect();
  }

  remove(topic: string, listener: Subscriber) {
    const listeners = this.topics.get(topic)!;
    listeners.delete(listener);
    this.pending.get(topic)?.delete(listener);
    if (!listeners.size) {
      this.topics.delete(topic);
      this.acknowledged.delete(topic);
      this.recovering.delete(topic);
      if (this.ready) this.send('unsubscribe', topic);
    }
    if (this.topics.size) return false;
    this.disconnect();
    this.stateListener.remove();
    clearInterval(this.fallbackTimer);
    return true;
  }

  private send(type: string, topic: string) {
    this.socket?.send(JSON.stringify({ type, topic }));
  }

  private schedule(topic: string, message?: Message) {
    const listeners = this.topics.get(topic);
    if (!listeners) return;
    let pending = this.pending.get(topic);
    if (!pending) {
      pending = new Set();
      this.pending.set(topic, pending);
      queueMicrotask(() => {
        const batch = this.pending.get(topic);
        this.pending.delete(topic);
        if (!batch?.size || !this.foreground) return;
        invalidateTopic(topic);
        for (const listener of batch) listener.update();
      });
    }
    for (const listener of listeners) {
      if (message?.event && !listener.events.includes(message.event)) continue;
      if (
        message?.data?.match_id &&
        listener.matchId &&
        listener.matchId !== message.data.match_id
      )
        continue;
      pending.add(listener);
    }
  }

  private disconnected() {
    this.ready = false;
    for (const name of this.topics.keys()) this.recovering.add(name);
    this.acknowledged.clear();
    for (const listeners of this.topics.values()) {
      for (const listener of listeners) listener.connected(false);
    }
  }

  private disconnect() {
    clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    const previous = this.socket;
    this.socket = undefined;
    previous?.close();
    this.disconnected();
  }

  private retry = () => {
    if (!this.foreground || !this.topics.size || this.retryTimer) return;
    this.retryTimer = setTimeout(
      () => {
        this.retryTimer = undefined;
        this.connect();
      },
      Math.min(1_000 * 2 ** this.retries++, 30_000),
    );
  };

  private connect() {
    if (!this.foreground || !this.topics.size || this.socket || this.retryTimer)
      return;
    let socket: WebSocket;
    try {
      socket = new WebSocket(this.url);
    } catch {
      this.retry();
      return;
    }
    this.socket = socket;
    socket.onopen = () => {
      if (this.socket === socket)
        socket.send(JSON.stringify({ type: 'auth', token: this.token }));
    };
    socket.onmessage = ({ data }) => {
      if (this.socket !== socket || typeof data !== 'string') return;
      let message: Message | null;
      try {
        message = JSON.parse(data);
      } catch {
        return;
      }
      if (message?.type === 'ready') {
        this.ready = true;
        for (const topic of this.topics.keys()) this.send('subscribe', topic);
      } else if (
        message?.type === 'subscribed' &&
        message.topic &&
        this.topics.has(message.topic)
      ) {
        const topic = message.topic;
        if (this.acknowledged.has(topic)) return;
        this.acknowledged.add(topic);
        this.retries = 0;
        for (const listener of this.topics.get(topic)!)
          listener.connected(true);
        if (this.recovering.delete(topic)) this.schedule(topic);
      } else if (message?.type === 'event' && message.topic && message.event) {
        this.schedule(message.topic, message);
      } else if (message?.type === 'resync' || message?.type === 'error') {
        for (const topic of this.topics.keys()) this.schedule(topic);
      }
    };
    socket.onclose = ({ code }) => {
      if (this.socket !== socket) return;
      this.socket = undefined;
      // Probe the API immediately when an established live feed drops. HTTP
      // remains authoritative on networks that only block WebSockets.
      if (code !== 4001 && this.acknowledged.size) {
        reportUnavailable();
        for (const topic of this.topics.keys()) this.schedule(topic);
      }
      this.disconnected();
      if (code === 4001) {
        invalidateQueries('/me');
        void this.refresh()
          .catch(() => undefined)
          .finally(this.retry);
      } else this.retry();
    };
    socket.onerror = () => {
      if (this.socket === socket) socket.close();
    };
  }
}

const channels = new Map<string, LiveChannel>();

export function subscribeLive(
  url: string,
  token: string,
  topic: string,
  listener: Subscriber,
  refresh: () => Promise<void>,
) {
  const key = url + '\n' + token;
  const channel = channels.get(key) ?? new LiveChannel(url, token, refresh);
  channels.set(key, channel);
  channel.add(topic, listener);
  return () => {
    if (channel.remove(topic, listener)) channels.delete(key);
  };
}
