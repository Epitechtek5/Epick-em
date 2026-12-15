import { useCallback, useEffect, useRef, useState } from 'react';
import { FlatList, RefreshControl, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import ArrowUpRight01Icon from '@hugeicons/core-free-icons/ArrowUpRight01Icon';
import ChampionIcon from '@hugeicons/core-free-icons/ChampionIcon';
import Flag03Icon from '@hugeicons/core-free-icons/Flag03Icon';
import HashtagIcon from '@hugeicons/core-free-icons/HashtagIcon';
import HelpCircleIcon from '@hugeicons/core-free-icons/HelpCircleIcon';
import RankingIcon from '@hugeicons/core-free-icons/RankingIcon';
import { ParticipantEmblem } from '@/components/agenda/ParticipantEmblem';
import { FriendPicks } from '@/components/predictions/FriendPicks';
import { PickemAnswerEditor } from '@/components/predictions/PickemAnswerEditor';
import {
  PredictionCard,
  PredictionHero,
  PredictionSaved,
  type PredictionParticipant,
} from '@/components/predictions/PredictionCards';
import { Button } from '@/components/ui/button';
import { FormMessage, ScreenState } from '@/components/ui/feedback';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { useAuth } from '@/features/auth/session';
import { useGameResource } from '@/features/games/use-game-resource';
import { loadIdentities } from '@/features/matches/context';
import {
  predictionError,
  predictionsApi,
  type PickemAnswer,
  type PickemQuestion,
} from '@/features/predictions/api';
import { useLiveUpdates } from '@/features/predictions/live';
import {
  answerInput,
  awardChanged,
  correctAnswer,
  describeAnswer,
  initialDraft,
  questionStatus,
  type PickemDraft,
} from '@/features/predictions/pickem';
import {
  pickemDeadline,
  pickemLabels,
  summarizeAnswer,
} from '@/features/predictions/pickem-labels';
import { listGameStats } from '@/features/stats/api';
import { listSteps } from '@/features/steps/api';
import type { TournamentStep } from '@/features/steps/types';
import { getTournament } from '@/features/tournaments/api';
import { externalApi } from '@/features/tournaments/external';
import { getGame } from '@/features/games/api';
import type { Tournament } from '@/features/tournaments/types';
import { useTranslation } from '@/i18n';
import { ApiError, invalidateQueries } from '@/lib/api';
import { useApiAvailable } from '@/lib/api-availability';

const events = [
  'pickem.resolved',
  'pickem.question_cancelled',
  'predictions.updated',
  'tournament.updated',
  'tournament.deleted',
];

const icons = {
  tournament_winner: ChampionIcon,
  top_scorer: ChampionIcon,
  step_qualifiers: ArrowUpRight01Icon,
  most_picked: Flag03Icon,
  total: HashtagIcon,
  ranking: RankingIcon,
  yes_no: HelpCircleIcon,
} satisfies Record<PickemQuestion['kind'], typeof ChampionIcon>;

async function fillLegacyOptions(
  token: string,
  tournament: Tournament,
  questions: PickemQuestion[],
  imported: boolean,
): Promise<PickemQuestion[]> {
  if (
    imported ||
    !questions.some(
      (question) => question.params.stat && question.stat_label === undefined,
    )
  ) {
    return questions;
  }
  const stats = await listGameStats(token, tournament.game_id).catch(
    (error: unknown) => {
      if (error instanceof ApiError && error.status === 404) return [];
      throw error;
    },
  );
  const statByKey = new Map(stats.map((stat) => [stat.key, stat]));
  return questions.map((question) => {
    if (!question.params.stat) return question;
    const stat = statByKey.get(question.params.stat);
    return {
      ...question,
      options:
        question.options ??
        (question.kind === 'most_picked' ? stat?.options : undefined),
      stat_label: question.stat_label ?? stat?.name,
    };
  });
}

async function competitionGameName(token: string, tournament: Tournament) {
  if (tournament.game_name || !tournament.game_id) return tournament.game_name;
  try {
    return (await getGame(token, tournament.game_id)).name;
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) throw error;
    return null;
  }
}

function isAvailable(question: PickemQuestion) {
  return (
    question.supported !== false &&
    (question.kind !== 'most_picked' || Boolean(question.options?.length))
  );
}

