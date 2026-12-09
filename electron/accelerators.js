'use strict';

// Maps settings-stored hotkey objects ({ enabled, ctrl, alt, shift, key })
// to Electron accelerator strings for globalShortcut.register().
//
// A bare letter must never be registered (it would swallow that key
// system-wide), matching the legacy PS RegisterHotKey rule: at least one
// of ctrl/alt/shift must be set.

const keyPattern = /^([A-Z0-9]|F([1-9]|1[0-2]))$/;

function toAccelerator(hotkey) {
  if (!hotkey || typeof hotkey !== 'object') return null;
  if (!hotkey.enabled) return null;
  if (typeof hotkey.key !== 'string' || !keyPattern.test(hotkey.key)) return null;
  if (!hotkey.ctrl && !hotkey.alt && !hotkey.shift) return null;

  const parts = [];
  if (hotkey.ctrl) parts.push('Control');
  if (hotkey.alt) parts.push('Alt');
  if (hotkey.shift) parts.push('Shift');
  parts.push(hotkey.key);
  return parts.join('+');
}

module.exports = { toAccelerator, keyPattern };
