import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = 'http://localhost:4747';
// 1x1 red pixel PNG
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const SAVE_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'Saved Wallpapers');

async function edit(body) {
  const res = await fetch(`${BASE}/api/edit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  let json = null;
  try { json = await res.json(); } catch {}
  return { status: res.status, json };
}

test('POST /api/edit saves a new -edited file', async () => {
  const { status, json } = await edit({ name: '__tdd_test.png', data: PNG, overwrite: false });
  assert.equal(status, 200);
  assert.match(json.name, /__tdd_test-edited\.png$/);
  assert.ok(fs.existsSync(path.join(SAVE_DIR, json.name)), 'edited file written');
  fs.rmSync(path.join(SAVE_DIR, json.name), { force: true });
});

test('POST /api/edit overwrite:true replaces the original file', async () => {
  const target = path.join(SAVE_DIR, '__tdd_target.jpg');
  fs.writeFileSync(target, Buffer.from('x'));
  const { status, json } = await edit({ name: '__tdd_target.jpg', data: PNG, overwrite: true });
  assert.equal(status, 200);
  assert.equal(json.name, '__tdd_target.png'); // extension follows the new mime
  assert.ok(fs.existsSync(path.join(SAVE_DIR, '__tdd_target.png')));
  assert.ok(!fs.existsSync(target), 'old .jpg removed');
  fs.rmSync(path.join(SAVE_DIR, '__tdd_target.png'), { force: true });
});

test('POST /api/edit neutralizes path traversal (basename only, stays in SAVE_DIR)', async () => {
  const { status, json } = await edit({ name: '../evil.png', data: PNG, overwrite: false });
  assert.equal(status, 200);
  assert.equal(json.name, 'evil-edited.png');
  assert.ok(fs.existsSync(path.join(SAVE_DIR, json.name)));
  fs.rmSync(path.join(SAVE_DIR, json.name), { force: true });
});

test('POST /api/edit rejects unsupported mime types', async () => {
  const { status } = await edit({
    name: '__tdd_test.png',
    data: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=',
    overwrite: false,
  });
  assert.equal(status, 400);
});

test('POST /api/edit rejects missing data', async () => {
  const { status } = await edit({ name: '__tdd_test.png', data: '', overwrite: false });
  assert.equal(status, 400);
});
