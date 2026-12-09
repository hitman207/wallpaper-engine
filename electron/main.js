'use strict';

/* Wallpaper Studio - native desktop window (Electron).
 *
 * Single-process architecture: when no background server is running on
 * port 4747, this process starts one IN-PROCESS (app/server.js in library
 * mode - no PowerShell daemons) and owns the tray icon + global hotkeys.
 * When a server is already up (dev autostart / standalone), we ATTACH:
 * window only - the external server's PS daemons own tray + hotkeys.
 */
const { app, BrowserWindow, shell, globalShortcut, dialog } = require('electron');
const http = require('http');
const path = require('path');

const { startServer } = require('../app/server');
const { toAccelerator } = require('./accelerators');
const { createTray } = require('./tray-menu');

// NOTE: app/server.js (standalone) honors a dev-only WPSTUDIO_PORT override;
// this Electron shell does not - server + shell must agree on 4747.
const APP_URL = 'http://localhost:4747';
const SERVER_DIR = path.join(__dirname, '..');
const ICON = path.join(SERVER_DIR, 'app', 'icon.ico');

let win = null;
let tray = null;
let ownMode = false; // true = we started the server in-process (tray + hotkeys ours)

function serverUp() {
  return new Promise((resolve) => {
    const req = http.get(`${APP_URL}/api/saved`, { timeout: 1500 }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
  });
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 900,
    minHeight: 600,
    title: 'Wallpaper Studio',
    icon: ICON,
    backgroundColor: '#0f1115',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  win.setMenuBarVisibility(false);

  // OWN mode only: closing the window hides it; tray Open/Quit stays alive.
  // ATTACH mode: close = quit (external server keeps running, as today).
  win.on('close', (event) => {
    if (ownMode && !app.isQuitting) {
      event.preventDefault();
      win.hide();
    }
  });

  // open external links (e.g. wallhaven.cc) in the default browser, not in-app
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (!url.startsWith(APP_URL)) { shell.openExternal(url); return { action: 'deny' }; }
    return { action: 'allow' };
  });

  win.on('closed', () => { win = null; });

  return win.loadURL(APP_URL).then(() => {
    win.show();
  });
}

// Show the window, recreating it if it was destroyed (tray Open / second launch).
function openWindow() {
  if (win && !win.isDestroyed()) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    return;
  }
  createWindow().catch((e) => console.error('[main] window recreate failed:', e));
}

/* ---------------- hotkeys (OWN mode only) ---------------- */

function registerHotkey(hotkey, urlPath) {
  const accel = toAccelerator(hotkey);
  if (!accel) return; // disabled / invalid / bare key (no modifier) - skip
  const ok = globalShortcut.register(accel, () => {
    fetch(`${APP_URL}${urlPath}`).catch(() => {});
  });
  if (!ok) console.log(`[hotkey] ${accel} is taken by another app - not registered`);
}

// Serialize re-registration: two rapid settings saves would otherwise run
// concurrent unregisterAll → fetch → register chains, and a bad interleaving
// could leave a stale accelerator registered. regChain queues each pass.
// doReregister must never await regChain itself (would deadlock the chain).
let regChain = Promise.resolve();

async function doReregister() {
  globalShortcut.unregisterAll();
  try {
    const res = await fetch(`${APP_URL}/api/settings`);
    if (!res.ok) return;
    const settings = await res.json();
    registerHotkey(settings.hotkey, '/api/hotkey/random');
    registerHotkey(settings.hotkeyPrev, '/api/hotkey/previous');
  } catch { /* server gone / bad JSON - nothing to register */ }
}

// Fire-and-forget (call sites unchanged); errors swallowed per pass.
function reregisterHotkeys() {
  if (!ownMode) return;
  regChain = regChain.then(doReregister).catch(() => {});
}

/* ---------------- startup modes ---------------- */

// ATTACH mode: an external server (standalone node) already owns 4747 and
// its PS daemons own tray + hotkeys. We are just the window.
async function startAttach() {
  console.log('[electron] ATTACH mode: external server on 4747 - window only, no tray/hotkeys.');
  await createWindow();
}

// OWN mode: we started the server in-process. Tray + hotkeys + close-to-tray.
// If tray/hotkey setup throws, fall back to ATTACH-like window behavior
// (close = quit) instead of leaving a headless, un-quit-able process.
async function startOwn() {
  console.log('[electron] OWN mode: in-process server - creating tray + hotkeys.');
  try {
    tray = createTray({
      iconPath: path.join(SERVER_DIR, 'app', 'public', 'logo.png'),
      openWindow,
    });
    console.log('[electron] tray created.');
    reregisterHotkeys();
  } catch (err) {
    console.error('[electron] tray/hotkey setup failed - falling back to window-only mode:', err);
    ownMode = false; // close = quit again; no hidden-to-tray trap
    tray = null;
  }
  await createWindow();
}

async function startup() {
  if (await serverUp()) return startAttach();

  try {
    const res = await startServer({
      onSettingsChange: () => { reregisterHotkeys(); },
      onShutdown: () => { app.quit(); },
      onFatal: (e) => {
        dialog.showErrorBox('Wallpaper Studio', 'Cannot create data folder: ' + (e.message || e));
        app.quit();
      },
    });
    // onFatal already showed the dialog and asked to quit; don't continue
    // with a broken data folder.
    if (!res) return;
    ownMode = true;
    return startOwn();
  } catch (err) {
    // EADDRINUSE despite the probe (race): re-probe once, fall back to attach.
    if (err && err.code === 'EADDRINUSE') {
      if (await serverUp()) return startAttach();
      dialog.showErrorBox('Wallpaper Studio', 'Port 4747 is in use but the server did not answer: ' + (err.message || err));
      return app.quit();
    }
    throw err;
  }
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => { openWindow(); });

  app.whenReady().then(startup).catch((err) => {
    console.error('[electron] startup failed:', err);
  });

  app.on('activate', () => { openWindow(); });

  // OWN mode: nothing below kills the app - the window hides to the tray.
  // ATTACH mode: window-only process, closing the window quits it.
  app.on('window-all-closed', () => {
    if (!ownMode) app.quit();
  });

  app.on('before-quit', () => {
    app.isQuitting = true;
  });

  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
    if (tray) {
      tray.destroy();
      tray = null;
    }
  });
}
