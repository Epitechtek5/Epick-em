# Native builds

## Why native CI builds

Expo Continuous Native Generation produces native projects from the committed configuration and lockfile. GitHub-hosted runners compile those projects directly, avoiding an Expo account, cloud build quota or paid Apple membership for demo artifacts. The Node build script runs from any working directory and fails early for iOS on non-macOS hosts. Generated projects are disposable; use a clean checkout for reproducible builds.

SDK 58 requires Android compile SDK 37, target SDK 36 and Xcode 26.4 or newer ([SDK reference](https://docs.expo.dev/versions/v58.0.0/)). Runner images and SDK download availability are external dependencies. CI explicitly selects Xcode 26.4 and fails if it is unavailable rather than compiling with an unsupported version. Native dependency repositories may require network access.

## Android

Install JDK 17 and Android SDK command line tools/Android Studio. Configure `JAVA_HOME`, `ANDROID_HOME` and SDK platform tools; accept the Android SDK licenses. Install SDK platform 37.0 (`platforms;android-37.0`), build tools 37.0.0, NDK 27.1.12297006 and CMake 3.30.5. The Android package identifier includes the minor version; `platforms;android-37` does not exist. The build script passes `-Pandroid.cmakeVersion=3.30.5`, which the SDK 58 Expo root Gradle plugin applies to native modules as well as the app. On a clean checkout:

```sh
npm ci
npm run build:apk
adb install -r binaries/epickem.apk
```

The command creates `binaries/` under `mobile/` and prints the path to `binaries/epickem.apk` when the build succeeds. Use `npm run build:android` to generate the CI demo artifact at `build/epickem-android-demo.apk`.

On Windows, both commands copy the app and installed dependencies into a temporary build directory. Expo can regenerate Android there while the checkout's `android/` directory is open in Android Studio or another terminal. The Windows build also uses shorter CMake object paths for the Ninja bundled with Android SDK CMake 3.30.5. Allow disk space for the temporary copy and native build outputs.

The script generates Android configuration and runs Gradle `assembleRelease`, producing a self-contained APK with bundled JavaScript. Expo's generated release configuration uses its development/debug signing key by default. This is suitable for a demonstration, not store distribution. A newly generated debug key can differ between runs: uninstall an older demo if Android rejects an update for mismatched signatures. No private production key is stored in the repository or Docker image.

On Windows, Expo prebuild writes a 3 GiB Gradle heap limit, a 1.5 GiB Metaspace limit and a four-worker limit from `plugins/with-android-build-resources.js`. These settings survive clean prebuilds and leave room for Kotlin when it compiles inside the Gradle JVM. Gradle user-home properties take precedence over project properties, so check for older `org.gradle.jvmargs` or `org.gradle.workers.max` overrides there if the same error recurs.

An emulator or physical device must be visible to `adb devices`; a device needs USB debugging enabled. For interactive source development, use `npx expo run:android` with the SDK configured, then Metro. `npm run android` compiles and launches the native development app. Emulators do not need to run in Docker.

## iOS simulator

On macOS with Xcode 26.4+ and a simulator runtime, install/select the pinned CocoaPods version if it is not already available:

```sh
gem install cocoapods --version 1.17.0 --no-document --user-install
export PATH="$(ruby -r rubygems -e 'puts Gem.user_dir')/bin:$PATH"
pod _1.17.0_ --version
```

Boot a simulator in Xcode, then build and install:

```sh
npm ci
npm run build:ios:simulator
tar -xzf build/epickem-ios-simulator.tar.gz -C /tmp
xcrun simctl install booted /tmp/Epickem.app
xcrun simctl launch booted com.epickem.mobile
```

The build uses the Release configuration, `iphonesimulator` SDK, generic simulator destination and `CODE_SIGNING_ALLOWED=NO`. Its compressed `.app` artifact is simulator-only. It cannot be installed on a physical iPhone. Runner and local Mac architectures/runtime compatibility still apply. For source development on macOS, `npx expo run:ios` builds and launches a simulator app; no paid Apple membership is required.

## Optional EAS and store distribution

The Expo project is [@bxp444s-team/epickem](https://expo.dev/accounts/bxp444s-team/projects/epickem). The `production` profile defines its public UUID, API base and link origin. The `device` profile inherits them and requests internal distribution for physical devices. Both contact the production API when installed. Keep demo and simulator builds separate from production tests.

```sh
npx eas-cli@25.2.0 build --platform android --profile demo
npx eas-cli@25.2.0 build --platform ios --profile simulator
npx eas-cli@25.2.0 build --platform android --profile device
npx eas-cli@25.2.0 build --platform ios --profile device
npx eas-cli@25.2.0 build --platform android --profile production
npx eas-cli@25.2.0 build --platform ios --profile production
```

Before requesting a device build, complete the [push setup](development.md#push-notifications). Use the internal APK on Android and register the iPhone UDID before generating the ad hoc provisioning profile. Restrict access to build links. The store profiles produce an AAB or a store-signed iOS build.

Use a persistent, protected Android upload key for production AABs. Physical-device iOS distribution produces a signed `.ipa` and normally requires Apple Developer membership, signing certificates and provisioning profiles. Personal-team Xcode testing has separate restrictions and is not a distributable release pipeline. EAS can manage signing credentials without committing them. The optional manual release workflow input is reserved for signed iOS builds after project linking and credentials are configured; see [CI/CD](ci-cd.md). Do not enable it before credentials and service costs are reviewed.

No native compilation or installation success is implied by a successful JavaScript export. See the implementation report for actual local results.

## API profiles and Android transport

`build:android` and `build:apk` validate the API URL before prebuild/Gradle. Locally, the Android demo script selects `demo-emulator` automatically for the root `.env` emulator URL; otherwise it selects `demo`. No extra development flag is needed. CI must explicitly provide a profile and URL; local `.env` files are ignored there.

| Profile         | Release policy                              | API URL                                               |
| --------------- | ------------------------------------------- | ----------------------------------------------------- |
| `demo-emulator` | HTTP allowed only for exact host `10.0.2.2` | Android emulator backend, e.g. `http://10.0.2.2:8080` |
| `demo`          | Cleartext denied                            | Accessible HTTPS endpoint required                    |
| `production`    | Cleartext denied                            | HTTPS endpoint required                               |

`EPICKEM_BUILD_PROFILE` is a build policy, not a development toggle. Unprofiled Expo prebuild defaults to the production release policy, with separate debug resources allowing `10.0.2.2`, `localhost`, and `127.0.0.1` for the backend/Metro. A local HTTP URL is accepted during unprofiled debug config evaluation; it does not enable HTTP in a Release build. Always select an explicit profile and HTTPS URL for production builds. For demo and simulator builds, provide the public API URL through the selected EAS environment.

The config plugin attaches `@xml/epickem_network_security` to the application manifest and writes variant resources on every prebuild, including `--clean`. `base-config` denies cleartext; only the emulator demo adds a release `domain-config` exception. Debug resource overlays are compiled only into debug builds. `debug-overrides` controls CA trust and is not used to enable HTTP. Android matches the exact hostname string, including numeric hosts; the exception covers all ports on that host, since network-security rules cannot restrict ports.

To test a downloaded emulator demo, start the local backend, boot the Windows emulator, verify Windows `http://localhost:8080` and emulator `http://10.0.2.2:8080` connectivity, install `adb install -r build/epickem-android-demo.apk`, and submit a new registration. Expect backend HTTP 201 and no cleartext-policy exception in `adb logcat`. A standalone demo contains bundled JS and needs no Metro. This emulator URL cannot connect a physical device to your machine. For a device APK, configure an accessible HTTPS endpoint and use `demo`.

Inspect generated policy at `android/app/src/main/AndroidManifest.xml` and `android/app/src/{main,debug}/res/xml/epickem_network_security.xml`. After compilation, inspect the merged Release manifest under `android/app/build/intermediates/` or use `apkanalyzer manifest print <apk>`; check `android:networkSecurityConfig` and the packaged XML using Android build tools. Re-run prebuild clean to verify regeneration. Generated-file inspection and JS export alone do not prove runtime connectivity.

Policy references: [Android network security configuration](https://developer.android.com/privacy-and-security/security-config) documents cleartext `domain-config`, CA-only `debug-overrides`, and base policy. [Android's hostname matcher](https://android.googlesource.com/platform/frameworks/base/+/refs/heads/main/core/java/android/security/net/config/ApplicationConfig.java) uses exact string comparison, supporting the numeric emulator host. [Expo config plugins](https://docs.expo.dev/config-plugins/plugins/) provide the persistent prebuild mechanism. [Expo environment variables](https://docs.expo.dev/guides/environment-variables/) documents public-variable bundling. With a network-security configuration present on the supported Android versions, its policy takes precedence over the generated debug manifest's `usesCleartextTraffic=true`.
