import type { IconSvgElement } from '@hugeicons/react-native';
import ArrowRight01Icon from '@hugeicons/core-free-icons/ArrowRight01Icon';
import { Pressable, ScrollView, View } from 'react-native';
import { Icon } from './icon';
import { Text } from './text';

export function MenuRow({
  icon,
  label,
  detail,
  onPress,
  tint = 'violet',
}: {
  icon: IconSvgElement;
  label: string;
  detail?: string;
  onPress: () => void;
  tint?: 'violet' | 'amber' | 'sky' | 'green';
}) {
  const tones = {
    violet: 'bg-primary/10',
    amber: 'bg-amber-100 dark:bg-amber-950',
    sky: 'bg-sky-100 dark:bg-sky-950',
    green: 'bg-emerald-100 dark:bg-emerald-950',
  };
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      className="min-h-14 flex-row items-center gap-3 rounded-2xl border border-border bg-card px-3 py-2 active:bg-accent"
    >
      <View
        className={
          'h-10 w-10 items-center justify-center rounded-xl ' + tones[tint]
        }
      >
        <Icon icon={icon} tone={tint === 'violet' ? 'primary' : 'foreground'} />
      </View>
      <View className="min-w-0 flex-1">
        <Text className="font-semibold">{label}</Text>
        {detail ? <Text variant="muted">{detail}</Text> : null}
      </View>
      <Icon icon={ArrowRight01Icon} size={18} />
    </Pressable>
  );
}

export function SegmentBar<K extends string>({
  options,
  selected,
  onSelect,
  compact = false,
}: {
  options: readonly { key: K; label: string }[];
  selected: K;
  onSelect: (key: K) => void;
  compact?: boolean;
}) {
  return (
    <View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerClassName="items-center gap-1"
      >
        {options.map(({ key, label }) => (
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: selected === key }}
            key={key}
            onPress={() => onSelect(key)}
            className={
              'min-h-12 justify-center rounded-full ' +
              (compact ? 'px-2.5 ' : 'px-3.5 ') +
              (selected === key ? 'bg-primary' : compact ? '' : 'bg-muted')
            }
          >
            <Text
              className={
                (compact ? 'text-[13px] font-semibold ' : 'font-semibold ') +
                (selected === key
                  ? 'text-primary-foreground'
                  : 'text-muted-foreground')
              }
            >
              {label}
            </Text>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}
