import { useCallback, useRef, useState } from 'react';
import { FlatList, RefreshControl, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { StepOptionSelect } from '@/components/steps/option-select';
import { Button } from '@/components/ui/button';
import { FormMessage, ScreenState } from '@/components/ui/feedback';
import { Text } from '@/components/ui/text';
import { useAuth } from '@/features/auth/session';
import { useGameResource } from '@/features/games/use-game-resource';
import { loadIdentities } from '@/features/matches/context';
import {
  predictionError,
  predictionsApi,
  type PickemQuestion,
} from '@/features/predictions/api';
import { useLiveUpdates } from '@/features/predictions/live';
import { listSteps } from '@/features/steps/api';
import { getTournament } from '@/features/tournaments/api';
import { formatTournamentDate } from '@/features/tournaments/presentation';
import { useTranslation } from '@/i18n';

const events = [
  'pickem.resolved',
  'predictions.updated',
  'tournament.updated',
  'tournament.deleted',
];

export default function PickemScreen() {
  const { tournamentId } = useLocalSearchParams<{ tournamentId: string }>();
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const load = useCallback(
    async (token: string) => {
      const [questions, tournament] = await Promise.all([
        predictionsApi(token).questions(tournamentId),
        getTournament(token, tournamentId),
      ]);
      const [identities, steps] = await Promise.all([
        questions.length ? loadIdentities(token, tournamentId) : null,
        questions.some((question) => question.kind === 'step_qualifiers')
          ? listSteps(token, tournamentId)
          : [],
      ]);
      return { questions, tournament, identities, steps };
    },
    [tournamentId],
  );
  const { data, error, loading, refreshing, reload } = useGameResource(
    load,
    predictionError,
  );
  useLiveUpdates(`tournament:${tournamentId}`, events, () =>
    reload(false, true),
  );

  return (
    <FlatList
      className="flex-1 bg-background"
      contentContainerClassName="gap-4 px-5 pt-5"
      contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
      data={data?.questions ?? []}
      keyExtractor={(question) => question.id}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => void reload(true, true)}
        />
      }
      ListHeaderComponent={
        data ? (
          <View className="gap-2">
            <Text accessibilityRole="header" className="text-2xl font-semibold">
              {data.tournament.name}
            </Text>
            {error ? <FormMessage>{t(error)}</FormMessage> : null}
          </View>
        ) : undefined
      }
      ListEmptyComponent={
        <ScreenState
          loading={loading}
          error={Boolean(error)}
          message={t(
            error || (loading ? 'common.loading' : 'predictions.emptyPickem'),
          )}
          onRetry={error ? () => void reload() : undefined}
        />
      }
      renderItem={({ item }) => (
        <QuestionCard
          question={item}
          tournamentId={tournamentId}
          choices={
            data?.identities?.participants.map(
              (participant) => participant.id,
            ) ?? []
          }
          names={data?.identities?.names ?? {}}
          stepPosition={
            data?.steps.find((step) => step.id === item.params.step_id)
              ?.position
          }
          reload={() => reload(false, true)}
        />
      )}
    />
  );
}

