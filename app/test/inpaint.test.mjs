import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
const src = readFileSync(new URL('../public/editor-inpaint.js', import.meta.url), 'utf8');
const { inpaintRegion } = new Function(src + '\nreturn { inpaintRegion };')();

const px = (d, w, x, y) => { const i = (y * w + x) * 4; return [d[i], d[i+1], d[i+2]]; };
function rectMask(w, h, x0, y0, x1, y1) {
  const m = new Uint8Array(w * h);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) m[y * w + x] = 1;
  return m;
}

test('solid image: hole fills with the exact solid color', async () => {
  const w = 32, h = 32;
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < d.length; i += 4) { d[i] = 200; d[i+1] = 150; d[i+2] = 100; d[i+3] = 255; }
  const out = await inpaintRegion(d, w, h, rectMask(w, h, 8, 8, 24, 24));
  for (let y = 8; y < 24; y += 4) for (let x = 8; x < 24; x += 4)
    assert.deepEqual(px(out.data, w, x, y), [200, 150, 100]);
});

test('horizontal gradient: hole center continues the gradient (±30)', async () => {
  const w = 64, h = 64;
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; d[i] = x * 4; d[i+3] = 255; }
  const out = await inpaintRegion(d, w, h, rectMask(w, h, 24, 24, 40, 40));
  const [r] = px(out.data, w, 32, 32);           // expected ≈ 128
  assert.ok(Math.abs(r - 128) <= 30, `red=${r}`);
});

test('mask touching the image edge does not throw and fills', async () => {
  const w = 32, h = 32;
  const d = new Uint8ClampedArray(w * h * 4).fill(90);
  for (let i = 3; i < d.length; i += 4) d[i] = 255;
  const out = await inpaintRegion(d, w, h, rectMask(w, h, 0, 0, 8, 32)); // left edge
  assert.equal(px(out.data, w, 4, 16)[0], 90);
});

test('fractional, out-of-bounds box is clamped by inpaintImageData', async () => {
  const { inpaintImageData } = new Function(src + '\nreturn { inpaintImageData };')();
  const w = 32, h = 32;
  const img = { data: new Uint8ClampedArray(w * h * 4).fill(77), width: w, height: h };
  for (let i = 3; i < img.data.length; i += 4) img.data[i] = 255;
  await inpaintImageData(img, { x: -2.7, y: 20.3, w: 10.9, h: 50 }); // extends past bottom
  for (let y = 20; y < Math.min(31, h); y += 3)
    assert.equal(px(img.data, w, 3, y)[0], 77);   // filled with the solid color
});
