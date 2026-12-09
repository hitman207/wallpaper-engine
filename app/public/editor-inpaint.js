// editor-inpaint.js — zero-dependency, DOM-free inpainting engine.
// Defines two globals (no modules, no imports):
//   inpaintRegion(rgba, width, height, mask, onProgress) => Promise<{ data }>
//   inpaintImageData(imageData, box, onProgress)         => Promise<void>
//
// Algorithm: image pyramid + PatchMatch-lite.
//  - Pyramid: 2x2 box downscale until the hole is <= 16 px on its long side (max 6 levels).
//  - Coarsest level: hole initialized by iterative boundary diffusion (~20 sweeps).
//  - Each level: 4 PatchMatch passes (alternating scan order); candidates are the
//    current offset, the left/up (or right/down) neighbor's offset, and 1 random
//    search sample; score = SSD of a 7x7 (radius 3) neighborhood vs the source patch.
//  - Between levels: bilinear upsample of the hole region, known pixels restored.
//  - Final: hole pixels written back with a 1px feather blend at the hole border.

/* eslint-disable no-unused-vars */

const INPAINT_PATCH_RADIUS = 3;    // 7x7 patch
const INPAINT_PASSES = 4;          // PatchMatch passes per level
const INPAINT_MAX_LEVELS = 6;      // pyramid cap
const INPAINT_COARSE_HOLE = 16;    // stop downsampling at this hole long side
const INPAINT_DIFFUSION_SWEEPS = 20;

// ---------------------------------------------------------------- pyramid ----

function _ipHoleBBox(hole, w, h) {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (hole[y * w + x]) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  return x1 < 0 ? null : { x0, y0, x1, y1 };
}

// 2x2 box downscale. Known colors average only known sources; a target is a
// hole only when every in-bounds source is a hole.
function _ipDownsample(lv) {
  const nw = Math.max(1, Math.ceil(lv.w / 2));
  const nh = Math.max(1, Math.ceil(lv.h / 2));
  const colors = new Float32Array(nw * nh * 3);
  const hole = new Uint8Array(nw * nh);
  for (let y = 0; y < nh; y++) {
    for (let x = 0; x < nw; x++) {
      let r = 0, g = 0, b = 0, known = 0, total = 0, holes = 0;
      for (let dy = 0; dy < 2; dy++) {
        const sy = y * 2 + dy;
        if (sy >= lv.h) continue;
        for (let dx = 0; dx < 2; dx++) {
          const sx = x * 2 + dx;
          if (sx >= lv.w) continue;
          const si = sy * lv.w + sx;
          total++;
          if (lv.hole[si]) { holes++; continue; }
          r += lv.colors[si * 3]; g += lv.colors[si * 3 + 1]; b += lv.colors[si * 3 + 2];
          known++;
        }
      }
      const di = y * nw + x;
      if (known > 0) {
        colors[di * 3] = r / known; colors[di * 3 + 1] = g / known; colors[di * 3 + 2] = b / known;
        hole[di] = 0;
      } else {
        // pure-hole target: value is a placeholder, diffusion fills it later
        colors[di * 3] = 0; colors[di * 3 + 1] = 0; colors[di * 3 + 2] = 0;
        hole[di] = total === holes ? 1 : 0;
      }
    }
  }
  return { w: nw, h: nh, colors, hole, filled: null, offX: null, offY: null };
}

function _ipBilinearSample(colors, w, h, fx, fy, out) {
  let cx = Math.min(Math.max(fx, 0), w - 1);
  let cy = Math.min(Math.max(fy, 0), h - 1);
  const x0 = Math.floor(cx), y0 = Math.floor(cy);
  const x1 = Math.min(x0 + 1, w - 1), y1 = Math.min(y0 + 1, h - 1);
  const tx = cx - x0, ty = cy - y0;
  for (let c = 0; c < 3; c++) {
    const v00 = colors[(y0 * w + x0) * 3 + c], v10 = colors[(y0 * w + x1) * 3 + c];
    const v01 = colors[(y1 * w + x0) * 3 + c], v11 = colors[(y1 * w + x1) * 3 + c];
    out[c] = (v00 * (1 - tx) + v10 * tx) * (1 - ty) + (v01 * (1 - tx) + v11 * tx) * ty;
  }
}

