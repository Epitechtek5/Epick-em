import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type PropsWithChildren,
} from 'react';
import { AppState, View } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Cancel01Icon from '@hugeicons/core-free-icons/Cancel01Icon';
import Notification01Icon from '@hugeicons/core-free-icons/Notification01Icon';
import Mail01Icon from '@hugeicons/core-free-icons/Mail01Icon';
import { Button } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { Icon } from '@/components/ui/icon';
import { invalidateQueries } from '@/lib/api';
import { useAuth } from '@/features/auth/session';
import { useTranslation } from '@/i18n';
import {
  alertSnapshot,
  readAlerts,
  alertTarget,
  type AlertItem,
} from '@/features/notifications/inbox';
import { listInvitations, type Invitation } from './api';

interface Activity {
  alerts: AlertItem[];
  invitations: Invitation[];
  unread: number;
  failed: boolean;
  loaded: boolean;
  banner: AlertItem | null;
  read: (item?: AlertItem) => Promise<boolean>;
  count: number;
  responses: number;
  notice: {
    id: string;
    message: string;
    direction: 'incoming' | 'outgoing';
  } | null;
  refresh: () => Promise<void>;
  acknowledge: () => void;
  dismiss: () => void;
}
const emptyActivity: Activity = {
  alerts: [],
  invitations: [],
  unread: 0,
  failed: false,
  loaded: false,
  banner: null,
  read: async () => false,
  count: 0,
  responses: 0,
  notice: null,
  refresh: async () => {},
  acknowledge: () => {},
  dismiss: () => {},
};
const Context = createContext<Activity>(emptyActivity);
export const useInvitationActivity = () => useContext(Context);

export function InvitationActivityProvider({ children }: PropsWithChildren) {
  const { user } = useAuth();
  const [activity, setActivity] = useState<{
    accountId: string;
    value: Activity;
  } | null>(null);
  return (
    <Context.Provider
      value={
        user && activity?.accountId === user.id ? activity.value : emptyActivity
      }
    >
      {/* Reset account activity without remounting navigation or OAuth callbacks. */}
      {user ? (
        <AccountActivity
          key={user.id}
          accountId={user.id}
          onChange={setActivity}
        />
      ) : null}
      {children}
    </Context.Provider>
  );
}

