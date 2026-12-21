import { Pressable, View } from 'react-native';
import { router } from 'expo-router';
import ArrowRight01Icon from '@hugeicons/core-free-icons/ArrowRight01Icon';
import CrownIcon from '@hugeicons/core-free-icons/CrownIcon';
import { HugeiconsIcon } from '@hugeicons/react-native';
import { ArenaBackground } from '@/components/agenda/HomeMatchHero';
import { ParticipantEmblem } from '@/components/agenda/ParticipantEmblem';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import type { LeaderboardRow } from '@/features/predictions/api';
import { useTranslation } from '@/i18n';

export function SpectatorEmblem({
  id,
  name,
  large = false,
}: {
  id: string;
  name: string;
  large?: boolean;
}) {
  return (
    <ParticipantEmblem
      participant={{ participant_id: id, name }}
      fallbackKey={id + name}
      size={large ? 'hero' : 'choice'}
    />
  );
}

export function Podium({
  rows,
  mine,
  connected,
  title,
  tournamentId,
}: {
  rows: LeaderboardRow[];
  mine?: LeaderboardRow;
  connected: boolean;
  title: string;
  tournamentId?: string;
}) {
  const { t, i18n } = useTranslation();
  const top = rows.slice(0, 3);
  if (top.length === 3) [top[0], top[1]] = [top[1], top[0]];
  const points = (row: LeaderboardRow) =>
    t('predictions.points', {
      points: row.points.toLocaleString(i18n.language),
    });
  return (
    <View className="overflow-hidden rounded-2xl p-3.5">
      <ArenaBackground />
      <View className="flex-row items-center gap-2">
        <Text
          accessibilityRole="header"
          className="flex-1 text-sm font-semibold text-white"
        >
          {title}
        </Text>
        {connected && (
          <View className="flex-row items-center gap-1 rounded-full border border-white/40 bg-black/10 px-2 py-0.5">
            <View className="size-1.5 rounded-full bg-violet-200" />
            <Text className="text-xs text-white">{t('predictions.live')}</Text>
          </View>
        )}
      </View>
      <View className="mt-2 flex-row items-end justify-center gap-1">
        {top.map((row) => {
          const name = row.username ?? t('predictions.unknownUser');
          const winner = row.rank === 1;
          return (
            <View
              key={row.user_id}
              accessible
              accessibilityLabel={
                '#' + row.rank + ', ' + name + ', ' + points(row)
              }
              className="max-w-[50%] flex-1 items-center gap-1"
            >
              {winner && (
                <HugeiconsIcon
                  icon={CrownIcon}
                  size={25}
                  color="#ffdc88"
                  accessible={false}
                />
              )}
              <SpectatorEmblem id={row.user_id} name={name} large />
              <Text
                numberOfLines={1}
                className="max-w-full text-sm font-bold text-white"
              >
                {name}
              </Text>
              <Text className="text-center text-xs text-violet-100">
                {points(row)}
              </Text>
              <View
                className={
                  'mt-1 w-full items-center rounded-t-xl border-t-2 pt-1 ' +
                  (winner
                    ? 'h-16 border-amber-200 bg-amber-200/20'
                    : 'border-white/40 bg-white/15 ' +
                      (row.rank === 2 ? 'h-12' : 'h-10'))
                }
              >
                <Text
                  className={
                    'text-lg font-bold ' +
                    (winner ? 'text-amber-200' : 'text-white')
                  }
                >
                  {row.rank}
                </Text>
              </View>
            </View>
          );
        })}
      </View>
      <Pressable
        accessibilityRole="button"
        className="min-h-14 flex-row items-center gap-2 rounded-xl bg-[#f7f2ff] px-3 py-2"
        onPress={() =>
          router.push({
            pathname: '/(authenticated)/score-history',
            params: tournamentId ? { tournamentId } : {},
          })
        }
      >
        {mine ? (
          <>
            <Text className="font-bold text-[#391453]">#{mine.rank}</Text>
            <SpectatorEmblem id={mine.user_id} name={mine.username ?? ''} />
            <Text
              numberOfLines={2}
              className="flex-1 text-sm font-bold text-[#391453]"
            >
              {t('predictions.you', {
                name: mine.username ?? t('predictions.unknownUser'),
              })}
            </Text>
            <Text
              accessibilityLiveRegion="polite"
              className="text-sm font-bold text-[#391453]"
            >
              {points(mine)}
            </Text>
          </>
        ) : (
          <Text className="flex-1 text-sm font-semibold text-[#391453]">
            {t('spectators.unranked')}
          </Text>
        )}
        <Icon icon={ArrowRight01Icon} size={17} tone="primary" />
      </Pressable>
    </View>
  );
}
