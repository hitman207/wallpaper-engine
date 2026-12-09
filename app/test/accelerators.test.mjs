import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { toAccelerator, keyPattern } = require('../../electron/accelerators.js');

test('toAccelerator maps ctrl+alt+R to Control+Alt+R', () => {
  assert.equal(
    toAccelerator({ enabled: true, ctrl: true, alt: true, shift: false, key: 'R' }),
    'Control+Alt+R'
  );
});

test('toAccelerator maps alt+R to Alt+R', () => {
  assert.equal(
    toAccelerator({ enabled: true, ctrl: false, alt: true, shift: false, key: 'R' }),
    'Alt+R'
  );
});

test('toAccelerator maps ctrl+alt+shift+F5 to Control+Alt+Shift+F5', () => {
  assert.equal(
    toAccelerator({ enabled: true, ctrl: true, alt: true, shift: true, key: 'F5' }),
    'Control+Alt+Shift+F5'
  );
});

test('toAccelerator returns null for bare letter (no modifiers)', () => {
  assert.equal(
    toAccelerator({ enabled: true, ctrl: false, alt: false, shift: false, key: 'R' }),
    null
  );
});

test('toAccelerator returns null when disabled', () => {
  assert.equal(toAccelerator({ enabled: false, ctrl: true, alt: true, key: 'R' }), null);
});

test('toAccelerator returns null for invalid key', () => {
  assert.equal(toAccelerator({ enabled: true, ctrl: true, alt: true, key: 'Space' }), null);
});

test('toAccelerator returns null for missing key', () => {
  assert.equal(toAccelerator({ enabled: true, ctrl: true, alt: true }), null);
});

test('keyPattern accepts F12, single digit, and letters', () => {
  assert.equal(keyPattern.test('F12'), true);
  assert.equal(keyPattern.test('5'), true);
  assert.equal(keyPattern.test('A'), true);
});

test('keyPattern rejects F13 and lowercase keys', () => {
  assert.equal(keyPattern.test('F13'), false);
  assert.equal(keyPattern.test('space'), false);
});
