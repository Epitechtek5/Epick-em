import { router } from 'expo-router';
import { View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { useGuideCopy } from '@/features/guide/content';
import { useAuth } from '@/features/auth/session';
import { useTranslation } from '@/i18n';

export function SessionRecovery() {
  const { retryRestore } = useAuth();
  const copy = useGuideCopy();
  const { t } = useTranslation();
  return (
    <SafeAreaView className="flex-1 justify-center bg-background px-5">
      <View className="gap-4 rounded-3xl border border-border bg-card p-5">
        <Text accessibilityRole="header" className="text-xl font-bold">
          {copy.restoreTitle}
        </Text>
        <Text>{copy.restoreBody}</Text>
        <Button onPress={() => void retryRestore?.()}>
          <Text>{t('common.retry')}</Text>
        </Button>
        <Button variant="outline" onPress={() => router.push('/help')}>
          <Text>{copy.help}</Text>
        </Button>
      </View>
    </SafeAreaView>
  );
}
