import type { BracketMatch, BracketPick, BracketSlot } from './bracket-api';

type Picks = Record<string, string>;
type ResolvedSlot = { winner?: string; loser?: string };

export function savedBracketPicks(matches: readonly BracketMatch[]): Picks {
  return Object.fromEntries(
    matches.flatMap(({ id, winner_id }) =>
      winner_id ? [[id, winner_id]] : [],
    ),
  );
}

export function resolveBracketDraft(
  matches: readonly BracketMatch[],
  draft: Picks,
) {
  const results = new Map<string, ResolvedSlot>();
  const picks: BracketPick[] = [];
  let total = 0;
  function resolve(slot: BracketSlot) {
    if (!slot) return undefined;
    if ('participant_id' in slot) return slot.participant_id;
    return results.get(slot.match_id)?.[slot.result];
  }
  const rows = matches.map((match) => {
    const choices = match.slots.map(resolve);
    const bye = match.slots.filter(Boolean).length === 1;
    const picked = draft[match.id];
    const winner = bye
      ? choices.find(Boolean)
      : choices.every(Boolean) && choices.includes(picked)
        ? picked
        : undefined;
    if (!bye) {
      total += 1;
      if (winner) picks.push({ match_id: match.id, winner_id: winner });
    }
    const loser =
      bye || !winner ? undefined : choices.find((id) => id !== winner);
    results.set(match.id, { winner, loser });
    return { match, choices, winner, bye };
  });
  return { rows, picks, total };
}

export function updateBracketDraft(
  matches: readonly BracketMatch[],
  draft: Picks,
  matchId: string,
  participantId: string,
) {
  const { picks } = resolveBracketDraft(matches, {
    ...draft,
    [matchId]: participantId,
  });
  return Object.fromEntries(
    picks.map(({ match_id, winner_id }) => [match_id, winner_id]),
  );
}
