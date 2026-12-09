const path = require('path');

// Shared path resolution so tests can exercise the same logic as the server.
// When running from the electron-builder portable exe, the app dir is a temp
// extraction; keep all writable data next to the exe instead.
function resolvePaths({ env = {}, dirname }) {
  const PACKAGED = !!env.PORTABLE_EXECUTABLE_DIR;
  const DATA_DIR = PACKAGED ? env.PORTABLE_EXECUTABLE_DIR : path.join(dirname, '..');
  return {
    PACKAGED,
    DATA_DIR,
    SAVE_DIR: path.join(DATA_DIR, 'Saved Wallpapers'),
    SETTINGS_FILE: PACKAGED ? path.join(DATA_DIR, 'settings.json') : path.join(dirname, 'settings.json'),
    HISTORY_FILE: PACKAGED ? path.join(DATA_DIR, 'history.json') : path.join(dirname, 'history.json'),
    PS_SCRIPT: path.join(PACKAGED ? DATA_DIR : dirname, 'set-wallpaper.ps1'),
    HOTKEY_SCRIPT: path.join(PACKAGED ? DATA_DIR : dirname, 'hotkey-listener.ps1'),
  };
}

module.exports = { resolvePaths };
