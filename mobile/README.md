# Epick’em mobile

Expo SDK 58 / React Native 0.88 application using TypeScript 6 and Expo Router, with backend authentication, account management, English/French/Spanish screens, synchronized settings and native push notifications.

Use Node.js **24.21.0** and npm (the committed lockfile is authoritative):

```sh
npm ci
npm start
```

Use a compatible Expo Go client for a quick preview, or generate a native development build. See the platform prerequisites before running build scripts.

- [Architecture](docs/architecture.md)
- [Development on WSL Ubuntu and macOS](docs/development.md)
- [Testing and code quality](docs/testing.md)
- [Docker](docs/docker.md)
- [Android and iOS builds](docs/builds.md)
- [CI/CD and release assets](docs/ci-cd.md)
- [Dependency security and audit history](docs/security.md)

```sh
npm run validate
npm audit --audit-level=moderate
npm audit --omit=dev --audit-level=moderate
```

Run `node scripts/audit-security.mjs` to apply the CI audit policy to both dependency trees. `npm run build` exports JavaScript bundles; native artifacts require the platform build scripts.

## Finding a match

**Home** opens your current or next scheduled match in one tap. **Matches** opens the day’s agenda. Tap the month to jump to a date or select **All dates** to include unscheduled fixtures. Match cards open the score, games and activity for the selected match. **Tournaments → a tournament → Bracket** opens its elimination stages, with zoom and an accessible match list. **Profile → Account and settings** contains account and security controls.

New accounts can follow a guided visit after authentication. **Profile → Help centre** reopens the searchable offline guide and offers **Replay the tour**. See the [player guide](../docs/utilisation/joueur.md) and [spectator guide](../docs/utilisation/spectateur.md) for the full navigation.

## External tournament discovery and consultation

Administrators can use **Tournaments → Import external** to resolve a tournament URL or search a configured connector by name. Select 1–20 source events and a local game, review the available event metadata, then confirm the import. Existing imports are opened rather than duplicated. **External imports** lists synchronization freshness and provides manual synchronization and confirmed removal; removal also deletes the imported tournament's local predictions and Pick'em answers.

Confirmation requests `POST /external-tournaments?background=true`. The server returns `202` once the import is registered, then retrieves participants and results in the background. The tournament shows an import-in-progress message and checks every five seconds until the first snapshot is available; it is safe to leave the screen. Provider failures remain registered for retry. An import request without a response is bounded to 45 seconds and directs the user to check External imports before trying again, since the server may have accepted it.

Imported tournaments display their original source, a safe HTTP(S) link when available, and the last successful synchronization time. Competition writes and direct editor links are blocked, including for administrators. Existing phases and bracket views remain available; **Competition** shows canonical event phases, participants/seeds, standings, scores, games, stages and characters according to observed backend capabilities. Missing values remain explicitly unavailable. Imported entrant names do not require local user accounts. Source scores are displayed separately from local scoring points.

The authenticated source endpoint accepts `?details=true` to include the canonical snapshot and observed capabilities. It excludes administrative error diagnostics. The app refreshes source metadata on focus and every 30 seconds while the screen is focused; a changed synchronization timestamp refreshes the affected screen. Previously loaded data remains in memory during temporary read failures for the same account and resource. Match details show the last update, keep the score and saved predictions visible, and disable changes until a successful read. Retry checks the connection immediately. Changes made offline are never queued. Authentication, authorization and resource removal failures discard affected data. This does not provide persistent offline storage or allow browsing never-loaded screens offline.

The client calls the generic backend connector API. Provider credentials, synchronization and result recalculation stay on the server. A projected match can open its prediction panel from the imported competition.

## Spectator predictions and Pick’em

Open **Match predictions** on a match card or use the prediction panel in match details. Pick the duel winner or tap FFA participants in finishing order. A recorded best-of-three or best-of-five format also offers an optional exact score. The countdown displays the scheduled start. The API controls the lock, distribution and awarded points.

**Picks → Open** lists matches accepting predictions. **Picks → History** groups saved entries by tournament and filters them by status. A tournament’s **Pick’em** displays its questions, answers and official results. **Prediction leaderboard** ranks spectators in that tournament. **Global leaderboard** combines points across tournaments. Both rankings update through the authenticated WebSocket and support focus refresh and pull-to-refresh. Imported competitions use the same spectator API.

## Tournament import previews

