import { jsonResponse, mockFetch, TOURNAMENT_ID } from '@/test/render'
import {
  answerIds,
  historyStatus,
  seemsLocked,
} from './status'
import { getLeaderboard, getMyPrediction, createQuestion, saveAnswer, savePrediction } from './api'
import { predictionErrorKey, isLocked, questionFieldErrors } from './errors'
import { toQuestionInput, validateQuestion, type QuestionValues } from './validation'
import { ApiError, NetworkError } from '@/lib/api/http'
import { makeHistory } from '@/test/predictions'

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
      step: 'predictions.builder.errors.step',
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

describe('question de Pick’em', () => {
  const steps = [{ step_id: STEP, position: 1, expected: 2 }]
  const values: QuestionValues = { kind: 'step_qualifiers', step_id: STEP, points: '20', opens_at: '', locks_at: '2099-01-01T10:00' }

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
})
