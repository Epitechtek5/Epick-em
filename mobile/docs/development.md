# Development

Install Node.js 24.21.0 (`.node-version`) with your preferred version manager. Use npm and `npm ci` from `mobile/`; do not mix package managers. The Docker image and CI use the same Node version. Node's bundled npm may differ from the local npm 12 used during implementation; the lockfile format is supported by npm 11 and 12.

```sh
cd mobile
npm ci
npm start
```

Scan the QR code with a compatible Expo Go client, or open the app on a configured emulator. SDK 58 client availability can vary by platform; a native development build is the reliable alternative. `npm run android` and `npm run ios` generate a native development build and launch it on a configured emulator/simulator or device. They require the native tools below.

## WSL Ubuntu

Keep the checkout in the Linux filesystem for file watcher and installation performance. Run Node and npm in WSL. A physical Android device must be able to reach Metro on port 8081 over the local network. WSL networking and Windows firewall rules may require forwarding; use a network configuration appropriate to your machine. Avoid exposing Metro to untrusted networks.

An Android emulator may run on Windows while Metro runs in WSL. Configure ADB connectivity explicitly; do not assume Windows and Linux share ADB devices. Alternatively, build and run Android on a native Linux environment with Android SDK tooling. iOS compilation and simulators require macOS.

### Signed Git commits

Keep Git commit signing enabled and use the configured personal signing key. In an interactive WSL terminal, unlock the key and prime the agent cache:

```sh
export GPG_TTY="$(tty)"
gpg-connect-agent updatestartuptty /bye
printf 'Epickem commit signing cache check\n' | gpg --clearsign >/dev/null
```

The local GPG agent caches the unlocked key for at most eight hours. Codex can then create signed commits without an interactive TTY until that bounded cache expires. The shell profiles set `GPG_TTY` only when a terminal is available. After the cache expires, repeat the unlock procedure in an interactive terminal and retry the commit. Never store or pass the key passphrase through Git, shell arguments, environment variables or files.

## macOS

Install Xcode and its command line tools for iOS, accept the Xcode license and install a simulator runtime. SDK 58 requires Xcode 26.4 or newer. Install CocoaPods 1.17.0 (`gem install cocoapods -v 1.17.0 --user-install`) before using `npm run build:ios:simulator`. Android needs Android Studio or command line SDK tools, the generated project's SDK versions, and a compatible JDK (CI uses 17).

## Working conventions

Registration sends the current interface language (`fr`, `en`, `es`) to the backend.
The backend persists it before sending welcome and verification emails, then uses
account settings for subsequent account emails. Resend aliases are documented in
the repository's `emails/README.md`.

Run `npm run validate` before submitting changes. Use `npm run lint:fix` and `npm run format` for automatic fixes. No credentials belong in application source or `EXPO_PUBLIC_*` variables; those values are public in the application bundle.

Install dependencies using `npx expo install <package>` (add `--dev` for tooling). Read the SDK 58 docs first, then run `npx expo install --check` and `npx expo-doctor`. Review security implications and lockfile changes. Generated `android/`, `ios/`, bundles and native artifacts are ignored.

## Mobile predictions and Pick’em

The tournament details screen opens its configured phase bracket predictions and Pick’em.
The match details screen keeps the individual winner, optional exact score and FFA entry
points. Render the optional participant image with the same emblem as the agenda. A missing
or failed image falls back to the participant emblem while the name remains visible and
the action retains its accessible label.

