import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'

import type {
  BracketMatch,
  BracketPrediction,
  BracketSummary,
  PickemQuestionView,
  PickemTemplate,
  PredictionConfig,
} from '@/features/predictions/types'
import type { TournamentParticipant } from '@/features/tournaments/types'
import { SOURCE } from '@/test/external'
import { FUTURE, makeQuestion } from '@/test/predictions'
import { jsonResponse, renderApp, routeFetch, signInAs, userResponse } from '@/test/render'
import { SOLO, STEP_FINAL, STEP_POOLS } from '@/test/tournaments'
import { FakeWebSocket } from '@/test/websocket'

const entrant = (id: string, name: string): TournamentParticipant => ({
  id,
  tournament_id: SOLO.id,
  user_id: null,
  tournament_team_id: null,
  status: 'registered',
  registered_at: '2026-11-01T10:00:00Z',
  display_name: name,
  responses: {},
})
const A = entrant('a0a0a0a0-a0a0-4a0a-8a0a-a0a0a0a0a0a0', 'Ana')
const B = entrant('b0b0b0b0-b0b0-4b0b-8b0b-b0b0b0b0b0b0', 'Ben')
const C = entrant('c0c0c0c0-c0c0-4c0c-8c0c-c0c0c0c0c0c0', 'Cléo')
const D = entrant('d0d0d0d0-d0d0-4d0d-8d0d-d0d0d0d0d0d0', 'Dan')

const M1 = '10101010-1010-4010-8010-101010101001'
const M2 = '10101010-1010-4010-8010-101010101002'
const M3 = '10101010-1010-4010-8010-101010101003'

interface State {
  questions: PickemQuestionView[]
  templates: PickemTemplate[]
  configs: PredictionConfig[]
  brackets: BracketSummary[]
  bracket: BracketPrediction | null
  source: unknown
  on?: (path: string, method: string, body: unknown) => Response | undefined
}

function server(initial: Partial<State> = {}) {
  const state: State = { questions: [], templates: [], configs: [], brackets: [], bracket: null, source: null, ...initial }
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
    if (path === base) return jsonResponse(200, SOLO)
    if (path === `${base}/source`) return state.source ? jsonResponse(200, state.source) : jsonResponse(404, { error: 'not_found' })
    if (path === `${base}/pickem`) return jsonResponse(200, state.questions)
    if (path === `${base}/pickem/templates`) return jsonResponse(200, state.templates)
    if (path === `${base}/prediction-config`) return jsonResponse(200, state.configs)
    if (path === `${base}/bracket-predictions`) return jsonResponse(200, state.brackets)
    if (path === `${base}/steps/${STEP_FINAL.id}/bracket-prediction`) {
      return state.bracket ? jsonResponse(200, state.bracket) : jsonResponse(404, { error: 'not_found' })
    }
    if (path === `${base}/steps`) return jsonResponse(200, [STEP_POOLS, STEP_FINAL])
    if (path.startsWith(`${base}/teams?`)) return jsonResponse(200, [])
    if (path.startsWith(`${base}/participants?`)) return jsonResponse(200, [A, B, C, D])
    return jsonResponse(404, { error: 'not_found' })
  }, { sources: true })
  return { state, calls, writes: () => calls.filter((call) => call.method !== 'GET') }
}

const option = (param: 'stat' | 'metric' | 'predicate', key: string, label: string) => ({ param, key, label })
const KILLS = option('stat', 'kills', 'Éliminations')
const CHARACTER = option('stat', 'character', 'Personnage')

function template(kind: PickemTemplate['kind'], overrides: Partial<PickemTemplate> = {}): PickemTemplate {
  return { kind, default_points: 20, available: true, reason: null, steps: [], param_options: [], max_size: null, ...overrides }
}