// Upsample the coarse level's hole region into the finer level bilinearly,
// then restore the finer level's own known pixels.
function _ipUpsampleInto(coarse, fine) {
  const out = [0, 0, 0];
  const filled = new Uint8Array(fine.w * fine.h);
  for (let y = 0; y < fine.h; y++) {
    for (let x = 0; x < fine.w; x++) {
      const di = y * fine.w + x;
      if (!fine.hole[di]) { filled[di] = 1; continue; }
      _ipBilinearSample(coarse.colors, coarse.w, coarse.h, (x + 0.5) / 2 - 0.5, (y + 0.5) / 2 - 0.5, out);
      fine.colors[di * 3] = out[0]; fine.colors[di * 3 + 1] = out[1]; fine.colors[di * 3 + 2] = out[2];
      filled[di] = 1;
    }
  }
  fine.filled = filled;
}

// ------------------------------------------------------- coarsest init -------

// Onion-peel boundary diffusion: each sweep fills hole pixels that touch
// known/filled pixels with their average color.
function _ipDiffuseInit(lv) {
  const { w, h, colors, hole } = lv;
  const filled = new Uint8Array(w * h);
  let unfilled = 0, sumR = 0, sumG = 0, sumB = 0, nKnown = 0;
  for (let i = 0; i < w * h; i++) {
    if (hole[i]) { unfilled++; continue; }
    filled[i] = 1;
    sumR += colors[i * 3]; sumG += colors[i * 3 + 1]; sumB += colors[i * 3 + 2];
    nKnown++;
  }
  // degenerate: whole image is a hole — seed mid-gray so PatchMatch has something
  if (nKnown === 0) {
    for (let i = 0; i < w * h; i++) {
      colors[i * 3] = 128; colors[i * 3 + 1] = 128; colors[i * 3 + 2] = 128;
      filled[i] = 1;
    }
    lv.filled = filled;
    return;
  }
  for (let sweep = 0; sweep < INPAINT_DIFFUSION_SWEEPS && unfilled > 0; sweep++) {
    const newly = [];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (!hole[i] || filled[i]) continue;
        let r = 0, g = 0, b = 0, cnt = 0;
        // 4-neighbors, clamped at image edges
        if (x > 0 && filled[i - 1]) { r += colors[(i - 1) * 3]; g += colors[(i - 1) * 3 + 1]; b += colors[(i - 1) * 3 + 2]; cnt++; }
        if (x < w - 1 && filled[i + 1]) { r += colors[(i + 1) * 3]; g += colors[(i + 1) * 3 + 1]; b += colors[(i + 1) * 3 + 2]; cnt++; }
        if (y > 0 && filled[i - w]) { r += colors[(i - w) * 3]; g += colors[(i - w) * 3 + 1]; b += colors[(i - w) * 3 + 2]; cnt++; }
        if (y < h - 1 && filled[i + w]) { r += colors[(i + w) * 3]; g += colors[(i + w) * 3 + 1]; b += colors[(i + w) * 3 + 2]; cnt++; }
        if (cnt > 0) {
          colors[i * 3] = r / cnt; colors[i * 3 + 1] = g / cnt; colors[i * 3 + 2] = b / cnt;
          newly.push(i);
        }
      }
    }
    if (newly.length === 0) break;
    for (const i of newly) filled[i] = 1;
    unfilled -= newly.length;
  }
  // fallback: anything still unfilled gets the known-color mean
  if (unfilled > 0) {
    const mr = sumR / nKnown, mg = sumG / nKnown, mb = sumB / nKnown;
    for (let i = 0; i < w * h; i++) {
      if (filled[i]) continue;
      colors[i * 3] = mr; colors[i * 3 + 1] = mg; colors[i * 3 + 2] = mb;
      filled[i] = 1;
    }
  }
  lv.filled = filled;
}

// ------------------------------------------------------------ PatchMatch ----

// SSD of the 7x7 (radius 3) neighborhood around hole pixel p against the
// patch centered at source (sx, sy). Out-of-bounds source => Infinity.
// Out-of-bounds or not-yet-filled source patch pixels skip their term.
function _ipPatchScore(lv, px, py, sx, sy, bestSoFar) {
  if (sx < 0 || sy < 0 || sx >= lv.w || sy >= lv.h) return Infinity;
  let ssd = 0;
  const R = INPAINT_PATCH_RADIUS;
  for (let dy = -R; dy <= R; dy++) {
    const qy = py + dy, ty = sy + dy;
    if (qy < 0 || qy >= lv.h || ty < 0 || ty >= lv.h) continue;
    for (let dx = -R; dx <= R; dx++) {
      const qx = px + dx, tx = sx + dx;
      if (qx < 0 || qx >= lv.w || tx < 0 || tx >= lv.w) continue;
      const ti = ty * lv.w + tx;
      if (!lv.filled[ti]) continue;
      const qi = qy * lv.w + qx;
      const dr = lv.colors[qi * 3] - lv.colors[ti * 3];
      const dg = lv.colors[qi * 3 + 1] - lv.colors[ti * 3 + 1];
      const db = lv.colors[qi * 3 + 2] - lv.colors[ti * 3 + 2];
      ssd += dr * dr + dg * dg + db * db;
      if (ssd > bestSoFar) return ssd;
    }
  }
  return ssd;
}

