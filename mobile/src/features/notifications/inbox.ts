import type { Href } from 'expo-router';
import { authenticatedRequest, invalidateQueries } from '@/lib/api';
import { accountId, authenticatedHeaders } from '@/features/users/api';

export interface AlertItem {
  id: string;
  kind: string;
  payload: {
    tournament_id: string;
    tournament_name: string;
    match_id?: string;
    step_id?: string;
    question_id?: string;
    ledger_id?: number | string;
    old_points?: string;
    points?: string;
    reason?: string;
    locks_at?: string;
  };
  created_at: string;
  read_at: string | null;
}
const base = '/me/notifications';
export const pageSize = 30;
export function listAlerts(token: string, offset = 0) {
  return authenticatedRequest<AlertItem[]>(
    base + '?limit=' + pageSize + '&offset=' + offset,
    { headers: authenticatedHeaders(token) },
  );
}
export async function alertSnapshot(token: string) {
  invalidateQueries(base);
  const [items, counts] = await Promise.all([
    listAlerts(token),
    authenticatedRequest<{ total: number }>(base + '/unread', {
      headers: authenticatedHeaders(token),
    }),
  ]);
  return { items, total: counts.total };
}
export function readAlerts(token: string, id?: string) {
  return authenticatedRequest<void | { marked: number }>(
    base + (id === undefined ? '/read-all' : '/' + accountId(id) + '/read'),
    { method: 'POST', headers: authenticatedHeaders(token) },
  );
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function alertTarget({ kind, payload }: AlertItem): Href | null {
  const {
    tournament_id: tournamentId,
    match_id: matchId,
    step_id: stepId,
    question_id: questionId,
    ledger_id: ledgerId,
  } = payload;
  if (!uuid.test(tournamentId)) return null;
  switch (kind) {
    case 'match.followed_result':
    case 'prediction.reminder':
      return stepId && matchId && uuid.test(stepId) && uuid.test(matchId)
        ? {
            pathname:
              '/(authenticated)/tournaments/[tournamentId]/steps/[stepId]/matches/[matchId]',
            params: { tournamentId, stepId, matchId },
          }
        : null;
    case 'pickem.reminder':
    case 'pickem.question_cancelled':
      return questionId && uuid.test(questionId)
        ? {
            pathname: '/(authenticated)/tournaments/[tournamentId]/pickem',
            params: { tournamentId, questionId },
          }
        : null;
    case 'prediction.points':
    case 'pickem.points':
      return /^[1-9]\d*$/.test(String(ledgerId)) &&
        Number.isSafeInteger(Number(ledgerId))
        ? {
            pathname: '/(authenticated)/score-history',
            params: { tournamentId, ledgerId: String(ledgerId) },
          }
        : null;
    case 'award.granted':
    case 'award.revoked':
      return '/(authenticated)/awards';
    default:
      return null;
  }
}
export const isInboxKind = (kind: unknown) =>
  [
    'prediction.reminder',
    'match.followed_result',
    'pickem.reminder',
    'pickem.question_cancelled',
    'pickem.points',
    'prediction.points',
    'award.granted',
    'award.revoked',
  ].includes(String(kind));

// Expo receives the event payload without the private inbox row ID.
// Resolve only against the signed-in account, including older pages.
export async function findPushAlert(
  token: string,
  data: Record<string, unknown>,
  active: () => boolean,
) {
  invalidateQueries(base);
  for (let offset = 0; active(); offset += pageSize) {
    const page = await listAlerts(token, offset);
    const match = page.find(
      (item) =>
        item.kind === data.kind &&
        Object.entries(item.payload).every(
          ([key, value]) => String(data[key]) === String(value),
        ),
    );
    if (match || page.length < pageSize) return match;
  }
}