function AccountActivity({
  accountId,
  onChange,
}: {
  accountId: string;
  onChange: (activity: { accountId: string; value: Activity }) => void;
}) {
  const { token } = useAuth();
  const [count, setCount] = useState(0);
  const [snapshot, setSnapshot] = useState<{
    items: AlertItem[];
    total: number;
  } | null>(null);
  const [failed, setFailed] = useState(false);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [banner, setBanner] = useState<AlertItem | null>(null);
  const latestAlert = useRef<string | null>(null);
  const revision = useRef(0);
  const mounted = useRef(false);
  const reading = useRef(false);
  const [responses, setResponses] = useState(0);
  const [notice, setNotice] = useState<Activity['notice']>(null);
  const readThrough = useRef(0);
  const latestStamp = useRef(0);
  const pendingCount = useRef(0);
  const dismissed = useRef('');
  const refreshRef = useRef<() => Promise<void>>(async () => {});
  const storageKey = `epickem.invitation-activity.${accountId}`;
  const refresh = useCallback(() => refreshRef.current(), []);
  const acknowledge = useCallback(() => {
    readThrough.current = latestStamp.current;
    setResponses(0);
    setInvitations((items) => items.filter((i) => i.inviter_id !== accountId));
    setCount(pendingCount.current);
    setNotice(null);
    void SecureStore.setItemAsync(
      storageKey,
      String(readThrough.current),
    ).catch(() => undefined);
  }, [accountId, storageKey]);
  const dismiss = useCallback(() => {
    setNotice(null);
    setBanner(null);
  }, []);
  const read = useCallback(
    async (item?: AlertItem) => {
      if (!token || !mounted.current || reading.current) return false;
      if (item?.read_at) return true;
      try {
        reading.current = true;
        await readAlerts(token, item?.id);
        if (!mounted.current) return false;
        revision.current++;
        setBanner((current) =>
          !item || current?.id === item.id ? null : current,
        );
        const now = new Date().toISOString();
        setSnapshot(
          (previous) =>
            previous && {
              total: item ? Math.max(0, previous.total - 1) : 0,
              items: previous.items.map((row) =>
                !row.read_at && (!item || row.id === item.id)
                  ? { ...row, read_at: now }
                  : row,
              ),
            },
        );
        void refresh();
        return true;
      } catch {
        return false;
      } finally {
        reading.current = false;
      }
    },
    [token, refresh],
  );

  useEffect(() => {
    mounted.current = true;
    let active = true;
    async function syncAlerts() {
      if (!token) return;
      const request = ++revision.current;
      try {
        const next = await alertSnapshot(token);
        if (!active || request !== revision.current) return;
        setSnapshot(next);
        setFailed(false);
        const first = next.items[0];
        if (
          latestAlert.current !== null &&
          first &&
          !first.read_at &&
          first.id !== latestAlert.current
        ) {
          setBanner(first);
        } else
          setBanner(
            (current) =>
              next.items.find(
                (row) => row.id === current?.id && !row.read_at,
              ) ?? null,
          );
        latestAlert.current = first?.id ?? '';
      } catch {
        if (active && request === revision.current) setFailed(true);
      }
    }
    let loading = false;
    let ready = false;
    let queued = false;
    async function poll(force = false) {
      if (force) invalidateQueries('/invitations');
      if (loading && force) queued = true;
      if (
        !active ||
        !ready ||
        loading ||
        !token ||
        AppState.currentState === 'background' ||
        AppState.currentState === 'inactive'
      )
        return;
      loading = true;
      const alertsReady = syncAlerts();
      try {
        const incoming = await listInvitations(token, {
          direction: 'incoming',
          status: 'pending',
        });
        if (!active) return;
        const outgoing: Invitation[] = [];
        // Inspect every page: an older invitation can receive a new response.
        for (let offset = 0; active; offset += 20) {
          const page = await listInvitations(token, {
            direction: 'outgoing',
            offset,
          });
          if (!active) return;
          outgoing.push(...page.items);
          if (
            offset + page.items.length >= page.total ||
            page.items.length === 0
          )
            break;
        }
        if (!active) return;
        const replies = outgoing.filter(
          (item) =>
            (item.status === 'accepted' ||
              item.status === 'declined' ||
              (item.status === 'pending' && item.is_link && item.uses > 0)) &&
            Date.parse(item.updated_at) > readThrough.current,
        );
        const received = incoming.items.filter(
          (item) => Date.parse(item.created_at) > readThrough.current,
        );
        const all = [...received, ...replies].sort(
          (a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at),
        );
        latestStamp.current = Math.max(
          readThrough.current,
          ...incoming.items.map((item) => Date.parse(item.updated_at)),
          ...outgoing.map((item) => Date.parse(item.updated_at)),
        );
        setInvitations([...incoming.items, ...replies]);
        pendingCount.current = incoming.total;
        setResponses(replies.length);
        setCount(incoming.total + replies.length);
        const latest = all[0];
        if (latest) {
          const key = `${latest.id}:${latest.updated_at}`;
          if (key !== dismissed.current) {
            dismissed.current = key;
            const sent = latest.inviter_id === accountId;
            setNotice({
              id: latest.id,
              direction: sent ? 'outgoing' : 'incoming',
              message: sent
                ? latest.status === 'declined'
                  ? 'invitations.declinedNotice'
                  : 'invitations.acceptedNotice'
                : 'invitations.receivedNotice',
            });
          }
        } else setNotice(null);
      } catch {
        // Keep the last known count offline; retry on resume or the next interval.
      } finally {
        await alertsReady;
        loading = false;
        if (queued && active) {
          queued = false;
          void poll(true);
        }
      }
    }
    refreshRef.current = () => poll(true);
    void SecureStore.getItemAsync(storageKey)
      .catch(() => null)
      .then((stored) => {
        if (!active) return;
        const parsed = Number(stored);
        readThrough.current = Number.isFinite(parsed) ? parsed : 0;
        ready = true;
        void poll();
      });
    const timer = setInterval(() => void poll(), 60_000);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void poll(true);
    });
    const notifications = Notifications.addNotificationReceivedListener(
      () => void poll(true),
    );
    return () => {
      mounted.current = false;
      active = false;
      refreshRef.current = async () => {};
      clearInterval(timer);
      subscription.remove();
      notifications.remove();
    };
  }, [accountId, storageKey, token]);

  const unread = snapshot?.total ?? 0;
  const combined = count + unread;
  useEffect(() => {
    void Notifications.setBadgeCountAsync(combined).catch(() => undefined);
  }, [combined]);
  useEffect(
    () => () => {
      void Notifications.setBadgeCountAsync(0).catch(() => undefined);
    },
    [],
  );
  useEffect(() => {
    onChange({
      accountId,
      value: {
        count: combined,
        responses,
        notice,
        refresh,
        acknowledge,
        dismiss,
        read,
        alerts: snapshot?.items ?? [],
        invitations,
        unread,
        banner,
        failed,
        loaded: !!snapshot,
      },
    });
  }, [
    accountId,
    combined,
    responses,
    notice,
    refresh,
    acknowledge,
    dismiss,
    read,
    snapshot,
    invitations,
    unread,
    banner,
    failed,
    onChange,
  ]);
  return null;
}

export function InvitationActivityBanner() {
  const { notice, dismiss, banner, read } = useInvitationActivity();
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  if (!notice && !banner) return null;
  return (
    <View
      className="absolute right-4 left-4 flex-row items-center gap-2 rounded-xl border border-primary bg-card p-3 shadow-md"
      style={{ bottom: insets.bottom + 76 }}
      accessibilityLiveRegion="polite"
    >
      <Button
        variant="ghost"
        className="flex-1 justify-start"
        onPress={() => {
          if (banner) {
            const target = alertTarget(banner);
            void read(banner).then((ok) => {
              if (ok && target) router.push(target);
            });
            return;
          }
          if (!notice) return;
          dismiss();
          router.push({
            pathname: '/invitations/[id]',
            params: { id: notice.id },
          });
        }}
      >
        <Icon
          icon={banner ? Notification01Icon : Mail01Icon}
          tone="primary"
          size={20}
        />
        <Text className="flex-1 text-left">
          {banner
            ? t('activity.' + banner.kind.replace('.', '_')) +
              ' · ' +
              banner.payload.tournament_name
            : notice && t(notice.message)}
        </Text>
      </Button>
      <Button
        variant="ghost"
        size="icon"
        accessibilityLabel={t('invitations.dismiss')}
        onPress={dismiss}
      >
        <Icon icon={Cancel01Icon} size={18} />
      </Button>
    </View>
  );
}
