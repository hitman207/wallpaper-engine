# Implementation Plan — Image Editor for Saved Wallpapers

Date: 2026-12-09 · Design: `docs/image-editor-design.md` (approved)
Working dir: `E:\Wallpaper engine` (not a git repo — no commits; verify each task instead)

## Conventions used everywhere

- UI helpers already in `app/public/app.js`: `const $ = (sel) => document.querySelector(sel)` (line 2),
  `toast(msg, isError)` (line 63), `api(path, opts)` (line 72), `fmtSize(bytes)` (line 298).
- Zen theme: style with CSS vars (`--panel`, `--border`, `--text`, `--muted`, `--accent`, `--radius`).
- All editor code lives in ONE new IIFE-ish section at the bottom of `app/public/app.js`,
  prefix every editor-only function name with `ed` (e.g. `edOpen`, `edSnapshot`) to avoid collisions.
- Verification per task: `node --check` for JS files; for UI, open Electron window
  (`E:\Wallpaper engine\node_modules\electron\dist\electron.exe E:\Wallpaper engine\electron\main.js`)
  and exercise the feature by hand.

---

## Task 1 — Server: `POST /api/edit` endpoint

File: `app/server.js` (add right after the existing `/api/delete` handler, ~line 800).

Interface:
```js
// POST /api/edit  body: { name: string, data: string(base64 data URL), overwrite: bool }
// -> 200 { ok: true, name: "<written file name>" }
// -> 400 on missing/invalid name or data; -> 404 if overwrite target missing
```
Behavior:
- Reuse the existing `safeName`-style guard used by `/api/delete` (`path.join(SAVE_DIR, name)` must
  resolve inside `SAVE_DIR`).
- Parse mime from the data URL: allow `image/jpeg`, `image/png`, `image/webp` only → extension
  `.jpg`/`.png`/`.webp`. Anything else → 400.
- Max decoded size 50 MB → 413.
- `overwrite: true`: write over `<name>` itself, but force the extension to match the mime
  (e.g. editing `foo.jpg` and canvas emits PNG → write `foo.png` and delete `foo.jpg`).
- `overwrite: false` (default): write `<basename>-edited.<ext>`; if taken, reuse the existing
  `uniqueName(SAVE_DIR, destName)` helper (line ~208 area).
- Write with `fs.writeFileSync(path.join(SAVE_DIR, finalName), Buffer.from(b64, 'base64'))`.

Test:
```powershell
$b64 = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
Invoke-WebRequest -Uri http://localhost:4747/api/edit -Method POST -ContentType 'application/json' `
  -Body ('{"name":"pixel.png","data":"' + $b64 + '","overwrite":false}')
# expect 200 and E:\Wallpaper engine\Saved Wallpapers\pixel-edited.png to exist; then delete it
```
Also `node --check app\server.js`.

---

## Task 2 — Markup: editor modal in `app/public/index.html`

Insert after the settings modal (after line ~`</div>` closing `settingsModal`, before the toast div
if later — check file end; place right before `<!-- TOAST -->`).

Structure (ids all prefixed `ed`):
```html
<div id="editorModal" class="modal hidden">
  <div class="modal-backdrop" data-close-editor></div>
  <div class="modal-body editor-body">
    <button class="modal-close" id="edClose">✕</button>
    <div class="editor-topbar">
      <span id="edTitle" class="editor-title">Editor</span>
      <button id="edUndo" class="mini-btn" title="Undo">↩ Undo</button>
      <button id="edRedo" class="mini-btn" title="Redo">↪ Redo</button>
      <span class="editor-spacer"></span>
      <button id="edCancel" class="btn ghost">Cancel</button>
      <button id="edSaveNew" class="btn">💾 Save as new</button>
      <button id="edOverwrite" class="btn primary">Overwrite</button>
    </div>
    <div class="editor-workspace">
      <div class="editor-tools" id="edTools"><!-- icon buttons injected by app.js --></div>
      <div class="editor-canvas-wrap" id="edCanvasWrap">
        <canvas id="edCanvas"></canvas>
        <canvas id="edOverlay"></canvas>   <!-- censor-box overlay, same size -->
      </div>
      <div class="editor-options" id="edOptions"><!-- per-tool options injected --></div>
    </div>
  </div>
