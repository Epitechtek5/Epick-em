import Notification01Icon from '@hugeicons/core-free-icons/Notification01Icon';
import { View } from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from '@/i18n';
import { useInvitationActivity } from '@/features/invitations/activity';
import { Button } from './ui/button';
import { Icon } from './ui/icon';
import { Text } from './ui/text';

export function ActivityBell() {
  const { count } = useInvitationActivity();
  const { t } = useTranslation();
  return (
    <Button
      size="icon"
      className="h-12 w-12"
      variant="ghost"
      accessibilityLabel={t('activity.badge', { count })}
      onPress={() => router.navigate('/(authenticated)/activity')}
    >
      <Icon icon={Notification01Icon} tone="foreground" size={21} />
      {count > 0 && (
        <View
          pointerEvents="none"
          className="absolute right-0.5 top-1 min-w-4 items-center rounded-full bg-red-600 px-1"
        >
          <Text className="text-[10px] font-bold leading-4 text-white">
            {count > 99 ? '99+' : count}
          </Text>
        </View>
      )}
    </Button>
  );
}
