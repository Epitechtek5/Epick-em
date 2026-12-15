import LayoutListIcon from '@hugeicons/core-free-icons/LayoutListIcon';
import UserGroupIcon from '@hugeicons/core-free-icons/UserGroupIcon';
import { Icon } from '@/components/ui/icon';
import { featuredDuel } from '@/features/matches/duel';
import { LiveDuel } from '@/components/matches/LiveDuel';
import { SpectatorLinks } from '@/components/matches/SpectatorLinks';
import { useState } from 'react';
import { View, useWindowDimensions } from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTournamentAccess } from '@/features/tournaments/use-tournament-access';
import { useMatchContext } from '@/features/matches/context';
import { statuses, type MatchStatus } from '@/features/matches/types';
import { elimination } from '@/features/matches/validation';
import { MatchPage, MatchState } from '@/components/matches/MatchPage';
import { MatchCard } from '@/components/matches/MatchCard';
import { MatchBracket } from '@/components/matches/MatchBracket';
import { StepOptionSelect } from '@/components/steps/option-select';
import { Button } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { FormMessage, ScreenState } from '@/components/ui/feedback';
import { useTranslation } from '@/i18n';
export default function MatchesScreen({
  scope,
}: {
  scope?: { tournamentId: string; stepId: string };
}) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { height, fontScale } = useWindowDimensions();
  const [selected, setSelected] = useState<string>();
  const [list, setList] = useState(false);
  const [group, setGroup] = useState('');
  const [status, setStatus] = useState<MatchStatus | ''>('');
  const state = useMatchContext(
    group || undefined,
    status || undefined,
    scope,
    'list',
  );
  const { data, tournamentId, stepId } = state;
  const { canReferee } = useTournamentAccess(tournamentId);
  if (!data) return <MatchState {...state} />;
  const refreshNotice = state.error ? (
    <View className="gap-2">
      <FormMessage>{`${t(state.error)} · ${t('external.cached')}`}</FormMessage>
      <Button variant="outline" onPress={() => void state.reload(true)}>
        <Text>{t('common.retry')}</Text>
      </Button>
    </View>
  ) : null;
  const params = { tournamentId, stepId };
  const bracketCompatible =
    elimination(data.step) && data.step.match_type === 'duel';
  const graph = bracketCompatible && !list;
  const open = (matchId: string) => {
    setSelected(matchId);
    router.push({
      pathname:
        '/(authenticated)/tournaments/[tournamentId]/steps/[stepId]/matches/[matchId]',
      params: { ...params, matchId },
    });
  };
  const sections = new Map<string, typeof data.matches>();
  const sorted = [...data.visible].sort((a, b) => {
    if (data.step.format === 'pool' && a.group_id !== b.group_id)
      return (
        (data.groups.find((g) => g.group_id === a.group_id)?.index ??
          Infinity) -
        (data.groups.find((g) => g.group_id === b.group_id)?.index ?? Infinity)
      );
    return (a.round ?? Infinity) - (b.round ?? Infinity);
  });
  for (const match of sorted) {
    const g = data.groups.find((g) => g.group_id === match.group_id);
    const heading = [
      data.step.format === 'pool' && g && t('steps.group', { index: g.index }),
      match.bracket && t('matches.region.' + match.bracket),
      match.round
        ? t('matches.roundNumber', { round: match.round })
        : t('matches.unknownRound'),
    ]
      .filter(Boolean)
      .join(' · ');
    const items = sections.get(heading) ?? [];
    items.push(match);
    sections.set(heading, items);
  }

  if (graph) {
    const featured = featuredDuel(
      data.matches,
      selected ?? state.selectedMatchId,
    );
    if (featured && selected !== featured.id) setSelected(featured.id);
    const compact = height < 720 || fontScale > 1.3;
    const showHero = featured && !compact;
    const actions = (
      <View className="flex-row flex-wrap items-center gap-1">
        {canReferee && data.step.status === 'ongoing' ? (
          <Button
            size="sm"
            onPress={() =>
              router.push({
                pathname:
                  '/(authenticated)/tournaments/[tournamentId]/steps/[stepId]/matches/create',
                params,
              })
            }
          >
            <Text>{t('matches.create')}</Text>
          </Button>
        ) : null}
        <Button
          variant="ghost"
          size="icon"
          accessibilityLabel={t('matches.list')}
          onPress={() => setList(true)}
        >
          <Icon icon={LayoutListIcon} />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          accessibilityLabel={t('steps.groups')}
          onPress={() =>
            router.navigate({
              pathname:
                '/(authenticated)/tournaments/[tournamentId]/steps/[stepId]',
              params,
            })
          }
        >
          <Icon icon={UserGroupIcon} />
        </Button>
      </View>
    );

    return (
      <View
        className="flex-1 gap-2 bg-background px-4 pt-2"
        style={{ paddingBottom: insets.bottom + 12 }}
      >
        {refreshNotice}
        {showHero && (
          <LiveDuel
            data={data}
            match={featured}
            live={!!state.live}
            open={() => open(featured.id)}
          />
        )}
        <SpectatorLinks tournamentId={tournamentId} inTree />
        {!featured && <Text variant="muted">{t('matches.bracketHelp')}</Text>}
        {data.matches.length ? (
          <MatchBracket
            actions={actions}
            context={data}
            open={open}
            selectedId={featured?.id}
          />
        ) : (
          <>
            {actions}
            <ScreenState message={t('matches.empty')} />
          </>
        )}
        {featured && !compact && (
          <Button onPress={() => open(featured.id)}>
            <Text>
              {t(
                featured.status === 'scheduled'
                  ? 'spectators.predict'
                  : 'predictions.yourPrediction',
              )}
            </Text>
          </Button>
        )}
      </View>
    );
  }

  return (
    <MatchPage>
      {refreshNotice}
      <SpectatorLinks tournamentId={tournamentId} />
      {canReferee && data.step.status === 'ongoing' && (
        <Button
          onPress={() =>
            router.push({
              pathname:
                '/(authenticated)/tournaments/[tournamentId]/steps/[stepId]/matches/create',
              params,
            })
          }
        >
          <Text>{t('matches.create')}</Text>
        </Button>
      )}
      {bracketCompatible && (
        <Button
          variant="outline"
          onPress={() => {
            setList(!list);
            setGroup('');
            setStatus('');
          }}
        >
          <Text>{t(graph ? 'matches.list' : 'matches.bracket')}</Text>
        </Button>
      )}
      {!graph && (
        <>
          <StepOptionSelect
            label={t('matches.group')}
            value={group}
            options={['', ...data.groups.map((g) => g.group_id)]}
            labelFor={(id) =>
              id
                ? t('steps.group', {
                    index: data.groups.find((g) => g.group_id === id)?.index,
                  })
                : t('matches.all')
            }
            onSelect={setGroup}
          />
          <StepOptionSelect
            label={t('matches.statusLabel')}
            value={status}
            options={['', ...statuses]}
            labelFor={(value) =>
              value ? t('matches.status.' + value) : t('matches.all')
            }
            onSelect={setStatus}
          />
        </>
      )}
      {!data.visible.length ? (
        <ScreenState message={t('matches.empty')} />
      ) : null}
      {!graph &&
        [...sections].map(([heading, items]) => (
          <View className="gap-2" key={heading}>
            <Text className="font-semibold">{heading}</Text>
            {items.map((match) => (
              <MatchCard
                key={match.id}
                match={match}
                context={data}
                prediction={{ tournamentId, type: data.step.match_type }}
                onPress={() => open(match.id)}
              />
            ))}
          </View>
        ))}
      <Button
        variant="outline"
        onPress={() =>
          router.navigate({
            pathname:
              '/(authenticated)/tournaments/[tournamentId]/steps/[stepId]',
            params,
          })
        }
      >
        <Text>{t('steps.groups')}</Text>
      </Button>
    </MatchPage>
  );
}
