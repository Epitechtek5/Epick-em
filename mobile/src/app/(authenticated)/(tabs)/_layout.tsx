import { router, Tabs } from 'expo-router';
import { View } from 'react-native';
import ArrowLeft01Icon from '@hugeicons/core-free-icons/ArrowLeft01Icon';
import Calendar03Icon from '@hugeicons/core-free-icons/Calendar03Icon';
import HelpCircleIcon from '@hugeicons/core-free-icons/HelpCircleIcon';
import Home01Icon from '@hugeicons/core-free-icons/Home01Icon';
import Mail01Icon from '@hugeicons/core-free-icons/Mail01Icon';
import Target02Icon from '@hugeicons/core-free-icons/Target02Icon';
import TrophyIcon from '@hugeicons/core-free-icons/TrophyIcon';
import UserCircleIcon from '@hugeicons/core-free-icons/UserCircleIcon';
import { useTheme } from '@react-navigation/native';
import { PlatformPressable } from 'expo-router/react-navigation';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { TabIcon } from '@/components/ui/tab-icon';
import { TourAnchor } from '@/features/guide/Tour';
import { Text } from '@/components/ui/text';
import { useInvitationActivity } from '@/features/invitations/activity';
import { useTranslation } from '@/i18n';
import { colors as themeColors } from '@/theme/colors';

const tabs = [
  ['home', 'navigation.home', Home01Icon],
  ['matches', 'navigation.matches', Calendar03Icon],
  ['tournaments', 'tournaments.title', TrophyIcon],
  ['picks', 'navigation.picks', Target02Icon],
  ['profile', 'navigation.profile', UserCircleIcon],
] as const;

export default function TabsLayout() {
  const { t } = useTranslation();
  const { count } = useInvitationActivity();
  const { colors, dark } = useTheme();
  const palette = dark ? themeColors.dark : themeColors.light;
  return (
    <Tabs
      backBehavior="history"
      screenOptions={{
        animation: 'none',
        headerShadowVisible: false,
        tabBarHideOnKeyboard: true,
        tabBarActiveTintColor: palette.primary,
        tabBarInactiveTintColor: palette['muted-foreground'],
        tabBarLabelStyle: { fontSize: 11, fontWeight: '600' },
        tabBarItemStyle: { minHeight: 48 },
        tabBarStyle: {
          backgroundColor: colors.card,
          borderTopColor: colors.border,
        },
        headerStyle: { backgroundColor: colors.card },
        headerTintColor: colors.text,
        sceneStyle: { backgroundColor: colors.background },
        headerRight: () => (
          <View className="mr-3 flex-row">
            <TourAnchor name="help">
              <Button
                size="icon"
                className="h-12 w-12"
                variant="ghost"
                accessibilityLabel={t('navigation.help')}
                onPress={() => router.push('/help')}
              >
                <Icon icon={HelpCircleIcon} />
              </Button>
            </TourAnchor>
            <Button
              size="icon"
              className="h-12 w-12"
              variant="ghost"
              accessibilityLabel={t('invitations.badgeLabel', { count })}
              onPress={() => router.push('/(authenticated)/invitations')}
            >
              <Icon icon={Mail01Icon} tone="primary" />
              {count > 0 && (
                <View className="absolute right-0 top-0 rounded-full bg-primary px-1.5">
                  <Text className="text-xs font-bold text-primary-foreground">
                    {count > 99 ? '99+' : count}
                  </Text>
                </View>
              )}
            </Button>
          </View>
        ),
      }}
    >
      {tabs.map(([name, label, icon]) => (
        <Tabs.Screen
          key={name}
          name={name}
          options={{
            title: t(label),
            tabBarAccessibilityLabel: t(label),
            ...(name === 'matches' && {
              tabBarButton: (props) => (
                <TourAnchor name="calendar" tabButton>
                  <PlatformPressable {...props} />
                </TourAnchor>
              ),
            }),
            tabBarIcon: ({ focused, size }) => (
              <TabIcon
                icon={icon}
                focused={focused}
                size={size}
                testID={name + '-tab-icon'}
              />
            ),
          }}
        />
      ))}
      {(['games', 'teams', 'invitations', 'users'] as const).map((name) => (
        <Tabs.Screen
          key={name}
          name={name}
          options={{
            title: t(name + '.title'),
            tabBarButton: () => null,
            tabBarItemStyle: { display: 'none' },
            headerLeft: () => (
              <Button
                accessibilityLabel={t('common.back')}
                size="icon"
                variant="ghost"
                onPress={() =>
                  router.canGoBack()
                    ? router.back()
                    : router.navigate('/(authenticated)/(tabs)/home')
                }
              >
                <Icon icon={ArrowLeft01Icon} />
              </Button>
            ),
          }}
        />
      ))}
    </Tabs>
  );
}
