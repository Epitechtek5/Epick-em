import { useCallback, useContext, useEffect, useRef, useState } from 'react'

import { ApiError } from '@/lib/api/http'
import { ResourceRevisionContext } from './resource-revision'

export type ResourceState<T> =
  | { status: 'loading' }
  | { status: 'success'; data: T }
  | { status: 'error'; error: unknown }

// Accès perdu ou ressource disparue : les données déjà affichées ne doivent plus l'être.
function revokesData(error: unknown) {
  return error instanceof ApiError && [401, 403, 404].includes(error.status)
}

const sameList = (left: readonly unknown[], right: readonly unknown[]) =>
  left.length === right.length && left.every((value, index) => Object.is(value, right[index]))

// Charge une ressource, annule la requête en cours au changement de dépendances ou au
// démontage, et expose reload() pour l'actualisation manuelle / le « Réessayer ». refresh() (et un
// changement de ResourceRevisionContext) relit en silence : les données affichées le restent
// pendant la relecture et si elle échoue.
export function useAsyncResource<T>(
  load: (signal: AbortSignal) => Promise<T>,
  deps: readonly unknown[],
) {
  const revision = useContext(ResourceRevisionContext)
  const [state, setState] = useState<ResourceState<T>>({ status: 'loading' })
  const [version, setVersion] = useState(0)
  const [quietVersion, setQuietVersion] = useState(0)
  const lastKey = useRef<readonly unknown[] | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    let active = true
    const key = [...deps, version]
    const quiet = lastKey.current !== null && sameList(lastKey.current, key)
    lastKey.current = key
    if (!quiet) setState((current) => (current.status === 'loading' ? current : { status: 'loading' }))
    load(controller.signal).then(
      (data) => {
        if (active) setState({ status: 'success', data })
      },
      (error: unknown) => {
        if (!active) return
        setState((current) =>
          quiet && current.status === 'success' && !revokesData(error) ? current : { status: 'error', error },
        )
      },
    )
    return () => {
      active = false
      controller.abort()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, version, revision, quietVersion])

  const reload = useCallback(() => setVersion((v) => v + 1), [])
  const refresh = useCallback(() => setQuietVersion((v) => v + 1), [])
  return { state, reload, refresh }
}
