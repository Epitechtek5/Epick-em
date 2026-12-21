import { useCallback, useEffect, useState } from 'react';
import {
  FlatList,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import GameController03Icon from '@hugeicons/core-free-icons/GameController03Icon';
import TeamWorkIcon from '@hugeicons/core-free-icons/TeamWorkIcon';
import { SegmentBar } from '@/components/ui/navigation';
import { router } from 'expo-router';
import Add01Icon from '@hugeicons/core-free-icons/Add01Icon';
import SlidersHorizontalIcon from '@hugeicons/core-free-icons/SlidersHorizontalIcon';
import FilterIcon from '@hugeicons/core-free-icons/FilterIcon';
import Search01Icon from '@hugeicons/core-free-icons/Search01Icon';
import { GameFilterSelect } from '@/components/teams/game-filter-select';
import { TournamentDateField } from '@/components/tournaments/date-field';
import { Button } from '@/components/ui/button';
import { TournamentCard } from '@/components/tournaments/TournamentBanner';
import { FormMessage, ScreenState } from '@/components/ui/feedback';
import { Icon } from '@/components/ui/icon';
import { Input } from '@/components/ui/input';
import { Text } from '@/components/ui/text';
import { useAuth } from '@/features/auth/session';
import { useGameResource } from '@/features/games/use-game-resource';
import type { Game } from '@/features/games/types';
import { listTournaments } from '@/features/tournaments/api';
import {
  hasAdvancedTournamentFilters,
  loadFilteredTournamentCatalog,
  type TournamentFilters,
} from '@/features/tournaments/catalog';
import { tournamentErrorKey } from '@/features/tournaments/errors';
import type {
  ParticipantType,
  TournamentStatus,
} from '@/features/tournaments/types';
import { useTranslation } from '@/i18n';

const PAGE_SIZE = 20;
const STATUSES = [
  'ongoing',
  'registration',
  'finished',
  'draft',
  'cancelled',
] as const;
const EMPTY_FILTERS: TournamentFilters = { name: '' };

export default function TournamentsScreen() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const insets = useSafeAreaInsets();
  const [game, setGame] = useState<Game | null>(null);
  const [filters, setFilters] = useState<TournamentFilters>(EMPTY_FILTERS);
  const [search, setSearch] = useState('');
  const [showStatuses, setShowStatuses] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [page, setPage] = useState(0);

  useEffect(() => {
    if (filters.name === search) return;
    const timeout = setTimeout(() => {
      setFilters((current) => ({ ...current, name: search }));
      setPage(0);
    }, 300);
    return () => clearTimeout(timeout);
  }, [filters.name, search]);

  const advanced = hasAdvancedTournamentFilters(filters);
  const load = useCallback(
    async (token: string) => {
      const result = advanced
        ? await loadFilteredTournamentCatalog(token, filters)
        : {
            tournaments: await listTournaments(token, {
              game_id: filters.gameId,
              status: filters.status,
              limit: PAGE_SIZE,
              offset: page * PAGE_SIZE,
            }),
            complete: true,
          };
      const visible = advanced
        ? result.tournaments.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)
        : result.tournaments;
      return {
        tournaments: visible,
        total: advanced ? result.tournaments.length : undefined,
        complete: result.complete,
      };
    },
    [advanced, filters, page],
  );
  const { data, loading, refreshing, error, reload } = useGameResource(
    load,
    tournamentErrorKey,
    '/tournaments',
  );
  const tournaments = data?.tournaments ?? [];
  const live = tournaments.find((item) => item.status === 'ongoing');
  const cards =
    live && tournaments[0] !== live
      ? [live, ...tournaments.filter((item) => item !== live)]
      : tournaments;

  function updateFilters(next: Partial<TournamentFilters>) {
    setFilters((current) => ({ ...current, ...next }));
    setPage(0);
  }

  function resetFilters() {
    setGame(null);
    setSearch('');
    setFilters(EMPTY_FILTERS);
    setPage(0);
  }

  const hasNext = advanced
    ? (page + 1) * PAGE_SIZE < (data?.total ?? 0)
    : tournaments.length === PAGE_SIZE;

  const pageCount =
    data?.complete && data.total !== undefined
      ? Math.max(1, Math.ceil(data.total / PAGE_SIZE))
      : data?.complete && !hasNext && !loading
        ? page + 1
        : undefined;
  return (
    <View className="flex-1 bg-background px-4 pt-3">
      <View className="mb-3 gap-3">
        <View className="flex-row items-center justify-between gap-2">
          <View className="shrink">
            <SegmentBar
              compact
              selected={filters.registeredUserId ? 'mine' : 'all'}
              options={[
                { key: 'all', label: t('navigation.catalogAll') },
                { key: 'mine', label: t('navigation.yourTournaments') },
              ]}
              onSelect={(value) =>
                updateFilters({
                  registeredUserId: value === 'mine' ? user?.id : undefined,
                })
              }
            />
          </View>
          {(user?.role === 'admin' || user?.role === 'user') && (
            <Button
              size="sm"
              variant="secondary"
              className="rounded-xl bg-accent"
              accessibilityLabel={t('tournaments.create')}
              onPress={() => router.push('/(authenticated)/tournaments/create')}
            >
              <Icon icon={Add01Icon} tone="primary" size={17} />
              <Text className="font-semibold text-primary">
                {t('navigation.catalogCreate')}
              </Text>
            </Button>
          )}
        </View>
        <View className="flex-row items-center gap-2">
          <View className="flex-1 flex-row items-center rounded-xl border border-input bg-card px-3">
            <Icon icon={Search01Icon} tone="muted-foreground" size={18} />
            <Input
              className="flex-1 border-0 bg-transparent text-sm shadow-none dark:bg-transparent"
              accessibilityLabel={t('tournaments.filters.search')}
              placeholder={t('tournaments.filters.search')}
              value={search}
              onChangeText={setSearch}
              autoCorrect={false}
            />
          </View>
          <Button
            size="icon"
            variant="secondary"
            className="rounded-xl bg-accent"
            accessibilityLabel={t('tournaments.filters.toggle')}
            accessibilityState={{ expanded: showStatuses }}
            onPress={() => setShowStatuses((open) => !open)}
          >
            <Icon icon={SlidersHorizontalIcon} tone="primary" />
          </Button>
        </View>

        {showStatuses && !filtersOpen && (
          <View className="flex-row items-center gap-1">
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerClassName="items-center gap-1"
            >
              {[undefined, ...STATUSES].map((status) => {
                const selected = filters.status === status;
                return (
                  <Pressable
                    key={status ?? 'all'}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    className={
                      'min-h-12 justify-center rounded-full border px-3 ' +
                      (selected
                        ? 'border-primary bg-accent'
                        : 'border-border bg-card')
                    }
                    onPress={() => updateFilters({ status })}
                  >
                    <Text
                      className={
                        'text-xs font-semibold ' +
                        (selected ? 'text-primary' : 'text-muted-foreground')
                      }
                    >
                      {status
                        ? t('tournaments.status.' + status)
                        : t('navigation.catalogAll')}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
            <Button
              size="icon"
              variant="ghost"
              accessibilityLabel={t('navigation.catalogAdvanced')}
              onPress={() => setFiltersOpen(true)}
            >
              <Icon icon={FilterIcon} tone="primary" />
            </Button>
          </View>
        )}
        {filtersOpen ? (
          <Modal transparent onRequestClose={() => setFiltersOpen(false)}>
            <View className="flex-1 justify-end bg-black/50">
              <View
                accessibilityViewIsModal
                className="max-h-[85%] gap-3 rounded-t-3xl bg-card px-5 pt-4"
                style={{ paddingBottom: insets.bottom + 12 }}
              >
                <Text variant="h4">{t('tournaments.filters.toggle')}</Text>
                <ScrollView contentContainerClassName="gap-4">
                  <GameFilterSelect
                    selectedGame={game}
                    onSelect={(selected) => {
                      setGame(selected);
                      updateFilters({ gameId: selected?.id });
                    }}
                    label={t('tournaments.filterGame')}
                  />
                  <FilterChoice
                    label={t('tournaments.fields.status')}
                    values={STATUSES}
                    selected={filters.status}
                    labelFor={(value) => t(`tournaments.status.${value}`)}
                    onSelect={(status) => updateFilters({ status })}
                  />
                  <FilterChoice
                    label={t('tournaments.fields.participantType')}
                    values={['solo', 'team']}
                    selected={filters.participantType}
                    labelFor={(value) =>
                      t(`tournaments.participantType.${value}`)
                    }
                    onSelect={(participantType) =>
                      updateFilters({ participantType })
                    }
                  />
                  <DateRange
                    label={t('tournaments.filters.startRange')}
                    after={filters.startsAfter}
                    before={filters.startsBefore}
                    onChange={(startsAfter, startsBefore) =>
                      updateFilters({ startsAfter, startsBefore })
                    }
                  />
                  <DateRange
                    label={t('tournaments.filters.closeRange')}
                    after={filters.registrationClosesAfter}
                    before={filters.registrationClosesBefore}
                    onChange={(
                      registrationClosesAfter,
                      registrationClosesBefore,
                    ) =>
                      updateFilters({
                        registrationClosesAfter,
                        registrationClosesBefore,
                      })
                    }
                  />
                  <Button variant="ghost" onPress={resetFilters}>
                    <Text>{t('tournaments.filters.reset')}</Text>
                  </Button>
                </ScrollView>
                <Button onPress={() => setFiltersOpen(false)}>
                  <Text>{t('common.confirm')}</Text>
                </Button>
              </View>
            </View>
          </Modal>
        ) : null}

        {data?.complete === false ? (
          <FormMessage>{t('tournaments.filters.partial')}</FormMessage>
        ) : null}
        {error && tournaments.length ? (
          <FormMessage>{t(error)}</FormMessage>
        ) : null}
      </View>

      <FlatList
        data={cards}
        keyExtractor={(item) => item.id}
        initialNumToRender={6}
        windowSize={5}
        contentContainerClassName="gap-3 pb-5"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void reload(true)}
          />
        }
        ListEmptyComponent={
          <ScreenState
            loading={loading}
            error={Boolean(error)}
            message={t(
              loading ? 'tournaments.loading' : error || 'tournaments.empty',
            )}
            onRetry={error ? () => void reload() : undefined}
          />
        }
        renderItem={({ item, index }) => (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('tournaments.open', { name: item.name })}
            onPress={() =>
              router.push({
                pathname: '/(authenticated)/tournaments/[tournamentId]',
                params: { tournamentId: item.id },
              })
            }
            className="active:opacity-80"
          >
            <TournamentCard tournament={item} compact={index !== 0} link />
          </Pressable>
        )}
        ListFooterComponent={
          <View className="gap-2">
            <View className="flex-row items-center flex-wrap justify-between gap-1">
              <Button
                size="sm"
                variant="link"
                className="px-1"
                onPress={() => router.push('/(authenticated)/(tabs)/games')}
              >
                <Icon icon={GameController03Icon} tone="primary" />
                <Text>{t('games.title')}</Text>
              </Button>
              <Button
                size="sm"
                variant="link"
                className="px-1"
                onPress={() => router.push('/(authenticated)/(tabs)/teams')}
              >
                <Icon icon={TeamWorkIcon} tone="primary" />
                <Text>{t('teams.title')}</Text>
              </Button>
              <Text className="text-xs text-muted-foreground">
                {t('users.page', { page: page + 1 })}
                {pageCount ? ' / ' + pageCount : ''}
              </Text>
            </View>

            {user?.role === 'admin' ? (
              <View className="flex-row flex-wrap gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onPress={() =>
                    router.push('/(authenticated)/tournaments/external-import')
                  }
                >
                  <Text>{t('external.import')}</Text>
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onPress={() =>
                    router.push('/(authenticated)/tournaments/external-imports')
                  }
                >
                  <Text>{t('external.imports')}</Text>
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onPress={() =>
                    router.push('/(authenticated)/tournaments/transfer')
                  }
                >
                  <Text>{t('tournaments.transfer')}</Text>
                </Button>
              </View>
            ) : null}
          </View>
        }
      />
      {page > 0 || hasNext ? (
        <View className="flex-row items-center justify-between gap-2 border-t border-border py-2">
          <Button
            variant="outline"
            size="sm"
            disabled={loading || page === 0}
            onPress={() => setPage((value) => value - 1)}
          >
            <Text>{t('users.previous')}</Text>
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={loading || !hasNext}
            onPress={() => setPage((value) => value + 1)}
          >
            <Text>{t('users.next')}</Text>
          </Button>
        </View>
      ) : null}
    </View>
  );
}

