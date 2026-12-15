import { Pressable, View } from 'react-native';
import { router } from 'expo-router';
import HierarchySquare01Icon from '@hugeicons/core-free-icons/HierarchySquare01Icon';
import RankingIcon from '@hugeicons/core-free-icons/RankingIcon';
import Target02Icon from '@hugeicons/core-free-icons/Target02Icon';
import UserGroupIcon from '@hugeicons/core-free-icons/UserGroupIcon';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { useTranslation } from '@/i18n';

export function SpectatorLinks({
  tournamentId,
  openTree,
  inTree = false,
}: {
  tournamentId: string;
  openTree?: () => void;
  inTree?: boolean;
}) {
  const { t } = useTranslation();
  function standings(group: boolean) {
    router.push({
      pathname: '/(authenticated)/tournaments/[tournamentId]/leaderboard',
      params: group ? { tournamentId, scope: 'group' } : { tournamentId },
    });
  }
  const links = [
    ...(openTree || inTree
      ? [
          {
            icon: HierarchySquare01Icon,
            label: t('navigation.tree'),
            action: openTree,
          },
        ]
      : []),
    {
      icon: Target02Icon,
      label: t('predictions.pickem'),
      action: () =>
        router.push({
          pathname: '/(authenticated)/tournaments/[tournamentId]/pickem',
          params: { tournamentId },
        }),
    },
    {
      icon: RankingIcon,
      label: t('spectators.myRank'),
      action: () => standings(false),
    },
    {
      icon: UserGroupIcon,
      label: t('spectators.group'),
      action: () => standings(true),
    },
  ];
  return (
    <View className="flex-row gap-1">
      {links.map(({ icon, label, action }) => (
        <Pressable
          key={label}
          accessibilityRole="button"
          accessibilityState={{ selected: !action, disabled: !action }}
          disabled={!action}
          onPress={action}
          className={
            'min-h-14 flex-1 items-center justify-center gap-1 rounded-xl py-1 ' +
            (action ? 'active:bg-accent' : 'bg-primary/10')
          }
        >
          <Icon
            icon={icon}
            size={openTree ? 23 : 20}
            tone={openTree || !action ? 'primary' : 'muted-foreground'}
          />
          <Text
            className={
              'text-center text-xs font-semibold ' +
              (action ? 'text-muted-foreground' : 'text-primary')
            }
          >
            {label}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}
