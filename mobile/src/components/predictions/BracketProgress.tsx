import { View } from 'react-native';
import { Text } from '@/components/ui/text';
import { useTranslation } from '@/i18n';

export function BracketProgress({
  picked,
  total,
}: {
  picked: number;
  total: number;
}) {
  const { t } = useTranslation();
  const progress = t('predictions.bracketV2.progress', { picked, total });
  return (
    <View className="mt-2 gap-1.5">
      <View className="flex-row flex-wrap justify-between gap-1">
        <Text
          className="text-xs font-bold text-white"
          accessibilityLiveRegion="polite"
        >
          {progress}
        </Text>
        <Text className="text-xs text-[#f5eaff]">
          {t(
            total > 0 && picked === total
              ? 'predictions.bracketV2.complete'
              : 'predictions.bracketV2.incomplete',
          )}
        </Text>
      </View>
      <View
        className="h-1.5 overflow-hidden rounded-full bg-white/25"
        accessible={false}
      >
        <View
          className="h-full rounded-full bg-[#dfc7ff]"
          style={{ width: total > 0 ? (picked * 100) / total + '%' : '0%' }}
        />
      </View>
    </View>
  );
}
