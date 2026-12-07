import { authenticatedHeaders } from '@/features/users/api';
import type { MatchStatus, Result } from '@/features/matches/types';
import type { StepFormat, StepMatchType } from '@/features/steps/types';
import { authenticatedRequest } from '@/lib/api';

export interface AgendaFilters {
  from?: string;
  until?: string;
  status?: MatchStatus;
  tournament_id?: string;
  game_id?: string;
  mine?: boolean;
  predictable?: boolean;
  cursor?: string;
  limit?: number;
}

export interface AgendaParticipant {
  participant_id: string;
  name: string;
  image_url?: string | null;
  team_id: string | null;
  games_won: number | null;
  points: number;
  rank: number | null;
  result: Result | null;
}

export interface AgendaMatch {
  id: string;
  step_id: string;
  step_position: number;
  step_format: StepFormat;
  match_type: StepMatchType;
  tournament_id: string;
  tournament_name: string;
  game_id: string;
  game_name: string;
  status: MatchStatus;
  scheduled_at: string | null;
  started_at: string | null;
  number: number | null;
  round: number | null;
  best_of: number;
  current_game_number?: number | null;
  predictable?: boolean;
  participants: AgendaParticipant[];
}

export interface AgendaPage {
  items: AgendaMatch[];
  next_cursor: string | null;
}

export function listAgenda(token: string, filters: AgendaFilters = {}) {
  const params = new URLSearchParams();
  for (const key of (Object.keys(filters) as (keyof AgendaFilters)[]).sort()) {
    const value = filters[key];
    if (value !== undefined) params.set(key, String(value));
  }
  const query = params.toString();
  return authenticatedRequest<AgendaPage>(
    query ? '/agenda?' + query : '/agenda',
    {
      headers: authenticatedHeaders(token),
    },
  );
}
