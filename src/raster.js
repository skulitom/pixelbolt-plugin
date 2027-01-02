// Shared validation, colour math, polygon spans and scaled pixels for drawing, recipes and GIFs.
// Keep this layer independent of the recipe renderer, inspection, compilers and file formats.
// All three paths must use the same pixel grid, error classes, limits and alpha rounding.
import { DISPLAY_SCALE, drawDetail, hasDrawing } from './detail.js';

export class PixelError extends Error {
  constructor(path, message) { super(`${path}: ${message}`); this.name = 'PixelError'; this.path = path; }
}

export const fail = (path, message) => { throw new PixelError(path, message); };

export const own = (obj, key) => Object.hasOwn(obj, key);
export const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

export function integer(value, path, min = -4096, max = 4096) {
  if (value === undefined) fail(path, `missing; expected an integer from ${min} to ${max}`);
  if (!Number.isInteger(value) || value < min || value > max) fail(path, `expected an integer from ${min} to ${max}`);
  return value;
}

export function name(value, path) {
  if (typeof value !== 'string' || !/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(value)) fail(path, 'use 1–64 letters, digits, underscores or hyphens, starting with a letter');
  if (/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(value)) fail(path, 'reserved filename; choose a portable name');
  return value;
}
export { name as portableName };

export function parseColor(value, palette = {}, path = 'color') {
  if (typeof value !== 'string') fail(path, 'expected a palette name or hex color');
  if (own(palette, value)) value = palette[value];
  if (value === 'transparent') return [0, 0, 0, 0];
  if (typeof value !== 'string' || !/^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(value)) fail(path, `unknown color ${JSON.stringify(value)}; use a palette name or #RGB, #RGBA, #RRGGBB, #RRGGBBAA`);
  const hex = parseInt(value.slice(1), 16);
  // A short channel repeats its nibble. Both forms return fresh straight RGBA bytes.
  if (value.length === 4) return [(hex >>> 8) * 17, (hex >>> 4 & 15) * 17, (hex & 15) * 17, 255];
  if (value.length === 5) return [(hex >>> 12) * 17, (hex >>> 8 & 15) * 17, (hex >>> 4 & 15) * 17, (hex & 15) * 17];
  if (value.length === 7) return [hex >>> 16, hex >>> 8 & 255, hex & 255, 255];
  return [hex >>> 24, hex >>> 16 & 255, hex >>> 8 & 255, hex & 255];
}

// A colour given as an option, not written in a document. A shell reads # as a comment, so the six or eight hex digits
// of a colour may come without it, where they are no palette name.
export function optionColor(value, palette = {}, path = 'color') {
  return parseColor(typeof value === 'string' && /^(?:[\da-f]{6}|[\da-f]{8})$/i.test(value) && !own(palette, value) ? `#${value}` : value, palette, path);
}

export function blend(data, i, color, opacity = 1) {
  const a = color[3] / 255 * opacity;
  if (a === 0) return;
  if (a === 1) { data.set(color, i); return; }
  const old = data[i + 3] / 255, out = a + old * (1 - a);
  for (let c = 0; c < 3; c++) data[i + c] = Math.round((color[c] * a + data[i + c] * old * (1 - a)) / out);
  data[i + 3] = Math.round(out * 255);
}

