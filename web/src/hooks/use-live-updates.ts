import { useEffect, useRef, useState } from 'react'

import { subscribeLive, type LiveMessage } from '@/lib/live/client'

// Rafale d'événements (spectateurs qui pronostiquent en même temps) : une seule relecture.
export const LIVE_DEBOUNCE_MS = 500

type LiveEvent = Extract<LiveMessage, { kind: 'event' }>

// Relit les données d'un écran quand le serveur signale un changement sur un de ses sujets.
// `accept` écarte les événements qui ne concernent pas l'écran. Renvoie l'état de la connexion.
export function useLiveUpdates(
  topic: string | readonly string[] | null,
  events: readonly string[],
  onUpdate: () => void,
  accept?: (event: LiveEvent) => boolean,
): boolean {
  const [live, setLive] = useState<ReadonlySet<string>>(new Set())
  const handlers = useRef({ onUpdate, accept, events })
  useEffect(() => {
    handlers.current = { onUpdate, accept, events }
  })
  const key = (topic === null ? [] : typeof topic === 'string' ? [topic] : [...topic]).join(' ')

  useEffect(() => {
    const names = key ? key.split(' ') : []
    let timer: ReturnType<typeof setTimeout> | undefined
    // Au plus une relecture par période : un flux continu ne repousse pas la mise à jour.
    const schedule = () => {
      timer ??= setTimeout(() => {
        timer = undefined
        handlers.current.onUpdate()
      }, LIVE_DEBOUNCE_MS)
    }
    const stops = names.map((name) =>
      subscribeLive(name, {
        onStatus: (connected) =>
          setLive((current) => {
            if (current.has(name) === connected) return current
            const next = new Set(current)
            if (connected) next.add(name)
            else next.delete(name)
            return next
          }),
        onMessage: (message) => {
          if (message.kind === 'resync') schedule()
          else if (handlers.current.events.includes(message.event) && (handlers.current.accept?.(message) ?? true)) schedule()
        },
      }),
    )
    return () => {
      clearTimeout(timer)
      stops.forEach((stop) => stop())
      setLive(new Set())
    }
  }, [key])

  return live.size > 0
}
