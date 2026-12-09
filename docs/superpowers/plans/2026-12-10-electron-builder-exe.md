# Wallpaper Studio `.exe` Packaging Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a standalone portable `dist/Wallpaper Studio.exe` (Electron + bundled Node server) that runs by double-click, with data stored next to the exe.

**Architecture:** electron-builder packages the existing Electron window (`electron/main.js`) plus the whole `app/` directory un-archived, and spawns `app/server.js` using Electron's built-in Node (`ELECTRON_RUN_AS_NODE=1`) so no system Node is required. The portable launcher sets `PORTABLE_EXECUTABLE_DIR`; the server anchors all writable data (settings, history, saved wallpapers) there when packaged, keeping today's behavior in dev.

**Tech Stack:** electron-builder (portable target), Electron 45 (already a devDependency), zero-dependency Node server.

**Spec:** `docs/superpowers/specs/2026-12-10-electron-builder-exe-design.md`

## Global Constraints

- Dev behavior must not change: `npm start`, `npm run server`, autostart shortcut, tray, hotkeys keep working exactly as today.
- No new runtime dependencies; `electron-builder` is a devDependency only.
- Data (settings, history, `Saved Wallpapers`) must live next to the exe when packaged — never in temp extraction dirs.
- Port stays 4747.

## Review Focus

- **Portable temp extraction:** a portable exe unpacks to `%TEMP%` at runtime; any data written to `__dirname` there is lost on exit → test: launch built exe, save a wallpaper, confirm file lands next to the exe, not in temp (Task 1 pins `PORTABLE_EXECUTABLE_DIR` handling; Task 3 smoke-tests it).
- **asar + ELECTRON_RUN_AS_NODE:** plain Node cannot read inside an asar archive → build with `asar: false` so `app/server.js`, `public/`, and the `.ps1` scripts are real files on disk (pinned in Task 2 config).
- **System Node absence:** `electron/main.js` currently spawns the server via `wscript`/`start-hidden.vbs`, which requires Node on PATH → packaged exe must spawn via `process.execPath` + `ELECTRON_RUN_AS_NODE=1` (Task 1).
- **Autostart pollution:** packaged server must not register a Startup shortcut pointing into the temp dir → guard registration when `PORTABLE_EXECUTABLE_DIR` is set (Task 1).
- **Port conflict:** if the dev server is already on 4747, the exe's spawned server exits but the window still works against the running one — acceptable, but smoke tests must kill the dev server first (Task 3).

---

### Task 1: Package-aware server paths and Electron launcher

**Files:**
- Modify: `app/server.js` (path constants, lines ~14–50; autostart registration block near `startAutostart`)
- Modify: `electron/main.js` (`ensureServer`, lines 26–37)

**Interfaces:**
- Consumes: nothing new.
- Produces: `process.env.PORTABLE_EXECUTABLE_DIR` as the packaged-data anchor; `electron/main.js` spawns `app/server.js` with `ELECTRON_RUN_AS_NODE=1` when `app.isPackaged`.

- [ ] **Step 1: Edit `app/server.js` path constants**

Replace:

```js
const SAVE_DIR = path.join(__dirname, '..', 'Saved Wallpapers');
```

with:

```js
// When running from the electron-builder portable exe, the app dir is a temp
// extraction; keep all writable data next to the exe instead.
const PACKAGED = !!process.env.PORTABLE_EXECUTABLE_DIR;
const DATA_DIR = PACKAGED ? process.env.PORTABLE_EXECUTABLE_DIR : path.join(__dirname, '..');
const SAVE_DIR = path.join(DATA_DIR, 'Saved Wallpapers');
```

- [ ] **Step 2: Point `SETTINGS_FILE` and `HISTORY_FILE` at `DATA_DIR` when packaged**

```js
const SETTINGS_FILE = PACKAGED ? path.join(DATA_DIR, 'settings.json') : path.join(__dirname, 'settings.json');
const HISTORY_FILE = PACKAGED ? path.join(DATA_DIR, 'history.json') : path.join(__dirname, 'history.json');
```

