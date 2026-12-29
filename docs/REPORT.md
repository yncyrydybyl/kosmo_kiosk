# Kosmo Kiosk: report (v0.1, cabinet step)

Date: 2026-12-28. Game repo HEAD when this report was written: `a26641143c5a4a279186a19d1582d1e1171f9d7e`
(the `bundle.rev` pinned in both cabinet manifests).

## 1. What the game is

Kosmo Kiosk (DE: Kosmo-Kiosk) is an original, ongoing room game for 1 to 8 players (families, friend groups,
kids 10+), in English and German ("du"). Everyone runs a tiny all-night corner shop on a pocket planet.
Every few hours a swarm of hungry, fluffy **Nomlings** drifts towards one kiosk. Full shelves and ready
scooters serve them, and some become regulars. Nobody fights: defence means having stock. The room is one co-op,
**The Late Shift** (DE: Die Spätschicht). Together it builds the Galaxy's Biggest Vending Machine before the
**Grand Glutton** arrives on day 21. The co-op verbs are rush help (send scooters to a friend's kiosk),
gifts, and Big Orders to far moons. Players come back for 2 to 5 minutes at a time over days.

- Art: PixiJS v8 + canvas, drawn in code. Sound: WebAudio, rendered in code. Fonts: bundled with `@fontsource`.
  The game talks to nothing but the Matrix widget API.
- State: room events `io.kosmo_kiosk.{season,act,kiosk,news,hello,digest}` plus the state event
  `io.kosmo_kiosk.kiosk` (one checkpoint per player). Every client folds the same events into the same state
  with a deterministic integer sim (`packages/sim`).
- Marcade host actions: 11 medals (`io.marcade.medal`) and progress (`io.marcade.progress`, stars 0..3 =
  today's Shift Card, level = kiosk level), both with `.catch`.
- Design contract: `docs/GAME.md`. Capabilities: `apps/widget/CAPABILITIES.md`.

## 2. Cabinet integration (left uncommitted in the cabinet repos)

`/home/t/projects/marcade/marcade-cabinet` (all new or changed, none committed):

- `games/kosmo_kiosk/game.json`: id/namespace `kosmo_kiosk`, `widgetUrl` `https://kosmo-kiosk.widgets.datanauten.de/`
  (placeholder host), colours `#ff5fa2` on `#2b2f63`, 1 to 8 players, the 17 capabilities of GAME.md §6.2,
  `rooms.encrypted: true`, the two notification rules of GAME.md §6.3, `bundle.rev` = the HEAD above,
  `bundle.workspace` `@kosmo/widget`, `bundle.dist` `apps/widget/dist`.
  **`bundle.git` is a TODO value**: `https://github.com/yncyrydybyl/kosmo_kiosk.git` does not exist yet.
- `games/kosmo_kiosk/icon.svg` (hand-drawn, original: a pink Nomling with glowing mint antennae peeking
  over a neon kiosk counter, on night blue) and `icon.png` (512 px, rendered from the SVG).
- `provisioner/test/rooms.test.ts`: the registry test now expects `kosmo_kiosk` and its state type.
- `docs/specs/game-manifest.md` (a Kosmo Kiosk column in "The cabinet games") and `docs/build-apks.md`
  (matrix list: nine APKs).

`/home/t/projects/marcade/marcade-cabinet-android` (branch `feature/marcade-cabinet-games`, none committed):

- `marcade/games/kosmo_kiosk/game.json` (byte-identical copy), `icon.svg`,
  `res/drawable/ic_marcade_game_foreground.xml` (the same SVG paths in the 66dp safe zone),
  `res/values/marcade_game_colors.xml` (`#2B2F63`), and the four launcher XMLs copied from `sorting_socks`.
- `marcade/apps/marcade/app.json`: `kosmo_kiosk` added to `games` (also in the git-ignored `marcade/apps/localtest/app.json`).
- `.github/workflows/marcade-apk.yml`: a single-game matrix entry, `kosmo_kiosk` in the `marcade` entry's games,
  and `GAME_DEPLOY_KEY_KOSMO_KIOSK` in the "Build the games' web files" step.

Other agents were adding other games (flump_valley, honk_hilde, bandit_broth, pollys_secret_word) to the same
files at the same time. Kosmo Kiosk was added with small, targeted edits next to their changes.

## 3. What was tested and how

| What | How | Result |
|---|---|---|
| Unit tests | `npm test` (root, all workspaces) | 48/48 green (6 files); 58/58 after the 2026-12-29 fixes (4.3a) |
| Types | `npm run typecheck` | green |
| Widget build | `npm run build -w @kosmo/widget` | green. `dist/` has `index.html`, relative assets and bundled woff/woff2 fonts. The CSP meta has `default-src 'none'` and `script-src 'self'`. The only absolute URLs in `dist/` are inert strings (pixijs.com, matrix.to, github.com, w3.org), and nothing loads from them |
| Manifest | `jsonschema` (Draft 2020-12) against `docs/specs/game-manifest.schema.json` | valid |
| Provisioner | `cd marcade-cabinet/provisioner && npm test` | 54/54 green (namespace check, state types) |
| Marcade app APK | `./gradlew :app:assembleFdroidDebug -Pmarcade.app=marcade -Pmarcade.widgetDist.sorting_socks=… -Pmarcade.widgetDist.antastic=… -Pmarcade.widgetDist.kosmo_kiosk=apps/widget/dist` (and again with `-Pmarcade.buildNumber=5000`, because the installed app had a higher versionCode) | BUILD SUCCESSFUL. No "no widget bundle" warning for the three bundled games. The other games in `app.json` (no dist passed) warn as expected. The APK has `assets/marcade_widget/kosmo_kiosk/` (19 entries) and `res/drawable/ic_marcade_game_kosmo_kiosk.xml` |
| Lint | `./gradlew :app:lintVitalFdroidRelease` with the same flags | BUILD SUCCESSFUL |
| On the emulator | `element_test` (emulator-5554, already running). `adb install -r`, launched `store.marcade.app` | Installed. Kosmo Kiosk is on the Arcade shelf with its icon (`e2e/results/apk-01-shelf.png`, `apk-02-shelf-kosmo.png`), and the game home shows name and tagline (`apk-03-game-home.png`). **Play failed** with a server error, see 4.1 (`apk-04-play-error-503.png`). No round was played in the APK |
| Playwright `local` + `sizes` | `cd e2e && npm test` (2.5 min) | sizes green. `local` is flaky, see 4.2: run 1 had 10 passed, 1 failed (reload), 3 did not run. Runs 2 and 3 failed at the first test |

Screenshots: `e2e/results/apk-*.png` (git-ignored, like the rest of `e2e/results/`).

## 3a. Follow-up step (2026-12-28): fixes, hosting, re-test

### Fixed

- **4.2 e2e `local` flaky (splash race)**: root cause found. With `?autostart=1` the splash gets `.gone`
  (opacity 0, `pointer-events: none`), but Playwright still calls an opacity-0 element visible, and under the
  fake clock the 400 ms removal timer only runs when the test moves time. So `openShop()` sometimes clicked a
  dead button until the 15 s timeout. `e2e/lib/kosmo.ts` now clicks only `#splash:not(.gone) button:not([hidden])`
  and accepts that autostart wins the race. Two full runs green (below).
- **e2e ports**: `KOSMO_E2E_PORT` / `KOSMO_E2E_HTTPS_PORT` override the fixed 4476 / 8476 (several checkouts or
  agents on one machine).
- **Soft balance target (GAME.md §10.3, was 4.x "5 to 6 levels behind")**: a once-a-day player is now 1 to 3
  kiosk levels behind a four-times-a-day player on day 7, mean 2.2 over 24 seeds (was 5 to 6). Two own-state
  rules (GAME.md §5), deterministic for every fold including checkpoint restarts:
  - *Catch-up crew* (Aushilfe): below `PACE[day]` (the level of a twice-a-day kiosk), +1 queue slot and 10 %
    off build cost and time per level behind (max +4 slots, 30 %). Also helps late joiners.
  - *Backroom* (Hinterzimmer): from 21 h after the last act, production that no longer fits the Shelves stacks up
    to one more shelf-load (stock up to 2x cap).
  - UI: a mint card on the Kiosk tab explains both (EN + DE), the queue header shows `used/max`, costs and times
    on the build buttons include the discount. Checkpoint validation allows `6 + 4` queued builds.
  - Balance lab: a visit may send up to three acts when an act is full (8 commands); bots use catch-up slots.
    Full grid in `reports/2026-12-28/report.md`, results in GAME.md §10.5. The other §10.3 targets still hold.
  - Tests: `packages/sim/test/catchup.test.ts` (pace, slots, discount, late joiner, backroom cap and closed form
    across the backroom start, and the sim target: max gap 3, mean <= 2.5 over 12 seeds); the old soft test in
    `balance.test.ts` is tightened from "<= 7" to "<= 3".
- **Hosting (was 6.6)**: `deploy/` ported from Bunkerfunk: `Dockerfile`, `nginx/default.conf.template`,
  `helm/kosmo-kiosk/` (BuildConfig, ImageStream, Deployment with ImageChange trigger, Service, cert-manager Route,
  host `kosmo-kiosk.widgets.datanauten.de`, namespace `marcade`), `deploy.sh` (workspace `@kosmo/widget`),
  `README.md`, `.gitignore`. Env prefix `KOSMO_`. The existing kosmo `deploy/` was aligned with it (same comments,
  frame-ancestors now also list `https://chat.blackpony.club` like Bunkerfunk).
- **CSP stricter**: `'wasm-unsafe-eval'` removed from the nginx CSP and the meta CSP (`vite.config.ts`): the game
  ships no WebAssembly (no `.wasm`, no `WebAssembly` in `dist/`). The e2e runs use this CSP and saw no violations.

### Tested in this step

| What | How | Result |
|---|---|---|
| Types | `npm run typecheck` | green |
| Unit tests | `npm test` | 111/111 green (sim 63 in 5 files, widget 48 in 6 files) |
| Widget build | `npm run build -w @kosmo/widget` | green, meta CSP `script-src 'self'` |
| e2e typecheck | `cd e2e && npm run typecheck` | green |
| e2e local + sizes | `KOSMO_E2E_PORT=<random> npx playwright test --project=local --project=sizes` | 14/14 passed (2.0 min); a second `local` run on another port: 10/10 passed (57 s) |
| e2e element | `tests/element.spec.ts` | skipped (documented `test.skip` without `BPC_AGENT_ID`; no Element accounts in this step) |
| Helm | `helm template kosmo-kiosk deploy/helm/kosmo-kiosk` (offline) | renders Service, Deployment, BuildConfig, ImageStream, Route |
| Image | `podman build` of `{Dockerfile, nginx/, dist/}`, run on a random local port | `/` 200 with the CSP and `no-cache`, `/healthz` 200 `ok`, hashed asset 200 with `Content-Encoding: br`, missing asset 404. Container and image removed |

## 4. Open issues

### 4.1 [blocker for the device test, server-side] matrix.marcade.app cannot introspect access tokens

- Evidence: in the app, Play shows `M_UNKNOWN … Unable to introspect the access token … status_code: 503`.
  logcat repeats the 503 on every request. An unauthenticated probe
  `GET https://matrix.marcade.app/_matrix/client/v3/account/whoami` with a dummy bearer token also returns
  `{"errcode":"M_UNKNOWN","error":"Unable to introspect the access token"}` (it should be a 401), while
  `/_matrix/client/versions` returns 200. So Synapse cannot reach MAS. This affects every game and account
  on that server, not just Kosmo Kiosk. It was still failing ~5 minutes later.
- Consequence: the "open the game and play one round in the APK" step, medals and challenge cards in the app,
  and a second account in a group are **not tested**.
- Owner: check MAS / the Synapse↔MAS link of the marcade deployment. Then repeat 3 ("On the emulator") with the
  APK that is already installed (versionCode 202659014): Arcade → Kosmo Kiosk → Play → "Open the shop" →
  found the shift → open your kiosk → build. Then check logcat `MatrixWidget` for `bundled widget … marcade_widget/kosmo_kiosk`
  and an empty `blocked` list.

### 4.2 [fixed, see 3a] `e2e/tests/local.spec.ts` is flaky: the splash click races the view

- Evidence (`e2e/test-results/local-found-a-season-two-players-open-their-kiosks-local/error-context.md`):
  `locator('#splash button')` ("Open the shop") is found, then `<main id="view">` "intercepts pointer events",
  then "element is not visible" / "element was detached from the DOM" until the 15 s timeout. The suite is serial
  with `retries: 0`, so one miss skips the dependent tests. The machine was under heavy load (load average 17 to 34
  from parallel Gradle builds).
- Fix idea: in the helper that opens a tab, wait for the splash to be stable (or for `#splash` to leave
  once the click lands), and accept that it is already gone. Or let the splash ignore pointer events after
  it starts to fade out.

### 4.3 [stale] "The Playwright e2e suite required by GAME.md does not exist"

This issue was handed to this step, but it is **no longer true**. `e2e/` is a tracked, standalone npm project
(commits `deef64c`, `210acf9`, `c7338ce`, `ec99fd4`, `a266411`). It has `package.json`, `playwright.config.ts`,
`tests/local.spec.ts`, `tests/sizes.spec.ts`, `tests/element.spec.ts` (real Element, 2 players, plain + E2EE,
late join, reload) and a README. What remains open is 4.2, plus the fact that `element.spec.ts` was not run in
this step (4.4).

### 4.3a Multiplayer test fixes (2026-12-29)

From the two-homeserver multiplayer test (Element Web + next.marcade.app, plain and E2EE room v12):

- **E2EE newcomer stuck on "No shift has started"**: the hello went out once. Now it is sent again while
  `needsSync()` is true (20 s, 40 s, ... up to 5 min, 5 timer retries, plus when a peer's event arrives). A client
  that opens the game answers a hello it reads in the timeline (≤ 10 min old, no digest since). In an encrypted room
  without a known season "Start the Late Shift" waits 25 s and a second hello ("Asking the room…"), and in any
  room it is never offered while checkpoints or acts show a season the client cannot see.
- **Room v12 creators counted as level 0**: new read-only capability `receive.state_event:m.room.create#`; the sender
  and `additional_creators` have the highest power in room versions ≥ 12 (and `org.matrix.hydra.11`), so the creator
  saves checkpoints as state and sees "Let everyone save". New read-only capability
  `receive.state_event:m.room.encryption#` for the E2EE rule above. **The cabinet manifests still list the old 17
  capabilities: add the two new ones (19) when `bundle.rev` is updated.** Without them the game falls back to the
  old behaviour.
- **Checkpoints fell behind**: a checkpoint is valid at now − 3 min, but it cleared "acted since checkpoint", so the
  last 3 minutes of moves were never saved. Moves after the checkpoint's cut-off now stay marked as unsaved.
- **State read order**: the Player's rust-sdk driver returns state from the history, newest first, so the oldest
  power levels won. State reads and live state updates now keep only the newest event per (type, state key) by
  `origin_server_ts` (power levels, create, encryption, members, display names).
- Unit tests for each (`test/store.test.ts` "multiplayer test fixes", `test/net.test.ts`, `test/room.test.ts`);
  each fails without its fix. `element.spec.ts` gives the found click 60 s for the E2EE wait (not run).

### 4.4 Smaller points

- `bundle.git` points at a repo that does not exist yet (TODO). CI cannot build the game until it exists.
- `widgetUrl` host `kosmo-kiosk.widgets.datanauten.de` is a placeholder. It is the trust anchor and must never change once released.
- The optional `io.element.widgets.layout` capability (Element only) is not in the manifest, like in the other games.
  The Android host grants what the widget requests for a trusted origin.

### 4.5 Still open after the follow-up step

- 4.1 (MAS introspection on matrix.marcade.app) is server-side and unchanged; the device test is still blocked.
- `element.spec.ts` (real Element, plain + E2EE) not run again: it needs the bpc-agent accounts.
- The catch-up card is checked by unit tests and the sim, not by a Playwright screenshot (the sizes spec plays day 0,
  where nobody is behind the pace).
- A solo once-a-day room still does not finish the Vending Machine; once-a-day players rarely serve a swarm alone.
- The catch-up rules change the fold: rooms with clients on the old build would disagree. Ship the new build to all
  hosts together (cabinet `bundle.rev`, web host) before the first season is played.

## 5. Not tested

- A round in the APK, medals (`NEW MEDAL!`, Me tab), progress, the challenge chat card, a group with a second
  account, and cabinet notifications. All of these are blocked by 4.1.
- `e2e/tests/element.spec.ts` (real Element, plain + E2EE, late join, reload): not run in this step (needs the
  bpc-agent test accounts, and the run is long).
- The single-game APK (`-Pmarcade.game=kosmo_kiosk`) and its provisioning of `@kosmo_kiosk_*` accounts (needs
  a provisioner redeploy).
- `tools/build-widget-bundle.sh kosmo_kiosk` (from `bundle.git`): the repo does not exist yet. The Gradle build
  used the local `apps/widget/dist` instead.
- iOS / Element Desktop.

## 6. Steps that need the owner (never done by this step)

1. Fix MAS introspection on matrix.marcade.app (4.1), then re-run the device test.
2. Create the GitHub repo `yncyrydybyl/kosmo_kiosk` (the owner said "public repo") and push this repo.
   Keep `bundle.git` and update `bundle.rev` in **both** manifests if HEAD moved.
3. If the repo stays public, no deploy key is needed, and the `GAME_DEPLOY_KEY_KOSMO_KIOSK` line can stay
   empty or be removed. If it is private: add a read-only deploy key and the secret `GAME_DEPLOY_KEY_KOSMO_KIOSK`
   in `marcade-cabinet-android`.
4. Review and commit the uncommitted cabinet changes (section 2) in both repos. Push the Android branch,
   run CI, and tag a release when ready.
5. Redeploy the provisioner with `games/kosmo_kiosk` (needed for join pages, the game space and the single-game APK).
6. Deploy `https://kosmo-kiosk.widgets.datanauten.de/`: `oc login --web https://api.astra.dtn10.de:6443`, then
   `deploy/deploy.sh` (helm + on-cluster build + verify; see `deploy/README.md`). Not run by any step so far.
   A marcade-store catalog entry if it should be on the web store.
7. The cabinet manifests pin `bundle.rev` to an older HEAD: update it in **both** manifests after this commit
   (the catch-up rules change the sim, so all clients of a room must run the same build).
