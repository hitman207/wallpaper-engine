'use strict';

/* Wallpaper Studio - Electron tray icon (OWN mode only, i.e. when this
 * Electron process started the background server itself).
 *
 * Mirrors app/tray-icon.ps1 (the standalone-server tray) item for item:
 *   Open Wallpaper Studio / Random wallpaper / Previous wallpaper /
 *   Recent wallpapers (top 10, refreshed every time the menu is shown) /
 *   Auto-change wallpaper toggle / Open wallpapers folder / Quit.
 *
 * All actions go through the HTTP API on localhost:4747 - the API stays the
 * single source of truth, same as the PS tray. Failures are swallowed;
 * failed random/previous show a tray balloon (like the PS balloon tips).
 */

const { app, Tray, Menu, nativeImage } = require('electron');

const BASE = 'http://localhost:4747';

// Small fetch wrapper: returns parsed JSON, or null on ANY failure
// (network error or non-2xx) - callers treat null as "failed", like the
// PS tray's Invoke-Api returning $null.
async function api(path, method = 'GET', body = null) {
  try {
    const opts = { method };
    if (body !== null) {
      opts.headers = { 'Content-Type': 'application/json' };
      opts.body = JSON.stringify(body);
    }
    const res = await fetch(BASE + path, opts);
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

function balloon(tray, content) {
  try {
    tray.displayBalloon({
      title: 'Wallpaper Studio',
      content,
      iconType: 'warning',
    });
  } catch { /* displayBalloon is Windows-only; ignore elsewhere */ }
}

function createTray({ iconPath, openWindow }) {
  let icon = nativeImage.createFromPath(iconPath).resize({ width: 32, height: 32 });
  if (icon.isEmpty()) icon = nativeImage.createEmpty();

  const tray = new Tray(icon);
  tray.setToolTip('Wallpaper Studio');

  // Rebuild the whole context menu from live API state, then pop it up.
  // Called on every right-click so "Recent wallpapers" and the auto-change
  // check state are always fresh (equivalent of the PS menu's add_Opening).
  async function showMenu() {
    const [saved, settings] = await Promise.all([api('/api/saved'), api('/api/settings')]);

    const files = ((saved && saved.files) || []).filter(Boolean).slice(0, 10);

    const recentItems = files.length
      ? files.map((f) => ({
          label: f.name,
          click: () => { api('/api/set', 'POST', { name: f.name }); },
        }))
      : [{ label: '(no saved wallpapers yet)', enabled: false }];

    const template = [
      {
        label: 'Open Wallpaper Studio',
        click: () => { openWindow(); },
      },
      { type: 'separator' },
      {
        label: 'Random wallpaper',
        click: async () => {
          const r = await api('/api/hotkey/random');
          if (!r) balloon(tray, 'Could not change wallpaper. Save some wallpapers first, or the server is not running.');
        },
      },
      {
        label: 'Previous wallpaper',
        click: async () => {
          const r = await api('/api/hotkey/previous');
          if (!r) balloon(tray, 'Nothing to revert to yet. Change your wallpaper at least once first.');
        },
      },
      {
        label: 'Recent wallpapers',
        submenu: recentItems,
      },
      { type: 'separator' },
      {
        label: 'Auto-change wallpaper',
        type: 'checkbox',
        checked: !!(settings && settings.autoChange && settings.autoChange.enabled),
        click: () => {
          if (!settings) return;
          settings.autoChange = settings.autoChange || {};
          settings.autoChange.enabled = !settings.autoChange.enabled;
          api('/api/settings', 'POST', settings);
        },
      },
      {
        label: 'Open wallpapers folder',
        click: () => { api('/api/open-folder', 'POST'); },
      },
      { type: 'separator' },
      {
        label: 'Quit (stop background server)',
        click: () => { app.quit(); },
      },
    ];

    tray.popUpContextMenu(Menu.buildFromTemplate(template));
  }

  // No setContextMenu(): we intercept right-click and build the menu fresh
  // each time (rebuild-before-show, so recent list is never stale).
  tray.on('right-click', () => { showMenu().catch(() => {}); });
  tray.on('double-click', () => { openWindow(); });

  return tray;
}

module.exports = { createTray };
