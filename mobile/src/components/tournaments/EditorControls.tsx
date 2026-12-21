import type { ReactNode } from 'react';
import { View, Pressable, Image } from 'react-native';
import type { IconSvgElement } from '@hugeicons/react-native';
import {
  ArrowDown01Icon,
  ArrowUp01Icon,
  ArrowRight01Icon,
  Calendar03Icon,
  Clock01Icon,
  Delete02Icon,
} from '@hugeicons/core-free-icons';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { useTranslation } from '@/i18n';
import { TournamentBanner, TournamentArt } from './TournamentBanner';
import { TournamentDateField } from './date-field';
import { formatTournamentDate } from '@/features/tournaments/presentation';
import type { TournamentStatus } from '@/features/tournaments/types';

export function EditorPreview({
  name,
  game,
  uri,
  status,
  onRemove,
}: {
  name: string;
  game?: string;
  uri?: string | null;
  status: TournamentStatus;
  onRemove?: () => void;
}) {
  const { t } = useTranslation();
  return (
    <TournamentBanner status={status}>
      <View className="flex-row items-center gap-3">
        <View className="flex-1 gap-1">
          <View className="self-start rounded-full border border-white/30 bg-black/25 px-3 py-1">
            <Text className="text-xs font-semibold text-white">
              {t('tournaments.status.' + status)}
            </Text>
          </View>
          <Text numberOfLines={2} className="text-2xl font-bold text-white">
            {name.trim() || t('tournaments.editor.untitled')}
          </Text>
          <Text numberOfLines={1} className="text-sm text-white">
            {game || t('teams.selectGame')}
          </Text>
        </View>
        {uri ? (
          <Image
            source={{ uri }}
            accessibilityLabel={t('pictures.preview')}
            className="h-20 w-20 rounded-2xl"
          />
        ) : (
          <TournamentArt status={status} compact />
        )}
        {onRemove ? (
          <Pressable
            onPress={onRemove}
            accessibilityRole="button"
            accessibilityLabel={t('pictures.remove')}
            hitSlop={9}
            className="absolute -right-2 -top-2 rounded-full bg-card p-1.5"
          >
            <Icon icon={Delete02Icon} size={16} tone="destructive" />
          </Pressable>
        ) : null}
      </View>
    </TournamentBanner>
  );
}

export function EditorCard({
  children,
  icon,
  label,
}: {
  children: ReactNode;
  icon?: IconSvgElement;
  label?: string;
}) {
  return (
    <View className="gap-2 rounded-[18px] border border-border bg-card px-4 py-3">
      {label ? (
        <View className="flex-row items-center gap-2 py-1">
          {icon ? <Icon icon={icon} tone="primary" /> : null}
          <Text
            className="flex-1 text-lg font-semibold"
            accessibilityRole="header"
          >
            {label}
          </Text>
        </View>
      ) : null}
      {children}
    </View>
  );
}

export function EditorRow({
  icon,
  label,
  summary,
  expanded,
  onPress,
  children,
}: {
  icon: IconSvgElement;
  label: string;
  summary?: string;
  expanded?: boolean;
  onPress: () => void;
  children?: ReactNode;
}) {
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={onPress}
        className="min-h-12 flex-row items-center gap-2 py-2"
      >
        <Icon icon={icon} tone="primary" />
        <Text className="flex-1 font-semibold">{label}</Text>
        {summary ? (
          <Text className="max-w-[55%] text-right text-sm text-muted-foreground">
            {summary}
          </Text>
        ) : null}
        <Icon
          icon={
            expanded === undefined
              ? ArrowRight01Icon
              : expanded
                ? ArrowUp01Icon
                : ArrowDown01Icon
          }
          size={16}
        />
      </Pressable>
      {expanded ? <View className="gap-3 pb-2">{children}</View> : null}
    </View>
  );
}

export function ScheduleField({
  label,
  value,
  onChange,
  optional,
  disabled,
  clock,
}: {
  label: string;
  value: string | null;
  onChange: (value: string | null) => void;
  optional?: boolean;
  disabled?: boolean;
  clock?: boolean;
}) {
  const { t, i18n } = useTranslation();
  return (
    <TournamentDateField
      label={label}
      value={value}
      onChange={onChange}
      optional={optional}
      disabled={disabled}
      renderTrigger={
        disabled
          ? undefined
          : (open) => (
              <EditorRow
                icon={clock ? Clock01Icon : Calendar03Icon}
                label={label}
                summary={
                  value
                    ? formatTournamentDate(value, i18n.language)
                    : t(
                        optional
                          ? 'tournaments.editor.optional'
                          : 'tournaments.editor.choose',
                      )
                }
                onPress={open}
              />
            )
      }
    />
  );
}
