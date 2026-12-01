import { useCallback, useEffect, useRef, useState } from 'react'

export const ANNOUNCE_DEBOUNCE_MS = 1_500
const CLEAR_MS = 5_000

// Message pour une zone `role="status"` : regroupé, pour qu'une rafale de mises à jour ne soit lue
// qu'une fois, puis effacé pour qu'un message identique soit relu plus tard.
export function useAnnouncement() {
  const [message, setMessage] = useState('')
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const announce = useCallback((text: string) => {
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      setMessage(text)
      timer.current = setTimeout(() => setMessage(''), CLEAR_MS)
    }, ANNOUNCE_DEBOUNCE_MS)
  }, [])
  return { message, announce }
}
