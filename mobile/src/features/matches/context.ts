import { useCallback } from 'react';
import { useLocalSearchParams } from 'expo-router';
import { getStep, getStepRanking } from '@/features/steps/api';
import type { TournamentParticipant } from '@/features/tournaments/types';
import { listAllTournamentParticipants } from '@/features/tournaments/catalog';
import { getUser } from '@/features/users/api';
import { getTournamentTeam } from '@/features/teams/api';
import { useGameResource } from '@/features/games/use-game-resource';
import { ApiError, peekSessionQuery } from '@/lib/api';
import { detailed } from './validation';
import { listGameStats } from '@/features/stats/api';
import { cachedMatchDetail, matchApi } from './api';
import type { PredictionParticipant } from '@/features/predictions/participant';
import type { User } from '@/features/auth/types';
import type { Stat } from '@/features/stats/types';
import {
  useTournamentLive,
  useResultAnnouncement,
} from '@/features/tournaments/live';
import type { Match, MatchStatus } from './types';

export function matchError(error: unknown) {
  if (!(error instanceof ApiError)) return 'errors.network';
  if (error.code === 'externally_managed') return 'external.readOnly';
  if (error.status === 409) return 'matches.conflict';
  if (error.status === 400) {
    const fields: Record<string, string> = {
      group_id: 'group',
      round: 'round',
      best_of: 'bestOf',
      bracket: 'bracket',
      next_match_id: 'next',
      scheduled_at: 'date',
      participant_ids: 'participants',
      participants: 'participants',
    };
    const field = error.fields.find((key) => fields[key]);
    return field
      ? 'matches.validation.' + fields[field]
      : 'matches.invalidRequest';
  }
  if (error.status === 401) return 'errors.unauthorized';
  if (error.status === 403) return 'errors.forbidden';
  if (error.status === 404) return 'matches.notFound';
  return 'errors.server';
}
export async function loadIdentities(token: string, tournamentId: string) {
  const participants = await listAllTournamentParticipants(token, tournamentId);
  return {
    participants,
    ...(await resolvePredictionIdentities(token, participants)),
  };
}

export async function resolvePredictionIdentities(
  token: string,
  participants: readonly TournamentParticipant[],
) {
  const names: Record<string, string> = {};
  const identities: Record<string, PredictionParticipant> = {};
  await Promise.all(
    participants.map(async (participant) => {
      let name = participant.display_name;
      let image: string | null | undefined;
      try {
        if (participant.user_id) {
          const user = await getUser(token, participant.user_id);
          name ||= user.username;
          image = user.picture_url;
        } else if (participant.tournament_team_id) {
          const team = await getTournamentTeam(
            token,
            participant.tournament_team_id,
          );
          name ||= team.name;
          image = team.picture_url;
        }
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) throw error;
      }
      if (name) {
        names[participant.id] = name;
        identities[participant.id] = {
          participant_id: participant.id,
          name,
          team_id: participant.tournament_team_id,
          image_url: image,
        };
      }
    }),
  );
  return { names, identities };
}
function matchSummary(selected: Match | null | undefined) {
  const snapshot = selected?.context;
  if (selected && snapshot) {
    const groups =
      selected.group_id && snapshot.group_index !== null
        ? [
            {
              group_id: selected.group_id,
              index: snapshot.group_index,
              participants: [],
            },
          ]
        : [];
    return {
      step: snapshot.step,
      groups,
      names: snapshot.names,
      identities: snapshot.identities ?? {},
      participants: [],
      matches: [selected],
      visible: [selected],
      match: selected,
    };
  }
}

function matchPlayers(match: Match | null) {
  return new Set(
    [
      ...(match?.participants ?? []),
      ...(match?.games?.flatMap((game) => game.participants) ?? []),
    ].flatMap((p) =>
      detailed(p.stats) ? Object.keys(p.stats.players ?? {}) : [],
    ),
  );
}

function needsDefinitions(match: Match) {
  return (
    !match.context ||
    match.participants.some((score) => Object.keys(score.stats).length > 0) ||
    Boolean(
      match.games?.some(
        (game) =>
          Object.keys(game.attributes).length ||
          game.participants.some((score) => Object.keys(score.stats).length),
      ),
    )
  );
}

