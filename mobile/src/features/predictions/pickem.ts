import type {
  AnswerInput,
  CorrectPickemAnswer,
  PickemAnswer,
  PickemQuestion,
  StoredPickemAnswer,
} from './api';

const MAX_COUNT = 1_000_000;

export type PickemDraft = string | string[] | boolean | null;

type AnswerDisplay = {
  participantIds?: string[];
  choices?: string[];
  value?: number | boolean;
};

export function describeAnswer(
  answer?: CorrectPickemAnswer | StoredPickemAnswer | null,
): AnswerDisplay {
  if (!answer) return {};
  if ('participant_ids' in answer)
    return { participantIds: answer.participant_ids };
  if ('participant_id' in answer)
    return { participantIds: [answer.participant_id] };
  if ('choices' in answer) return { choices: answer.choices };
  if ('choice' in answer) return { choices: [answer.choice] };
  if ('value' in answer) return { value: answer.value };
  return {};
}

export function initialDraft(
  question: PickemQuestion,
  answer?: PickemAnswer | null,
): PickemDraft {
  const { participantIds, choices, value } = describeAnswer(answer?.answer);
  switch (question.kind) {
    case 'step_qualifiers':
    case 'ranking':
      return participantIds ?? [];
    case 'most_picked':
      return choices?.[0] ?? '';
    case 'total':
      return typeof value === 'number' ? String(value) : '';
    case 'yes_no':
      return typeof value === 'boolean' ? value : null;
    default:
      return participantIds?.[0] ?? '';
  }
}

export function answerInput(
  question: PickemQuestion,
  draft: PickemDraft,
  participantIds: readonly string[],
): AnswerInput | null {
  if (question.supported === false) return null;
  switch (question.kind) {
    case 'step_qualifiers':
    case 'ranking':
      if (
        !Array.isArray(draft) ||
        !draft.length ||
        draft.length > question.expected ||
        (question.kind === 'ranking' && draft.length !== question.expected) ||
        new Set(draft).size !== draft.length ||
        !draft.every((id) => id !== '' && participantIds.includes(id))
      ) {
        return null;
      }
      return { participant_ids: draft };
    case 'most_picked':
      return typeof draft === 'string' &&
        question.options?.some((option) => option.key === draft)
        ? { choice: draft }
        : null;
    case 'total': {
      if (typeof draft !== 'string' || !/^\d+$/.test(draft)) return null;
      const count = Number(draft);
      return count <= MAX_COUNT ? { count } : null;
    }
    case 'yes_no':
      return typeof draft === 'boolean' ? { yes: draft } : null;
    default:
      return typeof draft === 'string' && participantIds.includes(draft)
        ? { participant_id: draft }
        : null;
  }
}

export function correctAnswer(question: PickemQuestion) {
  return (
    question.correct_answer ??
    (question.correct_participant_ids?.length
      ? { participant_ids: question.correct_participant_ids }
      : null)
  );
}

export function questionStatus(question: PickemQuestion) {
  if (question.status) return question.status;
  if (question.correct_participant_ids?.length === 0) return 'cancelled';
  return correctAnswer(question) ? 'resolved' : 'pending';
}

export function awardChanged(before: PickemAnswer, after: PickemAnswer) {
  return (
    before.outcome !== 'pending' &&
    after.outcome !== 'pending' &&
    (before.outcome !== after.outcome || before.points !== after.points)
  );
}