const ALL_TEMPLATES: PickemTemplate[] = [
  template('tournament_winner', { default_points: 30 }),
  template('top_scorer', { param_options: [KILLS] }),
  template('step_qualifiers', { steps: [{ step_id: STEP_POOLS.id, position: 1, expected: 16 }] }),
  template('most_picked', { default_points: 15, param_options: [CHARACTER] }),
  template('total', {
    param_options: [option('metric', 'matches', 'Matchs joués'), option('metric', 'games', 'Parties jouées'), option('metric', 'stat', 'Total'), KILLS],
  }),
  template('ranking', { default_points: 25, max_size: 4 }),
  template('yes_no', {
    default_points: 10,
    param_options: [option('predicate', 'decider_game', 'Série'), option('predicate', 'stat_threshold', 'Seuil'), KILLS],
  }),
]

const path = `/tournaments/${SOLO.id}/pickem`

describe('Pick’em : constructeur', () => {
  beforeEach(() => signInAs('admin'))

  it('publie un exemple de chaque famille, avec un aperçu avant publication', async () => {
    const { writes } = server({ templates: ALL_TEMPLATES, on: (_p, method, body) => (method === 'POST' ? jsonResponse(201, makeQuestion(body as Partial<PickemQuestionView>)) : undefined) })
    const user = userEvent.setup()
    renderApp(path)
    const builder = await screen.findByRole('region', { name: 'Construire le Pick’em' })
    const kind = await within(builder).findByLabelText('Modèle de question')
    expect(within(kind).getAllByRole('option')).toHaveLength(7)
    const publish = async () => {
      const locks = within(builder).getByLabelText('Fermeture des réponses')
      await user.clear(locks)
      await user.type(locks, '2099-01-01T10:00')
      await user.click(within(builder).getByRole('button', { name: 'Publier la question' }))
      expect(await within(builder).findByText('Question publiée.')).toBeInTheDocument()
    }

    await publish()
    await user.selectOptions(kind, 'top_scorer')
    await user.selectOptions(within(builder).getByLabelText('Statistique'), 'kills')
    await publish()
    await user.selectOptions(kind, 'step_qualifiers')
    await publish()
    await user.selectOptions(kind, 'most_picked')
    expect(within(builder).getByText('Quel choix sera le plus fréquent en « Personnage » ?')).toBeInTheDocument()
    await publish()
    await user.selectOptions(kind, 'total')
    await user.selectOptions(within(builder).getByLabelText('Mesure'), 'stat')
    await user.selectOptions(within(builder).getByLabelText('Statistique'), 'kills')
    const preview = within(builder).getByRole('region', { name: 'Aperçu avant publication' })
    expect(within(preview).getByText('Quel sera le total de « Éliminations » sur le tournoi ?')).toBeInTheDocument()
    expect(within(preview).getByText('Tournoi Epick’em · statistiques des matchs')).toBeInTheDocument()
    expect(within(preview).getByText('20 points')).toBeInTheDocument()
    expect(within(preview).getByText(/^du dès la publication au /)).toBeInTheDocument()
    await publish()
    await user.selectOptions(kind, 'ranking')
    const size = within(builder).getByLabelText('Places à classer')
    await user.clear(size)
    await user.type(size, '5')
    await user.click(within(builder).getByRole('button', { name: 'Publier la question' }))
    expect(within(builder).getByText('Saisissez un nombre de places proposé.')).toBeInTheDocument()
    expect(size).toHaveFocus()
    await user.clear(size)
    await user.type(size, '4')
    await publish()
    await user.selectOptions(kind, 'yes_no')
    await user.selectOptions(within(builder).getByLabelText('Événement'), 'stat_threshold')
    const threshold = within(builder).getByLabelText('Seuil')
    await user.clear(threshold)
    await user.type(threshold, '20')
    await publish()

    const locks_at = new Date('2099-01-01T10:00').toISOString()
    expect(writes().map((call) => call.body)).toEqual([
      { kind: 'tournament_winner', points: 30, locks_at },
      { kind: 'top_scorer', params: { stat: 'kills' }, points: 20, locks_at },
      { kind: 'step_qualifiers', params: { step_id: STEP_POOLS.id }, points: 20, locks_at },
      { kind: 'most_picked', params: { stat: 'character' }, points: 15, locks_at },
      { kind: 'total', params: { metric: 'stat', stat: 'kills' }, points: 20, locks_at },
      { kind: 'ranking', params: { size: 4 }, points: 25, locks_at },
      { kind: 'yes_no', params: { predicate: 'stat_threshold', stat: 'kills', at_least: 20 }, points: 10, locks_at },
    ])
  })

  it('ne propose pas de question de personnage pour une source sans ces données', async () => {
    const { writes } = server({
      source: SOURCE,
      templates: [
        template('tournament_winner', { default_points: 30 }),
        template('most_picked', { available: false, reason: 'Les parties du tournoi importé ne sont pas conservées.' }),
        template('total', { param_options: [option('metric', 'matches', 'Matchs joués')] }),
      ],
      on: (_p, method) => (method === 'POST' ? jsonResponse(400, { error: 'invalid_request', errors: { params: 'x' } }) : undefined),
    })
    const user = userEvent.setup()
    renderApp(path)
    const builder = await screen.findByRole('region', { name: 'Construire le Pick’em' })
    const kind = await within(builder).findByLabelText('Modèle de question')
    expect(within(kind).queryByRole('option', { name: /Choix le plus fréquent/ })).not.toBeInTheDocument()
    expect(within(builder).getByText(/Choix le plus fréquent \(personnage, carte…\) : Les parties du tournoi importé ne sont pas conservées\./)).toBeInTheDocument()
    await waitFor(() => expect(within(builder).getByRole('region', { name: 'Aperçu avant publication' })).toHaveTextContent('Importé de start.gg'))

    // Mesures limitées à ce que la source fournit ; un refus du serveur s'affiche sur le réglage.
    await user.selectOptions(kind, 'total')
    expect(within(within(builder).getByLabelText('Mesure')).getAllByRole('option')).toHaveLength(1)
    const locks = within(builder).getByLabelText('Fermeture des réponses')
    await user.clear(locks)
    await user.type(locks, '2099-01-01T10:00')
    await user.click(within(builder).getByRole('button', { name: 'Publier la question' }))
    expect(await within(builder).findByText('Ce réglage n’est pas proposé pour ce tournoi.')).toBeInTheDocument()
    expect(within(builder).getByLabelText('Mesure')).toHaveFocus()
    expect(writes()).toHaveLength(1)
  })

  it('règle le mode et le barème, puis une étape', async () => {
    const tournament: PredictionConfig = {
      step_id: null,
      configured: false,
      mode: 'match',
      winner_points: 10,
      exact_score_bonus: 5,
      round_weights: [],
      locks_at: null,
      phase_locks_at: null,
    }
    const { writes, state } = server({
      configs: [tournament, { ...tournament, step_id: STEP_POOLS.id }, { ...tournament, step_id: STEP_FINAL.id }],
      on: (_p, method, body) => (method === 'PUT' ? jsonResponse(200, { ...tournament, ...(body as object), configured: true }) : undefined),
    })
    const user = userEvent.setup()
    renderApp(path)
    const section = await screen.findByRole('region', { name: 'Mode et barème des pronostics' })
    await user.click(await within(section).findByRole('button', { name: 'Modifier le réglage du tournoi' }))
    await user.click(within(section).getByRole('radio', { name: /Les deux/ }))
    const weights = within(section).getByLabelText('Coefficients des rondes')
    await user.type(weights, '1 0')
    await user.click(within(section).getByRole('button', { name: 'Enregistrer le réglage' }))
    expect(within(section).getByText(/au plus 32 coefficients/)).toBeInTheDocument()
    expect(weights).toHaveFocus()
    await user.clear(weights)
    await user.type(weights, '1 1,5 2')
    state.configs = [{ ...tournament, configured: true, mode: 'combined', round_weights: [1, 1.5, 2] }, ...state.configs.slice(1)]
    await user.click(within(section).getByRole('button', { name: 'Enregistrer le réglage' }))
    expect(await within(section).findByText('Réglage du tournoi enregistré.')).toBeInTheDocument()
    expect(await within(section).findByText('ronde 1 ×1, ronde 2 ×1,5, ronde 3 ×2')).toBeInTheDocument()

    await user.click(within(section).getByRole('button', { name: 'Modifier le réglage de l’étape 2' }))
    await user.click(within(section).getByRole('radio', { name: /^Tableau complet/ }))
    const phase = within(section).getByLabelText('Fermeture de la phase')
    await user.type(phase, '2099-02-01T10:00')
    await user.click(within(section).getByRole('button', { name: 'Enregistrer le réglage' }))
    expect(await within(section).findByText('Réglage de l’étape 2 enregistré.')).toBeInTheDocument()
    expect(writes()).toEqual([
      { method: 'PUT', path: `/tournaments/${SOLO.id}/prediction-config`, body: { mode: 'combined', winner_points: 10, exact_score_bonus: 5, round_weights: [1, 1.5, 2] } },
      {
        method: 'PUT',
        path: `/tournaments/${SOLO.id}/steps/${STEP_FINAL.id}/prediction-config`,
        body: { mode: 'bracket', winner_points: 10, exact_score_bonus: 5, round_weights: [], locks_at: new Date('2099-02-01T10:00').toISOString() },
      },
    ])
  })
})