async function loadCompetition(
  token: string,
  tournamentId: string,
  stepId: string,
  matchId: string | undefined,
  group_id: string | undefined,
  status: MatchStatus | undefined,
  detail: boolean,
) {
  const api = matchApi(token, tournamentId, stepId);
  const selected = detail && matchId ? await api.get(matchId, true) : null;
  const summary = matchSummary(selected);
  if (summary) return summary;
  // Editors and the bracket need stage-wide data. This also supports an older API.
  const [step, groups, identities, matches, filtered, match] =
    await Promise.all([
      getStep(token, tournamentId, stepId),
      getStepRanking(token, tournamentId, stepId),
      loadIdentities(token, tournamentId),
      api.list(),
      group_id || status ? api.list({ group_id, status }) : null,
      selected ?? (matchId ? api.get(matchId) : null),
    ]);
  return {
    step,
    groups,
    ...identities,
    matches,
    visible: filtered ?? matches,
    match,
  };
}

export function useMatchContext(
  group_id?: string,
  status?: MatchStatus,
  scope?: { tournamentId: string; stepId: string },
  mode?: 'detail' | 'list',
) {
  const route = useLocalSearchParams<{
    tournamentId: string;
    stepId: string;
    matchId?: string;
    selectedMatchId?: string;
  }>();
  const { tournamentId, stepId } = scope ?? route;
  const matchId = scope || mode === 'list' ? undefined : route.matchId;
  const load = useCallback(
    async (token: string) => {
      const competition = await loadCompetition(
        token,
        tournamentId,
        stepId,
        matchId,
        group_id,
        status,
        mode === 'detail',
      );
      const { match } = competition;
      const playerNames: Record<string, string> = {};
      await Promise.all(
        [...matchPlayers(match)].map(async (id) => {
          try {
            playerNames[id] = (await getUser(token, id)).username;
          } catch (error) {
            if (error instanceof ApiError && error.status === 401) throw error;
          }
        }),
      );
      const statDefinitions =
        match && needsDefinitions(match)
          ? await listGameStats(token, match.game_id).catch(
              (error: unknown) => {
                if (error instanceof ApiError && error.status === 401)
                  throw error;
                return [];
              },
            )
          : [];
      return { ...competition, statDefinitions, playerNames };
    },
    [tournamentId, stepId, matchId, group_id, status, mode],
  );
  function readFresh(token: string) {
    if (mode !== 'detail' || !matchId) return undefined;
    const match = cachedMatchDetail(token, tournamentId, stepId, matchId);
    const summary = matchSummary(match);
    if (!match || !summary) return undefined;
    const statDefinitions = needsDefinitions(match)
      ? peekSessionQuery<Stat[]>(
          token,
          `/games/${encodeURIComponent(match.game_id)}/stats`,
        )
      : [];
    if (!statDefinitions) return undefined;
    const playerNames: Record<string, string> = {};
    for (const id of matchPlayers(match)) {
      const player = peekSessionQuery<User>(
        token,
        `/user/${encodeURIComponent(id)}`,
      );
      if (!player) return undefined;
      playerNames[id] = player.username;
    }
    return { ...summary, statDefinitions, playerNames };
  }
  const resource = useGameResource(load, matchError, undefined, readFresh);
  const live = useTournamentLive(mode ? tournamentId : undefined, () =>
    resource.reload(false, true),
  );
  useResultAnnouncement(
    [tournamentId, stepId, matchId, group_id, status].join(':'),
    mode && resource.data
      ? JSON.stringify(
          resource.data.visible.map(({ id, status, participants }) => [
            id,
            status,
            participants.map(
              ({ participant_id, games_won, points, rank, result, stats }) => [
                participant_id,
                games_won,
                'score' in stats ? stats.score : null,
                points,
                rank,
                result,
              ],
            ),
          ]),
        )
      : undefined,
  );
  return {
    ...resource,
    ...(route.selectedMatchId && !scope
      ? { selectedMatchId: route.selectedMatchId }
      : {}),
    ...(live ? { live: true } : {}),
    tournamentId,
    stepId,
    matchId,
  };
}
export type MatchContext = NonNullable<
  ReturnType<typeof useMatchContext>['data']
>;
