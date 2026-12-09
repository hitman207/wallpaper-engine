# Lightweight Build (Single-Process + Build Tightening) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cut the packaged app from 5 long-lived processes to 3 (merge the Node server into Electron, replace the two PowerShell daemons with Electron-native tray + hotkeys) and shrink the exe from ~110 MB to ~90–95 MB via locale stripping + maximum compression.

**Architecture:** `app/server.js` becomes dual-mode — standalone (run directly: today's behavior, PS daemons, used by dev autostart) and library (`require`d by `electron/main.js`: in-process HTTP server, no daemons, no windows). `electron/main.js` owns the tray (Electron `Tray`) and hotkeys (Electron `globalShortcut`) whenever it owns the server, stays window-only when attaching to an external server. Build tightened in `electron-builder.yml`.

**Tech Stack:** Electron 45 (`Tray`, `globalShortcut`, `requestSingleInstanceLock`), zero-dependency Node server, electron-builder 26.

**Spec:** `docs/superpowers/specs/2026-12-10-lightweight-build-design.md` — read it first; this plan argues from it. The side-effects table in the spec (§1) is the authoritative refactor checklist for Task 2.

## Global Constraints

- Dev standalone behavior byte-identical: `npm run server` keeps its own PS tray + PS hotkey daemons (dev autostart `start-hidden.vbs` depends on it). Port stays 4747.
- Frontend `app/public/` untouched. No new runtime dependencies.
- Library mode (server required by Electron) must: not spawn any PowerShell daemon, not open any window, not call `applyAutostart`, not write `hotkey-listener.ps1`/`manage-autostart.ps1`, and not kill any processes.
- Hotkey registration requires at least one of ctrl/alt/shift (a bare letter would be swallowed system-wide).
- `asar: false` stays (PowerShell + plain-Node readability).
- `app/settings.json` / `app/history.json` / `dist/` stay gitignored.

## Review Focus

Failure modes no automated test exercises — each pinned by a manual verification step in its owning task:

1. **Mixed mode:** exe launched while the dev-autostart standalone server holds 4747 → exe shows window only (no Electron tray, no globalShortcut), PS daemons keep tray+hotkeys. Pinned: Task 3 Step 6.
2. **Bare-letter hotkey:** `settings.hotkey` with all modifiers false → accelerator must be `null` and nothing registered (else the letter key dies system-wide). Pinned: Task 1 test.
3. **Library-mode autostart suppression:** after `npm start`, the Startup folder must not gain/refresh a shortcut pointing at the standalone vbs (else a competing standalone server starts at every login). Pinned: Task 3 Step 13.
4. **Attach-mode exit leaves the external stack intact:** exe attached to a standalone server — closing its window quits the exe but must NOT kill the standalone server or its PS daemons (they own tray+hotkeys and keep serving, matching today's "window closes, background lives" semantics). Pinned: Task 3 Step 6.
5. **Standalone regression:** `npm run server` still prints the banner and spawns both PS daemons. Pinned: Task 2 Step 8.

---

### Task 1: Hotkey accelerator mapping (pure module)

**Files:**
- Create: `electron/accelerators.js`
- Test: `app/test/accelerators.test.mjs`

**Interfaces:**
- Consumes: nothing (pure).
- Produces: `toAccelerator(hotkey)` — `hotkey` is `{ enabled?, ctrl?, alt?, shift?, key? }` (booleans + string key). Returns an Electron accelerator string like `'Control+Alt+R'`, or `null` when: not enabled, `key` is missing/invalid, or none of ctrl/alt/shift is set. Valid keys: `A`–`Z`, `0`–`9`, `F1`–`F12` (exactly what the frontend select offers). Modifier order in output: `Control+Alt+Shift+<Key>` (Electron accepts any order; pin this one for testability). Also export `keyPattern` = `/^([A-Z0-9]|F([1-9]|1[0-2]))$/`.

- [ ] **Step 1: Write the failing test** (`app/test/accelerators.test.mjs`, plain node:test + assert/strict; import via `createRequire` from `../electron/accelerators.js`):

```js
// assert these, one test each or one table-driven test:
toAccelerator({ enabled: true, ctrl: true, alt: true, shift: false, key: 'R' }) === 'Control+Alt+R';
toAccelerator({ enabled: true, ctrl: false, alt: true, shift: false, key: 'R' }) === 'Alt+R';
toAccelerator({ enabled: true, ctrl: true, alt: true, shift: true, key: 'F5' }) === 'Control+Alt+Shift+F5';
toAccelerator({ enabled: true, ctrl: false, alt: false, shift: false, key: 'R' }) === null;   // bare letter forbidden
toAccelerator({ enabled: false, ctrl: true, alt: true, key: 'R' }) === null;                  // disabled
toAccelerator({ enabled: true, ctrl: true, alt: true, key: 'Space' }) === null;               // invalid key
toAccelerator({ enabled: true, ctrl: true, alt: true }) === null;                             // missing key
```

- [ ] **Step 2: Run test, verify it fails** — `node --test app/test/accelerators.test.mjs` → module-not-found.

- [ ] **Step 3: Implement `electron/accelerators.js`** exporting `toAccelerator` and `keyPattern`. No Electron imports (pure string logic).

- [ ] **Step 4: Run test, verify pass**; also `node --test app/test` → all green (11 old + new).

- [ ] **Step 5: Commit** `feat: hotkey accelerator mapping for electron globalShortcut`.

### Task 2: Dual-mode server refactor

**Files:**
- Modify: `app/server.js` (top-level structure only; route handlers, source functions, settings logic keep their bodies)
- Test: `app/test/server-mode.test.mjs`

**Interfaces:**
- Consumes: nothing.
- Produces: `module.exports = { startServer }` where `startServer(opts)` → `Promise<{ server }>`, resolving once listening on 4747, rejecting with the listen `Error` (so the caller can read `err.code === 'EADDRINUSE'`). `opts`: `{ onSettingsChange?(settings), onShutdown?(), onFatal?(error) }`. `onSettingsChange` fires at the end of `saveSettings()` with the saved settings object. `onShutdown` replaces the `/api/shutdown` `process.exit(0)`. `onFatal` replaces the mkdir-failure `process.exit(1)`.

Mode semantics (from spec §1 table — the checklist):
- **Library mode** (module required): requiring the module runs **no** side effects beyond pure constant setup; `startServer(opts)` does: `mkdirSync(SAVE_DIR)` (failure → `onFatal(err)`, not exit), writes **only** `set-wallpaper.ps1` (needed by the exec at wallpaper-apply time), loads settings, starts the listener. No PS daemons, no tray, no window, no autostart, no `process.on('exit')` cleanup. Library mode must not kill any processes (the orphan-tray cleanup stays standalone-only).
- **Standalone mode** (`node app/server.js`, `require.main === module`): byte-identical to today — same banner, same PS daemon spawns (tray + hotkey listener), same `openWindow()` when not `--hidden`, same `applyAutostart` startup call, same `/api/shutdown` → `process.exit(0)`, same `process.on('exit')` daemon cleanup. Implementation shape: call `startServer({ onShutdown: () => process.exit(0), onFatal: (e) => { console.error(e); process.exit(1); } })` from the standalone block, then do the standalone-only side effects (spawn daemons via the existing `startTray()`/`restartHotkeyListener()`, `openWindow()` when `!HIDDEN`, `applyAutostart(true)` when `settings.autostart`) — **inside the listen-resolved path**, so ordering matches today.

- [ ] **Step 1: Write the failing test** (`app/test/server-mode.test.mjs`, node:test):

```js
// Requiring the module must not boot anything:
const srv = require(path.join(APP_DIR, 'server.js'));
assert.equal(typeof srv.startServer, 'function');
// and port 4747 must still be free afterwards:
//   net.createConnection(4747, '127.0.0.1') fails to connect
//   (use a tiny helper that resolves false on 'error', and assert isFree === true)
```

- [ ] **Step 2: Run test, verify it fails** — today `require('app/server.js')` boots the whole app (listen, PS daemons), so the assert on free-port fails (and/or the module errors). Kill any running dev server first so the failure is the real one, not a port conflict.

- [ ] **Step 3: Restructure `app/server.js`** per the mode semantics above. Keep every existing function body; you are moving call sites, not rewriting logic. The `settings` variable stays module-scoped (`let settings = DEFAULT_SETTINGS` equivalent), loaded from disk inside `startServer`. `saveSettings()` calls `opts.onSettingsChange?.(next)` (store `opts` module-level; standalone passes none or passes through). `restartAutoTimer()` keeps its existing call sites (startup + settings change) — it is plain in-process logic, fine in both modes.

- [ ] **Step 4: Run test, verify pass** — `node --test app/test` all green.

- [ ] **Step 5: Verify standalone regression** (Review Focus #5): kill any node server on 4747; run `node app/server.js` in the background; confirm the banner prints, `Get-Process powershell` shows 2 long-lived powershell processes spawned from the app dir (tray + hotkey), and `/api/settings` responds. Kill them.

- [ ] **Step 6: Verify library mode boots and serves** — from a scratch script: `require('app/server.js').startServer({ onShutdown: () => console.log('SHUTDOWN') })`, then `GET /api/settings` → 200 with sources; `POST /api/shutdown` → 'SHUTDOWN' logged and process exits 0 with no powershell daemons left. (Throwaway script; delete after.)

- [ ] **Step 7: Commit** `refactor: dual-mode server (standalone unchanged, library mode for electron)`.

### Task 3: Electron main — single process, tray, hotkeys, close-to-tray

**Files:**
- Modify: `electron/main.js` (rewrite of startup + window close; keep `createWindow`'s BrowserWindow options and window-open handler)
- Create: `electron/tray-menu.js`
- Test: none automated (Electron UI) — manual verification steps below

**Interfaces:**
- Consumes: `startServer` (Task 2), `toAccelerator` (Task 1).
- Produces: working single-process app; `electron-builder` unchanged inputs.

`electron/tray-menu.js` — `createTray({ iconPath, openWindow })` → `Electron.Tray` (used in OWN mode only — attach mode has no tray):
- Icon: `nativeImage.createFromPath(iconPath).resize({ width: 32, height: 32 })`; empty-image fallback if `logo.png` missing.
- Tooltip 'Wallpaper Studio'.
- Menu items (exactly mirroring `app/tray-icon.ps1`): Open Wallpaper Studio → `openWindow()`; Random wallpaper → `GET /api/hotkey/random`; Previous wallpaper → `GET /api/hotkey/previous`; Recent wallpapers submenu (top 10 from `GET /api/saved`, click → `POST /api/set {name}`; '(no saved wallpapers yet)' placeholder when empty; refresh the list every time the menu is shown); Auto-change wallpaper toggle (checked state from `GET /api/settings`, click → toggle + `POST /api/settings`); Open wallpapers folder → `POST /api/open-folder`; separator; Quit → `app.quit()` (the in-process server dies with the process).
- All HTTP via Node's global `fetch` against `http://localhost:4747`, failures swallowed like the PS tray did (failed random → tray balloon or no-op; implementer's call — balloon preferred: `tray.displayBalloon`).

`electron/main.js` — startup sequence:
1. `if (!app.requestSingleInstanceLock()) { app.quit(); return; }`; on `second-instance` → show/focus the window (recreate if `getAllWindows().length === 0`).
2. Probe `serverUp()`. **Up → ATTACH mode:** do NOT start a server, do NOT create a tray, do NOT register hotkeys (the external server's PS daemons own tray + hotkeys; registering would double the tray and silently lose hotkey races). Open the window; keep `window-all-closed` → `app.quit()` (window-only process, nothing to keep alive — the external server keeps running, as intended).
3. **Down → OWN mode:** `await startServer({ onSettingsChange: () => { reregisterHotkeys(); }, onShutdown: () => app.quit(), onFatal: (e) => { dialog.showErrorBox('Wallpaper Studio', 'Cannot create data folder...'), app.quit(); } })`; on rejection with `err.code === 'EADDRINUSE'` → re-probe once and fall back to ATTACH-mode behavior.
4. OWN mode: `createTray({ iconPath: path.join(SERVER_DIR, 'app', 'public', 'logo.png'), openWindow, mode: 'own' })`; register hotkeys via `globalShortcut.register(toAccelerator(settings.hotkey), () => GET /api/hotkey/random)` and same for `settings.hotkeyPrev` → `/api/hotkey/previous`, skipping any whose `toAccelerator` returns null; `reregisterHotkeys()` = unregisterAll + register again from fresh `GET /api/settings` (settings may have changed via the UI).
5. Close-to-tray (OWN mode only): on window `close`, if not `app.isQuitting` (flag set in `before-quit`) → `event.preventDefault(); win.hide()`. Tray Open/double-click → `win.show()` (recreate if destroyed). ATTACH mode keeps today's close = quit.
6. Delete the wscript spawn and `ELECTRON_RUN_AS_NODE` spawn code entirely.
7. Register hotkeys only after `globalShortcut` is safe to use (inside `app.whenReady`).

- [ ] **Step 1: Create `electron/tray-menu.js`** per the interface above (fetch-based actions, rebuild-before-show for Recent).
- [ ] **Step 2: Rewrite `electron/main.js`** per the startup sequence.
- [ ] **Step 3: Syntax + unit gates** — `node --check electron/main.js electron/tray-menu.js`; `node --test app/test` all green.
- [ ] **Step 4: Dev smoke (OWN mode)** — kill all node servers; `npm start`; window opens; **no** `powershell` daemons appear (`Get-Process powershell` count unchanged); tray icon present with full menu; Random/Previous/Recent/Auto-toggle/Folder/Quit all work; global hotkey (whatever `settings.json` has) triggers wallpaper change; closing the window leaves the app running (window hidden, tray alive); tray Open re-shows; tray Quit exits everything (`node --check` style: no orphan node/powershell processes).
- [ ] **Step 5: Library-mode autostart suppression** (Review Focus #3) — after Step 4's run, `Get-ChildItem "$env:APPDATA\Microsoft\Windows\Start Menu\Programs\Startup"` unchanged (no refresh of the `Wallpaper Studio (background server).lnk` timestamp).
- [ ] **Step 6: Mixed mode** (Review Focus #1 + #4) — start standalone `node app/server.js` (PS daemons spawn); launch `npm start`; expect: window opens, **no second tray icon**, hotkeys still work (PS listener owns them — Electron registered none); close exe window → exe quits, standalone server + PS daemons stay; then tray/PS-quit the standalone server.
- [ ] **Step 7: Commit** `feat: single-process electron app (in-process server, electron tray + hotkeys, close-to-tray)`.

### Task 4: Build tightening + final exe verification

**Files:**
- Modify: `electron-builder.yml`
- Build output: `dist/Wallpaper Studio.exe`

**Interfaces:**
- Consumes: Tasks 1–3.

- [ ] **Step 1: Tighten `electron-builder.yml`** — add `electronLanguages: [en-US]` and `compression: maximum` (keep `asar: false`, `files`, `win`, `portable` blocks as-is).
- [ ] **Step 2: Build** — `npx.cmd electron-builder --win portable`; expect exit 0; record exe size (expect ~90–95 MB, down from 110,615,909 bytes).
- [ ] **Step 3: Packaged smoke** — kill dev servers; launch exe; wait ~20 s; `/api/settings` 200; `Get-Process powershell` count unchanged (no PS daemons); tray present; hotkeys work; no `msedge --app=` process.
- [ ] **Step 4: RAM measurement** — with window open, sum WorkingSet of the 3 `Wallpaper Studio` processes; record (expect ~250–300 MB vs today's ~450–550 MB across 5 processes). Also measure window-closed state (sum of remaining processes).
- [ ] **Step 5: Double-launch** (Review Focus: EADDRINUSE race) — launch the exe twice; expect one window/tray stack; second launch focuses the existing one; no port errors.
- [ ] **Step 6: Kill test instance; commit** `build: strip locales + maximum compression for portable exe`.

---

*(Repo note: PowerShell 5.1 — `&&` invalid, use `;`. `npm` blocked by execution policy — use `npm.cmd`/`npx.cmd`. Current branch: `feature/exe-packaging`; consider doing this work on a new branch off it, e.g. `feature/lightweight`, since the exe work is unmerged.)*
