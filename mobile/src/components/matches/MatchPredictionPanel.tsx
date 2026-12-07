import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { Button } from '@/components/ui/button';
import { FormMessage, ScreenState } from '@/components/ui/feedback';
import { Text } from '@/components/ui/text';
import { isApiAvailable, useApiAvailable } from '@/lib/api-availability';
import { useAuth } from '@/features/auth/session';
import { useGameResource } from '@/features/games/use-game-resource';
import type { Match } from '@/features/matches/types';
import {
  predictionError,
  predictionsApi,
  type MatchPrediction,
  type PredictionInput,
} from '@/features/predictions/api';
import { useLiveUpdates } from '@/features/predictions/live';
import type { StepMatchType } from '@/features/steps/types';
import { useTranslation } from '@/i18n';

// The server batches WebSocket broadcasts. Recover even when its notification is lost.
const RECONCILE_TIMEOUT = 1500;

const predictionEvents = [
  'predictions.updated',
  'pickem.resolved',
  'tournament.updated',
];

interface Draft {
  winner: string;
  ranking: string[];
  losingGames: number | null;
}

interface Props {
  tournamentId: string;
  match: Match;
  type: StepMatchType;
  names: Record<string, string>;
  live?: boolean;
  readOnly?: boolean;
}

function fromPrediction(prediction: MatchPrediction | null): Draft {
  return {
    winner: prediction?.winner_id ?? '',
    ranking: prediction?.ranking ?? [],
    losingGames: prediction?.score?.loser_games ?? null,
  };
}

function useCountdown(deadline: string | null, onExpiry: () => unknown) {
  const timestamp = deadline ? Date.parse(deadline) : NaN;
  const [remaining, setRemaining] = useState<number | null>(null);
  const expiry = useRef(onExpiry);
  useEffect(() => {
    expiry.current = onExpiry;
  }, [onExpiry]);
  useEffect(() => {
    if (!Number.isFinite(timestamp)) return;
    let lastCheck = 0;
    function tick() {
      const now = Date.now();
      const seconds = Math.max(0, Math.ceil((timestamp - now) / 1000));
      // Use minute precision until the final minute to limit accessibility tree updates.
      setRemaining(seconds > 60 ? Math.ceil(seconds / 60) * 60 : seconds);
      if (seconds === 0 && now - lastCheck >= 15_000) {
        lastCheck = now;
        void expiry.current();
      }
    }
    const initialTick = setTimeout(tick, 0);
    const interval = setInterval(tick, 1_000);
    return () => {
      clearTimeout(initialTick);
      clearInterval(interval);
    };
  }, [timestamp]);
  return Number.isFinite(timestamp) ? remaining : null;
}

