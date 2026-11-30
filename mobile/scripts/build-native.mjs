import environment from '../config/environment.js';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const platform = process.argv[2];
const windows = process.platform === 'win32';
const localNode = path.join(
  homedir(),
  '.local/share/epickem/node-v24.21.0/bin/node',
);
const node = existsSync(localNode) ? localNode : process.execPath;

// Gradle launches node by name, even when this script was invoked by absolute path.
process.env.PATH = `${path.dirname(node)}${path.delimiter}${process.env.PATH}`;

function run(command, args, cwd = root) {
  execFileSync(command, args, { cwd, stdio: 'inherit' });
}

function configureAndroidSdk(projectRoot) {
  const candidates = [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    windows &&
      process.env.LOCALAPPDATA &&
      path.join(process.env.LOCALAPPDATA, 'Android', 'Sdk'),
    path.join(homedir(), 'Android', 'Sdk'),
    path.join(homedir(), 'Android', 'sdk'),
  ].filter(Boolean);
  const sdk = candidates.find((candidate) =>
    existsSync(path.join(candidate, 'platform-tools')),
  );

  if (!sdk) {
    throw new Error(
      'Android SDK not found. Set ANDROID_HOME to the SDK installed for this operating system.',
    );
  }

  process.env.ANDROID_HOME = sdk;
  process.env.ANDROID_SDK_ROOT = sdk;
  const linuxJdk17 = '/usr/lib/jvm/java-17-openjdk-amd64';
  if (process.platform === 'linux' && existsSync(linuxJdk17)) {
    process.env.JAVA_HOME = linuxJdk17;
    process.env.PATH = `${linuxJdk17}/bin:${process.env.PATH}`;
  }
  if (windows && !process.env.JAVA_HOME && process.env.LOCALAPPDATA) {
    const studioJdk = path.join(
      process.env.LOCALAPPDATA,
      'Programs',
      'Android Studio',
      'jbr',
    );
    if (existsSync(path.join(studioJdk, 'bin', 'java.exe'))) {
      process.env.JAVA_HOME = studioJdk;
    }
  }
  writeFileSync(
    path.join(projectRoot, 'android', 'local.properties'),
    `sdk.dir=${sdk.replaceAll('\\', '\\\\').replaceAll(':', '\\:')}\n`,
  );
}

function copyAndroidBuildInputs(projectRoot) {
  const excludedRootEntries = new Set([
    '.agents',
    '.expo',
    '.git',
    'android',
    'binaries',
    'build',
    'coverage',
    'dist',
    'ios',
  ]);
  cpSync(root, projectRoot, {
    recursive: true,
    dereference: true,
    filter(source) {
      const relativePath = path.relative(root, source);
      const [entry] = relativePath.split(path.sep);
      if (excludedRootEntries.has(entry)) return false;
      if (entry !== 'node_modules') return true;

      const name = path.basename(source);
      if (['.cxx', '.gradle', '.kotlin'].includes(name)) return false;
      if (name !== 'build') return true;

      // Gradle writes build directories inside dependencies. Their JS build output is an input.
      const parent = path.dirname(source);
      return !['build.gradle', 'build.gradle.kts'].some((file) =>
        existsSync(path.join(parent, file)),
      );
    },
  });
}

function prebuild(projectRoot) {
  run(
    node,
    [
      path.join(projectRoot, 'node_modules', 'expo', 'bin', 'cli'),
      'prebuild',
      '--platform',
      platform,
      '--no-install',
      '--skip-dependency-update',
      'react,react-native',
    ],
    projectRoot,
  );
}

