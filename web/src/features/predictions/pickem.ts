import { formatPoints } from '@/features/tournaments/format'
import type { MessageKey } from '@/i18n/context'
import type { AnswerInput, CorrectAnswer, PickemQuestionView, QuestionStatus, StoredAnswer } from './types'

// Plus grand total accepté côté client (le serveur attend un entier non signé).
export const COUNT_MAX = 1_000_000

// Brouillon d'une réponse : un inscrit ou une option (texte), plusieurs inscrits (liste, dans l'ordre
// pour un classement), un nombre saisi (texte) ou oui/non.
export type PickemDraft = string | string[] | boolean | null

export interface AnswerDisplay {
  participantIds?: string[]
  choices?: string[]
  value?: number | boolean
}

// Lecture commune d'une réponse enregistrée ou d'une bonne réponse.
export function describeAnswer(answer: StoredAnswer | CorrectAnswer | null | undefined): AnswerDisplay {
  if (!answer) return {}
  if ('participant_ids' in answer) return { participantIds: answer.participant_ids }
  if ('participant_id' in answer) return { participantIds: [answer.participant_id] }
  if ('choices' in answer) return { choices: answer.choices }
  if ('choice' in answer) return { choices: [answer.choice] }
  if ('value' in answer) return { value: answer.value }
  return {}
}

// Plusieurs inscrits à choisir : qualifiés (sans ordre) ou classement (ordonné).
export const isMultiple = (question: Pick<PickemQuestionView, 'kind'>) =>
  question.kind === 'step_qualifiers' || question.kind === 'ranking'

// Réponse attendue parmi les inscrits du tournoi.
export const needsParticipants = (question: Pick<PickemQuestionView, 'kind'>) =>
  !['most_picked', 'total', 'yes_no'].includes(question.kind)

export function initialDraft(question: PickemQuestionView): PickemDraft {
  const { participantIds, choices, value } = describeAnswer(question.my_answer?.answer)
  switch (question.kind) {
    case 'step_qualifiers':
    case 'ranking':
      return participantIds ?? []
    case 'most_picked':
      return choices?.[0] ?? ''
    case 'total':
      return typeof value === 'number' ? String(value) : ''
    case 'yes_no':
      return typeof value === 'boolean' ? value : null
    default:
      return participantIds?.[0] ?? ''
  }
}

// Corps à envoyer, ou null si le brouillon n'est pas une réponse valable (le serveur reste juge).
export function answerInput(question: PickemQuestionView, draft: PickemDraft, participantIds: readonly string[]): AnswerInput | null {
  if (question.supported === false) return null
  switch (question.kind) {
    case 'step_qualifiers':
    case 'ranking':
      if (
        !Array.isArray(draft) ||
        draft.length === 0 ||
        draft.length > question.expected ||
        (question.kind === 'ranking' && draft.length !== question.expected) ||
        new Set(draft).size !== draft.length ||
        !draft.every((id) => id !== '' && participantIds.includes(id))
      ) {
        return null
      }
      return { participant_ids: draft }
    case 'most_picked':
      return typeof draft === 'string' && (question.options ?? []).some((option) => option.key === draft) ? { choice: draft } : null
    case 'total': {
      if (typeof draft !== 'string' || !/^\d+$/.test(draft.trim())) return null
      const count = Number(draft.trim())
      return count <= COUNT_MAX ? { count } : null
    }
    case 'yes_no':
      return typeof draft === 'boolean' ? { yes: draft } : null
    default:
      return typeof draft === 'string' && participantIds.includes(draft) ? { participant_id: draft } : null
  }
}

// Bonne réponse, au contrat actuel ou à l'ancien (inscrits seulement).
export function correctAnswer(question: PickemQuestionView): CorrectAnswer | null {
  if (question.correct_answer) return question.correct_answer
  return question.correct_participant_ids?.length ? { participant_ids: question.correct_participant_ids } : null
}

export function questionStatus(question: PickemQuestionView): QuestionStatus {
  if (question.status) return question.status
  if (question.correct_participant_ids?.length === 0) return 'cancelled'
  return correctAnswer(question) ? 'resolved' : 'pending'
}

// Réponse lisible (inscrits, classement, option, nombre ou oui/non).
export function formatAnswer(
  question: PickemQuestionView,
  { participantIds, choices, value }: AnswerDisplay,
  nameOf: (id: string) => string,
  t: (key: MessageKey, params?: Record<string, string | number>) => string,
  lang: string,
): string {
  if (participantIds) {
    return question.kind === 'ranking'
      ? participantIds.map((id, index) => t('predictions.match.position', { rank: index + 1, name: nameOf(id) })).join(', ')
      : participantIds.map(nameOf).join(', ')
  }
  if (choices) return choices.map((key) => question.options?.find((option) => option.key === key)?.label ?? key).join(', ')
  if (typeof value === 'boolean') return t(value ? 'predictions.pickem.yes' : 'predictions.pickem.no')
  if (typeof value === 'number') return formatPoints(lang, value)
  return t('predictions.pickem.noAnswer')
}
