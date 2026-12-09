/* Wallpaper Studio - native desktop window (Electron).
 * The background server (app/server.js) keeps doing all the real work;
 * this is just the app window that replaces the old Edge app-mode window.
 * If the server isn't running yet, we start it hidden.
 */
const { app, BrowserWindow, shell } = require('electron');
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

const APP_URL = 'http://localhost:4747';
const SERVER_DIR = path.join(__dirname, '..');
const ICON = path.join(SERVER_DIR, 'app', 'icon.ico');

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

async function ensureServer() {
  for (let i = 0; i < 40; i++) {
    if (await serverUp()) return true;
    if (i === 0) {
      if (app.isPackaged) {
        // Packaged exe: start the bundled server with Electron's own Node
        // (no system Node required). app/ ships as plain files (asar: false).
        // WPSTUDIO_HIDDEN stops the server also opening its own browser window.
        spawn(process.execPath, [path.join(__dirname, '..', 'app', 'server.js')], {
          env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', WPSTUDIO_HIDDEN: '1' },
          detached: true, stdio: 'ignore', windowsHide: true,
        }).unref();
      } else {
        // dev: start the background server hidden (same launcher the autostart uses)
        spawn('wscript.exe', [path.join(SERVER_DIR, 'app', 'start-hidden.vbs')],
          { detached: true, stdio: 'ignore', windowsHide: true }).unref();
      }
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

async function createWindow() {
  const win = new BrowserWindow({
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

  // open external links (e.g. wallhaven.cc) in the default browser, not in-app
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (!url.startsWith(APP_URL)) { shell.openExternal(url); return { action: 'deny' }; }
    return { action: 'allow' };
  });

  await win.loadURL(APP_URL);
  win.show();
}

app.whenReady().then(async () => {
  await ensureServer();
  await createWindow();

  app.on('activate', async () => {
    if (BrowserWindow.getAllWindows().length === 0) await createWindow();
  });
});

// Closing the window quits the app UI only - the background server,
// tray icon and global hotkeys keep running (same as before).
app.on('window-all-closed', () => app.quit());
