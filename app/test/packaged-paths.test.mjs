import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.join(__dirname, '..');
const { resolvePaths } = require(path.join(APP_DIR, 'paths.js'));

test('dev mode keeps the historical app-dir layout', () => {
  const p = resolvePaths({ env: {}, dirname: APP_DIR });
  assert.equal(p.PACKAGED, false);
  assert.equal(p.DATA_DIR, path.join(APP_DIR, '..'));
  assert.equal(p.SAVE_DIR, path.join(APP_DIR, '..', 'Saved Wallpapers'));
  assert.equal(p.SETTINGS_FILE, path.join(APP_DIR, 'settings.json'));
  assert.equal(p.HISTORY_FILE, path.join(APP_DIR, 'history.json'));
  assert.equal(p.PS_SCRIPT, path.join(APP_DIR, 'set-wallpaper.ps1'));
  assert.equal(p.HOTKEY_SCRIPT, path.join(APP_DIR, 'hotkey-listener.ps1'));
});

test('packaged mode anchors writable data to PORTABLE_EXECUTABLE_DIR', () => {
  const fakeExeDir = path.join(__dirname, 'tmp-portable-dir');
  const p = resolvePaths({ env: { PORTABLE_EXECUTABLE_DIR: fakeExeDir }, dirname: APP_DIR });
  assert.equal(p.PACKAGED, true);
  assert.equal(p.DATA_DIR, fakeExeDir);
  assert.equal(p.SAVE_DIR, path.join(fakeExeDir, 'Saved Wallpapers'));
  assert.equal(p.SETTINGS_FILE, path.join(fakeExeDir, 'settings.json'));
  assert.equal(p.HISTORY_FILE, path.join(fakeExeDir, 'history.json'));
  // Generated PowerShell scripts must live in DATA_DIR when packaged: the
  // detached server outlives Electron and the temp extraction dir may be
  // cleaned up while it is still running.
  assert.equal(p.PS_SCRIPT, path.join(fakeExeDir, 'set-wallpaper.ps1'));
  assert.equal(p.HOTKEY_SCRIPT, path.join(fakeExeDir, 'hotkey-listener.ps1'));
});