// One PatchMatch pass over all hole pixels. Alternating scan order per pass;
// candidates: current offset + left/up (or right/down) neighbor's offset + 1
// random search sample around the current best. Best source pixel is copied.
function _ipPatchMatchPass(lv, pass) {
  const { w, h, hole, filled, offX, offY } = lv;
  const forward = pass % 2 === 0;
  const searchR = Math.max(w, h) / (2 * (pass + 1)); // decaying random radius
  const xStart = forward ? 0 : w - 1, xEnd = forward ? w : -1, xStep = forward ? 1 : -1;
  const yStart = forward ? 0 : h - 1, yEnd = forward ? h : -1, yStep = forward ? 1 : -1;
  for (let y = yStart; y !== yEnd; y += yStep) {
    for (let x = xStart; x !== xEnd; x += xStep) {
      const p = y * w + x;
      if (!hole[p]) continue;
      let bx = offX[p], by = offY[p];
      let best = _ipPatchScore(lv, x, y, bx, by, Infinity);
      // propagate from already-scanned neighbors (translation-invariant offsets)
      const nx = forward ? x - 1 : x + 1;
      if (nx >= 0 && nx < w) {
        const ni = y * w + nx;
        if (hole[ni]) {
          const s = _ipPatchScore(lv, x, y, offX[ni], offY[ni], best);
          if (s < best) { best = s; bx = offX[ni]; by = offY[ni]; }
        }
      }
      const ny = forward ? y - 1 : y + 1;
      if (ny >= 0 && ny < h) {
        const ni = ny * w + x;
        if (hole[ni]) {
          const s = _ipPatchScore(lv, x, y, offX[ni], offY[ni], best);
          if (s < best) { best = s; bx = offX[ni]; by = offY[ni]; }
        }
      }
      // one random search sample around the current best, clamped in-bounds
      const rx = Math.min(w - 1, Math.max(0, Math.round(bx + (Math.random() * 2 - 1) * searchR)));
      const ry = Math.min(h - 1, Math.max(0, Math.round(by + (Math.random() * 2 - 1) * searchR)));
      {
        const s = _ipPatchScore(lv, x, y, rx, ry, best);
        if (s < best) { best = s; bx = rx; by = ry; }
      }
      // keep the best offset and copy the best source pixel
      offX[p] = bx; offY[p] = by;
      const si = (by * w + bx) * 3;
      if (filled[by * w + bx]) {
        lv.colors[p * 3] = lv.colors[si];
        lv.colors[p * 3 + 1] = lv.colors[si + 1];
        lv.colors[p * 3 + 2] = lv.colors[si + 2];
      }
    }
  }
}

function _ipInitOffsets(lv) {
  const n = lv.w * lv.h;
  lv.offX = new Int32Array(n);
  lv.offY = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    if (!lv.hole[i]) continue;
    lv.offX[i] = Math.floor(Math.random() * lv.w);
    lv.offY[i] = Math.floor(Math.random() * lv.h);
  }
}

// ----------------------------------------------------------- public API -----

