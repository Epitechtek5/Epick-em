import type { Match } from './types';

export function duelScore(
  match: Match,
  participant: Match['participants'][number],
  imported: boolean,
) {
  if (imported)
    return 'score' in participant.stats &&
      typeof participant.stats.score === 'number'
      ? String(participant.stats.score)
      : '—';
  if (match.status === 'scheduled' || match.status === 'cancelled') return '—';
  if ((match.best_of ?? 1) > 1 && participant.games_won != null)
    return String(participant.games_won);
  if (
    match.status === 'finished' &&
    match.participants.some((p) => p.rank === 1 || p.result === 'win') &&
    match.participants.every((p) => !p.points && !p.games_won)
  )
    return '—';
  return match.status === 'finished' ||
    participant.result !== null ||
    participant.rank !== null ||
    participant.points !== 0
    ? String(participant.points)
    : '—';
}

export function featuredDuel(matches: Match[], selected?: string) {
  const duels = matches.filter((match) => match.participants.length === 2);
  return (
    duels.find((match) => match.id === selected) ??
    duels.find((match) => match.status === 'ongoing') ??
    duels.find((match) => match.status === 'scheduled') ??
    duels.find((match) => match.status === 'finished')
  );
}
