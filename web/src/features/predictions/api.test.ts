import { jsonResponse, mockFetch, TOURNAMENT_ID } from '@/test/render'
import {
  answerIds,
  historyStatus,
  seemsLocked,
} from './status'
import { getLeaderboard, getMyPrediction, createQuestion, saveAnswer, savePrediction } from './api'
import { resolveBracketDraft, updateBracketDraft } from './bracket'
import { bracketErrorKey, configFieldErrors, predictionErrorKey, isLocked, questionFieldErrors } from './errors'
import { answerInput, correctAnswer, initialDraft, questionStatus } from './pickem'
import type { BracketMatch, PickemTemplate } from './types'
import { parseWeights, toConfigInput, toQuestionInput, validateConfig, validateQuestion, type ConfigValues, type QuestionValues } from './validation'
import { ApiError, NetworkError } from '@/lib/api/http'
import { makeHistory, makeQuestion } from '@/test/predictions'

const MATCH = 'abababab-abab-4bab-8bab-000000000001'
const STEP = 'abababab-abab-4bab-8bab-000000000002'

describe('API des pronostics', () => {
  it('rend null sans pronostic (404) et laisse passer les autres erreurs', async () => {
    mockFetch(jsonResponse(404, { error: 'not_found' }), jsonResponse(500))
    expect(await getMyPrediction(TOURNAMENT_ID, MATCH)).toBeNull()
    await expect(getMyPrediction(TOURNAMENT_ID, MATCH)).rejects.toMatchObject({ status: 500 })
  })

  it('refuse un identifiant invalide sans requête', async () => {
    const fetchMock = mockFetch()
    await expect(savePrediction('x', MATCH, { ranking: [] })).rejects.toBeInstanceOf(ApiError)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('écrit pronostic, réponse et question aux bonnes adresses', async () => {
    const fetchMock = mockFetch(jsonResponse(200, {}), jsonResponse(200, {}), jsonResponse(201, {}))
    await savePrediction(TOURNAMENT_ID, MATCH, { winner_id: STEP, score: { winner_games: 2, loser_games: 1 } })
    await saveAnswer(TOURNAMENT_ID, STEP, { participant_ids: [MATCH] })
    await createQuestion(TOURNAMENT_ID, { kind: 'top_scorer', points: 20, locks_at: '2099-01-01T00:00:00.000Z' })
    expect(fetchMock.mock.calls.map(([url, init]) => [init.method, url, JSON.parse(init.body)])).toEqual([
      ['PUT', `/api/tournaments/${TOURNAMENT_ID}/matches/${MATCH}/prediction`, { winner_id: STEP, score: { winner_games: 2, loser_games: 1 } }],
      ['PUT', `/api/tournaments/${TOURNAMENT_ID}/pickem/questions/${STEP}/answer`, { participant_ids: [MATCH] }],
      ['POST', `/api/tournaments/${TOURNAMENT_ID}/pickem/questions`, { kind: 'top_scorer', points: 20, locks_at: '2099-01-01T00:00:00.000Z' }],
    ])
  })

  it('pagine le classement en demandant une ligne de plus', async () => {
    const row = (rank: number) => ({ rank, user_id: String(rank), username: null, points: 1, correct: 1, resolved: 1 })
    const fetchMock = mockFetch(jsonResponse(200, [row(3), row(4), row(5)]), jsonResponse(200, []))
    const first = await getLeaderboard(TOURNAMENT_ID, { page: 2, size: 2 })
    expect(fetchMock.mock.calls[0][0]).toBe(`/api/tournaments/${TOURNAMENT_ID}/leaderboard?limit=3&offset=2`)
    expect(first.rows.map((entry) => entry.rank)).toEqual([3, 4])
    expect(first.hasNext).toBe(true)
  })
})

describe('erreurs', () => {
  it('distingue les verrouillages', () => {
    const locked = new ApiError(409, { error: 'prediction_locked' })
    expect(isLocked(locked)).toBe(true)
    expect(predictionErrorKey(locked)).toBe('predictions.errors.locked')
    expect(predictionErrorKey(new ApiError(409, { error: 'pickem_locked' }))).toBe('predictions.errors.pickemLocked')
    expect(isLocked(new ApiError(409, { error: 'autre' }))).toBe(false)
    expect(predictionErrorKey(new NetworkError())).toBe('games.errors.network')
    expect(predictionErrorKey(new ApiError(403, undefined))).toBe('predictions.errors.forbidden')
  })

  it('place les erreurs de champ d’une question', () => {
    expect(questionFieldErrors(new ApiError(400, { errors: { params: 'x', locks_at: 'y' } }))).toEqual({
      params: 'predictions.builder.errors.params',
      locks_at: 'predictions.builder.errors.locksAt',
    })
    expect(questionFieldErrors(new ApiError(400, {}))).toBeNull()
  })
})

describe('états', () => {
  it('classe les pronostics : modifiable, verrouillé, résolu', () => {
    expect(historyStatus(makeHistory())).toBe('open')
    expect(historyStatus(makeHistory({}, { locked: true }))).toBe('locked')
    expect(historyStatus(makeHistory({ outcome: 'void' }, { locked: true }))).toBe('resolved')
  })

  it('verrouille comme le serveur : statut, lancement, heure prévue', () => {
    const match = { status: 'scheduled' as const, started_at: null, scheduled_at: null }
    const now = Date.parse('2026-01-01T12:00:00Z')
    expect(seemsLocked(match, now)).toBe(false)
    expect(seemsLocked({ ...match, scheduled_at: '2026-01-01T12:00:00Z' }, now)).toBe(true)
    expect(seemsLocked({ ...match, scheduled_at: '2026-01-01T12:00:01Z' }, now)).toBe(false)
    expect(seemsLocked({ ...match, started_at: '2026-01-01T11:00:00Z' }, now)).toBe(true)
    expect(seemsLocked({ ...match, status: 'cancelled' }, now)).toBe(true)
  })

  it('lit les deux formes de réponse', () => {
    expect(answerIds(undefined)).toEqual([])
    expect(answerIds({ participant_id: 'a' })).toEqual(['a'])
    expect(answerIds({ participant_ids: ['a', 'b'] })).toEqual(['a', 'b'])
  })
})

const template = (overrides: Partial<PickemTemplate> = {}): PickemTemplate => ({
  kind: 'step_qualifiers',
  default_points: 20,
  available: true,
  reason: null,
  steps: [{ step_id: STEP, position: 1, expected: 2 }],
  param_options: [],
  max_size: null,
  ...overrides,
})

const BLANK: QuestionValues = {
  kind: 'step_qualifiers',
  step_id: STEP,
  stat: '',
  metric: '',
  predicate: '',
  at_least: '1',
  size: '3',
  points: '20',
  opens_at: '',
  locks_at: '2099-01-01T10:00',
}

describe('question de Pick’em', () => {
  const values = BLANK
  const steps = template()

  it('accepte une question valide', () => {
    expect(validateQuestion(values, steps)).toEqual({})
    expect(toQuestionInput(values)).toEqual({
      kind: 'step_qualifiers',
      params: { step_id: STEP },
      points: 20,
      locks_at: new Date('2099-01-01T10:00').toISOString(),
    })
  })

  it('refuse étape, points et dates invalides', () => {
    expect(Object.keys(validateQuestion({ ...values, step_id: '' }, steps))).toEqual(['step'])
    for (const points of ['0', '101', '1.5', '']) expect(validateQuestion({ ...values, points }, steps).points).toBeDefined()
    expect(validateQuestion({ ...values, locks_at: '2020-01-01T10:00' }, steps).locks_at).toBeDefined()
    expect(validateQuestion({ ...values, opens_at: '2099-01-01T10:00' }, steps).opens_at).toBeDefined()
  })

  it('ne publie que les réglages proposés par le modèle', () => {
    const stats = [
      { param: 'stat' as const, key: 'kills', label: 'Éliminations' },
    ]
    const total = template({ kind: 'total', param_options: [{ param: 'metric', key: 'matches', label: '' }, { param: 'metric', key: 'stat', label: '' }, ...stats] })
    expect(toQuestionInput({ ...values, kind: 'total', metric: 'matches' }).params).toEqual({ metric: 'matches' })
    expect(validateQuestion({ ...values, kind: 'total', metric: 'games' }, total).metric).toBeDefined()
    expect(validateQuestion({ ...values, kind: 'total', metric: 'stat', stat: 'deaths' }, total).stat).toBeDefined()
    expect(toQuestionInput({ ...values, kind: 'total', metric: 'stat', stat: 'kills' }).params).toEqual({ metric: 'stat', stat: 'kills' })

    // Sans statistique à choix, un « personnage le plus joué » est refusé.
    const picked = template({ kind: 'most_picked', param_options: [] })
    expect(validateQuestion({ ...values, kind: 'most_picked', stat: 'character' }, picked).stat).toBeDefined()

    const yesNo = template({ kind: 'yes_no', param_options: [{ param: 'predicate', key: 'stat_threshold', label: '' }, ...stats] })
    expect(validateQuestion({ ...values, kind: 'yes_no', predicate: 'stat_threshold', stat: 'kills', at_least: 'x' }, yesNo).at_least).toBeDefined()
    expect(toQuestionInput({ ...values, kind: 'yes_no', predicate: 'stat_threshold', stat: 'kills', at_least: '2,5' }).params).toEqual({
      predicate: 'stat_threshold',
      stat: 'kills',
      at_least: 2.5,
    })
    expect(validateQuestion({ ...values, kind: 'yes_no', predicate: 'decider_game' }, yesNo).predicate).toBeDefined()

    const ranking = template({ kind: 'ranking', max_size: 4 })
    expect(validateQuestion({ ...values, kind: 'ranking', size: '5' }, ranking).size).toBeDefined()
    expect(toQuestionInput({ ...values, kind: 'ranking', size: '4' }).params).toEqual({ size: 4 })

    // Meilleur participant : points du tournoi sans réglage.
    expect(toQuestionInput({ ...values, kind: 'top_scorer', stat: '' }).params).toBeUndefined()
  })
})

describe('réponses de Pick’em', () => {
  it('construit la réponse attendue par chaque famille', () => {
    const ids = ['a', 'b', 'c']
    expect(answerInput(makeQuestion(), 'a', ids)).toEqual({ participant_id: 'a' })
    expect(answerInput(makeQuestion(), 'z', ids)).toBeNull()
    const ranking = makeQuestion({ kind: 'ranking', params: { size: 2 }, expected: 2 })
    expect(answerInput(ranking, ['a'], ids)).toBeNull()
    expect(answerInput(ranking, ['a', 'a'], ids)).toBeNull()
    expect(answerInput(ranking, ['b', 'a'], ids)).toEqual({ participant_ids: ['b', 'a'] })
    const picked = makeQuestion({ kind: 'most_picked', options: [{ key: 'mario', label: 'Mario' }] })
    expect(answerInput(picked, 'mario', ids)).toEqual({ choice: 'mario' })
    expect(answerInput(picked, 'luigi', ids)).toBeNull()
    const total = makeQuestion({ kind: 'total', params: { metric: 'matches' } })
    expect(answerInput(total, '0', ids)).toEqual({ count: 0 })
    expect(answerInput(total, '1.5', ids)).toBeNull()
    expect(answerInput(makeQuestion({ kind: 'yes_no' }), false, ids)).toEqual({ yes: false })
    expect(answerInput(makeQuestion({ supported: false }), 'a', ids)).toBeNull()
  })

  it('relit réponses enregistrées, bonnes réponses et statut', () => {
    const answer = (value: number | boolean) => ({ id: 'x', question_id: 'q', answer: { value }, outcome: 'pending' as const, points: 0, updated_at: '' })
    expect(initialDraft(makeQuestion({ kind: 'total', my_answer: answer(0) }))).toBe('0')
    expect(initialDraft(makeQuestion({ kind: 'yes_no', my_answer: answer(true) }))).toBe(true)
    expect(questionStatus(makeQuestion({ correct_participant_ids: [] }))).toBe('cancelled')
    expect(questionStatus(makeQuestion({ correct_participant_ids: ['a'] }))).toBe('resolved')
    expect(questionStatus(makeQuestion({ status: 'cancelled', cancellation_reason: 'data_unavailable' }))).toBe('cancelled')
    expect(correctAnswer(makeQuestion({ correct_answer: { value: 0 } }))).toEqual({ value: 0 })
  })
})

describe('réglage des pronostics', () => {
  const config: ConfigValues = { mode: 'bracket', winner_points: '10', exact_score_bonus: '0', round_weights: '1 1,5 2', locks_at: '' }

  it('valide points, coefficients et fermeture', () => {
    expect(validateConfig(config, true)).toEqual({})
    expect(toConfigInput(config, false)).toEqual({ mode: 'bracket', winner_points: 10, exact_score_bonus: 0, round_weights: [1, 1.5, 2] })
    expect(validateConfig({ ...config, winner_points: '0' }, false).winner_points).toBeDefined()
    expect(validateConfig({ ...config, exact_score_bonus: '1001' }, false).exact_score_bonus).toBeDefined()
    expect(parseWeights('')).toEqual([])
    expect(parseWeights('0')).toBeNull()
    expect(parseWeights(Array(33).fill('1').join(' '))).toBeNull()
    expect(validateConfig({ ...config, locks_at: '2020-01-01T10:00' }, true).locks_at).toBeDefined()
    expect(toConfigInput({ ...config, locks_at: '2099-01-01T10:00' }, true).locks_at).toBe(new Date('2099-01-01T10:00').toISOString())
    expect(configFieldErrors(new ApiError(400, { errors: { round_weights: 'x' } }))).toEqual({ round_weights: 'predictions.config.errors.roundWeights' })
  })
})

describe('tableau complet', () => {
  const node = (id: string, round: number, slots: BracketMatch['slots']): BracketMatch => ({
    id,
    round,
    number: null,
    bracket: null,
    slots,
    points: 10,
    winner_id: null,
    outcome: null,
    awarded_points: null,
  })
  // Demi-finales (dont une exemption), puis finale alimentée par leurs vainqueurs.
  const matches = [
    node('m1', 1, [{ participant_id: 'a' }, { participant_id: 'b' }]),
    node('m2', 1, [{ participant_id: 'c' }, null]),
    node('m3', 2, [
      { match_id: 'm1', result: 'winner' },
      { match_id: 'm2', result: 'winner' },
    ]),
  ]

  it('propage exemptions et vainqueurs, et oublie les choix devenus impossibles', () => {
    const empty = resolveBracketDraft(matches, {})
    expect(empty.total).toBe(2)
    expect(empty.rows[1]).toMatchObject({ bye: true, winner: 'c' })
    expect(empty.rows[2].choices).toEqual([undefined, 'c'])

    let draft = updateBracketDraft(matches, {}, 'm1', 'a')
    draft = updateBracketDraft(matches, draft, 'm3', 'a')
    expect(resolveBracketDraft(matches, draft).picks).toEqual([
      { match_id: 'm1', winner_id: 'a' },
      { match_id: 'm3', winner_id: 'a' },
    ])
    // Changer la demi-finale retire le choix de finale qui n'est plus possible.
    expect(updateBracketDraft(matches, draft, 'm1', 'b')).toEqual({ m1: 'b' })
  })

  it('explique un refus tardif', () => {
    expect(bracketErrorKey(new ApiError(409, { error: 'prediction_locked' }))).toBe('predictions.bracket.errors.locked')
    expect(bracketErrorKey(new ApiError(400, {}))).toBe('predictions.bracket.errors.invalid')
  })
})
