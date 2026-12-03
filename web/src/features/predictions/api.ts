import { uuid } from '@/features/teams/validation'
import { apiRequest } from '@/lib/api/client'
import { ApiError } from '@/lib/api/http'
import type {
  AnswerInput,
  LeaderboardRow,
  MatchPrediction,
  MatchPredictions,
  PickemAnswer,
  PickemQuestion,
  PickemQuestionView,
  PickemTemplate,
  Prediction,
  PredictionHistory,
  PredictionInput,
  QuestionChanges,
  QuestionInput,
} from './types'

export const LEADERBOARD_PAGE_SIZE = 25

const matchPath = (tournamentId: string, matchId: string) =>
  `/tournaments/${uuid(tournamentId)}/matches/${uuid(matchId)}/prediction`
const pickemPath = (tournamentId: string) => `/tournaments/${uuid(tournamentId)}/pickem`
const questionPath = (tournamentId: string, questionId: string) =>
  `${pickemPath(tournamentId)}/questions/${uuid(questionId)}`

// Mon pronostic sur un match ; null si je n'en ai pas (le serveur répond 404).
export async function getMyPrediction(tournamentId: string, matchId: string, signal?: AbortSignal) {
  try {
    return await apiRequest<MatchPrediction>(matchPath(tournamentId, matchId), { signal })
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null
    throw error
  }
}

export async function savePrediction(tournamentId: string, matchId: string, body: PredictionInput) {
  return apiRequest<MatchPrediction>(matchPath(tournamentId, matchId), { method: 'PUT', body })
}

export async function deletePrediction(tournamentId: string, matchId: string) {
  await apiRequest(matchPath(tournamentId, matchId), { method: 'DELETE' })
}

export async function getMatchPredictions(tournamentId: string, matchId: string, signal?: AbortSignal) {
  return apiRequest<MatchPredictions>(`${matchPath(tournamentId, matchId)}s`, { signal })
}

export async function listTournamentPredictions(tournamentId: string, signal?: AbortSignal) {
  return apiRequest<Prediction[]>(`/predictions?tournament_id=${uuid(tournamentId)}`, { signal })
}

export async function listPredictionHistory(signal?: AbortSignal) {
  return apiRequest<PredictionHistory[]>('/predictions?include_context=true', { signal })
}

export async function listQuestions(tournamentId: string, signal?: AbortSignal) {
  return apiRequest<PickemQuestionView[]>(pickemPath(tournamentId), { signal })
}

export async function saveAnswer(tournamentId: string, questionId: string, body: AnswerInput) {
  return apiRequest<PickemAnswer>(`${questionPath(tournamentId, questionId)}/answer`, { method: 'PUT', body })
}

export async function listTemplates(tournamentId: string, signal?: AbortSignal) {
  return apiRequest<PickemTemplate[]>(`${pickemPath(tournamentId)}/templates`, { signal })
}

export async function createQuestion(tournamentId: string, body: QuestionInput) {
  return apiRequest<PickemQuestion>(`${pickemPath(tournamentId)}/questions`, { method: 'POST', body, expectedStatus: 201 })
}

export async function updateQuestion(tournamentId: string, questionId: string, body: QuestionChanges) {
  return apiRequest<PickemQuestion>(questionPath(tournamentId, questionId), { method: 'PATCH', body })
}

export async function deleteQuestion(tournamentId: string, questionId: string) {
  await apiRequest(questionPath(tournamentId, questionId), { method: 'DELETE' })
}

// Page d'un classement (tournoi, ou général sans identifiant). Le serveur ne donne pas de total :
// une ligne de plus est demandée pour savoir s'il reste une page.
export async function getLeaderboard(
  tournamentId: string | null,
  { page = 1, size = LEADERBOARD_PAGE_SIZE }: { page?: number; size?: number } = {},
  signal?: AbortSignal,
): Promise<{ rows: LeaderboardRow[]; hasNext: boolean }> {
  const path = tournamentId ? `/tournaments/${uuid(tournamentId)}/leaderboard` : '/leaderboard'
  const rows = await apiRequest<LeaderboardRow[]>(`${path}?limit=${size + 1}&offset=${(page - 1) * size}`, { signal })
  return { rows: rows.slice(0, size), hasNext: rows.length > size }
}