export function MatchPredictionPanel({
  tournamentId,
  match,
  type,
  names,
  live = true,
  readOnly = false,
}: Props) {
  const { token } = useAuth();
  const { t, i18n } = useTranslation();
  const load = useCallback(
    async (accessToken: string) => {
      const api = predictionsApi(accessToken);
      const [mine, summary] = await Promise.all([
        api.mine(tournamentId, match.id),
        api.summary(tournamentId, match.id),
      ]);
      return { mine, summary };
    },
    [tournamentId, match.id],
  );
  const { data, loading, error, reload, setData } = useGameResource(
    load,
    predictionError,
  );
  const focus = useRef<{ reload: typeof reload } | null>(null);
  const pendingWrite = useRef<{
    observed: boolean;
    committed: boolean;
    timer?: ReturnType<typeof setTimeout>;
  } | null>(null);
  const reconcile = useCallback(() => {
    clearTimeout(pendingWrite.current?.timer);
    pendingWrite.current = null;
    void focus.current?.reload(false, true);
  }, []);
  useFocusEffect(
    useCallback(() => {
      focus.current = { reload };
      return () => {
        focus.current = null;
        clearTimeout(pendingWrite.current?.timer);
        pendingWrite.current = null;
      };
    }, [reload]),
  );
  const connected = useLiveUpdates(
    live ? `tournament:${tournamentId}` : undefined,
    predictionEvents,
    () => {
      const pending = pendingWrite.current;
      if (!pending || pending.committed) {
        reconcile();
      } else {
        pending.observed = true;
        // A slow write must not hold back a concurrent update indefinitely.
        pending.timer ??= setTimeout(reconcile, RECONCILE_TIMEOUT);
      }
    },
    match.id,
  );
  const [draft, setDraft] = useState<Draft | null>(null);
  const [notice, setNotice] = useState('');
  const [writeError, setWriteError] = useState('');
  const [lockedOnWrite, setLockedOnWrite] = useState(false);
  const [busy, setBusy] = useState(false);
  const operation = useRef(false);
  const available = useApiAvailable();
  const writeDisabled = readOnly || !available || Boolean(error);
  const writeDisabledRef = useRef(writeDisabled);
  useEffect(() => {
    writeDisabledRef.current = writeDisabled;
  }, [writeDisabled]);
  const locked = Boolean(
    data?.summary.locked || data?.mine?.locked || lockedOnWrite,
  );
  const remaining = useCountdown(
    data && !locked ? match.scheduled_at : null,
    reload,
  );
  if (!data) {
    return (
      <ScreenState
        loading={loading}
        error={Boolean(error)}
        message={t(error || 'common.loading')}
        onRetry={error ? () => void reload() : undefined}
      />
    );
  }

  const { mine, summary } = data;
  const selection = draft ?? fromPrediction(mine);
  const wins = summary.score_wins_required;
  const participants = match.participants.map(
    ({ participant_id }) => participant_id,
  );
  const eligible = new Set(participants);
  const winner = eligible.has(selection.winner) ? selection.winner : '';
  const ranking = selection.ranking.filter((id) => eligible.has(id));
  const selectedScore = selection.losingGames;
  const enoughParticipants = eligible.size >= 2;
  const canSave =
    !busy &&
    !writeDisabled &&
    !locked &&
    enoughParticipants &&
    (type === 'duel' ? Boolean(winner) : ranking.length > 0);
  const name = (id: string) => names[id] ?? t('steps.unknownParticipant');
  const formatPoints = (points: number) => points.toLocaleString(i18n.language);
  const percent = new Intl.NumberFormat(i18n.language, { style: 'percent' });

  async function mutate(remove: boolean) {
    if (
      !token ||
      !isApiAvailable() ||
      writeDisabledRef.current ||
      locked ||
      operation.current ||
      (!remove && !canSave)
    )
      return;
    operation.current = true;
    const scope = focus.current;
    const pending = {
      observed: Boolean(pendingWrite.current),
      committed: false,
      timer: undefined as ReturnType<typeof setTimeout> | undefined,
    };
    clearTimeout(pendingWrite.current?.timer);
    pendingWrite.current = pending;
    setBusy(true);
    setNotice('');
    setWriteError('');
    const api = predictionsApi(token);
    try {
      let saved: MatchPrediction | null = null;
      if (remove) {
        await api.remove(tournamentId, match.id);
      } else {
        const body: PredictionInput =
          type === 'duel'
            ? {
                winner_id: winner,
                ...(wins && selectedScore !== null && selectedScore < wins
                  ? {
                      score: { winner_games: wins, loser_games: selectedScore },
                    }
                  : {}),
              }
            : { ranking };
        saved = await api.save(tournamentId, match.id, body);
      }
      if (focus.current !== scope) return;
      setData((current) => current && { ...current, mine: saved });
      pending.committed = true;
      if (!connected || pending.observed || pendingWrite.current !== pending) {
        reconcile();
      } else {
        pending.timer = setTimeout(reconcile, RECONCILE_TIMEOUT);
      }
      setDraft(null);
      setNotice(remove ? 'predictions.deleted' : 'predictions.saved');
    } catch (caught) {
      if (focus.current !== scope) return;
      const key = predictionError(caught);
      setWriteError(key);
      if (key === 'predictions.closedWhileEditing') {
        setLockedOnWrite(true);
        reconcile();
      } else if (
        pending.observed ||
        key === 'errors.forbidden' ||
        key === 'errors.unauthorized' ||
        key === 'predictions.unavailable'
      ) {
        reconcile();
      } else if (pendingWrite.current === pending) {
        clearTimeout(pending.timer);
        pendingWrite.current = null;
      }
    } finally {
      operation.current = false;
      setBusy(false);
    }
  }

  function confirmRemove() {
    Alert.alert(t('predictions.delete'), t('predictions.confirmDelete'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('predictions.delete'),
        style: 'destructive',
        onPress: () => void mutate(true),
      },
    ]);
  }

  function toggleRank(id: string) {
    setDraft({
      ...selection,
      ranking: ranking.includes(id)
        ? ranking.filter((participant) => participant !== id)
        : [...ranking, id],
    });
  }

  const resolved = mine && mine.outcome !== 'pending';
  let countdown = t('predictions.open');
  if (remaining === 0) {
    countdown = t('predictions.checkingDeadline');
  } else if (remaining !== null && remaining > 0) {
    if (remaining >= 3600) {
      countdown = t('predictions.countdownHours', {
        hours: Math.floor(remaining / 3600),
        minutes: Math.floor((remaining % 3600) / 60),
      });
    } else if (remaining >= 60) {
      countdown = t('predictions.countdownMinutes', {
        minutes: remaining / 60,
      });
    } else {
      countdown = t('predictions.countdown', { seconds: remaining });
    }
  }

  return (
    <View className="gap-3">
      <View className="flex-row flex-wrap items-center justify-between gap-2">
        <Text accessibilityRole="header" className="font-semibold">
          {t('predictions.yourPrediction')}
        </Text>
        <Text
          className="rounded-full bg-muted px-3 py-1"
          accessibilityLiveRegion={locked ? 'polite' : 'none'}
        >
          {resolved
            ? t(`predictions.outcome.${mine.outcome}`)
            : locked
              ? t('predictions.locked')
              : countdown}
        </Text>
      </View>
      {writeError || error ? (
        <FormMessage>{t(writeError || error)}</FormMessage>
      ) : null}
      {notice ? <FormMessage success>{t(notice)}</FormMessage> : null}
      {locked ? (
        <>
          {mine?.winner_id ? (
            <Text>
              {name(mine.winner_id)}
              {mine.score
                ? ` · ${mine.score.winner_games}–${mine.score.loser_games}`
                : ''}
            </Text>
          ) : null}
          {mine?.ranking?.map((id, index) => (
            <Text key={id}>
              {t('predictions.position', { rank: index + 1, name: name(id) })}
            </Text>
          ))}
          <Text
            className={resolved ? 'font-semibold' : 'text-muted-foreground'}
          >
            {resolved
              ? t('predictions.points', { points: formatPoints(mine.points) })
              : t(
                  mine
                    ? 'predictions.awaitingResult'
                    : 'predictions.noMatchPrediction',
                )}
          </Text>
          {resolved && mine.score && mine.points === 15 ? (
            <Text variant="muted">{t('predictions.exactBonusEarned')}</Text>
          ) : null}
        </>
      ) : enoughParticipants ? (
        <>
          <Text variant="muted">
            {t(
              type === 'duel'
                ? 'predictions.winnerHelp'
                : 'predictions.rankingHelp',
            )}
          </Text>
          {(type === 'ffa'
            ? [
                ...ranking,
                ...participants.filter((id) => !ranking.includes(id)),
              ]
            : participants
          ).map((id) => {
            const rank = ranking.indexOf(id);
            const selected = type === 'duel' ? winner === id : rank >= 0;
            const label =
              rank >= 0
                ? t('predictions.position', { rank: rank + 1, name: name(id) })
                : name(id);
            return (
              <Button
                key={id}
                variant={selected ? 'secondary' : 'outline'}
                className="min-h-12 justify-start py-2"
                accessibilityState={{ selected }}
                accessibilityLabel={
                  type === 'ffa'
                    ? t(
                        selected
                          ? 'predictions.removeRank'
                          : 'predictions.addRank',
                        { name: label },
                      )
                    : label
                }
                disabled={busy || writeDisabled}
                onPress={() =>
                  type === 'duel'
                    ? setDraft({
                        ...selection,
                        winner: id,
                        losingGames: winner === id ? selectedScore : null,
                      })
                    : toggleRank(id)
                }
              >
                <Text>{label}</Text>
              </Button>
            );
          })}
          {type === 'duel' && winner && wins ? (
            <View className="gap-2">
              <Text className="font-medium">{t('predictions.exactScore')}</Text>
              <Text variant="muted">
                {t('predictions.scoreOrder', {
                  winner: name(winner),
                  opponent: name(
                    participants.find((id) => id !== winner) ?? '',
                  ),
                })}
              </Text>
              <View className="flex-row flex-wrap gap-2">
                {[null, ...Array.from({ length: wins }, (_, i) => i)].map(
                  (games) => (
                    <Button
                      key={games ?? 'none'}
                      variant={
                        games === selectedScore ? 'secondary' : 'outline'
                      }
                      className="min-h-12"
                      disabled={busy || writeDisabled}
                      accessibilityState={{ selected: games === selectedScore }}
                      onPress={() =>
                        setDraft({ ...selection, losingGames: games })
                      }
                    >
                      <Text>
                        {games === null
                          ? t('predictions.winnerOnly')
                          : `${wins}–${games}`}
                      </Text>
                    </Button>
                  ),
                )}
              </View>
            </View>
          ) : null}
          <Button
            disabled={!canSave}
            className="min-h-12 py-2"
            onPress={() => void mutate(false)}
          >
            <Text>{t(mine ? 'predictions.update' : 'predictions.save')}</Text>
          </Button>
          {mine ? (
            <Button
              variant="ghost"
              disabled={busy || writeDisabled}
              className="min-h-12 py-2"
              onPress={confirmRemove}
            >
              <Text className="text-destructive">
                {t('predictions.delete')}
              </Text>
            </Button>
          ) : null}
        </>
      ) : (
        <Text variant="muted">{t('predictions.waitForParticipants')}</Text>
      )}
      {summary.locked ? (
        <View className="gap-2 border-t border-border pt-3">
          <Text accessibilityRole="header" className="font-semibold">
            {t(
              type === 'ffa'
                ? 'predictions.communityFfa'
                : 'predictions.community',
            )}
          </Text>
          <Text variant="muted">
            {t('predictions.voteCount', { count: summary.count })}
          </Text>
          {Object.entries(summary.distribution)
            .sort((a, b) => b[1] - a[1])
            .map(([id, votes]) => {
              const share = percent.format(votes / Math.max(1, summary.count));
              return (
                <View key={id} className="gap-1">
                  <View className="flex-row justify-between gap-3">
                    <Text className="flex-1">{name(id)}</Text>
                    <Text className="font-semibold">{share}</Text>
                  </View>
                  <View
                    className="h-2 overflow-hidden rounded-full bg-muted"
                    importantForAccessibility="no-hide-descendants"
                  >
                    <View
                      className="h-full rounded-full bg-primary"
                      style={{
                        width: `${Math.min(100, (votes * 100) / Math.max(1, summary.count))}%`,
                      }}
                    />
                  </View>
                </View>
              );
            })}
        </View>
      ) : null}
    </View>
  );
}
