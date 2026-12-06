import { vi } from 'vitest'

import { makeJwt } from '@/test/jwt'
import { jsonResponse, mockFetch, signInAs } from '@/test/render'
import { FakeWebSocket } from '@/test/websocket'
import { tokenStore } from '@/lib/auth/token-store'
import { liveUrl, subscribeLive, type LiveMessage } from './client'

const stops: Array<() => void> = []
function follow(topic: string) {
  const messages: LiveMessage[] = []
  const status: boolean[] = []
  const stop = subscribeLive(topic, { onMessage: (message) => messages.push(message), onStatus: (value) => status.push(value) })
  stops.push(stop)
  return { messages, status, stop }
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  stops.splice(0).forEach((stop) => stop())
  vi.runOnlyPendingTimers()
  vi.useRealTimers()
})

describe('client temps réel', () => {
  it('calcule l’adresse du WebSocket', () => {
    expect(liveUrl('/api', 'https://epickem.eu/app')).toBe('wss://epickem.eu/api/ws')
    expect(liveUrl('http://localhost:8080', 'http://localhost:5173')).toBe('ws://localhost:8080/ws')
  })

  it('n’ouvre rien sans session', () => {
    follow('leaderboard')
    expect(FakeWebSocket.instances).toHaveLength(0)
  })

  it('partage une connexion, envoie le jeton en premier et jamais dans l’adresse', () => {
    signInAs()
    const token = tokenStore.get()?.accessToken
    const first = follow('leaderboard')
    const second = follow('tournament:1')
    expect(FakeWebSocket.instances).toHaveLength(1)
    const socket = FakeWebSocket.last
    expect(socket.url).not.toContain(token)
    socket.accept()
    expect(socket.sent).toEqual([
      { type: 'auth', token },
      { type: 'subscribe', topic: 'leaderboard' },
      { type: 'subscribe', topic: 'tournament:1' },
    ])
    expect(first.status).toEqual([true])
    expect(first.messages).toEqual([{ kind: 'resync' }])

    socket.event('tournament:1', 'predictions.updated', { match_id: 'm' })
    expect(second.messages.at(-1)).toEqual({ kind: 'event', topic: 'tournament:1', event: 'predictions.updated', data: { match_id: 'm' } })
    expect(first.messages).toHaveLength(1)
    socket.receive({ type: 'resync' })
    expect(first.messages).toHaveLength(2)
    socket.onmessage?.({ data: 'illisible' })
  })

  it('se désabonne et ferme la connexion inutilisée', () => {
    signInAs()
    const { stop } = follow('leaderboard')
    const socket = FakeWebSocket.last
    socket.accept()
    stop()
    expect(socket.sent.at(-1)).toEqual({ type: 'unsubscribe', topic: 'leaderboard' })
    vi.advanceTimersByTime(5_000)
    expect(socket.readyState).toBe(FakeWebSocket.CLOSED)
  })

  it('se reconnecte après une coupure et demande de tout relire', () => {
    signInAs()
    const { status, messages } = follow('leaderboard')
    FakeWebSocket.last.accept()
    FakeWebSocket.last.close(1006)
    expect(status).toEqual([true, false])
    vi.advanceTimersByTime(1_000)
    expect(FakeWebSocket.instances).toHaveLength(2)
    FakeWebSocket.last.accept()
    expect(status).toEqual([true, false, true])
    expect(messages).toHaveLength(2)
  })

  it('renouvelle le jeton expiré avant de se reconnecter', async () => {
    signInAs()
    follow('leaderboard')
    FakeWebSocket.last.accept()
    const renewed = makeJwt('user', 'alice', 4102444900)
    mockFetch(jsonResponse(200, { access_token: renewed, refresh_token: 'refresh-2' }))
    FakeWebSocket.last.close(4001)
    await vi.advanceTimersByTimeAsync(1_500)
    expect(FakeWebSocket.instances).toHaveLength(2)
    FakeWebSocket.last.accept()
    expect(FakeWebSocket.last.sent[0]).toEqual({ type: 'auth', token: renewed })
  })

  it('se ferme avec la session', () => {
    signInAs()
    follow('leaderboard')
    const socket = FakeWebSocket.last
    socket.accept()
    tokenStore.clear()
    expect(socket.readyState).toBe(FakeWebSocket.CLOSED)
    vi.advanceTimersByTime(60_000)
    expect(FakeWebSocket.instances).toHaveLength(1)
  })
})
