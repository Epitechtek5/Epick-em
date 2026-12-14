import { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshControl, ScrollView, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import RankingIcon from '@hugeicons/core-free-icons/RankingIcon';
import ArrowUpRight01Icon from '@hugeicons/core-free-icons/ArrowUpRight01Icon';
import { ParticipantEmblem } from '@/components/agenda/ParticipantEmblem';
import {
  PredictionCard,
  PredictionChoice,
  PredictionHero,
} from '@/components/predictions/PredictionCards';
import { BracketProgress } from '@/components/predictions/BracketProgress';
import { Button } from '@/components/ui/button';
import { FormMessage, ScreenState } from '@/components/ui/feedback';
import { Text } from '@/components/ui/text';
import { useAuth } from '@/features/auth/session';
import { useGameResource } from '@/features/games/use-game-resource';
import { loadIdentities } from '@/features/matches/context';
import { predictionError } from '@/features/predictions/api';
import {
  bracketPredictionsApi,
  type BracketMatch,
} from '@/features/predictions/bracket-api';
import {
  resolveBracketDraft,
  savedBracketPicks,
  updateBracketDraft,
} from '@/features/predictions/bracket-draft';
import { useLiveUpdates } from '@/features/predictions/live';
import { usePredictionDeadline } from '@/features/predictions/use-prediction-deadline';
import { getTournament } from '@/features/tournaments/api';
import { formatTournamentDate } from '@/features/tournaments/presentation';
import { useTranslation } from '@/i18n';
import { useApiAvailable } from '@/lib/api-availability';

const events = [
  'predictions.updated',
  'pickem.resolved',
  'tournament.updated',
  'tournament.deleted',
];

export default function BracketPredictionScreen() {
  const { tournamentId, stepId } = useLocalSearchParams<{
    tournamentId: string;
    stepId: string;
  }>();
  const load = useCallback(
    async (token: string) => {
      const [bracket, tournament] = await Promise.all([
        bracketPredictionsApi(token).get(tournamentId, stepId),
        getTournament(token, tournamentId),
      ]);
      const identities = bracket.participants
        ? Object.fromEntries(
            bracket.participants.map((p) => [p.participant_id, p]),
          )
        : (await loadIdentities(token, tournamentId)).identities;
      return { bracket, tournament, identities };
    },
    [stepId, tournamentId],
  );
  const resource = useGameResource(load, predictionError);
  useLiveUpdates('tournament:' + tournamentId, events, () =>
    resource.reload(false, true),
  );
  return <BracketEditor key={tournamentId + '/' + stepId} {...resource} />;
}

type Data = {
  bracket: Awaited<ReturnType<ReturnType<typeof bracketPredictionsApi>['get']>>;
  tournament: Awaited<ReturnType<typeof getTournament>>;
  identities: Awaited<ReturnType<typeof loadIdentities>>['identities'];
};

function roundKey(match: BracketMatch) {
  return [match.bracket, match.round].join(':');
}

function BracketEditor({
  data,
  loading,
  error,
  refreshing,
  reload,
  setData,
}: {
  data: Data | null;
  loading: boolean;
  error: string;
  refreshing: boolean;
  reload: (refresh?: boolean, afterPending?: boolean) => Promise<void>;
  setData: React.Dispatch<React.SetStateAction<Data | null>>;
}) {
  const { t, i18n } = useTranslation();
  const { token } = useAuth();
  const insets = useSafeAreaInsets();
  const available = useApiAvailable();
  const [draft, setDraft] = useState<Record<string, string> | null>(null);
  const [editing, setEditing] = useState<ReadonlySet<string>>(new Set());
  const [notice, setNotice] = useState('');
  const [writeError, setWriteError] = useState('');
  const [serverLocked, setServerLocked] = useState(false);
  const [corrected, setCorrected] = useState(false);
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const settled = useRef(new Map<string, string>());
  const bracket = data?.bracket;
  const locked = Boolean(bracket?.locked || serverLocked);
  usePredictionDeadline(locked ? null : bracket?.locks_at, reload);

  useEffect(() => {
    if (!bracket?.locked) return;
    let changed = false;
    for (const match of bracket.matches) {
      if (!match.outcome || match.outcome === 'pending') continue;
      const current = [match.outcome, match.awarded_points].join(':');
      const previous = settled.current.get(match.id);
      if (previous !== undefined && previous !== current) changed = true;
      settled.current.set(match.id, current);
    }
    if (changed) queueMicrotask(() => setCorrected(true));
  }, [bracket]);

  if (!data || !bracket) {
    return (
      <ScreenState
        loading={loading}
        error={Boolean(error)}
        message={t(error || 'common.loading')}
        onRetry={() => void reload(true)}
      />
    );
  }
  const { tournament, identities } = data;
  const saved = savedBracketPicks(bracket.matches);
  const selected = locked ? saved : (draft ?? saved);
  const { rows, picks, total } = resolveBracketDraft(bracket.matches, selected);
  const matchNumbers = new Map(
    bracket.matches.map((match, index) => [match.id, index + 1]),
  );
  const grouped = new Map<string, typeof rows>();
  for (const row of rows) {
    const group = grouped.get(roundKey(row.match));
    if (group) group.push(row);
    else grouped.set(roundKey(row.match), [row]);
  }
  const resolveName = (id: string) =>
    identities[id]?.name ?? t('steps.unknownParticipant');
  const identity = (id: string) =>
    identities[id] ?? { participant_id: id, name: resolveName(id) };
  const formattedPoints = (points: number) =>
    points.toLocaleString(i18n.language);
  const pointsLabel = (points: number) =>
    t('predictions.points', { points: formattedPoints(points) });
  const title = t('predictions.bracketV2.playoffs');
  const date = bracket.locks_at
    ? formatTournamentDate(bracket.locks_at, i18n.language)
    : undefined;
  const hasSaved = Object.keys(saved).length > 0;
  const canWrite = Boolean(available && !locked && !busy && !error);
  const canSave = canWrite && picks.length === total && total > 0;
  const awarded = bracket.matches.reduce(
    (sum, match) => sum + (match.awarded_points ?? 0),
    0,
  );

  async function submit() {
    if (!token || !bracket || !canSave || writing.current) return;
    writing.current = true;
    setBusy(true);
    setWriteError('');
    setNotice('');
    try {
      const updated = await bracketPredictionsApi(token).save(
        tournament.id,
        bracket.step_id,
        picks,
      );
      setData((current) => current && { ...current, bracket: updated });
      setDraft(null);
      setEditing(new Set());
      setNotice('predictions.bracketV2.saved');
      await reload(true, true);
    } catch (caught) {
      const key = predictionError(caught);
      setWriteError(key);
      if (key === 'predictions.closedWhileEditing') {
        setServerLocked(true);
        setDraft(null);
        await reload(true, true);
      }
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  return (
    <View className="flex-1 bg-background">
      <ScrollView
        contentContainerClassName="gap-3 px-4 py-4"
        contentContainerStyle={
          locked ? { paddingBottom: insets.bottom + 16 } : undefined
        }
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void reload(true, true)}
          />
        }
      >
        <PredictionHero
          eyebrow={tournament.name}
          title={title}
          detail={
            date &&
            t(
              locked
                ? 'predictions.bracketV2.closedAt'
                : 'predictions.bracketV2.closesAt',
              { date },
            )
          }
          status={
            locked
              ? t('predictions.locked')
              : t('predictions.bracketV2.matches', { count: total })
          }
        >
          {locked ? (
            <Text className="mt-2 text-3xl font-extrabold text-white">
              {formattedPoints(awarded)}{' '}
              <Text className="text-sm font-bold text-white">
                {t('predictions.bracketV2.pointsAwarded')}
              </Text>
            </Text>
          ) : (
            <BracketProgress picked={picks.length} total={total} />
          )}
        </PredictionHero>
        {writeError || error ? (
          <FormMessage>{t(writeError || error)}</FormMessage>
        ) : null}
        {notice ? <FormMessage success>{t(notice)}</FormMessage> : null}
        {locked && !hasSaved ? (
          <Text variant="muted">{t('predictions.bracketV2.noBracket')}</Text>
        ) : null}
        {[...grouped].map(([key, round], index) => {
          const first = round[0].match;
          const editable = round.filter(({ bye }) => !bye);
          const complete = editable.every(({ winner }) => winner);
          const expanded = !locked && (!complete || editing.has(key));
          const competition = first.bracket
            ? t('matches.region.' + first.bracket)
            : undefined;
          const final =
            !competition && index === grouped.size - 1 && round.length === 1;
          const semifinal =
            !competition && index === grouped.size - 2 && round.length === 2;
          const roundName =
            competition ??
            (final
              ? t('predictions.bracketV2.final')
              : semifinal
                ? t('predictions.bracketV2.semifinals')
                : '');
          const roundLabel = t('matches.roundNumber', {
            round: first.round ?? index + 1,
          });
          const roundPoints = editable.reduce(
            (sum, { match }) => sum + match.points,
            0,
          );
          const gained = editable.reduce(
            (sum, { match }) => sum + (match.awarded_points ?? 0),
            0,
          );
          const equalPoints = editable.every(
            ({ match }) => match.points === first.points,
          );
          const bar = locked
            ? t('predictions.bracketV2.pointsOf', {
                gained: formattedPoints(gained),
                total: formattedPoints(roundPoints),
              })
            : editable.length > 1 && equalPoints
              ? t('predictions.bracketV2.pointsPerMatch', {
                  points: formattedPoints(first.points),
                })
              : pointsLabel(roundPoints);
          return (
            <PredictionCard
              key={key}
              icon={final ? RankingIcon : ArrowUpRight01Icon}
              scope={[roundLabel, roundName].filter(Boolean).join(' · ')}
              detail={locked ? pointsLabel(roundPoints) : title}
              points={bar}
            >
              <Text accessibilityRole="header" className="text-base font-bold">
                {locked
                  ? t(
                      final
                        ? 'predictions.bracketV2.yourChampion'
                        : 'predictions.bracketV2.yourWinners',
                    )
                  : expanded
                    ? t(
                        final
                          ? 'predictions.bracketV2.pickChampion'
                          : 'predictions.bracketV2.pickWinners',
                      )
                    : t('predictions.bracketV2.winnersChosen', {
                        count: editable.length,
                      })}
              </Text>
              {round.map(({ match, choices, winner, bye }, matchIndex) => {
                const label =
                  t('matches.number', {
                    number: matchNumbers.get(match.id) ?? matchIndex + 1,
                  }) +
                  (match.conditional
                    ? ' · ' + t('predictions.bracketV2.conditional')
                    : '');
                const savedWinner = match.winner_id ?? winner;
                if (locked || !expanded || bye) {
                  const pickedId = locked ? savedWinner : winner;
                  return (
                    <View
                      key={match.id}
                      className="min-h-11 flex-row flex-wrap items-center gap-2 border-b border-border py-1.5"
                    >
                      {pickedId ? (
                        <ParticipantEmblem
                          participant={identity(pickedId)}
                          size="choice"
                        />
                      ) : null}
                      <View className="min-w-[30%] flex-1">
                        <Text className="text-sm font-bold">
                          {pickedId ? resolveName(pickedId) : label}
                        </Text>
                        <Text variant="muted" className="text-xs">
                          {bye
                            ? t('predictions.bracketV2.bye')
                            : locked && match.outcome
                              ? label +
                                ' · ' +
                                t('predictions.outcome.' + match.outcome)
                              : pickedId &&
                                  choices.some((id) => id && id !== pickedId)
                                ? t('predictions.bracketV2.against', {
                                    name: resolveName(
                                      choices.find(
                                        (id) => id && id !== pickedId,
                                      )!,
                                    ),
                                  })
                                : label}
                        </Text>
                      </View>
                      {locked &&
                      match.outcome &&
                      match.outcome !== 'pending' ? (
                        <Text className="text-sm font-bold text-primary-text">
                          {((match.awarded_points ?? 0) > 0 ? '+' : '') +
                            pointsLabel(match.awarded_points ?? 0)}
                        </Text>
                      ) : null}
                    </View>
                  );
                }
                return (
                  <View key={match.id} className="gap-1.5">
                    <Text variant="muted" className="text-xs">
                      {label}
                    </Text>
                    {choices.every(Boolean) ? (
                      choices.map(
                        (id) =>
                          id && (
                            <PredictionChoice
                              key={id}
                              label={resolveName(id)}
                              accessibilityLabel={
                                label + ' · ' + resolveName(id)
                              }
                              participant={identity(id)}
                              selected={winner === id}
                              disabled={!canWrite}
                              onPress={() =>
                                setDraft(
                                  updateBracketDraft(
                                    bracket.matches,
                                    selected,
                                    match.id,
                                    id,
                                  ),
                                )
                              }
                            />
                          ),
                      )
                    ) : (
                      <Text variant="muted">
                        {t('predictions.bracketV2.waitForPrevious')}
                      </Text>
                    )}
                    {!equalPoints ? (
                      <Text variant="muted">{pointsLabel(match.points)}</Text>
                    ) : null}
                  </View>
                );
              })}
              {!locked && complete && editable.length ? (
                <Button
                  variant="ghost"
                  className="self-start px-0"
                  accessibilityState={{ expanded }}
                  onPress={() =>
                    setEditing((previous) => {
                      const next = new Set(previous);
                      if (next.has(key)) next.delete(key);
                      else next.add(key);
                      return next;
                    })
                  }
                >
                  <Text className="text-primary-text">
                    {t(
                      expanded
                        ? 'predictions.bracketV2.collapseRound'
                        : 'predictions.bracketV2.editRound',
                      { round: roundName || roundLabel },
                    )}
                  </Text>
                </Button>
              ) : null}
            </PredictionCard>
          );
        })}
        {corrected ? (
          <FormMessage success>
            {t('predictions.bracketV2.corrected')}
          </FormMessage>
        ) : null}
      </ScrollView>
      {!locked ? (
        <View
          className="border-t border-border bg-card px-4 pt-2"
          style={{ paddingBottom: insets.bottom + 8 }}
        >
          <Button disabled={!canSave} onPress={() => void submit()}>
            <Text>{t('predictions.bracketV2.save')}</Text>
          </Button>
        </View>
      ) : null}
    </View>
  );
}
