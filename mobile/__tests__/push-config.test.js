import { afterEach, expect, it, jest } from '@jest/globals';
const { expo } = require('../app.json');
const { build } = require('../eas.json');

const originalEnv = process.env;
afterEach(() => {
  process.env = originalEnv;
});

function resolveConfig(overrides = {}) {
  process.env = { NODE_ENV: 'test', ...build.production.env, ...overrides };
  let result;
  jest.isolateModules(() => {
    result = require('../app.config')({ config: expo });
  });
  return result;
}

it('links signed builds to the team project and configures production APNs', () => {
  const config = resolveConfig({ EAS_BUILD_PLATFORM: 'ios' });
  expect(config.owner).toBe('bxp444s-team');
  expect(config.extra.eas.projectId).toBe(
    'fe010004-db5e-46d8-9897-ebabcc848d9c',
  );
  expect(config.plugins).toContainEqual([
    'expo-notifications',
    { mode: 'production', defaultChannel: 'default' },
  ]);
  expect(build.device).toMatchObject({
    extends: 'production',
    distribution: 'internal',
    android: { buildType: 'apk' },
  });
});

it.each(['', 'invalid'])(
  'rejects invalid production project IDs (%s)',
  (id) => {
    expect(() => resolveConfig({ EXPO_PUBLIC_EAS_PROJECT_ID: id })).toThrow(
      'EXPO_PUBLIC_EAS_PROJECT_ID',
    );
  },
);

it('requires the Firebase file only on the Android worker and keeps backend credentials out', () => {
  expect(resolveConfig().android.googleServicesFile).toBeUndefined();
  const worker = { EAS_BUILD_PLATFORM: 'android' };
  expect(() => resolveConfig(worker)).toThrow('GOOGLE_SERVICES_JSON');
  const config = resolveConfig({
    ...worker,
    GOOGLE_SERVICES_JSON: '/tmp/google-services.json',
    EXPO_ACCESS_TOKEN: 'server-only',
  });
  expect(config.android.googleServicesFile).toBe('/tmp/google-services.json');
  expect(JSON.stringify(config)).not.toContain('server-only');
});

it('keeps emulator builds independent of Expo and Firebase credentials', () => {
  const config = resolveConfig({
    EPICKEM_BUILD_PROFILE: 'demo-emulator',
    EXPO_PUBLIC_API_URL: 'http://10.0.2.2:8080',
    EXPO_PUBLIC_EAS_PROJECT_ID: '',
    EAS_BUILD_PLATFORM: 'android',
  });
  expect(config.extra.eas.projectId).toBeUndefined();
  expect(config.plugins).toContainEqual([
    'expo-notifications',
    { mode: 'development', defaultChannel: 'default' },
  ]);
});
