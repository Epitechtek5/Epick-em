import { act, renderHook, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { vi } from 'vitest'

import type { DashboardSnapshot, QuestionStats } from '@/features/dashboard/types'
import type { Match } from '@/features/matches/types'
import type { LeaderboardRow } from '@/features/predictions/types'
import type { Tournament } from '@/features/tournaments/types'
import { ANNOUNCE_WINDOW_MS, useDashboardAnnouncement } from '@/hooks/use-dashboard-announcement'
import { I18nProvider } from '@/i18n/I18nProvider'
import { ELIM_GROUPS, ELIM_ONGOING, FINAL_ID, makeMatch, participant, SEMI_1_ID, SEMI_2_ID } from '@/test/matches'
import { FUTURE, makeQuestion } from '@/test/predictions'
import { BOB, CAROL, jsonResponse, ME, renderApp, routeFetch, signInAs, userResponse } from '@/test/render'
import { P_BOB, P_ME, SOLO } from '@/test/tournaments'
import { FakeWebSocket } from '@/test/websocket'

const LAN: Tournament = { ...SOLO, status: 'ongoing', name: 'LAN Hiver' }
const GROUP = {
  id: '13131313-1313-4313-8313-131313131313',
  name: 'Les copains',
  owner_id: ME.id,
  members: [],
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
}
const FOREIGN_GROUP = '14141414-1414-4414-8414-141414141414'

const row = (user: { id: string; username: string }, rank: number, points: number): LeaderboardRow => ({
  rank,
  user_id: user.id,
  username: user.username,
  points,
  correct: 1,
  resolved: 2,
})

let nextId = 0
function question(overrides: Partial<QuestionStats>): QuestionStats {
  nextId += 1
  return {
    question_id: `15151515-1515-4515-8515-${String(nextId).padStart(12, '0')}`,
    kind: 'tournament_winner',
    params: {},
    points: 30,
    locks_at: FUTURE,
    state: 'open',
    cancellation_reason: null,
    answers: 0,
    pending: 0,
    correct: 0,
    partial: 0,
    incorrect: 0,
    void: 0,
    success_rate: null,
    split: {},
    ...overrides,
  }
}

// 5 réponses : 2 justes, 1 partielle, 1 fausse, 1 sans objet ; taux 2 / 4.
const winner = question({
  state: 'resolved',
  answers: 5,
  correct: 2,
  partial: 1,
  incorrect: 1,
  void: 1,
  success_rate: 0.5,
  split: { [P_ME.id]: 4, [P_BOB.id]: 1 },
})

const locked = makeMatch({
  id: SEMI_1_ID,
  step_id: ELIM_ONGOING.id,
  group_id: null,
  round: 1,
  next_match_id: FINAL_ID,
  status: 'ongoing',
  participants: [participant(SEMI_1_ID, P_ME.id), participant(SEMI_1_ID, P_BOB.id)],
})
const open = makeMatch({
  id: SEMI_2_ID,
  step_id: ELIM_ONGOING.id,
  group_id: null,
  round: 1,
  next_match_id: FINAL_ID,
  participants: [participant(SEMI_2_ID, P_ME.id), participant(SEMI_2_ID, P_BOB.id)],
})

function snapshot(overrides: Partial<DashboardSnapshot> = {}, matches: Match[] = [locked, open]): DashboardSnapshot {
  return {
    generated_at: '2026-12-16T18:00:00Z',
    tournament: { id: LAN.id, name: LAN.name, status: LAN.status },
    steps: [{ ...ELIM_ONGOING, groups: ELIM_GROUPS, matches }],
    matches: {
      current: matches.filter((match) => match.status === 'ongoing'),
      upcoming: matches.filter((match) => match.status === 'scheduled'),
      finished: matches.filter((match) => match.status === 'finished'),
    },
    pick_splits: [{ match_id: SEMI_1_ID, count: 4, distribution: { [P_ME.id]: 3, [P_BOB.id]: 1 } }],
    leaderboards: { overall: [row(CAROL, 1, 90)], tournament: [row(BOB, 1, 40), row(ME, 2, 10)], group: null },
    questions: [winner],
    ...overrides,
  }
}

function server(initial = snapshot()) {
  const state = { snapshot: initial, member: true, groupGate: Promise.resolve(), dashboards: [] as string[] }
  routeFetch(async (path) => {
    const user = userResponse(path)
    if (user) return user
    const [route, query = ''] = path.split('?')
    if (route === '/tournaments') return jsonResponse(200, [LAN])
    if (route === '/groups') return jsonResponse(200, state.member ? [GROUP] : [])
    if (route === `/tournaments/${LAN.id}/dashboard`) {
      state.dashboards.push(query)
      const group = new URLSearchParams(query).get('group_id')
      if (!group) return jsonResponse(200, state.snapshot)
      await state.groupGate
      if (group !== GROUP.id || !state.member) return jsonResponse(404, { error: 'not_found' })
      return jsonResponse(200, { ...state.snapshot, leaderboards: { ...state.snapshot.leaderboards, group: [row(ME, 1, 10)] } })
    }
    if (route === `/tournaments/${LAN.id}`) return jsonResponse(200, LAN)
    if (route === `/tournaments/${LAN.id}/pickem`) {
      return jsonResponse(
        200,
        state.snapshot.questions.map((stats) =>
          makeQuestion({ id: stats.question_id, kind: stats.kind, stat_label: 'Agent', options: [{ key: 'jett', label: 'Jett' }] }),
        ),
      )
    }
    if (route.endsWith('/participants')) return jsonResponse(200, [P_ME, P_BOB])
    if (route.endsWith('/teams')) return jsonResponse(200, [])
    return jsonResponse(404, { error: 'not_found' })
  })
  return state
}

const region = (name: string) => screen.getByRole('region', { name })
const ranking = () => region('Classement des spectateurs')
const splits = () => region('Pronostics du public')
const questions = () => region('Réussite au Pick’em')
const selector = () => screen.getByRole('combobox', { name: 'Classement affiché' })
const text = (element: HTMLElement) => element.textContent?.replace(/\s/g, ' ')

describe('Audience de l’écran en direct (/live)', () => {
  beforeEach(() => signInAs('user'))

  it('montre les nombres et taux du serveur, puis ceux d’une correction', async () => {
    const state = server()
    renderApp(`/live?tournament=${LAN.id}`)

    const split = await screen.findByRole('list', { name: 'Pronostics des spectateurs' })
    await waitFor(() => expect(within(split).getAllByRole('listitem').map(text)).toEqual(['alice3 (75 %)', 'bob1 (25 %)']))
    expect(within(splits()).getByText('Pronostics : 4')).toBeInTheDocument()

    const card = within(questions()).getByRole('article', { name: 'Qui gagnera le tournoi ?' })
    expect(text(card)).toContain('50 %')
    expect(within(card).getByText('Réponses : 5')).toBeInTheDocument()
    expect(within(card).getByText('Réponses justes : 2 sur 4 tranchées')).toBeInTheDocument()
    expect(text(card)).toContain('Juste2En partie juste1Faux1Sans objet1')
    expect(within(card).getAllByRole('listitem').map(text)).toEqual(['alice4 (80 %)', 'bob1 (20 %)'])

    // Correction : le résultat change, donc le taux et le classement aussi.
    FakeWebSocket.last.accept()
    state.snapshot = snapshot({
      questions: [{ ...winner, correct: 1, partial: 0, incorrect: 3, success_rate: 0.25 }],
      leaderboards: { overall: [], tournament: [row(ME, 1, 70), row(BOB, 2, 40)], group: null },
    })
    FakeWebSocket.last.event(`tournament:${LAN.id}`, 'leaderboard.updated', { tournament_id: LAN.id })
    expect(await screen.findByText('Réponses justes : 1 sur 4 tranchées')).toBeInTheDocument()
    expect(text(questions())).toContain('25 %')
    expect(text(questions())).not.toContain('50 %')
    expect(within(ranking()).getAllByRole('row')[1]).toHaveTextContent(/alice.*70/)
  })

  it('ne révèle aucun choix avant le verrouillage', async () => {
    // Même si le serveur laissait filtrer une répartition, la question ouverte ne la montre pas.
    server(
      snapshot({
        pick_splits: [],
        questions: [question({ answers: 3, pending: 3, split: { [P_ME.id]: 3 } }), question({ kind: 'total', params: { metric: 'matches' }, state: 'upcoming' })],
      }),
    )
    renderApp(`/live?tournament=${LAN.id}`)

    expect(await screen.findByText('Matchs pas encore verrouillés, répartition masquée : 2')).toBeInTheDocument()
    expect(within(splits()).queryByRole('list')).not.toBeInTheDocument()
    const card = within(questions()).getByRole('article', { name: 'Qui gagnera le tournoi ?' })
    expect(within(card).getByText('Réponses ouvertes')).toBeInTheDocument()
    expect(within(card).getByText('Les choix restent masqués jusqu’à la fermeture.')).toBeInTheDocument()
    expect(within(card).queryByRole('list')).not.toBeInTheDocument()
    expect(text(questions())).not.toMatch(/alice|%/)
    expect(within(questions()).getByText('Pas encore ouverte')).toBeInTheDocument()
  })

  it('distingue vide, en attente, annulé, sans réponse tranchée et aucune réponse juste', async () => {
    server(
      snapshot(
        {
          pick_splits: [{ match_id: SEMI_1_ID, count: 0, distribution: {} }],
          questions: [
            question({ kind: 'total', params: { metric: 'matches' }, state: 'pending', answers: 2, pending: 2, split: { '3': 2 } }),
            question({ kind: 'yes_no', params: { predicate: 'decider_game' }, state: 'cancelled', cancellation_reason: 'data_unavailable', answers: 1, void: 1, split: { true: 1 } }),
            question({ kind: 'top_scorer', state: 'resolved' }),
            question({ state: 'resolved', answers: 1, void: 1, split: { [P_BOB.id]: 1 } }),
            question({ kind: 'most_picked', params: { stat: 'agent' }, state: 'resolved', answers: 2, incorrect: 2, success_rate: 0, split: { jett: 2 } }),
          ],
        },
        [locked, { ...open, status: 'cancelled' }],
      ),
    )
    renderApp(`/live?tournament=${LAN.id}`)
    const card = (name: string) => within(questions()).findByRole('article', { name })

    const pending = await waitFor(() => card('Combien de matchs seront joués ?'))
    expect(text(pending)).toContain('Le taux de réussite s’affichera avec le résultat.')
    const cancelled = await card('Une série ira-t-elle jusqu’à sa dernière partie ?')
    expect(within(cancelled).getByText('Annulée')).toBeInTheDocument()
    expect(text(cancelled)).toContain('le tournoi s’est terminé sans la donnée nécessaire pour trancher.')
    expect(text(cancelled)).toContain('Oui1 (100 %)')
    const empty = await card('Qui marquera le plus de points ?')
    expect(within(empty).getByText('Aucune réponse.')).toBeInTheDocument()
    expect(text(empty)).not.toContain('%')
    expect(text(await card('Qui gagnera le tournoi ?'))).toContain('Aucune réponse tranchée : pas de taux de réussite.')
    // 0 % n'est pas « aucune réponse » ; les libellés de la statistique et de l'option sont lus.
    const wrong = await card('Quel choix sera le plus fréquent en « Agent » ?')
    expect(text(wrong)).toContain('0 %')
    expect(text(wrong)).toContain('Jett2 (100 %)')

    expect(within(splits()).getByText('Aucun pronostic sur ce match.')).toBeInTheDocument()
    expect(within(splits()).getByText('Matchs annulés, pronostics sans objet : 1')).toBeInTheDocument()
  })

  it('change de classement sans quitter l’écran, et nomme celui qui est projeté', async () => {
    const state = server()
    const user = userEvent.setup()
    renderApp(`/live?tournament=${LAN.id}`)
    expect(await screen.findByRole('heading', { name: 'Classement de ce tournoi' })).toBeInTheDocument()
    expect(within(ranking()).getByRole('table')).toHaveTextContent(/bob.*alice/)

    await user.selectOptions(selector(), 'overall')
    expect(screen.getByRole('heading', { name: 'Classement général, tous tournois confondus' })).toBeInTheDocument()
    expect(within(ranking()).getByRole('table')).toHaveTextContent('carol')

    // Seul mon groupe est proposé. Pendant la lecture, l'écran et le focus restent en place.
    await screen.findByRole('option', { name: 'Les copains' })
    expect(within(selector()).getAllByRole('option')).toHaveLength(3)
    let release = () => {}
    state.groupGate = new Promise((resolve) => (release = resolve))
    const before = selector()
    await user.selectOptions(before, GROUP.id)
    expect(screen.getByRole('heading', { name: 'Groupe privé « Les copains », sur ce tournoi' })).toBeInTheDocument()
    expect(within(ranking()).getByText('Chargement du classement…')).toBeInTheDocument()
    expect(within(ranking()).queryByRole('table')).not.toBeInTheDocument()
    expect(splits()).toBeInTheDocument()
    expect(selector()).toBe(before)
    release()
    const table = await within(ranking()).findByRole('table')
    expect(within(table).getAllByRole('row')).toHaveLength(2)
    expect(state.dashboards.at(-1)).toContain(`group_id=${GROUP.id}`)
  })

  it('retire un groupe refusé, à l’ouverture comme après une exclusion', async () => {
    const state = server()
    const user = userEvent.setup()
    renderApp(`/live?tournament=${LAN.id}&group=${FOREIGN_GROUP}`)
    const notice = /Ce groupe privé n’est pas accessible/
    expect(await screen.findByText(notice)).toBeInTheDocument()
    // Le message reste après la relecture sans groupe, et le classement du tournoi reprend.
    await waitFor(() => expect(state.dashboards.at(-1)).not.toContain('group_id'))
    expect(await screen.findByRole('heading', { name: 'Classement de ce tournoi' })).toBeInTheDocument()
    expect(screen.getByText(notice)).toBeInTheDocument()

    await screen.findByRole('option', { name: 'Les copains' })
    await user.selectOptions(selector(), GROUP.id)
    expect(screen.queryByText(notice)).not.toBeInTheDocument()
    await waitFor(() => expect(within(ranking()).getAllByRole('row')).toHaveLength(2))

    state.member = false
    FakeWebSocket.last.accept()
    FakeWebSocket.last.event(`tournament:${LAN.id}`, 'leaderboard.updated', { tournament_id: LAN.id })
    expect(await screen.findByText(notice)).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('option', { name: 'Les copains' })).not.toBeInTheDocument())
    expect(screen.getByRole('heading', { name: 'Classement de ce tournoi' })).toBeInTheDocument()
  })

  it('ne présente aucune violation axe-core, en fenêtre comme en plein écran', async () => {
    server()
    const user = userEvent.setup()
    renderApp(`/live?tournament=${LAN.id}`)
    await screen.findByRole('option', { name: 'Les copains' })
    await screen.findByRole('region', { name: 'Réussite au Pick’em' })
    const violations = async () =>
      (
        await axe.run(document.body, {
          runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'] },
          rules: { 'color-contrast': { enabled: false } },
        })
      ).violations.map((violation) => violation.id)
    expect(await violations()).toEqual([])
    await user.click(screen.getByRole('button', { name: 'Plein écran' }))
    expect(await violations()).toEqual([])
  })
})

