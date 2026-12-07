import { expect, it } from '@jest/globals';
import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { loadNycConfig } = require('@istanbuljs/load-nyc-config');

it('loads YAML coverage configuration through the security-overridden parser', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'epickem-nyc-'));
  const config = join(directory, '.nycrc.yml');
  writeFileSync(config, 'include:\n  - src/**/*.tsx\nall: true\n');

  try {
    await expect(
      loadNycConfig({ cwd: directory, nycrcPath: config }),
    ).resolves.toMatchObject({ include: ['src/**/*.tsx'], all: true });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

it.each([
  ['build:apk', 'binaries/epickem.apk', 'build'],
  ['build:android', 'build/epickem-android-demo.apk', 'binaries'],
])(
  'writes the APK to the output for %s',
  (command, outputPath, unusedDirectory) => {
    const repository = mkdtempSync(join(tmpdir(), 'epickem-android-output-'));
    const directory = join(repository, 'mobile');
    const sdk = join(directory, 'sdk');
    const originalAndroid = join(directory, 'android');
    const { scripts } = require('../package.json');
    const [, ...args] = scripts[command].split(' ');

    try {
      mkdirSync(join(repository, 'assets'));
      writeFileSync(join(repository, 'assets/Epickem-logo.png'), 'Artwork');
      mkdirSync(join(directory, 'config'), { recursive: true });
      mkdirSync(join(directory, 'node_modules/expo/bin'), { recursive: true });
      mkdirSync(join(directory, 'scripts'), { recursive: true });
      mkdirSync(join(sdk, 'platform-tools'), { recursive: true });
      mkdirSync(originalAndroid);
      writeFileSync(join(originalAndroid, 'existing-project'), 'original');

      copyFileSync(
        require.resolve('../scripts/build-native.mjs'),
        join(directory, 'scripts/build-native.mjs'),
      );
      writeFileSync(
        join(directory, 'config/environment.js'),
        'module.exports = { loadRootEnvironment() {}, validateApiEnvironment() {} };',
      );
      if (process.platform === 'win32') {
        symlinkSync(
          join(directory, 'config'),
          join(directory, 'node_modules/local-config'),
          'junction',
        );
      }
      writeFileSync(
        join(directory, 'node_modules/expo/bin/cli'),
        `const { existsSync, lstatSync, mkdirSync, writeFileSync } = require('node:fs');
         if (!existsSync('../assets/Epickem-logo.png')) {
           throw new Error('The shared launcher artwork is missing');
         }
         if (process.platform === 'win32') {
           if (existsSync('android')) throw new Error('The checkout android directory was copied');
           if (!lstatSync('node_modules/local-config').isDirectory()) {
             throw new Error('The linked local dependency was not copied');
           }
         }
         const release = 'android/app/build/outputs/apk/release';
         mkdirSync(release, { recursive: true });
         writeFileSync('android/gradlew', '#!/bin/sh\\nexit 0\\n', { mode: 0o755 });
         writeFileSync('android/gradlew.bat', '@exit /b 0\\r\\n');
         writeFileSync(release + '/app-release.apk', 'Gradle APK');`,
      );

      execFileSync(process.execPath, args, {
        cwd: directory,
        env: {
          ...process.env,
          ANDROID_HOME: sdk,
          EPICKEM_BUILD_PROFILE: 'demo',
        },
      });

      expect(readFileSync(join(directory, outputPath), 'utf8')).toBe(
        'Gradle APK',
      );
      expect(existsSync(join(directory, unusedDirectory))).toBe(false);
      expect(
        readFileSync(join(originalAndroid, 'existing-project'), 'utf8'),
      ).toBe('original');
    } finally {
      rmSync(repository, { recursive: true, force: true });
    }
  },
);
