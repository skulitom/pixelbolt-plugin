// Freehand framing. Margin translates the whole drawing. Fit can remove up to two shared
// seams on each axis, with the same neighbour replacing each removed pixel across all poses.
// Contain can also match either neighbour in each pose or adjust poses separately. These
// alternatives must preserve the same distinct visible frames and holds. Commit all or none.
import { fail } from './raster.js';
import { frameKind } from './frame-match.js';
import { integer } from './source-fields.js';

// A wider step can sometimes keep a background fixed instead of trimming each
// pose separately. At the middle column each pose must allow sliding one end
// in by one without moving its alpha edge. Read the mask in native byte order.
const alphaMask = new Uint32Array(Uint8Array.of(0, 0, 0, 255).buffer)[0];
function bridge(images, map, i, dx, down) {
  const j = i + dx, prev = j - down;
  for (const p of images) {
    if (((p[map[i]] ^ p[map[j]]) & alphaMask) &&
        ((p[map[prev]] ^ p[map[prev + dx]]) & alphaMask)) return false;
  }
  return true;
}

// Find a top-to-bottom seam one pixel wide. Swap the strides to remove a horizontal seam.
// A step stays in its column or moves by one, with a last resort for contain. Prefer runs of identical pixels and
// pay extra for bends to keep straight lines straight. No candidate may erase a whole run.
function removeSeam(images, map, cols, rows, across, down, either) {
  if (cols < 3) return false;
  const steps = new Int8Array(cols * rows), bend = 4 * images.length;
  // A path without wider steps must always win if one exists.
  const wide = (bend + images.length) * rows + 1;
  let cost = new Float64Array(cols), next = new Float64Array(cols);
  cost[0] = cost[cols - 1] = next[0] = next[cols - 1] = Infinity;
  for (let y = 0; y < rows; y++) {
    let possible = false;
    for (let x = 1; x < cols - 1; x++) {
      let best = cost[x], step = 0;
      if (cost[x - 1] + bend < best) { best = cost[x - 1] + bend; step = -1; }
      if (cost[x + 1] + bend < best) { best = cost[x + 1] + bend; step = 1; }
      const i = x * across + y * down;
      if (either && y > 0 && best > wide) {
        if (x > 2 && cost[x - 2] + wide < best && bridge(images, map, i, -across, down)) {
          best = cost[x - 2] + wide; step = -2;
        }
        if (x < cols - 3 && cost[x + 2] + wide < best && bridge(images, map, i, across, down)) {
          best = cost[x + 2] + wide; step = 2;
        }
      }
      let left = true, right = true;
      for (const pixels of images) {
        const a = pixels[map[i - across]], b = pixels[map[i]], c = pixels[map[i + across]];
        if (b !== a) left = false;
        if (b !== c) right = false;
        if (either ? b !== a && b !== c : !left && !right) { best = Infinity; break; }
        if (a !== c) best++;
      }
      if (best < Infinity) possible = true;
      next[x] = best;
      steps[y * cols + x] = step;
    }
    if (!possible) return false;
    [cost, next] = [next, cost];
  }
  let best = 1;
  for (let x = 2; x < cols - 1; x++) if (cost[x] < cost[best]) best = x;
  for (let y = rows - 1; y >= 0; y--) {
    for (let x = best; x < cols - 1; x++) {
      const i = x * across + y * down;
      map[i] = map[i + across];
    }
    best += steps[y * cols + best];
  }
  return true;
}

// Index native pixels as words for exact RGBA equality and copies. No channel interpretation.
const words = data => new Uint32Array(data.buffer, data.byteOffset, data.length / 4);
function fitMap(frames, width, left, top, cols, rows, trimX, trimY, either) {
  if (trimX > 2 || trimY > 2) return;
  const map = new Uint32Array(cols * rows), images = frames.map(frame => words(frame.data));
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) map[y * cols + x] = (top + y) * width + left + x;
  for (let i = 0; i < trimX; i++) if (!removeSeam(images, map, cols - i, rows, 1, cols, either)) return;
  for (let i = 0; i < trimY; i++) if (!removeSeam(images, map, rows - i, cols - trimX, cols, 1, either)) return;
  return map;
}

// Report how far a mark in the original window missed each inset. A guard pixel is only
// a lower bound. Group adjacent identical misses and show the worst three ranges.
function missingSpace(bounds, width, height, inset) {
  const misses = [];
  for (const { pose, x0, x1, y0, y1 } of bounds) {
    const gaps = { left: x0, right: width - 1 - x1, top: y0, bottom: height - 1 - y1 };
    const least = Math.min(...Object.values(gaps));
    if (least >= inset) continue;
    const sides = Object.entries(gaps).filter(([, gap]) => gap < inset)
      .map(([side, gap]) => `${inset - gap}${gap === 0 ? '+' : ''} px at the ${side}`);
    const [clip, i] = pose ?? [], text = sides.join(' and '), prev = misses.at(-1);
    if (prev?.text === text && prev.clip === clip && prev.to + 1 === i) prev.to = i;
    else misses.push({ least, text, clip, from: i, to: i });
  }
  misses.sort((a, b) => a.least - b.least);
  const shown = misses.slice(0, 3).map(({ text, clip, from, to }) =>
    clip ? `${text} in ${clip}[${from === to ? from : from + '..' + to}]` : text);
  return shown.join(', ') + (misses.length > 3 ? `, plus ${misses.length - 3} more` : '');
}

