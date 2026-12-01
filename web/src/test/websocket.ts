import { act } from '@testing-library/react'
import { beforeEach, vi } from 'vitest'

// WebSocket simulé : jamais de connexion réseau pendant les tests. Un test pilote le serveur avec
// `accept()` (connexion, jeton, abonnements) puis `event()`.
export class FakeWebSocket {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSED = 3
  static instances: FakeWebSocket[] = []
  static get last() {
    return FakeWebSocket.instances[FakeWebSocket.instances.length - 1]
  }

  readonly url: string
  readyState = FakeWebSocket.CONNECTING
  sent: Array<Record<string, unknown>> = []
  onopen: (() => void) | null = null
  onmessage: ((event: { data: unknown }) => void) | null = null
  onclose: ((event: { code: number }) => void) | null = null

  constructor(url: string) {
    this.url = url
    FakeWebSocket.instances.push(this)
  }

  send(data: string) {
    const message = JSON.parse(data) as Record<string, unknown>
    this.sent.push(message)
    if (message.type === 'subscribe') this.receive({ type: 'subscribed', topic: message.topic })
  }

  close(code = 1000) {
    if (this.readyState === FakeWebSocket.CLOSED) return
    this.readyState = FakeWebSocket.CLOSED
    this.onclose?.({ code })
  }

  open() {
    this.readyState = FakeWebSocket.OPEN
    this.onopen?.()
  }

  receive(message: unknown) {
    this.onmessage?.({ data: JSON.stringify(message) })
  }

  accept() {
    act(() => {
      this.open()
      this.receive({ type: 'ready', user_id: 'me' })
    })
  }

  event(topic: string, event: string, data: Record<string, unknown> = {}) {
    act(() => this.receive({ type: 'event', topic, event, data }))
  }
}

beforeEach(() => {
  FakeWebSocket.instances = []
  vi.stubGlobal('WebSocket', FakeWebSocket)
})
