import { useState } from 'react';
import { View } from 'react-native';
import Calendar03Icon from '@hugeicons/core-free-icons/Calendar03Icon';
import ArrowLeft01Icon from '@hugeicons/core-free-icons/ArrowLeft01Icon';
import ArrowRight01Icon from '@hugeicons/core-free-icons/ArrowRight01Icon';
import { AgendaFilterButton } from './AgendaFilters';
import { TournamentDateField } from '@/components/tournaments/date-field';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { localDay } from '@/features/agenda/sections';
import { useTranslation } from '@/i18n';

export function AgendaDateFilter({
  day,
  everyDate,
  choose,
  chooseAll,
  scope,
}: {
  day: Date;
  everyDate: boolean;
  choose: (day: Date) => void;
  chooseAll: () => void;
  scope: React.ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const today = localDay(new Date());
  const tomorrow = localDay(today, 1);
  const label = everyDate
    ? t('navigation.everyDate')
    : day.getTime() === today.getTime()
      ? t('navigation.today')
      : day.getTime() === tomorrow.getTime()
        ? t('navigation.calendarView.tomorrow')
        : day.toLocaleDateString(i18n.language, {
            day: 'numeric',
            month: 'short',
            year:
              day.getFullYear() === today.getFullYear() ? undefined : 'numeric',
          });
  function select(date: Date) {
    setExpanded(false);
    choose(date);
  }
  return (
    <View className="gap-1">
      <View className="flex-row flex-wrap items-center gap-2">
        <AgendaFilterButton
          label={label}
          icon={Calendar03Icon}
          expanded={expanded}
          onPress={() => setExpanded(!expanded)}
        />
        {scope}
      </View>
      {expanded && (
        <View className="gap-1 rounded-[15px] border border-border bg-card p-2">
          <View className="flex-row flex-wrap gap-1">
            <Button size="sm" variant="ghost" onPress={() => select(today)}>
              <Text>{t('navigation.today')}</Text>
            </Button>
            <Button size="sm" variant="ghost" onPress={() => select(tomorrow)}>
              <Text>{t('navigation.calendarView.tomorrow')}</Text>
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onPress={() => {
                setExpanded(false);
                chooseAll();
              }}
            >
              <Text>{t('navigation.everyDate')}</Text>
            </Button>
          </View>
          <View className="flex-row items-center justify-between">
            <Button
              size="icon"
              variant="ghost"
              accessibilityLabel={t('navigation.prevDay')}
              onPress={() => select(localDay(day, -1))}
            >
              <Icon icon={ArrowLeft01Icon} size={18} />
            </Button>
            <TournamentDateField
              label={t('tournaments.chooseDate')}
              value={day.toISOString()}
              mode="date"
              onChange={(value) => {
                if (value) select(localDay(new Date(value)));
              }}
              renderTrigger={(open) => (
                <Button
                  variant="ghost"
                  accessibilityLabel={t('tournaments.chooseDate')}
                  onPress={open}
                >
                  <Icon icon={Calendar03Icon} size={16} tone="primary" />
                  <Text>{t('tournaments.chooseDate')}</Text>
                </Button>
              )}
            />
            <Button
              size="icon"
              variant="ghost"
              accessibilityLabel={t('navigation.nextDay')}
              onPress={() => select(localDay(day, 1))}
            >
              <Icon icon={ArrowRight01Icon} size={18} />
            </Button>
          </View>
        </View>
      )}
    </View>
  );
}
