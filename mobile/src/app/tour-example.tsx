import { View } from 'react-native';
import { router } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { TourAnchor } from '@/features/guide/Tour';
import { useGuideCopy } from '@/features/guide/content';
import { Button } from '@/components/ui/button';
import { Text } from '@/components/ui/text';

export default function TourExampleScreen() {
  const copy = useGuideCopy();
  return (
    <SafeAreaView className="flex-1 gap-5 bg-background p-5">
      <View className="flex-row items-center justify-between">
        <Button variant="ghost" onPress={() => router.back()}>
          <Text>{copy.back}</Text>
        </Button>
        <TourAnchor name="help">
          <Button
            accessibilityLabel={copy.help}
            variant="outline"
            onPress={() => router.push('/help')}
          >
            <Text>?</Text>
          </Button>
        </TourAnchor>
      </View>
      <Text className="font-bold text-primary-text">{copy.example}</Text>
      <Text accessibilityRole="header" className="text-2xl font-bold">
        {copy.demo}
      </Text>
      <Text>{copy.demoText}</Text>
      <Text>{copy.demoBody}</Text>
    </SafeAreaView>
  );
}