// First try to keep alignment with a single set of seams. Matching a different neighbour
// in different poses can merge poses that differ by only one pixel, so check the result.
// As a last resort, a jump may fit one frame at a time when it cannot fit as a set.
function containFrames(frames, w, h, margin, pad, together) {
  const trial = frames.map(({ data, pose }) => ({ data, pose }));
  const plan = { margin, pad, fit: true, trial: true, either: together };
  let note;
  if (together) {
    note = frameTogether(trial, w, h, plan);
    if (!note) return;
  } else {
    const changes = [];
    for (const frame of trial) {
      const result = frameTogether([frame], w, h, plan);
      if (result === false) return;
      if (result) changes.push(`${frame.pose[0]}[${frame.pose[1]}]`);
    }
    const labels = changes.slice(0, 3).join(', ') + (changes.length > 3 ? ` and ${changes.length - 3} more` : '');
    note = `Fitted ${labels} separately for a ${margin} px margin. Check alignment.`;
  }
  const before = frameKind(frames), after = frameKind(trial);
  if (frames.some((_, i) => before(i) !== after(i))) return;
  for (const [i, frame] of trial.entries()) frames[i].data = frame.data;
  return note;
}

// The window includes a guard pixel on each side to catch a cut-off stroke. The union includes
// translucent marks. Choose the smallest whole-pixel shift that leaves the requested space on all sides.
// At the guard the full size is unknown. Even an explicit fit keeps the original window then.
export function frameTogether(frames, w, h, { margin, pad, fit, contain, trial, either }) {
  const width = w + 2 * pad, height = h + 2 * pad;
  const bounds = [];
  let left = width, top = height, right = -1, bottom = -1;
  for (const { data, pose } of frames) {
    let x0 = width, y0 = height, x1 = -1, y1 = -1;
    for (let i = 0; i < data.length; i += 4) if (data[i + 3]) {
      const x = i / 4 % width, y = Math.floor(i / 4 / width);
      x0 = Math.min(x0, x); y0 = Math.min(y0, y);
      x1 = Math.max(x1, x); y1 = Math.max(y1, y);
    }
    if (x1 < 0) continue;
    bounds.push({ pose, x0, y0, x1, y1 });
    left = Math.min(left, x0); top = Math.min(top, y0);
    right = Math.max(right, x1); bottom = Math.max(bottom, y1);
  }
  let dx = 0, dy = 0, note;
  const cut = left === 0 || top === 0 || right === width - 1 || bottom === height - 1;
  const cols = right - left + 1, rows = bottom - top + 1;
  const trimX = Math.max(0, cols - (w - 2 * margin)), trimY = Math.max(0, rows - (h - 2 * margin));
  const oversized = trimX + trimY > 0;
  const map = fit && oversized && !cut ? fitMap(frames, width, left, top, cols, rows, trimX, trimY, either) : null;
  if (cut || (oversized && !map)) {
    if (trial) return false;
    if (contain && !cut && frames.length > 1) {
      const common = trimX <= 2 && trimY <= 2 && containFrames(frames, w, h, margin, pad, true);
      const fitted = common || containFrames(frames, w, h, margin, pad, false);
      if (fitted) return fitted;
    }
    note = `Could not leave a ${margin} px margin. Kept the original position. ` +
      `Need ${missingSpace(bounds, width, height, pad + margin)}. ` +
      (cut ? 'Move marks closer to the canvas.' : 'Reduce the drawing or its range of motion.');
  } else if (right >= 0) {
    right -= trimX; bottom -= trimY;
    dx = Math.max(pad + margin - left, Math.min(0, pad + w - margin - 1 - right));
    dy = Math.max(pad + margin - top, Math.min(0, pad + h - margin - 1 - bottom));
    if (map) {
      const cuts = [trimX && `${trimX} vertical`, trimY && `${trimY} horizontal`].filter(Boolean).join(' and ');
      note = `Removed ${cuts} seam${trimX + trimY > 1 ? 's' : ''} for a ${margin} px margin. Check spacing.`;
    } else if (dx || dy) note = `Shifted ${frames[0].pose ? 'every frame' : 'the drawing'} by [${dx},${dy}] for a ${margin} px margin.`;
  }
  const x0 = Math.max(0, pad - dx), x1 = Math.min(width, pad - dx + w);
  for (const frame of frames) {
    const data = new Uint8ClampedArray(w * h * 4);
    if (map) {
      const src = words(frame.data), out = words(data);
      for (let y = 0; y < rows - trimY; y++) {
        const base = (top + y + dy - pad) * w + left + dx - pad;
        for (let x = 0; x < cols - trimX; x++) out[base + x] = src[map[y * cols + x]];
      }
    } else {
      for (let y = Math.max(0, pad - dy); y < Math.min(height, pad - dy + h); y++) {
        const start = y * width + x0;
        data.set(frame.data.subarray(start * 4, (start + x1 - x0) * 4), ((y + dy - pad) * w + x0 + dx - pad) * 4);
      }
    }
    frame.data = data;
  }
  return note;
}

export function framing(width, height, { margin, fit, contain }) {
  if (contain !== undefined && (fit !== undefined || margin !== undefined)) fail('options', 'use contain alone, without margin or fit');
  if (margin !== undefined && fit !== undefined) fail('options', 'use either margin or fit');
  if (fit === undefined && margin === undefined && contain === undefined) return { pad: 0 };
  const [mode, value] = contain !== undefined ? ['contain', contain] : fit !== undefined ? ['fit', fit] : ['margin', margin];
  integer(value, mode, 0, Math.floor((Math.min(width, height) - 1) / 2));
  // Contain can pull in a mark three pixels beyond an edge, plus one guard pixel.
  const pad = mode === 'contain' ? Math.max(4, value + 1) : value + 1;
  return { pad: value ? pad : 0, margin: value, fit: mode !== 'margin', contain: mode === 'contain' };
}