// Canvas sizes. A recipe with several frames (an animation) is at most CANVAS_SIDE pixels a side and FRAME_PIXELS a
// frame (320×180, 480×270, 640×360, 512×512 and 1024×256 fit), the same as a scene's view. A recipe with a single
// frame (a still: a backdrop, mural or wallpaper drawn at one pixel per screen pixel) may be up to 4096 a side. Every
// recipe's frames share FRAME_AREA pixels in all, which keeps a still and the studio, the playground, the MCP server
// and the atlas within bounds: 16 frames of 512×512, 72 of 320×180.
export const CANVAS_SIDE = 1024, FRAME_PIXELS = 262144, STILL_SIDE = 4096, FRAME_AREA = 4194304;
// Pose sources (describeStampRecipe, authoring.js) keep 256 a side: a rig's per-frame cost is not budgeted.
export const POSE_SIDE = 256;
export const grouped = value => String(value).replace(/\B(?=(\d{3})+$)/g, ',');
// Whether width × height is an animation frame: at most CANVAS_SIDE a side and FRAME_PIXELS in all. A compiled effect,
// an imported frame, a resized canvas and a scene asset are held to it too, and say so with frameAreaProblem.
export const frameFits = (width, height) => width <= CANVAS_SIDE && height <= CANVAS_SIDE && width * height <= FRAME_PIXELS;
// The per-frame limit in words, without examples (check.js leads its size fixes with it).
export const FRAME_LIMIT = `an animation frame is at most ${CANVAS_SIDE} pixels a side and ${grouped(FRAME_PIXELS)} in all`;
// Screen sizes named as examples, those the limit holds.
const FRAME_EXAMPLES = [[320, 180], [480, 270], [640, 360], [512, 512]].filter(([w, h]) => frameFits(w, h)).map(([w, h]) => `${w}×${h}`);
// What the per-frame limit says of a width × height frame past it (its area, or else a side), with sizes that fit; null
// when it fits. One wording for every recipe, source and asset held to an animation frame.
export function frameAreaProblem(width, height) {
  if (frameFits(width, height)) return null;
  const past = width * height > FRAME_PIXELS ? `is ${grouped(width * height)} pixels` : `is past ${CANVAS_SIDE} pixels a side`;
  return `a ${width}×${height} frame ${past}; ${FRAME_LIMIT} (${FRAME_EXAMPLES.slice(0, -1).join(', ')} and ${FRAME_EXAMPLES.at(-1)} fit)`;
}
// What the total says when `count` frames of width × height pass FRAME_AREA, with how many of that size fit; null
// when they fit. One wording for every recipe and source that makes frames.
export function frameTotalProblem(count, width, height) {
  if (width * height * count <= FRAME_AREA) return null;
  const fit = Math.floor(FRAME_AREA / (width * height));
  return `${count} frames of ${width}×${height} are ${grouped(width * height * count)} pixels; a recipe's frames hold at most ${grouped(FRAME_AREA)} in all, so ${fit ? `${fit} frame${fit === 1 ? '' : 's'} of ${width}×${height} fit` : `not one frame of ${width}×${height} fits`}: use fewer frames or a smaller canvas`;
}
// The sheet's columns when the recipe gives none: up to 8, and as many frames as keep the sheet within 4096 pixels
// wide at scale 1 (one column at least).
export const sheetColumns = (frames, width) => Math.min(frames, 8, Math.max(1, Math.floor(4096 / width)));
// The largest image one PNG holds (png.js), so each scaled frame of an export fits it.
export const PNG_PIXELS = 16777216;
// The largest whole scale below `scale` at which `pixels` (their count at scale 1) stay within `limit`, or 0 when not
// even scale 1 does: what a budget refusal names.
export function largestScale(pixels, limit, scale) {
  let k = scale - 1;
  while (k >= 1 && pixels * k * k > limit) k--;
  return k;
}

// Trace a continuous segment through pixel centres. Only the endpoints must land
// on their snapped positions. Between them sample the original slope, constrained
// to a connected one-pixel staircase. Consume rows once, from the top down.
function sampledEdge(x, y, endX, endY) {
  if (y > endY) { [x,endX] = [endX,x]; [y,endY] = [endY,y]; }
  const top = Math.round(y), bottom = Math.round(endY);
  const first = Math.round(x), last = Math.round(endX), step = Math.sign(last - first);
  const dx = Math.abs(last - first), dy = bottom - top;
  if (!dy) return { top, bottom, span: () => [Math.min(first,last),Math.max(first,last)] };
  if (dy > dx) return { top, bottom, span(row) {
    const at = Math.round(x + (row-y) * (endX-x) / (endY-y));
    const col = Math.max(first-(row-top), last-(bottom-row), Math.min(at, first+(row-top), last+(bottom-row)));
    return [col,col];
  }};
  let k = 0;
  return { top, bottom, span(row) {
    const start = first + step*k;
    while (k < dx) {
      const at = Math.round(y + (first+step*(k+1)-x) * (endY-y) / (endX-x));
      if (Math.max(bottom-(dx-k-1), Math.min(at,top+k+1,bottom)) > row) break;
      k++;
    }
    const end = first + step*k;
    k++;
    return [Math.min(start,end),Math.max(start,end)];
  }};
}

export function sampledLine([start,end], visit) {
  const trace = sampledEdge(...start,...end);
  for (let row = trace.top; row <= trace.bottom; row++) {
    const [left,right] = trace.span(row);
    for (let col = left; col <= right; col++) visit(col,row);
  }
}

