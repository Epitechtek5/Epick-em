import type { PickemAnswer, PickemQuestion } from '@/features/predictions/api';
import {
  answerInput,
  awardChanged,
  correctAnswer,
  describeAnswer,
  initialDraft,
  questionStatus,
} from '@/features/predictions/pickem';

const question: PickemQuestion = {
  id: 'question',
  kind: 'tournament_winner',
  params: {},
  points: 10,
  opens_at: '2026-01-01T10:00:00Z',
  locks_at: '2026-01-01T11:00:00Z',
  locked: false,
  upcoming: false,
  expected: 1,
  my_answer: null,
  correct_participant_ids: null,
};

const roster = ['orbit', 'flare', 'volt'];

it('serializes every Pick’em kind, preserving zero and no', () => {
  expect(answerInput(question, 'orbit', roster)).toEqual({
    participant_id: 'orbit',
  });
  expect(
    answerInput({ ...question, kind: 'top_scorer' }, 'volt', roster),
  ).toEqual({ participant_id: 'volt' });
  expect(
    answerInput(
      { ...question, kind: 'step_qualifiers', expected: 2 },
      ['volt'],
      roster,
    ),
  ).toEqual({ participant_ids: ['volt'] });
  expect(
    answerInput(
      {
        ...question,
        kind: 'most_picked',
        options: [{ key: 'arena', label: 'Arena' }],
      },
      'arena',
      roster,
    ),
  ).toEqual({ choice: 'arena' });
  expect(answerInput({ ...question, kind: 'total' }, '0', roster)).toEqual({
    count: 0,
  });
  expect(
    answerInput(
      { ...question, kind: 'ranking', expected: 2 },
      ['volt', 'orbit'],
      roster,
    ),
  ).toEqual({ participant_ids: ['volt', 'orbit'] });
  expect(answerInput({ ...question, kind: 'yes_no' }, false, roster)).toEqual({
    yes: false,
  });
});

it.each(['', '-1', '+1', '1.5', '1e3', '1000001', 'abc'])(
  'rejects malformed or out-of-range totals (%s)',
  (draft) => {
    expect(
      answerInput({ ...question, kind: 'total' }, draft, roster),
    ).toBeNull();
  },
);

it('requires a complete ordered ranking and valid participants and options', () => {
  const ranking: PickemQuestion = { ...question, kind: 'ranking', expected: 2 };
  for (const draft of [
    ['orbit'],
    ['orbit', 'orbit'],
    ['', 'orbit'],
    ['orbit', 'removed'],
  ]) {
    expect(answerInput(ranking, draft, roster)).toBeNull();
  }
  expect(
    answerInput(
      { ...question, kind: 'step_qualifiers', expected: 1 },
      ['orbit', 'flare'],
      roster,
    ),
  ).toBeNull();
  expect(
    answerInput(
      { ...question, kind: 'most_picked', options: [] },
      'stale-option',
      roster,
    ),
  ).toBeNull();
  expect(
    answerInput(
      { ...question, kind: 'yes_no', supported: false },
      true,
      roster,
    ),
  ).toBeNull();
});

it('decodes stored values, ordered truths, ties and legacy answers', () => {
  const answer: PickemAnswer = {
    id: 'answer',
    answer: { value: false },
    outcome: 'correct',
    points: 10,
    updated_at: '',
  };
  expect(initialDraft({ ...question, kind: 'yes_no' }, answer)).toBe(false);
  expect(
    initialDraft(
      { ...question, kind: 'total' },
      { ...answer, answer: { value: 0 } },
    ),
  ).toBe('0');
  expect(describeAnswer({ choices: ['stadium', 'arena'] })).toEqual({
    choices: ['stadium', 'arena'],
  });
  expect(
    correctAnswer({ ...question, correct_answer: { value: false } }),
  ).toEqual({ value: false });
  expect(
    correctAnswer({ ...question, correct_participant_ids: ['orbit'] }),
  ).toEqual({ participant_ids: ['orbit'] });
  expect(
    questionStatus({
      ...question,
      status: 'cancelled',
      correct_participant_ids: null,
    }),
  ).toBe('cancelled');
  expect(questionStatus({ ...question, correct_participant_ids: [] })).toBe(
    'cancelled',
  );
  expect(
    awardChanged({ ...answer, outcome: 'pending', points: 0 }, answer),
  ).toBe(false);
  expect(
    awardChanged(answer, { ...answer, outcome: 'incorrect', points: 0 }),
  ).toBe(true);
});
