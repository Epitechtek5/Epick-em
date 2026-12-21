import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import type { LeaderboardRow, PickemAnswer, PickemQuestionView, PredictionHistory } from '@/features/predictions/types'
import type { Award, Group, ScoreChange, Season } from '@/features/spectators/types'
import { makeHistory, makeQuestion } from '@/test/predictions'
import { BOB, CAROL, jsonResponse, ME, renderApp, routeFetch, signInAs, TT_MINE, userResponse } from '@/test/render'
import { P_BOB, P_ME, SOLO, STEP_POOLS } from '@/test/tournaments'
import { FakeWebSocket } from '@/test/websocket'

const GROUP_ID = '7a7a7a7a-7a7a-47a7-8a7a-7a7a7a7a7a7a'
const SEASON_ID = '5e5e5e5e-5e5e-45e5-85e5-5e5e5e5e5e5e'
const MATCH_ID = 'abababab-abab-4bab-8bab-000000000001'
const QUESTION_ID = 'f2f2f2f2-f2f2-4f2f-8f2f-f2f2f2f2f2f2'

const member = (user: { id: string; username: string }) => ({ user_id: user.id, username: user.username })

function makeGroup(overrides: Partial<Group> = {}): Group {
  return {
    id: GROUP_ID,
    name: 'Les potes',
    owner_id: ME.id,
    members: [member(ME), member(BOB)],
    created_at: '2026-12-01T10:00:00Z',
    updated_at: '2026-12-01T10:00:00Z',
    ...overrides,
  }
}

const SEASON: Season = {
  id: SEASON_ID,
  name: 'Hiver 2026',
  starts_at: '2026-12-01T00:00:00Z',
  ends_at: '2027-02-28T00:00:00Z',
  tournament_ids: [SOLO.id],
  created_at: '2026-11-01T00:00:00Z',
  updated_at: '2026-11-01T00:00:00Z',
}

const row = (rank: number, user: { id: string; username: string | null }, points: number): LeaderboardRow => ({
  rank,
  user_id: user.id,
  username: user.username,
  points,
  correct: 1,
  resolved: 2,
})

function change(overrides: Partial<ScoreChange> = {}): ScoreChange {
  return {
    id: 1,
    user_id: ME.id,
    tournament_id: SOLO.id,
    source: 'prediction',
    source_id: 'c0c0c0c0-c0c0-4c0c-8c0c-c0c0c0c0c0c0',
    subject_id: MATCH_ID,
    old_outcome: 'pending',
    new_outcome: 'correct',
    old_points: 0,
    new_points: 10,
    reason: 'result',
    revision: null,
    created_at: '2026-12-10T18:00:00Z',
    ...overrides,
  }
}

function award(overrides: Partial<Award> = {}): Award {
  return {
    id: 'aw000000-0000-4000-8000-000000000001',
    user_id: ME.id,
    tournament_id: SOLO.id,
    kind: 'streak',
    level: 3,
    awarded_at: '2026-12-10T18:00:00Z',
    revoked_at: null,
    ...overrides,
  }
}

interface State {
  groups: Group[]
  seasons: Season[]
  rows: LeaderboardRow[]
  history: ScoreChange[]
  awards: Award[]
  predictions: PredictionHistory[]
  questions: PickemQuestionView[]
  friendAnswers: { locked: boolean; answers: Array<PickemAnswer & { user_id: string; username: string | null }> }
  on?: (path: string, method: string, body: unknown) => Response | undefined
}

