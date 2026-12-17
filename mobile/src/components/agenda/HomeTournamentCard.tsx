import { Picture } from '@/components/pictures/Picture';
import { Pressable, View } from 'react-native';
import { router } from 'expo-router';
import { useColorScheme } from 'nativewind';
import { HugeiconsIcon } from '@hugeicons/react-native';
import ArrowRight02Icon from '@hugeicons/core-free-icons/ArrowRight02Icon';
import TrophyIcon from '@hugeicons/core-free-icons/TrophyIcon';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import type { AgendaMatch } from '@/features/agenda/api';
import { elimination } from '@/features/matches/validation';
import { useTranslation } from '@/i18n';

export function HomeTournamentCard({ match }: { match: AgendaMatch }) {
  const { t } = useTranslation();
  const { colorScheme } = useColorScheme();
  const hasBracket =
    match.match_type === 'duel' && elimination({ format: match.step_format });
  const action = t(
    hasBracket ? 'navigation.openTree' : 'navigation.homeView.openStandings',
  );
  const phase =
    match.step_format === 'pool'
      ? t('navigation.homeView.groupStage')
      : t('steps.format.' + match.step_format);
  const detail = match.game_name + ' · ' + phase;

  return (
    <View className="mt-5 gap-2">
      <Text
        accessibilityRole="header"
        className="text-[20px] font-bold tracking-tight text-foreground"
      >
        {t('navigation.homeView.yourTournament')}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[match.tournament_name, detail, action].join(', ')}
        onPress={() =>
          router.push({
            pathname: '/(authenticated)/tournaments/[tournamentId]',
            params: {
              tournamentId: match.tournament_id,
              ...(hasBracket
                ? { section: 'tree', stepId: match.step_id }
                : { section: 'ranking' }),
            },
          })
        }
        className="gap-3 rounded-[15px] border border-border bg-card px-[15px] py-[13px] active:bg-accent"
      >
        <View className="flex-row items-center gap-2.5">
          <Picture
            kind="tournaments"
            id={match.tournament_id}
            size={37}
            fallback={
              <View className="h-[37px] w-[37px] items-center justify-center rounded-[11px] bg-[#fff0cc] dark:bg-[#3c301e]">
                <HugeiconsIcon
                  icon={TrophyIcon}
                  size={22}
                  color={colorScheme === 'dark' ? '#f5c984' : '#865c03'}
                  accessible={false}
                />
              </View>
            }
          />
          <View className="min-w-0 flex-1">
            <Text className="text-[15px] font-bold text-foreground">
              {match.tournament_name}
            </Text>
            <Text className="text-[12px] text-muted-foreground">{detail}</Text>
          </View>
        </View>
        <View className="flex-row items-center gap-1.5">
          <Text className="text-[13px] font-semibold text-primary">
            {action}
          </Text>
          <Icon icon={ArrowRight02Icon} size={15} tone="primary" />
        </View>
      </Pressable>
    </View>
  );
}