describe('Pick’em : réponses', () => {
  beforeEach(() => signInAs('user'))

  it('répond à chaque forme de question', async () => {
    const ranking = makeQuestion({ id: 'f9f9f9f9-f9f9-4f9f-8f9f-000000000001', kind: 'ranking', params: { size: 2 }, expected: 2 })
    const picked = makeQuestion({ id: 'f9f9f9f9-f9f9-4f9f-8f9f-000000000002', kind: 'most_picked', params: { stat: 'character' }, stat_label: 'Personnage', options: [{ key: 'mario', label: 'Mario' }, { key: 'link', label: 'Link' }] })
    const total = makeQuestion({ id: 'f9f9f9f9-f9f9-4f9f-8f9f-000000000003', kind: 'total', params: { metric: 'games' } })
    const yesNo = makeQuestion({ id: 'f9f9f9f9-f9f9-4f9f-8f9f-000000000004', kind: 'yes_no', params: { predicate: 'decider_game' } })
    const { writes } = server({
      questions: [ranking, picked, total, yesNo],
      on: (_p, method, body) =>
        method === 'PUT' ? jsonResponse(200, { id: 'x', question_id: 'q', answer: body, outcome: 'pending', points: 0, updated_at: '' }) : undefined,
    })
    const user = userEvent.setup()
    renderApp(path)

    const rankingCard = await screen.findByRole('article', { name: 'Quel sera le top 2 final, dans l’ordre ?' })
    const save = within(rankingCard).getByRole('button', { name: 'Enregistrer la réponse' })
    await user.selectOptions(await within(rankingCard).findByLabelText('Place 1'), C.id)
    expect(save).toBeDisabled()
    await user.selectOptions(within(rankingCard).getByLabelText('Place 2'), A.id)
    expect(within(rankingCard).getByText('Places remplies : 2 sur 2.')).toBeInTheDocument()
    await user.click(save)

    const pickedCard = screen.getByRole('article', { name: 'Quel choix sera le plus fréquent en « Personnage » ?' })
    await user.click(within(pickedCard).getByRole('radio', { name: 'Link' }))
    await user.click(within(pickedCard).getByRole('button', { name: 'Enregistrer la réponse' }))

    const totalCard = screen.getByRole('article', { name: 'Combien de parties seront jouées ?' })
    const count = within(totalCard).getByLabelText('Votre nombre')
    await user.type(count, '0')
    await user.click(within(totalCard).getByRole('button', { name: 'Enregistrer la réponse' }))

    const yesCard = screen.getByRole('article', { name: 'Une série ira-t-elle jusqu’à sa dernière partie ?' })
    await user.click(within(yesCard).getByRole('radio', { name: 'Non' }))
    await user.click(within(yesCard).getByRole('button', { name: 'Enregistrer la réponse' }))

    await waitFor(() => expect(writes()).toHaveLength(4))
    expect(writes().map((call) => call.body)).toEqual([{ participant_ids: [C.id, A.id] }, { choice: 'link' }, { count: 0 }, { yes: false }])
  })

  it('montre la bonne réponse, puis la correction et l’annulation en direct', async () => {
    const question = makeQuestion({
      kind: 'total',
      params: { metric: 'matches' },
      locked: true,
      status: 'resolved',
      correct_answer: { value: 12 },
      my_answer: { id: 'a', question_id: 'q', answer: { value: 12 }, outcome: 'correct', points: 20, updated_at: '' },
    })
    const { state } = server({ questions: [question] })
    renderApp(path)
    const card = await screen.findByRole('article', { name: 'Combien de matchs seront joués ?' })
    expect(within(card).getByText('Juste · 20 pts')).toBeInTheDocument()
    expect(within(card).getByText('Bonne réponse').nextSibling).toHaveTextContent('12')

    FakeWebSocket.last.accept()
    // Correction officielle : la bonne réponse et les points changent.
    state.questions = [{ ...question, correct_answer: { value: 13 }, my_answer: { ...question.my_answer!, outcome: 'incorrect', points: 0 } }]
    FakeWebSocket.last.event(`tournament:${SOLO.id}`, 'pickem.resolved')
    expect(await within(card).findByText('Faux · 0 pts')).toBeInTheDocument()
    expect(within(card).getByText('Bonne réponse').nextSibling).toHaveTextContent('13')

    // Annulation : plus de bonne réponse, le motif est affiché.
    state.questions = [
      { ...question, status: 'cancelled', cancellation_reason: 'data_unavailable', correct_answer: null, my_answer: { ...question.my_answer!, outcome: 'void', points: 0 } },
    ]
    FakeWebSocket.last.event(`tournament:${SOLO.id}`, 'pickem.question_cancelled')
    expect(await within(card).findByText('le tournoi s’est terminé sans la donnée nécessaire pour trancher.')).toBeInTheDocument()
    expect(within(card).getByText('Annulée')).toBeInTheDocument()
    expect(within(card).getByText('Sans objet')).toBeInTheDocument()
    expect(within(card).queryByText('Bonne réponse')).not.toBeInTheDocument()
  })
})

