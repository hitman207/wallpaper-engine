# Wallpaper Studio — Lightweight Build Design (A + C)

**Date:** 2026-12-10
**Status:** Approved (approaches + open decisions settled with user; builder check done)
**User request:** "Reduce the size of the app if you can and optimize it — lower the memory usage."
**Decided:** Approach A (single-process architecture) + Approach C (build tightening).

## Intent

The packaged app currently runs **5 long-lived processes**: 3 Electron (main, GPU, renderer), 1 standalone Node server (`app/server.js` spawned via `ELECTRON_RUN_AS_NODE`), and 2 PowerShell daemons (hotkey listener ~50–80 MB, tray icon ~30–50 MB). The Node server and both PowerShell daemons are historical: the app began as a plain script and Electron was bolted on as "just the window".

Goal: while the packaged exe runs, no long-lived process other than the 3 Electron processes should exist (a short-lived PowerShell spawn still occurs when applying a wallpaper — transient, ~1 s, does not affect idle RAM). Idle RAM drops from ~450–550 MB to ~250–300 MB (roughly half). Exe drops from ~110 MB to ~90–95 MB by stripping locale packs and using maximum compression.

## Goals

- Packaged exe runs as 3 Electron processes only (no separate Node, no long-lived PowerShell daemons).
- Tray icon and global hotkeys provided by Electron APIs in the packaged app.
- Exe size reduced via locale stripping + maximum compression.
- No user-visible behavior change (tray menu items, hotkeys, window, all API endpoints keep working) — with two declared exceptions below.

## Non-goals

- No framework swap (Tauri/WebView2 explicitly rejected as too big a rewrite).
- No UI/frontend changes.
- No change to the standalone dev path: `npm run server` (plain `node app/server.js`) keeps today's exact behavior — its own PS tray + PS hotkey daemons — because the dev autostart shortcut (`start-hidden.vbs`) depends on it.
- Port stays 4747.

## Anti-goals (failure modes)

- Dev workflows broken (`npm start`, `npm run server`, autostart shortcut).
- Tray or hotkeys silently dead in the packaged exe.
- Two tray/hotkey stacks coexisting (see Mixed mode below).

## Declared behavior changes (accepted)

1. **Held-key repeat:** the PS hotkey listener ORs in MOD_NOREPEAT (0x4000); Electron `globalShortcut` has no equivalent. Holding a hotkey re-fires the action. Accepted.
2. **Dev `npm start` window close:** closing the window leaves the app alive in the tray (same as the packaged exe), instead of quitting the UI while a detached node process lives on. Accepted.

## Architecture decisions (the "how")

### 1. Dual-mode server (`app/server.js` refactor)

`server.js` becomes dual-mode:

- **Standalone mode** (`node app/server.js`, i.e. `require.main === module`): unchanged behavior.
- **Library mode** (required from `electron/main.js`): exports `startServer({ onSettingsChange, onShutdown })` returning/kicking off the HTTP listener.

**Top-level side effects that must be mode-guarded or moved into `startServer()`** (from builder check — the concrete refactor checklist):

