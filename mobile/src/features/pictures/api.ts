import { apiRequest, authenticatedRequest } from '@/lib/api';
import { authenticatedHeaders } from '@/features/users/api';

export type PictureKind =
  'teams' | 'users' | 'tournaments' | 'tournament-teams' | 'games';
export interface PicturePreset {
  id: string;
  data_url: string;
}
export type PictureChoice = { data_url: string; preset?: string } | null;
export type PictureInput = { data_url: string } | { preset: string };
export function pictureBody(choice: NonNullable<PictureChoice>): PictureInput {
  return choice.preset
    ? { preset: choice.preset }
    : { data_url: choice.data_url };
}
export function picturePath(kind: PictureKind, id: string, slot = 0) {
  if (
    !/^[a-zA-Z0-9_-]+$/.test(id) ||
    !Number.isInteger(slot) ||
    slot < 0 ||
    slot > 9
  )
    throw new Error('Invalid picture identifier');
  return (
    '/pictures/' + kind + '/' + id + (kind === 'games' ? '?slot=' + slot : '')
  );
}
export function listPictures() {
  return apiRequest<PicturePreset[]>('/pictures/defaults');
}

const listeners = new Set<(path: string) => void>();
export function observePictures(listener: (path: string) => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export async function resolvePicture(path: string, publicView = false) {
  if (
    !/^\/pictures\/(users|teams|tournament-teams|tournaments|games)\/[\w-]+(\?slot=\d)?$/.test(
      path,
    )
  )
    return;
  type Response = { data_url: string } | undefined;
  const image = publicView
    ? await apiRequest<Response>('/public' + path)
    : await authenticatedRequest<Response>(path, {});
  return image?.data_url;
}

export async function savePicture(
  token: string,
  kind: PictureKind,
  id: string,
  choice?: PictureChoice,
  slot = 0,
) {
  if (choice === undefined) return;
  const path = picturePath(kind, id, slot);
  await authenticatedRequest<void>(path, {
    headers: authenticatedHeaders(token),
    ...(choice
      ? { method: 'PUT', body: JSON.stringify(pictureBody(choice)) }
      : { method: 'DELETE' }),
  });
  listeners.forEach((listener) => listener(path));
}
