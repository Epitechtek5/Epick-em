import type { PickemAnswer, Prediction } from '@/features/predictions/api';
import { authenticatedHeaders } from '@/features/users/api';
import { authenticatedRequest } from '@/lib/api';

type Named<T> = T & { user_id: string; username: string | null };
export type FriendPick = Named<Prediction> | Named<PickemAnswer>;
export type PickKind = 'match' | 'question';

export async function listFriendPicks(
  token: string,
  groupId: string,
  tournamentId: string,
  kind: PickKind,
  id: string,
): Promise<{ locked: boolean; picks: FriendPick[] }> {
  const base = `/groups/${encodeURIComponent(groupId)}/tournaments/${encodeURIComponent(tournamentId)}`;
  const options = {
    headers: authenticatedHeaders(token),
    cache: 'no-store' as const,
  };
  if (kind === 'match') {
    const { locked, predictions } = await authenticatedRequest<{
      locked: boolean;
      predictions: Named<Prediction>[];
    }>(`${base}/matches/${encodeURIComponent(id)}/predictions`, options);
    return {
      locked: locked === true,
      picks: locked === true ? predictions : [],
    };
  }
  const { locked, answers } = await authenticatedRequest<{
    locked: boolean;
    answers: Named<PickemAnswer>[];
  }>(`${base}/pickem/questions/${encodeURIComponent(id)}/answers`, options);
  return { locked: locked === true, picks: locked === true ? answers : [] };
}
