// Événements temps réel (docs/temps-reel.md), par écran.
export const PREDICTION_EVENTS: readonly string[] = ['predictions.updated', 'pickem.resolved', 'tournament.updated']
export const PICKEM_EVENTS: readonly string[] = ['predictions.updated', 'pickem.resolved', 'pickem.question_cancelled', 'tournament.updated', 'tournament.deleted']
export const HISTORY_EVENTS: readonly string[] = ['predictions.updated', 'pickem.resolved', 'pickem.question_cancelled', 'leaderboard.updated']
export const LEADERBOARD_EVENTS: readonly string[] = ['leaderboard.updated', 'tournament.deleted']
// Récompenses et historique des points : résultat ou correction (classement), Pick'em tranché ou
// annulé, récompense attribuée ou retirée.
export const REWARD_EVENTS: readonly string[] = [
  'leaderboard.updated',
  'pickem.resolved',
  'pickem.question_cancelled',
  'award.granted',
  'award.revoked',
  'tournament.deleted',
]
