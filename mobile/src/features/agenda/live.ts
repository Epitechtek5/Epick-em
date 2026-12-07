import { useLiveUpdates } from '@/features/predictions/live';
import type { AgendaMatch } from './api';

const events = ['tournament.updated', 'tournament.deleted', 'pickem.resolved'];

export function useAgendaUpdates(
  items: readonly AgendaMatch[],
  reload: () => Promise<void>,
  tournamentId?: string,
) {
  const tournaments = items.map((item) => item.tournament_id);
  if (tournamentId) tournaments.push(tournamentId);
  useLiveUpdates(
    tournaments.map((id) => 'tournament:' + id),
    events,
    reload,
  );
}
