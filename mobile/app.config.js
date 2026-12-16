const {
  loadRootEnvironment,
  validateApiEnvironment,
  validatePublicUrl,
} = require('./config/environment');

loadRootEnvironment();
const profile = validateApiEnvironment();
const production = process.env.EPICKEM_BUILD_PROFILE === 'production';
const linkHost = validatePublicUrl(process.env, { required: production });

const projectId = process.env.EXPO_PUBLIC_EAS_PROJECT_ID?.trim();
if (
  production &&
  !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(projectId || '')
) {
  throw new Error(
    'Production builds require a valid EXPO_PUBLIC_EAS_PROJECT_ID.',
  );
}

// Secret EAS files exist on the worker, not during local CLI config resolution.
const googleServicesFile = process.env.GOOGLE_SERVICES_JSON?.trim();
if (
  production &&
  process.env.EAS_BUILD_PLATFORM === 'android' &&
  !googleServicesFile
) {
  throw new Error(
    'Android production builds require the GOOGLE_SERVICES_JSON file.',
  );
}

const googleCallbackPath = '/auth/google/callback';

module.exports = ({ config }) => ({
  ...config,
  extra: {
    ...config.extra,
    buildProfile: profile,
    googleRedirectUri: linkHost
      ? `https://${linkHost}${googleCallbackPath}`
      : undefined,
    eas: {
      ...config.extra?.eas,
      ...(projectId ? { projectId } : {}),
    },
  },
  ios: {
    ...config.ios,
    ...(linkHost
      ? {
          associatedDomains: [
            ...(config.ios?.associatedDomains || []),
            `applinks:${linkHost}`,
          ],
        }
      : {}),
  },
  android: {
    ...config.android,
    ...(googleServicesFile ? { googleServicesFile } : {}),
    ...(linkHost
      ? {
          intentFilters: [
            ...(config.android?.intentFilters || []),
            ...[
              '/reset-password',
              '/verify-email',
              googleCallbackPath,
              '/invite/',
              '/invitations/',
            ].map((path) => ({
              action: 'VIEW',
              autoVerify: true,
              data: [
                {
                  scheme: 'https',
                  host: linkHost,
                  ...(path === '/verify-email' || path === googleCallbackPath
                    ? { path }
                    : { pathPrefix: path }),
                },
              ],
              category: ['BROWSABLE', 'DEFAULT'],
            })),
          ],
        }
      : {}),
  },
  plugins: [
    ...(config.plugins || []),
    'expo-secure-store',
    'expo-web-browser',
    'expo-localization',
    [
      'expo-notifications',
      {
        mode: production ? 'production' : 'development',
        defaultChannel: 'default',
      },
    ],
    '@react-native-community/datetimepicker',
    ...(process.platform === 'win32'
      ? ['./plugins/with-android-build-resources']
      : []),
    ['./plugins/with-android-network-security', { profile }],
  ],
});