| # | Side effect | Current location | Library mode |
|---|---|---|---|
| a | `fs.mkdirSync(SAVE_DIR)` + `process.exit(1)` on failure | ~line 19–25 | run inside `startServer()`; failure calls `onFatal(error)` instead of `process.exit` |
| b | `fs.writeFileSync` × 3 — generates `set-wallpaper.ps1`, `hotkey-listener.ps1`, `manage-autostart.ps1` into `app/` (overwrites checked-in files in dev) | 52, 317, 335 | standalone only (library mode does not write files it doesn't need; `set-wallpaper.ps1` path must still resolve — the checked-in file ships in the bundle) |
| c | `http.createServer` + `server.on('error')` EADDRINUSE → `openWindow()` + `process.exit(0)` | 885, 1132–1141 | EADDRINUSE surfaced to caller (no window opening, no exit) |
| d | `server.listen` callback: opens Edge window (if !HIDDEN), spawns PS tray + PS hotkey daemons, `applyAutostart(true)` | 1158+ | listen callback does none of these; autostart suppressed entirely in library mode (else every dev `npm start` re-arms a Startup shortcut pointing at the standalone vbs → competing server at every login) |
| e | `process.on('exit')` PS daemon cleanup | 1167 | standalone only |
| f | `HIDDEN` from `process.argv` | 12 | standalone only (irrelevant in library mode) |

`/api/shutdown`: standalone = `process.exit(0)` as today; library = calls `onShutdown()` → `app.quit()`.

### 2. Electron main (`electron/main.js`) owns tray + hotkeys when it owns the server

Startup sequence:

1. `app.requestSingleInstanceLock()` — second exe launch focuses the existing window instead of spawning a second stack.
2. Probe `serverUp()` (existing). **If up → ATTACH MODE:** open the window only. No Electron tray, no `globalShortcut` (the external server's PS daemons already own tray + hotkeys; registering would double the tray and silently lose hotkey races). Tray "Quit" semantics in attach mode: `POST /api/shutdown` to the external server (so hotkeys/daemons die with it), then `app.quit()`.
3. **If not up → OWN MODE:** `require('../app/server').startServer({ onSettingsChange, onShutdown })` in-process. On EADDRINUSE despite the probe (race): re-probe and fall back to ATTACH mode.
4. OWN MODE creates the Electron `Tray` — menu mirrors `app/tray-icon.ps1`: Open Wallpaper Studio / Random wallpaper / Previous wallpaper / Recent wallpapers (top 10, refreshed from `/api/saved` on open) / Auto-change wallpaper toggle (checked state from `/api/settings`) / Open wallpapers folder / Quit. Double-click opens the window. Tray actions call the HTTP API (`http://localhost:4747/...`) — same as the PS tray did; the API stays the single source of truth.
5. OWN MODE registers hotkeys with Electron `globalShortcut` from `settings.hotkey` (+ `hotkeyPrev`). **Hotkey data shape (from builder check):** `{ enabled, ctrl, alt, shift, key: 'R' }` — plain booleans + a string key limited to A–Z / 0–9 / F1–F12 (frontend select only offers those; no VK codes anywhere). Mapping = booleans + string → `Control+Alt+R`. **Must replicate the standalone rule: at least one of ctrl/alt/shift required** (registering a bare letter would swallow that key system-wide). Re-register on `onSettingsChange`.
6. Window close → app stays alive in tray (DECIDED: close-to-tray, matching today's intent that background features keep working after the window closes). Quit only via tray → Quit.

Dev `npm start` uses the same main-process path (wscript spawn code deleted). `npm run server` and the autostart vbs path are untouched.

### 3. Mixed mode (DECIDED: attach = window only)

Covered by the startup sequence above: exe + dev-autostart standalone server → exe is window-only, PS daemons keep tray + hotkeys. Library mode performs no process killing (the standalone path's orphan-tray cleanup stays standalone-only).

### 4. Build tightening (`electron-builder.yml`)

- `electronLanguages: [en-US]` (or equivalent) — strips ~50 locale packs.
- `compression: maximum`.
- Keep `asar: false` (required by PowerShell files; noted in prior plan).

## Constraints

- Dev standalone behavior byte-identical (constraint from the packaging plan).
- No new runtime dependencies.
- Frontend (`app/public/`) untouched.
- Tests in `app/test/` keep passing (verified: no test imports `server.js`; new tests for the mode split + hotkey accelerator mapping).

## Risks / builder notes

- Tray icon: use `app/public/logo.png` via `nativeImage` resize to 32 px; keep a drawn-fallback equivalent only if trivial (blank tray if png missing is acceptable — png ships in the bundle).
- `paths.js` resolves identically when required from `electron/main.js` (keys off server.js's own `__dirname` + `PORTABLE_EXECUTABLE_DIR`).
- Build gets slower with `compression: maximum` — expected.

## Approaches considered

- **A. Single-process architecture (chosen):** merge server into Electron; Electron-native tray + hotkeys. ~½ idle RAM, ~15 MB smaller exe, full behavior parity. Real plumbing refactor.
- **B. Framework swap (Tauri/WebView2):** ~10–15 MB exe, ~100 MB RAM. Rejected: full rewrite of everything around the UI; disproportionate.
- **C-only (build tightening):** ~15 MB smaller exe, zero RAM gain. Chosen as add-on to A, not standalone.