function QuestionCard({
  question,
  tournamentId,
  choices,
  names,
  stepPosition,
  reload,
}: {
  question: PickemQuestion;
  tournamentId: string;
  choices: string[];
  names: Record<string, string>;
  stepPosition?: number;
  reload: () => Promise<void>;
}) {
  const { token } = useAuth();
  const { t, i18n } = useTranslation();
  const [draft, setDraft] = useState<string[] | null>(null);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [lockedOnWrite, setLockedOnWrite] = useState(false);
  const operation = useRef(false);
  const multiple = question.kind === 'step_qualifiers';
  const answer = question.my_answer?.answer;
  const answered = answer
    ? 'participant_ids' in answer
      ? answer.participant_ids
      : [answer.participant_id]
    : [];
  const selected = draft ?? answered;
  const locked = question.locked || lockedOnWrite;
  const correct = question.correct_participant_ids;
  const name = (id: string) => names[id] ?? t('steps.unknownParticipant');
  const listedNames = (ids: string[]) => ids.map(name).join(', ');
  const date = formatTournamentDate(
    question.upcoming ? question.opens_at : question.locks_at,
    i18n.language,
  );
  const canSave =
    !locked &&
    !busy &&
    selected.length > 0 &&
    selected.length <= question.expected;
  const heading =
    multiple && stepPosition
      ? t('predictions.question.stepQualifiersAt', { step: stepPosition })
      : t(`predictions.question.${question.kind}`);

  function pick(id: string) {
    if (!multiple) setDraft([id]);
    else if (selected.includes(id))
      setDraft(selected.filter((choice) => choice !== id));
    else if (selected.length < question.expected) setDraft([...selected, id]);
  }

  async function submit() {
    if (!token || !canSave || operation.current) return;
    operation.current = true;
    setBusy(true);
    setSaved(false);
    setError('');
    try {
      await predictionsApi(token).answer(
        tournamentId,
        question.id,
        multiple
          ? { participant_ids: selected }
          : { participant_id: selected[0] },
      );
      await reload();
      setDraft(null);
      setSaved(true);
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

  let status = t('predictions.pickemCloses', { date });
  if (question.upcoming) status = t('predictions.pickemOpens', { date });
  else if (correct)
    status = t(
      correct.length ? 'predictions.resolved' : 'predictions.outcome.void',
    );
  else if (locked) status = t('predictions.locked');

  return (
    <View className="gap-3 rounded-lg border border-border bg-card p-4">
      <Text accessibilityRole="header" className="text-lg font-semibold">
        {heading}
      </Text>
      <Text
        className="self-start rounded-full bg-muted px-3 py-1"
        accessibilityLiveRegion="polite"
      >
        {status}
      </Text>
      {error ? <FormMessage>{t(error)}</FormMessage> : null}
      {saved ? (
        <FormMessage success>{t('predictions.answerSaved')}</FormMessage>
      ) : null}
      {locked ? (
        <>
          <Text>
            {t('predictions.yourAnswer', {
              answer: answered.length
                ? listedNames(answered)
                : t('predictions.noAnswer'),
            })}
          </Text>
          {correct?.length ? (
            <Text>
              {t('predictions.correctAnswer', { answer: listedNames(correct) })}
            </Text>
          ) : null}
          {question.my_answer && question.my_answer.outcome !== 'pending' ? (
            <Text className="font-semibold">
              {t('predictions.resultPoints', {
                result: t(`predictions.outcome.${question.my_answer.outcome}`),
                points: question.my_answer.points.toLocaleString(i18n.language),
              })}
            </Text>
          ) : null}
        </>
      ) : (
        <>
          <Text variant="muted">
            {t('predictions.points', {
              points: question.points.toLocaleString(i18n.language),
            })}{' '}
            ·{' '}
            {t(multiple ? 'predictions.chooseUpTo' : 'predictions.chooseOne', {
              count: question.expected,
            })}
          </Text>
          {choices.length > 8 ? (
            <>
              {multiple
                ? selected.map((id) => (
                    <Button
                      key={id}
                      variant="secondary"
                      disabled={busy}
                      onPress={() => pick(id)}
                    >
                      <Text>
                        {t('predictions.removeChoice', { name: name(id) })}
                      </Text>
                    </Button>
                  ))
                : null}
              <StepOptionSelect
                label={t('predictions.participantChoice')}
                value={multiple ? '' : (selected[0] ?? '')}
                options={choices.filter(
                  (id) => !multiple || !selected.includes(id),
                )}
                labelFor={(id) =>
                  id ? name(id) : t('predictions.selectParticipant')
                }
                disabled={
                  busy || (multiple && selected.length >= question.expected)
                }
                onSelect={pick}
              />
            </>
          ) : (
            choices.map((id) => (
              <Button
                key={id}
                variant={selected.includes(id) ? 'secondary' : 'outline'}
                className="justify-start"
                accessibilityState={{ selected: selected.includes(id) }}
                disabled={
                  busy ||
                  (multiple &&
                    !selected.includes(id) &&
                    selected.length >= question.expected)
                }
                onPress={() => pick(id)}
              >
                <Text>{name(id)}</Text>
              </Button>
            ))
          )}
          {!choices.length ? (
            <Text variant="muted">{t('predictions.waitForParticipants')}</Text>
          ) : null}
          <Button disabled={!canSave} onPress={() => void submit()}>
            <Text>
              {t(
                question.my_answer
                  ? 'predictions.update'
                  : 'predictions.saveAnswer',
              )}
            </Text>
          </Button>
        </>
      )}
    </View>
  );
}
