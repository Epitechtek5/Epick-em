import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import * as Notifications from 'expo-notifications';
import { HugeiconsIcon } from '@hugeicons/react-native';
import ArrowRight01Icon from '@hugeicons/core-free-icons/ArrowRight01Icon';
import Mail01Icon from '@hugeicons/core-free-icons/Mail01Icon';
import Clock01Icon from '@hugeicons/core-free-icons/Clock01Icon';
import CancelCircleIcon from '@hugeicons/core-free-icons/CancelCircleIcon';
import TickDouble02Icon from '@hugeicons/core-free-icons/TickDouble02Icon';
import NotificationOff01Icon from '@hugeicons/core-free-icons/NotificationOff01Icon';
import TrophyIcon from '@hugeicons/core-free-icons/TrophyIcon';
import SparklesIcon from '@hugeicons/core-free-icons/SparklesIcon';
import { ArenaBackground } from '@/components/agenda/HomeMatchHero';
import { ParticipantEmblem } from '@/components/agenda/ParticipantEmblem';
import { Button } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { Icon } from '@/components/ui/icon';
import { useAuth } from '@/features/auth/session';
import { useInvitationActivity } from '@/features/invitations/activity';
import {
  alertTarget,
  listAlerts,
  pageSize,
  type AlertItem,
} from '@/features/notifications/inbox';
import { matchApi } from '@/features/matches/api';
import type { Match } from '@/features/matches/types';
import { useTranslation } from '@/i18n';

function useAlertMatch(item?: AlertItem) {
  const { token } = useAuth();
  const [match, setMatch] = useState<Match>();
  const { tournament_id, step_id, match_id } = item?.payload ?? {};
  useEffect(() => {
    if (
      !item ||
      !token ||
      !tournament_id ||
      !step_id ||
      !match_id ||
      !alertTarget(item)
    )
      return;
    let active = true;
    void matchApi(token, tournament_id, step_id)
      .get(match_id, true)
      .then((value) => {
        if (active) setMatch(value);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [token, tournament_id, step_id, match_id, item]);
  return match?.id === match_id ? match : undefined;
}

function Reminder({
  item,
  now,
  onPress,
}: {
  now: number;
  item: AlertItem;
  onPress: () => void;
}) {
  const { t } = useTranslation();
  const match = useAlertMatch(item);
  const { tournament_name, locks_at } = item.payload;
  const minutes = Math.ceil((Date.parse(locks_at ?? '') - now) / 60000);
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      className="gap-4 overflow-hidden rounded-3xl bg-primary p-4"
    >
      <ArenaBackground />
      <View className="flex-row items-center gap-2">
        <HugeiconsIcon icon={Clock01Icon} color="#ffdc96" size={18} />
        <Text className="font-bold text-amber-100">
          {t('activity.lock', { minutes })}
        </Text>
      </View>
      {match?.context && match.participants.length === 2 && (
        <View className="flex-row items-center justify-between">
          {match.participants
            .map(({ participant_id: id }) => {
              const identity = match.context?.identities?.[id] ?? {
                participant_id: id,
                name: match.context?.names[id] ?? '–',
              };
              return (
                <View key={id} className="flex-1 items-center gap-2">
                  <ParticipantEmblem participant={identity} size="hero" />
                  <Text
                    numberOfLines={2}
                    className="text-center font-bold text-white"
                  >
                    {identity.name}
                  </Text>
                </View>
              );
            })
            .flatMap((side, index) =>
              index
                ? [
                    <Text key="vs" className="text-xl font-black text-white">
                      VS
                    </Text>,
                    side,
                  ]
                : [side],
            )}
        </View>
      )}
      <View className="flex-row items-center gap-2">
        <Text className="flex-1 text-sm font-bold text-white">
          {tournament_name}
        </Text>
        <View className="flex-row items-center gap-1 rounded-full bg-white px-3 py-2">
          <Text className="text-sm font-bold text-violet-900">
            {t('activity.predict')}
          </Text>
          <HugeiconsIcon icon={ArrowRight01Icon} size={16} color="#411077" />
        </View>
      </View>
    </Pressable>
  );
}

function appearance(kind: string) {
  if (kind === 'invite') return [Mail01Icon, '#e1d3ff', '#642bb3'] as const;
  if (kind.endsWith('.points'))
    return [SparklesIcon, '#c7f5de', '#166344'] as const;
  if (kind.endsWith('.reminder'))
    return [Clock01Icon, '#ffebc1', '#824705'] as const;
  if (kind === 'pickem.question_cancelled' || kind === 'award.revoked')
    return [CancelCircleIcon, '#ffd9e2', '#a22249'] as const;
  return [TrophyIcon, '#e1d3ff', '#642bb3'] as const;
}

function Row({
  now,
  kind,
  title,
  detail,
  created,
  unread,
  onPress,
}: {
  now: number;
  kind: string;
  title: string;
  detail: string;
  created: string;
  unread: boolean;
  onPress: () => void;
}) {
  const { t, i18n } = useTranslation();
  const [icon, backgroundColor, color] = appearance(kind);
  const age = Math.max(1, Math.floor((now - Date.parse(created)) / 60000));
  const time =
    age < 60
      ? age + ' min'
      : age < 1440
        ? Math.floor(age / 60) + ' h'
        : new Date(created).toLocaleDateString(i18n.language, {
            day: 'numeric',
            month: 'short',
          });
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[
        t(unread ? 'activity.new' : 'activity.seen'),
        title,
        detail,
        time,
      ].join(', ')}
      onPress={onPress}
      className="flex-row items-center gap-3 rounded-2xl border border-border bg-card p-3 active:bg-accent"
    >
      <View
        style={{ backgroundColor }}
        className="size-11 items-center justify-center rounded-2xl"
      >
        <HugeiconsIcon icon={icon} size={23} color={color} />
      </View>
      <View className="flex-1 gap-1">
        <Text className="font-bold">{title}</Text>
        <Text className="text-sm text-muted-foreground">{detail}</Text>
      </View>
      <View className="items-end gap-2">
        <Text className="text-xs text-muted-foreground">{time}</Text>
        {unread ? (
          <View className="size-2.5 rounded-full bg-red-600" />
        ) : (
          <Icon icon={ArrowRight01Icon} size={15} />
        )}
      </View>
    </Pressable>
  );
}

