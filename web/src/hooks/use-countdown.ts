import { useEffect, useRef, useState } from 'react'

const CHECK_MS = 15_000

// Secondes restantes avant l'échéance (null sans échéance), à la minute près au-delà d'une minute.
// À zéro, `onExpiry` est appelé tout de suite puis toutes les 15 s : seul le serveur verrouille,
// l'horloge du navigateur peut être en avance sur la sienne.
export function useCountdown(deadline: string | null, onExpiry: () => void): number | null {
  const target = deadline ? Date.parse(deadline) : NaN
  const [now, setNow] = useState(() => Date.now())
  const expiry = useRef(onExpiry)
  useEffect(() => {
    expiry.current = onExpiry
  })

  useEffect(() => {
    if (!Number.isFinite(target)) return
    let lastCheck = 0
    const tick = () => {
      const current = Date.now()
      setNow(current)
      if (current >= target && current - lastCheck >= CHECK_MS) {
        lastCheck = current
        expiry.current()
      }
    }
    const first = setTimeout(tick, 0)
    const timer = setInterval(tick, 1_000)
    return () => {
      clearTimeout(first)
      clearInterval(timer)
    }
  }, [target])

  if (!Number.isFinite(target)) return null
  const seconds = Math.max(0, Math.ceil((target - now) / 1000))
  return seconds > 60 ? Math.ceil(seconds / 60) * 60 : seconds
}