interface CorrectionSnapshot {
  questions?: PickemQuestion[];
  answers: ReadonlyMap<string, PickemAnswer>;
  corrected: ReadonlySet<string>;
}

function useCorrections(questions?: PickemQuestion[]) {
  const [previous, setPrevious] = useState<CorrectionSnapshot>(() => ({
    answers: new Map(),
    corrected: new Set(),
  }));
  if (!questions || previous.questions === questions) return previous.corrected;

  const answers = new Map<string, PickemAnswer>();
  const corrected = new Set(previous.corrected);
  for (const { my_answer: answer } of questions) {
    if (!answer || answer.outcome === 'pending') continue;
    const before = previous.answers.get(answer.id);
    if (before && awardChanged(before, answer)) corrected.add(answer.id);
    answers.set(answer.id, answer);
  }
  setPrevious({ questions, answers, corrected });
  return corrected;
}

export default function PickemScreen() {
  const { tournamentId, questionId } = useLocalSearchParams<{
    tournamentId: string;
    questionId?: string;
  }>();
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const refreshPath = '/tournaments/' + tournamentId + '/pickem';
  const load = useCallback(
    async (token: string) => {
      const [questions, tournament, source] = await Promise.all([
        predictionsApi(token).questions(tournamentId),
        getTournament(token, tournamentId),
        externalApi(token).source(tournamentId, false),
      ]);
      const imported = Boolean(source?.provider || tournament.source_provider);
      const [identities, steps, withOptions, gameName] = await Promise.all([
        questions.length ? loadIdentities(token, tournamentId) : null,
        questions.some((question) => question.kind === 'step_qualifiers')
          ? listSteps(token, tournamentId)
          : [],
        fillLegacyOptions(token, tournament, questions, imported),
        competitionGameName(token, tournament),
      ]);
      return {
        questions: withOptions,
        tournament,
        identities,
        steps,
        gameName,
        imported,
      };
    },
    [tournamentId],
  );
  const { data, error, loading, refreshing, reload, setData } = useGameResource(
    load,
    predictionError,
    refreshPath,
  );
  const refresh = useCallback(() => {
    invalidateQueries(refreshPath);
    return reload(false, true);
  }, [refreshPath, reload]);
  useLiveUpdates('tournament:' + tournamentId, events, refresh);

  const questions = data?.questions;
  const recalculated = useCorrections(questions);

  useEffect(() => {
    if (!questions) return;
    const now = Date.now();
    const deadlines = questions.flatMap((question) => {
      if (question.locked && !question.upcoming) return [];
      const date = Date.parse(
        question.upcoming ? question.opens_at : question.locks_at,
      );
      return date > now ? [date] : [];
    });
    if (!deadlines.length) return;
    const delay = Math.min(Math.min(...deadlines) - now, 2_147_483_647);
    const timer = setTimeout(() => void refresh(), delay);
    return () => clearTimeout(timer);
  }, [questions, refresh]);

  const choices =
    data?.identities?.participants.map((participant) => participant.id) ?? [];
  const visible = questions?.filter((question) =>
    questionId
      ? question.id === questionId
      : isAvailable(question) ||
        question.my_answer ||
        questionStatus(question) !== 'pending',
  );
  const isTeam = data?.tournament.participant_type === 'team';
  const subtitle = [
    data?.gameName,
    t(
      data?.imported
        ? 'pickemV2.competitionImported'
        : isTeam
          ? 'pickemV2.competitionTeam'
          : 'pickemV2.competitionSolo',
    ),
  ]
    .filter(Boolean)
    .join(' · ');
  function participant(id: string): PredictionParticipant {
    return (
      data?.identities?.identities?.[id] ?? {
        participant_id: id,
        name: data?.identities?.names[id] ?? t('steps.unknownParticipant'),
      }
    );
  }

  return (
    <FlatList
      className="flex-1 bg-background"
      contentContainerClassName="gap-3 px-4 pt-4"
      contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
      data={visible}
      keyExtractor={(question) => question.id}
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => void reload(true, true)}
        />
      }
      ListHeaderComponent={
        data ? (
          <View className="gap-2">
            {!questionId && (
              <View className="flex-row items-center gap-2.5">
                <View className="h-11 w-11 items-center justify-center rounded-xl bg-accent">
                  <Icon icon={ChampionIcon} tone="primary" size={23} />
                </View>
                <View className="min-w-0 flex-1">
                  <Text
                    accessibilityRole="header"
                    className="text-2xl font-bold tracking-tight"
                  >
                    {data.tournament.name}
                  </Text>
                  <Text variant="muted" className="text-xs">
                    {subtitle}
                  </Text>
                </View>
              </View>
            )}
            {error ? <FormMessage>{t(error)}</FormMessage> : null}
          </View>
        ) : undefined
      }
      ListFooterComponent={
        questionId && data ? (
          <Button
            variant="link"
            onPress={() => router.setParams({ questionId: undefined })}
          >
            <Text>{t('spectators.allQuestions')}</Text>
          </Button>
        ) : undefined
      }
      ListEmptyComponent={
        <ScreenState
          loading={loading}
          error={Boolean(error)}
          message={t(
            error ||
              (loading
                ? 'common.loading'
                : questionId
                  ? 'spectators.missingQuestion'
                  : 'predictions.emptyPickem'),
          )}
          onRetry={error ? () => void reload(true, true) : undefined}
        />
      }
      renderItem={({ item }) => (
        <QuestionCard
          focused={Boolean(questionId)}
          question={item}
          tournamentId={tournamentId}
          tournamentName={data?.tournament.name ?? ''}
          isTeam={isTeam}
          choices={choices}
          participant={participant}
          step={data?.steps.find((step) => step.id === item.params.step_id)}
          reload={refresh}
          recalculated={recalculated.has(item.my_answer?.id ?? '')}
          onSaved={(answer) =>
            setData(
              (current) =>
                current && {
                  ...current,
                  questions: current.questions.map((question) =>
                    question.id === item.id
                      ? { ...question, my_answer: answer }
                      : question,
                  ),
                },
            )
          }
        />
      )}
    />
  );
}

