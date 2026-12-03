// Événements temps réel (docs/temps-reel.md), par écran.
export const PREDICTION_EVENTS: readonly string[] = ['predictions.updated', 'pickem.resolved', 'tournament.updated']
export const PICKEM_EVENTS: readonly string[] = ['predictions.updated', 'pickem.resolved', 'tournament.updated', 'tournament.deleted']
export const HISTORY_EVENTS: readonly string[] = ['predictions.updated', 'pickem.resolved', 'leaderboard.updated']
export const LEADERBOARD_EVENTS: readonly string[] = ['leaderboard.updated', 'tournament.deleted']
