# Watermark Remover Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a "Watermark" tool to the image editor: drag a box over a watermark, hit Apply, and a patch-based texture-synthesis fill heals the area from surrounding pixels.

**Architecture:** Pure-JS inpainting engine in a new DOM-free file `app/public/editor-inpaint.js` (pyramid + PatchMatch-lite over RGBA arrays), loaded by `<script>` before `app.js`. The editor tool reuses the censor tool's box-drag pattern (generalized to work on any box list) and a new options pane with progress bar. Saving goes through the existing `/api/edit` endpoint unchanged.

**Tech Stack:** Vanilla JS (zero dependencies), Node `node:test` for the engine, browser E2E via `http://localhost:4747`.

**Spec:** `docs/superpowers/specs/2026-12-09-watermark-remover-design.md`

## Global Constraints

- Zero dependencies: no new npm packages, no server changes, no network calls.
- Not a git repo: there are NO commit steps. After each task, append a one-line DONE entry to `.superpowers/sdd/2026-12-09-image-editor/progress.md` instead.
- All verification runs with `node` directly (never `npm.ps1` — execution policy blocks it).
- The dev server runs at `http://localhost:4747` (background shell); browser E2E uses it.
- UI copy follows existing editor style (lowercase hints, `opt-btn primary` apply buttons).

## Review Focus

- **Box touching the image edge** (e.g. corner logo): engine must clamp and still fill from the available side. Pinned by Task 1 edge-mask test.
- **Fractional box coords** (drags produce floats): wrapper must clamp/round to integer pixels without throwing. Pinned by Task 1 fractional-box test.
- **Apply with zero boxes / double-apply while busy**: must no-op, never snapshot or corrupt undo state. Pinned by Task 2 E2E.
- **Undo after healing**: Ctrl+Z must restore the exact pre-heal image. Pinned by Task 2 E2E.
- **Save with pending (unapplied) boxes**: save must heal them first, never write a file with the watermark still there. Pinned by Task 3 E2E.

---

### Task 1: Inpaint engine (`editor-inpaint.js`)

**Files:**
- Create: `app/public/editor-inpaint.js`
- Test: `app/test/inpaint.test.mjs`

**Interfaces:**
- Consumes: nothing (DOM-free, no globals except its own).
- Produces (both globals, no modules):
  - `async function inpaintRegion(rgba, width, height, mask, onProgress) => Promise<{ data }>`
    - `rgba`: `Uint8ClampedArray` (RGBA, length = width*height*4) — NOT mutated; result returned.
    - `mask`: `Uint8Array` (length = width*height; 1 = hole to fill, 0 = known source).
    - `onProgress(f)` called with 0..1 between passes.
  - `async function inpaintImageData(imageData, box, onProgress) => Promise<void>`
    - `imageData`: a live `ImageData`; `box`: `{x, y, w, h}` in image coords, may be fractional/out of bounds.
    - Extracts the context region (box expanded by max(w,h), clamped to image), builds the hole mask, runs `inpaintRegion`, writes healed pixels back into `imageData`. Fractional coords rounded, clamped so x≥0, y≥0, x+w≤width, y+h≤height.

- [ ] **Step 1: Write the failing test** — `app/test/inpaint.test.mjs`. Load the script text and evaluate it (it defines globals, not modules):

```js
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
```

- [ ] **Step 2: Run test, verify it fails** — `node --test app/test/inpaint.test.mjs` → FAIL (file not found).
- [ ] **Step 3: Implement `app/public/editor-inpaint.js`.** Algorithm the tests do not determine — pyramid + PatchMatch-lite, these constants pinned:
  - Context = box expanded by `max(box.w, box.h)` on every side, clamped to image bounds.
  - Pyramid: halve (2×2 box downscale) until hole ≤ 16 px on its long side, max 6 levels.
  - Coarsest level init: hole pixels = iterative boundary diffusion (average of adjacent known/filled pixels, ~20 sweeps).
  - Per level: 4 PatchMatch passes (alternating scan order). Each hole pixel keeps a source offset; candidates = propagate from left/up neighbors (or right/down on reversed passes) + 1 random search; score = SSD of 7×7 (radius 3) neighborhood vs source patch (source pixels must be mask==0 or already filled at this level); copy best source pixel. Outside context = skip candidates.
  - Level transition: upsample hole region bilinear into next level, then restore known pixels from that level's original.
  - Final: bilinear-upsample result, write only hole pixels with 1px feather blend at hole border.
  - Between every pass: `await new Promise(r => setTimeout(r, 0))` and call `onProgress`.
- [ ] **Step 4: Run test, verify pass** — same command, 4/4 PASS.
- [ ] **Step 5: Append DONE line to the ledger.**

### Task 2: Watermark tool UI + apply

**Files:**
- Modify: `app/public/app.js` (lines: 740-749 ED_TOOLS; 754-765 `ed` state; 849 edOpen reset; 873 edClose dirty; 904-987 edRenderOptions; 1128-1136 outline draw; 1201-1218 overlay; 1221-1236 edCensorHit; 1244-1259 mousedown; 1279-1298 mousemove; 1322-1328 edRemoveSelectedBox; 1387 Delete key)
- Modify: `app/public/index.html` (~line 328: add `<script src="editor-inpaint.js"></script>` before app.js)
- Modify: `app/public/style.css` (end of `/* Image editor */` section)

