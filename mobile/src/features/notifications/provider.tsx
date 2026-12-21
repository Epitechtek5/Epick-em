import { useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import Constants from 'expo-constants';
import { isRunningInExpoGo } from 'expo';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import { router, type Href } from 'expo-router';
import { useAuth } from '@/features/auth/session';
import { usePreferences } from '@/features/preferences/provider';
import { registerPushToken } from '@/features/preferences/api';
import { rememberPushToken, revokeCurrentPushToken } from './registration';
import { useInvitationActivity } from '@/features/invitations/activity';
import { alertTarget, findPushAlert, isInboxKind, readAlerts } from './inbox';
import { invitationTarget } from '@/features/invitations/navigation';

Notifications.setNotificationHandler({
  handleNotification: async (notification) => ({
    shouldPlaySound: true,
    shouldSetBadge: false,
    shouldShowBanner: !isInboxKind(notification.request.content.data?.kind),
    shouldShowList: true,
  }),
});

export function notificationPath(data: Record<string, unknown>): Href | null {
  const path = data.path;
  const invitation = invitationTarget(path);
  if (invitation) return invitation;
  if (
    typeof path !== 'string' ||
    !/^\/tournaments\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:\/steps\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:\/matches\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:\/workflow)?)?)?$/i.test(
      path,
    )
  ) {
    return null;
  }
  return path as Href;
}

function projectId(): string | undefined {
  return (
    Constants.easConfig?.projectId ??
    (Constants.expoConfig?.extra?.eas as { projectId?: string } | undefined)
      ?.projectId
  );
}

async function acquirePushToken(): Promise<string | null> {
  if (!Device.isDevice || (Platform.OS !== 'ios' && Platform.OS !== 'android'))
    return null;

  const id = projectId();
  if (!id) return null;

  // Android must create its channel before requesting notification permission.
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('default', {
      name: 'Epick’em',
      importance: AndroidImportance.DEFAULT,
    });
  }

  const existing = await Notifications.getPermissionsAsync();
  const permission =
    existing.status === 'undetermined'
      ? await Notifications.requestPermissionsAsync()
      : existing;
  if (permission.status !== 'granted') return null;

  return (await Notifications.getExpoPushTokenAsync({ projectId: id })).data;
}

async function registerCurrentDevice() {
  const token = await acquirePushToken();
  if (!token || (Platform.OS !== 'ios' && Platform.OS !== 'android')) return;
  await registerPushToken(token, Platform.OS);
  rememberPushToken(token);
}

export function PushNotificationsProvider() {
  const { user, initializing, token } = useAuth();
  const { refresh } = useInvitationActivity();
  const [pending, setPending] =
    useState<Notifications.NotificationResponse | null>(null);
  const { notifications, accountReady } = usePreferences();
  const accountId = user?.id;
  const lastResponseId = useRef<string | null>(null);
  const pushEnabled = Object.values(notifications).some(
    (preference) => preference.push,
  );

  useEffect(() => {
    let active = true;
    const handle = (response: Notifications.NotificationResponse) => {
      if (!active) return;
      if (lastResponseId.current === response.notification.request.identifier)
        return;
      lastResponseId.current = response.notification.request.identifier;
      const data = response.notification.request.content.data ?? {};
      if (isInboxKind(data?.kind) || initializing) {
        setPending(response);
        return;
      }
      const path = notificationPath(data);
      if (path) router.push(path);
      void Notifications.clearLastNotificationResponseAsync?.().catch(
        () => undefined,
      );
    };
    const responseSubscription =
      Notifications.addNotificationResponseReceivedListener(handle);
    void Notifications.getLastNotificationResponseAsync()
      .then((response) => {
        if (response && !lastResponseId.current) handle(response);
      })
      .catch(() => undefined);
    return () => {
      active = false;
      responseSubscription.remove();
    };
  }, [initializing]);

  useEffect(() => {
    if (!pending || initializing || !accountId || !token) return;
    let active = true;
    const data = pending.notification.request.content.data ?? {};
    async function open(access: string) {
      if (!isInboxKind(data.kind)) {
        const path = notificationPath(data);
        if (path) router.push(path);
        return;
      }
      const item = await findPushAlert(access, data, () => active);
      if (!active || !item) return;
      const target = alertTarget(item);
      if (!target) return;
      if (!item.read_at) await readAlerts(access, item.id);
      if (!active) return;
      void refresh();
      router.push(target);
    }
    void open(token)
      .catch(() => {
        if (active) router.push('/(authenticated)/activity');
      })
      .finally(() => {
        if (!active) return;
        setPending(null);
        void Notifications.clearLastNotificationResponseAsync?.().catch(
          () => undefined,
        );
      });
    return () => {
      active = false;
    };
  }, [accountId, initializing, token, pending, refresh]);

  useEffect(() => {
    if (!accountId || !accountReady) return;
    if (Platform.OS === 'android' && isRunningInExpoGo()) return;
    if (!pushEnabled) {
      void revokeCurrentPushToken().catch(() => undefined);
      return;
    }

    let active = true;
    void registerCurrentDevice().catch(() => undefined);
    const tokenSubscription = Notifications.addPushTokenListener(() => {
      if (active) void registerCurrentDevice().catch(() => undefined);
    });
    return () => {
      active = false;
      tokenSubscription.remove();
    };
  }, [accountId, accountReady, pushEnabled]);

  return null;
}
