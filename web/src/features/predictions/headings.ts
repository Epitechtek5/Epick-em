import { formatPoints } from '@/features/tournaments/format'
import type { I18nValue } from '@/i18n/context'
import { questionLabelKey } from './labels'
import type { PickemQuestion, PickemQuestionView } from './types'

type Question = Pick<PickemQuestion, 'kind' | 'params'> & Partial<Pick<PickemQuestionView, 'stat_label' | 'expected'>>

// Intitulé d'une question d'après sa famille et ses réglages. `statLabel` : libellé connu de la
// statistique (serveur, ou modèle côté constructeur) ; à défaut, sa clé.
export function questionHeading(
  { t, lang }: Pick<I18nValue, 't' | 'lang'>,
  question: Question,
  { stepPosition, statLabel }: { stepPosition?: number; statLabel?: string | null } = {},
): string {
  const { params } = question
  const stat = statLabel ?? question.stat_label ?? params.stat ?? t('predictions.question.statFallback')
  switch (question.kind) {
    case 'step_qualifiers':
      return stepPosition === undefined
        ? t(questionLabelKey(question.kind))
        : t('predictions.question.stepQualifiersAt', { step: stepPosition })
    case 'top_scorer':
      return params.stat ? t('predictions.question.topScorerStat', { stat }) : t(questionLabelKey(question.kind))
    case 'most_picked':
      return t('predictions.question.mostPickedStat', { stat })
    case 'total':
      if (params.metric === 'matches') return t('predictions.question.totalMatches')
      if (params.metric === 'games') return t('predictions.question.totalGames')
      return params.stat ? t('predictions.question.totalStat', { stat }) : t(questionLabelKey(question.kind))
    case 'ranking': {
      const count = params.size ?? question.expected
      return count ? t('predictions.question.rankingTop', { count }) : t(questionLabelKey(question.kind))
    }
    case 'yes_no':
      if (params.predicate === 'decider_game') return t('predictions.question.decider')
      if (params.predicate === 'stat_threshold' && params.at_least !== undefined) {
        return t('predictions.question.threshold', { stat, value: formatPoints(lang, params.at_least) })
      }
      return t(questionLabelKey(question.kind))
    default:
      return t(questionLabelKey(question.kind))
  }
}
