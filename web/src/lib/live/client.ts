import { baseUrl } from '@/lib/api/http'
import { refreshSession } from '@/lib/auth/session'
import { tokenStore } from '@/lib/auth/token-store'

// Client du WebSocket temps réel (GET /ws, voir docs/temps-reel.md) : une seule connexion pour
// toute l'application, ouverte tant qu'un écran suit un sujet. Les messages ne portent que des
// identifiants : l'écran relit l'API. Le jeton part dans le premier message, jamais dans l'URL.

export type LiveMessage =
  // Tout relire : abonnement confirmé (changements possibles depuis la lecture) ou messages perdus.
  | { kind: 'resync' }
  | { kind: 'event'; topic: string; event: string; data: Record<string, unknown> }

export interface LiveListener {
  onMessage: (message: LiveMessage) => void
  onStatus: (connected: boolean) => void
}

// Plafond d'abonnements par connexion côté serveur.
export const MAX_TOPICS = 50
const RETRY_MIN_MS = 1_000
const RETRY_MAX_MS = 30_000
// Laisse le temps de changer de page sans fermer puis rouvrir la connexion.
const IDLE_CLOSE_MS = 3_000
const CLOSE_UNAUTHORIZED = 4001

export function liveUrl(base = baseUrl, origin = location.href): string {
  const url = new URL(`${base}/ws`, origin)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  return url.href
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const topics = new Map<string, Set<LiveListener>>()
// Sujets dont l'abonnement est confirmé sur la connexion en cours.
const confirmed = new Set<string>()
let socket: WebSocket | null = null
let ready = false
let usedToken: string | null = null
let attempts = 0
let retryTimer: ReturnType<typeof setTimeout> | undefined
let idleTimer: ReturnType<typeof setTimeout> | undefined

function send(message: unknown) {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message))
}

function dropConfirmed() {
  const dropped = [...confirmed]
  confirmed.clear()
  for (const topic of dropped) topics.get(topic)?.forEach((listener) => listener.onStatus(false))
}

function disconnect() {
  clearTimeout(retryTimer)
  clearTimeout(idleTimer)
  retryTimer = undefined
  idleTimer = undefined
  const previous = socket
  socket = null
  ready = false
  usedToken = null
  dropConfirmed()
  previous?.close()
}

function scheduleRetry() {
  if (retryTimer !== undefined || topics.size === 0 || !tokenStore.get()) return
  const delay = Math.min(RETRY_MIN_MS * 2 ** attempts, RETRY_MAX_MS)
  attempts += 1
  retryTimer = setTimeout(() => {
    retryTimer = undefined
    connect()
  }, delay)
}

function receive(raw: unknown) {
  if (typeof raw !== 'string') return
  let message: unknown
  try {
    message = JSON.parse(raw)
  } catch {
    return
  }
  if (!isRecord(message)) return
  const topic = typeof message.topic === 'string' ? message.topic : ''
  if (message.type === 'ready') {
    ready = true
    for (const name of topics.keys()) send({ type: 'subscribe', topic: name })
  } else if (message.type === 'subscribed') {
    attempts = 0
    const listeners = topics.get(topic)
    if (!listeners) return
    confirmed.add(topic)
    for (const listener of [...listeners]) {
      listener.onStatus(true)
      listener.onMessage({ kind: 'resync' })
    }
  } else if (message.type === 'resync') {
    for (const listener of new Set([...topics.values()].flatMap((set) => [...set]))) listener.onMessage({ kind: 'resync' })
  } else if (message.type === 'event' && typeof message.event === 'string') {
    const event: LiveMessage = { kind: 'event', topic, event: message.event, data: isRecord(message.data) ? message.data : {} }
    for (const listener of [...(topics.get(topic) ?? [])]) listener.onMessage(event)
  }
}

function connect() {
  const tokens = tokenStore.get()
  if (socket || !tokens || topics.size === 0 || typeof WebSocket === 'undefined') return
  let connection: WebSocket
  try {
    connection = new WebSocket(liveUrl())
  } catch {
    scheduleRetry()
    return
  }
  socket = connection
  connection.onopen = () => {
    if (socket !== connection) return
    usedToken = tokenStore.get()?.accessToken ?? tokens.accessToken
    send({ type: 'auth', token: usedToken })
  }
  connection.onmessage = ({ data }) => {
    if (socket === connection) receive(data)
  }
  connection.onclose = ({ code }) => {
    if (socket !== connection) return
    const token = usedToken
    socket = null
    ready = false
    usedToken = null
    dropConfirmed()
    // Jeton expiré et pas encore renouvelé ailleurs. Un renouvellement refusé ferme la session :
    // il n'y a alors plus de nouvel essai.
    if (code === CLOSE_UNAUTHORIZED && token !== null && tokenStore.get()?.accessToken === token) {
      void refreshSession()
        .catch(() => undefined)
        .finally(scheduleRetry)
    } else {
      scheduleRetry()
    }
  }
}

// Fermeture de session : plus de connexion. Ouverture : connexion si un écran attend.
let hadSession = tokenStore.get() !== null
tokenStore.subscribe(() => {
  const hasSession = tokenStore.get() !== null
  if (!hasSession) {
    attempts = 0
    disconnect()
  } else if (!hadSession) {
    connect()
  }
  hadSession = hasSession
})

// Suit un sujet (`tournament:<id>` ou `leaderboard`) ; renvoie la fonction de désabonnement.
export function subscribeLive(topic: string, listener: LiveListener): () => void {
  clearTimeout(idleTimer)
  idleTimer = undefined
  const listeners = topics.get(topic)
  if (listeners) {
    listeners.add(listener)
    if (confirmed.has(topic)) listener.onStatus(true)
  } else if (topics.size < MAX_TOPICS) {
    topics.set(topic, new Set([listener]))
    if (ready) send({ type: 'subscribe', topic })
    else if (!socket && retryTimer === undefined) connect()
  }
  return () => {
    const current = topics.get(topic)
    if (!current?.delete(listener) || current.size > 0) return
    topics.delete(topic)
    confirmed.delete(topic)
    if (ready) send({ type: 'unsubscribe', topic })
    if (topics.size === 0) idleTimer = setTimeout(disconnect, IDLE_CLOSE_MS)
  }
}