</div>
```
No behavior in this task; just markup. Verify: page still loads with no JS errors.

---

## Task 3 — Styles: editor chrome in `app/public/style.css`

Append an `/* ===== IMAGE EDITOR ===== */` section:
- `.editor-body`: full-viewport-ish modal (width 94vw, height 92vh), flex column.
- `.editor-topbar`: flex row, gap, bottom border `1px solid var(--border)`.
- `.editor-workspace`: flex row, `1 1 auto`, min-height 0.
- `.editor-tools` / `.editor-options`: width 64px / 220px, `var(--panel)` background, column flex,
  scrollable; `.editor-tool` icon buttons 44×44, `.editor-tool.active` gets `var(--accent)` outline.
- `.editor-canvas-wrap`: `flex 1`, overflow auto, checkered backdrop
  (`background-image` with two `conic-gradient` stops like a transparency grid), center canvas;
  `#edCanvas, #edOverlay { position:absolute; inset:0; }` inside a relatively-positioned
  `#edInner` wrapper sized to the scaled image (app.js sets its width/height).
- Inputs/selects inside options reuse existing settings styling (`.settings-section input` look) —
  match with `.editor-options input[type=range]`, `.editor-options select` rules.

Verify: open app, no visual regressions in main UI.

---

## Task 4 — Core: state, open/close, fit-to-view, undo/redo

File: `app/public/app.js`, new section at bottom.

State + functions (exact names):
```js
const ED_TOOLS = ['move','crop','resize','rotate','censor','brush','text','adjust'];
const ed = {
  open: false, name: '', mime: 'image/jpeg',
  tool: 'move',
  scale: 1,                 // display scale (fit-to-view)
  undoStack: [], redoStack: [],   // ImageBitmap-ish snapshots as dataURL strings (cap 20)
  crop: null,               // {x,y,w,h} image coords while dragging
  censorBoxes: [],          // {x,y,w,h,style,strength} image coords
  censorDraft: null, stamp: null,
  brush: { color: '#ff3355', size: 12, drawing: false },
  text: { value: '', size: 48, color: '#ffffff' },
  adjust: { brightness: 100, contrast: 100, saturation: 100 }, // percent
};
function edOpen(fileName)      // load `/files/<name>` into Image, draw to #edCanvas at native
                               // size, edFit(), show modal, set ed.name/ed.mime (from ext)
function edClose()             // hide modal, clear stacks; confirm() if unsaved changes
function edFit()               // scale = min(wrapW/w, wrapH/h, 1); size #edInner + overlay
function edSnapshot()          // push canvas.toDataURL() onto undoStack (cap 20), clear redoStack
function edUndo() / edRedo()   // swap dataURLs, redraw; disable buttons when empty
function edSetTool(t)          // switch active tool, rebuild options panel, reset in-progress
                               // crop/censorDraft
function edRender()            // drawImage of current bitmap + apply nothing else; called after
                               // every mutation
```
- Keep an offscreen "source" canvas as ground truth; `#edCanvas` is the working raster.
- Convert pointer coords → image coords: `(e.clientX - rect.left) / ed.scale` where rect is
  `#edInner.getBoundingClientRect()`.
- `Esc` closes when editor open; wire into the existing keydown handler (line ~738 pattern) BEFORE
  the modal check (editor modal takes priority).

Verify: Edit button (added in Task 8 — temporarily test via console `edOpen('<some saved file>')`)
opens the image, fit works on resize, undo/redo round-trips a test draw.

---

## Task 5 — Geometry tools: crop, resize, rotate/flip

- **Crop**: on canvas pointerdown/move/up (only when `ed.tool==='crop'`) track `ed.crop` in image
  coords; draw marching-ants rect on `#edOverlay` + dim outside area. Options panel shows live
  W×H and **Apply** (→ `edSnapshot()`; new offscreen canvas of crop size, `drawImage` source
  region, replace working canvas, `edFit()`) and **Cancel**.
- **Resize**: options panel with W input, H input, 🔗 aspect-lock checkbox (default on, ratio from
  current canvas). Apply → `edSnapshot()`; scale via second canvas `drawImage` smoothing enabled.
- **Rotate/flip**: options panel with 5 buttons: ↻ 90°, ↺ 90°, 180°, flip H, flip V. Each
  `edSnapshot()`s then transforms via the standard rotate/flip `drawImage` matrix dance
  (for 90/270 swap canvas dimensions).
- All operate on the working canvas; overlay cleared after apply.

Verify: crop a corner off, resize to 50%, rotate 90 + flip, then undo ×4 restores original.

---