Use the authenticated services in `src/features/predictions/`. Use the server’s eligibility,
scoring and deadline instead of inferring them from display copy. Submit a complete phase
with one write. Recompute downstream choices when an earlier pick changes, and keep the last
saved server state available separately from the editor. For Pick’em, a saved number or
boolean arrives in `answer.value`, while the write uses `count` or `yes`. Zero and false
are valid. Show the authoritative award and cancellation reason on refresh after results
and corrections. See the [API contracts](../../docs/pickem.md) and
[Android verification scenario](testing.md#mobile-predictions-and-pickem-238).

## API and Fast Refresh

Keep exactly one local `.env`, at the repository root (copy the root `.env.example` if needed). For the Windows Android emulator:

```dotenv
EXPO_PUBLIC_API_URL=http://10.0.2.2:8080
```

`app.config.js` and Metro load only `EXPO_PUBLIC_API_URL`, the public `EXPO_PUBLIC_EAS_PROJECT_ID`, and the non-secret `PUBLIC_URL`, without overriding shell/CI values. Docker credentials are never copied into Expo config or the client. CI and Jest skip the personal root file. Do not create `mobile/.env*`. Expo statically inlines public values; changing them requires restarting Metro with `npm start -- --clear` and rebuilding when native configuration is affected.

```sh
# From mobile/, with backend Compose services running on port 8080:
npm run android   # initial debug native compile/install; starts Metro
# On later sessions, keep the installed debug app and run:
npm start
```

UI and TypeScript edits use Metro/Fast Refresh. Recompile after native dependency, config plugin, permissions, SDK or native configuration changes. For an existing generated project, apply config changes first with `npx expo prebuild --clean --platform android --no-install`, then `npm run android`. This regenerates disposable native directories. This change needs that initial regeneration/reinstall. Expo Go does not use this project's native plugin; test the installed debug app or demo APK when checking transport policy.

For WSL with a Windows emulator, install the SDK-compatible Expo Go client once with `npm run expo-go:install:windows`. Then `npm start` advertises `exp://127.0.0.1:8081`, discovers the Windows SDK `adb.exe`, configures `adb reverse tcp:8081 tcp:8081`, and opens the URL in the running emulator. Windows must be able to reach WSL Metro at `http://localhost:8081/status` (WSL localhost forwarding or mirrored networking and firewall configuration may be needed). Set `WINDOWS_ADB` to the full `adb.exe` path only when the SDK is installed outside the standard Windows user directory. The reverse maps emulator localhost to Windows, and Windows forwards to WSL. If no emulator is running, start it before Metro and open `exp://127.0.0.1:8081` manually. Never mix independent ADB servers unknowingly.

If Windows ADB is available as `adb.exe` on your WSL PATH but Expo cannot discover it, use this documented fallback after configuring the Linux Android SDK:

```sh
npx expo prebuild --platform android --no-install
(cd android && ./gradlew assembleDebug -Pandroid.cmakeVersion=3.30.5)
adb.exe install -r android/app/build/outputs/apk/debug/app-debug.apk
adb.exe reverse tcp:8081 tcp:8081
npm start -- --localhost
```

Open the installed app manually and set its development server to `localhost:8081` if needed. Use the installed Windows SDK's full `adb.exe` path if it is not on PATH. The native compile is needed initially; subsequent source edits only need Metro.

`10.0.2.2` maps to the emulator host (Windows), not a physical device or WSL directly. Windows `http://localhost:8080` must reach the Docker backend, as it does in the reported setup. Physical-device testing uses an accessible HTTPS API URL. The debug policy intentionally allows only emulator/loopback HTTP, so use ADB reverse for Metro rather than a cleartext LAN address.

For an iOS simulator, use the existing root configuration with `EXPO_PUBLIC_API_URL=http://localhost:8080` when the backend runs on the same Mac. For an Android emulator, use `http://10.0.2.2:8080`. Restart Metro after changing this value. The existing release transport policy requires HTTPS; use an accessible HTTPS backend when testing a Release APK. Do not add another environment file or weaken the transport policy for account credentials.

## Google sign-in on the Android emulator

Use the Compose web service and a Google OAuth client of type **Web application**. Register `http://localhost:3000/auth/google/callback` as an authorized redirect URI for that client. Set the same `GOOGLE_REDIRECT_URI` and both Google client credentials in the root `.env`. If you change the web port, update the URI in both places and use that port in the ADB command.

```sh
docker compose up -d --build web
docker compose up -d --no-deps api-public
adb reverse tcp:3000 tcp:3000
```

Use the `demo-emulator` APK or an Android Debug build connected to `http://10.0.2.2:8080`. Choose **Continue with Google** and finish in Chrome. A browser supporting Android Auth Tab returns to Epick’em automatically. Older browsers show **Open Epick’em** on the local callback page. The app validates and consumes the pending OAuth state before exchanging the code. Outside local Android emulator builds, Google sign-in uses an HTTPS application link.

## Language and appearance preferences

Profile → Account and settings provides Account, Appearance, Language, Notifications and Session sections. Theme and language selections apply without restarting, synchronize with the backend, and remain cached under an account-scoped key. The first language comes from the device (`fr` and `es` are supported; other languages use English), while the initial theme follows the system. To change copy, edit the matching keys in all three bundled files under `src/i18n/locales/`; do not add language conditionals to screens or translate backend role values.

Expo Localization is a native dependency and config plugin. Rebuild the native app after installing these changes; Fast Refresh alone cannot install the native module. The existing API URL configuration, backend connectivity and release build commands are unchanged.

## Push notifications

Use [signed device builds](builds.md#optional-eas-and-store-distribution) for delivery tests. Both platforms use `com.epickem.mobile`. The app skips token enrollment on emulators and simulators. The public project ID in `eas.json` links the build to the team. Local demo builds can supply `EXPO_PUBLIC_EAS_PROJECT_ID` separately.

1. Register the Android package in Firebase. Store its client `google-services.json` as the secret **file** variable `GOOGLE_SERVICES_JSON` in the EAS production environment. Expo supplies the path on the Android worker. Configure the matching [FCM v1 service account](https://docs.expo.dev/push-notifications/fcm-credentials/) in EAS Credentials separately. Never bundle the service account.
2. Enable Push Notifications on the Apple App ID. Configure the APNs key, distribution certificate and provisioning profile in EAS Credentials. Check the signed app has the production APNs entitlement. Rebuild after changing native configuration.
3. The deployment owner adds `EXPO_ACCESS_TOKEN` to the existing `epickem-secrets` Secret in namespace `epickem` through the team's secret manager. Keep it out of mobile builds, logs and Helm values. Allow outbound HTTPS to `exp.host` and `api.resend.com`. Production Helm values enable push on `api-public` only. Restart both replicas after adding or rotating the secret. Verify authenticated delivery before requiring tokens in Expo's organization-wide push security settings. A missing key allows startup but protected delivery will fail. To disable sends, set `apiPublic.pushEnabled=false` and roll out again.
4. Follow the [device acceptance checklist](testing.md#production-push-delivery). Record actual results without credentials or personal data.

## Password reset links

The backend sends `PUBLIC_URL/reset-password?token=...`. The same HTTPS origin must serve the web fallback and the platform association files. Production builds require an HTTPS `PUBLIC_URL` without a path or trailing slash. Expo config registers `/reset-password` as an Android App Link and iOS Universal Link for that host; changing the host requires rebuilding the native applications.

The web server for the configured host must expose both files without redirects and with an appropriate JSON content type:

- `/.well-known/assetlinks.json` must authorize package `com.epickem.mobile` with relation `delegate_permission/common.handle_all_urls` and the SHA-256 fingerprint of every certificate that signs an installed production build. Use the Play Console App Integrity certificate for Play App Signing, or obtain the fingerprint from the actual keystore with `keytool -list -v`. A debug fingerprint does not verify a release application.
- `/.well-known/apple-app-site-association` must authorize `<APPLE_TEAM_ID>.com.epickem.mobile` for the `/reset-password` path under the `applinks` service. Replace the placeholder with the Apple team that signs the application. The file has no `.json` suffix.

Minimal payload shapes are:

```json
[
  {
    "relation": ["delegate_permission/common.handle_all_urls"],
    "target": {
      "namespace": "android_app",
      "package_name": "com.epickem.mobile",
      "sha256_cert_fingerprints": ["<RELEASE_SHA256>"]
    }
  }
]
```

```json
{
  "applinks": {
    "details": [
      {
        "appIDs": ["<APPLE_TEAM_ID>.com.epickem.mobile"],
        "components": [
          { "/": "/reset-password", "comment": "Password reset links" },
          { "/": "/verify-email", "comment": "Email verification links" }
        ]
      }
    ]
  }
}
```

Verify these files from the public internet, then test a signed installed build with the application both closed and already open. Expo Router delivers the initial and subsequent URLs to the same public route. The application never logs or persists the query token; submitting a successful reset clears any local session.

For controlled Android development, a development build can exercise routing with the custom scheme:

```sh
adb shell am start -W -a android.intent.action.VIEW -d 'epickem://reset-password?token=TEST_TOKEN' com.epickem.mobile
```

This checks route handling only. To test HTTPS verification, use a test HTTPS domain with a real `assetlinks.json` containing the installed build certificate, rebuild with that domain as `PUBLIC_URL`, and invoke `adb shell am start -W -a android.intent.action.VIEW -d 'https://test.example/reset-password?token=TEST_TOKEN'`. A custom-scheme success is not evidence that production App Links or Universal Links are verified. Never use a real reset token in shell history or test logs.

`RESEND_API_KEY`, `MAIL_FROM`, and `PUBLIC_URL` remain backend configuration. The mobile application contains no Resend credential or SDK. The backend generates inline HTML and plain-text bodies; no Resend-hosted template is selected. In local development without Resend, verify the reset lifecycle through backend tests or a controlled test mailer rather than exposing reset tokens through user-facing API responses.

## Account email verification

Publish both hosted templates in Resend using the verified sender `Epick'em <no-reply@epickem.eu>`. Keep the existing password reset template and its public web origin. Set `PUBLIC_URL` to the existing web origin (for example `http://localhost:5173` when the reset page is served there).

| Template alias               | String variable    | Subject and content                                                                                                                                                                                                                        |
| ---------------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `email-address-confirmation` | `VERIFICATION_URL` | **Confirmez votre adresse e-mail Epick'em**. Confirm the address for the newly created account or requested address change within 15 minutes. Ignore the message if you did not initiate the request. Use the variable as the link target. |
| `welcome-account`            | `USERNAME`         | **Bienvenue sur Epick'em !** Welcome the named player and describe Epick'em as a place to predict tournament results. Omit credentials, links with tokens and any claim that verification has succeeded.                                   |

The API accepts alias overrides through `RESEND_EMAIL_VERIFICATION_TEMPLATE` and `RESEND_WELCOME_TEMPLATE`. The server alone receives `RESEND_API_KEY`. Registration commits the account and verification hash together, then dispatches the two messages in the background. Each successful insert schedules one welcome attempt. If delivery fails or the process exits after commit, the account remains unverified. Public resend stages a replacement. The previous link remains usable until the provider accepts the new message and the store activates its token. Welcome delivery is best effort with no automatic retry.

Public resend returns 204 for any syntactically valid address. The database enforces a 60-second cooldown and five issuances per account or address per hour. Registration, enrollment and resend share a limit of 30 requests per hour per direct network peer. Instances behind the same proxy share its allowance. The API ignores forwarded IP headers. Configure trusted ingress limits for larger deployments.

Verification and password reset share `PUBLIC_URL`. The verification email opens `/verify-email?token=...`. The browser offers confirmation and a link to the installed app. Verified HTTPS links can open the native screen directly after rebuilding the app with the public host and deploying the platform association files. A localhost URL works only on the device hosting the web service. Disable click tracking for transactional links.

## Invitation links

Rebuild native applications with the same HTTPS `PUBLIC_URL` as the backend and web application. Android intent filters include `/invite/` and `/invitations/`. Extend the existing Apple association file's paths with `/invite/*` and `/invitations/*` (retain password reset and verification). Android's existing assetlinks relation covers these paths when the installed build's signing certificate matches. Association files must be deployed on that public host; repository configuration alone cannot verify a production domain.

For route smoke tests, use non-secret fixtures such as `epickem://invitations/22222222-2222-4222-8222-222222222222`. Check cold launch, foreground and background taps, guest login/registration, expired and revoked links, account switching during a delayed request, and the native share sheet. Repeat with a real test invitation on a test HTTPS domain with valid association files, then check the same URL in a browser without the app. iOS native validation requires macOS/Xcode; a JavaScript export is not a native build or runtime test.

For remote delivery on Android, follow the [push setup](#push-notifications). In-app activity can refresh on resume even when remote delivery is unavailable.
