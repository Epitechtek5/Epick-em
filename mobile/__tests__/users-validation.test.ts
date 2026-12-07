import { validateUserForm } from '../src/features/users/validation';

const base = {
  username: 'Player1',
  email: '',
  pictureUrl: '',
  password: '',
  confirmPassword: '',
  role: 'user' as const,
};

describe('User form validation', () => {
  it('accepts an unchanged account', () => {
    expect(validateUserForm(base, 'Player1')).toEqual({});
  });

  it('accepts a valid username', () => {
    expect(
      validateUserForm({ ...base, username: 'Player_2' }, 'Player1'),
    ).toEqual({});
  });

  it('rejects invalid usernames', () => {
    expect(
      validateUserForm({ ...base, username: 'ab' }, 'Player1').username,
    ).toBeDefined();
  });

  it('allows an unchanged password', () => {
    expect(validateUserForm(base, 'Player1').password).toBeUndefined();
  });

  it('rejects short passwords', () => {
    expect(
      validateUserForm(
        { ...base, password: '1234', confirmPassword: '1234' },
        'Player1',
      ).password,
    ).toBeDefined();
  });

  it('rejects mismatched passwords', () => {
    expect(
      validateUserForm(
        {
          ...base,
          password: 'securepassword123',
          confirmPassword: 'differentpassword',
        },
        'Player1',
      ).confirmPassword,
    ).toBeDefined();
  });

  it('accepts a valid password change', () => {
    expect(
      validateUserForm(
        {
          ...base,
          password: 'SecurePassword123!',
          confirmPassword: 'SecurePassword123!',
        },
        'Player1',
      ),
    ).toEqual({});
  });
});

it('preserves a recovery email and enforces the profile picture limit in UTF-8 bytes', () => {
  expect(validateUserForm(base, base.username, 'known@example.com')).toEqual({
    email: 'validation.emailRemovalUnsupported',
  });
  const image = 'https://img.example/' + 'é'.repeat(1020);
  expect(image.length).toBeLessThan(2048);
  expect(
    validateUserForm({ ...base, pictureUrl: image }, base.username),
  ).toEqual({ pictureUrl: 'validation.pictureUrl' });
});
