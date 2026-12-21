# Testing and quality checks

```sh
npm run lint
npm run lint:fix
npm run format
npm run format:check
npm run typecheck
npm test -- --watch=false
npm run test:coverage
npm run test:watch
npm run config:check
npm run build
npm run validate
```

ESLint uses the SDK 58 Expo flat configuration across source, tests and tooling. Warnings fail validation. Prettier uses single quotes, trailing commas and LF endings for consistent results across WSL and macOS. Generated directories, binary assets, the lockfile and machine-generated audit evidence are excluded from formatting.

TypeScript extends Expo's configuration with strict checking and the `@/` source alias. Jest 30 and `jest-expo` 58 mock native modules without a simulator. React Native Testing Library 14 uses async rendering. Tests run serially for predictable resource use and never call external services.

The starter screen test checks its accessible heading and development-state message. The tooling regression test exercises YAML coverage configuration loading to validate the scoped security override. CI requires at least 95% line coverage across application JavaScript and TypeScript in `src/`, including files that no test imports. The denominator excludes TypeScript declarations and the generated API client. Run `npm run test:coverage` to reproduce the check. Reports are written to `coverage/lcov.info` and `coverage/coverage-summary.json`. Keep behavior-focused tests outside `src/app/`.

`npm run build` exports both native JavaScript bundles and assets. This catches bundler resolution problems but does not validate Gradle, CocoaPods, Xcode or application installation. Native build results must be reported separately.

Run `npm audit --audit-level=moderate` and `npm audit --omit=dev --audit-level=moderate` separately from the offline quality suite. Both remain strict CI checks. See [security](security.md) for current blockers.