(PUBLIC_DIR, `PS_SCRIPT`, `HOTKEY_SCRIPT`, `AUTOSTART_SCRIPT`, tray script stay `__dirname`-relative — they are app code, unpacked on disk by electron-builder.)

- [ ] **Step 3: Skip autostart registration when packaged**

Guard the autostart setup (`startAutostart` call / `[autostart]` block) with `if (!PACKAGED)` and log `[autostart] skipped (packaged exe)` otherwise.

- [ ] **Step 4: Edit `electron/main.js` to spawn the bundled server when packaged**

In `ensureServer`, when `app.isPackaged`, spawn instead of the wscript call:

```js
spawn(process.execPath, [path.join(__dirname, '..', 'app', 'server.js')], {
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
  detached: true, stdio: 'ignore', windowsHide: true,
}).unref();
```

Keep the existing wscript path for dev. (Note: `app` must be imported in scope — it already is.)

- [ ] **Step 5: Verify dev mode unchanged**

Run: `node --check app/server.js` and `node --check electron/main.js` (exit 0), then start `node app/server.js`, confirm `app/settings.json` is still read and `E:\Wallpaper engine\Saved Wallpapers` still used (server banner prints the save dir).

- [ ] **Step 6: Commit**

```bash
git add app/server.js electron/main.js
git commit -m "feat: package-aware data paths and bundled-server spawn"
```

### Task 2: electron-builder config and npm scripts

**Files:**
- Create: `electron-builder.yml`
- Modify: `package.json` (add `"dist"` script + `electron-builder` devDependency)

**Interfaces:**
- Consumes: Task 1's `PORTABLE_EXECUTABLE_DIR` handling.
- Produces: `npm run dist` → `dist/Wallpaper Studio 1.0.0.exe` (portable).

- [ ] **Step 1: Create `electron-builder.yml`**

```yaml
appId: com.wallpaperstudio.app
productName: Wallpaper Studio
asar: false
files:
  - electron/main.js
  - app/**
win:
  target: portable
  icon: app/icon.ico
portable:
  artifactName: ${productName}.${ext}
```

(`asar: false` is deliberate — the server runs under plain Node where asar is unreadable, and PowerShell needs the `.ps1` scripts as real files.)

- [ ] **Step 2: Add script and devDependency to `package.json`**

`"dist": "electron-builder --win portable"` in `scripts`; `electron-builder` added to `devDependencies` (install with `npm install --save-dev electron-builder`).

- [ ] **Step 3: Install**

Run: `npm install` (downloads electron-builder; first build later downloads an Electron dist ~100 MB — expected).

- [ ] **Step 4: Commit**

```bash
git add electron-builder.yml package.json package-lock.json
git commit -m "build: add electron-builder portable target"
```

### Task 3: Build and smoke-test the exe

**Files:**
- Create (build output): `dist/Wallpaper Studio.exe`

**Interfaces:**
- Consumes: Tasks 1–2.

- [ ] **Step 1: Build**

Run: `npm run dist`
Expected: exit 0; `dist/Wallpaper Studio.exe` exists (expect ~90–110 MB).

- [ ] **Step 2: Kill any dev server on 4747, then launch the exe**

`Stop-Process` any `node server.js` process; start `dist/Wallpaper Studio.exe`; wait ~5 s.

- [ ] **Step 3: Smoke-test via HTTP**

Run: `Invoke-RestMethod http://127.0.0.1:4747/api/saved`
Expected: HTTP 200 JSON — proves the exe spawned its bundled server (no system Node required is verified by the spawn method from Task 1).

- [ ] **Step 4: Verify data lands next to the exe**

Check the folder containing the exe for `settings.json` / `Saved Wallpapers/` creation on first write; confirm no new entries were added to `shell:startup`.

- [ ] **Step 5: Commit (gitignore build output)**

Add `dist/` to `.gitignore`; commit any remaining changes.

---

*(Repo note: `E:\Wallpaper engine` is not currently a git repository — initialize one (`git init`) before the first commit in Task 1, with a `.gitignore` covering `node_modules/`, `dist/`, `Saved Wallpapers/`, `app/settings.json`, `app/history.json`.)*