describe('Tableau complet', () => {
  const bracketPath = `/tournaments/${SOLO.id}/steps/${STEP_FINAL.id}/bracket-prediction`
  const node = (id: string, number: number, round: number, slots: BracketMatch['slots']): BracketMatch => ({
    id,
    round,
    number,
    bracket: null,
    slots,
    points: round === 1 ? 10 : 20,
    winner_id: null,
    outcome: null,
    awarded_points: null,
  })
  const MATCHES = [
    node(M1, 1, 1, [{ participant_id: A.id }, { participant_id: B.id }]),
    node(M2, 2, 1, [{ participant_id: C.id }, { participant_id: D.id }]),
    node(M3, 3, 2, [
      { match_id: M1, result: 'winner' },
      { match_id: M2, result: 'winner' },
    ]),
  ]
  const BRACKET: BracketPrediction = { step_id: STEP_FINAL.id, step_position: 2, locked: false, locks_at: FUTURE, matches: MATCHES }
  const withPicks = (picks: Record<string, string>, extra: Partial<BracketMatch> = {}): BracketMatch[] =>
    MATCHES.map((match) => ({ ...match, winner_id: picks[match.id] ?? null, ...extra }))

  // Déplace le focus au clavier seulement jusqu'à l'élément voulu.
  async function tabTo(user: ReturnType<typeof userEvent.setup>, element: HTMLElement) {
    for (let i = 0; i < 80 && document.activeElement !== element; i += 1) await user.tab()
    expect(element).toHaveFocus()
  }

  beforeEach(() => signInAs('user'))

  it('se remplit au clavier, se modifie avant l’échéance et explique un refus tardif', async () => {
    let late = false
    const { writes, state } = server({
      bracket: BRACKET,
      on: (_p, method, body) => {
        if (method !== 'PUT') return undefined
        if (late) {
          // L'échéance est passée : le serveur refuse et relit désormais le tableau fermé.
          state.bracket = { ...state.bracket!, locked: true }
          return jsonResponse(409, { error: 'prediction_locked' })
        }
        const picks = Object.fromEntries((body as { picks: Array<{ match_id: string; winner_id: string }> }).picks.map((p) => [p.match_id, p.winner_id]))
        state.bracket = { ...BRACKET, matches: withPicks(picks) }
        return jsonResponse(200, state.bracket)
      },
    })
    const user = userEvent.setup()
    renderApp(bracketPath)
    expect(await screen.findByRole('heading', { level: 1, name: 'Tableau complet · Étape 2' })).toBeInTheDocument()
    const round1 = await screen.findByRole('region', { name: 'Tour 1' })
    const round2 = screen.getByRole('region', { name: 'Tour 2' })
    expect(within(round2).getByText('Choisissez d’abord les vainqueurs des matchs précédents.')).toBeInTheDocument()
    const save = screen.getByRole('button', { name: 'Enregistrer le tableau' })
    expect(save).toBeDisabled()
    expect(screen.getByText('Choix restants avant d’enregistrer : 3.')).toBeInTheDocument()

    const match1 = within(round1).getByRole('group', { name: /Match 1/ })
    await tabTo(user, await within(match1).findByRole('radio', { name: 'Ana' }))
    await user.keyboard(' ')
    const match2 = within(round1).getByRole('group', { name: /Match 2/ })
    await tabTo(user, within(match2).getByRole('radio', { name: 'Cléo' }))
    await user.keyboard('{ArrowDown}')
    expect(within(match2).getByRole('radio', { name: 'Dan' })).toBeChecked()
    const final = within(round2).getByRole('group', { name: /Match 3/ })
    await tabTo(user, within(final).getByRole('radio', { name: 'Ana' }))
    await user.keyboard(' ')
    expect(screen.getByText('Tableau complet : vous pouvez l’enregistrer.')).toBeInTheDocument()
    await tabTo(user, save)
    await user.keyboard('{Enter}')
    expect(await screen.findByText('Tableau enregistré.')).toBeInTheDocument()

    // Modification avant l'échéance : changer une demi-finale retire la finale devenue impossible.
    // Dans un groupe déjà choisi, seul le bouton coché reçoit le focus ; les flèches changent le choix.
    await tabTo(user, within(match1).getByRole('radio', { name: 'Ana' }))
    await user.keyboard('{ArrowDown}')
    expect(within(match1).getByRole('radio', { name: 'Ben' })).toBeChecked()
    expect(within(final).getByRole('radio', { name: 'Ben' })).not.toBeChecked()
    await tabTo(user, within(final).getByRole('radio', { name: 'Ben' }))
    await user.keyboard(' ')
    late = true
    await tabTo(user, screen.getByRole('button', { name: 'Modifier le tableau' }))
    await user.keyboard('{Enter}')
    expect(await screen.findByText(/Trop tard : la phase a commencé ou son échéance est passée/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Modifier le tableau' })).not.toBeInTheDocument()
    expect(screen.getAllByText('Votre vainqueur : Ana')).toHaveLength(2)

    expect(writes().map((call) => call.body)).toEqual([
      { picks: [{ match_id: M1, winner_id: A.id }, { match_id: M2, winner_id: D.id }, { match_id: M3, winner_id: A.id }] },
      { picks: [{ match_id: M1, winner_id: B.id }, { match_id: M2, winner_id: D.id }, { match_id: M3, winner_id: B.id }] },
    ])
  })

  it('montre issues et points après la fermeture, puis une correction', async () => {
    const picks = { [M1]: A.id, [M2]: D.id, [M3]: A.id }
    const resolved = (outcome: 'correct' | 'incorrect') =>
      withPicks(picks).map((match) => ({ ...match, outcome, awarded_points: outcome === 'correct' ? match.points : 0 }))
    const { state } = server({ bracket: { ...BRACKET, locked: true, matches: resolved('correct') } })
    renderApp(bracketPath)
    expect(await screen.findByText('40 sur 40 pts')).toBeInTheDocument()
    expect(screen.getByText('Juste · 20 pts')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /tableau/ })).not.toBeInTheDocument()

    FakeWebSocket.last.accept()
    state.bracket = { ...BRACKET, locked: true, matches: resolved('incorrect') }
    FakeWebSocket.last.event(`tournament:${SOLO.id}`, 'pickem.resolved')
    expect(await screen.findByText('0 sur 40 pts')).toBeInTheDocument()
    expect(screen.getAllByText('Faux · 0 pts')).toHaveLength(3)
    expect(await screen.findByText(/Un résultat a été corrigé/)).toBeInTheDocument()
  })

  it('est proposé depuis le Pick’em', async () => {
    server({
      brackets: [{ step_id: STEP_FINAL.id, step_position: 2, locked: false, locks_at: FUTURE, picked: 1, total: 3, possible_points: 40, rounds: [{ bracket: null, round: 1, points: 10 }, { bracket: null, round: 2, points: 20 }] }],
    })
    renderApp(path)
    const section = await screen.findByRole('region', { name: 'Tableaux complets' })
    expect(within(section).getByText('1 choix sur 3 · jusqu’à 40 pts')).toBeInTheDocument()
    expect(within(section).getByRole('link', { name: 'Modifier le tableau · Tableau complet · Étape 2' })).toHaveAttribute('href', bracketPath)
  })
})