Reference: [Expo unit testing](https://docs.expo.dev/develop/unit-testing/).

## CI/CD review fixtures

The optional repository workflow checks require Python 3.11+, PyYAML and `jq` available on PATH, separately from the application's npm dependencies:

```sh
python3 docs/evidence/verify-ci-workflows.py
```

Run from a full repository checkout. The helper executes the real `ci-ok` Bash body with synthetic inputs and the release-upload body with mocked Git/GitHub commands. It also checks tool versions, package wiring and preserved workflow definitions against the recorded review baseline. No real native artifact or release upload occurs. It writes results to `docs/evidence/ci-review-checks.json`. It does not replace actionlint or an actual GitHub Actions run.

## Authentication and account verification

Run the complete required suite from `mobile/`:

```sh
npm ci
npm run lint
npm run format:check
npm run typecheck
npm test -- --watch=false
npm run test:coverage
npx expo install --check
node scripts/audit-security.mjs
npm run build
git diff --check
```

Session tests mock fetch and SecureStore to verify login contracts, restoration, rotation, concurrent requests, bounded retries, refresh failures, logout and late refresh cancellation. Account API tests cover UUID routes, pagination, partial updates, status errors and 204 deletion. Navigation tests mount Expo Router layouts and tabs to catch nested navigator regressions, restoration guards and forbidden administrative deep links. These tests do not establish real backend or device interoperability.

With a configured emulator, build `npm run build:apk`, install `binaries/epickem.apk` with ADB and use a reachable HTTPS backend according to the existing release network policy. Register a new account, confirm the inbox link, sign in with invalid then valid credentials, restart the app, edit username/password, browse pages/details, and confirm/cancel account deletion. Verify user/watcher cannot open administrative routes and a real backend administrator can edit/delete accounts and safely demote/delete itself. Check refresh after backend access expiry, revoked refresh tokens and logout followed by restart. On macOS repeat these flows on an iOS simulator. Report native testing separately from bundle exports and mocked tests; never use fixture accounts in production code.

### Security settings recovery

1. Sign in with an ordinary demo account. Open Profile → Account and settings. Verify the Google and two-factor statuses without starting enrollment.
2. Return to Profile, disconnect the emulator and open Account and settings again. Wait for the request to fail. A connection error must not report an expired sign-in challenge.
3. Reconnect and press Retry once. Both statuses must return and the error and Retry button must disappear. Leave the screen and open it again to check that the result persists.
4. Repeat while changing the system font scale and after restarting the app. The security section must wait for session restoration. The component tests also simulate a late response from an earlier access token.

## Tournament ownership and uploaded pictures

1. Sign in with an ordinary user account. From Tournaments, tap + Create. Select a game, name and preset, then expand mode, visibility, description and rules. In Dates, pick a day, enter local time and confirm. Check invalid dates and cancellation, then set the end, registration deadline and advanced registration and check-in windows. In Participants, switch between solo and team, set starter limits and substitutes, capacity, registration approval, waiting list and a required question. Go back to confirm the previous values and submit. Check the draft, its owner and the picture in the list and details.
2. Edit only the picture. Import a PNG, JPEG or WebP up to 2 MiB. Refresh on the web with the same account, replace it there, and check the result after reopening on Android. Remove the picture and verify the fallback returns.
3. Repeat preset selection and file replacement in Profile → Account → Edit account, at registration, and in Tournaments → Teams on an owned team. Verify the roster emblem. As an administrator, add and reorder game images, save, and reopen the game. Check picker cancellation, oversized files and offline retries. No retry should duplicate the tournament. Check imported start.gg entries separately.
4. Sign in as an unrelated user. Check that the tournament is protected from edits. A watcher cannot create a tournament.

## Advanced tournaments (#148)

Use the local demo seed's `seed_admin@example.test` account to review registration requests, waiting lists, custom responses, check-in, roles, invitations, duplication and templates. The password is defined in the root `seed_demo.py`. Existing demo rules and field labels can be updated without resetting registrations with `python3 seed_demo.py --bootstrap-admin --refresh-demo-labels` from the repository root.

Check the public catalog and match schedules/results while signed out; private tournaments must remain inaccessible. Open elimination brackets and inspect their match cards. After signing in, open `DEMO - Registration management` and verify a single page scroll reaches the form, participant cards and management actions, including with the keyboard open and large text. Custom responses must use the organizer's field labels, and the owner must display a username. Removing someone else uses “Remove”; withdrawing your own registration uses “Withdraw”. Check the confirmation before accepting either action.

Check English, French and Spanish UI labels separately from organizer-authored content: custom field labels and rules are stored content, not automatically translated UI resources. Revoke a tournament role and revisit its step/match screens to verify permissions refresh without signing out. Unit tests and bundle builds do not replace these native device checks.

## Settings, localization and appearance

The preference tests verify immediate System/Light/Dark switching, SecureStore persistence/restoration, French device defaults, unsupported-language fallback, language changes and storage failures. Resource tests compare complete English/French key sets and interpolation variables, and check status-based backend errors. Verification tests cover registration navigation, resend cooldowns, malformed or expired links, successful confirmation and the return to login. Navigation tests mount the real Expo Router stack/tabs, including SVG icons and localized Settings labels; existing authentication, account and permission regressions remain in the suite.

NativeWind classes and SVG elements in Jest are structural checks, not visual device verification. Build a new native client after adding Expo Localization. When a device is available, install the Release APK, check each of the five tab icons in selected and unselected states, switch all appearance modes and toggle the OS appearance while System is selected. Check status/navigation bars, safe areas, headers, forms and cards in both languages, including large text. Restart to verify persistence; sign out and confirm protected deep links return to Login while preferences remain selected. Repeat on an iOS simulator when macOS/Xcode are available.

## UI modernization regressions

The interaction suite covers masked password defaults and visibility toggles, disabled controls, input focus/validation feedback and forwarded callbacks, expandable account editing with retained drafts, and press behavior with reduced motion both at startup and after an accessibility change. Registration tests also assert that both password fields start masked. Existing API, authentication, pagination, permission, logout, theme/language and navigation tests remain mandatory.

Jest uses the installed Reanimated/Worklets resolver and official Reanimated mock through `jest.setup.js`; no native Worklets runtime runs inside Jest. These tests verify interaction behavior and motion policy, not device frame rates or final pixels. Run all standard checks above, then `npm run build:apk` for a Release artifact.

For native visual review, inspect Login, Register/success, Settings with its editor open and closed, Users, user details and administration. Repeat with English/French, both palettes, large system text, keyboard open/closed, and reduced motion enabled/disabled. Verify long usernames/UUIDs, selected radios, disabled controls, error/loading states, pull-to-refresh, pagination and tab safe areas. Compare token files directly to the pre-change baseline; do not change palette values to fix layout or contrast issues. Report simulator/device checks separately from mocked tests and bundle/APK builds.

## Games management

Games API tests cover Bearer headers, UUID routes, pagination, CRUD/204, field/status errors, exact raw JSON/CSV import/export and shared refresh rotation/retry. File tests cover native cancellation, extension/UTF-8/JSON validation, metadata and bounded-read size checks, results, saving/sharing, recipient file lifetime and failed-file cleanup. Screen/navigation tests cover pagination, refresh deduplication, stale responses, details/image fallbacks, form validation, changed-field edits, image reordering/removal, deletion confirmation and non-admin deep links. Translation tests enforce identical English/French keys and interpolation variables.

For real integration, run a backend containing Draft PR #75 and keep the existing API configuration. Android Emulator uses the existing `10.0.2.2` host mapping; iOS Simulator reaches the host via localhost (see development instructions). Sign in with real admin and non-admin accounts. Verify catalog pages and pull-to-refresh, UUID details and image failures, admin create/edit/delete, both raw export formats, native save/share cancellation and file contents, JSON/CSV imports (including >256 KiB, invalid rows and non-empty stats), result counts and catalog refresh. Confirm user/watcher accounts cannot enter administration and receive backend 403 if their role changes. Exercise expired access-token refresh during both file operations. Inspect both themes, both languages, dynamic text, safe areas and Back navigation on native devices. Record actual backend/device results separately from automated tests.

## Statistics management

`stats-api.test.ts` checks paginated and game-specific reads, UUID paths, authenticated create/PATCH/delete, association writes, 204 responses, validation, duplicate and in-use conflicts, raw JSON/CSV imports and exports, 256 KiB limits, `errors.file` details and shared token rotation. `stats-screens.test.tsx` checks game details for user and watcher roles, admin guards, catalog navigation, shared form validation and confirmed association removal. The i18n test verifies matching English/French keys and interpolation variables. Run the complete required suite shown above and build `npm run build:apk`.

For native verification, install the Release APK on a device with a reachable HTTPS backend containing the statistics endpoints. Sign in with real admin, user and watcher accounts. Check game details in both languages/themes; admin catalog paging, create/edit/delete and association changes; JSON/CSV save/share and import, including missing game names, malformed CSV, duplicate keys and the 256 KiB limit. Confirm the import counts, backend file details and refreshed game associations. Revisit game details after an import and test an expired access token during reads and file operations. A build and mocked tests alone do not establish live integration.

## Match games and configurable statistics (#156)

Use an administrator and one ordinary account on a test backend matching this branch. Associate numeric eliminations, a participant selection (champion), a game selection (map), and MVP with one game. Configure their selection values from Game > Manage statistics. Verify renaming a label preserves its key, removing a value requires confirmation, and invalid or blank labels prevent saving.

Create a two-participant tournament with an ongoing stage and a BO3 match. From match details start game 1, select a map, champions and MVP, enter numbers and a winner. Finish must remain disabled while edits are unsaved and after a failed save. Save, then finish with confirmation. Check 1–0 in the series, immutable game details, and that game 2 can now start. Win twice with the same participant: the match must finish at 2–0, expose backend aggregates, and offer no third game. Also check a 1–1 series can play its deciding game, BO1/BO5, free-for-all ranks, and the existing direct-result BO1 flow.

For team tournaments, verify totals and individual player inputs remain separate, only roster members appear in MVP choices, and the saved player statistics and champion labels appear in the finished-game details. Repeat as the ordinary account: details remain readable, but creation, saving, completion, deletion and statistic administration are unavailable, including direct routes. Test offline loading/retry and save errors. Review narrow screens, large text, both themes and FR/EN/ES. Android runtime verification does not establish iOS runtime behavior.

Automated coverage: `match-games.test.ts`, `match-game-screen.test.tsx`, `matches-screens.test.tsx`, and `stats-screens.test.tsx` cover contracts, scopes, options, roster constraints, invalid inputs, permissions, save-before-finish, confirmation, immutable games and existing flows.

## Match operations and advanced brackets (#160)

Automated workflow coverage verifies independent confirmation, server-controlled permissions, same-operation retries after a lost response, per-game drafts and percentage validation. Notification tests cover the exact authenticated workflow route. Backend integration tests cover conflicting reports, free-for-all consensus, private evidence, scheduling overrides, stale correction previews, downstream reset acknowledgement, atomic PostgreSQL writes, forfeit game archives and rejection of imports that would erase an audit trail.

Manual checks use local fixture accounts rather than production data:

1. In a BO3 with two participants, submit two winning games as player A. Confirm the match is still scheduled/ongoing and A cannot confirm their own report. Open it as B, inspect both games and confirm: the official match must finish 2–0.
2. Submit contradictory reports in another match. Verify finalization is blocked, add a PNG/JPEG/PDF to a reasoned dispute, and resolve as an organizer. Ordinary users must not see the decision controls.
3. Schedule a match, call participants, announce a delay and record attendance. Check the displayed local date/time and refreshed history. Confirm a forfeit explicitly; previous games must be retained in the audit.
4. Correct a finished semifinal. Check the identified downstream matches, required replay acknowledgement, rejection of stale previews and the retained old results. Repeat with a completed final.
5. Exercise generated single/double elimination (including reset final), Swiss next rounds, byes, qualification, manual seeds and BO overrides. Check pan/zoom and names/ranks in both themes and FR/EN/ES.
6. Disconnect during a write, retry, and verify only one history entry. Open a notification workflow deep link before and after login. Repeat native file selection/share and cancellation on Android and iOS separately.

A successful export or APK build does not replace these device checks. Record native evidence independently; Android verification does not establish iOS runtime behavior.

### Local runtime verification, 2026-11-17

An Android release APK was installed on the running Pixel emulator against an isolated local API/database. Verified: real account login, authenticated workflow deep link, authoritative corrected standings, old results in history, participant calls, a ten-minute delay with reason, native document selection/upload followed by dispute submission, and organizer result validation with a mandatory reason. Server reads confirmed the recorded actions and evidence association. Web integration separately verified independent BO3 confirmation and a reasoned correction. iOS JavaScript export passed; native iOS execution was not available in this Windows environment. Remote push delivery still requires the separately configured notification infrastructure.

The full mobile suite passed 387 tests; the workflow subset was rerun after the final preview invalidation change. Lint, formatting, TypeScript and Expo compatibility checks passed. The upstream picomatch vulnerability remains unfixed; the audit policy has a narrowly scoped, expiring acceptance documented in `security.md`.

## External tournament discovery and read-only views

Regression coverage also exercises Google callback completion through the real invitation activity provider: transitioning from signed out to signed in must not remount the callback and consume OAuth state twice. Invitation activity remains isolated on account changes and late logout responses are discarded. External import tests cover background acceptance before a blocked provider responds, snapshot publication, failure/recovery, pending-screen polling and an ambiguous client timeout without automatic resubmission. Manually repeat Google sign-in after installing the updated APK; mock coverage does not establish a live provider round trip.

The external API and screen tests cover generic connector discovery, URL resolution, encoded name searches, event selection, import preview and confirmation, existing imports, source metadata, read-only deep links, source capabilities, missing game data, administrator synchronization and deletion. Resource tests verify that temporary failures preserve already loaded source data, while permission failures and resource changes discard it. The API integration tests verify the reader snapshot, absence of administrative diagnostics, provider failure recovery, and writable spectator predictions/Pick'em answers.

Manual checks with an administrator and a configured connector:

1. Open Tournaments → Import external tournament. Search by name or source URL, select an event and a local game, review the preview, then confirm once.
2. Open the imported tournament. Verify its source attribution and last successful synchronization; editing, registration and result-entry actions must be absent. An edit deep link must show the read-only explanation.
3. Open Competition and inspect phases/brackets, entrants/seeds, standings, matches and individual games. Missing source fields must say “Not provided”; local defaults must not be presented as provider data.
4. Synchronize, then simulate a provider failure in a disposable local fixture. Existing results must remain visible with a stale notice. Restore the fixture and synchronize again to clear the notice.
5. Reopen the import URL to check the existing-import link. In External imports, inspect the delete confirmation and cancel unless the tournament is disposable. Repeat access checks with a non-admin account.

Android runtime verification on 2026-11-24 used the real generic JSON-file connector, a dedicated local administrator, and a disposable tournament with two entrants and four games. Import, existing-import detection, canonical results, seeds, standings, missing map data, stale cached results and recovery through manual synchronization were exercised against the running API. The final Release APK also verified read-only step/match screens and the interactive bracket with the source score of 3–1 after adding a group to the disposable fixture. An edit deep link was blocked, and the native delete confirmation was checked and cancelled. No start.gg token was configured, so live start.gg network behavior was not verified. Native iOS execution requires macOS/Xcode and remains a separate check.

Validation passed: 459 mobile tests in 60 suites, lint, TypeScript, formatting, Expo compatibility/configuration, strict dependency audits (zero vulnerabilities), Android/iOS JavaScript exports, and the Android Release APK build. The external API suite passed eleven tests plus its separately enabled PostgreSQL/Redis integration test, now exercising background acceptance and eventual projection. The updated APK preserved the signed-in Google account and opened the existing live start.gg tournament and its phases. A fresh interactive Google login remains a manual verification step.

## Live spectator journey (#250)

Use a signed-in spectator, a second member of the same private group, an organizer, a tournament with a live elimination stage and an open Pick’em question, and a separate imported tournament with scores.

1. Open Tournaments → tournament → Bracket. Select a scheduled match and save a prediction. Open Pick’em, save an answer, and go back. Verify the same match and saved selection are present.
2. Open My rank and Group. Verify both use the same tournament, including group picks. Return to the bracket and leave it open while the organizer reports a result. Check the winner and the next round without reloading. Correct the result and verify the adjusted points in Group.
3. With the app backgrounded, change the result and resume. Repeat with connectivity interrupted and restored. Verify the latest result and selected stage, without a manual refresh.
4. Open an imported competition and change its provider results. Trigger a sync and verify updated matches and standings. With a screen reader focused on a match, check that a score update is announced without moving focus.

## Spectator rankings and rewards (#242)

1. Prepare two spectators with resolved picks, a private group, a third non-member and a season containing the tournament. Invite the spectators through the existing invitation service.
2. On Android, accept the invitation from Profile → Invitations. Compare the personal rank, podium and totals in Global, Tournament, Season and Group. Verify that tied players retain the server rank.
3. From My groups, open a match before and after lock and a closed Pick’em question. Only closed choices should identify members. Check that the non-member cannot open the private standings and that signing out closes authenticated views.
4. Correct a result that changes the leader and breaks a streak. Check the live point delta, the old and new points in My points, and the revoked badge with TalkBack. Repeat with the app backgrounded and verify reconciliation on resume.
5. Confirm leaving the group, return to its previous screen and verify that the standings and named choices have disappeared. The owner cannot leave.

## Mobile predictions and Pick’em (#238)

Use an isolated demo database and the Android development build described in
[Development](development.md#api-and-fast-refresh). Set the app language to French and
select the light theme when comparing against the approved French mockups. Sign in as
`nina_test@example.test` with the local demo password from the
[setup guide](../../docs/demarrage.md#ce-que-contient-la-démo). Use `seed_admin@example.test`
in a separate browser session for organizer actions.

On a new demo or when adding these fixtures to an older complete demo, use the seed script’s
`--prediction-lock-minutes 15` option for the timed rejection check. Specify the current
API URL, the disposable PostgreSQL container and a local manifest path. For example, from
the repository root in Bash:

```sh
python3 seed_demo.py --bootstrap-admin --url http://127.0.0.1:8080 \
  --postgres-container "$(docker compose ps -q postgres)" \
  --output .demo/seed-manifest.json --prediction-lock-minutes 15
```

The default window is 24 hours. An existing complete fixture keeps its original deadline.
The manifest records the open tournament, phase, semifinals, final and question IDs.

1. Open **Tournois → DEMO - Mobile predictions**. Check the tournament card, team logos and
   the **Pronostique le tableau** entry. From **Matchs**, open a semifinal and choose its
   winner and **2–1**. Save, leave, reopen and verify the saved winner and score. Confirm the
   10-point winner award and optional 5-point exact bonus are visible before play.
2. Open the bracket from the tournament. Pick the two semifinal winners. The final choices
   must be those two teams. Pick a finalist, then change the relevant semifinal winner.
   The stale final pick must disappear, the progress must drop to two of three, and
   **Enregistrer le tableau** must be disabled until you choose a new winner. Save the complete
   bracket and reopen it. The individual 2–1 pick must still be present on the match page.
3. In **Pick’em**, answer the tournament winner, phase qualifier and top scorer. Select an
   arena such as **Mirage**, enter **0** for the numeric question, provide three distinct
   ranking entries in order and choose **Non** for the decisive-game question. Reopen to
   verify each saved value, including zero and false. A negative number and an incomplete
   ranking must keep the respective submit buttons unavailable.
4. Save an answer before the short deadline. Leave a second change in progress, wait for
   the server deadline, then submit if the control is still enabled. The server rejects the
   late write, the app refreshes the lock and the saved value remains the first answer. If
   the control has already disabled itself, replay the same authorized request after the
   deadline in the dev API to check the HTTP 409 separately. Repeat for the complete bracket.
   In combined mode an individual match remains editable until its own lock.
5. On the web as the organizer, enter a **2–0** result for the chosen winner of the first
   semifinal, then open the mobile result. A 2–1 prediction earns 10 points at this round.
   Use [the result correction flow](../../docs/match-workflow-integration.md) to correct the
   same winner’s score to **2–1**, review the downstream impact and confirm. Reopen or refresh
   the match prediction and check the new 15-point award. The phase bracket still awards
   10 points for the semifinal winner. Verify standings update without adding the old award
   a second time.
6. Open **DEMO - Pick’em cancelled** as Nina. Its numeric question shows the previously
   saved zero, cancellation reason and zero awarded points after resolution. For imported
   data, use the [local JSON connector fixture](../../docs/connecteurs.md#6-lessayer).
   Import the active event, create a **completed matches** question with a future close
   date, and verify in the mobile tournament that the numeric input works. In the web
   configuration, map and game-stat questions should be unavailable for that source.
7. Enable **TalkBack** in Android accessibility settings. Repeat the score, bracket and
   Pick’em actions. Navigate by swiping and activate with a double tap. Expect names,
   selected state, ranking position, score options, deadline and errors to be announced.
   Verify the primary actions remain visible and reachable at larger font sizes. Record
   the device, backend revision, tested locale and which steps completed.

## Native simulator walkthrough (#258)

Use the [Android demo build](builds.md) with the emulator profile and
`EXPO_PUBLIC_API_URL=http://10.0.2.2:8080`. Keep both APIs, PostgreSQL and Redis on
the same isolated stack as [the simulator](../../docs/simulateur.md). The disposable
standalone load script removes its database on exit. Use the existing-stack command
below for the resume check.

1. Start with the fresh Nina fixture above. For this run, save **only** Alpha 2–1
   over Delta in the first semifinal and Alpha as the tournament winner in **Pick’em**.
   Follow the match, reopen it before lock and leave the match visible. Have the
   organizer finish both semifinals (Alpha and Bravo win 2–1), then the final
   (Alpha wins 2–1) and the tournament. The mobile match should update in place.
2. Check the match award (10 + 5), the resolved winner question (+10), then
   **Mon rang** (25 points). The position depends on the other spectators.
   Open the bell and follow a points notification to its history.
3. Check **FFA demo → Mon rang** against the [web runbook](../../docs/demonstration-web.md)
   and open both imported tournaments’ **Pick’em** results. With seed 42 the top
   FFA totals are 85, 82 and 80. The winner answers are MACKA | Beefy and ChuChu.
4. Sign out. In `backend/`, with `DATABASE_URL` set to the same disposable database,
   run this once per fresh stack. The simulator writes the load picks itself.

   ```sh
   cargo run --release -p simulator -- --target http://127.0.0.1:8080 --scenario load --seed 42 --tag rang --spectators 2000 --concurrency 64
   ```

   Sign in as `rang.s1.zorqui68@example.test` with the simulator password from the
   web runbook as soon as the account exists. Open **Charge rang → Mon rang**.
   For a timed capture, prepare the credentials before launching and open
   `epickem://tournaments/<tournament-id>/leaderboard` when the tournament appears.
   Record the first frame showing the personal rank against the match's
   `ended_at` on a synchronized clock. Turn airplane mode on, background the app,
   restore connectivity and resume. Check rank 1 (tied), 10 points and a single
   0 → 10 entry in **Activité → +10 pts**.

Local run on 2026-12-21, 97b1e24 plus local audit fixes, Pixel 9 Pro emulator
(Android 17, x86_64). Nina saw the 2–1 result in the foreground and ranked second
with 25 points. Under load the API reported 503 ms. The last loading capture
started at +2.36 s and the first visible rank capture spanned +2.81 to +3.09 s.
This includes screen navigation and sampling. Rank and points survived resume.

## Mobile query budgets

Use an authenticated development build and the Network tab in React Native DevTools. Filter on the local API, clear the trace, open the agenda and tournament catalog, then return to the same agenda page within 30 seconds. Count GET requests by path and query. The return should add zero agenda, invitation or profile GETs in the absence of an event. Opening a new filter or cursor fetches its own page. Pull to refresh must fetch current data. Do not retain traces containing authorization headers or personal data.

A normal catalog page includes game and provider labels in one GET. The My tournaments filter applies current solo and team registrations on the server. A match with empty statistics needs one context GET for scores, stage, group, opponents and numbering. Source attribution, authorization and spectator predictions are separate resources. Opening the bracket and editing matches still load the full stage. Older servers support the legacy detailed-match and registration flows.

Read results stay in session memory, capped at 192 completed entries. Expiry is 30 seconds for ordinary pages, 15 seconds for match detail, one minute for the profile and invitation lists, and ten minutes for game/stat/user references. Check the same match from two screens, change its score from an authorized account, and return to the agenda. A matching live event or successful write invalidates the affected data. A foreground socket shares active topics, reconnects with backoff and falls back to 15-second refreshes during interruptions. Invitation push notifications refresh immediately in the foreground; the foreground reconciliation interval is one minute. After signing out, the next account must issue its own GET and must never display previous private results.

For a cold start with saved credentials, delay the API response beyond eight seconds. Protected content must stay hidden, help must open and the retry action must preserve the session. Restore connectivity and retry. Expect one successful `/me` read even if the app comes to the foreground during the attempt. A confirmed rejected refresh token or unavailable account must clear SecureStore and return to sign-in.

For a connected match prediction, clear the trace, save once and wait for its WebSocket notification. The expected trace is one PUT and one pair of GETs (personal prediction and aggregate), including when the notification arrives before the PUT response. A disconnected subscription reads immediately; a missing notification triggers reconciliation after 1.5 seconds. Later events, including another spectator's write, still refresh the panel.

The Jest suites `query-cache`, `session-client`, `match-context`, `predictions-screens` and `tournament-catalog-and-scoring` verify request counts, concurrency, refresh, authorization changes, scoped live updates, and catalog attribution.

## Spectator activity and tournament discovery (#254)

Use two signed-in test accounts in turn, a visible solo tournament with a scheduled duel and a team tournament accepting registrations. Enable at least one channel for each spectator category on the server. Deny notification permission on the device for the first pass.

1. Open Tournaments, search by title and game, filter by status and switch between all and personal registrations. Check the featured tournament, the compact cards and read-only source attribution.
2. Open a tournament, expand dates, rules and stages, then check the bracket, Pick’em, rank and group shortcuts. Open Participants, search and expand a player. On the team tournament, compare the registered count with capacity, filter pending and waitlisted teams and expand the roster. Register an eligible owned team, then cancel withdrawal at the confirmation prompt.
3. Follow a scheduled match, reopen it to check persistence, unfollow and follow again. Leave it unanswered. Inside the server reminder window, wait for the worker and foreground reconciliation. Open Activity from the bell. The reminder appears once, including without push permission. Tap Predict to open that match and decrement the unread count once.
4. Have the organizer finish a followed match and resolve a correct prediction. Open the result and the points alert separately. Confirm the exact match, highlighted history entry and points change, including negative corrections. Check a Pick’em reminder and a cancelled question with its reason.
5. Keep a pending invitation while marking alerts read. The invitation must remain counted. Resume after a remote read, retry offline, sign out and change accounts. Verify the badge and content belong to the active account only.
6. On a signed physical build with delivery configured (#212), repeat taps in the foreground, after backgrounding and after terminating the app. Expect one navigation after session restoration. Confirm launcher badge support on the device. Expo Go does not validate remote delivery.

## Production push delivery

Record the build SHA, OS, device, launcher, app state, event, expected and actual destination, delivery time and result for each run in issue #212. Leave untested cases pending. Never attach push tokens, keys, private payloads or invitation URLs.

- Use two authorized test accounts and a private test tournament. On a fresh install enable a push preference. Check denial, then grant permission in system settings and reopen the app. Confirm registration through a successful POST to `/me/push-tokens`. Check cleanup via DELETE after disabling all push preferences and again at logout after re-enrollment. Switch accounts and confirm the old account receives no further alerts on this device.
- Repeat on Android and iOS in foreground, background and after a normal cold start. Send an invitation from A to B and accept it as B. Check both recipients. Call, reschedule and correct a match. For every notification check language, preference filtering, duplicate delivery, tap destination and authentication after logout. Check the corresponding email in the test inbox, including links. Repeat with email disabled.
- Inspect the badge before opening a notification, after opening it and after reading activity. Record the observed dot or number and whether the launcher supports badges. The app updates the invitation count while active and on resume. The backend does not send an absolute badge number for a terminated app. An in-app refresh alone does not establish remote delivery.
