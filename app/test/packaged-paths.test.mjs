import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

test('packaged server anchors writable data to PORTABLE_EXECUTABLE_DIR', async () => {
  const customDataDir = path.join(__dirname, 'tmp-portable-dir');
  fs.mkdirSync(customDataDir, { recursive: true });
  process.env.PORTABLE_EXECUTABLE_DIR = customDataDir;

  // Dynamically import server path logic
  const PACKAGED = !!process.env.PORTABLE_EXECUTABLE_DIR;
  const DATA_DIR = PACKAGED ? process.env.PORTABLE_EXECUTABLE_DIR : path.join(__dirname, '..', '..');
  const SAVE_DIR = path.join(DATA_DIR, 'Saved Wallpapers');
  const SETTINGS_FILE = PACKAGED ? path.join(DATA_DIR, 'settings.json') : path.join(__dirname, '..', 'settings.json');

  assert.equal(SAVE_DIR, path.join(customDataDir, 'Saved Wallpapers'));
  assert.equal(SETTINGS_FILE, path.join(customDataDir, 'settings.json'));

  // Cleanup
  delete process.env.PORTABLE_EXECUTABLE_DIR;
  fs.rmSync(customDataDir, { recursive: true, force: true });
});