describe('accessibilité (axe-core)', () => {
  async function violations() {
    // Laisse les chargements secondaires (modèles, réglages, inscrits) se terminer.
    await new Promise((resolve) => setTimeout(resolve, 50))
    const results = await axe.run(document.body, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'] },
      rules: { 'color-contrast': { enabled: false } },
    })
    return results.violations.map((v) => ({ rule: v.id, nodes: v.nodes.map((n) => n.target.join(' ')) }))
  }
  const config: PredictionConfig = {
    step_id: null,
    configured: true,
    mode: 'combined',
    winner_points: 10,
    exact_score_bonus: 5,
    round_weights: [1, 2],
    locks_at: null,
    phase_locks_at: null,
  }

  it('Pick’em administrateur : questions de chaque forme, constructeur et réglages', async () => {
    signInAs('admin')
    server({
      templates: ALL_TEMPLATES,
      configs: [config, { ...config, step_id: STEP_FINAL.id, configured: false, phase_locks_at: FUTURE }],
      questions: [
        makeQuestion({ id: 'f9f9f9f9-f9f9-4f9f-8f9f-000000000001', kind: 'ranking', params: { size: 2 }, expected: 2 }),
        makeQuestion({ id: 'f9f9f9f9-f9f9-4f9f-8f9f-000000000002', kind: 'total', params: { metric: 'games' } }),
        makeQuestion({ id: 'f9f9f9f9-f9f9-4f9f-8f9f-000000000003', kind: 'yes_no', params: { predicate: 'decider_game' }, locked: true, status: 'cancelled', cancellation_reason: 'tournament_cancelled' }),
      ],
    })
    renderApp(path)
    await screen.findByRole('region', { name: 'Mode et barème des pronostics' })
    await screen.findByLabelText('Place 1')
    expect(await violations()).toEqual([])
  })

  it('tableau complet ouvert', async () => {
    signInAs('user')
    server({
      bracket: {
        step_id: STEP_FINAL.id,
        step_position: 2,
        locked: false,
        locks_at: FUTURE,
        matches: [
          { id: M1, round: 1, number: 1, bracket: null, slots: [{ participant_id: A.id }, { participant_id: B.id }], points: 10, winner_id: null, outcome: null, awarded_points: null },
          { id: M2, round: 1, number: 2, bracket: null, slots: [{ participant_id: C.id }, null], points: 0, winner_id: null, outcome: null, awarded_points: null },
          { id: M3, round: 2, number: 3, bracket: null, slots: [{ match_id: M1, result: 'winner' }, { match_id: M2, result: 'winner' }], points: 20, winner_id: null, outcome: null, awarded_points: null },
        ],
      },
    })
    renderApp(`/tournaments/${SOLO.id}/steps/${STEP_FINAL.id}/bracket-prediction`)
    await screen.findByRole('region', { name: 'Tour 1' })
    expect(await violations()).toEqual([])
  })
})