Administrators select a JSON or CSV file, review the backend-generated preview, and explicitly confirm before any data is imported. Destructive replacements/deletions require a separate acknowledgement. Resource counts, server-planned seeding, group placement, match results and progression are expandable and paginated for large files. The mobile client never calculates scoring or qualifications.

The flow uses `POST /tournaments/import/preview?format=json|csv`, then `POST /tournaments/import/apply` with only `preview_id` and `confirm_destructive`. Stale or expired previews require another analysis and review. A network/server failure during confirmation is treated as an unknown outcome: the app does not replay the request and directs the administrator to check the tournaments. Repeated taps are locked; changing accounts or leaving the screen invalidates pending requests. Returning to the tournament catalog reloads it through its existing focus-based loader.

All application labels, accessibility labels and recovery messages are available in English and French. Free-text backend validation diagnostics are preserved in their original language and labelled as server-provided details. Detailed placements/results require the additive `tournaments[].steps` preview field; older servers retain resource summaries with an explicit detail-unavailable message.

Only tournament imports currently expose a backend preview API. Game, statistics and team imports retain their existing contracts. Native export, saving and sharing remain available. The backend preview plans the newer bracket/result models (series games, slots, stage rules) with the same authoritative engines as live results.

## Google sign-in and two-factor authentication

Login and registration support Google through the system authentication browser. The backend owns the Authorization Code + PKCE exchange and validates the Google identity. The mobile app stores pending state, expiry, callback URL and linking account ID in SecureStore. It validates the complete callback origin/path and state before consuming the flow once. It never stores Google tokens. Application tokens are stored only after the backend finishes authentication, including any TOTP/recovery-code challenge. Explicit cancellation, a new attempt or an account switch invalidates pending authorization.

Configure `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` and `TOTP_ENCRYPTION_KEY` on the backend, never in public Expo variables. Register `https://<your-domain>/auth/google/callback` on the Google Web OAuth client and set `GOOGLE_REDIRECT_URI` to that exact URL. Build with `PUBLIC_URL=https://<your-domain>` so Android App Links and iOS Associated Domains claim that host. The app checks for that exact URL before opening Google. Publish the Android `/.well-known/assetlinks.json` with the installed build's signing certificate fingerprint and the iOS `/.well-known/apple-app-site-association` with the actual team/bundle identifiers and `/auth/google/callback` path. Use a native build for Google sign-in. iOS HTTPS authentication callbacks require iOS 17.4 or later.

For an Android emulator with the `demo-emulator` profile or a compatible native debug build, the local Google Web OAuth client can use `http://localhost:3000/auth/google/callback`. Run the Compose web service and forward its port with `adb reverse tcp:3000 tcp:3000`. See [Google sign-in on the Android emulator](docs/development.md#google-sign-in-on-the-android-emulator).

**Profile → Account and settings** contains a Security section for Google linking/unlinking, manual TOTP enrollment, disabling 2FA and replacing recovery codes. Copy the setup key into an authenticator and verify its first code before 2FA becomes active. Recovery codes are displayed once in a dedicated modal with an accessible clipboard action and are never persisted by the app. Setup keys and recovery codes are hidden on screen blur or app backgrounding. Android clipboard copies use the sensitive-content flag; users should save the codes securely and clear their clipboard afterwards.

Security changes require a valid authenticated session and an existing second factor where enabled; there is no additional authentication-age limit. Unlinking, disabling and replacing recovery codes revoke refresh tokens on the backend and require signing in again. Google-only users must first set a password through the existing recovery flow before unlinking Google. Invalid verification codes do not trigger session refresh/replay. Expired challenges, rate limits and account conflicts use localized messages (English, French and Spanish).

Automated coverage includes session/token gating, TOTP and recovery authentication, expired challenges, invalid management codes, logout races, callback origin/state validation, cancellation, cold starts, replay prevention, cross-account linking and enrollment/recovery-code UI. Real Google verification requires configured OAuth credentials and the matching return path for the build; iOS runtime verification requires an Apple simulator/device.

Expo Router handles HTTPS Google App Links on Android. The authorization stays pending for up to ten minutes so the app can accept the link if Android reports browser dismissal first. The same callback screen handles a cold link after session restoration. Linking checks the current account's security status: accounts with 2FA require a non-empty authenticator/recovery code, while accounts without 2FA link automatically and see an enrollment reminder in Settings. Google identities cannot be transferred between accounts by linking; choose the intended Google account in the provider's account selector.
