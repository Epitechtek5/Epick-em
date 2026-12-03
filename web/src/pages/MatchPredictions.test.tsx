import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import type { Match } from '@/features/matches/types'
import type { MatchPrediction, MatchPredictions } from '@/features/predictions/types'
import type { Step } from '@/features/steps/types'
import { ELIM_GROUPS, ELIM_ONGOING, elimBracket, FINAL_ID, makeMatch, participant, POOL_GROUPS, POOLS_ONGOING, SEMI_1_ID } from '@/test/matches'
import { FUTURE, makePrediction } from '@/test/predictions'
import { GAME_A, jsonResponse, renderApp, routeFetch, signInAs, TT_MINE, userResponse } from '@/test/render'
import { P_BOB, P_ME, SOLO } from '@/test/tournaments'
import { FakeWebSocket } from '@/test/websocket'

const TOURNAMENT = { ...SOLO, status: 'ongoing' as const }
const FFA: Step = { ...POOLS_ONGOING, match_type: 'ffa' }
const open: MatchPredictions = { locked: false, count: 4, score_wins_required: null, distribution: {} }

function duel(overrides: Partial<Match> = {}): Match {
  const match = makeMatch({ scheduled_at: FUTURE, ...overrides })
  return { ...match, participants: [participant(match.id, P_ME.id), participant(match.id, P_BOB.id)] }
}

interface State {
  step: Step
  matches: Match[]
  mine: MatchPrediction | null
  summary: MatchPredictions
  on?: (path: string, method: string) => Response | undefined
}

function server(initial: Partial<State>) {
  const state: State = { step: POOLS_ONGOING, matches: [], mine: null, summary: open, ...initial }
  const base = `/tournaments/${TOURNAMENT.id}`
  const fetchMock = routeFetch((path, init) => {
    const method = init.method ?? 'GET'
    const custom = state.on?.(path, method)
    if (custom) return custom
    const user = userResponse(path)
    if (user) return user
    if (path.endsWith('/workflow')) return jsonResponse(403, { error: 'forbidden' })
    if (path === base) return jsonResponse(200, TOURNAMENT)
    if (path === `/games/${GAME_A.id}/stats`) return jsonResponse(200, [])
    if (path.startsWith(`${base}/teams?`)) return jsonResponse(200, [TT_MINE])
    if (path.startsWith(`${base}/participants?`)) return jsonResponse(200, [P_ME, P_BOB])
    if (path === `${base}/steps`) return jsonResponse(200, [state.step])
    if (path.endsWith('/ranking')) return jsonResponse(200, state.step.id === ELIM_ONGOING.id ? ELIM_GROUPS : POOL_GROUPS)
    if (path.startsWith('/predictions?tournament_id=')) return jsonResponse(200, state.mine ? [state.mine] : [])
    if (path.endsWith('/predictions')) return jsonResponse(200, state.summary)
    if (path.endsWith('/prediction')) {
      if (method === 'PUT') {
        state.mine = makePrediction({ match_id: state.matches[0].id, winner_id: null, ...JSON.parse(init.body as string) })
        return jsonResponse(200, state.mine)
      }
      if (method === 'DELETE') {
        state.mine = null
        return jsonResponse(204)
      }
      return state.mine ? jsonResponse(200, state.mine) : jsonResponse(404, { error: 'not_found' })
    }
    const one = /\/matches\/([0-9a-f-]+)$/.exec(path)
    if (one) return jsonResponse(200, state.matches.find((match) => match.id === one[1]))
    if (/\/matches(\?|$)/.test(path)) return jsonResponse(200, state.matches)
    if (path.startsWith(base)) return jsonResponse(200, [])
    return jsonResponse(404, { error: 'not_found' })
  })
  const writes = () =>
    fetchMock.mock.calls
      .filter(([, init]) => init?.method === 'PUT' || init?.method === 'DELETE')
      .map(([, init]) => (typeof init.body === 'string' ? JSON.parse(init.body) : init.method))
  return { state, writes }
}

const stepPath = (step: Step) => `/tournaments/${TOURNAMENT.id}/steps/${step.id}`
const openMatch = (match: Match, step: Step = POOLS_ONGOING) => renderApp(`${stepPath(step)}/matches/${match.id}`)
const panel = () => screen.findByRole('region', { name: 'Pronostics' })

