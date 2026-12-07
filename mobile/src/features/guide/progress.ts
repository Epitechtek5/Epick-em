import * as SecureStore from 'expo-secure-store';
import { authenticatedRequest } from '@/lib/api';
import { authenticatedHeaders } from '@/features/users/api';

const path = '/me/mobile-tour/v1';
const key = (account: string) => 'epickem.tour.v1.' + account;
type Progress = { step: number };

export async function saveProgress(
  account: string,
  token: string,
  step: number,
) {
  // Acknowledgements survive a disconnected session. The server applies them monotonically.
  await SecureStore.setItemAsync(key(account), String(step));
  const result = await authenticatedRequest<Progress>(path, {
    method: 'PATCH',
    headers: authenticatedHeaders(token),
    body: JSON.stringify({ step }),
  });
  if ((await SecureStore.getItemAsync(key(account))) === String(step))
    await SecureStore.deleteItemAsync(key(account));
  return result.step;
}

export async function readProgress(account: string, token: string) {
  const local = Number(await SecureStore.getItemAsync(key(account)));
  if (Number.isInteger(local) && local >= 1 && local <= 5) {
    return saveProgress(account, token, local).catch(() => local);
  }
  return (
    await authenticatedRequest<Progress>(path, {
      headers: authenticatedHeaders(token),
    })
  ).step;
}
