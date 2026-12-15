import { Pressable, StyleSheet, View } from 'react-native';
import Svg, {
  Defs,
  Ellipse,
  LinearGradient,
  Path,
  Rect,
  Stop,
} from 'react-native-svg';
import ArrowUpRight01Icon from '@hugeicons/core-free-icons/ArrowUpRight01Icon';
import { HugeiconsIcon } from '@hugeicons/react-native';
import { ParticipantEmblem } from '@/components/agenda/ParticipantEmblem';
import { openAgendaMatch } from '@/components/agenda/AgendaMatchCard';
import { Text } from '@/components/ui/text';
import type { AgendaMatch, AgendaParticipant } from '@/features/agenda/api';
import { useTranslation } from '@/i18n';

const arcRadii = Array.from({ length: 12 }, (_, index) => 18 + index * 33);

export function ArenaBackground({
  gradient = ['#411077', '#5922a5', '#742d89'],
}: {
  gradient?: readonly [string, string, string];
}) {
  return (
    <View
      pointerEvents="none"
      style={StyleSheet.absoluteFill}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Svg
        width="100%"
        height="100%"
        viewBox="0 0 360 180"
        preserveAspectRatio="none"
      >
        <Defs>
          <LinearGradient id="arenaFill" x1="0%" y1="0%" x2="100%" y2="35%">
            <Stop offset="0" stopColor={gradient[0]} />
            <Stop offset={0.55} stopColor={gradient[1]} />
            <Stop offset="1" stopColor={gradient[2]} />
          </LinearGradient>
          <LinearGradient
            id="arenaArcs"
            gradientUnits="userSpaceOnUse"
            x1={0}
            y1={0}
            x2={360}
            y2={0}
          >
            <Stop offset="0" stopColor="#faf0ff" stopOpacity="0" />
            <Stop offset="1" stopColor="#faf0ff" stopOpacity=".082" />
          </LinearGradient>
        </Defs>
        <Rect width={360} height={180} fill="url(#arenaFill)" />
        {arcRadii.map((r) => (
          <Ellipse
            key={r}
            cx={356}
            cy={8}
            rx={r}
            ry={r * 0.68}
            stroke="url(#arenaArcs)"
            strokeWidth={1}
            fill="none"
          />
        ))}
        <Path d="M0 148 L360 48 V180 H0 Z" fill="#291355" fillOpacity=".45" />
      </Svg>
    </View>
  );
}

function HeroParticipant({ participant }: { participant?: AgendaParticipant }) {
  const { t } = useTranslation();
  const name = participant?.name || t('steps.unknownParticipant');
  return (
    <View className="min-w-0 flex-1 items-center gap-1">
      {participant ? (
        <ParticipantEmblem participant={participant} size="hero" />
      ) : (
        <View className="h-12 w-12 items-center justify-center rounded-full border border-white/40 bg-white/10">
          <Text className="text-xl font-bold text-white">?</Text>
        </View>
      )}
      <Text
        numberOfLines={2}
        className="text-center text-[15px] font-bold text-white"
      >
        {name}
      </Text>
    </View>
  );
}

