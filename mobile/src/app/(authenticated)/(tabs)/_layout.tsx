import { router, Tabs } from 'expo-router';
import { Image, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import ArrowLeft01Icon from '@hugeicons/core-free-icons/ArrowLeft01Icon';
import SwordsIcon from '@hugeicons/core-free-icons/SwordsIcon';
import HelpCircleIcon from '@hugeicons/core-free-icons/HelpCircleIcon';
import Home01Icon from '@hugeicons/core-free-icons/Home01Icon';
import Mail01Icon from '@hugeicons/core-free-icons/Mail01Icon';
import CrosshairIcon from '@hugeicons/core-free-icons/CrosshairIcon';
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
  ['matches', 'navigation.matches', SwordsIcon],
  ['tournaments', 'tournaments.title', TrophyIcon],
  ['picks', 'navigation.picks', CrosshairIcon],
  ['profile', 'navigation.profile', UserCircleIcon],
] as const;

function BrandTitle() {
  const { t } = useTranslation();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Epick’em · ${t('navigation.home')}`}
      onPress={() => router.navigate('/(authenticated)/(tabs)/home')}
      className="min-h-12 flex-row items-center gap-[7px]"
    >
      <Image
        accessible={false}
        source={require('../../../components/assets/Epickem-logo.png')}
        style={{ width: 36, height: 36 }}
        resizeMode="contain"
      />
      <Text
        style={{
          fontSize: 19,
          lineHeight: 25,
          fontWeight: '900',
          letterSpacing: -1.1,
        }}
      >
        Epick’em
      </Text>
    </Pressable>
  );
}

export default function TabsLayout() {
  const { t } = useTranslation();
  const { count } = useInvitationActivity();
  const { dark } = useTheme();
  const insets = useSafeAreaInsets();
  const palette = dark ? themeColors.dark : themeColors.light;
  return (
    <Tabs
      backBehavior="history"
      screenOptions={{
        animation: 'none',
        headerShadowVisible: false,
        tabBarHideOnKeyboard: true,
        tabBarActiveTintColor: palette['primary-text'],
        tabBarInactiveTintColor: palette['muted-foreground'],
        tabBarLabelStyle: { fontSize: 11, fontWeight: '600' },
        tabBarLabelPosition: 'below-icon',
        tabBarItemStyle: { minHeight: 48 },
        tabBarStyle: {
          height: 54 + insets.bottom,
          paddingTop: 4,
          paddingHorizontal: 5,
          backgroundColor: palette.card,
          borderTopColor: palette.border,
        },
        headerStyle: {
          backgroundColor: palette.background,
          height: 58 + insets.top,
        },
        headerTintColor: palette.foreground,
        sceneStyle: { backgroundColor: palette.background },
        headerRight: () => (
          <View className="mr-[14px] flex-row">
            <TourAnchor name="help">
              <Button
                size="icon"
                className="h-12 w-12"
                variant="ghost"
                accessibilityLabel={t('navigation.help')}
                onPress={() => router.push('/help')}
              >
                <Icon icon={HelpCircleIcon} size={17} />
              </Button>
            </TourAnchor>
            <Button
              size="icon"
              className="h-12 w-12"
              variant="ghost"
              accessibilityLabel={t('invitations.badgeLabel', { count })}
              onPress={() => router.push('/(authenticated)/invitations')}
            >
              <Icon icon={Mail01Icon} size={18} />
              {count > 0 && (
                <View
                  pointerEvents="none"
                  className="absolute right-0.5 top-1 min-w-4 items-center rounded-full bg-primary px-1"
                >
                  <Text className="text-[10px] font-bold leading-4 text-primary-foreground">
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
            ...((name === 'home' || name === 'matches') && {
              headerTitle: BrandTitle,
              headerTitleAlign: 'left' as const,
              headerTitleContainerStyle: { marginLeft: 18 },
            }),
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