**Interfaces:**
- Consumes: `inpaintImageData(imageData, box, onProgress)` from Task 1.
- Produces: tool id `'wm'`; `ed.wmBoxes` (array of `{x, y, w, h}` floats, image coords); `edApplyWm(force)` async (skips the large-area confirm when `force`); module-level `edWmBusy` boolean; `edBoxHit(boxes, pt)` (generalization of `edCensorHit`); `edDrawBoxOutline(ctx, box, selected)` (extracted from `edDrawCensorBox`'s isLive block).

- [ ] **Step 1: Wire the tool.** Add `['wm', '🩹', 'Watermark']` after the censor entry in `ED_TOOLS`; add `wmBoxes: [],` to `ed`; reset `ed.wmBoxes = []` in `edOpen` (line 849 area) and include `|| ed.wmBoxes.length > 0` in `edClose`'s dirty check; add `else if (t === 'wm') edRenderWmOptions();` in `edRenderOptions`; add the `<script>` tag in `index.html`.
- [ ] **Step 2: Generalize box plumbing.** Rename `edCensorHit(pt)` → `edBoxHit(boxes, pt)` (update the mousedown call site to pass `ed.censorBoxes`); extract the `isLive` outline block of `edDrawCensorBox` (lines 1128-1135) into `edDrawBoxOutline(ctx, box, selected)` (selected = index match vs current tool's list) and call it from both censor and wm paths; in `edRenderOverlay` add `if (ed.tool === 'wm') for (const box of ed.wmBoxes) edDrawBoxOutline(edOvCtx, box, ed.selectedBox === ed.wmBoxes.indexOf(box));`; change mousedown branch condition to `ed.tool === 'censor' || ed.tool === 'wm'` with `const boxes = ed.tool === 'censor' ? ed.censorBoxes : ed.wmBoxes` (new-box creation keeps style/strength/stamp only for censor); same for the mousemove drag branch and `edRemoveSelectedBox`; Delete key handler condition becomes `ed.tool === 'censor' || ed.tool === 'wm'`.
- [ ] **Step 3: Options pane + progress bar.** `edRenderWmOptions()`: hint "Drag a box over the watermark, then Remove."; Apply button (`opt-btn primary`, text "Remove watermark", click → `edApplyWm(false)`); a `.ed-progress` div (`.ed-progress-fill` span inside, hidden by default). CSS: bar full width, 6px tall, rounded, fill uses `var(--accent)`.
- [ ] **Step 4: `edApplyWm(force)`.** Module-level `let edWmBusy = false`. Guards: no boxes → return; `edWmBusy` → return. If `!force` and total box area > 15% of image area → `confirm('Large selection — healing may take a while. Continue?')`. Then: `edSnapshot()`; `edWmBusy = true`; show progress bar; `const img = edCtx.getImageData(0, 0, edCanvas.width, edCanvas.height)`; loop boxes calling `await inpaintImageData(img, box, f => setProgress((i + f) / n))`; `edCtx.putImageData(img, 0, 0)`; `finally { edWmBusy = false; hide bar; }`; clear `ed.wmBoxes`, `ed.selectedBox = -1`, `edRenderOverlay()`.
- [ ] **Step 5: Syntax check** — `node --check app/public/app.js && node --check app/public/editor-inpaint.js` → clean.
- [ ] **Step 6: Browser E2E** (tab at `http://localhost:4747`, one `evaluate` script):
  1. `await edOpen('qwen-image-2.1-202098152.png')`; `edSetTool('wm')`.
  2. Draw a white brush stroke: `edSetTool('brush')`, `edBrushDown({x: 660, y: 380})`, `edBrushMove({x: 680, y: 380})`, then read center pixel ≈ white `[255,255,255]`.
  3. Back to `edSetTool('wm')`; push a box over the stroke: `ed.wmBoxes.push({x: 640, y: 360, w: 60, h: 40})`.
  4. `await edApplyWm(true)`; assert healed pixel is NOT white and differs from `[255,255,255]` by >40 in some channel; `ed.wmBoxes.length === 0`; progress bar hidden.
  5. `await edUndo()`; center pixel is white again. Also: `edApplyWm(true)` with empty boxes returns without adding undo history (`ed.undoStack.length` unchanged).
- [ ] **Step 7: Ledger DONE line.**

### Task 3: Save integration + docs

**Files:**
- Modify: `app/public/app.js` (`edSave`, lines 1348-1364)
- Modify: `README.md` (editor feature bullet)

**Interfaces:**
- Consumes: `edApplyWm(force)`, `ed.wmBoxes`, `edWmBusy` from Task 2.
- Produces: `edSave(overwrite)` heals pending watermark boxes before encoding.

- [ ] **Step 1:** In `edSave`, before `edPrepareCanvasForSave()`: if `ed.wmBoxes.length && edWmBusy` → `toast('Wait for healing to finish', true); return;` if `ed.wmBoxes.length` → `await edApplyWm(true)` (force: no confirm when saving).
- [ ] **Step 2: Syntax check** — `node --check app/public/app.js` → clean.
- [ ] **Step 3: Browser E2E** — open editor on `qwen-image-2.1-202098152.png`, add a wm box, click the real `#edSaveNew` button, wait ~3 s, then verify via `/api/saved` that a new `-edited` file appeared and (via reading the saved file's dimensions + spot-checking the editor canvas before close) the box list was cleared. Clean up test-edited files afterwards.
- [ ] **Step 4: README** — extend the editor bullet with "watermark remover (content-aware heal)".
- [ ] **Step 5: Ledger DONE line + final sweep note.**
