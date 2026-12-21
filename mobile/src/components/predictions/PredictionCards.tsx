import type { ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import type { IconSvgElement } from '@hugeicons/react-native';
import CheckmarkCircle02Icon from '@hugeicons/core-free-icons/CheckmarkCircle02Icon';
import Target02Icon from '@hugeicons/core-free-icons/Target02Icon';
import { ArenaBackground } from '@/components/agenda/HomeMatchHero';
import { ParticipantEmblem } from '@/components/agenda/ParticipantEmblem';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import type { PredictionParticipant } from '@/features/predictions/participant';

export type { PredictionParticipant } from '@/features/predictions/participant';

export function PredictionHero({
  eyebrow,
  title,
  detail,
  status,
  action,
  children,
}: {
  eyebrow: string;
  title: string;
  detail?: string;
  status?: string;
  action?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <View className="gap-1 overflow-hidden rounded-[17px] bg-[#51178a] p-[15px]">
      <ArenaBackground />
      <View className="flex-row flex-wrap items-center justify-between gap-2">
        <Text className="text-xs font-semibold text-[#f5eaff]">{eyebrow}</Text>
        {action}
        {status ? (
          <View className="flex-row items-center gap-1.5 rounded-full border border-white/40 bg-[#2c1059] px-2 py-1">
            <View className="h-1.5 w-1.5 rounded-full bg-[#dfc7ff]" />
            <Text className="text-xs font-bold text-white">{status}</Text>
          </View>
        ) : null}
      </View>
      <Text
        accessibilityRole="header"
        className="text-2xl font-extrabold tracking-tight text-white"
      >
        {title}
      </Text>
      {detail ? <Text className="text-sm text-[#f5eaff]">{detail}</Text> : null}
      {children}
    </View>
  );
}

export function PredictionCard({
  icon = Target02Icon,
  hero,
  scope,
  detail,
  points,
  children,
}: {
  icon?: IconSvgElement;
  hero?: ReactNode;
  scope: string;
  detail?: string;
  points?: string;
  children: ReactNode;
}) {
  return (
    <View className="overflow-hidden rounded-[15px] border border-border bg-card">
      {hero}
      <View className="flex-row flex-wrap items-center gap-2 border-b border-border bg-muted px-3 py-2">
        <View className="size-8 items-center justify-center rounded-[9px] bg-accent">
          <Icon icon={icon} size={18} tone="primary" />
        </View>
        <View className="min-w-[36%] flex-1">
          <Text className="text-xs font-bold">{scope}</Text>
          {detail ? (
            <Text variant="muted" className="text-xs">
              {detail}
            </Text>
          ) : null}
        </View>
        {points ? (
          <Text className="rounded-full bg-accent px-2 py-1 text-xs font-bold text-primary-text">
            {points}
          </Text>
        ) : null}
      </View>
      <View className="gap-2.5 p-3">{children}</View>
    </View>
  );
}

export function PredictionChoice({
  label,
  participant,
  selected,
  onPress,
  disabled,
  compact = false,
  role = 'radio',
  icon,
  accessibilityLabel,
  trailing,
}: {
  label: string;
  participant?: PredictionParticipant;
  selected: boolean;
  onPress: () => void;
  disabled?: boolean;
  compact?: boolean;
  role?: 'button' | 'radio' | 'checkbox';
  icon?: IconSvgElement;
  accessibilityLabel?: string;
  trailing?: ReactNode;
}) {
  return (
    <Pressable
      accessibilityRole={role}
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={
        role === 'button'
          ? { selected, disabled }
          : { checked: selected, disabled }
      }
      disabled={disabled}
      onPress={onPress}
      className={
        'min-h-12 flex-row items-center gap-2 rounded-[10px] border px-2.5 py-1.5 active:bg-accent ' +
        (compact ? '' : 'w-full ') +
        (selected
          ? 'border-primary bg-accent '
          : 'border-border bg-background ') +
        (disabled && !selected ? 'opacity-65' : '')
      }
    >
      {participant ? (
        <ParticipantEmblem participant={participant} size="choice" />
      ) : null}
      {icon ? (
        <View className="size-8 items-center justify-center rounded-lg bg-accent">
          <Icon icon={icon} tone="primary" size={16} />
        </View>
      ) : null}
      <Text
        className={
          'min-w-0 shrink text-sm font-semibold ' + (compact ? '' : 'flex-1')
        }
      >
        {label}
      </Text>
      {trailing}
      {selected ? (
        <Icon icon={CheckmarkCircle02Icon} size={19} tone="primary" />
      ) : (
        <View
          accessible={false}
          className="size-4 rounded-full border border-muted-foreground"
        />
      )}
    </Pressable>
  );
}

export function PredictionSaved({
  label,
  answer,
  participant,
  participants,
}: {
  label: string;
  answer: string;
  participant?: PredictionParticipant;
  participants?: readonly PredictionParticipant[];
}) {
  const identities = participants ?? (participant ? [participant] : []);
  return (
    <View className="flex-row flex-wrap items-center gap-2 rounded-lg bg-accent px-2.5 py-2">
      <Icon icon={CheckmarkCircle02Icon} size={19} tone="primary" />
      <View className="min-w-[30%] flex-1">
        <Text className="text-xs">{label}</Text>
        <Text className="text-sm font-bold">{answer}</Text>
      </View>
      {identities.length ? (
        <View className="max-w-full flex-row flex-wrap gap-1">
          {identities.map((identity) => (
            <ParticipantEmblem
              key={identity.participant_id}
              participant={identity}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}
