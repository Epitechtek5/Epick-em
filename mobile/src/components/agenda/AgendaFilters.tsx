import { useCallback, useState, type ComponentProps } from 'react';
import { Modal, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import ArrowDown01Icon from '@hugeicons/core-free-icons/ArrowDown01Icon';
import FilterIcon from '@hugeicons/core-free-icons/FilterIcon';
import { Button } from '@/components/ui/button';
import { ScreenState } from '@/components/ui/feedback';
import { Icon } from '@/components/ui/icon';
import { SegmentBar } from '@/components/ui/navigation';
import { Text } from '@/components/ui/text';
import { listGames } from '@/features/games/api';
import { useGameResource } from '@/features/games/use-game-resource';
import { statuses, type MatchStatus } from '@/features/matches/types';
import { listTournaments } from '@/features/tournaments/api';
import { useTranslation } from '@/i18n';

type Choice = { id: string; name: string };
export type AgendaSelection = {
  status?: MatchStatus;
  game?: Choice;
  tournament?: Choice;
};
type Directory = 'game' | 'tournament';

function DirectoryPage({
  directory,
  selected,
  choose,
}: {
  directory: Directory;
  selected?: Choice;
  choose: (value?: Choice) => void;
}) {
  const { t } = useTranslation();
  const [offset, setOffset] = useState(0);
  const limit = 20;
  const load = useCallback(
    async (token: string): Promise<Choice[]> =>
      directory === 'game'
        ? listGames(token, { limit, offset })
        : listTournaments(token, { limit, offset }),
    [directory, offset],
  );
  const resource = useGameResource(load);
  return (
    <View className="gap-1">
      <Button
        variant={!selected ? 'secondary' : 'ghost'}
        onPress={() => choose()}
      >
        <Text>
          {t(
            directory === 'game'
              ? 'navigation.allGames'
              : 'navigation.allTournaments',
          )}
        </Text>
      </Button>
      {resource.data?.map((item) => (
        <Button
          key={item.id}
          variant={selected?.id === item.id ? 'secondary' : 'ghost'}
          onPress={() => choose(item)}
        >
          <Text>{item.name}</Text>
        </Button>
      ))}
      {resource.error || !resource.data ? (
        <ScreenState
          loading={resource.loading}
          error={Boolean(resource.error)}
          message={t(resource.error || 'common.loading')}
          onRetry={() => void resource.reload(true)}
        />
      ) : null}
      <View className="flex-row gap-2">
        <Button
          variant="outline"
          className="flex-1"
          disabled={!offset}
          onPress={() => setOffset(offset - limit)}
        >
          <Text>{t('users.previous')}</Text>
        </Button>
        <Button
          variant="outline"
          className="flex-1"
          disabled={resource.data?.length !== limit}
          onPress={() => setOffset(offset + limit)}
        >
          <Text>{t('users.next')}</Text>
        </Button>
      </View>
    </View>
  );
}

export function AgendaFilterButton({
  icon,
  label,
  expanded,
  onPress,
}: {
  icon: ComponentProps<typeof Icon>['icon'];
  label: string;
  expanded: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ expanded }}
      onPress={onPress}
      className="min-h-11 max-w-full flex-row items-center gap-1 rounded-[10px] bg-secondary pl-2.5 pr-1.5 active:bg-accent"
    >
      <Icon icon={icon} size={15} tone="primary" />
      <Text numberOfLines={1} className="shrink text-[13px] font-medium">
        {label}
      </Text>
      <Icon icon={ArrowDown01Icon} size={13} />
    </Pressable>
  );
}

export function AgendaFilters({
  value,
  onChange,
  fixedTournament,
  mine,
  onScopeChange,
}: {
  value: AgendaSelection;
  onChange: (selection: AgendaSelection) => void;
  fixedTournament?: boolean;
  mine: boolean;
  onScopeChange: (mine: boolean) => void;
}) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value);
  const [directory, setDirectory] = useState<Directory>();
  const count = [
    value.status === 'cancelled',
    value.game,
    value.tournament,
  ].filter(Boolean).length;
  const scope = t(mine ? 'navigation.mine' : 'navigation.all');
  return (
    <>
      <AgendaFilterButton
        label={count ? scope + ' · ' + count : scope}
        icon={FilterIcon}
        expanded={open}
        onPress={() => {
          setDraft(value);
          setDirectory(undefined);
          setOpen(true);
        }}
      />
      <Modal
        visible={open}
        transparent
        accessibilityLabel={t('navigation.filtersTitle')}
        onRequestClose={() => setOpen(false)}
      >
        <View className="flex-1 justify-end bg-black/50">
          <View
            accessibilityViewIsModal
            className="max-h-[85%] gap-3 rounded-t-3xl bg-card px-5 pt-4"
            style={{ paddingBottom: insets.bottom + 12 }}
          >
            <Text accessibilityRole="header" variant="h4">
              {t('navigation.filtersTitle')}
            </Text>
            <ScrollView
              contentContainerClassName="gap-3"
              keyboardShouldPersistTaps="handled"
            >
              <View className="gap-1">
                {[false, true].map((personal) => (
                  <Button
                    key={String(personal)}
                    variant={personal === mine ? 'secondary' : 'ghost'}
                    accessibilityState={{ selected: personal === mine }}
                    onPress={() => {
                      onScopeChange(personal);
                      setOpen(false);
                    }}
                  >
                    <Text>
                      {t(personal ? 'navigation.mine' : 'navigation.all')}
                    </Text>
                  </Button>
                ))}
              </View>
              <Text className="font-semibold">{t('matches.statusLabel')}</Text>
              <SegmentBar
                selected={draft.status ?? ''}
                options={['', ...statuses].map((key) => ({
                  key,
                  label: t(key ? 'matches.status.' + key : 'matches.all'),
                }))}
                onSelect={(key) =>
                  setDraft({
                    ...draft,
                    status: key ? (key as MatchStatus) : undefined,
                  })
                }
              />
              {(
                [
                  'game',
                  ...(fixedTournament ? [] : ['tournament']),
                ] as Directory[]
              ).map((kind) => (
                <View key={kind} className="gap-1">
                  <Button
                    variant="outline"
                    accessibilityState={{ expanded: directory === kind }}
                    onPress={() =>
                      setDirectory(directory === kind ? undefined : kind)
                    }
                  >
                    <Text>
                      {t(
                        kind === 'game'
                          ? 'tournaments.fields.game'
                          : 'navigation.tournamentFilter',
                      )}{' '}
                      · {draft[kind]?.name ?? t('matches.all')}
                    </Text>
                  </Button>
                  {directory === kind && (
                    <DirectoryPage
                      directory={kind}
                      selected={draft[kind]}
                      choose={(item) => {
                        setDraft({ ...draft, [kind]: item });
                        setDirectory(undefined);
                      }}
                    />
                  )}
                </View>
              ))}
            </ScrollView>
            <View className="flex-row flex-wrap gap-2">
              <Button variant="ghost" onPress={() => setDraft({})}>
                <Text>{t('tournaments.filters.reset')}</Text>
              </Button>
              <Button variant="ghost" onPress={() => setOpen(false)}>
                <Text>{t('common.cancel')}</Text>
              </Button>
            </View>
            <Button
              onPress={() => {
                onChange(draft);
                setOpen(false);
              }}
            >
              <Text>{t('navigation.apply')}</Text>
            </Button>
          </View>
        </View>
      </Modal>
    </>
  );
}
