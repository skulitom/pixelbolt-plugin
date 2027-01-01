// Fit an entire selected preset clip inside one canvas on explicit request.
// Every pose uses the same mapping. Padding stays transparent, each smaller
// pixel comes from its own footprint and all coordinates follow the same grid.
// Keep the original timing, order, palette and shared frame identities.
// Apply this before a horizontal flip, after selecting the native poses.
import { fail, frameTotalProblem, CANVAS_SIDE } from './raster.js';
import { integer } from './source-fields.js';

// A single number limits the longer side. A pair requests the exact
// output canvas. Larger canvases add clear margins without magnification.
export async function fitSize(value) {
  if (typeof value === 'number') return integer(value, 'fit', 1, CANVAS_SIDE);
  // Snapshot the two coordinates before loading a compiler. A caller can
  // reuse its array as soon as the request has been accepted.
  const size = Array.isArray(value) && value.length === 2 ? [value[0], value[1]] : value;
  const { readSize } = await import('./resize.js');
  return readSize(size, 'fit');
}

// An isolated spark or a line end can fall between pixel centres. Count
// neighbours just outside this sample to distinguish it from a broad edge.
function sparse(src, width, height, x0, x1, y0, y1) {
  let count = 0;
  for (let y = Math.max(0, y0 - 1); y <= Math.min(height - 1, y1); y++) {
    for (let x = Math.max(0, x0 - 1); x <= Math.min(width - 1, x1); x++) {
      if (y >= y0 && y < y1 && x >= x0 && x < x1) continue;
      if (src[4 * (y * width + x) + 3] && ++count > 1) return false;
    }
  }
  return true;
}

// Measure exact overlaps on a common integer grid. Along x, a source
// pixel spans w units and an output pixel spans width. Similarly for y.
// Fit colours to visible ink so transparent RGB cannot bleed into an edge.
// Choose the closest original sample, breaking ties in reading order.
function shrink({ width, height, data }, w, h) {
  const out = new Uint8ClampedArray(w * h * 4);
  const area = width * height;
  let shown = false, most = 0, bestPixel, bestCell;
  for (let y = 0; y < h; y++) {
    const top = y * height, bottom = top + height;
    const y0 = Math.floor(top / h), y1 = Math.ceil(bottom / h);
    for (let x = 0; x < w; x++) {
      const left = x * width, right = left + width;
      const x0 = Math.floor(left / w), x1 = Math.ceil(right / w);
      let coverage = 0, alpha = 0, red = 0, green = 0, blue = 0;
      for (let j = y0; j < y1; j++) {
        const dy = Math.min(bottom, (j + 1) * h) - Math.max(top, j * h);
        for (let i = x0; i < x1; i++) {
          const k = (j * width + i) * 4;
          if (!data[k + 3]) continue;
          const overlap = dy * (Math.min(right, (i + 1) * w) - Math.max(left, i * w));
          const weight = overlap * data[k + 3];
          coverage += overlap;
          alpha += weight;
          red += data[k] * weight;
          green += data[k + 1] * weight;
          blue += data[k + 2] * weight;
        }
      }
      if (!coverage) continue;
      // Take a majority of the area, or two fifths when ink covers
      // the centre. Give an isolated mark a quarter of a cell.
      const cx = Math.floor((left + right) / (2 * w)), cy = Math.floor((top + bottom) / (2 * h));
      const visible = coverage * 2 >= area ||
        (coverage * 5 >= area * 2 && data[(cy * width + cx) * 4 + 3]) ||
        (coverage * 4 >= area && sparse(data, width, height, x0, x1, y0, y1));
      if (!visible && (shown || alpha <= most)) continue;
      const averageAlpha = alpha / coverage;
      red /= alpha; green /= alpha; blue /= alpha;
      let best = Infinity, pick;
      for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) {
        const k = (j * width + i) * 4;
        if (!data[k + 3]) continue;
        const r = red - data[k], g = green - data[k + 1], b = blue - data[k + 2], a = averageAlpha - data[k + 3];
        const error = r * r + 2 * g * g + b * b + 2 * a * a;
        if (error < best) { best = error; pick = k; }
      }
      const at = (y * w + x) * 4;
      if (!visible) {
        most = alpha; bestPixel = pick; bestCell = at;
      } else {
        out[at] = data[pick]; out[at + 1] = data[pick + 1];
        out[at + 2] = data[pick + 2]; out[at + 3] = data[pick + 3];
        shown = true;
      }
    }
  }
  // A small active pose must not vanish entirely. A blank pause stays blank.
  if (!shown && most) out.set(data.subarray(bestPixel, bestPixel + 4), bestCell);
  return out;
}

export function fitClip(poses, travel, request) {
  const { width: nativeW, height: nativeH } = poses[0];
  const exact = Array.isArray(request);
  const [limitW, limitH] = exact ? request : [request, request];
  let w = nativeW, h = nativeH;
  if (w > limitW || h > limitH) {
    if (w * limitH > h * limitW) {
      h = Math.max(1, Math.round(limitW * h / w));
      w = limitW;
    } else {
      w = Math.max(1, Math.round(limitH * w / h));
      h = limitH;
    }
  }
  const width = exact ? limitW : w, height = exact ? limitH : h;
  if (width === nativeW && height === nativeH) return { frames: poses, travel };
  const problem = frameTotalProblem(poses.length, width, height);
  if (problem) fail('fit', problem);
  const dx = Math.floor((width - w) / 2), dy = Math.floor((height - h) / 2);
  const point = ([x, y]) => [dx + x * w / nativeW, dy + y * h / nativeH];
  const seen = new Map();
  const frames = poses.map(pose => {
    if (seen.has(pose)) return seen.get(pose);
    const src = w === nativeW && h === nativeH ? pose.data : shrink(pose, w, h);
    let data = src;
    if (width !== w || height !== h) {
      data = new Uint8ClampedArray(width * height * 4);
      for (let y = 0; y < h; y++) {
        data.set(src.subarray(y * w * 4, (y + 1) * w * 4), ((dy + y) * width + dx) * 4);
      }
    }
    const next = { ...pose, width, height, data };
    if (pose.anchor) next.anchor = point(pose.anchor);
    if (pose.points) next.points = Object.fromEntries(Object.entries(pose.points).map(([name, p]) => [name, point(p)]));
    seen.set(pose, next);
    return next;
  });
  return { frames, travel: w === nativeW ? travel : travel?.map(x => x * w / nativeW) };
}