## Task 6 — Censor tool (the expanded spec)

Options panel (state lives in `ed.censorStyle = { style:'mosaic', strength:12, stamp:false }`):
- Style select: Mosaic / Blur / Black / Gray.
- Strength range 1–100 with live label; meaning per style: mosaic = pixel block size 4–32 (map
  range 1–100 → 4+((v-1)/99)*28), blur radius 2–20, black/gray = opacity 50–100%.
- ☑ Stamp mode checkbox.

Drawing/objects:
- pointerdown on canvas with censor tool → new box `{x,y,w:0,h:0,style,strength}` appended to
  `ed.censorBoxes`, drag updates its `w/h`; if `stamp` and a previous box exists, clone its
  `w/h/style/strength` at the pointer and let drag **move** it instead.
- `#edOverlay` renders ALL boxes: mosaic = pre-rendered pixelated thumbnail via a scratch canvas;
  blur = `ctx.filter='blur(Npx)'` on the region; black/gray = fill with alpha / grayscale
  (`ctx.filter='grayscale(1)'` + alpha fill).
- Hit-test on pointerdown for move (inside existing box → drag it), resize (within 8 px of a
  corner → drag that corner), select (click → `ed.selectedBox = i`); `Delete` key removes selected;
  small ✕ button drawn on selected box's top-right corner also removes.
- **Apply Censor** button in options → `edSnapshot()` then bake every box into the working canvas
  (same rendering as overlay but onto source), clear `ed.censorBoxes`.

Verify: censor 3 regions with different styles; move/resize one; stamp a row of boxes; delete one;
Apply; undo reverts the bake but boxes were cleared (acceptable, per design).

---

## Task 7 — Brush, text, adjust

- **Brush**: options = color input + thickness range 2–60. pointerdown → `edSnapshot()` once per
  stroke; freehand `lineTo` with `lineCap/lineJoin='round'`.
- **Text**: options = text input, size range 12–200, color. **Add** button renders the text at
  canvas center via `fillText` (`edSnapshot()` first). While tool = `text`, boxes of existing text
  aren't tracked (single-shot add); moving = use Move tool note in helper line (acceptable for v1).
- **Adjust**: three ranges brightness/contrast/saturation 0–200 (%). Live preview via
  `#edCanvas.style.filter = 'brightness(x%) contrast(y%) saturate(z%)'` — NOT baked until save.
  **Bake** button applies the filter to pixels (offscreen canvas with `ctx.filter` set, drawImage,
  reset style filter) so the histogram-visible result is what saves.

Verify: draw a stroke, add text, tweak sliders (visual only), Bake → filter persists, undo works.

---

## Task 8 — Wiring: Edit buttons + save flow

- `addSavedCard` (`app/public/app.js` line ~263): add an **Edit** mini-btn between Preview and
  Delete:
  ```html
  <button class="mini-btn" data-act="edit">Edit</button>
  ```
  handler: `e.stopPropagation(); edOpen(file.name);`
- Preview modal (`index.html` `.modal-actions`, line ~178): add
  `<button id="btnEdit" class="btn hidden">✏ Edit</button>`; in `openModal()` (line ~389) show it
  only when `item.isLocal`; click → `closeModal(); edOpen(item.localName);`
- Save flow:
  ```js
  async function edSave(overwrite)  // bake censor boxes if any remain + adjust filter,
                                    // canvas.toBlob(mime, 0.92) -> FileReader -> dataURL,
                                    // POST /api/edit { name: ed.name, data, overwrite },
                                    // toast, edClose(), loadSaved(); loadRight();
  ```
  `edSaveNew` → `edSave(false)`, `edOverwrite` → `edOverwrite` button asks
  `confirm('Overwrite "<name>"? This cannot be undone.')` then `edSave(true)`.
  `edCancel`/`edClose` → `edClose()`.

Verify end-to-end in the Electron window: Saved tab → Edit → crop + censor + text → Save as new →
new card appears named `<name>-edited.<ext>`; open it → Edit → Overwrite → file replaced.

---

## Task 9 — README + final sweep

- README: new "Image editor" section under features — tool list, censor options, save-as-new vs
  overwrite, `Esc`/`Delete` keys.
- Final checks: `node --check` on `app/server.js` and `app/public/app.js`; restart server
  (kill `D:\Aplications\node.exe` node procs → `wscript.exe app\start-hidden.vbs`); relaunch
  Electron; run the full manual pass of Tasks 4–8 once more.
