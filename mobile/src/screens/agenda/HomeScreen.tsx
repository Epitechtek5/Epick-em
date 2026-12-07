import { useCallback } from 'react';
import { RefreshControl, ScrollView, View } from 'react-native';
import { router } from 'expo-router';
import Calendar03Icon from '@hugeicons/core-free-icons/Calendar03Icon';
import Mail01Icon from '@hugeicons/core-free-icons/Mail01Icon';
import Target02Icon from '@hugeicons/core-free-icons/Target02Icon';
import TrophyIcon from '@hugeicons/core-free-icons/TrophyIcon';
import { AgendaMatchCard } from '@/components/agenda/AgendaMatchCard';
import { Button } from '@/components/ui/button';
import { ScreenState } from '@/components/ui/feedback';
import { MenuRow } from '@/components/ui/navigation';
import { Text } from '@/components/ui/text';
import { useAgendaUpdates } from '@/features/agenda/live';
import { listAgenda } from '@/features/agenda/api';
import { useAuth } from '@/features/auth/session';
import { useGameResource } from '@/features/games/use-game-resource';
import { TourLanding } from '@/features/guide/Tour';
import { useInvitationActivity } from '@/features/invitations/activity';
import { useTranslation } from '@/i18n';

export default function HomeScreen() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { count } = useInvitationActivity();
  const load = useCallback(async (token: string) => {
    const minute = new Date();
    minute.setSeconds(0, 0);
    const [live, scheduled] = await Promise.all([
      listAgenda(token, { mine: true, status: 'ongoing', limit: 1 }),
      listAgenda(token, {
        mine: true,
        status: 'scheduled',
        from: minute.toISOString(),
        limit: 1,
      }),
    ]);
    return { next: live.items[0] ?? scheduled.items[0] };
  }, []);
  const resource = useGameResource(load, undefined, '/agenda');
  useAgendaUpdates(
    resource.data?.next ? [resource.data.next] : [],
    resource.reload,
  );
  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName="gap-5 px-5 py-5"
      refreshControl={
        <RefreshControl
          accessibilityLabel={t('navigation.refresh')}
          refreshing={resource.refreshing}
          onRefresh={() => void resource.reload(true)}
        />
      }
    >
      <TourLanding />
      <View className="gap-1">
        <Text className="font-semibold text-primary">Epick’em</Text>
        <Text
          accessibilityRole="header"
          className="text-3xl font-bold text-foreground"
        >
          {t('navigation.hello', { name: user?.username })}
        </Text>
      </View>
      <View className="gap-2">
        <Text accessibilityRole="header" variant="h4">
          {t('navigation.next')}
        </Text>
        {resource.data?.next ? (
          <AgendaMatchCard match={resource.data.next} featured />
        ) : resource.data && !resource.error ? (
          <View className="gap-3 rounded-2xl border border-border bg-card p-4">
            <Text>{t('navigation.emptyHome')}</Text>
            <Button
              onPress={() =>
                router.navigate('/(authenticated)/(tabs)/tournaments')
              }
            >
              <Text>{t('navigation.discover')}</Text>
            </Button>
          </View>
        ) : (
          <ScreenState
            loading={resource.loading}
            error={Boolean(resource.error)}
            message={t(resource.error || 'common.loading')}
            onRetry={() => void resource.reload(true)}
          />
        )}
      </View>
      <View className="gap-2">
        <Text accessibilityRole="header" variant="h4">
          {t('navigation.activity')}
        </Text>
        <MenuRow
          icon={Calendar03Icon}
          label={t('navigation.agenda')}
          onPress={() => router.navigate('/(authenticated)/(tabs)/matches')}
        />
        <MenuRow
          tint="amber"
          icon={Mail01Icon}
          label={t('invitations.title')}
          detail={
            count
              ? t('navigation.nextActions', { count })
              : t('navigation.noActions')
          }
          onPress={() => router.push('/(authenticated)/invitations')}
        />
        <MenuRow
          tint="green"
          icon={Target02Icon}
          label={t('navigation.myPicks')}
          onPress={() => router.navigate('/(authenticated)/(tabs)/picks')}
        />
        <MenuRow
          tint="sky"
          icon={TrophyIcon}
          label={t('navigation.discover')}
          onPress={() => router.navigate('/(authenticated)/(tabs)/tournaments')}
        />
      </View>
    </ScrollView>
  );
}
