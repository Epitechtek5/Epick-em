import { useCallback, useMemo, useState, type ReactElement } from 'react';
import { FlatList, Pressable, RefreshControl, View } from 'react-native';
import { AgendaDateFilter } from '@/components/agenda/AgendaDateFilter';
import {
  AgendaFilters,
  type AgendaSelection,
} from '@/components/agenda/AgendaFilters';
import {
  AgendaMatchCard,
  CompetitionHeading,
  openAgendaMatch,
} from '@/components/agenda/AgendaMatchCard';
import { Button } from '@/components/ui/button';
import { ScreenState } from '@/components/ui/feedback';
import { Text } from '@/components/ui/text';
import { useAgendaUpdates } from '@/features/agenda/live';
import { listAgenda, type AgendaFilters as Query } from '@/features/agenda/api';
import { localDay, agendaRows } from '@/features/agenda/sections';
import { useGameResource } from '@/features/games/use-game-resource';
import { TourAnchor, TourExample } from '@/features/guide/Tour';
import { useTranslation } from '@/i18n';

export { localDay } from '@/features/agenda/sections';

function AgendaResults({
  query,
  header,
  fixed,
}: {
  query: Query;
  header: ReactElement;
  fixed: boolean;
}) {
  const { t, i18n } = useTranslation();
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
  const rows = useMemo(
    () =>
      agendaRows(data?.items ?? [], new Date(), i18n.language, {
        now: t('navigation.calendarView.now'),
        today: t('navigation.today'),
        upcoming: t('navigation.calendarView.upcoming'),
        tonight: t('navigation.calendarView.tonight'),
        results: t('navigation.calendarView.results'),
        cancelled: t('navigation.calendarView.cancelled'),
      }),
    [data, i18n.language, t],
  );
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
      contentContainerClassName="px-4 pb-6 pt-3"
      data={rows}
      keyExtractor={(row) => row.key}
      ListHeaderComponent={header}
      initialNumToRender={12}
      windowSize={5}
      refreshControl={
        <RefreshControl
          accessibilityLabel={t('navigation.refresh')}
          refreshing={refreshing}
          onRefresh={() => void reload(true)}
        />
      }
      ListEmptyComponent={
        !fixed && !loading && !error ? (
          <TourExample>{empty}</TourExample>
        ) : (
          empty
        )
      }
      renderItem={({ item, index }) => {
        if (item.kind === 'section')
          return (
            <View className="mt-3 min-h-[42px] justify-center">
              <Text
                accessibilityRole="header"
                className="text-xl font-bold tracking-tight"
              >
                {item.label}
              </Text>
            </View>
          );
        if (item.kind === 'competition')
          return (
            <View
              className={rows[index - 1]?.kind === 'match' ? 'mt-2' : undefined}
            >
              <CompetitionHeading match={item.match} fixed={fixed} />
            </View>
          );
        const card = (
          <AgendaMatchCard
            match={item.match}
            grouped={item.last ? 'last' : 'middle'}
            showDate={!query.from && item.match.status !== 'scheduled'}
          />
        );
        return !fixed && item.first ? (
          <TourAnchor
            name="fixture"
            onActivate={() => openAgendaMatch(item.match)}
          >
            {card}
          </TourAnchor>
        ) : (
          card
        );
      }}
      ListFooterComponent={
        cursor || data?.next_cursor ? (
          <View className="mt-3 flex-row gap-2">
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

const quickStates = [
  { status: undefined, label: 'matches.all' },
  { status: 'ongoing', label: 'navigation.calendarView.live' },
  { status: 'scheduled', label: 'navigation.calendarView.upcoming' },
  { status: 'finished', label: 'navigation.calendarView.finished' },
] as const;

export default function AgendaScreen({
  tournamentId,
}: {
  tournamentId?: string;
}) {
  const { t } = useTranslation();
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
  const header = (
    <View>
      {!tournamentId && (
        <View className="mb-3 gap-1">
          <Text className="text-[11px] font-bold uppercase tracking-[1.4px] text-primary">
            {t('navigation.calendarView.eyebrow')}
          </Text>
          <Text
            accessibilityRole="header"
            className="text-[32px] font-extrabold leading-[36px] tracking-[-1.6px]"
          >
            {t('navigation.matches')}
          </Text>
        </View>
      )}
      <AgendaDateFilter
        day={day}
        everyDate={everyDate}
        choose={(date) => {
          setDay(date);
          setEveryDate(false);
        }}
        chooseAll={() => setEveryDate(true)}
        scope={
          <AgendaFilters
            value={filters}
            onChange={setFilters}
            fixedTournament={Boolean(tournamentId)}
            mine={mine}
            onScopeChange={setMine}
          />
        }
      />
      <View
        className="mt-0.5 flex-row flex-wrap items-center gap-1"
        accessibilityRole="tablist"
      >
        {quickStates.map(({ status, label }) => {
          const selected = filters.status === status;
          return (
            <Pressable
              key={label}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              onPress={() =>
                setFilters((prev) =>
                  prev.status === status ? prev : { ...prev, status },
                )
              }
              className="min-h-11 items-center justify-center px-2"
            >
              <Text
                className={
                  'text-[13px] font-semibold ' +
                  (selected ? 'text-primary' : 'text-muted-foreground')
                }
              >
                {t(label)}
              </Text>
              {selected && (
                <View className="absolute bottom-px left-2 right-2 h-[3px] rounded-full bg-[var(--primary-text)]" />
              )}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
  return (
    <AgendaResults
      key={JSON.stringify(query)}
      query={query}
      header={header}
      fixed={Boolean(tournamentId)}
    />
  );
}