function server(initial: Partial<State> = {}) {
  const state: State = {
    groups: [],
    seasons: [],
    rows: [],
    history: [],
    awards: [],
    predictions: [],
    questions: [],
    friendAnswers: { locked: false, answers: [] },
    ...initial,
  }
  const calls: Array<{ method: string; path: string; body: unknown }> = []
  const base = `/tournaments/${SOLO.id}`
  routeFetch((path, init) => {
    const method = init.method ?? 'GET'
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined
    calls.push({ method, path, body })
    const custom = state.on?.(path, method, body)
    if (custom) return custom
    const user = userResponse(path)
    if (user) return user
    const [route, query = ''] = path.split('?')
    const params = new URLSearchParams(query)
    if (route === '/groups' && method === 'GET') return jsonResponse(200, state.groups)
    if (route === '/groups' && method === 'POST') {
      const created = makeGroup({ id: 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1', name: (body as { name: string }).name, members: [member(ME)] })
      state.groups = [...state.groups, created]
      return jsonResponse(201, created)
    }
    const group = /^\/groups\/([^/]+)(.*)$/.exec(route)
    if (group) {
      const found = state.groups.find((candidate) => candidate.id === group[1])
      if (!found) return jsonResponse(404, { error: 'not_found' })
      if (group[2] === '' && method === 'GET') return jsonResponse(200, found)
      if (group[2] === '' && method === 'PATCH') {
        Object.assign(found, { name: (body as { name: string }).name })
        return jsonResponse(200, found)
      }
      if (group[2] === '' && method === 'DELETE') {
        state.groups = state.groups.filter((candidate) => candidate !== found)
        return jsonResponse(204)
      }
      const removed = /^\/members\/(.+)$/.exec(group[2])
      if (removed && method === 'DELETE') {
        if (removed[1] === ME.id && found.owner_id !== ME.id) state.groups = state.groups.filter((candidate) => candidate !== found)
        else found.members = found.members.filter((candidate) => candidate.user_id !== removed[1])
        return jsonResponse(204)
      }
      if (group[2] === '/leaderboard') return page(state.rows, params)
      if (group[2].endsWith('/answers')) return jsonResponse(200, state.friendAnswers)
    }
    if (route === '/seasons') return jsonResponse(200, state.seasons)
    if (route === `/seasons/${SEASON_ID}/leaderboard` || route === '/leaderboard' || route === `${base}/leaderboard`) {
      return page(state.rows, params)
    }
    if (route === '/tournaments') return jsonResponse(200, Number(params.get('offset')) === 0 ? [SOLO] : [])
    if (route === '/me/awards') return jsonResponse(200, state.awards)
    if (route === '/me/score-history') return jsonResponse(200, Number(params.get('after')) === 0 ? state.history : [])
    if (route === '/predictions') return jsonResponse(200, state.predictions)
    if (route === '/invitations') return jsonResponse(200, { items: [], total: 0, limit: 100, offset: 0 })
    if (route === '/users') return jsonResponse(200, [])
    if (route === base) return jsonResponse(200, SOLO)
    if (route === `${base}/pickem`) return jsonResponse(200, state.questions)
    if (route === `${base}/steps`) return jsonResponse(200, [STEP_POOLS])
    if (route === `${base}/teams`) return jsonResponse(200, [TT_MINE])
    if (route === `${base}/participants`) return jsonResponse(200, [P_ME, P_BOB])
    return jsonResponse(404, { error: 'not_found' })
  })
  return { state, calls, writes: () => calls.filter((call) => call.method !== 'GET') }
}

function page(rows: LeaderboardRow[], params: URLSearchParams) {
  const offset = Number(params.get('offset'))
  return jsonResponse(200, rows.slice(offset, offset + Number(params.get('limit'))))
}

beforeEach(() => signInAs('user'))

describe('Groupes privés', () => {
  it('crée un groupe et ouvre sa page', async () => {
    const { writes } = server()
    const user = userEvent.setup()
    renderApp('/groups')
    expect(await screen.findByText(/Vous ne faites partie d’aucun groupe/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Créer le groupe' }))
    expect(screen.getByLabelText('Nom du groupe')).toHaveFocus()
    expect(screen.getByText('Saisissez un nom de 1 à 100 caractères.')).toBeInTheDocument()

    await user.type(screen.getByLabelText('Nom du groupe'), '  Les potes  ')
    await user.click(screen.getByRole('button', { name: 'Créer le groupe' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Les potes' })).toBeInTheDocument()
    expect(screen.getByText('Groupe Les potes créé. Invitez vos amis ci-dessous.')).toBeInTheDocument()
    expect(writes()).toEqual([{ method: 'POST', path: '/groups', body: { name: 'Les potes' } }])
    // Invitation à un groupe : pas de rôle à choisir.
    expect(screen.getByRole('form', { name: 'Nouvelle invitation' })).toBeInTheDocument()
    expect(screen.queryByLabelText('Rôle proposé')).not.toBeInTheDocument()
  })

  it('liste mes groupes et signale ceux dont je suis propriétaire', async () => {
    server({ groups: [makeGroup(), makeGroup({ id: 'b2b2b2b2-b2b2-4b2b-8b2b-b2b2b2b2b2b2', name: 'Bureau', owner_id: BOB.id })] })
    renderApp('/groups')
    const mine = await screen.findByRole('link', { name: /Les potes/ })
    expect(mine).toHaveAttribute('href', `/groups/${GROUP_ID}`)
    expect(within(mine).getByText('Propriétaire')).toBeInTheDocument()
    expect(within(screen.getByRole('link', { name: /Bureau/ })).queryByText('Propriétaire')).not.toBeInTheDocument()
  })

  it('propriétaire : renomme, retire un membre puis supprime le groupe', async () => {
    const { writes } = server({ groups: [makeGroup({ members: [member(ME), member(BOB), member(CAROL)] })] })
    const user = userEvent.setup()
    renderApp(`/groups/${GROUP_ID}`)
    expect(await screen.findByRole('heading', { level: 1, name: 'Les potes' })).toBeInTheDocument()
    expect(screen.getByText('3 membre(s) · créé par alice')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Renommer' }))
    const name = screen.getByLabelText('Nom du groupe')
    await user.clear(name)
    await user.type(name, 'Les amis')
    await user.click(screen.getByRole('button', { name: 'Enregistrer le nom' }))
    expect(await screen.findByText('Groupe renommé en Les amis.')).toBeInTheDocument()
    expect(await screen.findByRole('heading', { level: 1, name: 'Les amis' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Retirer bob du groupe' }))
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Retirer' }))
    expect(await screen.findByText('bob a été retiré du groupe.')).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Retirer bob du groupe' })).not.toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: 'Supprimer le groupe' }))
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Supprimer le groupe' }))
    expect(await screen.findByText('Groupe Les amis supprimé.')).toBeInTheDocument()
    expect(writes().map((call) => `${call.method} ${call.path}`)).toEqual([
      `PATCH /groups/${GROUP_ID}`,
      `DELETE /groups/${GROUP_ID}/members/${BOB.id}`,
      `DELETE /groups/${GROUP_ID}`,
    ])
  })

  it('membre : quitte le groupe et perd l’accès à ses données privées', async () => {
    const { writes } = server({ groups: [makeGroup({ owner_id: BOB.id, members: [member(BOB), member(ME)] })] })
    const user = userEvent.setup()
    renderApp(`/groups/${GROUP_ID}`)
    await screen.findByRole('heading', { level: 1, name: 'Les potes' })
    expect(screen.queryByRole('button', { name: 'Renommer' })).not.toBeInTheDocument()
    expect(screen.queryByRole('form', { name: 'Nouvelle invitation' })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Quitter le groupe' }))
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Quitter le groupe' }))
    expect(await screen.findByText('Vous avez quitté le groupe Les potes.')).toBeInTheDocument()
    expect(writes()).toEqual([{ method: 'DELETE', path: `/groups/${GROUP_ID}/members/${ME.id}`, body: undefined }])
    expect(await screen.findByText(/Vous ne faites partie d’aucun groupe/)).toBeInTheDocument()
  })

  it('groupe inconnu ou quitté : rien n’est montré', async () => {
    server()
    renderApp(`/groups/${GROUP_ID}`)
    expect(await screen.findByText('Ce groupe est introuvable ou vous n’en faites plus partie.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Retour à mes groupes' })).toHaveAttribute('href', '/groups')
  })

  it('refus du serveur : le propriétaire ne quitte pas son groupe', async () => {
    server({
      groups: [makeGroup({ owner_id: BOB.id, members: [member(BOB), member(ME)] })],
      on: (_path, method) => (method === 'DELETE' ? jsonResponse(409, { error: 'group_owner_cannot_leave' }) : undefined),
    })
    const user = userEvent.setup()
    renderApp(`/groups/${GROUP_ID}`)
    await user.click(await screen.findByRole('button', { name: 'Quitter le groupe' }))
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Quitter le groupe' }))
    expect(await screen.findByText('Le propriétaire ne quitte pas son groupe : il peut le supprimer.')).toBeInTheDocument()
  })

  it('tableau de bord : mes groupes et accès aux récompenses', async () => {
    server({ groups: [makeGroup()] })
    renderApp('/app')
    const section = screen.getByRole('region', { name: 'Mes groupes' })
    expect(await within(section).findByRole('link', { name: /Les potes/ })).toHaveAttribute('href', `/groups/${GROUP_ID}`)
    expect(within(section).getByRole('link', { name: 'Récompenses et points' })).toHaveAttribute('href', '/rewards')
  })
})

describe('Classements par portée', () => {
  it('saison : choisit la saison et lit son classement', async () => {
    const autumn = { ...SEASON, id: '6f6f6f6f-6f6f-46f6-86f6-6f6f6f6f6f6f', name: 'Automne 2026' }
    const { calls } = server({ seasons: [SEASON, autumn], rows: [row(1, BOB, 20), row(2, ME, 10)] })
    const user = userEvent.setup()
    renderApp('/leaderboard?scope=season')
    expect(await screen.findByRole('heading', { level: 2, name: 'Saison Hiver 2026' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Saison' })).toHaveAttribute('aria-current', 'page')
    expect(await screen.findByRole('rowheader', { name: /alice \(vous\)/ })).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Saison Hiver 2026' })).toHaveAttribute('tabindex', '0')
    expect(calls.some((call) => call.path.startsWith(`/seasons/${SEASON_ID}/leaderboard?limit=26&offset=0`))).toBe(true)
    await user.selectOptions(screen.getByLabelText('Saison'), autumn.id)
    expect(await screen.findByRole('heading', { level: 2, name: 'Saison Automne 2026' })).toBeInTheDocument()
    expect(calls.some((call) => call.path.startsWith(`/seasons/${autumn.id}/leaderboard?`))).toBe(true)
  })

  it('saison : aucune saison créée', async () => {
    server()
    renderApp('/leaderboard?scope=season')
    expect(await screen.findByText('Aucune saison n’a encore été créée.')).toBeInTheDocument()
  })

  it('groupe : filtre par saison sans perdre le focus, puis signale mes points corrigés', async () => {
    const { state, calls } = server({ groups: [makeGroup()], seasons: [SEASON], rows: [row(1, ME, 10), row(2, BOB, 5)] })
    const user = userEvent.setup()
    renderApp('/leaderboard?scope=group')
    expect(await screen.findByRole('heading', { level: 2, name: 'Classement · Les potes' })).toBeInTheDocument()
    await screen.findByRole('rowheader', { name: /alice/ })
    const period = screen.getByLabelText('Période')
    await waitFor(() => expect(period).toBeEnabled())
    await user.selectOptions(period, `season:${SEASON_ID}`)
    await waitFor(() =>
      expect(calls.some((call) => call.path === `/groups/${GROUP_ID}/leaderboard?season_id=${SEASON_ID}&limit=26&offset=0`)).toBe(true),
    )
    expect(screen.getByLabelText('Période')).toBe(period)
    expect(period).toHaveFocus()
    await screen.findByRole('rowheader', { name: /alice/ })

    FakeWebSocket.last.accept()
    await new Promise((resolve) => setTimeout(resolve, 700))
    state.rows = [row(1, BOB, 5), row(2, ME, 4)]
    FakeWebSocket.last.event('leaderboard', 'leaderboard.updated')
    const link = await screen.findByRole('link', { name: /Vos points ont changé : -6 pts\./ }, { timeout: 3000 })
    expect(link).toHaveAttribute('href', '/rewards#score-history-title')
  })

  it('groupe : invite à créer un groupe quand je n’en ai pas', async () => {
    server()
    renderApp('/leaderboard?scope=group')
    expect(await screen.findByRole('link', { name: 'Créer un groupe' })).toHaveAttribute('href', '/groups')
  })

  it('erreurs de lecture des saisons et des groupes : réessayables', async () => {
    let fail = true
    server({
      groups: [makeGroup()],
      on: (path) => (fail && (path === '/groups' || path === '/seasons') ? jsonResponse(500) : undefined),
    })
    const user = userEvent.setup()
    renderApp('/leaderboard?scope=group')
    const retry = await screen.findByRole('button', { name: 'Réessayer' })
    fail = false
    await user.click(retry)
    expect(await screen.findByRole('heading', { level: 2, name: 'Classement · Les potes' })).toBeInTheDocument()
    await user.click(screen.getByRole('link', { name: 'Saison' }))
    expect(await screen.findByText('Aucune saison n’a encore été créée.')).toBeInTheDocument()
    await user.click(screen.getByRole('link', { name: 'Général' }))
    expect(await screen.findByRole('heading', { level: 2, name: 'Classement des pronostics' })).toBeInTheDocument()
  })

  it('tournoi : limite le classement aux membres d’un groupe', async () => {
    const { calls } = server({ groups: [makeGroup()], rows: [row(1, ME, 3)] })
    const user = userEvent.setup()
    renderApp(`/tournaments/${SOLO.id}/leaderboard`)
    const audience = await screen.findByLabelText('Spectateurs classés')
    await user.selectOptions(audience, GROUP_ID)
    expect(await screen.findByRole('heading', { level: 2, name: 'Classement · Les potes' })).toBeInTheDocument()
    expect(calls.some((call) => call.path === `/groups/${GROUP_ID}/leaderboard?tournament_id=${SOLO.id}&limit=26&offset=0`)).toBe(true)
    await user.selectOptions(audience, '')
    expect(await screen.findByRole('heading', { level: 2, name: 'Classement' })).toBeInTheDocument()
  })
})

describe('Choix des amis', () => {
  const path = `/tournaments/${SOLO.id}/pickem`

  it('montre les réponses nommées des membres une fois la question fermée', async () => {
    const question = makeQuestion({ id: QUESTION_ID, locked: true })
    const { calls } = server({
      groups: [makeGroup()],
      questions: [question],
      friendAnswers: {
        locked: true,
        answers: [
          { id: 'a1', user_id: BOB.id, username: 'bob', question_id: QUESTION_ID, answer: { participant_id: P_ME.id }, outcome: 'correct', points: 30, updated_at: '' },
          { id: 'a2', user_id: ME.id, username: 'alice', question_id: QUESTION_ID, answer: { participant_id: P_BOB.id }, outcome: 'incorrect', points: 0, updated_at: '' },
        ],
      },
    })
    const user = userEvent.setup()
    renderApp(path)
    const card = await screen.findByRole('article', { name: 'Qui gagnera le tournoi ?' })
    expect(calls.some((call) => call.path.endsWith('/answers'))).toBe(false)
    await user.click(await within(card).findByText('Choix de mes groupes'))
    const list = await within(card).findByRole('list', { name: 'Choix de mes groupes' })
    const items = within(list).getAllByRole('listitem')
    expect(items[0]).toHaveTextContent('bob')
    expect(items[0]).toHaveTextContent('Juste · 30 pts')
    expect(items[1]).toHaveTextContent('alice (vous)')
    expect(calls.some((call) => call.path === `/groups/${GROUP_ID}/tournaments/${SOLO.id}/pickem/questions/${QUESTION_ID}/answers`)).toBe(true)
  })

  it('avant la fermeture : rien de nominatif', async () => {
    server({ groups: [makeGroup()], questions: [makeQuestion({ id: QUESTION_ID, locked: true })], friendAnswers: { locked: false, answers: [] } })
    const user = userEvent.setup()
    renderApp(path)
    const card = await screen.findByRole('article', { name: 'Qui gagnera le tournoi ?' })
    await user.click(await within(card).findByText('Choix de mes groupes'))
    expect(await within(card).findByText('Les choix des membres seront visibles une fois les pronostics fermés.')).toBeInTheDocument()
  })

  it('question ouverte ou sans groupe : pas de bloc', async () => {
    server({ questions: [makeQuestion({ id: QUESTION_ID, locked: true })] })
    renderApp(path)
    const card = await screen.findByRole('article', { name: 'Qui gagnera le tournoi ?' })
    expect(within(card).queryByText('Choix de mes groupes')).not.toBeInTheDocument()
  })
})

describe('Récompenses et points', () => {
  it('explique un titre retiré et chaque changement de points', async () => {
    server({
      rows: [row(1, BOB, 12), row(2, ME, 10)],
      awards: [
        award(),
        award({ id: 'aw000000-0000-4000-8000-000000000002', kind: 'best_predictor', level: 0, revoked_at: '2026-12-11T18:00:00Z' }),
      ],
      predictions: [makeHistory({ match_id: MATCH_ID })],
      questions: [makeQuestion({ id: QUESTION_ID })],
      history: [
        change(),
        change({ id: 2, source: 'answer', subject_id: QUESTION_ID, new_points: 30 }),
        change({ id: 3, reason: 'correction', old_outcome: 'correct', new_outcome: 'incorrect', old_points: 10, new_points: 0, revision: 'ab'.repeat(32) }),
      ],
    })
    renderApp('/rewards')
    expect(await screen.findByRole('heading', { level: 1, name: 'Récompenses et points' })).toBeInTheDocument()
    expect(await screen.findByText('2e')).toBeInTheDocument()

    const awards = screen.getByRole('region', { name: 'Badges et titres' })
    expect(within(awards).getByRole('heading', { level: 3, name: SOLO.name })).toBeInTheDocument()
    const tiles = within(within(awards).getByRole('list', { name: 'Récompenses du tournoi' })).getAllByRole('listitem')
    expect(tiles[0]).toHaveTextContent('Série de 3Obtenu')
    expect(tiles[1]).toHaveTextContent('Série de 5Pas encore obtenu')
    expect(tiles[3]).toHaveTextContent('Meilleur pronostiqueurRetiré par une correction')
    expect(within(tiles[3]).getByRole('link', { name: 'Voir l’historique' })).toHaveAttribute(
      'href',
      `/rewards?tournament=${SOLO.id}#score-history-title`,
    )

    const history = within(screen.getByRole('region', { name: 'Historique des points' })).getAllByRole('listitem')
    expect(history).toHaveLength(3)
    // Du plus récent au plus ancien : la correction d'abord.
    expect(history[0]).toHaveTextContent('Correction')
    expect(history[0]).toHaveTextContent(`révision ${'ab'.repeat(32)}`)
    expect(history[0]).toHaveTextContent('Juste → Faux · 10 → 0 pts')
    expect(history[0]).toHaveTextContent('-10 pts')
    expect(within(history[0]).getByRole('link', { name: 'Match 3 · alice – bob' })).toHaveAttribute(
      'href',
      `/tournaments/${SOLO.id}/steps/abababab-abab-4bab-8bab-00000000aaaa/matches/${MATCH_ID}`,
    )
    expect(within(history[1]).getByRole('link', { name: 'Qui gagnera le tournoi ?' })).toHaveAttribute(
      'href',
      `/tournaments/${SOLO.id}/pickem#question-${QUESTION_ID}`,
    )
    expect(history[2]).toHaveTextContent('+10 pts')
  })

  it('annonce une récompense retirée en direct', async () => {
    const { state } = server({ awards: [award()], history: [change()] })
    renderApp(`/rewards?tournament=${SOLO.id}`)
    await screen.findByText('Obtenu')
    FakeWebSocket.last.accept()
    await new Promise((resolve) => setTimeout(resolve, 700))
    state.awards = [award({ revoked_at: '2026-12-12T10:00:00Z' })]
    FakeWebSocket.last.event(`tournament:${SOLO.id}`, 'award.revoked')
    expect(await screen.findByText('Retiré par une correction', undefined, { timeout: 3000 })).toBeInTheDocument()
    expect(
      await screen.findByText('Une récompense a été retirée après une correction.', undefined, { timeout: 4000 }),
    ).toHaveAttribute('role', 'status')
  })

  it('sans récompense ni changement, puis filtre par tournoi', async () => {
    const { calls } = server()
    const user = userEvent.setup()
    renderApp('/rewards')
    expect(await screen.findByText(/Aucune récompense pour l’instant/)).toBeInTheDocument()
    expect(screen.getByText('Aucun changement de points pour l’instant.')).toBeInTheDocument()
    expect(screen.getByText('Pas encore classé')).toBeInTheDocument()
    const filter = screen.getByLabelText('Tournoi')
    await waitFor(() => expect(filter).toBeEnabled())
    await user.selectOptions(filter, SOLO.id)
    expect(await screen.findByText('Rang dans le tournoi')).toBeInTheDocument()
    expect(calls.some((call) => call.path === `/me/score-history?limit=500&after=0&tournament_id=${SOLO.id}`)).toBe(true)
    await user.selectOptions(filter, '')
    expect(await screen.findByText('Rang général')).toBeInTheDocument()
  })

  it('erreur de lecture : réessayable', async () => {
    let fail = true
    server({ on: (path) => (fail && path.startsWith('/me/awards') ? jsonResponse(500) : undefined) })
    const user = userEvent.setup()
    renderApp('/rewards')
    const retry = await screen.findByRole('button', { name: 'Réessayer' })
    fail = false
    await user.click(retry)
    expect(await screen.findByText('Aucun changement de points pour l’instant.')).toBeInTheDocument()
  })
})
