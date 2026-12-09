# Watermark Remover — Design (small change)

Date: 2026-12-09
Status: approved approach, pending doc approval

## Intent & why
Add a watermark remover to the image editor: the user drags a box over a
watermark/logo/text stamp and the app heals the covered area using the
surrounding image, so the wallpaper looks clean instead of blurred or boxed.

## Goals
- New "Watermark" tool in the editor, consistent with the existing censor tool UX.
- Box selection: drag to create, move, resize (corner handles), Delete key removes.
- Apply bakes a patch-based (texture-synthesis) fill into the canvas.
- Works inside the existing editor flow: undo/redo, save as new / overwrite.

## Non-goals
- No automatic watermark detection (needs ML; out of scope for zero-dep).
- No clone stamp tool (possible future addition).
- No brush-shaped selections (boxes only for v1).

## Constraints
- Zero dependencies: pure JS in `app/public/app.js` + CSS; no server changes
  (saving still goes through the existing `/api/edit`).
- Keep UI responsive: fill runs in chunked slices (setTimeout/rAF) with a small
  progress bar, not one blocking loop.

## Approaches considered
- A. Smooth pyramid fill — instant, but smears texture. (Rejected as primary.)
- C. Clone stamp — manual, tedious. (Rejected for v1.)
- **B. Patch-based texture-synthesis fill — CHOSEN.** Best visual quality for
  watermark-sized regions; a few seconds is acceptable for a once-per-image
  action.

## Chosen design
- Tool: `edSetTool('watermark')`; boxes stored in `ed.wmBoxes` (same shape and
  drag/hit logic as `ed.censorBoxes`, which generalizes cleanly).
- Options pane: hint text + "Remove watermark" Apply button + progress bar.
- Preview: dashed highlight over boxes (no expensive live fill during drag).
- Fill algorithm (per box, in image space):
  1. Take context = box expanded by its own size (clamped to image).
  2. Coarse-to-fine pyramid (~4 levels). At coarsest level, initialize the hole
     with a smooth push-pull fill from surrounding pixels.
  3. PatchMatch-style iteration at each level: propagate best-matching source
     patches (search region = context minus hole) + random search; blend with
     feathered alpha.
  4. Upsample result to next level; final level writes only inside the box.
- Complexity guard: if the box area exceeds ~15% of the image, show a
  confirmation ("Large area — this may take a while").
- On Apply: bake result into `edCanvas`, push undo state, clear boxes.
- Save-bake path: pending watermark boxes auto-apply before save (same pattern
  as pending censor boxes).
- Buttons/text kept consistent with existing editor tooling; new strings only.

## Left to the builder
- Exact PatchMatch constants (patch size ~7px, iterations ~4/level) tuned by eye.
- Progress bar placement/styling (reuse censor options-pane styling).
- Whether boxes live on `#edOverlay` drawing path (they should, like censor boxes).