function buildAndroid(projectRoot) {
  prebuild(projectRoot);
  configureAndroidSdk(projectRoot);

  const android = path.join(projectRoot, 'android');
  // Expo's generated release variant uses the debug key until production signing is configured.
  const gradleArgs = [
    'assembleRelease',
    '-Pandroid.cmakeVersion=3.30.5',
    // The Windows Android SDK package ships Ninja with a 260-character path limit.
    ...(windows
      ? [
          '-Pexpo.android.cmakeObjectPathMax=248',
          '-Pkotlin.compiler.execution.strategy=in-process',
        ]
      : []),
    `-PreactNativeArchitectures=${process.env.MOBILE_ANDROID_ABIS || 'arm64-v8a,x86_64'}`,
    '--no-daemon',
  ];
  run(
    windows ? 'cmd.exe' : './gradlew',
    windows ? ['/d', '/c', 'gradlew.bat', ...gradleArgs] : gradleArgs,
    android,
  );

  const output = path.join(
    root,
    process.argv.includes('--apk')
      ? 'binaries/epickem.apk'
      : 'build/epickem-android-demo.apk',
  );
  const temporaryApk = `${output}.${randomUUID()}.tmp`;
  mkdirSync(path.dirname(output), { recursive: true });
  try {
    copyFileSync(
      path.join(android, 'app/build/outputs/apk/release/app-release.apk'),
      temporaryApk,
    );
    renameSync(temporaryApk, output);
  } finally {
    rmSync(temporaryApk, { force: true });
  }
  console.log(`APK written to ${output}`);
}

if (platform !== 'android' && platform !== 'ios') {
  throw new Error('Expected android or ios as the build platform.');
}
if (platform === 'ios' && process.platform !== 'darwin') {
  throw new Error('iOS simulator builds require macOS and Xcode.');
}

environment.loadRootEnvironment();
// Existing build commands produce demo artifacts. CI must choose its policy explicitly.
if (process.env.CI && !process.env.EPICKEM_BUILD_PROFILE) {
  throw new Error(
    'Set EPICKEM_BUILD_PROFILE to demo (HTTPS) or demo-emulator (Android emulator only) in CI.',
  );
}
process.env.EPICKEM_BUILD_PROFILE ||=
  platform === 'android' &&
  process.env.EXPO_PUBLIC_API_URL?.startsWith('http://10.0.2.2:')
    ? 'demo-emulator'
    : 'demo';
environment.validateApiEnvironment(process.env, { required: true });
if (
  platform === 'ios' &&
  process.env.EPICKEM_BUILD_PROFILE === 'demo-emulator'
) {
  throw new Error(
    'demo-emulator is Android-only. iOS demo artifacts require an HTTPS API URL.',
  );
}

if (platform === 'android') {
  if (windows) {
    // Expo regenerates android/. Android Studio and shells may keep the checkout's copy open.
    const workspace = mkdtempSync(path.join(tmpdir(), 'eapk-'));
    const projectRoot = path.join(workspace, 'm');
    try {
      console.log(`Preparing Android build in ${projectRoot}`);
      // Expo's launcher and splash artwork is shared with the rest of the repository.
      cpSync(path.join(root, '..', 'assets'), path.join(workspace, 'assets'), {
        recursive: true,
      });
      copyAndroidBuildInputs(projectRoot);
      buildAndroid(projectRoot);
    } finally {
      try {
        rmSync(workspace, { recursive: true, force: true, maxRetries: 5 });
      } catch (error) {
        console.warn(
          `Could not clean the Android build directory ${workspace}: ${error.message}`,
        );
      }
    }
  } else {
    buildAndroid(root);
  }
} else {
  prebuild(root);
  mkdirSync(new URL('../build/', import.meta.url), { recursive: true });
  run('pod', ['_1.17.0_', 'install'], `${root}/ios`);
  run('xcodebuild', [
    '-workspace',
    'ios/Epickem.xcworkspace',
    '-scheme',
    'Epickem',
    '-configuration',
    'Release',
    '-sdk',
    'iphonesimulator',
    '-destination',
    'generic/platform=iOS Simulator',
    '-derivedDataPath',
    'build/ios',
    // Simulateur Apple Silicon uniquement : évite de compiler une seconde architecture.
    'ARCHS=arm64',
    'ONLY_ACTIVE_ARCH=NO',
    'CODE_SIGNING_ALLOWED=NO',
    'build',
  ]);
  run('tar', [
    '-czf',
    'build/epickem-ios-simulator.tar.gz',
    '-C',
    'build/ios/Build/Products/Release-iphonesimulator',
    'Epickem.app',
  ]);
}
