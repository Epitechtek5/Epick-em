import type { MatchPrediction, PickemQuestionView, PredictionHistory } from '@/features/predictions/types'
import { ME, TOURNAMENT_ID } from './render'
import { P_BOB, P_ME, SOLO } from './tournaments'

export const FUTURE = '2099-01-01T18:00:00.000000Z'

export function makePrediction(overrides: Partial<MatchPrediction> = {}): MatchPrediction {
  return {
    id: 'f1f1f1f1-f1f1-4f1f-8f1f-f1f1f1f1f1f1',
    user_id: ME.id,
    tournament_id: TOURNAMENT_ID,
    match_id: 'abababab-abab-4bab-8bab-000000000001',
    winner_id: P_ME.id,
    ranking: null,
    score: null,
    outcome: 'pending',
    points: 0,
    created_at: '2026-11-14T18:00:00Z',
    updated_at: '2026-11-14T18:00:00Z',
    locked: false,
    ...overrides,
  }
}

export function makeHistory(overrides: Partial<PredictionHistory> = {}, context: Partial<PredictionHistory['context']> = {}): PredictionHistory {
  const { locked: _locked, ...prediction } = makePrediction()
  return {
    ...prediction,
    context: {
      tournament_name: SOLO.name,
      locked: false,
      step_id: 'abababab-abab-4bab-8bab-00000000aaaa',
      match_number: 3,
      scheduled_at: FUTURE,
      names: { [P_ME.id]: 'alice', [P_BOB.id]: 'bob' },
      ...context,
    },
    ...overrides,
  }
}

export function makeQuestion(overrides: Partial<PickemQuestionView> = {}): PickemQuestionView {
  return {
    id: 'f2f2f2f2-f2f2-4f2f-8f2f-f2f2f2f2f2f2',
    tournament_id: TOURNAMENT_ID,
    kind: 'tournament_winner',
    params: {},
    points: 30,
    opens_at: '2026-11-01T10:00:00.000000Z',
    locks_at: FUTURE,
    created_at: '2026-11-01T10:00:00.000000Z',
    locked: false,
    upcoming: false,
    expected: 1,
    my_answer: null,
    correct_participant_ids: null,
    ...overrides,
  }
}
