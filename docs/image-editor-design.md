# Image Editor for Saved Wallpapers — Design

Date: 2026-12-09 · Status: **Approved** (krush) · Size: medium feature (short doc)

## Intent & why

Saved wallpapers land as-is, but monitors, watermarks, and NSFW content need cleanup.
krush wants to edit saved images inside the app (zero new software): crop, resize,
censor, plus my chosen extras. It must stay zero-dependency (Node + Electron only)
and match the zen UI.

## Goals / Non-goals

- ✅ In-app canvas editor: crop, resize (aspect lock), rotate/flip, brush, text,
  brightness/contrast/saturation, full censor tool (below), undo/redo.
- ✅ Save as new file (`<name>-edited.<ext>`) or overwrite original, in
  `E:\Wallpaper engine\Saved Wallpapers`.
- ✅ Entry points: **Edit** button on Saved-tab cards and in the preview modal.
- ❌ No auto face-detection (needs ML libs — breaks zero-dep rule).
- ❌ No layer system, filters gallery, or animation/GIF frame editing.

## Constraints

- Zero dependencies (no image libraries). All editing is client-side canvas + CSS filters.
- Files served at `/files/<name>`; server endpoints under `/api/*` in `app/server.js`.
- UI must follow zen theme vars (`--panel`, `--border`, `--text`, `--accent`, density).

## Approaches (considered → picked)

1. **In-app canvas modal** (picked) — canvas natively does everything; app already
   serves the files; keeps the standalone goal. New endpoint `/api/edit` writes result.
2. Server-side processing (sharp/imagemagick) — heavy deps, breaks zero-dep. ✗
3. Launch external app (Paint.NET etc.) — breaks standalone/self-contained goal. ✗

## Design

### UI

- **Editor modal** (`#editorModal`) over the main UI, image centered on a canvas
  (fit-to-view scaled), toolbar on the left (icon buttons), context options panel
  on the right (changes with active tool), top bar: **Undo / Redo / Cancel / Save as
  new / Overwrite**.
- Tools (single-select, `Esc` deselects):

| Tool | Behavior |
|---|---|
| Select/Move | drag image content? No — just deselects tools; plain pan/zoom view (wheel zoom, drag pan when tool = Move) |
| Crop | drag rectangle on the canvas → Apply crops canvas to it |
| Resize | inputs W×H + aspect-lock checkbox → Apply resizes canvas |
| Rotate/Flip | buttons: ↻90°, ↺90°, 180°, flip H, flip V |
| Censor | see below |
| Brush | freehand stroke; options: color, thickness 2–60 |
| Text | "Add text" input + size + color → renders at center, draggable while tool = Move-Text |
| Adjust | sliders brightness 0–200, contrast 0–200, saturation 0–200 (CSS filters, baked on save) |

- **Censor tool (expanded spec, approved):**
  - Each censor box is an **independent object** stored in an array:
    `{ x, y, w, h, style, strength }` in image-pixel coords.
  - **Style per box**: mosaic · gaussian blur · solid black · grayscale.
  - **Strength per box**: mosaic 4–32 px · blur radius 2–20 px · black/gray opacity 50–100 %.
  - **Move/resize/delete**: grab box to move, drag corner to resize, select + `Delete` key or a small ✕ to remove.
  - **Stamp mode**: checkbox — instead of a free rectangle, each drag re-uses the last box's dimensions/style, so a row of identical censors can be laid quickly.
  - Rendering: boxes drawn on an overlay layer above the canvas; on **Apply Censor**
    they're baked into the image (pixelate = downscale/upscale; blur = `ctx.filter`
    `blur()` on a region; black/gray = fill; gray = desaturate region).

### Undo/redo

Snapshot stack: base image + ops list is complex, so use a **raster stack** —
`save()` snapshots the current canvas (cap 20, ~few MB each, fine for wallpapers).
Censor box array changes also snapshot.

### Data flow

1. Open: `<img src="/files/<name>">` → draw to canvas at native resolution.
2. Edit in canvas coords (canvas displayed fit-to-view via CSS scaling; input
   coords converted through `canvas.getBoundingClientRect()`).
3. Save: bake censor + adjust filters → `canvas.toBlob(quality 0.92, mime of original;
   PNG source stays PNG, others JPEG)` → `POST /api/edit { name, contentBase64,
   overwrite }` → server writes `<name>-edited.<ext>` (uniqueName-style) or
   overwrites → reload `/api/saved` + refresh grid + toast.

### Server (`app/server.js`)

- `POST /api/edit` — body `{ name, data (base64), overwrite }`; `safeName` guard;
  extension taken from data mime; max size 50 MB; writes to SAVE_DIR.
- No other changes needed (`/files/`, `/api/saved` exist).

### Files touched

- `app/public/index.html` — editor modal markup.
- `app/public/app.js` — editor state, tools, censor boxes, save flow, Edit buttons.
- `app/public/style.css` — modal/toolbar styling (zen vars).
- `app/server.js` — `/api/edit` endpoint.

## Builder notes / my calls

- Censor boxes baked (not live-updating) after Apply, so undo/redo stays simple.
- Overwrite keeps original extension semantics (JPEG→JPEG, PNG→PNG).
- Editor canvas works at native resolution; display is scaled — crop/censor precision
  unaffected by zoom.
- Brush/text operate pre-censor-bake order: edits apply to current canvas, censor
  last (baked on save, re-baked on re-save).
