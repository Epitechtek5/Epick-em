module.exports = {
  preset: 'jest-expo',
  resolver: require.resolve('react-native-reanimated/jest/resolver'),
  setupFilesAfterEnv: ['<rootDir>/jest.setup.js'],
  transformIgnorePatterns:
    require('jest-expo/jest-preset').transformIgnorePatterns.map((pattern) =>
      pattern.replace(
        '.pnpm|react-native',
        // The SVG selector engine and its DOM helpers ship ES modules.
        '.pnpm|@rn-primitives|css-select|css-what|boolbase|domhandler|domutils|dom-serializer|domelementtype|entities|nth-check|react-native',
      ),
    ),
  testMatch: ['**/__tests__/**/*.test.[jt]s?(x)'],
  collectCoverageFrom: [
    'src/**/*.{js,jsx,ts,tsx}',
    '!src/**/*.d.ts',
    '!src/api/generated/**',
  ],
  coverageReporters: ['text-summary', 'json-summary', 'lcovonly'],
  coverageThreshold: { global: { lines: 95 } },
  clearMocks: true,
};
