import { useCallback, useState } from 'react';
import { FlatList, View } from 'react-native';
import Target02Icon from '@hugeicons/core-free-icons/Target02Icon';
import Task01Icon from '@hugeicons/core-free-icons/Task01Icon';
import ChampionIcon from '@hugeicons/core-free-icons/ChampionIcon';
import { StepOptionSelect } from '@/components/steps/option-select';
import { Button } from '@/components/ui/button';
import { ScreenState } from '@/components/ui/feedback';
import { Icon } from '@/components/ui/icon';
import { MenuRow } from '@/components/ui/navigation';
import { Text } from '@/components/ui/text';
import { listAgenda } from '@/features/agenda/api';
import { useAuth } from '@/features/auth/session';
import { useGameResource } from '@/features/games/use-game-resource';
import { loadIdentities } from '@/features/matches/context';
import { predictionError, predictionsApi } from '@/features/predictions/api';
import { pickemLabels } from '@/features/predictions/pickem-labels';
import { tournamentOptions, type NamedScope } from '@/features/spectators/api';
import type { PickKind } from '@/features/spectators/friend-picks';
import { listSteps } from '@/features/steps/api';
import { useTranslation } from '@/i18n';
import { FriendResults, PicksDialog, type FriendSubject } from './FriendPicks';

export function GroupPicks({
  groupId,
  tournament,
}: {
  groupId: string;
  tournament?: NamedScope;
}) {
  const { t } = useTranslation();
  const { token, user } = useAuth();
  const [kind, setKind] = useState<PickKind>();
  const [subject, setSubject] = useState<FriendSubject>();
  if (!token || !user) return null;
  return (
    <>
      <MenuRow
        label={t('friendPicks.match')}
        icon={Target02Icon}
        onPress={() => setKind('match')}
      />
      <MenuRow
        label={t('predictions.pickem')}
        icon={Task01Icon}
        tint="sky"
        onPress={() => setKind('question')}
      />
      {kind && (
        <PicksDialog
          title={t('friendPicks.' + kind)}
          back={() => (subject ? setSubject(undefined) : setKind(undefined))}
        >
          <View className={subject ? 'hidden' : 'flex-1'}>
            {tournament ? (
              <PickList
                tournament={tournament}
                kind={kind}
                onSelect={setSubject}
              />
            ) : (
              <PickBrowser kind={kind} onSelect={setSubject} />
            )}
          </View>
          {subject && <FriendResults groupId={groupId} subject={subject} />}
        </PicksDialog>
      )}
    </>
  );
}

function PickBrowser({
  kind,
  onSelect,
}: {
  kind: PickKind;
  onSelect: (subject: FriendSubject) => void;
}) {
  const { t } = useTranslation();
  const [selection, setSelection] = useState<string>();
  const { data, loading, error, reload } = useGameResource(
    tournamentOptions,
    predictionError,
    '/tournaments',
  );
  const tournament =
    data?.find((option) => option.id === selection) ?? data?.[0];
  if (!data || !tournament || error) {
    return (
      <ScreenState
        loading={loading}
        error={!!error}
        message={t(error || (loading ? 'common.loading' : 'common.noData'))}
        onRetry={error ? () => void reload(true, true) : undefined}
      />
    );
  }
  return (
    <View className="flex-1 gap-3">
      <StepOptionSelect
        label={t('predictions.tournamentScope')}
        hideLabel
        value={tournament.id}
        options={data.map((item) => item.id)}
        labelFor={(value) =>
          data.find((option) => option.id === value)?.name ?? ''
        }
        renderAdornment={() => <Icon icon={ChampionIcon} tone="primary" />}
        onSelect={setSelection}
      />
      <PickList
        key={tournament.id}
        tournament={tournament}
        kind={kind}
        onSelect={onSelect}
      />
    </View>
  );
}

function PickList({
  tournament,
  kind,
  onSelect,
}: {
  tournament: NamedScope;
  kind: PickKind;
  onSelect: (subject: FriendSubject) => void;
}) {
  const { t } = useTranslation();
  const [pages, setPages] = useState<(string | undefined)[]>([undefined]);
  const cursor = pages[pages.length - 1];
  const { id: tournamentId, name: tournamentName } = tournament;
  const load = useCallback(
    async (
      token: string,
    ): Promise<{ items: FriendSubject[]; next?: string | null }> => {
      if (kind === 'match') {
        const page = await listAgenda(token, {
          tournament_id: tournamentId,
          cursor,
        });
        return {
          items: page.items.map((match) => ({
            kind,
            tournamentId,
            tournamentName,
            id: match.id,
            players: match.participants,
            deadline: match.scheduled_at,
          })),
          next: page.next_cursor,
        };
      }
      const questions = await predictionsApi(token).questions(tournamentId);
      if (!questions.length) return { items: [] };
      const [players, steps] = await Promise.all([
        loadIdentities(token, tournamentId),
        questions.some((question) => question.params.step_id)
          ? listSteps(token, tournamentId)
          : [],
      ]);
      return {
        items: questions.map((question) => ({
          kind,
          tournamentId,
          tournamentName,
          id: question.id,
          question,
          heading: pickemLabels(
            question,
            tournamentName,
            steps.find((step) => step.id === question.params.step_id),
            t,
          ).heading,
          deadline: question.locks_at,
          participant: (id) =>
            players.identities[id] ?? {
              participant_id: id,
              name: t('steps.unknownParticipant'),
            },
        })),
      };
    },
    [kind, tournamentId, tournamentName, cursor, t],
  );
  const { data, error, loading, reload } = useGameResource(
    load,
    predictionError,
    kind === 'match' ? '/agenda' : '/tournaments/' + tournamentId + '/pickem',
  );
  const next = data?.next;
  return (
    <FlatList
      contentContainerClassName="gap-2 pb-5"
      data={data?.items}
      keyExtractor={(item) => item.id}
      renderItem={({ item }) => (
        <MenuRow
          icon={item.kind === 'match' ? Target02Icon : Task01Icon}
          label={
            item.kind === 'match'
              ? item.players.map((player) => player.name).join(' – ') ||
                t('matches.toBeDetermined')
              : item.heading
          }
          onPress={() => onSelect(item)}
        />
      )}
      ListEmptyComponent={
        <ScreenState
          loading={loading}
          error={!!error}
          message={t(
            error ||
              (loading
                ? 'common.loading'
                : kind === 'match'
                  ? 'matches.empty'
                  : 'predictions.emptyPickem'),
          )}
          onRetry={error ? () => void reload(true, true) : undefined}
        />
      }
      ListFooterComponent={
        <View className="flex-row flex-wrap justify-between">
          {pages.length > 1 && (
            <Button
              variant="outline"
              onPress={() => setPages(pages.slice(0, -1))}
            >
              <Text>{t('predictions.previous')}</Text>
            </Button>
          )}
          {next && (
            <Button
              variant="outline"
              onPress={() => setPages([...pages, next])}
            >
              <Text>{t('predictions.next')}</Text>
            </Button>
          )}
        </View>
      }
    />
  );
}
