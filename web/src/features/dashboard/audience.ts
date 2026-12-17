import type { LeaderboardRow } from '@/features/predictions/types'
import type { RankingScope } from './context'
import type { DashboardSnapshot, QuestionStats } from './types'

// Réponses tranchées : le dénominateur du taux de réussite (docs/api-public.md).
export const decidedAnswers = (question: QuestionStats) => question.correct + question.partial + question.incorrect

// Les choix ne se montrent qu'une fois la question fermée. Le serveur les retient déjà avant ;
// l'écran, projeté en public, ne les afficherait pas non plus s'il les recevait.
export const isClosed = (question: QuestionStats) => question.state !== 'upcoming' && question.state !== 'open'

// Lignes du classement choisi ; `null` si l'instantané ne le contient pas.
export function rankingRows(snapshot: DashboardSnapshot, ranking: RankingScope): LeaderboardRow[] | null {
  return snapshot.leaderboards[ranking]
}

// Empreinte de l'audience pour les annonces : ni le nombre de réponses d'une question ouverte, ni
// l'heure de l'instantané n'y figurent, sinon chaque réponse d'un spectateur serait annoncée.
export function audienceKey(snapshot: DashboardSnapshot, rows: readonly LeaderboardRow[]): string {
  return JSON.stringify([
    rows.map((row) => [row.user_id, row.rank, row.points]),
    snapshot.pick_splits.map((split) => [split.match_id, split.count]),
    snapshot.questions.map((question) => [question.question_id, question.state, question.correct, question.partial, question.incorrect, question.void]),
  ])
}