export function HomeMatchHero({
  match,
  now,
}: {
  match: AgendaMatch;
  now: Date;
}) {
  const { t, i18n } = useTranslation();
  const live = match.status === 'ongoing';
  const duel = match.match_type === 'duel';
  const [left, right] = match.participants;
  const scheduledAt = match.scheduled_at && new Date(match.scheduled_at);
  const date =
    scheduledAt && Number.isFinite(scheduledAt.getTime())
      ? scheduledAt
      : undefined;
  const score =
    live && duel && left?.games_won != null && right?.games_won != null
      ? [left.games_won, right.games_won]
      : undefined;
  const status = live
    ? t('navigation.calendarView.live')
    : t('matches.status.' + match.status);
  const round =
    match.round != null
      ? t('matches.roundNumber', { round: match.round })
      : t('steps.position', { position: match.step_position });
  const time = date?.toLocaleTimeString(i18n.language, {
    hour: '2-digit',
    minute: '2-digit',
  });
  const day =
    date?.toDateString() === now.toDateString()
      ? t('navigation.homeView.today')
      : date?.toLocaleDateString(i18n.language, {
          weekday: 'short',
          day: 'numeric',
          month: 'short',
        });
  let caption = live
    ? t('steps.position', { position: match.step_position })
    : day || t('navigation.homeView.undated');
  if (live && match.current_game_number != null)
    caption = t('navigation.homeView.game', {
      number: match.current_game_number,
    });
  const names =
    match.participants
      .map((p) => p.name || t('steps.unknownParticipant'))
      .join(' · ') || t('navigation.byes');
  const label = [
    names,
    status,
    live ? score?.join(' – ') : time,
    caption,
    match.tournament_name,
    t('navigation.homeView.open'),
  ]
    .filter(Boolean)
    .join(', ');
  const open = () => openAgendaMatch(match);
  const figures = (
    <View className="max-w-[44%] items-center">
      {score ? (
        <Text
          adjustsFontSizeToFit
          numberOfLines={1}
          className="text-[40px] font-extrabold tracking-tighter text-white"
          style={{ fontVariant: ['tabular-nums'] }}
        >
          {score[0]}
          <Text className="text-[36px] font-medium text-[#d9bce9]"> : </Text>
          {score[1]}
        </Text>
      ) : (
        <Text
          adjustsFontSizeToFit
          numberOfLines={1}
          className="text-[32px] font-extrabold tracking-tight text-white"
        >
          {live ? (duel ? 'VS' : t('steps.matchType.ffa')) : time || '—'}
        </Text>
      )}
      <Text className="text-center text-[11px] font-semibold tracking-wide text-[#f2defc]">
        {caption}
      </Text>
    </View>
  );
  return (
    <View className="overflow-hidden rounded-[17px] bg-[#51178a] px-[15px] pb-[14px] pt-[13px]">
      <ArenaBackground />
      <Pressable
        onPress={open}
        accessible={false}
        importantForAccessibility="no-hide-descendants"
        accessibilityElementsHidden
      >
        <View className="flex-row items-center justify-between gap-2">
          <Text className="min-w-0 flex-1 text-[12px] font-semibold text-[#f5eaff]">
            {round}
            {duel ? ' · BO' + match.best_of : ' · ' + t('steps.matchType.ffa')}
          </Text>
          <View className="flex-row items-center gap-1.5 rounded-full border border-[#e8cfff66] bg-[#2c105969] px-2 py-0.5">
            <View className="h-1.5 w-1.5 rounded-full bg-[#dfc7ff]" />
            <Text className="text-[11px] font-bold text-white">{status}</Text>
          </View>
        </View>
        {duel ? (
          <View className="flex-row items-center gap-1.5 pb-3 pt-4">
            <HeroParticipant participant={left} />
            {figures}
            <HeroParticipant participant={right} />
          </View>
        ) : (
          <View className="gap-2 py-3">
            <View className="flex-row items-start justify-center gap-2">
              {match.participants.slice(0, 3).map((p) => (
                <HeroParticipant key={p.participant_id} participant={p} />
              ))}
              {!match.participants.length && (
                <Text className="text-center text-white">
                  {t('navigation.byes')}
                </Text>
              )}
            </View>
            <Text className="text-center text-xs font-semibold text-[#f2defc]">
              {[
                t('navigation.homeView.ffa', {
                  count: match.participants.length,
                }),
                live
                  ? caption
                  : [day, time].filter(Boolean).join(' ') || caption,
              ].join(' · ')}
            </Text>
          </View>
        )}
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={open}
        className="min-h-11 flex-row items-center justify-between gap-2 rounded-[10px] bg-[#f8f2ff] px-3 py-2 active:bg-[#e2d4f0]"
      >
        <Text className="text-[14px] font-bold text-[#391158]">
          {t('navigation.homeView.open')}
        </Text>
        <HugeiconsIcon
          icon={ArrowUpRight01Icon}
          size={18}
          color="#391158"
          accessible={false}
        />
      </Pressable>
    </View>
  );
}
