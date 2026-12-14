import {
  predictionsApi,
  type LeaderboardRow,
} from '@/features/predictions/api';
import { teamId } from '@/features/teams/validation';
import { listTournaments } from '@/features/tournaments/api';
import { authenticatedHeaders } from '@/features/users/api';
import { authenticatedRequest } from '@/lib/api';

export interface NamedScope {
  id: string;
  name: string;
}

export interface Group extends NamedScope {
  owner_id: string;
  members: { user_id: string; username: string | null }[];
}

export interface Award {
  id: string;
  tournament_id: string;
  kind: 'best_predictor' | 'streak';
  level: number;
  revoked_at: string | null;
}

export interface ScoreChange {
  id: number;
  tournament_id: string;
  subject_id: string;
  source: 'prediction' | 'answer';
  old_points: number;
  new_points: number;
  reason: 'result' | 'correction' | 'cancelled';
  created_at: string;
  revision: string | null;
}

export type Scope = 'global' | 'tournament' | 'season' | 'group';
export const PAGE_SIZE = 20;

export function spectatorsApi(token: string) {
  function request<T>(path: string, method = 'GET') {
    return authenticatedRequest<T>(path, {
      method,
      headers: authenticatedHeaders(token),
      cache: 'no-store',
    });
  }

  return {
    async followsMatch(tournamentId: string, matchId: string) {
      const follows =
        await request<{ tournament_id: string; match_id: string | null }[]>(
          '/me/follows',
        );
      return follows.some(
        (follow) =>
          follow.tournament_id === tournamentId && follow.match_id === matchId,
      );
    },
    setMatchFollow(tournamentId: string, matchId: string, follow: boolean) {
      return request<void>(
        '/tournaments/' +
          teamId(tournamentId) +
          '/matches/' +
          teamId(matchId) +
          '/follow',
        follow ? 'PUT' : 'DELETE',
      );
    },
    groups: () => request<Group[]>('/groups'),
    group: (id: string) => request<Group>('/groups/' + teamId(id)),
    leave: (id: string, userId: string) =>
      request<void>(
        '/groups/' + teamId(id) + '/members/' + teamId(userId),
        'DELETE',
      ),
    seasons: () => request<NamedScope[]>('/seasons'),
    awards: () => request<Award[]>('/me/awards?include_revoked=true'),
    async history(tournamentId?: string) {
      const entries: ScoreChange[] = [];
      let after = 0;
      for (;;) {
        const batch = await request<ScoreChange[]>(
          '/me/score-history?limit=500&after=' +
            after +
            (tournamentId ? '&tournament_id=' + teamId(tournamentId) : ''),
        );
        entries.push(...batch);
        if (batch.length < 500) return entries.reverse();
        const cursor = batch[batch.length - 1].id;
        if (cursor <= after) throw new Error('Invalid score history cursor');
        after = cursor;
      }
    },
    async rankings(
      scope: Scope,
      id: string,
      page: number,
      userId: string,
      tournamentId?: string,
    ) {
      function read(limit: number, offset: number) {
        if (scope === 'global' || scope === 'tournament')
          return predictionsApi(token).leaderboard(
            scope === 'global' ? undefined : teamId(id),
            limit,
            offset,
          );
        const collection = scope === 'group' ? 'groups' : 'seasons';
        return request<LeaderboardRow[]>(
          '/' +
            collection +
            '/' +
            teamId(id) +
            '/leaderboard?limit=' +
            limit +
            '&offset=' +
            offset +
            (scope === 'group' && tournamentId
              ? '&tournament_id=' + teamId(tournamentId)
              : ''),
        );
      }
      const rows = await read(PAGE_SIZE + 1, page * PAGE_SIZE);
      let mine = rows.find((row) => row.user_id === userId);
      // The API exposes absolute ranks only through paginated leaderboard rows.
      if (!mine && (page > 0 || rows.length > PAGE_SIZE)) {
        let offset = page ? 0 : rows.length;
        for (;;) {
          const batch = await read(100, offset);
          mine = batch.find((row) => row.user_id === userId);
          if (mine || batch.length < 100) break;
          offset += batch.length;
        }
      }
      return {
        rows: rows.slice(0, PAGE_SIZE),
        mine,
        more: rows.length > PAGE_SIZE,
      };
    },
  };
}

export async function tournamentOptions(token: string) {
  const options: NamedScope[] = [];
  for (;;) {
    const batch = await listTournaments(token, {
      limit: 100,
      offset: options.length,
    });
    options.push(...batch);
    if (batch.length < 100) return options;
  }
}
