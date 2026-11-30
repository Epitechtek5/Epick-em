import { act, render, screen } from '@testing-library/react'

import { ApiError } from '@/lib/api/http'
import { ResourceRevisionContext } from './resource-revision'
import { useAsyncResource } from './use-async-resource'

type Load = () => Promise<string>

function Probe({ load, dep }: { load: Load; dep: number }) {
  const { state, refresh } = useAsyncResource(load, [dep])
  return (
    <button onClick={refresh}>
      {state.status === 'success' ? state.data : state.status === 'error' ? 'erreur' : 'chargement'}
    </button>
  )
}

const view = (load: Load, revision: number, dep = 1) => (
  <ResourceRevisionContext.Provider value={revision}>
    <Probe load={load} dep={dep} />
  </ResourceRevisionContext.Provider>
)

describe('useAsyncResource : relecture silencieuse', () => {
  it('garde les données affichées pendant et après une relecture qui échoue', async () => {
    let load: Load = async () => 'v1'
    const { rerender } = render(view(() => load(), 0))
    expect(await screen.findByText('v1')).toBeInTheDocument()

    let finish: (value: string) => void = () => {}
    load = () => new Promise((resolve) => (finish = resolve))
    rerender(view(() => load(), 1))
    expect(screen.getByText('v1')).toBeInTheDocument()
    await act(async () => finish('v2'))
    expect(screen.getByText('v2')).toBeInTheDocument()

    load = () => Promise.reject(new ApiError(503, undefined))
    await act(async () => screen.getByRole('button').click())
    expect(screen.getByText('v2')).toBeInTheDocument()
  })

  it('retire des données devenues inaccessibles', async () => {
    let load: Load = async () => 'v1'
    const { rerender } = render(view(() => load(), 0))
    await screen.findByText('v1')
    load = () => Promise.reject(new ApiError(404, undefined))
    rerender(view(() => load(), 1))
    expect(await screen.findByText('erreur')).toBeInTheDocument()
  })

  it('un changement de dépendance recharge toujours visiblement', async () => {
    let load: Load = async () => 'v1'
    const { rerender } = render(view(() => load(), 0))
    await screen.findByText('v1')
    load = () => new Promise(() => {})
    rerender(view(() => load(), 1, 2))
    expect(screen.getByText('chargement')).toBeInTheDocument()
  })
})
