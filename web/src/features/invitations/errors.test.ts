import { ApiError, NetworkError } from '@/lib/api/http'
import { invitationErrorKey, isInvitationGone } from './errors'

it.each([
  [401, 'games.errors.unauthorized', false],
  [403, 'invitations.errors.forbidden', true],
  [404, 'invitations.errors.notFound', true],
  [409, 'invitations.errors.conflict', true],
  [410, 'invitations.errors.expired', true],
  [429, 'invitations.errors.rateLimit', false],
  [500, 'games.errors.generic', false],
] as const)('maps HTTP %i to its invitation feedback and retry policy', (status, message, gone) => {
  const error = new ApiError(status, {})
  expect(invitationErrorKey(error)).toBe(message)
  expect(isInvitationGone(error)).toBe(gone)
})

it('prioritizes the API code, then recognized fields, then the invalid-request message', () => {
  expect(invitationErrorKey(new ApiError(409, { error: 'invitation_already_pending' }))).toBe('invitations.errors.duplicate')
  expect(invitationErrorKey(new ApiError(400, { errors: { role: 'invalid', recipient_id: 'missing' } }))).toBe('invitations.errors.recipient')
  expect(invitationErrorKey(new ApiError(400, { errors: { unknown: 'invalid' } }))).toBe('games.errors.invalid')
  expect(invitationErrorKey(new NetworkError())).toBe('games.errors.network')
  expect(isInvitationGone(new NetworkError())).toBe(false)
})
