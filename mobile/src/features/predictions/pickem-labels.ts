import type { TFunction } from 'i18next';
import type { TournamentStep } from '@/features/steps/types';
import { tournamentLocale } from '@/features/tournaments/presentation';
import type { PickemQuestion } from './api';
import type { PredictionParticipant } from './participant';
import type { describeAnswer } from './pickem';

export function pickemLabels(
  question: PickemQuestion,
  tournament: string,
  step: TournamentStep | undefined,
  t: TFunction,
) {
  const stat =
    question.stat_label ?? question.params.stat ?? t('pickemV2.statFallback');
  const scope =
    question.kind === 'step_qualifiers' && step
      ? step.format === 'pool'
        ? t('pickemV2.groupsPhase')
        : t('pickemV2.step', { position: step.position })
      : t('pickemV2.tournament');
  switch (question.kind) {
    case 'tournament_winner':
      return {
        scope: scope + ' · ' + t('pickemV2.winner'),
        heading: t('pickemV2.winnerQuestion', { name: tournament }),
      };
    case 'step_qualifiers':
      return {
        scope: scope + ' · ' + t('pickemV2.qualifiers'),
        heading: t('pickemV2.qualifiersQuestion'),
      };
    case 'top_scorer':
      return {
        scope: scope + ' · ' + t('pickemV2.topScorer'),
        heading: question.params.stat
          ? t('pickemV2.topScorerQuestion', { stat })
          : t('predictions.question.top_scorer'),
      };
    case 'most_picked':
      return {
        scope: scope + ' · ' + stat,
        heading:
          question.params.stat === 'arena'
            ? t('pickemV2.arenaQuestion')
            : t('pickemV2.choiceQuestion', { stat }),
      };
    case 'ranking':
      return {
        scope: scope + ' · ' + t('pickemV2.ranking'),
        heading: t('pickemV2.rankingQuestion', { count: question.expected }),
      };
    case 'total': {
      const matchTotal = question.params.metric === 'matches';
      const gameTotal = question.params.metric === 'games';
      return {
        scope:
          scope +
          ' · ' +
          t(
            matchTotal
              ? 'pickemV2.matches'
              : gameTotal
                ? 'pickemV2.games'
                : 'pickemV2.total',
          ),
        heading: t(
          matchTotal
            ? 'pickemV2.matchesQuestion'
            : gameTotal
              ? 'pickemV2.gamesQuestion'
              : 'pickemV2.statTotalQuestion',
          { stat: stat.toLocaleLowerCase() },
        ),
        numericLabel: matchTotal
          ? t('pickemV2.totalMatches')
          : gameTotal
            ? t('pickemV2.totalGames')
            : t('pickemV2.totalStatistic', { stat: stat.toLocaleLowerCase() }),
      };
    }
    case 'yes_no': {
      const threshold = question.params.predicate === 'stat_threshold';
      return {
        scope:
          scope +
          ' · ' +
          t(threshold ? 'pickemV2.statThreshold' : 'pickemV2.decider'),
        heading: t(
          threshold ? 'pickemV2.thresholdQuestion' : 'pickemV2.deciderQuestion',
          {
            stat,
            count: question.params.at_least,
          },
        ),
      };
    }
  }
}

export function pickemDeadline(value: string, language: string, t: TFunction) {
  const instant = new Date(value);
  const locale = tournamentLocale(language);
  const currentYear = new Date().getFullYear();
  const date = new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'short',
    year: instant.getFullYear() === currentYear ? undefined : 'numeric',
  }).format(instant);
  const time = new Intl.DateTimeFormat(locale, {
    timeStyle: 'short',
    hour12: false,
  }).format(instant);
  return t('pickemV2.dateTime', { date, time });
}

export function summarizeAnswer(
  answer: ReturnType<typeof describeAnswer>,
  question: PickemQuestion,
  participant: (id: string) => PredictionParticipant,
  t: TFunction,
  language: string,
) {
  if (answer.participantIds?.length) {
    return answer.participantIds.map((id) => participant(id).name).join(', ');
  }
  if (answer.choices?.length) {
    return answer.choices
      .map(
        (choice) =>
          question.options?.find(({ key }) => key === choice)?.label ?? choice,
      )
      .join(', ');
  }
  if (typeof answer.value === 'boolean') {
    return t(answer.value ? 'pickemV2.yes' : 'pickemV2.no');
  }
  return answer.value?.toLocaleString(language) ?? '';
}
