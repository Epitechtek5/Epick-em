import type { Bracket } from '@/features/matches/types';
import type { PredictionParticipant } from './participant';
import type { Outcome } from './api';
import { authenticatedHeaders } from '@/features/users/api';
import { authenticatedRequest } from '@/lib/api';

export type BracketFeed = { match_id: string; result: 'winner' | 'loser' };
export type BracketSlot = { participant_id: string } | BracketFeed | null;

export interface BracketPick {
  match_id: string;
  winner_id: string;
}

export interface BracketMatch {
  id: string;
  round: number | null;
  number: number | null;
  bracket: Bracket | null;
  slots: [BracketSlot, BracketSlot];
  points: number;
  winner_id: string | null;
  outcome: Outcome | null;
  awarded_points: number | null;
  conditional?: boolean;
}

export interface BracketSummary {
  step_id: string;
  step_position: number;
  locked: boolean;
  locks_at: string | null;
  picked: number;
  total: number;
  rounds: { bracket: Bracket | null; round: number | null; points: number }[];
  participants?: PredictionParticipant[];
}

export interface BracketPrediction {
  step_id: string;
  step_position: number;
  locked: boolean;
  locks_at: string | null;
  matches: BracketMatch[];
  participants?: PredictionParticipant[];
}

export function bracketPredictionsApi(token: string) {
  const base = (tournamentId: string) =>
    '/tournaments/' + encodeURIComponent(tournamentId);
  const detail = (tournamentId: string, stepId: string) =>
    base(tournamentId) +
    '/steps/' +
    encodeURIComponent(stepId) +
    '/bracket-prediction';
  const headers = authenticatedHeaders(token);
  return {
    list: (tournamentId: string) =>
      authenticatedRequest<BracketSummary[]>(
        base(tournamentId) + '/bracket-predictions',
        { headers },
      ),
    get: (tournamentId: string, stepId: string) =>
      authenticatedRequest<BracketPrediction>(detail(tournamentId, stepId), {
        headers,
      }),
    save: (tournamentId: string, stepId: string, picks: BracketPick[]) =>
      authenticatedRequest<BracketPrediction>(detail(tournamentId, stepId), {
        headers,
        method: 'PUT',
        body: JSON.stringify({ picks }),
      }),
  };
}
