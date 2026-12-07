import { useCallback, useMemo, useState, type ReactElement } from 'react';
import { FlatList, Pressable, RefreshControl, View } from 'react-native';
import ArrowLeft01Icon from '@hugeicons/core-free-icons/ArrowLeft01Icon';
import ArrowRight01Icon from '@hugeicons/core-free-icons/ArrowRight01Icon';
import {
  AgendaFilters,
  type AgendaSelection,
} from '@/components/agenda/AgendaFilters';
import {
  AgendaMatchCard,
  openAgendaMatch,
} from '@/components/agenda/AgendaMatchCard';
import Calendar03Icon from '@hugeicons/core-free-icons/Calendar03Icon';
import { TournamentDateField } from '@/components/tournaments/date-field';
import { Button } from '@/components/ui/button';
import { ScreenState } from '@/components/ui/feedback';
import { Icon } from '@/components/ui/icon';
import { SegmentBar } from '@/components/ui/navigation';
import { Text } from '@/components/ui/text';
import { useAgendaUpdates } from '@/features/agenda/live';
import { listAgenda } from '@/features/agenda/api';
import { useGameResource } from '@/features/games/use-game-resource';
import { TourAnchor, TourExample } from '@/features/guide/Tour';
import { useTranslation } from '@/i18n';

export function localDay(value: Date, offset = 0) {
  return new Date(
    value.getFullYear(),
    value.getMonth(),
    value.getDate() + offset,
  );
}
type Query = NonNullable<Parameters<typeof listAgenda>[1]>;

function AgendaResults({
  query,
  header,
  tour,
}: {
  query: Query;
  header: ReactElement;
  tour: boolean;
}) {
  const { t } = useTranslation();
  const [cursors, setCursors] = useState<string[]>([]);
  const cursor = cursors[cursors.length - 1];
  const load = useCallback(
    (token: string) => listAgenda(token, { ...query, cursor, limit: 20 }),
    [query, cursor],
  );
  const { data, loading, refreshing, reload, error } = useGameResource(
    load,
    undefined,
    '/agenda',
  );
  useAgendaUpdates(data?.items ?? [], reload, query.tournament_id);
  const empty = (
    <ScreenState
      loading={loading}
      error={Boolean(error)}
      message={t(
        loading ? 'common.loading' : error || 'navigation.emptyAgenda',
      )}
      onRetry={error ? () => void reload(true) : undefined}
    />
  );
  return (
    <FlatList
      className="flex-1 bg-background"
      contentContainerClassName="gap-3 px-5 py-4"
      data={data?.items ?? []}
      keyExtractor={(m) => m.id}
      ListHeaderComponent={header}
      initialNumToRender={6}
      windowSize={5}
      refreshControl={
        <RefreshControl
          accessibilityLabel={t('navigation.refresh')}
          refreshing={refreshing}
          onRefresh={() => void reload(true)}
        />
      }
      ListEmptyComponent={
        tour && !loading && !error ? <TourExample>{empty}</TourExample> : empty
      }
      renderItem={({ item, index }) =>
        tour && index === 0 ? (
          <TourAnchor name="fixture" onActivate={() => openAgendaMatch(item)}>
            <AgendaMatchCard match={item} />
          </TourAnchor>
        ) : (
          <AgendaMatchCard match={item} />
        )
      }
      ListFooterComponent={
        cursor || data?.next_cursor ? (
          <View className="flex-row gap-2">
            {cursor && (
              <Button
                variant="outline"
                onPress={() => setCursors((stack) => stack.slice(0, -1))}
              >
                <Text>{t('users.previous')}</Text>
              </Button>
            )}
            {data?.next_cursor && (
              <Button
                variant="outline"
                onPress={() =>
                  setCursors((stack) => [...stack, data.next_cursor!])
                }
              >
                <Text>{t('navigation.more')}</Text>
              </Button>
            )}
          </View>
        ) : undefined
      }
    />
  );
}