// async inpaintRegion(rgba, width, height, mask, onProgress) => Promise<{ data }>
// rgba: Uint8ClampedArray RGBA (not mutated); mask: Uint8Array, 1 = hole.
async function inpaintRegion(rgba, width, height, mask, onProgress) {
  const w = width, h = height, n = w * h;
  const data = new Uint8ClampedArray(rgba); // never mutate the input
  const colors0 = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    colors0[i * 3] = rgba[i * 4];
    colors0[i * 3 + 1] = rgba[i * 4 + 1];
    colors0[i * 3 + 2] = rgba[i * 4 + 2];
  }
  const hole0 = new Uint8Array(mask);

  // Build the pyramid: levels[0] is the finest.
  const levels = [{ w, h, colors: colors0, hole: hole0, filled: null, offX: null, offY: null }];
  while (levels.length < INPAINT_MAX_LEVELS) {
    const cur = levels[levels.length - 1];
    const bb = _ipHoleBBox(cur.hole, cur.w, cur.h);
    if (!bb) break;
    if (Math.max(bb.x1 - bb.x0, bb.y1 - bb.y0) <= INPAINT_COARSE_HOLE) break;
    if (cur.w === 1 && cur.h === 1) break;
    levels.push(_ipDownsample(cur));
  }

  // Coarsest to finest: init (diffusion or upsample) then 4 PatchMatch passes.
  const totalPasses = levels.length * INPAINT_PASSES;
  let donePasses = 0;
  for (let li = levels.length - 1; li >= 0; li--) {
    const lv = levels[li];
    if (li === levels.length - 1) _ipDiffuseInit(lv);
    else _ipUpsampleInto(levels[li + 1], lv);
    _ipInitOffsets(lv);
    for (let pass = 0; pass < INPAINT_PASSES; pass++) {
      _ipPatchMatchPass(lv, pass);
      donePasses++;
      if (onProgress) onProgress(donePasses / totalPasses);
      await new Promise((r) => setTimeout(r, 0)); // yield to the UI between passes
    }
  }

  // Final write: only hole pixels, with a 1px feather blend at the hole border.
  const lv0 = levels[0];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!hole0[i]) continue;
      let r = lv0.colors[i * 3], g = lv0.colors[i * 3 + 1], b = lv0.colors[i * 3 + 2];
      // border hole pixel (touches a known pixel): blend 50% with known neighbors
      let kr = 0, kg = 0, kb = 0, kc = 0;
      if (x > 0 && !hole0[i - 1]) { kr += colors0[(i - 1) * 3]; kg += colors0[(i - 1) * 3 + 1]; kb += colors0[(i - 1) * 3 + 2]; kc++; }
      if (x < w - 1 && !hole0[i + 1]) { kr += colors0[(i + 1) * 3]; kg += colors0[(i + 1) * 3 + 1]; kb += colors0[(i + 1) * 3 + 2]; kc++; }
      if (y > 0 && !hole0[i - w]) { kr += colors0[(i - w) * 3]; kg += colors0[(i - w) * 3 + 1]; kb += colors0[(i - w) * 3 + 2]; kc++; }
      if (y < h - 1 && !hole0[i + w]) { kr += colors0[(i + w) * 3]; kg += colors0[(i + w) * 3 + 1]; kb += colors0[(i + w) * 3 + 2]; kc++; }
      if (kc > 0) {
        r = 0.5 * r + 0.5 * (kr / kc);
        g = 0.5 * g + 0.5 * (kg / kc);
        b = 0.5 * b + 0.5 * (kb / kc);
      }
      data[i * 4] = r; data[i * 4 + 1] = g; data[i * 4 + 2] = b; // alpha kept from input
    }
  }
  return { data };
}

// async inpaintImageData(imageData, box, onProgress) => Promise<void>
// box: {x, y, w, h} in image coords, may be fractional/out of bounds.
async function inpaintImageData(imageData, box, onProgress) {
  const W = imageData.width, H = imageData.height;
  let x = Math.round(box.x), y = Math.round(box.y);
  let w = Math.round(box.w), h = Math.round(box.h);
  x = Math.max(0, x);
  y = Math.max(0, y);
  w = Math.min(w, W - x);
  h = Math.min(h, H - y);
  if (w <= 0 || h <= 0) return;

  // Context = box expanded by max(w, h) on every side, clamped to the image.
  const m = Math.max(w, h);
  const cx0 = Math.max(0, x - m), cy0 = Math.max(0, y - m);
  const cx1 = Math.min(W, x + w + m), cy1 = Math.min(H, y + h + m);
  const cw = cx1 - cx0, ch = cy1 - cy0;

  const rgba = new Uint8ClampedArray(cw * ch * 4);
  const mask = new Uint8Array(cw * ch);
  for (let cy = 0; cy < ch; cy++) {
    for (let cx = 0; cx < cw; cx++) {
      const sx = cx0 + cx, sy = cy0 + cy;
      const si = (sy * W + sx) * 4, di = (cy * cw + cx) * 4;
      rgba[di] = imageData.data[si];
      rgba[di + 1] = imageData.data[si + 1];
      rgba[di + 2] = imageData.data[si + 2];
      rgba[di + 3] = imageData.data[si + 3];
      mask[cy * cw + cx] = sx >= x && sx < x + w && sy >= y && sy < y + h ? 1 : 0;
    }
  }

  const out = await inpaintRegion(rgba, cw, ch, mask, onProgress);

  // Write healed hole pixels back into the live ImageData.
  for (let cy = 0; cy < ch; cy++) {
    for (let cx = 0; cx < cw; cx++) {
      if (!mask[cy * cw + cx]) continue;
      const sx = cx0 + cx, sy = cy0 + cy;
      const si = (sy * W + sx) * 4, di = (cy * cw + cx) * 4;
      imageData.data[si] = out.data[di];
      imageData.data[si + 1] = out.data[di + 1];
      imageData.data[si + 2] = out.data[di + 2];
    }
  }
}
