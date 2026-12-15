import { apiRequest } from '@/lib/api/client'
import { savePicture, type Picture } from '@/features/pictures'
import { gameId } from './validation'

export type GalleryItem = string | Picture

export function galleryChanged(original: string[], next: GalleryItem[]) {
  return next.length !== original.length || next.some((item, index) => item !== original[index])
}

// Slots remain stable on delete. Read moved files before overwriting their old slots.
export async function saveGallery(id: string, original: string[], next: GalleryItem[]) {
  if (!galleryChanged(original, next)) return
  const prefix = `/pictures/games/${gameId(id)}?slot=`
  if (next.length === 0 && original.length && !original[0].startsWith(prefix)) {
    await savePicture('games', id, null)
    return
  }
  const removed = new Set(original.filter((item) => item.startsWith(prefix)))
  const changes = await Promise.all(next.map(async (item, index) => {
    const target = prefix + index
    removed.delete(target)
    if (typeof item !== 'string') return item
    if (item === target) return undefined
    if (!item.startsWith(prefix) || !/^\d$/.test(item.slice(prefix.length))) throw new Error('Invalid game picture')
    const picture = await apiRequest<Picture>(item)
    if (!picture?.data_url) throw new Error('Image unavailable')
    return picture
  }))
  for (const [slot, choice] of changes.entries()) await savePicture('games', id, choice, slot)
  for (const path of removed) await savePicture('games', id, null, Number(path.slice(prefix.length)))
}
