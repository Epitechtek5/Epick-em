import { useCallback, useEffect, useState } from 'react'

import { getSecurity, type SecurityStatus } from '@/features/security/api'

// Méthodes de connexion du compte. Les dernières valeurs restent affichées pendant une
// actualisation, pour ne pas démonter les formulaires qui en dépendent.
export function useSecurityStatus() {
  const [status, setStatus] = useState<SecurityStatus | null>(null)
  const [failed, setFailed] = useState(false)
  const [version, setVersion] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    getSecurity(controller.signal).then(
      (value) => {
        if (controller.signal.aborted) return
        setStatus(value)
        setFailed(false)
      },
      () => {
        if (!controller.signal.aborted) setFailed(true)
      },
    )
    return () => controller.abort()
  }, [version])

  const reload = useCallback(() => {
    setFailed(false)
    setVersion((current) => current + 1)
  }, [])

  return { status, failed, reload }
}