interface QuestionCardProps {
  focused: boolean;
  question: PickemQuestion;
  tournamentId: string;
  tournamentName: string;
  choices: string[];
  participant: (id: string) => PredictionParticipant;
  step?: TournamentStep;
  isTeam: boolean;
  recalculated: boolean;
  reload: () => Promise<void>;
  onSaved: (answer: PickemAnswer) => void;
}

function QuestionCard({
  focused,
  question,
  tournamentId,
  tournamentName,
  choices,
  participant,
  step,
  isTeam,
  recalculated,
  reload,
  onSaved,
}: QuestionCardProps) {
  const { token } = useAuth();
  const { t, i18n } = useTranslation();
  const available = useApiAvailable();
  const [edited, setDraft] = useState<PickemDraft>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [lockedOnWrite, setLockedOnWrite] = useState(false);
  const operation = useRef(false);
  const saved = question.my_answer;
  const draft = edited === undefined ? initialDraft(question, saved) : edited;
  const status = questionStatus(question);
  const locked = question.locked || lockedOnWrite || status !== 'pending';
  const input = answerInput(question, draft, choices);
  const canEdit = !locked && isAvailable(question);
  const canSave = canEdit && Boolean(input) && available && !busy;
  const { scope, heading, numericLabel } = pickemLabels(
    question,
    tournamentName,
    step,
    t,
  );

  const summarize = (answer: ReturnType<typeof describeAnswer>) =>
    summarizeAnswer(answer, question, participant, t, i18n.language);

  async function submit() {
    if (!token || !canSave || !input || operation.current) return;
    operation.current = true;
    setBusy(true);
    setError('');
    try {
      const answer = await predictionsApi(token).answer(
        tournamentId,
        question.id,
        input,
      );
      onSaved(answer);
      setDraft(undefined);
      await reload();
    } catch (caught) {
      const key = predictionError(caught);
      setError(key);
      if (key === 'predictions.closedWhileEditing') {
        setLockedOnWrite(true);
        void reload();
      }
    } finally {
      operation.current = false;
      setBusy(false);
    }
  }

  const date = pickemDeadline(
    question.upcoming ? question.opens_at : question.locks_at,
    i18n.language,
    t,
  );
  const outcome = saved?.outcome ?? 'pending';
  const awarded = outcome !== 'pending';
  let detail = date;
  if (question.upcoming) detail = t('predictions.pickemOpens', { date });
  else if (status === 'resolved' && awarded) {
    detail = t('pickemV2.resolvedDetail', {
      status: t('predictions.outcome.' + outcome),
    });
  } else if (status === 'resolved')
    detail = t('predictions.resolved') + ' · ' + date;
  else if (locked) detail = t('pickemV2.closedDetail', { date });

  const savedDisplay = describeAnswer(saved?.answer);
  const resolvedDisplay = describeAnswer(correctAnswer(question));
  const resolvedLabel = summarize(resolvedDisplay);
  const points =
    status === 'cancelled'
      ? 0
      : awarded && saved
        ? saved.points
        : question.points;
  const pointsLabel = t('pickemV2.points', {
    count: points,
    points:
      (awarded && points > 0 ? '+' : '') + points.toLocaleString(i18n.language),
  });

  return (
    <PredictionCard
      hero={
        focused && (
          <PredictionHero
            eyebrow={tournamentName + ' · ' + t('predictions.pickem')}
            title={heading}
          />
        )
      }
      icon={icons[question.kind]}
      scope={scope}
      detail={detail}
      points={pointsLabel}
    >
      {!focused && (
        <Text accessibilityRole="header" className="text-base font-bold">
          {heading}
        </Text>
      )}
      {error ? (
        <View className="rounded-lg bg-red-50 px-3 py-2 dark:bg-red-950">
          <Text
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
            className="text-xs text-destructive"
          >
            {t(
              error === 'predictions.closedWhileEditing' && saved
                ? 'pickemV2.lateSaved'
                : error,
            )}
          </Text>
        </View>
      ) : null}
      {status === 'cancelled' ? (
        <Text
          accessibilityLiveRegion="polite"
          className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-950 dark:bg-amber-950 dark:text-amber-100"
        >
          {t('pickemV2.cancelled')} ·{' '}
          {t(
            'pickemV2.cancellation.' +
              (question.cancellation_reason ?? 'other'),
          )}
        </Text>
      ) : null}
      {focused && status === 'cancelled' && saved && (
        <Text variant="muted">{t('spectators.voidAnswer')}</Text>
      )}
      {canEdit ? (
        <PickemAnswerEditor
          draft={draft}
          setDraft={setDraft}
          question={question}
          choices={choices}
          participant={participant}
          numericLabel={numericLabel ?? ''}
          isTeam={isTeam}
          disabled={busy || !available}
        />
      ) : null}
      {saved ? (
        <PredictionSaved
          label={t('pickemV2.saved')}
          answer={summarize(savedDisplay)}
          participants={savedDisplay.participantIds?.map(participant)}
        />
      ) : null}
      {canEdit ? (
        <Button
          disabled={!canSave}
          onPress={() => void submit()}
          className="rounded-lg"
        >
          <Text>
            {t(saved ? 'predictions.update' : 'predictions.saveAnswer')}
          </Text>
        </Button>
      ) : null}
      {locked && resolvedLabel ? (
        <View className="flex-row flex-wrap items-center gap-1">
          <Text className="text-sm">{t('pickemV2.correct')}</Text>
          {resolvedDisplay.participantIds?.map((id) => (
            <ParticipantEmblem key={id} participant={participant(id)} />
          ))}
          <Text className="text-sm font-bold text-primary-text">
            {resolvedLabel}
          </Text>
        </View>
      ) : null}
      {!canEdit && !locked ? (
        <Text variant="muted">{t('pickemV2.unsupported')}</Text>
      ) : null}
      {locked && status === 'pending' && !question.upcoming ? (
        <Text variant="muted" className="text-xs">
          {t('predictions.awaitingResult')}
        </Text>
      ) : null}
      {status === 'resolved' && recalculated ? (
        <Text
          accessibilityLiveRegion="polite"
          className="rounded-lg bg-accent px-3 py-2 text-xs"
        >
          {t('pickemV2.recalculated')}
        </Text>
      ) : null}
      <FriendPicks
        subject={{
          kind: 'question',
          tournamentId,
          tournamentName,
          id: question.id,
          heading,
          question,
          participant,
          deadline: question.locks_at,
        }}
      />
    </PredictionCard>
  );
}
