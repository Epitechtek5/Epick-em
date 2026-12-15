import {
  picturePath,
  resolvePicture,
  savePicture,
  type PictureChoice,
} from '@/features/pictures/api';
import type { GameValues } from './types';

export function changedGallery(
  original: string[],
  images: GameValues['images'],
) {
  return (
    images.length !== original.length ||
    images.some((item, index) => item !== original[index])
  );
}

// Snapshot moved images before overwriting their source slots. Keep snapshots on retry.
export async function saveGallery(
  token: string,
  id: string,
  original: string[],
  images: GameValues['images'],
  snapshots: Map<string, string>,
) {
  const changes = new Map<number, PictureChoice>();
  for (const [index, image] of images.entries()) {
    if (typeof image !== 'string') {
      changes.set(index, image);
      continue;
    }
    if (image === picturePath('games', id, index)) continue;
    const data = snapshots.get(image) ?? (await resolvePicture(image));
    if (!data) throw new Error('Missing picture');
    snapshots.set(image, data);
    changes.set(index, { data_url: data });
  }
  for (const source of original) {
    const match = source.match(/\?slot=(\d)$/);
    if (match && Number(match[1]) >= images.length)
      changes.set(Number(match[1]), null);
  }
  if (!images.length && !changes.size) changes.set(0, null);
  for (const [slot, picture] of changes)
    await savePicture(token, 'games', id, picture, slot);
}
