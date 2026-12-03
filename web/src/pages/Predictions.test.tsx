import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import type { LeaderboardRow, PickemQuestionView, PickemTemplate, PredictionHistory } from '@/features/predictions/types'
import { FUTURE, makeHistory, makeQuestion } from '@/test/predictions'
import { BOB, jsonResponse, ME, renderApp, routeFetch, signInAs, TT_MINE, userResponse } from '@/test/render'
import { P_BOB, P_ME, SOLO, STEP_POOLS } from '@/test/tournaments'
import { FakeWebSocket } from '@/test/websocket'

const row = (rank: number, user: { id: string; username: string | null }, points: number): LeaderboardRow => ({
  rank,
  user_id: user.id,
  username: user.username,
  points,
  correct: 2,
  resolved: 3,
})

interface State {
  history: PredictionHistory[]
  rows: LeaderboardRow[]
  questions: PickemQuestionView[]
  templates: PickemTemplate[]
  on?: (path: string, method: string, body: unknown) => Response | undefined
}

function server(initial: Partial<State> = {}) {
  const state: State = { history: [], rows: [], questions: [], templates: [], ...initial }
  const base = `/tournaments/${SOLO.id}`
  const calls: Array<{ method: string; path: string; body: unknown }> = []
  routeFetch((path, init) => {
    const method = init.method ?? 'GET'
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined
    calls.push({ method, path, body })
    const custom = state.on?.(path, method, body)
    if (custom) return custom
    const user = userResponse(path)
    if (user) return user
    if (path === '/predictions?include_context=true') return jsonResponse(200, state.history)
    if (path.startsWith('/leaderboard?') || path.startsWith(`${base}/leaderboard?`)) {
      const query = new URLSearchParams(path.split('?')[1])
      const offset = Number(query.get('offset'))
      return jsonResponse(200, state.rows.slice(offset, offset + Number(query.get('limit'))))
    }
    if (path === base) return jsonResponse(200, SOLO)
    if (path === `${base}/pickem`) return jsonResponse(200, state.questions)
    if (path === `${base}/pickem/templates`) return jsonResponse(200, state.templates)
    if (path === `${base}/steps`) return jsonResponse(200, [STEP_POOLS])
    if (path.startsWith(`${base}/teams?`)) return jsonResponse(200, [TT_MINE])
    if (path.startsWith(`${base}/participants?`)) return jsonResponse(200, [P_ME, P_BOB])
    return jsonResponse(404, { error: 'not_found' })
  })
  return { state, calls, writes: () => calls.filter((call) => call.method !== 'GET') }
}

describe('Mes pronostics', () => {
  beforeEach(() => signInAs('user'))

  it('liste par tournoi, avec états et filtres', async () => {
    const other = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
    server({
      history: [
        makeHistory(),
        makeHistory({ id: 'p2', winner_id: null, ranking: [P_BOB.id, P_ME.id], outcome: 'partial', points: 7 }, { locked: true, match_number: 4 }),
        makeHistory({ id: 'p3', tournament_id: other }, { tournament_name: 'Autre', locked: true, step_id: null }),
      ],
    })
    const user = userEvent.setup()
    renderApp('/predictions')
    const region = await screen.findByRole('region', { name: SOLO.name })
    expect(within(region).getByRole('link', { name: 'Match 3' })).toHaveAttribute('href', expect.stringContaining('/matches/'))
    expect(within(region).getByText('En partie juste · 7 pts')).toBeInTheDocument()
    expect(within(region).getByText('bob · alice')).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'Autre' })).getByText('Match supprimé')).toBeInTheDocument()

    await user.selectOptions(screen.getByLabelText('Statut'), 'locked')
    expect(screen.queryByRole('region', { name: SOLO.name })).not.toBeInTheDocument()
    expect(screen.getByText('Pronostics affichés : 1')).toBeInTheDocument()
    await user.selectOptions(screen.getByLabelText('Tournoi'), SOLO.id)
    expect(screen.getByText('Aucun pronostic pour ces filtres.')).toBeInTheDocument()
  })

  it('invite à parcourir les tournois quand il n’y en a pas', async () => {
    server()
    renderApp('/predictions')
    expect(await screen.findByText(/encore aucun pronostic/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Parcourir les tournois' })).toHaveAttribute('href', '/tournaments')
  })

  it('montre le résultat dès sa résolution', async () => {
    const { state } = server({ history: [makeHistory({}, { locked: true })] })
    renderApp('/predictions')
    await screen.findByText('Verrouillé', { selector: 'span' })
    FakeWebSocket.last.accept()
    expect(await screen.findByText('En direct')).toBeInTheDocument()
    state.history = [makeHistory({ outcome: 'correct', points: 10 }, { locked: true })]
    FakeWebSocket.last.event('leaderboard', 'leaderboard.updated')
    expect(await screen.findByText('Juste · 10 pts')).toBeInTheDocument()
  })
})

