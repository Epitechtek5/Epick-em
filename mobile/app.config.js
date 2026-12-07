const {
  loadRootEnvironment,
  validateApiEnvironment,
  validatePublicUrl,
} = require('./config/environment');

loadRootEnvironment();
const profile = validateApiEnvironment();
const linkHost = validatePublicUrl(process.env, {
  required: process.env.EPICKEM_BUILD_PROFILE === 'production',
});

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
      ...(process.env.EXPO_PUBLIC_EAS_PROJECT_ID
        ? { projectId: process.env.EXPO_PUBLIC_EAS_PROJECT_ID }
        : {}),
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
    ...(process.env.GOOGLE_SERVICES_JSON
      ? { googleServicesFile: process.env.GOOGLE_SERVICES_JSON }
      : {}),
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
    'expo-notifications',
    '@react-native-community/datetimepicker',
    ...(process.platform === 'win32'
      ? ['./plugins/with-android-build-resources']
      : []),
    ['./plugins/with-android-network-security', { profile }],
  ],
});