describe('useDashboardAnnouncement', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  const mount = () =>
    renderHook(({ results, audience, scope = 'a' }: { results: string; audience: string; scope?: string }) =>
      useDashboardAnnouncement({ scope: 't', key: results }, { scope, key: audience }), {
      initialProps: { results: '0', audience: '0' } as { results: string; audience: string; scope?: string },
      wrapper: I18nProvider,
    })
  const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms))

  it('réunit une rafale en une annonce, même si elle ne s’arrête pas', () => {
    const { result, rerender } = mount()
    const heard = new Set<string>()
    for (let step = 1; step <= 16; step += 1) {
      rerender({ results: '1', audience: String(step) })
      wait(500)
      heard.add(result.current)
    }
    // 8 s de changements continus : une seule annonce, qui couvre matchs et audience.
    expect([...heard].filter(Boolean)).toEqual(['Matchs, tableau, classements et statistiques mis à jour.'])
  })

  it('n’annonce ni le premier affichage ni un changement de classement choisi', () => {
    const { result, rerender } = mount()
    rerender({ results: '0', audience: '9', scope: 'b' })
    wait(ANNOUNCE_WINDOW_MS + 2_000)
    expect(result.current).toBe('')
    rerender({ results: '0', audience: '10', scope: 'b' })
    wait(ANNOUNCE_WINDOW_MS + 2_000)
    expect(result.current).toBe('Classements et statistiques de l’audience mis à jour.')
  })
})
