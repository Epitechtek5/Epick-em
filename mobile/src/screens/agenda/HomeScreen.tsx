import { useCallback } from 'react';
import { Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { router } from 'expo-router';
import { useColorScheme } from 'nativewind';
import { HugeiconsIcon } from '@hugeicons/react-native';
import ArrowRight01Icon from '@hugeicons/core-free-icons/ArrowRight01Icon';
import Calendar03Icon from '@hugeicons/core-free-icons/Calendar03Icon';
import Compass01Icon from '@hugeicons/core-free-icons/Compass01Icon';
import Mail01Icon from '@hugeicons/core-free-icons/Mail01Icon';
import CrosshairIcon from '@hugeicons/core-free-icons/CrosshairIcon';
import {
  AgendaMatchCard,
  openAgendaMatch,
} from '@/components/agenda/AgendaMatchCard';
import { HomeMatchHero } from '@/components/agenda/HomeMatchHero';
import { HomeTournamentCard } from '@/components/agenda/HomeTournamentCard';
import { ScreenState } from '@/components/ui/feedback';
import { MenuRow } from '@/components/ui/navigation';
import { Text } from '@/components/ui/text';
import { useAgendaUpdates } from '@/features/agenda/live';
import { listAgenda, type AgendaMatch } from '@/features/agenda/api';
import { useAuth } from '@/features/auth/session';
import { useGameResource } from '@/features/games/use-game-resource';
import { TourLanding, useTour } from '@/features/guide/Tour';
import { useInvitationActivity } from '@/features/invitations/activity';
import { peekMyMatchPrediction } from '@/features/predictions/api';
import { useTranslation } from '@/i18n';
import { colors } from '@/theme/colors';

function HeadingLink({
  label,
  action,
  onPress,
}: {
  label: string;
  action: string;
  onPress: () => void;
}) {
  const { colorScheme } = useColorScheme();
  return (
    <View className="min-h-11 flex-row items-center justify-between gap-2">
      <Text
        accessibilityRole="header"
        className="min-w-0 flex-1 text-[20px] font-bold tracking-tight text-foreground"
      >
        {label}
      </Text>
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        className="min-h-11 max-w-[46%] flex-row items-center justify-end gap-0.5"
      >
        <Text
          numberOfLines={2}
          className="shrink text-right text-[13px] font-semibold text-primary"
        >
          {action}
        </Text>
        <HugeiconsIcon
          icon={ArrowRight01Icon}
          size={15}
          color={
            colors[colorScheme === 'dark' ? 'dark' : 'light']['primary-text']
          }
          accessible={false}
        />
      </Pressable>
    </View>
  );
}

function PredictionShortcut({ match }: { match: AgendaMatch }) {
  const { t, i18n } = useTranslation();
  const { colorScheme } = useColorScheme();
  const accent =
    colors[colorScheme === 'dark' ? 'dark' : 'light']['primary-text'];
  const { token } = useAuth();
  const saved = peekMyMatchPrediction(token, match.tournament_id, match.id);
  if (saved?.locked) return null;
  const date = match.scheduled_at && new Date(match.scheduled_at);
  let limit: string | undefined;
  if (date && Number.isFinite(date.getTime())) {
    const clock = { hour: '2-digit', minute: '2-digit' } as const;
    limit =
      date.toDateString() === new Date().toDateString()
        ? t('navigation.homeView.untilTime', {
            time: date.toLocaleTimeString(i18n.language, clock),
          })
        : t('navigation.homeView.until', {
            date: date.toLocaleString(i18n.language, {
              day: 'numeric',
              month: 'short',
              ...clock,
            }),
          });
  }
  const names = match.participants
    .map((p) => p.name || t('steps.unknownParticipant'))
    .join(' – ');
  const title = t(
    saved ? 'navigation.homeView.saved' : 'navigation.homeView.pick',
  );
  const subtitle = [names, limit].filter(Boolean).join(' · ');
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[title, subtitle].join(', ')}
      onPress={() => openAgendaMatch(match)}
      className="mt-3 min-h-14 flex-row items-center gap-3 rounded-[13px] bg-accent px-[13px] py-3 active:opacity-80"
    >
      <HugeiconsIcon
        icon={CrosshairIcon}
        size={24}
        color={accent}
        accessible={false}
      />
      <View className="min-w-0 flex-1">
        <Text className="text-[15px] font-bold text-foreground">{title}</Text>
        <Text numberOfLines={2} className="text-[12px] text-muted-foreground">
          {subtitle}
        </Text>
      </View>
      <HugeiconsIcon
        icon={ArrowRight01Icon}
        size={18}
        color={accent}
        accessible={false}
      />
    </Pressable>
  );
}