describe('Pronostic d’un match', () => {
  beforeEach(() => signInAs('user'))

  it('se crée, se modifie avec un score exact et se supprime', async () => {
    const match = duel({ best_of: 3 })
    const { writes } = server({ matches: [match], summary: { ...open, score_wins_required: 2 } })
    const user = userEvent.setup()
    openMatch(match)
    const region = await panel()
    expect(await within(region).findByText(/^Ferme dans \d+ j/)).toBeInTheDocument()
    const save = within(region).getByRole('button', { name: 'Enregistrer le pronostic' })
    expect(save).toBeDisabled()
    expect(within(region).queryByRole('group', { name: /Score exact/ })).not.toBeInTheDocument()

    await user.click(await within(region).findByRole('radio', { name: 'bob' }))
    await user.click(save)
    expect(await within(region).findByText('Pronostic enregistré.')).toBeInTheDocument()
    await user.click(within(region).getByRole('radio', { name: '2–1' }))
    await user.click(within(region).getByRole('button', { name: 'Modifier le pronostic' }))
    await waitFor(() => expect(writes()).toHaveLength(2))
    expect(writes()).toEqual([{ winner_id: P_BOB.id }, { winner_id: P_BOB.id, score: { winner_games: 2, loser_games: 1 } }])

    await user.click(await within(region).findByRole('button', { name: 'Supprimer le pronostic' }))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Supprimer le pronostic' }))
    expect(await within(region).findByText('Pronostic supprimé.')).toBeInTheDocument()
    expect(within(region).getByRole('button', { name: 'Enregistrer le pronostic' })).toBeDisabled()
    // Ouvrir la confirmation ne soumet pas le formulaire : aucune écriture en plus de la suppression.
    expect(writes()).toHaveLength(3)
    expect(writes()[2]).toBe('DELETE')
  })

  it('annuler la suppression n’enregistre rien', async () => {
    const match = duel()
    const { writes } = server({ matches: [match], mine: makePrediction({ match_id: match.id, winner_id: P_BOB.id }) })
    const user = userEvent.setup()
    openMatch(match)
    const region = await panel()
    await user.click(await within(region).findByRole('button', { name: 'Supprimer le pronostic' }))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Annuler' }))
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(writes()).toEqual([])
  })

  it('n’annonce le bonus de score exact que s’il a été attribué', async () => {
    const match = duel({ status: 'finished' })
    const { state } = server({
      matches: [match],
      mine: makePrediction({
        match_id: match.id,
        winner_id: P_BOB.id,
        score: { winner_games: 2, loser_games: 1 },
        locked: true,
        outcome: 'correct',
        points: 10,
      }),
      summary: { ...open, locked: true, score_wins_required: 2 },
    })
    const { unmount } = openMatch(match)
    let region = await panel()
    expect(await within(region).findByText('Juste · 10 pts')).toBeInTheDocument()
    expect(within(region).queryByText(/Score exact : 5 points/)).not.toBeInTheDocument()
    unmount()

    state.mine = { ...(state.mine as MatchPrediction), points: 15 }
    openMatch(match)
    region = await panel()
    expect(await within(region).findByText('Juste · 15 pts')).toBeInTheDocument()
    expect(within(region).getByText(/Score exact : 5 points/)).toBeInTheDocument()
  })

  it('classe une mêlée générale au clavier', async () => {
    const match = duel()
    const { writes } = server({ step: FFA, matches: [match] })
    const user = userEvent.setup()
    openMatch(match, FFA)
    const region = await panel()
    const add = await within(region).findByRole('button', { name: 'Placer bob' })
    add.focus()
    await user.keyboard('{Enter}')
    expect(within(region).getByRole('button', { name: 'Placer alice' })).toHaveFocus()
    await user.keyboard('{Enter}')
    await user.click(within(region).getByRole('button', { name: 'Monter alice' }))
    const list = within(region).getByRole('list', { name: 'Classement pronostiqué' })
    expect(within(list).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['1. alice', '2. bob'])
    await user.click(within(region).getByRole('button', { name: 'Enregistrer le pronostic' }))
    await waitFor(() => expect(writes()).toEqual([{ ranking: [P_ME.id, P_BOB.id] }]))
  })

  it('se verrouille sur 409 prediction_locked', async () => {
    const match = duel()
    const { state } = server({
      matches: [match],
      on: (_path, method) => (method === 'PUT' ? jsonResponse(409, { error: 'prediction_locked' }) : undefined),
    })
    const user = userEvent.setup()
    openMatch(match)
    const region = await panel()
    await user.click(await within(region).findByRole('radio', { name: 'bob' }))
    state.summary = { ...open, locked: true }
    await user.click(within(region).getByRole('button', { name: 'Enregistrer le pronostic' }))
    expect(await within(region).findByText(/le serveur a verrouillé les pronostics/)).toBeInTheDocument()
    expect(within(region).queryByRole('radio')).not.toBeInTheDocument()
    expect(within(region).getByText('Verrouillé')).toBeInTheDocument()
    expect(await within(region).findByText('Pronostics des spectateurs')).toBeInTheDocument()
  })

  it('montre le résultat, les points et la répartition', async () => {
    const match = duel({ status: 'finished' })
    server({
      matches: [match],
      mine: makePrediction({ match_id: match.id, winner_id: P_BOB.id, locked: true, outcome: 'correct', points: 10 }),
      summary: { ...open, locked: true, distribution: { [P_BOB.id]: 3, [P_ME.id]: 1 } },
    })
    openMatch(match)
    const region = await panel()
    expect(await within(region).findByText('Juste · 10 pts')).toBeInTheDocument()
    const list = within(region).getByRole('list', { name: 'Pronostics des spectateurs' })
    await waitFor(() =>
      expect(within(list).getAllByRole('listitem').map((item) => item.textContent)).toEqual([
        expect.stringMatching(/^bob3 \(75\s%\)$/),
        expect.stringMatching(/^alice1 \(25\s%\)$/),
      ]),
    )
    expect(within(region).queryByRole('button', { name: /Enregistrer/ })).not.toBeInTheDocument()
  })

  it('suit le verrouillage en temps réel et garde la saisie sur les autres mises à jour', async () => {
    const match = duel()
    const { state } = server({ matches: [match] })
    const user = userEvent.setup()
    openMatch(match)
    const region = await panel()
    const choice = await within(region).findByRole('radio', { name: 'bob' })
    FakeWebSocket.last.accept()
    await user.click(choice)
    FakeWebSocket.last.event(`tournament:${TOURNAMENT.id}`, 'predictions.updated', { match_id: match.id })
    await new Promise((resolve) => setTimeout(resolve, 700))
    expect(within(region).getByRole('radio', { name: 'bob' })).toBeChecked()
    state.summary = { ...open, locked: true }
    FakeWebSocket.last.event(`tournament:${TOURNAMENT.id}`, 'predictions.updated')
    expect(await within(region).findByText('Verrouillé')).toBeInTheDocument()
    expect(await within(region).findByText('Les pronostics de ce match sont verrouillés.', undefined, { timeout: 4000 })).toHaveAttribute('role', 'status')
  })

  it('attend les participants', async () => {
    const match = makeMatch({ participants: [] })
    server({ matches: [match] })
    openMatch(match)
    expect(await within(await panel()).findByText(/ne sont pas encore connus/)).toBeInTheDocument()
  })
})

