import { useState, type ReactNode } from 'react';
import { Modal, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Text } from '@/components/ui/text';
import { useTranslation } from '@/i18n';
import { formatTournamentDate } from '@/features/tournaments/presentation';

const pad = (part: number) => String(part).padStart(2, '0');

function localDay(value: Date) {
  return [
    String(value.getFullYear()).padStart(4, '0'),
    pad(value.getMonth() + 1),
    pad(value.getDate()),
  ].join('-');
}

function localTime(value: Date) {
  return [pad(value.getHours()), pad(value.getMinutes())].join(':');
}

function parseLocal(day: string, time: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^\d{2}:\d{2}$/.test(time))
    return null;
  const value = new Date(day + 'T' + time);
  if (!Number.isFinite(value.getTime()) || value.getFullYear() < 1) return null;
  return localDay(value) === day && localTime(value) === time ? value : null;
}

function firstOfMonth(date: Date, offset = 0) {
  const result = new Date(date);
  result.setDate(1);
  result.setHours(12, 0, 0, 0);
  result.setMonth(result.getMonth() + offset);
  return result;
}

export function TournamentDateField({
  label,
  value,
  onChange,
  optional = false,
  mode = 'datetime',
  disabled = false,
  renderTrigger,
}: {
  label: string;
  value: string | null;
  onChange: (value: string | null) => void;
  optional?: boolean;
  mode?: 'date' | 'datetime';
  disabled?: boolean;
  renderTrigger?: (open: () => void) => ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState(false);
  const [day, setDay] = useState('');
  const [time, setTime] = useState('');
  const [month, setMonth] = useState(() => firstOfMonth(new Date()));
  const [invalid, setInvalid] = useState(false);
  const locale = i18n.language;
  const dateLabel = new Intl.DateTimeFormat(locale, { dateStyle: 'full' });
  const monthLabel = new Intl.DateTimeFormat(locale, {
    month: 'long',
    year: 'numeric',
  });
  const weekdayLabel = new Intl.DateTimeFormat(locale, { weekday: 'short' });
  const leading = (month.getDay() + 6) % 7;
  const last = firstOfMonth(month, 1);
  last.setDate(0);
  const cells = Array.from({ length: leading + last.getDate() }, (_, index) => {
    if (index < leading) return null;
    const date = new Date(month);
    date.setDate(index - leading + 1);
    return date;
  });

  function show() {
    if (disabled) return;
    const saved = value ? new Date(value) : new Date();
    const selected = Number.isFinite(saved.getTime()) ? saved : new Date();
    setDay(localDay(selected));
    setTime(localTime(selected));
    setMonth(firstOfMonth(selected));
    setInvalid(false);
    setOpen(true);
  }

  function changeDay(text: string) {
    setDay(text);
    setInvalid(false);
    const date = parseLocal(text, '12:00');
    if (date) setMonth(firstOfMonth(date));
  }

  function confirm() {
    // Noon keeps a date-only value on the selected local day through DST changes.
    const date = parseLocal(day, mode === 'date' ? '12:00' : time);
    if (!date) {
      setInvalid(true);
      return;
    }
    onChange(date.toISOString());
    setOpen(false);
  }

  return (
    <View className="gap-2">
      {renderTrigger ? (
        renderTrigger(show)
      ) : (
        <>
          <Text className="font-medium">{label}</Text>
          <Button
            variant="outline"
            accessibilityLabel={label}
            disabled={disabled}
            onPress={show}
          >
            <Text>
              {value
                ? formatTournamentDate(value, locale)
                : t('tournaments.chooseDate')}
            </Text>
          </Button>
        </>
      )}
      {optional && value && !disabled ? (
        <Button size="sm" variant="ghost" onPress={() => onChange(null)}>
          <Text>{t('tournaments.clearDate')}</Text>
        </Button>
      ) : null}
      {open ? (
        <Modal
          visible
          transparent
          animationType="fade"
          onRequestClose={() => setOpen(false)}
        >
          <View className="flex-1 justify-end bg-black/50">
            <ScrollView
              className="max-h-[90%] grow-0 rounded-t-xl bg-card"
              contentContainerClassName="gap-3 px-5 pt-5"
              contentContainerStyle={{ paddingBottom: insets.bottom + 20 }}
              keyboardShouldPersistTaps="handled"
              accessibilityViewIsModal
            >
              <Text className="text-lg font-semibold">{label}</Text>
              <View className="flex-row items-center justify-between">
                <Button
                  variant="outline"
                  size="icon"
                  accessibilityLabel={t('tournaments.previousMonth')}
                  disabled={month.getFullYear() === 1 && month.getMonth() === 0}
                  onPress={() => setMonth(firstOfMonth(month, -1))}
                >
                  <Text>‹</Text>
                </Button>
                <Text
                  accessibilityLiveRegion="polite"
                  className="font-semibold"
                >
                  {monthLabel.format(month)}
                </Text>
                <Button
                  variant="outline"
                  size="icon"
                  accessibilityLabel={t('tournaments.nextMonth')}
                  disabled={
                    month.getFullYear() === 9999 && month.getMonth() === 11
                  }
                  onPress={() => setMonth(firstOfMonth(month, 1))}
                >
                  <Text>›</Text>
                </Button>
              </View>
              <View className="flex-row flex-wrap">
                {Array.from({ length: 7 }, (_, index) => (
                  <View key={index} className="w-[14.285%] items-center">
                    <Text className="text-xs text-muted-foreground">
                      {weekdayLabel.format(new Date(2026, 0, 5 + index))}
                    </Text>
                  </View>
                ))}
                {cells.map((date, index) => {
                  if (!date)
                    return <View key={index} className="w-[14.285%]" />;
                  const cellDay = localDay(date);
                  const selected = cellDay === day;
                  return (
                    <Pressable
                      key={index}
                      accessibilityRole="button"
                      accessibilityLabel={dateLabel.format(date)}
                      accessibilityState={{ selected }}
                      className={
                        'min-h-12 w-[14.285%] items-center justify-center rounded-full' +
                        (selected ? ' bg-primary' : '')
                      }
                      onPress={() => changeDay(cellDay)}
                    >
                      <Text
                        className={
                          selected
                            ? 'font-semibold text-primary-foreground'
                            : undefined
                        }
                      >
                        {date.getDate()}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              <View className="flex-row gap-3">
                <View className="flex-1 gap-1">
                  <Text>YYYY-MM-DD</Text>
                  <Input
                    accessibilityLabel="YYYY-MM-DD"
                    autoCorrect={false}
                    value={day}
                    maxLength={10}
                    invalid={invalid}
                    onChangeText={changeDay}
                  />
                </View>
                {mode === 'datetime' ? (
                  <View className="flex-1 gap-1">
                    <Text>{t('tournaments.timeLabel')}</Text>
                    <Input
                      accessibilityLabel={t('tournaments.timeLabel')}
                      autoCorrect={false}
                      value={time}
                      maxLength={5}
                      invalid={invalid}
                      onChangeText={(text) => {
                        setTime(text);
                        setInvalid(false);
                      }}
                    />
                  </View>
                ) : null}
              </View>
              {invalid ? (
                <Text accessibilityRole="alert" className="text-destructive">
                  {t('tournaments.invalidTime')}
                </Text>
              ) : null}
              <View className="flex-row gap-2">
                <Button
                  className="flex-1"
                  variant="outline"
                  onPress={() => setOpen(false)}
                >
                  <Text>{t('common.cancel')}</Text>
                </Button>
                <Button className="flex-1" onPress={confirm}>
                  <Text>{t('common.confirm')}</Text>
                </Button>
              </View>
            </ScrollView>
          </View>
        </Modal>
      ) : null}
    </View>
  );
}