export default function HomeScreen() {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const { colorScheme } = useColorScheme();
  const palette = colors[colorScheme === 'dark' ? 'dark' : 'light'];
  const { count: total, unread = 0 } = useInvitationActivity();
  const count = total - unread;
  const tour = useTour();
  const load = useCallback(async (token: string) => {
    const from = new Date();
    from.setSeconds(0, 0);
    const [live, scheduled] = await Promise.all([
      listAgenda(token, { mine: true, status: 'ongoing', limit: 1 }),
      listAgenda(token, {
        mine: true,
        status: 'scheduled',
        from: from.toISOString(),
        limit: 3,
      }),
    ]);
    const hero = live.items[0] ?? scheduled.items[0];
    const next = scheduled.items.find((match) => match.id !== hero?.id);
    const pick = scheduled.items.find((match) => match.predictable === true);
    return { hero, next, pick, items: [...live.items, ...scheduled.items] };
  }, []);
  const resource = useGameResource(load, undefined, '/agenda');
  useAgendaUpdates(resource.data?.items ?? [], resource.reload);
  const now = new Date();
  const date = now
    .toLocaleDateString(i18n.language, {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    })
    .toLocaleUpperCase(i18n.language);
  const { hero, next, pick } = resource.data ?? {};
  const empty = Boolean(resource.data && !hero);
  const greeting = empty
    ? 'welcome'
    : now.getHours() >= 18 || now.getHours() < 5
      ? 'eveningGreeting'
      : 'dayGreeting';
  const openSchedule = () => router.navigate('/(authenticated)/(tabs)/matches');
  const openTournaments = () =>
    router.navigate('/(authenticated)/(tabs)/tournaments');
  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName="px-4 pb-6 pt-3"
      refreshControl={
        <RefreshControl
          accessibilityLabel={t('navigation.refresh')}
          refreshing={resource.refreshing}
          onRefresh={() => void resource.reload(true)}
        />
      }
    >
      <TourLanding />
      <View className="mb-3 gap-1">
        <Text className="text-[11px] font-extrabold tracking-[1.4px] text-primary">
          {date}
        </Text>
        <Text
          accessibilityRole="header"
          className="text-[32px] font-extrabold leading-[37px] tracking-[-1.4px] text-foreground"
        >
          {t('navigation.homeView.' + greeting, { name: user?.username || '' })}
        </Text>
      </View>
      {resource.error && (
        <ScreenState
          error
          message={t(resource.error)}
          onRetry={() => void resource.reload(true)}
        />
      )}
      {!resource.data && !resource.error && (
        <ScreenState loading message={t('common.loading')} />
      )}
      {hero && (
        <>
          <HeadingLink
            label={t(
              'navigation.homeView.' +
                (hero.status === 'ongoing' ? 'live' : 'scheduled'),
            )}
            action={hero.tournament_name}
            onPress={() =>
              router.push({
                pathname: '/(authenticated)/tournaments/[tournamentId]',
                params: { tournamentId: hero.tournament_id },
              })
            }
          />
          <HomeMatchHero match={hero} now={now} />
          <View className="mt-2">
            <HeadingLink
              label={t('navigation.homeView.upNext')}
              action={t('navigation.homeView.agenda')}
              onPress={openSchedule}
            />
            {next ? (
              <AgendaMatchCard match={next} />
            ) : (
              <Text className="px-1 py-2 text-[14px] text-muted-foreground">
                {t('navigation.homeView.emptyNext')}
              </Text>
            )}
          </View>
          {pick && <PredictionShortcut match={pick} />}
          <HomeTournamentCard match={hero} />
        </>
      )}
      {empty && (
        <>
          <View className="gap-2 rounded-[15px] border border-border bg-card p-4">
            <View className="h-10 w-10 items-center justify-center rounded-xl bg-accent">
              <HugeiconsIcon
                icon={Calendar03Icon}
                size={23}
                color={palette['primary-text']}
                accessible={false}
              />
            </View>
            <Text className="text-[12px] font-semibold text-primary">
              {t('navigation.homeView.myCalendar')}
            </Text>
            <Text
              accessibilityRole="header"
              className="text-[20px] font-bold text-foreground"
            >
              {t('navigation.homeView.first')}
            </Text>
            <Text className="text-[14px] leading-5 text-muted-foreground">
              {t('navigation.homeView.explain')}
            </Text>
          </View>
          <Pressable
            onPress={openTournaments}
            accessibilityRole="button"
            className="mt-3 min-h-12 items-center justify-center rounded-[12px] bg-primary px-4 py-2"
          >
            <Text className="font-bold text-primary-foreground">
              {t('navigation.discover')}
            </Text>
          </Pressable>
          <Text
            accessibilityRole="header"
            className="mb-2 mt-5 text-[20px] font-bold text-foreground"
          >
            {t('navigation.homeView.firstSteps')}
          </Text>
          <View className="gap-2">
            <MenuRow
              icon={Compass01Icon}
              label={t('navigation.homeView.tour')}
              detail={t('navigation.homeView.tourDetail')}
              onPress={tour.replay}
            />
            <MenuRow
              tint="sky"
              icon={Mail01Icon}
              label={t('invitations.title')}
              detail={
                count
                  ? t('navigation.nextActions', { count })
                  : t('navigation.homeView.invitationsDetail')
              }
              onPress={() => router.push('/(authenticated)/invitations')}
            />
          </View>
        </>
      )}
    </ScrollView>
  );
}