export default function AgendaScreen({
  tournamentId,
}: {
  tournamentId?: string;
}) {
  const { t, i18n } = useTranslation();
  const [day, setDay] = useState(() => localDay(new Date()));
  const [everyDate, setEveryDate] = useState(Boolean(tournamentId));
  const [mine, setMine] = useState(false);
  const [filters, setFilters] = useState<AgendaSelection>({});
  const query = useMemo(
    (): Query => ({
      from: everyDate ? undefined : day.toISOString(),
      until: everyDate ? undefined : localDay(day, 1).toISOString(),
      mine,
      status: filters.status,
      tournament_id: tournamentId ?? filters.tournament?.id,
      game_id: filters.game?.id,
    }),
    [day, everyDate, mine, tournamentId, filters],
  );
  function choose(next: Date) {
    setDay(next);
    setEveryDate(false);
  }
  const header = (
    <View className="gap-3">
      {!tournamentId && (
        <Text accessibilityRole="header" variant="h3">
          {t('navigation.agenda')}
        </Text>
      )}
      <SegmentBar
        selected={mine ? 'mine' : 'all'}
        options={['all', 'mine'].map((key) => ({
          key,
          label: t('navigation.' + key),
        }))}
        onSelect={(key) => setMine(key === 'mine')}
      />
      <View className="rounded-2xl border border-border bg-card px-2 py-2">
        <View className="flex-row items-center justify-between">
          <Button
            size="icon"
            variant="ghost"
            accessibilityLabel={t('navigation.prevDay')}
            onPress={() => choose(localDay(day, -1))}
          >
            <Icon icon={ArrowLeft01Icon} />
          </Button>
          <TournamentDateField
            label={t('tournaments.chooseDate')}
            value={day.toISOString()}
            mode="date"
            onChange={(value) => {
              if (value) choose(localDay(new Date(value)));
            }}
            renderTrigger={(open) => (
              <Button
                variant="ghost"
                accessibilityLabel={t('tournaments.chooseDate')}
                onPress={open}
              >
                <Icon icon={Calendar03Icon} size={16} tone="primary" />
                <Text className="font-semibold">
                  {day.toLocaleDateString(i18n.language, {
                    month: 'long',
                    year: 'numeric',
                  })}
                </Text>
              </Button>
            )}
          />
          <Button
            size="icon"
            variant="ghost"
            accessibilityLabel={t('navigation.nextDay')}
            onPress={() => choose(localDay(day, 1))}
          >
            <Icon icon={ArrowRight01Icon} />
          </Button>
        </View>
        <View className="flex-row">
          {[-2, -1, 0, 1, 2].map((n) => {
            const date = localDay(day, n);
            const selected = n === 0 && !everyDate;
            return (
              <Pressable
                key={n}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                accessibilityLabel={date.toLocaleDateString(i18n.language, {
                  dateStyle: 'full',
                })}
                onPress={() => choose(date)}
                className={
                  'min-h-14 flex-1 items-center justify-center rounded-xl ' +
                  (selected ? 'bg-primary' : '')
                }
              >
                <Text
                  className={
                    'text-xs ' +
                    (selected
                      ? 'text-primary-foreground'
                      : 'text-muted-foreground')
                  }
                >
                  {date.toLocaleDateString(i18n.language, { weekday: 'short' })}
                </Text>
                <Text
                  className={
                    'text-lg font-bold ' +
                    (selected ? 'text-primary-foreground' : 'text-foreground')
                  }
                >
                  {date.getDate()}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
      <View className="flex-row flex-wrap gap-2">
        <Button
          size="sm"
          variant="ghost"
          onPress={() => choose(localDay(new Date()))}
        >
          <Text>{t('navigation.today')}</Text>
        </Button>
        <Button
          size="sm"
          variant={everyDate ? 'secondary' : 'ghost'}
          accessibilityState={{ selected: everyDate }}
          onPress={() => setEveryDate(true)}
        >
          <Text>{t('navigation.everyDate')}</Text>
        </Button>
        <AgendaFilters
          value={filters}
          onChange={setFilters}
          fixedTournament={Boolean(tournamentId)}
        />
      </View>
    </View>
  );
  return (
    <AgendaResults
      key={JSON.stringify(query)}
      query={query}
      header={header}
      tour={!tournamentId}
    />
  );
}
