import { authenticatedHeaders } from '@/features/users/api';
import { ApiError, authenticatedRequest, peekSessionQuery } from '@/lib/api';

export type Outcome = 'pending' | 'correct' | 'partial' | 'incorrect' | 'void';

export interface DuelScore {
  winner_games: number;
  loser_games: number;
}

export type PredictionInput =
  { winner_id: string; score?: DuelScore } | { ranking: string[] };

export interface Prediction {
  id: string;
  tournament_id: string;
  match_id: string;
  winner_id: string | null;
  ranking: string[] | null;
  score: DuelScore | null;
  outcome: Outcome;
  points: number;
  updated_at: string;
}

export interface MatchPrediction extends Prediction {
  locked: boolean;
}

export interface PredictionHistory extends Prediction {
  context: {
    tournament_name: string;
    locked: boolean;
    step_id: string | null;
    match_number: number | null;
    scheduled_at: string | null;
    names: Record<string, string>;
  };
}

export interface MatchPredictions {
  locked: boolean;
  count: number;
  distribution: Record<string, number>;
  score_wins_required: number | null;
  winner_points?: number;
  exact_score_bonus?: number;
  locks_at?: string | null;
  mode?: 'match' | 'bracket' | 'combined';
}

export type ParticipantAnswer =
  { participant_id: string } | { participant_ids: string[] };

export type AnswerInput =
  ParticipantAnswer | { choice: string } | { count: number } | { yes: boolean };

export type StoredPickemAnswer =
  ParticipantAnswer | { choice: string } | { value: number | boolean };

export type CorrectPickemAnswer =
  ParticipantAnswer | { choices: string[] } | { value: number | boolean };

export interface PickemAnswer {
  id: string;
  answer: StoredPickemAnswer;
  outcome: Outcome;
  points: number;
  updated_at: string;
}

export type PickemQuestionKind =
  | 'tournament_winner'
  | 'top_scorer'
  | 'step_qualifiers'
  | 'most_picked'
  | 'total'
  | 'ranking'
  | 'yes_no';

export interface PickemQuestion {
  id: string;
  kind: PickemQuestionKind;
  params: {
    step_id?: string;
    stat?: string;
    metric?: 'matches' | 'games' | 'stat';
    predicate?: 'decider_game' | 'stat_threshold';
    at_least?: number;
    size?: number;
  };
  points: number;
  opens_at: string;
  locks_at: string;
  locked: boolean;
  upcoming: boolean;
  expected: number;
  my_answer: PickemAnswer | null;
  correct_participant_ids: string[] | null;
  status?: 'pending' | 'resolved' | 'cancelled';
  correct_answer?: CorrectPickemAnswer | null;
  cancellation_reason?:
    'tournament_cancelled' | 'subject_removed' | 'data_unavailable' | null;
  stat_label?: string | null;
  options?: { key: string; label: string }[];
  supported?: boolean;
}

export interface LeaderboardRow {
  rank: number;
  user_id: string;
  username: string | null;
  points: number;
  correct: number;
  resolved: number;
}

const matchPath = (tournamentId: string, matchId: string) =>
  `/tournaments/${tournamentId}/matches/${matchId}/prediction`;

export function peekMyMatchPrediction(
  token: string | null,
  tournamentId: string,
  matchId: string,
) {
  return token
    ? peekSessionQuery<MatchPrediction>(token, matchPath(tournamentId, matchId))
    : undefined;
}

export function predictionsApi(token: string) {
  function request<T>(path: string, method = 'GET', body?: unknown) {
    return authenticatedRequest<T>(path, {
      method,
      headers: authenticatedHeaders(token),
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  }

  return {
    async mine(tournamentId: string, matchId: string) {
      try {
        return await request<MatchPrediction>(matchPath(tournamentId, matchId));
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) return null;
        throw error;
      }
    },
    save(tournamentId: string, matchId: string, body: PredictionInput) {
      return request<MatchPrediction>(
        matchPath(tournamentId, matchId),
        'PUT',
        body,
      );
    },
    remove(tournamentId: string, matchId: string) {
      return request<void>(matchPath(tournamentId, matchId), 'DELETE');
    },
    summary(tournamentId: string, matchId: string) {
      return request<MatchPredictions>(`${matchPath(tournamentId, matchId)}s`);
    },
    history() {
      return request<PredictionHistory[]>('/predictions?include_context=true');
    },
    questions(tournamentId: string) {
      return request<PickemQuestion[]>(`/tournaments/${tournamentId}/pickem`);
    },
    answer(tournamentId: string, questionId: string, body: AnswerInput) {
      return request<PickemAnswer>(
        `/tournaments/${tournamentId}/pickem/questions/${questionId}/answer`,
        'PUT',
        body,
      );
    },
    leaderboard(
      tournamentId: string | undefined,
      limit: number,
      offset: number,
    ) {
      const path = tournamentId
        ? `/tournaments/${tournamentId}/leaderboard`
        : '/leaderboard';
      return authenticatedRequest<LeaderboardRow[]>(
        `${path}?limit=${limit}&offset=${offset}`,
        { headers: authenticatedHeaders(token), cache: 'no-store' },
      );
    },
  };
}

export function predictionError(error: unknown) {
  if (!(error instanceof ApiError)) return 'errors.network';
  if (error.code === 'prediction_locked' || error.code === 'pickem_locked')
    return 'predictions.closedWhileEditing';
  if (error.status === 400) return 'predictions.invalid';
  if (error.status === 401) return 'errors.unauthorized';
  if (error.status === 403) return 'errors.forbidden';
  if (error.status === 404) return 'predictions.unavailable';
  return 'errors.server';
}
