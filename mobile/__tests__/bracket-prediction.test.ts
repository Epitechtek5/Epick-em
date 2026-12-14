import type {
  BracketMatch,
  BracketSlot,
} from '@/features/predictions/bracket-api';
import {
  resolveBracketDraft,
  savedBracketPicks,
  updateBracketDraft,
} from '@/features/predictions/bracket-draft';

function match(id: string, slots: [BracketSlot, BracketSlot]): BracketMatch {
  return {
    id,
    round: 1,
    number: null,
    bracket: null,
    slots,
    points: 10,
    winner_id: null,
    outcome: null,
    awarded_points: 0,
  };
}

const leaf = (participant_id: string) => ({ participant_id });
const winner = (match_id: string) => ({ match_id, result: 'winner' }) as const;
const loser = (match_id: string) => ({ match_id, result: 'loser' }) as const;
const fixtures = [
  match('semi-a', [leaf('orbit'), leaf('flare')]),
  match('semi-b', [leaf('volt'), leaf('echo')]),
  match('final', [winner('semi-a'), winner('semi-b')]),
];

it('requires a valid winner in every competitive match', () => {
  const draft = { 'semi-a': 'orbit', 'semi-b': 'volt', final: 'flare' };
  const result = resolveBracketDraft(fixtures, draft);
  expect(result.total).toBe(3);
  expect(result.rows[2].choices).toEqual(['orbit', 'volt']);
  expect(result.picks.map((pick) => pick.winner_id)).toEqual(['orbit', 'volt']);
  expect(
    resolveBracketDraft(fixtures, { ...draft, final: 'orbit' }).picks,
  ).toHaveLength(3);
});

it('withdraws a descendant pick once its participant can no longer reach that match', () => {
  const draft = { 'semi-a': 'orbit', 'semi-b': 'volt', final: 'orbit' };
  expect(updateBracketDraft(fixtures, draft, 'semi-a', 'flare')).toEqual({
    'semi-a': 'flare',
    'semi-b': 'volt',
  });
  expect(updateBracketDraft(fixtures, draft, 'semi-b', 'echo')).toEqual({
    'semi-a': 'orbit',
    'semi-b': 'echo',
    final: 'orbit',
  });
});

it('automatically advances a bye and uses the selected loser for a lower bracket match', () => {
  const hierarchy = [
    match('bye', [leaf('orbit'), null]),
    match('upper', [winner('bye'), leaf('flare')]),
    match('lower', [loser('upper'), leaf('volt')]),
  ];
  const draft = { upper: 'orbit', lower: 'flare' };
  const result = resolveBracketDraft(hierarchy, draft);
  expect(result.rows[0]).toMatchObject({ bye: true, winner: 'orbit' });
  expect(result.rows[2].choices).toEqual(['flare', 'volt']);
  expect(result.total).toBe(2);
  expect(result.picks).toEqual([
    { match_id: 'upper', winner_id: 'orbit' },
    { match_id: 'lower', winner_id: 'flare' },
  ]);
  expect(updateBracketDraft(hierarchy, draft, 'upper', 'flare')).toEqual({
    upper: 'flare',
  });
});

it('reconstructs the saved selections without inventing unpicked winners', () => {
  expect(
    savedBracketPicks([
      fixtures[0],
      { ...fixtures[1], winner_id: 'volt' },
      fixtures[2],
    ]),
  ).toEqual({ 'semi-b': 'volt' });
});