describe('Pronostics dans les vues d’étape', () => {
  beforeEach(() => signInAs('user'))

  it('rappelle mon pronostic sur la carte et déplie la saisie', async () => {
    const match = duel()
    server({ matches: [match], mine: makePrediction({ match_id: match.id, winner_id: P_BOB.id }) })
    const user = userEvent.setup()
    renderApp(stepPath(POOLS_ONGOING))
    expect(await screen.findByText('Votre pronostic : bob')).toBeInTheDocument()
    const toggle = screen.getByRole('button', { name: 'Pronostiquer le match 1' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await user.click(toggle)
    expect(await screen.findByRole('radio', { name: 'bob' })).toBeChecked()
    expect(screen.getByRole('button', { name: 'Masquer les pronostics du match 1' })).toHaveAttribute('aria-expanded', 'true')
  })

  it('pronostique depuis le tableau ; rien pour un match sans participants', async () => {
    const matches = elimBracket()
    server({ step: ELIM_ONGOING, matches, summary: { ...open, locked: true } })
    const user = userEvent.setup()
    renderApp(`${stepPath(ELIM_ONGOING)}/bracket`)
    const trigger = await screen.findByRole('button', { name: /^Voir les pronostics du match/ })
    expect(screen.getAllByRole('button', { name: /pronostics du match|Pronostiquer/ })).toHaveLength(1)
    await user.click(trigger)
    const dialog = await screen.findByRole('dialog', { name: /Pronostics du match/ })
    expect(await within(dialog).findByText('Vous n’avez pas pronostiqué ce match.')).toBeInTheDocument()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(trigger).toHaveFocus())
    expect([SEMI_1_ID, FINAL_ID]).toContain(matches[0].id)
  })
})
