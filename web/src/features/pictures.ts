import { useEffect, useState } from 'react'

import { uuid } from '@/features/teams/validation'
import type { MessageKey } from '@/i18n/context'
import { apiRequest } from '@/lib/api/client'

export interface Picture {
  data_url: string
  preset?: string
}

export type PictureInput = { preset: string } | { data_url: string }
export type PictureKind = 'teams' | 'tournament-teams' | 'users' | 'tournaments' | 'games'
export type PictureChoice = Picture | null | undefined

export function pictureInput(choice: Picture) {
  return choice.preset ? { preset: choice.preset } : { data_url: choice.data_url }
}

export function readPicture(file: File): Promise<Picture> {
  return new Promise((resolve, reject) => {
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || !file.size || file.size > 2 * 1024 * 1024) {
      reject(new Error('Invalid image'))
      return
    }
    const reader = new FileReader()
    reader.onerror = () => reject(reader.error)
    reader.onload = () => resolve({ data_url: String(reader.result) })
    reader.readAsDataURL(file)
  })
}

export function listDefaults(signal: AbortSignal) {
  return apiRequest<Array<Picture & { id: string }>>('/pictures/defaults', { skipAuth: true, signal })
}

// Only send credentials to a known API resource. Old records can still carry external URLs.
const RESOURCE = /^\/(?:public\/)?pictures\/(?:users|teams|tournament-teams|tournaments|games)\/[a-f0-9-]{36}(?:\?slot=\d)?$/i

export function usePicture(source?: string | null) {
  const path = source && RESOURCE.test(source) ? source : undefined
  const [image, setImage] = useState<{ path: string; src?: string }>()
  useEffect(() => {
    if (!path) return
    const controller = new AbortController()
    apiRequest<Picture | undefined>(path, { signal: controller.signal, skipAuth: path.startsWith('/public/') })
      .then((picture) => {
        if (!controller.signal.aborted) setImage({ path, src: picture?.data_url })
      })
      .catch(() => {
        if (!controller.signal.aborted) setImage({ path })
      })
    return () => controller.abort()
  }, [path])
  const src = path ? (image?.path === path ? image.src : undefined) : source
  return src && /^(?:https?:\/\/|data:image\/(?:png|jpeg|webp);base64,)/i.test(src) ? src : undefined
}

export async function savePicture(kind: PictureKind, id: string, choice: PictureChoice, slot = 0) {
  if (choice === undefined) return
  const query = kind === 'games' ? `?slot=${slot}` : ''
  await apiRequest(`/pictures/${kind}/${uuid(id)}${query}`, {
    method: choice ? 'PUT' : 'DELETE',
    body: choice ? pictureInput(choice) : undefined,
    expectedStatus: 204,
  })
}

export function usePictureEditor(kind: PictureKind, original?: string | null) {
  const [choice, setChoice] = useState<PictureChoice>()
  const [reading, setReading] = useState(false)
  const source = choice === undefined ? original : choice?.data_url

  async function save(id: string, success: MessageKey) {
    try {
      await savePicture(kind, id, choice)
      return success
    } catch {
      // The record already exists. Go to its details instead of resubmitting a creation.
      return 'pictures.partial'
    }
  }

  return {
    choice, source, reading, save,
    changed: choice !== undefined,
    props: { source, choice, onChange: (next: PictureChoice) => setChoice(next === null && !original ? undefined : next), onReading: setReading },
  }
}