function FilterChoice<T extends TournamentStatus | ParticipantType>({
  label,
  values,
  selected,
  labelFor,
  onSelect,
}: {
  label: string;
  values: readonly T[];
  selected?: T;
  labelFor: (value: T) => string;
  onSelect: (value: T | undefined) => void;
}) {
  return (
    <View className="gap-2">
      <Text className="font-medium">{label}</Text>
      <View className="flex-row flex-wrap gap-2">
        {values.map((value) => (
          <Button
            key={value}
            size="sm"
            variant={selected === value ? 'default' : 'outline'}
            onPress={() => onSelect(selected === value ? undefined : value)}
          >
            <Text>{labelFor(value)}</Text>
          </Button>
        ))}
      </View>
    </View>
  );
}

function DateRange({
  label,
  after,
  before,
  onChange,
}: {
  label: string;
  after?: string | null;
  before?: string | null;
  onChange: (after: string | null, before: string | null) => void;
}) {
  const { t } = useTranslation();
  return (
    <View className="gap-2">
      <Text className="font-medium">{label}</Text>
      <TournamentDateField
        label={t('tournaments.filters.after')}
        value={after ?? null}
        optional
        onChange={(value) => onChange(value, before ?? null)}
      />
      <TournamentDateField
        label={t('tournaments.filters.before')}
        value={before ?? null}
        optional
        onChange={(value) => onChange(after ?? null, value)}
      />
    </View>
  );
}