describe('Classements', () => {
  beforeEach(() => signInAs('user'))

  it('pagine et signale ma ligne', async () => {
    const rows = Array.from({ length: 26 }, (_, index) => row(index + 1, { id: `u${index}`, username: `joueur${index}` }, 100 - index))
    rows[0] = row(1, ME, 100)
    server({ rows })
    const user = userEvent.setup()
    renderApp('/leaderboard')
    const mine = await screen.findByRole('rowheader', { name: /alice \(vous\)/ })
    expect(mine.closest('tr')).toHaveAttribute('aria-current', 'true')
    expect(screen.getAllByRole('row')).toHaveLength(26)
    const next = screen.getByRole('button', { name: 'Page suivante' })
    await user.click(next)
    expect(await screen.findByRole('rowheader', { name: 'joueur25' })).toBeInTheDocument()
    // Le bouton reste dans le DOM pendant le chargement : il garde le focus clavier.
    expect(screen.getByRole('button', { name: 'Page suivante' })).toBe(next)
    expect(next).toHaveFocus()
    expect(next).toHaveAttribute('aria-disabled', 'true')
  })

  it('tournoi : se met à jour en direct et l’annonce une fois', async () => {
    const { state, calls } = server({ rows: [row(1, BOB, 10), row(2, ME, 5)] })
    renderApp(`/tournaments/${SOLO.id}/leaderboard`)
    await screen.findByRole('rowheader', { name: /alice/ })
    expect(await screen.findByText(SOLO.name)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Classement des pronostics' })).toHaveAttribute('aria-current', 'page')
    FakeWebSocket.last.accept()
    await new Promise((resolve) => setTimeout(resolve, 700))
    const before = calls.filter((call) => call.path.includes('/leaderboard?')).length
    state.rows = [row(1, ME, 15), row(2, BOB, 10)]
    for (let i = 0; i < 5; i += 1) FakeWebSocket.last.event(`tournament:${SOLO.id}`, 'leaderboard.updated')
    expect(
      await screen.findByText('Classement mis à jour : vous êtes au rang 1 avec 15 points.', undefined, { timeout: 4000 }),
    ).toHaveAttribute('role', 'status')
    expect(calls.filter((call) => call.path.includes('/leaderboard?'))).toHaveLength(before + 1)
  })

  it('état vide et erreur', async () => {
    let fail = true
    server({ on: (path) => (fail && path.startsWith('/leaderboard') ? jsonResponse(500) : undefined) })
    const user = userEvent.setup()
    renderApp('/leaderboard')
    const retry = await screen.findByRole('button', { name: 'Réessayer' })
    fail = false
    await user.click(retry)
    expect(await screen.findByText(/Aucun spectateur/)).toBeInTheDocument()
  })
})

describe('Tableau de bord', () => {
  it('montre mes pronostics et le classement général', async () => {
    signInAs('user')
    server({ history: [makeHistory()], rows: [row(1, BOB, 42)] })
    renderApp('/app')
    const predictions = screen.getByRole('region', { name: 'Mes pronostics' })
    expect(await within(predictions).findByRole('link', { name: `${SOLO.name} · Match 3` })).toBeInTheDocument()
    const board = screen.getByRole('region', { name: 'Classement général' })
    expect(await within(board).findByRole('rowheader', { name: 'bob' })).toBeInTheDocument()
    expect(within(board).getByRole('link', { name: 'Voir le classement complet' })).toHaveAttribute('href', '/leaderboard')
  })
})

describe('Pick’em', () => {
  const path = `/tournaments/${SOLO.id}/pickem`

  it('spectateur : répond avant la fermeture, sans constructeur', async () => {
    signInAs('user')
    const question = makeQuestion()
    const answer = { id: 'a1', question_id: question.id, answer: { participant_id: P_BOB.id }, outcome: 'pending' as const, points: 0, updated_at: '' }
    const { state, writes } = server({
      questions: [question],
      on: (_path, method) => {
        if (method !== 'PUT') return undefined
        state.questions = [{ ...question, my_answer: answer }]
        return jsonResponse(200, answer)
      },
    })
    const user = userEvent.setup()
    renderApp(path)
    const card = await screen.findByRole('article', { name: 'Qui gagnera le tournoi ?' })
    expect(within(card).getByText('30 points')).toBeInTheDocument()
    expect(within(card).getByRole('button', { name: 'Enregistrer la réponse' })).toBeDisabled()
    await user.click(await within(card).findByRole('radio', { name: 'bob' }))
    await user.click(within(card).getByRole('button', { name: 'Enregistrer la réponse' }))
    expect(await within(card).findByText('Réponse enregistrée.')).toBeInTheDocument()
    expect(writes()).toEqual([
      { method: 'PUT', path: `${path}/questions/${question.id}/answer`, body: { participant_id: P_BOB.id } },
    ])
    expect(within(card).getByRole('button', { name: 'Modifier la réponse' })).toBeInTheDocument()
    expect(screen.queryByText('Construire le Pick’em')).not.toBeInTheDocument()
  })

  it('spectateur : limite les qualifiés, puis montre résultat et points', async () => {
    signInAs('user')
    server({
      questions: [
        makeQuestion({ kind: 'step_qualifiers', params: { step_id: STEP_POOLS.id }, expected: 1 }),
        makeQuestion({
          id: 'f3f3f3f3-f3f3-4f3f-8f3f-f3f3f3f3f3f3',
          kind: 'top_scorer',
          locked: true,
          correct_participant_ids: [P_BOB.id],
          my_answer: { id: 'a2', question_id: 'x', answer: { participant_id: P_ME.id }, outcome: 'incorrect', points: 0, updated_at: '' },
        }),
      ],
    })
    const user = userEvent.setup()
    renderApp(path)
    const qualifiers = await screen.findByRole('article', { name: `Qui se qualifiera à l’issue de l’étape ${STEP_POOLS.position} ?` })
    await user.click(await within(qualifiers).findByRole('checkbox', { name: 'bob' }))
    expect(within(qualifiers).getByRole('checkbox', { name: 'alice' })).toBeDisabled()
    const scorer = screen.getByRole('article', { name: 'Qui marquera le plus de points ?' })
    expect(within(scorer).getByText('Faux · 0 pts')).toBeInTheDocument()
    expect(within(scorer).getByText('Bonne réponse').nextSibling).toHaveTextContent('bob')
    expect(within(scorer).queryByRole('radio')).not.toBeInTheDocument()
  })

  it('spectateur : question fermée pendant la saisie', async () => {
    signInAs('user')
    server({
      questions: [makeQuestion()],
      on: (_path, method) => (method === 'PUT' ? jsonResponse(409, { error: 'pickem_locked' }) : undefined),
    })
    const user = userEvent.setup()
    renderApp(path)
    const card = await screen.findByRole('article', { name: 'Qui gagnera le tournoi ?' })
    await user.click(await within(card).findByRole('radio', { name: 'bob' }))
    await user.click(within(card).getByRole('button', { name: 'Enregistrer la réponse' }))
    expect(await within(card).findByText(/a fermé cette question/)).toBeInTheDocument()
  })

  it('administrateur : construit à partir des modèles disponibles', async () => {
    signInAs('admin')
    const { writes, state } = server({
      templates: [
        { kind: 'tournament_winner', default_points: 30, available: true, reason: null, steps: [] },
        { kind: 'top_scorer', default_points: 20, available: false, reason: "Le tournoi n'a pas de barème : personne ne marque de points.", steps: [] },
        { kind: 'step_qualifiers', default_points: 20, available: true, reason: null, steps: [{ step_id: STEP_POOLS.id, position: 1, expected: 4 }] },
      ],
      on: (_path, method) => {
        if (method !== 'POST') return undefined
        state.questions = [makeQuestion({ upcoming: true, locked: true, opens_at: '2098-01-01T00:00:00Z' })]
        return jsonResponse(201, state.questions[0])
      },
    })
    const user = userEvent.setup()
    renderApp(path)
    const builder = await screen.findByRole('region', { name: 'Construire le Pick’em' })
    const select = await within(builder).findByLabelText('Modèle de question')
    expect(within(select).getAllByRole('option')).toHaveLength(2)
    expect(within(builder).getByText(/pas de barème/)).toBeInTheDocument()
    await user.selectOptions(select, 'step_qualifiers')
    const points = within(builder).getByLabelText('Points')
    expect(points).toHaveValue(20)
    await user.clear(points)
    await user.type(points, '500')
    const locks = within(builder).getByLabelText('Fermeture des réponses')
    await user.clear(locks)
    await user.type(locks, '2099-01-01T10:00')
    await user.click(within(builder).getByRole('button', { name: 'Ajouter la question' }))
    expect(within(builder).getByText('Saisissez un nombre entier de 1 à 100.')).toBeInTheDocument()
    expect(points).toHaveFocus()
    await user.clear(points)
    await user.type(points, '50')
    await user.click(within(builder).getByRole('button', { name: 'Ajouter la question' }))
    expect(await within(builder).findByText('Question ajoutée.')).toBeInTheDocument()
    expect(writes()[0].body).toEqual({
      kind: 'step_qualifiers',
      params: { step_id: STEP_POOLS.id },
      points: 50,
      locks_at: new Date('2099-01-01T10:00').toISOString(),
    })
    expect(await screen.findByRole('article', { name: 'Qui gagnera le tournoi ?' })).toBeInTheDocument()
  })

  it('administrateur : modifie et supprime seulement avant l’ouverture', async () => {
    signInAs('admin')
    const upcoming = makeQuestion({ upcoming: true, locked: true, opens_at: '2098-01-01T00:00:00Z', locks_at: FUTURE })
    const opened = makeQuestion({ id: 'f3f3f3f3-f3f3-4f3f-8f3f-f3f3f3f3f3f3', kind: 'top_scorer' })
    const { writes } = server({
      questions: [upcoming, opened],
      on: (_path, method) => (method === 'PATCH' ? jsonResponse(200, upcoming) : method === 'DELETE' ? jsonResponse(204) : undefined),
    })
    const user = userEvent.setup()
    renderApp(path)
    const card = await screen.findByRole('article', { name: 'Qui gagnera le tournoi ?' })
    expect(within(screen.getByRole('article', { name: 'Qui marquera le plus de points ?' })).queryByRole('button', { name: /Supprimer/ })).not.toBeInTheDocument()
    await user.click(within(card).getByRole('button', { name: /^Modifier la question/ }))
    const points = within(card).getByLabelText('Points')
    await user.clear(points)
    await user.type(points, '40')
    await user.click(within(card).getByRole('button', { name: 'Enregistrer' }))
    expect(await screen.findByText('Question modifiée.')).toBeInTheDocument()
    await user.click(within(card).getByRole('button', { name: /^Supprimer la question/ }))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Supprimer' }))
    await waitFor(() => expect(writes()).toHaveLength(2))
    expect(writes().map(({ method, body }) => [method, body])).toEqual([
      ['PATCH', { points: 40 }],
      ['DELETE', undefined],
    ])
  })
})
