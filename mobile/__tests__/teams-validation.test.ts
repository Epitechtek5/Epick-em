import {
  changedTeamFields,
  ownsTeam,
  teamId,
  validateTeam,
} from '../src/features/teams/validation';

const values = { name: 'Team', tag: '' };
const id = '22222222-2222-4222-8222-222222222222';

it('validates names and tags at backend limits', () => {
  expect(validateTeam(values)).toEqual({});
  expect(
    validateTeam({
      name: '🎮'.repeat(64),
      tag: 'ABCDEFGH',
    }),
  ).toEqual({});
  expect(validateTeam({ ...values, name: '  ' }).name).toBeTruthy();
  expect(validateTeam({ ...values, name: 'x'.repeat(65) }).name).toBeTruthy();
  expect(validateTeam({ ...values, tag: '123456789' }).tag).toBeTruthy();
});

it('patches only changed fields and sends empty strings to clear optional values', () => {
  expect(changedTeamFields(values, { ...values, name: ' Team ' })).toEqual({});
  expect(changedTeamFields({ name: 'Team', tag: 'T' }, values)).toEqual({
    tag: '',
  });
});

it('separates ownership from application role and validates UUIDs', () => {
  expect(ownsTeam(id, id)).toBe(true);
  expect(ownsTeam(id, '33333333-3333-4333-8333-333333333333')).toBe(false);
  expect(ownsTeam(id)).toBe(false);
  expect(teamId(id)).toBe(id);
  expect(() => teamId('admin')).toThrow();
});
