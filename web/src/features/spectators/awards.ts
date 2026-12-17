import type { Award } from './types'

// État affiché d'une récompense : obtenue, retirée par une correction, ou pas (encore) obtenue.
export type AwardState = 'earned' | 'revoked' | 'locked'

export function awardState(award: Award | undefined): AwardState {
  if (!award) return 'locked'
  return award.revoked_at ? 'revoked' : 'earned'
}