// Emit disjoint inclusive spans, so translucent edges and shared vertices paint each pixel once.
// Vertices and the traced boundary sit on pixel centres, so the interior must be sampled on the
// same grid: crossings are taken on the row itself (each side counts from its upper end up to,
// not including, its lower end) and pair up even-odd, and an interior span holds the centres
// strictly between a pair. Sampled anywhere else, the fill shifts against the outline: half a row
// lower left a pinhole inside every right edge sloping down-left and a stray pixel outside every
// left edge sloping that way. Every boundary pixel lies within half a pixel of its crossing, so
// the boundary and interior meet with no gap. Trace each boundary from its upper endpoint so a
// Bresenham tie selects the same pixel when the vertex order is reversed.
export function polygonSpans(points, filled, spend, visit, prepareRow) {
  const ys = points.map(([, y]) => Math.round(y)), top = Math.min(...ys), bottom = Math.max(...ys);
  const sides = points.map(([x, y], i) => {
    let [endX, endY] = points[(i + 1) % points.length];
    if (y > endY || (y === endY && x > endX)) { [x, endX] = [endX, x]; [y, endY] = [endY, y]; }
    if (![x,y,endX,endY].every(Number.isInteger)) {
      spend(Math.abs(Math.round(endX)-Math.round(x)) + 1);
      return { x, y, endX, endY, trace: sampledEdge(x,y,endX,endY) };
    }
    return { x, y, endX, endY, dx: Math.abs(endX - x), dy: endY - y, step: Math.sign(endX - x) };
  });
  spend((bottom - top + 1) * sides.length);
  for (let row = top; row <= bottom; row++) {
    const edges = [], crossings = [];
    for (const { x, y, endX, endY, dx, dy, step, trace } of sides) {
      if (trace) {
        if (row >= trace.top && row <= trace.bottom) edges.push(trace.span(row));
        if (filled && row >= y && row < endY) crossings.push(x + (row-y) * (endX-x) / (endY-y));
        continue;
      }
      if (row < y || row > endY) continue;
      if (!dy) { edges.push([x, endX]); continue; }
      const k = row - y;
      if (filled && row < endY) crossings.push(x + step * dx * k / dy);
      // A steep line visits one column on this row. For a shallow line, collect all
      // major-axis steps whose rounded minor-axis coordinate is k (the line op's ties).
      if (dy >= dx) {
        const px = x + step * Math.round(k * dx / dy);
        edges.push([px, px]);
      } else {
        const a = x + step * Math.max(0, Math.ceil((k - .5) * dx / dy));
        const b = x + step * Math.min(dx, Math.ceil((k + .5) * dx / dy) - 1);
        edges.push([Math.min(a, b), Math.max(a, b)]);
      }
    }
    crossings.sort((a, b) => a - b);
    prepareRow?.(row, sides, crossings);
    for (let i = 0; i < crossings.length; i += 2) {
      const left = Math.floor(crossings[i]) + 1, right = Math.ceil(crossings[i + 1]) - 1;
      if (left <= right) edges.push([left, right]);
    }
    edges.sort((a, b) => a[0] - b[0]);
    let [left, right] = edges[0];
    for (let i = 1; i < edges.length; i++) {
      const [lo, hi] = edges[i];
      if (lo > right + 1) { visit(row, left, right); left = lo; }
      right = Math.max(right, hi);
    }
    visit(row, left, right);
  }
}

// What a GIF, video frames or a check say of stills: there is no animation to play, and how to make one.
export const stillsHaveNoAnimation = (what, tiles = false) => {
  const kind = tiles ? 'tiles (a tile set whose recipe names no animations)' : 'stills ("animations": {} in the recipe)';
  const hint = 'list the frames to play under "animations", such as { "loop": { "frames": ["a", "b"] } }';
  return `the frames are ${kind}, so there is no animation to ${what}: ${hint}${tiles ? '' : ', or remove the field to play every frame in order'}`;
};

// Bound automatic review renders by both the per-image and full playback limits.
export function displayScale({frames,width,height}, played = frames.length) {
  if (!frames.some(frame => hasDrawing(frame.data))) return 1;
  const area = width * height;
  return Math.max(1, largestScale(area * Math.max(4, frames.length, played), 67108864, DISPLAY_SCALE + 1));
}

export function displayPixels(data, width, height, scale = DISPLAY_SCALE) {
  integer(scale,'scale',1,16);
  if (scale>1 && hasDrawing(data)) return drawDetail(data,width,height,scale,blend) ?? scalePixels(data,width,height,scale);
  return scalePixels(data,width,height,scale);
}

export function scalePixels(data, width, height, scale = 1) {
  integer(scale, 'scale', 1, 16);
  const result = new Uint8ClampedArray(width * height * scale * scale * 4);
  if (scale === 1) { result.set(data.length > result.length ? data.subarray(0, result.length) : data); return result; }
  // Each source row is widened once, byte by byte, and that row copied into the rest of its `scale` rows.
  const rowBytes = width * scale * 4;
  for (let y = 0; y < height; y++) {
    const top = y * scale * rowBytes;
    for (let x = 0, from = y * width * 4, to = top; x < width; x++, from += 4) for (let r = 0; r < scale; r++, to += 4) {
      result[to] = data[from]; result[to + 1] = data[from + 1]; result[to + 2] = data[from + 2]; result[to + 3] = data[from + 3];
    }
    for (let r = 1; r < scale; r++) result.copyWithin(top + r * rowBytes, top, top + rowBytes);
  }
  return result;
}