export default function ActivityScreen() {
  const { user } = useAuth();
  return <AccountFeed key={user?.id} />;
}
function AccountFeed() {
  const { user, token } = useAuth();
  const { t, i18n } = useTranslation();
  const {
    count,
    alerts,
    unread,
    invitations,
    loaded,
    failed,
    refresh,
    read,
    dismiss,
    banner,
    notice,
    acknowledge,
  } = useInvitationActivity();
  useFocusEffect(
    useCallback(() => {
      if (banner || notice) dismiss();
    }, [banner, notice, dismiss]),
  );
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(interval);
  }, []);
  const [denied, setDenied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [older, setOlder] = useState<AlertItem[]>([]);
  const [end, setEnd] = useState(false);
  useFocusEffect(
    useCallback(() => {
      void refresh();
      void Notifications.getPermissionsAsync()
        .then((result) => setDenied(!result.granted))
        .catch(() => setDenied(true));
    }, [refresh]),
  );
  async function open(item?: AlertItem) {
    if (busy) return;
    setBusy(true);
    const ok = await read(item);
    setBusy(false);
    setError(!ok);
    if (!ok) return;
    setOlder((rows) =>
      rows.map((row) =>
        !item || row.id === item.id
          ? { ...row, read_at: new Date().toISOString() }
          : row,
      ),
    );
    if (item) {
      const target = alertTarget(item);
      if (target) router.push(target);
    }
  }
  async function more() {
    if (!token || busy) return;
    setBusy(true);
    setError(false);
    try {
      const page = await listAlerts(token, alerts.length + older.length);
      setOlder((rows) => [...rows, ...page]);
      setEnd(page.length < pageSize);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  const rows = [
    ...new Map([...older, ...alerts].map((item) => [item.id, item])).values(),
  ].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  // Resolve only the most recent result. Older results may have been corrected.
  const result = rows.find((item) => item.kind === 'match.followed_result');
  const match = useAlertMatch(result);
  const winner =
    match?.status === 'finished'
      ? match.participants.find((side) => side.result === 'win')
      : undefined;
  const winnerName = winner && match?.context?.names[winner.participant_id];
  const hero = rows.find(
    (item) =>
      item.kind === 'prediction.reminder' &&
      !item.read_at &&
      Date.parse(item.payload.locks_at ?? '') > now,
  );
  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName="gap-3 px-4 pt-4 pb-12"
    >
      <View className="flex-row items-center justify-between">
        <View className="flex-1">
          <Text className="text-xl font-black">{user?.username}</Text>
          <Text
            accessibilityLiveRegion="polite"
            className="text-sm text-muted-foreground"
          >
            {count ? t('activity.unread', { count }) : t('activity.read')}
          </Text>
        </View>
        {unread > 0 && (
          <Button variant="ghost" disabled={busy} onPress={() => void open()}>
            <Icon icon={TickDouble02Icon} tone="primary" />
            <Text className="font-bold text-primary-text">
              {t('activity.all')}
            </Text>
          </Button>
        )}
      </View>
      {denied && (
        <View className="flex-row items-center gap-2">
          <Icon icon={NotificationOff01Icon} size={16} />
          <Text className="flex-1 text-sm text-muted-foreground">
            {t('activity.denied')}
          </Text>
        </View>
      )}
      {(error || failed) && (
        <View accessibilityRole="alert">
          <Text>{t('activity.error')}</Text>
          <Button
            variant="outline"
            onPress={() => {
              setError(false);
              void refresh();
            }}
          >
            <Text>{t('common.retry')}</Text>
          </Button>
        </View>
      )}
      {((!loaded && !failed) || busy) && (
        <ActivityIndicator accessibilityLabel={t('common.loading')} />
      )}
      {hero && (
        <Reminder
          now={now}
          key={hero.id}
          item={hero}
          onPress={() => void open(hero)}
        />
      )}
      {rows
        .filter((item) => item !== hero)
        .map((item) => {
          const { payload, kind } = item;
          const label =
            item === result && winnerName
              ? t('matchGames.wonBy', { name: winnerName })
              : t('activity.' + kind.replace('.', '_'), {
                  defaultValue: t('activity.title'),
                });
          const delta =
            Number(payload.points) - Number(payload.old_points ?? 0);
          const points = kind.endsWith('.points') && Number.isFinite(delta);
          const detail = points ? [label] : [];
          if (
            item === result &&
            match?.context &&
            match.participants.length === 2
          ) {
            const names = match.participants.map(
              (side) => match.context?.names[side.participant_id],
            );
            if (names.every(Boolean)) detail.push(names.join(' – '));
          }
          detail.push(payload.tournament_name);
          if (kind === 'pickem.question_cancelled')
            detail.push(
              t('pickemV2.cancellation.' + payload.reason, {
                defaultValue: t('pickemV2.cancellation.other'),
              }),
            );
          return (
            <Row
              now={now}
              key={item.id}
              kind={kind}
              title={
                points
                  ? (delta > 0 ? '+' : '') +
                    delta.toLocaleString(i18n.language) +
                    ' pts'
                  : label
              }
              detail={detail.filter(Boolean).join(' · ')}
              created={item.created_at}
              unread={!item.read_at}
              onPress={() => void open(item)}
            />
          );
        })}
      {invitations.map((invite) => (
        <Row
          now={now}
          key={invite.id}
          kind="invite"
          title={
            invite.inviter_id === user?.id
              ? t(
                  invite.status === 'declined'
                    ? 'invitations.declinedNotice'
                    : 'invitations.acceptedNotice',
                )
              : t('activity.invitation')
          }
          detail={t('invitations.types.' + invite.type)}
          created={invite.updated_at}
          unread
          onPress={() => {
            if (invite.inviter_id === user?.id) acknowledge();
            router.push({
              pathname: '/invitations/[id]',
              params: { id: invite.id },
            });
          }}
        />
      ))}
      {!rows.length && !invitations.length && loaded && !failed && (
        <Text className="text-center text-muted-foreground">
          {t('activity.empty')}
        </Text>
      )}
      {!end && alerts.length === pageSize && (
        <Button variant="outline" disabled={busy} onPress={() => void more()}>
          <Text>{t('activity.more')}</Text>
        </Button>
      )}
      <Button
        variant="ghost"
        onPress={() => router.push('/(authenticated)/invitations')}
      >
        <Icon icon={Mail01Icon} />
        <Text>{t('invitations.title')}</Text>
      </Button>
    </ScrollView>
  );
}
