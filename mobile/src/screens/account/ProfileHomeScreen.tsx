import { UserAvatar } from '@/components/users/user-avatar';
import type { IconSvgElement } from '@hugeicons/react-native';
import TrophyIcon from '@hugeicons/core-free-icons/TrophyIcon';
import Award01Icon from '@hugeicons/core-free-icons/Award01Icon';
import UserCircleIcon from '@hugeicons/core-free-icons/UserCircleIcon';
import Mail01Icon from '@hugeicons/core-free-icons/Mail01Icon';
import HelpCircleIcon from '@hugeicons/core-free-icons/HelpCircleIcon';
import UserGroupIcon from '@hugeicons/core-free-icons/UserGroupIcon';
import Settings01Icon from '@hugeicons/core-free-icons/Settings01Icon';
import { useTranslation } from '@/i18n';
import { MenuRow } from '@/components/ui/navigation';
import { router, type Href } from 'expo-router';
import { ScrollView, View } from 'react-native';
import { Text } from '@/components/ui/text';
import { useGuideCopy } from '@/features/guide/content';
import { useAuth } from '@/features/auth/session';
import { useInvitationActivity } from '@/features/invitations/activity';

export default function ProfileHomeScreen() {
  const { user } = useAuth();
  const { count: total, unread = 0 } = useInvitationActivity();
  const count = total - unread;
  const copy = useGuideCopy();
  const { t } = useTranslation();
  const rows: [string, Href, IconSvgElement][] = [
    [t('spectators.title'), '/(authenticated)/leaderboard', TrophyIcon],
    [t('spectators.groups'), '/(authenticated)/groups', UserGroupIcon],
    [t('spectators.awards'), '/(authenticated)/awards', Award01Icon],
    [copy.teams, '/(authenticated)/my-teams', UserGroupIcon],
    [copy.inbox, '/(authenticated)/invitations', Mail01Icon],
    [copy.account, '/(authenticated)/account', Settings01Icon],
    [copy.help, '/help', HelpCircleIcon],
  ];
  if (user?.role === 'admin')
    rows.push(
      [copy.admin, '/(authenticated)/(tabs)/users', UserCircleIcon],
      [t('games.title'), '/(authenticated)/(tabs)/games', Settings01Icon],
      [t('stats.title'), '/(authenticated)/stats', Settings01Icon],
    );
  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName="gap-5 p-5"
    >
      <View className="flex-row items-center gap-4 rounded-3xl bg-primary p-5">
        <UserAvatar
          uri={user?.picture_url}
          name={user?.username ?? ''}
          size="sm"
        />
        <Text
          accessibilityRole="header"
          className="flex-1 text-2xl font-bold text-primary-foreground"
        >
          {user?.username}
        </Text>
      </View>
      <View className="gap-2">
        {rows.map(([label, href, icon]) => (
          <MenuRow
            key={label}
            label={label}
            icon={icon}
            onPress={() => router.push(href)}
            tint={
              label === copy.inbox || icon === TrophyIcon
                ? 'amber'
                : label === copy.help
                  ? 'sky'
                  : 'violet'
            }
            detail={
              label === copy.inbox && count > 0
                ? t('invitations.badgeLabel', { count })
                : undefined
            }
          />
        ))}
      </View>
    </ScrollView>
  );
}
