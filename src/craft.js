// Browser-compatible pixel-art helpers shared by the renderer, patches and authoring compilers: ordered dither,
// cleanup of doubled corners and stray pixels, pixel-art rotation of palette grids, rewrite rules, easing and seeded
// hashing. Several follow node designs from Pixel Composer (MIT). Everything is deterministic: integer hashing
// instead of Math.random, and polynomial trigonometry instead of Math.sin, whose last bit may differ between engines.
// Inputs are validated by the callers, which own the error paths. No I/O and no imports.

// ---- Ordered dither ----------------------------------------------------------------------------------------------
export const DITHER_PATTERNS = ['bayer2', 'bayer4', 'bayer8', 'noise', 'value'];
function bayer(size) {
  let matrix = [[0]];
  while (matrix.length < size) {
    const n = matrix.length, next = Array.from({ length: n * 2 }, () => new Array(n * 2));
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const v = 4 * matrix[y][x];
      next[y][x] = v; next[y][x + n] = v + 2; next[y + n][x] = v + 3; next[y + n][x + n] = v + 1;
    }
    matrix = next;
  }
  return matrix;
}
// Checks a pattern: a Bayer name, or 1–16 rows of 1–16 integer ranks from 0 to cells − 1. Returns null, or
// [path suffix, message] so each caller reports its own error path.
export function patternProblem(pattern) {
  const names = DITHER_PATTERNS.join(', ');
  if (typeof pattern === 'string') return DITHER_PATTERNS.includes(pattern) ? null : ['', `expected ${names} or a matrix of ranks`];
  const columns = Array.isArray(pattern) && Array.isArray(pattern[0]) ? pattern[0].length : 0;
  if (!Array.isArray(pattern) || !pattern.length || pattern.length > 16 || columns < 1 || columns > 16) return ['', `expected ${names} or 1–16 rows of 1–16 ranks`];
  const cells = pattern.length * columns;
  for (const [r, row] of pattern.entries()) {
    if (!Array.isArray(row) || row.length !== columns) return [`[${r}]`, `all rows must have ${columns} ranks`];
    for (const [k, rank] of row.entries()) if (!Number.isInteger(rank) || rank < 0 || rank >= cells) return [`[${r}][${k}]`, `expected an integer from 0 to ${cells - 1}`];
  }
  return null;
}
// Returns threshold(x, y) in (0, 1) for a named Bayer pattern or a custom matrix of ranks. A matrix whose highest rank
// is n has n + 1 levels, so [[0, 1], [1, 0]] is a checkerboard at 0.5. A pixel is on when its threshold is below the
// density. Thresholds follow canvas coordinates, so neighbouring areas line up. `noise` is seeded white noise with no
// period, so a large area shows no repeating grid: each pixel keeps its threshold for a given seed, so a density
// that rises frame by frame dissolves pixels in one fixed order, and another seed gives another order. `value` is
// seeded smooth noise whose clumps are about `scale` pixels across (moss, rubble, grass patches): neighbouring
// thresholds are close, so a density draws connected blobs instead of speckle.
export function ditherThreshold(pattern, [ox, oy] = [0, 0], seed = 0, scale = 4) {
  if (pattern === 'noise') return (x, y) => ((hash(seed, x + ox, y + oy) >>> 8) + 0.5) / 16777216;
  if (pattern === 'value') return (x, y) => valueThreshold(seed, scale, x + ox, y + oy);
  const matrix = typeof pattern === 'string' ? bayer({ bayer2: 2, bayer4: 4, bayer8: 8 }[pattern]) : pattern;
  const h = matrix.length, w = matrix[0].length, levels = Math.max(...matrix.flat()) + 1;
  return (x, y) => (matrix[(((y + oy) % h) + h) % h][(((x + ox) % w) + w) % w] + 0.5) / levels;
}
// How far each pixel's thresholds sit below a layer's on this canvas, as a share of the band's gap: (1 - pattern) ×
// dither, for a layer holding `threshold` (a ditherThreshold) and `dither`. Worked out once per layer and canvas, since
// the pattern never moves.
const FEATHERS = new WeakMap();
export function feathersOf(layer, width, height) {
  let known = FEATHERS.get(layer);
  if (!known || known.width !== width || known.height !== height) {
    const values = new Float64Array(width * height);
    for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) values[j * width + i] = (1 - layer.threshold(i, j)) * layer.dither;
    known = { width, height, values };
    FEATHERS.set(layer, known);
  }
  return known.values;
}

// ---- Seeded hashing and engine-independent maths -----------------------------------------------------------------
// A 32-bit hash of integers (MurmurHash3-style mixing). The same inputs give the same value on every platform.
export function hash(...values) {
  let h = 0x811c9dc5;
  for (const value of values) {
    let k = Math.imul(value | 0, 0xcc9e2d51); k = (k << 15) | (k >>> 17); k = Math.imul(k, 0x1b873593);
    h ^= k; h = (h << 13) | (h >>> 19); h = (Math.imul(h, 5) + 0xe6546b64) | 0;
  }
  h ^= values.length; h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;
  return h >>> 0;
}
export const random = (...values) => hash(...values) / 4294967296;

// ---- Smooth value noise --------------------------------------------------------------------------------------------
// Two octaves of seeded lattice values, `scale` pixels apart and then half that, blended with smoothstep weights:
// polynomials only, so every engine computes the same bits. A smooth field crowds its values around the middle, so
// each scale's distribution is sampled once and the field is mapped through it. Thresholds are then uniform, and a
// density of 0.3 covers about 30% of a large area, as with the other patterns.
function lattice(seed, salt, size, x, y) {
  const fx = (x + 0.5) / size, fy = (y + 0.5) / size, ix = Math.floor(fx), iy = Math.floor(fy);
  const tx = fx - ix, ty = fy - iy, u = tx * tx * (3 - 2 * tx), v = ty * ty * (3 - 2 * ty);
  const at = (i, j) => hash(seed, salt, ix + i, iy + j) / 4294967296;
  return (at(0, 0) * (1 - u) + at(1, 0) * u) * (1 - v) + (at(0, 1) * (1 - u) + at(1, 1) * u) * v;
}
const smoothField = (seed, scale, x, y) => lattice(seed, 1, scale, x, y) * 0.7 + lattice(seed, 2, scale / 2, x, y) * 0.3;
const fieldSamples = new Map();
function valueThreshold(seed, scale, x, y) {
  if (!fieldSamples.has(scale)) {
    const samples = new Float64Array(16384);
    for (let k = 0; k < samples.length; k++) samples[k] = smoothField(1, scale, hash(k, 1) % 1048576, hash(k, 2) % 1048576);
    fieldSamples.set(scale, samples.sort());
  }
  const samples = fieldSamples.get(scale), value = smoothField(seed, scale, x, y);
  let low = 0, high = samples.length; // the number of samples at or below this value
  while (low < high) { const mid = (low + high) >> 1; if (samples[mid] <= value) low = mid + 1; else high = mid; }
  return (low + 0.5) / (samples.length + 1);
}

const PI = 3.141592653589793;
// Taylor polynomials on [-45°, 45°]; +, * and / are correctly rounded everywhere, so the bits never vary.
function sinCore(x) {
  const x2 = x * x;
  return x * (1 + x2 * (-1 / 6 + x2 * (1 / 120 + x2 * (-1 / 5040 + x2 * (1 / 362880 + x2 * (-1 / 39916800 + x2 * (1 / 6227020800 + x2 * (-1 / 1307674368000 + x2 / 355687428096000))))))));
}
function cosCore(x) {
  const x2 = x * x;
  return 1 + x2 * (-1 / 2 + x2 * (1 / 24 + x2 * (-1 / 720 + x2 * (1 / 40320 + x2 * (-1 / 3628800 + x2 * (1 / 479001600 + x2 * (-1 / 87178291200 + x2 / 20922789888000)))))));
}
export function sinDeg(degrees) {
  let d = degrees % 360; if (d < 0) d += 360;
  const quadrant = Math.round(d / 90), x = (d - quadrant * 90) * PI / 180;
  switch (quadrant % 4) { case 0: return sinCore(x); case 1: return cosCore(x); case 2: return -sinCore(x); default: return -cosCore(x); }
}
export const cosDeg = degrees => sinDeg(degrees + 90);

// The angle of (x, y) in degrees clockwise from +x (y points down), in [0, 360). Two half-angle steps bring the
// tangent under 0.2, where the Taylor series to t^21 is exact to double precision: + − × ÷ and sqrt only.
export function atan2Deg(y, x) {
  if (x === 0 && y === 0) return 0;
  const ax = Math.abs(x), ay = Math.abs(y), small = ay <= ax;
  let t = small ? ay / ax : ax / ay;
  t = t / (1 + Math.sqrt(1 + t * t));
  t = t / (1 + Math.sqrt(1 + t * t));
  const t2 = t * t;
  const series = t * (1 + t2 * (-1 / 3 + t2 * (1 / 5 + t2 * (-1 / 7 + t2 * (1 / 9 + t2 * (-1 / 11 + t2 * (1 / 13 + t2 * (-1 / 15 + t2 * (1 / 17 + t2 * (-1 / 19 + t2 / 21))))))))));
  let a = 4 * series * 180 / PI;
  if (!small) a = 90 - a;
  if (x < 0) a = 180 - a;
  if (y < 0) a = 360 - a;
  return a >= 360 ? a - 360 : a;
}

// Easing presets for authored motion that is later rounded to whole pixels. Polynomials only, for the same reason.
export const EASINGS = ['linear', 'hold', 'in', 'out', 'inOut', 'overshoot', 'bounce'];
export function ease(name, t) {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  if (name === 'hold') return 0;
  if (name === 'in') return t * t * t;
  if (name === 'out') { const u = 1 - t; return 1 - u * u * u; }
  if (name === 'inOut') { if (t < 0.5) return 4 * t * t * t; const u = 2 - 2 * t; return 1 - u * u * u / 2; }
  if (name === 'overshoot') { const u = t - 1; return 1 + 2.70158 * u * u * u + 1.70158 * u * u; }
  if (name === 'bounce') {
    if (t < 1 / 2.75) return 7.5625 * t * t;
    if (t < 2 / 2.75) { const u = t - 1.5 / 2.75; return 7.5625 * u * u + 0.75; }
    if (t < 2.5 / 2.75) { const u = t - 2.25 / 2.75; return 7.5625 * u * u + 0.9375; }
    const u = t - 2.625 / 2.75; return 7.5625 * u * u + 0.984375;
  }
  return t;
}

// ---- Lines ---------------------------------------------------------------------------------------------------------
// Visits the pixels of a one-pixel Bresenham line, both endpoints included: the renderer's `line` operation and
// effect trails share it, so a cropped trail keeps exactly the pixels a drawn one would have.
export function traceLine(x, y, x2, y2, visit) {
  const dx = Math.abs(x2 - x), sx = x < x2 ? 1 : -1, dy = -Math.abs(y2 - y), sy = y < y2 ? 1 : -1;
  let error = dx + dy;
  while (true) {
    visit(x, y);
    if (x === x2 && y === y2) return;
    const e = 2 * error;
    if (e >= dy) { error += dy; x += sx; }
    if (e <= dx) { error += dx; y += sy; }
  }
}

// Painted segments share the polygon scan converter's upper-end tie rule.
// Keep the directed walker for callers that depend on visit order.
export function paintLine(x, y, x2, y2, visit) {
  if (y > y2) traceLine(x2, y2, x, y, visit);
  else traceLine(x, y, x2, y2, visit);
}

// ---- Colour distance --------------------------------------------------------------------------------------------
// Red-mean distance before taking the square root. Keep this scale for both palette matching and ramp measurements.
export function colorDistanceSquared(rgb, c) {
  const mean = (rgb[0] + c[0]) / 2, dr = rgb[0] - c[0], dg = rgb[1] - c[1], db = rgb[2] - c[2];
  return (512 + mean) * dr * dr + 1024 * dg * dg + (767 - mean) * db * db;
}

// The one of `candidates` (RGB triples) nearest `rgb` by the red-mean weighted distance, which follows how far apart
// colours look much better than plain RGB and needs only + − ×; the first of equally near candidates wins.
export function nearestColor(rgb, candidates) {
  let best = 0, nearest = Infinity;
  for (let i = 0; i < candidates.length; i++) {
    const distance = colorDistanceSquared(rgb, candidates[i]);
    if (distance < nearest) { nearest = distance; best = i; }
  }
  return candidates[best];
}

// ---- Colour ids --------------------------------------------------------------------------------------------------
// Exact RGBA packed into one number; every fully transparent pixel is 0, whatever its hidden RGB.
export const pixelId = (data, at) => data[at + 3] ? (((data[at] << 24) | (data[at + 1] << 16) | (data[at + 2] << 8) | data[at + 3]) >>> 0) : 0;
export const colorOf = id => [id >>> 24, (id >>> 16) & 255, (id >>> 8) & 255, id & 255];
export function idsOf(data) {
  const ids = new Uint32Array(data.length / 4);
  for (let i = 0; i < ids.length; i++) ids[i] = pixelId(data, i * 4);
  return ids;
}

// ---- Cleanup: doubled corners and stray pixels ---------------------------------------------------------------------
// Proposes fixes on a working copy, in scan order, so the second pixel of a doubled pair is judged after the first.
// strays: a pixel whose in-canvas eight neighbours all share one other colour takes that colour (noise, pinholes,
//   isolated specks). An empty pixel closed in by drawn ones of several colours is a pinhole too (where two bands of
//   one body meet, no neighbourhood is one colour) and takes the colour most of them have, the first met on a tie;
//   so do the two cells of a hole that touch only at a corner, each closed in but for the other.
// corners: the corner pixel of an L-shaped step in a one-pixel line (a "double") takes the colour outside the step,
//   when those pixels agree. It needs exactly two perpendicular same-colour neighbours, a different colour on the
//   diagonal between them (so filled areas are untouched) and at least one arm one pixel long, so real right-angle
//   corners with longer arms survive. Repeats until stable (at most four passes).
// `allowed(index)` limits which pixels may change. `walls(index)` marks pixels that are neither the shape nor the space
// around it, such as an obstacle a liquid rests against: a corner pixel tucked against one is not a step in the shape's
// edge, so it stays. Returns [{ index, x, y, id, kind }] in scan order.
// `allowed` and `walls` are asked as the passes go. A caller whose answers come from masks kept beside the ids (which
// pixels are outline, which are fill) passes `took(index, from, id)`: it is told each change as it is made, the pixel
// at `index` taking the colour `id` of the in-canvas pixels at `from`, and moves its masks there, so the rest of the
// passes see the pixel as what it now is.
export function cleanupIds(ids, width, height, options = {}) {
  return cleanupIdsWithScratch(ids, width, height, options);
}

// A shape animation draws successive frames at the same size. Its Uint32 workspace
// starts each scan with a full copy of the current IDs, including blank pixels.
export function cleanupIdsWithScratch(ids, width, height, { corners = false, strays = false, allowed = () => true, walls = () => false, took = null } = {}, scratch) {
  const work = scratch ?? Uint32Array.from(ids), kinds = new Map();
  if (scratch) work.set(ids);
  const at = (x, y) => (x < 0 || y < 0 || x >= width || y >= height ? -1 : work[y * width + x]);
  const inCanvas = ([x, y]) => x >= 0 && y >= 0 && x < width && y < height, indexOf = ([x, y]) => y * width + x;
  if (strays) for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    if (!allowed(i)) continue;
    // A matching side neighbour rules out a stray of either kind. A coloured cell would
    // keep its colour, and an empty cell connected along a side is never a pinhole.
    const here = work[i];
    if ((x > 0 && work[i - 1] === here) || (x + 1 < width && work[i + 1] === here)
      || (y > 0 && work[i - width] === here) || (y + 1 < height && work[i + width] === here)) continue;
    let shared = -1, uniform = true;
    for (let dy = -1; dy <= 1 && uniform; dy++) for (let dx = -1; dx <= 1; dx++) {
      const n = dx || dy ? at(x + dx, y + dy) : -1;
      if (n < 0) continue;
      if (shared < 0) shared = n; else if (n !== shared) { uniform = false; break; }
    }
    if (uniform && shared >= 0 && shared !== work[i]) {
      work[i] = shared; kinds.set(i, 'stray');
      if (took) took(i, [[x - 1, y - 1], [x, y - 1], [x + 1, y - 1], [x - 1, y], [x + 1, y], [x - 1, y + 1], [x, y + 1], [x + 1, y + 1]].filter(inCanvas).map(indexOf), shared);
    } else if (!uniform && work[i] === 0) {
      // The empty neighbours of (px, py), leaving out (sx, sy).
      const open = (px, py, sx, sy) => { const list = []; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && !(px + dx === sx && py + dy === sy) && at(px + dx, py + dy) === 0) list.push([px + dx, py + dy]); return list; };
      const gaps = open(x, y, x, y);
      if (gaps.length > 1 || (gaps.length === 1 && (gaps[0][0] === x || gaps[0][1] === y || open(gaps[0][0], gaps[0][1], x, y).length))) continue;
      const counts = new Map();
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const n = dx || dy ? at(x + dx, y + dy) : -1; if (n > 0) counts.set(n, (counts.get(n) ?? 0) + 1); }
      let most = 0, fill = 0;
      for (const [id, count] of counts) if (count > most) { most = count; fill = id; }
      work[i] = fill; kinds.set(i, 'stray');
      if (took) took(i, [[x - 1, y - 1], [x, y - 1], [x + 1, y - 1], [x - 1, y], [x + 1, y], [x - 1, y + 1], [x, y + 1], [x + 1, y + 1]].filter(point => inCanvas(point) && at(point[0], point[1]) === fill).map(indexOf), fill);
    }
  }
  if (corners) for (let pass = 0; pass < 4; pass++) {
    let changed = false;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const i = y * width + x, color = work[i];
      if (!color || !allowed(i)) continue;
      const left = x > 0 && work[i - 1] === color, right = x + 1 < width && work[i + 1] === color;
      if (left === right) continue; // exactly one horizontal arm
      const up = y > 0 && work[i - width] === color, down = y + 1 < height && work[i + width] === color;
      if (up === down) continue; // exactly one vertical arm
      // Keep the original clockwise neighbour order (top, right, bottom, left) for the change callback.
      const dx = left ? -1 : 1, dy = up ? -1 : 1, verticalFirst = up || left;
      const ax = verticalFirst ? 0 : dx, ay = verticalFirst ? dy : 0;
      const bx = verticalFirst ? dx : 0, by = verticalFirst ? 0 : dy;
      if (at(x + ax + bx, y + ay + by) === color) continue; // part of a 2×2 block: a filled area
      if (at(x + 2 * ax, y + 2 * ay) === color && at(x + 2 * bx, y + 2 * by) === color) continue; // both arms extend
      const beyond = [[x - ax, y - ay], [x - bx, y - by], [x - ax - bx, y - ay - by]];
      if (beyond.some(([px, py]) => px >= 0 && py >= 0 && px < width && py < height && walls(py * width + px))) continue;
      const outside = beyond.map(([px, py]) => at(px, py)).filter(n => n >= 0);
      if (!outside.length || outside.some(n => n !== outside[0])) continue;
      work[i] = outside[0]; kinds.set(i, 'corner'); changed = true;
      if (took) took(i, beyond.filter(inCanvas).map(indexOf), outside[0]);
    }
    if (!changed) break;
  }
  return [...kinds].filter(([i]) => work[i] !== ids[i]).sort((a, b) => a[0] - b[0])
    .map(([i, kind]) => ({ index: i, x: i % width, y: Math.floor(i / width), id: work[i], kind }));
}

// ---- Pixel-art rotation ------------------------------------------------------------------------------------------
// Grids are palette rows; '.' and ' ' are transparent (code 0 while working).
const codesOf = rows => { const codes = new Uint16Array(rows.length * rows[0].length); rows.forEach((row, y) => { for (let x = 0; x < row.length; x++) { const c = row[x]; codes[y * row.length + x] = c === '.' || c === ' ' ? 0 : c.charCodeAt(0); } }); return codes; };
const rowsOf = (codes, w, h) => Array.from({ length: h }, (_, y) => Array.from({ length: w }, (_, x) => { const c = codes[y * w + x]; return c ? String.fromCharCode(c) : '.'; }).join(''));
// Scale2x (EPX): each pixel becomes four, taking a neighbour's colour where two neighbours agree across a corner.
function scale2x(src, w, h) {
  const out = new Uint16Array(w * h * 4), W = w * 2;
  const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : src[y * w + x]);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = src[y * w + x], a = at(x, y - 1), b = at(x + 1, y), c = at(x - 1, y), d = at(x, y + 1);
    out[2 * y * W + 2 * x] = c === a && c !== d && a !== b ? a : p;
    out[2 * y * W + 2 * x + 1] = a === b && a !== c && b !== d ? b : p;
    out[(2 * y + 1) * W + 2 * x] = d === c && d !== b && c !== a ? c : p;
    out[(2 * y + 1) * W + 2 * x + 1] = b === d && b !== a && d !== c ? d : p;
  }
  return out;
}
// Rotates clockwise by whole degrees around the centre of the pivot pixel without inventing colours (RotSprite
// style): three Scale2x passes enlarge the grid 8×, which rounds staircase edges, then every output pixel samples the
// enlarged grid where its centre lands when rotated back. Right angles are exact. `cleanup` removes doubled corners
// the resampling leaves. Returns trimmed rows, the pivot's position in them and a mapper for other points.
export function rotateRows(rows, degrees, pivot = [0, 0], { cleanup = true, stableRims = false } = {}) {
  const height = rows.length, width = rows[0].length, angle = ((degrees % 360) + 360) % 360;
  const cx = pivot[0] + 0.5, cy = pivot[1] + 0.5, cos = cosDeg(angle), sin = sinDeg(angle);
  const forward = (x, y) => [cx + (x - cx) * cos - (y - cy) * sin, cy + (x - cx) * sin + (y - cy) * cos];
  const inverse = (x, y) => [cx + (x - cx) * cos + (y - cy) * sin, cy - (x - cx) * sin + (y - cy) * cos];
  const box = [[0, 0], [width, 0], [0, height], [width, height]].map(([x, y]) => forward(x, y));
  const left = Math.floor(Math.min(...box.map(p => p[0])) + 1e-9), top = Math.floor(Math.min(...box.map(p => p[1])) + 1e-9);
  const right = Math.ceil(Math.max(...box.map(p => p[0])) - 1e-9), bottom = Math.ceil(Math.max(...box.map(p => p[1])) - 1e-9);
  const exact = angle % 90 === 0, scale = exact ? 1 : 8;
  const original = codesOf(rows);
  let source = original, sw = width, sh = height;
  if (!exact) for (let i = 0; i < 3; i++) { source = scale2x(source, sw, sh); sw *= 2; sh *= 2; }
  const w = right - left, h = bottom - top, out = new Uint16Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const [sx, sy] = inverse(left + x + 0.5, top + y + 0.5);
    if (sx >= 0 && sy >= 0 && sx < width && sy < height) out[y * w + x] = source[Math.floor(sy * scale) * sw + Math.floor(sx * scale)];
  }
  if (cleanup && !exact) {
    // Scale2x can both lose and duplicate a colour. Only shave surplus
    // pixels, so a thin band at an oblique angle keeps its original weight.
    const surplus = new Map();
    if (stableRims) {
      for (const id of out) if (id) surplus.set(id, (surplus.get(id) ?? 0) + 1);
      for (const id of original) if (id) surplus.set(id, (surplus.get(id) ?? 0) - 1);
    }
    for (const { index, id } of cleanupIds(out, w, h, { corners: true })) {
      const old = out[index];
      if (stableRims) {
        if (!(surplus.get(old) > 0) || (id && surplus.get(id) >= 0)) continue;
        surplus.set(old, surplus.get(old) - 1);
        if (id) surplus.set(id, surplus.get(id) + 1);
      }
      out[index] = id;
    }
  }
  // Trim transparent borders, keeping at least one cell.
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (out[y * w + x]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  if (x1 < 0) { x0 = 0; y0 = 0; x1 = 0; y1 = 0; }
  const tw = x1 - x0 + 1, th = y1 - y0 + 1, trimmed = new Uint16Array(tw * th);
  for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) trimmed[y * tw + x] = out[(y0 + y) * w + x0 + x];
  const originX = left + x0, originY = top + y0;
  const map = ([px, py]) => { const [x, y] = forward(px + 0.5, py + 0.5); return [Math.floor(x + 1e-9) - originX, Math.floor(y + 1e-9) - originY]; };
  return { rows: rowsOf(trimmed, tw, th), pivot: [pivot[0] - originX, pivot[1] - originY], map };
}

// Turns a round picture clockwise by `degrees` in place, as a wheel rolls: its outline stays exactly as drawn (a disc
// covers the same pixels at every angle), and what is inside turns. Every pixel copies the picture's pixel of its own
// kind, on the edge or inside it, nearest the spot under its centre, so the rim stays one closed line with its marks
// going round it. (turnRows turns a picture's sides, which a disc has none of: a cheese wheel came out a spiked blob.)
// Returns rows the size of `rows`.
export function rollRows(rows, degrees) {
  const h = rows.length, w = rows[0].length, c = cosDeg(degrees), s = sinDeg(degrees);
  const drawn = (x, y) => x >= 0 && y >= 0 && x < w && y < h && rows[y][x] !== '.' && rows[y][x] !== ' ';
  const rim = (x, y) => !drawn(x - 1, y) || !drawn(x + 1, y) || !drawn(x, y - 1) || !drawn(x, y + 1);
  if (((degrees % 360) + 360) % 360 === 0) return rows.slice();
  return rows.map((row, y) => Array.from(row, (ch, x) => {
    if (!drawn(x, y)) return ch;
    const px = x + 0.5 - w / 2, py = y + 0.5 - h / 2, u = px * c + py * s + w / 2, v = py * c - px * s + h / 2, edge = rim(x, y);
    let best = ch, near = Infinity;
    for (let j = Math.floor(v) - 1; j <= Math.floor(v) + 1; j++) for (let i = Math.floor(u) - 1; i <= Math.floor(u) + 1; i++) {
      if (!drawn(i, j) || rim(i, j) !== edge) continue;
      const d = (i + 0.5 - u) * (i + 0.5 - u) + (j + 0.5 - v) * (j + 0.5 - v);
      if (d < near) { near = d; best = rows[j][i]; }
    }
    return best;
  }).join(''));
}

// Turns a picture clockwise by `degrees` about its centre the way a pixel artist draws a turned sprite: its sides turned
// and rounded to whole pixels, so its corners sit on pixel corners and its edges are straight, even pixel steps with
// opposite sides alike, and every pixel copies one of the picture's from the same ring (its edge, the ring inside that,
// or further in) nearest the spot under its centre. A box stays a crisp box at every angle and changes a step at a time
// as it turns, and an outline or a frame round the picture stays one closed line. A corner that would end in a single
// pixel (a nub) takes the pixel beside it that the turned box nearly covers. (Resampled exactly, a turned box grows a
// nub at each corner and its sides step unevenly, so it looks bent; ranked by coverage it rounds into a blob; copied
// pixel for pixel its outline breaks and doubles.) `rows` are equal-width strings, '.' or ' ' empty. Returns the turned
// rows and `origin`, where their top-left lies relative to the picture's own top-left at angle 0 ([x, y], whole or half
// pixels): place them at Math.round(left + x), Math.round(top + y) for a picture whose top-left at angle 0 is (left, top).
export function turnRows(rows, degrees) {
  const h = rows.length, w = rows[0].length;
  const drawn = (x, y) => x >= 0 && y >= 0 && x < w && y < h && rows[y][x] !== '.' && rows[y][x] !== ' ';
  const angle = ((degrees % 360) + 360) % 360;
  if (angle === 0) return { rows: rows.slice(), origin: [0, 0] };
  const cos = cosDeg(angle), sin = sinDeg(angle), whole = v => (v < 0 ? -Math.round(-v) : Math.round(v));
  // The picture's top side turned, (ex, ey), and its left side, (fx, fy), each to whole pixels; rounded alike, a square's
  // sides stay a square's.
  const ex = whole(w * cos), ey = whole(w * sin), fx = -whole(h * sin), fy = whole(h * cos), D = 2 * (ex * fy - ey * fx);
  const xs = [0, ex, fx, ex + fx], ys = [0, ey, fy, ey + fy];
  const x0 = Math.min(...xs) - 1, y0 = Math.min(...ys) - 1, W = Math.max(...xs) - x0 + 1, H = Math.max(...ys) - y0 + 1;
  // A pixel (x, y) of the turned box, its corner at the origin: its centre is a·e + b·f, the picture's point (a·w, b·h).
  // Worked in twice the pixels, so the sums are whole and alike in every engine: A = a·D, B = b·D. A centre on a side
  // counts as inside on every side alike, so the turned box is as even as the box.
  const A = new Int32Array(W * H), B = new Int32Array(W * H), at = new Int32Array(W * H).fill(-1);
  const source = (c, near) => {
    // The picture's pixel under a centre, or with `near` the nearest drawn one within a pixel of it.
    const u = A[c] * w / D, v = B[c] * h / D, sx = Math.min(w - 1, Math.max(0, Math.floor(u))), sy = Math.min(h - 1, Math.max(0, Math.floor(v)));
    if (drawn(sx, sy) || !near) return drawn(sx, sy) ? sy * w + sx : -1;
    let least = Infinity, pick = -1;
    for (let y = sy - 1; y <= sy + 1; y++) for (let x = sx - 1; x <= sx + 1; x++) {
      const d = (x + 0.5 - u) * (x + 0.5 - u) + (y + 0.5 - v) * (y + 0.5 - v);
      if (drawn(x, y) && d < least) { least = d; pick = y * w + x; }
    }
    return pick;
  };
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const c = j * W + i, px = 2 * (x0 + i) + 1, py = 2 * (y0 + j) + 1;
    A[c] = px * fy - py * fx; B[c] = ex * py - ey * px;
    if (A[c] >= 0 && A[c] <= D && B[c] >= 0 && B[c] <= D) at[c] = source(c, false);
  }
  const inside = (i, j) => i >= 0 && j >= 0 && i < W && j < H && at[j * W + i] >= 0;
  const sides = (i, j) => inside(i - 1, j) + inside(i + 1, j) + inside(i, j - 1) + inside(i, j + 1);
  // Nubs: a pixel held by one side or none takes the empty pixel beside it that the turned box comes nearest to covering
  // (in the picture's pixels, how far its centre is from inside), if that is within half a pixel and touches another;
  // else it goes. Only where the picture's own pixel there was held by two sides: a line the picture draws one pixel
  // wide on the diagonal stays as drawn.
  const reach = c => Math.min(A[c] * w, (D - A[c]) * w, B[c] * h, (D - B[c]) * h) / D;
  const held = s => { const x = s % w, y = (s - x) / w; return drawn(x - 1, y) + drawn(x + 1, y) + drawn(x, y - 1) + drawn(x, y + 1) >= 2; };
  for (let pass = 0; pass < W * H; pass++) {
    let lone = -1;
    for (let c = 0; c < W * H && lone < 0; c++) if (at[c] >= 0 && sides(c % W, (c - (c % W)) / W) <= 1 && held(at[c])) lone = c;
    if (lone < 0) break;
    const i = lone % W, j = (lone - i) / W;
    let best = -1;
    for (const [x, y] of [[i - 1, j], [i + 1, j], [i, j - 1], [i, j + 1]]) {
      if (x < 0 || y < 0 || x >= W || y >= H || inside(x, y) || sides(x, y) < 2) continue;
      const c = y * W + x;
      if (reach(c) >= -0.5 && source(c, true) >= 0 && (best < 0 || reach(c) > reach(best))) best = c;
    }
    // And the same at the opposite corner, mirrored through the middle, so the turned box stays even.
    const mirror = c => { const x = c % W, y = (c - x) / W; return (H - 1 - y) * W + (W - 1 - x); };
    if (best >= 0) { at[best] = source(best, true); const m = mirror(best); if (at[m] < 0 && at[mirror(lone)] >= 0) at[m] = source(m, true); }
    else { at[lone] = -1; at[mirror(lone)] = -1; }
  }
  // Rings: 0 for a pixel beside an empty one, 1 for one beside that, 2 for anything further in.
  const rings = (width, height, filled) => {
    const ring = new Uint8Array(width * height).fill(2);
    const near = (i, j, k) => i < 0 || j < 0 || i >= width || j >= height || (k < 0 ? !filled(i, j) : ring[j * width + i] === k);
    for (let k = 0; k < 2; k++) for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
      if (!filled(i, j) || ring[j * width + i] < 2) continue;
      if (near(i - 1, j, k - 1) || near(i + 1, j, k - 1) || near(i, j - 1, k - 1) || near(i, j + 1, k - 1)) ring[j * width + i] = k;
    }
    return ring;
  };
  const was = rings(w, h, drawn), turned = rings(W, H, inside);
  // Inside, the colour comes from the picture enlarged 8× by Scale2x (as RotSprite does), so a thin line inside stays
  // joined as it turns: a colour of the inside pixels round the one under it, never the edge's spread inward.
  let big = codesOf(rows), bw = w, bh = h;
  for (let k = 0; k < 3; k++) { big = scale2x(big, bw, bh); bw *= 2; bh *= 2; }
  let left = W, top = H, right = -1, bottom = -1;
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) if (at[j * W + i] >= 0) {
    if (i < left) left = i; if (i > right) right = i; if (j < top) top = j; if (j > bottom) bottom = j;
  }
  if (right < 0) return { rows: [], origin: [0, 0] };
  const out = [];
  for (let j = top; j <= bottom; j++) {
    let row = '';
    for (let i = left; i <= right; i++) {
      const c = j * W + i;
      if (at[c] < 0) { row += '.'; continue; }
      let sx = at[c] % w, sy = (at[c] - sx) / w;
      const u = A[c] * w / D, v = B[c] * h / D;
      if (turned[c] === 2 && was[at[c]] === 2) {
        const code = big[Math.min(bh - 1, Math.floor(v * 8)) * bw + Math.min(bw - 1, Math.floor(u * 8))];
        let near = false;
        for (let y = sy - 1; y <= sy + 1 && !near; y++) for (let x = sx - 1; x <= sx + 1; x++) if (drawn(x, y) && was[y * w + x] === 2 && rows[y].charCodeAt(x) === code) { near = true; break; }
        row += near ? String.fromCharCode(code) : rows[sy][sx];
        continue;
      }
      if (was[at[c]] !== turned[c]) {
        // The pixel under it is from another ring: the nearest of the picture's in this one, if one is near.
        let least = Infinity;
        for (let y = sy - 2; y <= sy + 2; y++) for (let x = sx - 2; x <= sx + 2; x++) {
          if (!drawn(x, y) || was[y * w + x] !== turned[c]) continue;
          const d = (x + 0.5 - u) * (x + 0.5 - u) + (y + 0.5 - v) * (y + 0.5 - v);
          if (d < least) { least = d; sx = x; sy = y; }
        }
      }
      row += rows[sy][sx];
    }
    out.push(row);
  }
  // The turned box's middle on the picture's: its corner at ((w − ex − fx) / 2, (h − ey − fy) / 2).
  return { rows: out, origin: [(w - ex - fx) / 2 + x0 + left, (h - ey - fy) / 2 + y0 + top] };
}

// ---- Draft views -------------------------------------------------------------------------------------------------
// A small grid part turned as a pixel artist sketches it before drawing the view by hand, so an authored view starts
// from a draft instead of from nothing. Never used as art by itself: the poses compiler draws only authored views.
// A turn is whole quarter turns, exact, and what is left, at most 45° either way:
// - A long or thin part (a boot, a blade, a strap) slides its columns along a clean slope (1:6, 1:4, 1:3, 1:2, 2:3 or
//   1:1, the nearest), each column moved whole, so every pixel keeps its colour and every straight run along the part
//   becomes an even staircase. Columns identical to a neighbour are dropped first so the part keeps its length along
//   the slope, and rows slide the other way so a cross piece (a guard) tilts as far as the part. A tall part does the
//   same with rows. Where a coloured pixel is newly bared, the outline colour closes the gap, and an outline pixel
//   left sticking out alone goes.
// - A compact part (a hand, a head) keeps its area: the pixels the turned picture covers most, as many as it had, its
//   outline ring coloured from the picture's outline ring and its inside from its inside, and every pixel whose colour
//   none of its neighbours share (an eye, a rivet) drawn once, where it turns to.
// The anchor and named points move with the pixels under them (a point on a dropped column with the kept column beside
// it, toward the anchor). Returns { rows, anchor, points, how } with how one of
// flat, quarter, shear (with slope, and shortened, closed, nubs when they happened) or cover.
const DRAFT_SLOPES = [[0, 1, 0], [1, 6, 9.462322208025617], [1, 4, 14.036243467926479], [1, 3, 18.43494882292201],
  [1, 2, 26.56505117707799], [2, 3, 33.690067525979785], [1, 1, 45]];
const blank = key => key === '.' || key === ' ';
// Clockwise quarter turns of rows, an anchor and points, exact.
function quarterRows(rows, quarters, anchor, points) {
  let out = rows, at = anchor, named = points;
  for (let k = 0; k < ((quarters % 4) + 4) % 4; k++) {
    const h = out.length, from = out;
    out = Array.from({ length: from[0].length }, (_, y) => Array.from({ length: h }, (_, x) => from[h - 1 - x][y]).join(''));
    const turn = ([x, y]) => [h - 1 - y, x];
    at = turn(at); named = Object.fromEntries(Object.entries(named).map(([key, p]) => [key, turn(p)]));
  }
  return { rows: out, anchor: at, points: named };
}
// The colour that outlines a picture: the one most pixels on its edge have, when it holds at least half of them and at
// most a third of the other pixels touch an empty one. A blade drawn as a bare line has none.
function outlineKey(rows) {
  const h = rows.length, w = rows[0].length, drawn = (x, y) => x >= 0 && y >= 0 && x < w && y < h && !blank(rows[y][x]);
  const counts = new Map();
  let edge = 0, best = null, others = 0, open = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!drawn(x, y) || (drawn(x - 1, y) && drawn(x + 1, y) && drawn(x, y - 1) && drawn(x, y + 1))) continue;
    edge++; counts.set(rows[y][x], (counts.get(rows[y][x]) ?? 0) + 1);
  }
  for (const [key, n] of counts) if (2 * n >= edge && (best === null || n > counts.get(best))) best = key;
  if (best === null) return null;
  const bare = (x, y) => x >= 0 && y >= 0 && x < w && y < h && blank(rows[y][x]);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (drawn(x, y) && rows[y][x] !== best) {
    others++; if (bare(x - 1, y) || bare(x + 1, y) || bare(x, y - 1) || bare(x, y + 1)) open++;
  }
  return others && 3 * open <= others ? best : null;
}
// Pixels as { x, y, key, sx, sy }: x and y from the anchor pixel, sx and sy where the pixel was (null for one added).
function trimDraft(pixels, points) {
  if (!pixels.length) return { rows: ['.'], anchor: [0, 0], points };
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of pixels) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
  const grid = Array.from({ length: y1 - y0 + 1 }, () => new Array(x1 - x0 + 1).fill('.'));
  for (const p of pixels) grid[p.y - y0][p.x - x0] = p.key;
  return { rows: grid.map(row => row.join('')), anchor: [-x0, -y0], points: Object.fromEntries(Object.entries(points).map(([key, [x, y]]) => [key, [x - x0, y - y0]])) };
}
function shearDraft(rows, phi, anchor, points) {
  // Tall parts are turned as their transpose, the other way round.
  if (rows.length > rows[0].length) {
    const swap = ([x, y]) => [y, x], flip = rows[0].split('').map((_, x) => rows.map(row => row[x]).join(''));
    const done = shearDraft(flip, -phi, swap(anchor), Object.fromEntries(Object.entries(points).map(([key, p]) => [key, swap(p)])));
    const back = done.rows[0].split('').map((_, x) => done.rows.map(row => row[x]).join(''));
    return { ...done, rows: back, anchor: swap(done.anchor), points: Object.fromEntries(Object.entries(done.points).map(([key, p]) => [key, swap(p)])) };
  }
  const h = rows.length, w = rows[0].length, drawn = (x, y) => x >= 0 && y >= 0 && x < w && y < h && !blank(rows[y][x]);
  const sign = Math.sign(phi), [p, q] = DRAFT_SLOPES.reduce((best, s) => Math.abs(s[2] - Math.abs(phi)) < Math.abs(best[2] - Math.abs(phi)) ? s : best);
  const result = { how: 'shear', slope: `${p}:${q}` }, hyp = Math.sqrt(p * p + q * q);
  // Drop columns identical to their neighbour, from the longest run of them, farthest from the anchor first, until the
  // part's length along the slope is about its length flat.
  const column = x => rows.map(row => blank(row[x]) ? '.' : row[x]).join('');
  let left = w, right = -1;
  for (let x = 0; x < w; x++) for (let y = 0; y < h; y++) if (drawn(x, y)) { left = Math.min(left, x); right = Math.max(right, x); }
  const dropped = new Set();
  for (let n = Math.round((right - left + 1) * (1 - q / hyp)); n > 0; n--) {
    const kept = [];
    for (let x = left; x <= right; x++) if (!dropped.has(x)) kept.push(x);
    let pick = -1, run = 0;
    for (let i = 0; i < kept.length;) {
      let end = i;
      while (end + 1 < kept.length && column(kept[end + 1]) === column(kept[i])) end++;
      const live = kept.slice(i, end + 1), far = live.filter(c => c !== anchor[0]).sort((a, b) => Math.abs(b - anchor[0]) - Math.abs(a - anchor[0]) || b - a)[0];
      if (live.length > 1 && (live.length > run || (live.length === run && Math.abs(far - anchor[0]) > Math.abs(pick - anchor[0])))) { pick = far; run = live.length; }
      i = end + 1;
    }
    if (pick < 0) break;
    dropped.add(pick);
  }
  // Where a column lands once those before it (counted from the anchor) are gone.
  const closer = x => { let shift = 0; for (const d of dropped) { if (x > anchor[0] && d > anchor[0] && d < x) shift--; if (x < anchor[0] && d < anchor[0] && d > x) shift++; } return x + shift - anchor[0]; };
  // Rows slide the other way by sin·cos of the slope's angle, so a cross piece turns as far as the part, then columns
  // by the slope; halves round down the page.
  const cross = p * q / (p * p + q * q), place = (x, y) => { const u = closer(x), v = y - anchor[1], s = u + Math.floor(-sign * cross * v + 0.5); return [s, v + Math.floor(sign * p * s / q + 0.5)]; };
  let pixels = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (drawn(x, y) && !dropped.has(x)) { const [px, py] = place(x, y); pixels.push({ x: px, y: py, key: rows[y][x], sx: x, sy: y }); }
  if (dropped.size) result.shortened = dropped.size;
  const outline = outlineKey(rows);
  if (outline !== null) {
    const at = new Map(pixels.map(pixel => [`${pixel.x},${pixel.y}`, pixel])), has = (x, y) => at.has(`${x},${y}`);
    let closed = 0, nubs = 0;
    for (const pixel of [...pixels]) {
      if (pixel.key === outline) continue;
      for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
        if (has(pixel.x + dx, pixel.y + dy) || !drawn(pixel.sx + dx, pixel.sy + dy)) continue;
        const added = { x: pixel.x + dx, y: pixel.y + dy, key: outline, sx: null, sy: null };
        at.set(`${added.x},${added.y}`, added); pixels.push(added); closed++;
      }
    }
    // An outline pixel joined to one other along a side and to nothing else, which was joined to two before.
    for (let changed = true, pass = 0; changed && pass < 4; pass++) {
      changed = false;
      for (const pixel of pixels) {
        if (pixel.key !== outline || !has(pixel.x, pixel.y)) continue;
        const sides = [[1, 0], [0, 1], [-1, 0], [0, -1]].filter(([dx, dy]) => has(pixel.x + dx, pixel.y + dy));
        if (sides.length > 1) continue;
        if (pixel.sx !== null && [[1, 0], [0, 1], [-1, 0], [0, -1]].filter(([dx, dy]) => drawn(pixel.sx + dx, pixel.sy + dy)).length < 2) continue;
        if ([[1, 1], [1, -1], [-1, 1], [-1, -1]].some(([dx, dy]) => has(pixel.x + dx, pixel.y + dy) && !(sides.length && Math.abs(dx - sides[0][0]) + Math.abs(dy - sides[0][1]) === 1))) continue;
        if (sides.some(([dx, dy]) => at.get(`${pixel.x + dx},${pixel.y + dy}`).key !== outline)) continue;
        at.delete(`${pixel.x},${pixel.y}`); nubs++; changed = true;
      }
      pixels = pixels.filter(pixel => at.get(`${pixel.x},${pixel.y}`) === pixel);
    }
    if (closed) result.closed = closed;
    if (nubs) result.nubs = nubs;
  }
  // A point on a dropped column moves to the kept column beside it on the anchor's side, which held the same pixels.
  const onKept = x => { while (dropped.has(x)) x += x > anchor[0] ? -1 : 1; return x; };
  return { ...trimDraft(pixels, Object.fromEntries(Object.entries(points).map(([key, [x, y]]) => [key, place(onKept(x), y)]))), ...result };
}
function coverDraft(rows, phi, anchor, points) {
  const h = rows.length, w = rows[0].length, drawn = (x, y) => x >= 0 && y >= 0 && x < w && y < h && !blank(rows[y][x]);
  let count = 0, bx0 = w, by0 = h, bx1 = 0, by1 = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (drawn(x, y)) { count++; bx0 = Math.min(bx0, x); by0 = Math.min(by0, y); bx1 = Math.max(bx1, x + 1); by1 = Math.max(by1, y + 1); }
  // Turned about the middle of what is drawn; the anchor goes where its pixel turns to.
  const cos = cosDeg(phi), sin = sinDeg(phi), cx = (bx0 + bx1) / 2, cy = (by0 + by1) / 2;
  const back = (x, y) => [cx + (x - cx) * cos + (y - cy) * sin, cy - (x - cx) * sin + (y - cy) * cos];
  const ahead = ([x, y]) => [Math.floor(cx + (x + 0.5 - cx) * cos - (y + 0.5 - cy) * sin), Math.floor(cy + (x + 0.5 - cx) * sin + (y + 0.5 - cy) * cos)];
  const reach = Math.ceil(Math.max(bx1 - bx0, by1 - by0) * 0.75) + 2, X0 = Math.floor(cx) - reach, Y0 = Math.floor(cy) - reach, W = 2 * reach + 1, H = 2 * reach + 1;
  // How much of each pixel the turned picture covers, in 8 × 8 samples.
  const cover = new Int32Array(W * H);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    let n = 0;
    for (let b = 0; b < 8; b++) for (let a = 0; a < 8; a++) { const [u, v] = back(X0 + i + (a + 0.5) / 8, Y0 + j + (b + 0.5) / 8); if (drawn(Math.floor(u), Math.floor(v))) n++; }
    cover[j * W + i] = n;
  }
  // The best covered, as many as were drawn; pixels covered alike come in together unless that lands further from the
  // count than leaving them out.
  const order = [...cover.keys()].filter(i => cover[i]).sort((a, b) => cover[b] - cover[a] || a - b), mask = new Uint8Array(W * H);
  for (let k = 0, taken = 0; k < order.length && taken < count;) {
    let end = k;
    while (end < order.length && cover[order[end]] === cover[order[k]]) end++;
    if (taken + end - k - count > count - taken) break;
    for (let g = k; g < end; g++) mask[order[g]] = 1;
    taken += end - k; k = end;
  }
  const inside = (i, j) => i >= 0 && j >= 0 && i < W && j < H && mask[j * W + i] === 1;
  // Once over: a notch (empty, held on three sides) fills; then a spike (held on one side or none, with nothing on a
  // corner but beside what holds it) goes. The end of a diagonal run is held at a corner and stays.
  const held = (i, j) => [[-1, 0], [1, 0], [0, -1], [0, 1]].filter(([dx, dy]) => inside(i + dx, j + dy));
  const notches = [];
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) if (!mask[j * W + i] && held(i, j).length >= 3) notches.push(j * W + i);
  for (const c of notches) mask[c] = 1;
  const spikes = [];
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const sides = mask[j * W + i] ? held(i, j) : [];
    if (!mask[j * W + i] || sides.length > 1) continue;
    if (![[1, 1], [1, -1], [-1, 1], [-1, -1]].some(([dx, dy]) => inside(i + dx, j + dy) && !(sides.length && Math.abs(dx - sides[0][0]) + Math.abs(dy - sides[0][1]) === 1))) spikes.push(j * W + i);
  }
  for (const c of spikes) mask[c] = 0;
  // Rings: 0 beside an empty pixel, 1 beside that, 2 further in.
  const rings = (width, height, filled) => {
    const ring = new Uint8Array(width * height).fill(3);
    const near = (i, j, k) => i < 0 || j < 0 || i >= width || j >= height || (k < 0 ? !filled(i, j) : ring[j * width + i] === k);
    for (let k = 0; k < 2; k++) for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
      if (!filled(i, j) || ring[j * width + i] < 3) continue;
      if (near(i - 1, j, k - 1) || near(i + 1, j, k - 1) || near(i, j - 1, k - 1) || near(i, j + 1, k - 1)) ring[j * width + i] = k;
    }
    return ring.map(k => Math.min(k, 2));
  };
  const was = rings(w, h, drawn), now = rings(W, H, inside);
  // Each pixel copies the nearest of the picture's pixels in its own ring (else the next ring in, else any) round the
  // spot under its centre, leaving out `skip`.
  const nearest = (i, j, skip = -1) => {
    const [u, v] = back(X0 + i + 0.5, Y0 + j + 0.5), want = now[j * W + i];
    for (const ring of [want, want === 2 ? 1 : want === 1 ? 2 : 1, -1]) {
      let best = -1, least = Infinity;
      for (let y = Math.floor(v) - 2; y <= Math.floor(v) + 2; y++) for (let x = Math.floor(u) - 2; x <= Math.floor(u) + 2; x++) {
        if (!drawn(x, y) || y * w + x === skip || (ring >= 0 && was[y * w + x] !== ring)) continue;
        const d = (x + 0.5 - u) * (x + 0.5 - u) + (y + 0.5 - v) * (y + 0.5 - v);
        if (d < least) { least = d; best = y * w + x; }
      }
      if (best >= 0) return best;
    }
    return -1;
  };
  const from = new Int32Array(W * H).fill(-1);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) if (mask[j * W + i]) from[j * W + i] = nearest(i, j);
  // A pixel whose colour none of its eight neighbours share is drawn once, where it turns to.
  const key = s => rows[Math.floor(s / w)][s % w], placed = new Set();
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!drawn(x, y)) continue;
    let alone = true;
    for (let dy = -1; dy <= 1 && alone; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && drawn(x + dx, y + dy) && rows[y + dy][x + dx] === rows[y][x]) { alone = false; break; }
    const s = y * w + x, [ti, tj] = ahead([x, y]), target = (tj - Y0) * W + ti - X0;
    if (!alone || !inside(ti - X0, tj - Y0) || placed.has(target)) continue;
    for (let c = 0; c < W * H; c++) if (from[c] === s && c !== target) { const other = nearest(c % W, Math.floor(c / W), s); if (other >= 0) from[c] = other; }
    from[target] = s; placed.add(target);
  }
  const pixels = [], [ax, ay] = ahead(anchor);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) if (mask[j * W + i] && from[j * W + i] >= 0) pixels.push({ x: X0 + i - ax, y: Y0 + j - ay, key: key(from[j * W + i]) });
  return { ...trimDraft(pixels, Object.fromEntries(Object.entries(points).map(([name, p]) => { const [x, y] = ahead(p); return [name, [x - ax, y - ay]]; }))), how: 'cover' };
}
export function draftTurn(rows, degrees, { anchor = [0, 0], points = {} } = {}) {
  const turn = ((degrees % 360) + 360) % 360, signed = turn > 180 ? turn - 360 : turn;
  const quarters = Math.abs(signed) <= 45 ? 0 : Math.sign(signed) * Math.ceil((Math.abs(signed) - 45) / 90), phi = signed - 90 * quarters;
  const turned = quarterRows(rows, quarters, anchor, points);
  // Under half the gentlest slope (1:6), a turn draws nothing new.
  if (2 * Math.abs(phi) < DRAFT_SLOPES[1][2]) return { ...turned, how: quarters ? 'quarter' : 'flat' };
  // Long or thin: the spread of the drawn pixels along their main axis against across it (second moments), or a
  // quarter of them one pixel thick.
  const h = turned.rows.length, w = turned.rows[0].length, drawn = (x, y) => x >= 0 && y >= 0 && x < w && y < h && !blank(turned.rows[y][x]);
  let n = 0, mx = 0, my = 0, thin = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (drawn(x, y)) { n++; mx += x; my += y; if ((!drawn(x - 1, y) && !drawn(x + 1, y)) || (!drawn(x, y - 1) && !drawn(x, y + 1))) thin++; }
  if (!n) return { ...turned, how: 'flat' };
  mx /= n; my /= n;
  let xx = 1 / 12, yy = 1 / 12, xy = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (drawn(x, y)) { xx += (x - mx) * (x - mx) / n; yy += (y - my) * (y - my) / n; xy += (x - mx) * (y - my) / n; }
  const mean = (xx + yy) / 2, spread = Math.sqrt((xx - yy) * (xx - yy) / 4 + xy * xy), long = (mean + spread) >= 2.56 * (mean - spread);
  return long || 4 * thin >= n ? shearDraft(turned.rows, phi, turned.anchor, turned.points) : coverDraft(turned.rows, phi, turned.anchor, turned.points);
}

// ---- Structural parts --------------------------------------------------------------------------------------------
// A bone is drawn in its posed direction, never resampled from a drawing. The compiler validates inputs and supplies
// a ramp of one-character palette keys. Returned coordinates are symbol-local; pivot is the start joint.
const CLEAN_DIRECTIONS = (() => {
  const out = [];
  for (const [x, y] of [[1, 0], [4, 1], [3, 1], [2, 1], [1, 1]]) {
    const length = Math.sqrt(x * x + y * y);
    for (const [a, b, major, minor] of [[x / length, y / length, x, y], [y / length, x / length, y, x]]) {
      for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
        if (!out.some(p => p[0] === a * sx && p[1] === b * sy)) out.push([a * sx, b * sy, major * sx, minor * sy]);
      }
    }
  }
  return out;
})();
const SNAP_COS = cosDeg(4);
// Mirrors must be exact. A relit mirror draws a flipped part at the negated angle, so the direction of −θ is the
// direction of θ reflected bit for bit (the polynomials alone differ in the last bit at some angles), and every
// signed coordinate rounds halves away from zero (Math.round(−2.5) is −2, the mirror of 3).
const unitAt = angle => {
  const turn = ((angle % 360) + 360) % 360, folded = turn > 180 ? 360 - turn : turn, y = sinDeg(folded);
  return [cosDeg(folded), turn > 180 ? -y : y];
};
export const roundHalfAway = value => (value < 0 ? -Math.round(-value) : Math.round(value)) + 0; // + 0 turns −0 into 0
export function boneDirection(angle, snap = true, length) {
  const [x, y] = unitAt(angle);
  if (snap) {
    let best = SNAP_COS, direction = null;
    for (const candidate of CLEAN_DIRECTIONS) {
      const dot = x * candidate[0] + y * candidate[1];
      if (dot > best || (!direction && dot === best)) { best = dot; direction = candidate; }
    }
    if (direction) {
      // Keep clean steps only if they land on the actual joint. A fixed
      // angular window alone moves a long tip several cells on release.
      const [a, b, dx, dy] = direction;
      const candidate = { x: a, y: b, stepX: dx, stepY: dy, snapped: true };
      if (length === undefined) return candidate;
      const [u, v] = endOfBone(length, candidate, false);
      if (u === roundHalfAway(x * length) && v === roundHalfAway(y * length)) return candidate;
    }
  }
  return { x, y, stepX: x, stepY: y, snapped: false };
}
function endOfBone(length, direction, flipX) {
  const sign = flipX ? -1 : 1, ux = direction.x * sign, uy = direction.y * sign;
  let x = roundHalfAway(ux * length), y = roundHalfAway(uy * length);
  // At clean ratios, quantize the major-axis length first, then put the endpoint on that exact stepped slope.
  // Rounding both components independently would create a different slope (and uneven internal runs) on short bones.
  if (direction.snapped) {
    if (Math.abs(ux) >= Math.abs(uy)) y = roundHalfAway(x * direction.stepY / direction.stepX);
    else x = roundHalfAway(y * direction.stepX / direction.stepY);
  }
  return [x, y];
}
export const boneEnd = (length, angle, snap = true, flipX = false) => endOfBone(length, boneDirection(angle, snap, length), flipX);
const widthAt = (widths, t) => {
  if (widths.length === 2) return widths[0] + (widths[1] - widths[0]) * t;
  return t < .5 ? widths[0] + (widths[1] - widths[0]) * t * 2 : widths[1] + (widths[2] - widths[1]) * (t * 2 - 1);
};
// A part keeps, beside each pixel's colour, what the pixel is: fill (`fill`), outline (`line`) or neither. A cleanup
// pass that gives a pixel the colour of pixels round it makes it what they are, so the passes after it, and the
// compilers that read the masks, see the pixel as it is drawn: empty with them, outline when every one of them is
// outline, fill otherwise (where the outline shares a colour with a shade, a pixel between the two is the body's).
const takeKind = (fill, line, i, colour, from) => {
  const outline = colour !== 0 && from.length > 0 && from.every(n => line[n]);
  line[i] = outline ? 1 : 0; fill[i] = colour && !outline ? 1 : 0;
};
// The same corner criterion as cleanupIds, applied in-place to a fresh part. No change objects or working copy are
// needed here; checking the second pixel of each arm is enough to know whether both arms are longer than one.
function cleanPartCorners(codes, mask, edge, spine, w, h, neutral, spans, shadesOnly = false) {
  // All colour pixels sit inside an empty one-pixel border. Out-of-array reads two steps away are undefined,
  // which, just like cleanupIds' outside sentinel, cannot match a nonzero colour.
  const offsets = [-1, 1, -w, w];
  for (let pass = 0; pass < 4; pass++) {
    let changed = false;
    for (let y = 1; y < h - 1; y++) for (let i = y * w + spans[y * 2], end = y * w + spans[y * 2 + 1]; i <= end; i++) {
      const color = codes[i];
      const contour = edge[i] && !shadesOnly;
      if (!color || (!contour && !(spine[i] && color === neutral))) continue;
      let count = 0, a = 0, b = 0;
      for (let side = 0; side < 4; side++) {
        const offset = offsets[side];
        if (codes[i + offset] !== color) continue;
        if (count++ === 0) a = offset; else b = offset;
      }
      if (count !== 2 || a === -b || codes[i + a + b] === color) continue;
      if (codes[i + a * 2] === color && codes[i + b * 2] === color) continue;
      if (shadesOnly && !mask[i - a]) continue;
      const outside = codes[i - a];
      if (codes[i - b] !== outside || codes[i - a - b] !== outside) continue;
      codes[i] = outside; takeKind(mask, edge, i, outside, [i - a, i - b, i - a - b]);
      changed = true;
    }
    if (!changed) break;
  }
}
// Shade from the mask's exposed sides. Thin sections keep their base colour. Keeping the light in world coordinates
// makes highlights stay on the lit side as a part turns.
function finishPart(mask, w, h, left, top, { ramp, base, outline, light, thick, socket = () => false, spine = [], spans, protectFill = false }) {
  const codes = new Uint32Array(mask.length), edge = new Uint8Array(mask.length);
  const lx = cosDeg(light), ly = sinDeg(light), neutral = ramp[base].charCodeAt(0);
  const line = outline === 'selective' ? ramp[0] : outline;
  // Distinguish outline ownership even when a ramp shade uses the same
  // key. 65536 is outside the one-code-unit palette.
  const lineCode = line ? 65536 : 0;
  const bright = ramp[Math.min(ramp.length - 1, base + 1)].charCodeAt(0), dark = ramp[Math.max(0, base - 1)].charCodeAt(0);
  if (!spans) {
    spans = new Int16Array(h * 2);
    for (let y = 0; y < h; y++) {
      let lo = w, hi = -1;
      for (let x = 0; x < w; x++) if (mask[y * w + x]) { lo = Math.min(lo, x); hi = x; }
      spans[y * 2] = lo; spans[y * 2 + 1] = hi;
    }
  }
  const painted = new Int16Array(h * 2);
  for (let y = 0; y < h; y++) {
    painted[y * 2] = Math.max(1, Math.min(spans[y * 2], spans[(y - 1) * 2] ?? w, spans[(y + 1) * 2] ?? w) - 1);
    painted[y * 2 + 1] = Math.min(w - 2, Math.max(spans[y * 2 + 1], spans[(y - 1) * 2 + 1] ?? -1, spans[(y + 1) * 2 + 1] ?? -1) + 1);
  }
  for (let y = 1; y < h - 1; y++) for (let x = painted[y * 2], end = painted[y * 2 + 1]; x <= end; x++) {
    const at = y * w + x;
    if (mask[at]) codes[at] = neutral;
    else if (line && (mask[at - 1] || mask[at + 1] || mask[at - w] || mask[at + w])
      && !socket(left + x, top + y)) {
      codes[at] = lineCode; edge[at] = 1;
    }
  }
  const spineMask = new Uint8Array(mask.length);
  for (const [x, y] of spine) spineMask[(y - top) * w + x - left] = 1;
  // Keep the declared spine tips (including a one-pixel foot) during cleanup.
  // A two-cell diagonal has the same elbows as a surplus corner. On an
  // unoutlined band they are the fill itself. Keep its spine in both passes.
  cleanPartCorners(codes, mask, edge, spineMask, w, h, protectFill ? -1 : neutral, painted);
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 1; y < h - 1; y++) for (let x = painted[y * 2], end = painted[y * 2 + 1]; x <= end; x++) if (codes[y * w + x]) {
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  }
  if (x1 < 0) { x0 = y0 = x1 = y1 = 0; }
  // Shade the finished shape. A change of lighting cannot alter which
  // corners touch or whether a dark band belongs to the rim.
  if (thick) for (let y = y0; y <= y1; y++) for (let x = painted[y * 2], end = painted[y * 2 + 1]; x <= end; x++) {
    const at = y * w + x;
    if (!mask[at] || (thick !== true && !thick(left + x, top + y))) continue;
    const nx = mask[at - 1] - mask[at + 1], ny = mask[at - w] - mask[at + w];
    const facing = nx * lx + ny * ly;
    if (facing > 1e-9) codes[at] = bright; else if (facing < -1e-9) codes[at] = dark;
  }
  if (line && thick && spine.length) cleanPartCorners(codes, mask, edge, spineMask, w, h, neutral, painted, true);
  // A clipped boundary band can leave a lone shade value surrounded by one other colour. Match De-Stray's
  // in-canvas rule on the final crop, preserving spine pixels and never touching the external outline.
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const i = y * w + x;
    if (!mask[i] || spineMask[i]) continue;
    if ((x > x0 && codes[i - 1] === codes[i]) || (x < x1 && codes[i + 1] === codes[i])
      || (y > y0 && codes[i - w] === codes[i]) || (y < y1 && codes[i + w] === codes[i])) continue;
    let shared = -1, uniform = true;
    const around = [];
    for (let ny = Math.max(y0, y - 1); ny <= Math.min(y1, y + 1) && uniform; ny++) {
      for (let nx = Math.max(x0, x - 1); nx <= Math.min(x1, x + 1); nx++) {
        if (nx === x && ny === y) continue;
        const color = codes[ny * w + nx];
        if (shared < 0) shared = color; else if (shared !== color) { uniform = false; break; }
        around.push(ny * w + nx);
      }
    }
    if (uniform && shared > 0 && shared !== codes[i]) { codes[i] = shared; takeKind(mask, edge, i, shared, around); }
  }
  const width = x1 - x0 + 1, height = y1 - y0 + 1, rows = [], fill = new Uint8Array(width * height), outlineMask = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const lo = Math.max(0, Math.min(width, painted[(y + y0) * 2] - x0));
    const hi = Math.min(width - 1, Math.max(lo - 1, painted[(y + y0) * 2 + 1] - x0));
    let row = '.'.repeat(lo);
    for (let x = lo; x <= hi; x++) {
      const from = (y + y0) * w + x + x0, to = y * width + x;
      row += edge[from] ? line : codes[from] ? String.fromCharCode(codes[from]) : '.';
      fill[to] = mask[from]; outlineMask[to] = edge[from];
    }
    rows.push(row + '.'.repeat(width - hi - 1));
  }
  if (!line) {
    // Without an outline the crop edge itself participates in cleanup.
    // Use the public rule on the exact crop, including shaded spine pixels.
    const cropped = Uint32Array.from(rows.join(''), c => c === '.' ? 0 : c.charCodeAt(0));
    const keep = new Uint8Array(width * height);
    for (const [x, y] of spine) keep[(y - top - y0) * width + x - left - x0] = 1;
    // These are shade repairs only. Never remove a piece of the mask.
    for (let pass = 0; pass < 4; pass++) {
      const corners = cleanupIds(cropped, width, height, { corners: true, allowed: i => !protectFill && keep[i] && fill[i] }).filter(c => c.id);
      for (const change of corners) cropped[change.index] = change.id;
      const strays = cleanupIds(cropped, width, height, { strays: true, allowed: i => fill[i] && !keep[i] }).filter(c => c.id);
      for (const change of strays) cropped[change.index] = change.id;
      if (!corners.length && !strays.length) break;
    }
    for (let y = 0; y < height; y++) rows[y] = Array.from(cropped.subarray(y * width, (y + 1) * width), c => c ? String.fromCharCode(c) : '.').join('');
  }
  return { rows, width, height, fill, outlineMask, pivot: [-left - x0, -top - y0] };
}

// Repeated compilations reuse immutable drawings; callers always own their arrays. Bound both entries and bytes
// so a long authoring session cannot accumulate every angle of every skeleton.
const boneDrawings = new Map();
let boneDrawingBytes = 0;
function copyBoneDrawing(part) {
  return { ...part, rows: part.rows.slice(), fill: part.fill.slice(), outlineMask: part.outlineMask.slice(),
    pivot: part.pivot.slice(), end: part.end.slice(), spine: part.spine.map(point => point.slice()) };
}
export function rasterizeBone(bone, options = {}) {
  const key = JSON.stringify([bone.length, bone.width, bone.base, bone.outline, bone.caps, bone.snap,
    options.angle ?? 0, options.flipX ?? false, options.light ?? 225, options.ramp]);
  let cached = boneDrawings.get(key);
  if (!cached) {
    const part = drawBone(bone, options), bytes = part.fill.byteLength + part.outlineMask.byteLength + part.width * part.height * 2 + part.spine.length * 16 + 512;
    while (boneDrawings.size && (boneDrawings.size >= 128 || boneDrawingBytes + bytes > 1048576)) {
      const first = boneDrawings.keys().next().value;
      boneDrawingBytes -= boneDrawings.get(first).bytes; boneDrawings.delete(first);
    }
    cached = { part, bytes }; boneDrawings.set(key, cached); boneDrawingBytes += bytes;
  }
  return copyBoneDrawing(cached.part);
}

function drawBone(bone, { angle = 0, flipX = false, light = 225, ramp } = {}) {
  const direction = boneDirection(angle, bone.snap !== false, bone.length), sign = flipX ? -1 : 1;

  const [endX, endY] = endOfBone(bone.length, direction, flipX);
  const distance = Math.sqrt(endX * endX + endY * endY), ax = endX / distance, ay = endY / distance;
  const widths = bone.width, radius = Math.max(...widths) / 2;
  const left = Math.floor(Math.min(0, endX) - radius) - 2, top = Math.floor(Math.min(0, endY) - radius) - 2;
  const right = Math.ceil(Math.max(0, endX) + radius) + 2, bottom = Math.ceil(Math.max(0, endY) + radius) + 2;
  const w = right - left + 1, h = bottom - top + 1, mask = new Uint8Array(w * h), spine = [];
  const spans = new Int16Array(h * 2);
  for (let y = 0; y < h; y++) { spans[y * 2] = w; spans[y * 2 + 1] = -1; }
  const put = (x, y) => {
    const row = (y - top) * 2, column = x - left;
    mask[(y - top) * w + column] = 1;
    if (column < spans[row]) spans[row] = column;
    if (column > spans[row + 1]) spans[row + 1] = column;
  };
  const caps = bone.caps ?? ['socket', 'round'], steps = Math.max(Math.abs(endX), Math.abs(endY));
  // Midpoint distribution yields runs differing by at most one, with no orthogonal elbow at a diagonal step.
  for (let i = 0; i <= steps; i++) {
    const majorX = Math.abs(endX) >= Math.abs(endY);
    const x = direction.snapped && !majorX ? roundHalfAway((endY < 0 ? -i : i) * direction.stepX / direction.stepY) : roundHalfAway(endX * i / steps);
    const y = direction.snapped && majorX ? roundHalfAway((endX < 0 ? -i : i) * direction.stepY / direction.stepX) : roundHalfAway(endY * i / steps);
    spine.push([x, y]); put(x, y);
  }
  // Use the local normal for half-cell ties. The preferred side follows
  // the bone through a turn and reflects with it, independent of the light.
  const sx = Math.abs(ay) > Math.abs(ax) ? (ay > 0 ? -sign : sign) : 0;
  const sy = sx ? 0 : (ax > 0 ? sign : -sign);
  // A constant two-wide band needs close to three cells per column at
  // 45 degrees. Rank neighbours by distance to the axis, penalising
  // overhang at the tips. Keep exactly two cells per unit of rest length.
  const continuous = Math.min(...widths) >= 2 && Math.max(...widths) >= 3;
  // A two-pixel end terminates at its joint just as a two-pixel band
  // does. An extra cap pixel would put its outline beyond the contact.
  const beyondTip = along => (widths[0] === 2 && along < -0.5) || (widths.at(-1) === 2 && along > distance + 0.5);
  if (widths.every(width => width === 2)) {
    const thin = [];
    for (let i = 0; i < spine.length; i++) {
      const [x, y] = spine[i], tip = i === 0 || i === steps;
      for (const sign of [1, -1]) {
        const px = x + sign * sx, py = y + sign * sy;
        const along = sign * (sx * ax + sy * ay);
        const cost = Math.abs(ax * py - ay * px) + (tip ? 0.5 + (i === 0 ? -along : along) : 0);
        thin.push({ x: px, y: py, cost: Math.round(cost * 1e6), side: sign, reach: Math.min(i, steps - i) });
      }
    }
    thin.sort((a, b) => a.cost - b.cost || b.side - a.side || b.reach - a.reach);
    for (const p of thin.slice(0, Math.max(0, 2 * bone.length - spine.length))) put(p.x, p.y);
  } else if (!continuous) {
    // Retain a single local side as a taper pinches down to a hairline.
    for (let i = 1; i < steps; i++) {
      const width = widthAt(widths, i / steps);
      if (width >= 1.5 && width < 3) put(spine[i][0] + sx, spine[i][1] + sy);
    }
  }
  // Pixel centres on opposite edges must not both count. Use the same
  // half-open tie as a ribbon, including on a reversed or mirrored axis.
  const side = (Math.abs(ax) >= Math.abs(ay) ? ax : -ay) < 0 ? -1 : 1;
  const farEdge = (x, y, radius) => side * (ax * y - ay * x) >= radius - 1e-9;
  if (widths[0] >= 3 && widths.every(width => width === widths[0]) && caps.every(cap => cap === 'round' || cap === 'socket')) {
    // Constant-width round/socket capsules have one exact filled interval per row. Intersect the central
    // rectangle with the row, then union its two end discs; this avoids testing every interior pixel.
    const r = widths[0] / 2, r2 = r * r;
    for (let py = top; py <= bottom; py++) {
      let lo = -Infinity, hi = Infinity;
      for (const [coefficient, offset, minimum, maximum] of [[ax, py * ay, 0, distance], [-ay, py * ax, -r, r]]) {
        if (!coefficient) { if (offset < minimum || offset > maximum) { lo = Infinity; hi = -Infinity; } }
        else {
          const a = (minimum - offset) / coefficient, b = (maximum - offset) / coefficient;
          lo = Math.max(lo, Math.min(a, b)); hi = Math.min(hi, Math.max(a, b));
        }
      }
      if (lo > hi) { lo = Infinity; hi = -Infinity; }
      for (const [cx, cy] of [[0, 0], [endX, endY]]) {
        const squared = r2 - (py - cy) * (py - cy);
        if (squared >= -1e-9) {
          const reach = Math.sqrt(Math.max(0, squared));
          lo = Math.min(lo, cx - reach); hi = Math.max(hi, cx + reach);
        }
      }
      let first = Math.ceil(lo - 1e-9) - left, last = Math.floor(hi + 1e-9) - left;
      const row = py - top;
      if (first <= last && farEdge(first + left, py, r)) {
        if (!ay) continue;
        first++;
      }
      if (first <= last && farEdge(last + left, py, r)) last--;
      if (first <= last) {
        mask.fill(1, row * w + first, row * w + last + 1);
        spans[row * 2] = Math.min(spans[row * 2], first); spans[row * 2 + 1] = Math.max(spans[row * 2 + 1], last);
      }
    }
  } else if (Math.max(...widths) >= 3) {
    for (let py = top; py <= bottom; py++) {
      // Every point in the capsule is within radius of the infinite axis. Clip the scanline to that strip.
      const cross = ay ? py * ax / ay : 0, reach = ay ? radius / Math.abs(ay) : 0;
      const first = ay ? Math.max(left, Math.ceil(cross - reach - 1e-9)) : left;
      const last = ay ? Math.min(right, Math.floor(cross + reach + 1e-9)) : right;
      for (let px = first; px <= last; px++) {
        const along = px * ax + py * ay, t = Math.max(0, Math.min(1, along / distance));
        const width = widthAt(widths, t);
        if ((!continuous && width < 3) || beyondTip(along)) continue;
        let r = width / 2;
        if (caps[0] === 'point') r *= Math.min(1, Math.max(0, along / (widths[0] / 2)));
        if (caps[1] === 'point') r *= Math.min(1, Math.max(0, (distance - along) / (widths[widths.length - 1] / 2)));
        if ((along < 0 && (caps[0] === 'flat' || caps[0] === 'point')) || (along > distance && (caps[1] === 'flat' || caps[1] === 'point'))) continue;
        const dx = px - endX * t, dy = py - endY * t;
        if (dx * dx + dy * dy <= r * r + 1e-9 && !farEdge(px, py, r)) put(px, py);
      }
    }
  }
  // Estimate area from the rest length and the integral of the linear
  // taper. A flat end contributes a half row, a round end a half disc
  // (355/113 for pi). Only resolve ambiguous cells within half a pixel of
  // the boundary near an end. Keep exact axial cuts.
  if (continuous && !caps.includes('point')) {
    const first = widths[0], last = widths.at(-1);
    const mean = widths.length === 2 ? (first + last) / 2 : (first + last + 2 * widths[1]) / 4;
    const capArea = (cap, width) => cap === 'flat' ? width / 2 : width * width * 355 / (8 * 113);
    const target = Math.round(bone.length * mean + capArea(caps[0], first) + capArea(caps[1], last));
    const near = [];
    let count = 0;
    for (let row = 1; row < h - 1; row++) {
      const lo = Math.max(1, spans[row * 2] - 1), hi = Math.min(w - 2, spans[row * 2 + 1] + 1);
      for (let col = lo; col <= hi; col++) {
        const x = col + left, y = row + top, i = row * w + col, along = x * ax + y * ay;
        count += mask[i];
        if (beyondTip(along)) continue;
        const t = Math.max(0, Math.min(1, along / distance)), reach = Math.min(t, 1 - t);
        if ((t === 0 && caps[0] === 'flat') || (t === 1 && caps[1] === 'flat')) continue;
        if (reach && (!endX || !endY || (reach > 0.2 && reach * distance > 2))) continue;
        const dx = x - endX * t, dy = y - endY * t;
        const error = Math.sqrt(dx * dx + dy * dy) - widthAt(widths, t) / 2;
        if (Math.abs(error) <= 0.5 && !(reach && Math.abs(error) < 1e-9))
          near.push({ i, x, y, error: Math.round(error * 1e6), reach });
      }
    }
    const support = i => mask[i - 1] + mask[i + 1] + mask[i - w] + mask[i + w];
    // A round cap can just touch the centre of one otherwise empty row.
    // Discard that isolated extremum before distributing fractional area.
    for (const p of near) {
      if (distance <= 2 * radius || p.reach || !mask[p.i] || support(p.i) !== 1) continue;
      p.extremum = true;
      mask[p.i] = 0;
      count--;
    }
    if (count !== target) {
      const add = count < target;
      // Prefer a rounded end over stealing a pixel from the shaft.
      // Adding a cell with only one neighbour makes a tooth. Removing
      // one with three neighbours leaves a notch. Keep the shaft intact
      // even when this leaves a small area error. The cost for support
      // and distance spans at most four units. Prefer the end, then
      // restore its extremum, then use a short taper's inner cells.

      for (const p of near) {
        const i = p.i;
        const across = mask[i - w - 1] + mask[i - w + 1] + mask[i + w - 1] + mask[i + w + 1];
        // A diagonal neighbour contributes half as much as a shared edge.
        const score = support(i) * 2 + across;
        p.cost = (p.extremum ? 4 : p.reach > 0.2 ? 8 : 0) + (add ? 1 : -1) * (p.error / 1e6 - score / 4);
      }
      near.sort((a, b) => a.cost - b.cost || a.reach - b.reach);
      for (const p of near) {
        if (count === target) break;
        const neighbours = support(p.i);
        if (add && !mask[p.i] && (neighbours >= 2 || p.extremum)) { put(p.x, p.y); count++; }
        else if (!add && mask[p.i] && neighbours <= 2) { mask[p.i] = 0; count--; }
      }
    }
  }
  const socket = (x, y) => (caps[0] === 'socket' && x * x + y * y <= (widths[0] / 2 + 1) ** 2)
    || (caps[1] === 'socket' && (x - endX) ** 2 + (y - endY) ** 2 <= (widths[widths.length - 1] / 2 + 1) ** 2);
  const result = finishPart(mask, w, h, left, top, {
    ramp, base: bone.base, outline: bone.outline, light, socket, spine, spans,
    protectFill: !bone.outline && Math.min(...widths) >= 1.5,
    thick: Math.min(...widths) >= 3 ? true : Math.max(...widths) < 3 ? false
      : (x, y) => widthAt(widths, Math.max(0, Math.min(1, (x * ax + y * ay) / distance))) >= 3
  });
  const [ox, oy] = result.pivot, length = bone.length;
  return {
    ...result, snapped: direction.snapped, end: [ox + endX, oy + endY], work: w * h,
    spine: spine.map(([x, y]) => [x + ox, y + oy]),
    map: ([along, across]) => [ox + roundHalfAway(endX * along / length - ay * sign * across), oy + roundHalfAway(endY * along / length + ax * sign * across)]
  };
}

// Masses are cached like bones. `work` is the drawing's nominal cost in pixels visited, the same whether it was drawn
// now or served from the cache, so a compiler budget built on it accepts or rejects a source the same way every time.
const massDrawings = new Map();
let massDrawingBytes = 0;
const massMap = ({ pivot: [ox, oy], flipX, squash, cos, sin }) => ([x, y]) => {
  const along = (flipX ? -x : x) / squash, across = y * squash;
  return [ox + roundHalfAway(along * cos - across * sin), oy + roundHalfAway(along * sin + across * cos)];
};
export function rasterizeMass(mass, options = {}) {
  // A flat mass joins the key only when set, so every ellipse keeps the key (and drawing) it always had.
  const key = JSON.stringify([mass.size, mass.base, mass.outline, options.angle ?? 0, options.flipX ?? false, options.squash ?? 1, options.light ?? 225, options.ramp, ...(mass.flat === true ? ['flat'] : [])]);
  let cached = massDrawings.get(key);
  if (!cached) {
    const part = drawMass(mass, options), bytes = part.fill.byteLength + part.outlineMask.byteLength + part.width * part.height * 2 + 512;
    while (massDrawings.size && (massDrawings.size >= 128 || massDrawingBytes + bytes > 1048576)) {
      const first = massDrawings.keys().next().value;
      massDrawingBytes -= massDrawings.get(first).bytes; massDrawings.delete(first);
    }
    cached = { part, bytes }; massDrawings.set(key, cached); massDrawingBytes += bytes;
  }
  const part = cached.part, copy = { ...part, rows: part.rows.slice(), fill: part.fill.slice(), outlineMask: part.outlineMask.slice(), pivot: part.pivot.slice() };
  return { ...copy, map: massMap(copy) };
}
// A flat mass is the top half of an ellipse: its anchor is the middle of its base row, which squash and rotation keep
// in place. `size` is then [width, rows from the base row up]; the half-ellipse's radius is half a pixel short of
// that height, so the top row is a run of pixels rather than a one-pixel nub.
function drawMass(mass, { angle = 0, flipX = false, squash = 1, light = 225, ramp } = {}) {
  const flat = mass.flat === true, [cos, sin] = unitAt(angle), rx = mass.size[0] / squash / 2, ry = (flat ? mass.size[1] - .5 : mass.size[1] / 2) * squash;
  const reachX = Math.ceil(Math.sqrt(rx * rx * cos * cos + ry * ry * sin * sin)) + 2;
  const reachY = Math.ceil(Math.sqrt(rx * rx * sin * sin + ry * ry * cos * cos)) + 2;
  const left = -reachX, top = -reachY, w = reachX * 2 + 1, h = reachY * 2 + 1, candidates = [];
  for (let y = -reachY + 2; y <= reachY - 2; y++) for (let x = -reachX + 2; x <= reachX - 2; x++) {
    const u = (x * cos + y * sin) / rx, v = (-x * sin + y * cos) / ry;
    if (flat && v > 1e-9) continue;
    candidates.push({ at: (y - top) * w + x - left, score: u * u + v * v, u: flipX ? -u : u, v });
  }
  candidates.sort((a, b) => a.score - b.score || a.v - b.v || a.u - b.u);
  let work = candidates.length;
  const paint = (mask, width, height, x, y, thick) => { work += width * height; return finishPart(mask, width, height, x, y,
    { ramp, base: mass.base, outline: mass.outline, light, thick }); };
  const area = part => part.rows.reduce((sum, row) => sum + [...row].filter(c => c !== '.').length, 0);
  // Pixel area, including the outline, takes precedence over an exact ellipse under squash (owner decision).
  // Use the unturned, unsquashed ellipse as the area target. Pick the closest ellipse-ranked pixel contour rather
  // than rounding two diameters independently; this also keeps 2px masses stable at extreme squash.
  const bx = Math.ceil(mass.size[0] / 2) + 2, by = (flat ? mass.size[1] : Math.ceil(mass.size[1] / 2)) + 2, bw = bx * 2 + 1, bh = by * 2 + 1;
  const baseMask = new Uint8Array(bw * bh);
  for (let y = -by; y <= by; y++) for (let x = -bx; x <= bx; x++) {
    const u = x * 2 / mass.size[0], v = flat ? y / (mass.size[1] - .5) : y * 2 / mass.size[1];
    if (u * u + v * v <= 1 + 1e-9 && !(flat && y > 0)) baseMask[(y + by) * bw + x + bx] = 1;
  }
  // Shading needs room for a lit and a shaded side: three pixels across the ellipse, or a dome three rows tall.
  const target = area(paint(baseMask, bw, bh, -bx, -by, Math.min(...mass.size) >= 3));
  const draw = count => {
    const mask = new Uint8Array(w * h);
    for (let i = 0; i < count; i++) mask[candidates[i].at] = 1;
    return paint(mask, w, h, left, top, flat ? Math.min(rx * 2, ry + .5) >= 3 : Math.min(rx, ry) >= 1.5);
  };
  let low = 1, high = Math.min(candidates.length, target), result = null, error = Infinity, closest = 1;
  const consider = count => {
    const part = draw(count), pixels = area(part), miss = Math.abs(pixels - target);
    if (miss < error) { result = part; error = miss; closest = count; }
    return pixels;
  };
  while (low <= high) {
    const count = (low + high) >> 1, pixels = consider(count);
    if (pixels === target) break;
    if (pixels < target) low = count + 1; else high = count - 1;
  }
  if (error) for (let count = Math.max(1, closest - 2), end = Math.min(candidates.length, closest + 2); count <= end; count++) consider(count);
  return { ...result, targetArea: target, work, flipX, squash, cos, sin };
}

// ---- Rewrite rules -----------------------------------------------------------------------------------------------
// A compiled rule is { w, h, match, replace } with colour ids; match -1 matches anything and replace -1 keeps the
// pixel. Variants add the 90° turns and/or the horizontal mirror, without duplicates.
export function ruleVariants(rule, { rotate = false, mirror = false } = {}) {
  const turn = g => {
    const next = { w: g.h, h: g.w, match: new Array(g.w * g.h), replace: new Array(g.w * g.h) };
    for (let y = 0; y < next.h; y++) for (let x = 0; x < next.w; x++) {
      const from = (g.h - 1 - x) * g.w + y; // clockwise: new (x, y) reads old (y, h - 1 - x)
      next.match[y * next.w + x] = g.match[from]; next.replace[y * next.w + x] = g.replace[from];
    }
    return next;
  };
  const flip = g => {
    const next = { w: g.w, h: g.h, match: new Array(g.w * g.h), replace: new Array(g.w * g.h) };
    for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) { next.match[y * g.w + x] = g.match[y * g.w + g.w - 1 - x]; next.replace[y * g.w + x] = g.replace[y * g.w + g.w - 1 - x]; }
    return next;
  };
  let variants = [rule];
  if (mirror) variants.push(flip(rule));
  if (rotate) variants = variants.flatMap(g => { const a = turn(g), b = turn(a); return [g, a, b, turn(b)]; });
  const seen = new Set();
  return variants.filter(g => { const key = JSON.stringify(g); if (seen.has(key)) return false; seen.add(key); return true; });
}
// Markov-style rewriting (after Pixel Composer's Markov node and MarkovJunior). Each step applies every rule in order.
// A rule's matches are found on the pixels as they were when the rule started, ordered by a seeded hash, and applied
// unless they read or write a cell this rule already rewrote in this step (so two overlapping fixes never both apply),
// fail their seeded chance, or exceed the limit. Matches whose replacement is already in place change nothing and
// count toward nothing. Stops early when a step changes nothing. Updates `ids` in place and returns the changed indices.
// Each match is one 64-bit number, its seeded key above its position and variant, so a plain numeric sort gives the
// order (key, then top, left and variant) at 8 bytes a match; an object per match took about 1.9 GB on a 2048×2048 still.
const KEY_WORD = new Uint8Array(Uint32Array.of(1).buffer)[0] === 1 ? 1 : 0; // the high 32 bits, by the platform's byte order
export function rewriteIds(ids, width, height, rules, { x = 0, y = 0, w = width, h = height, steps = 1, chance = 1, limit = Infinity, seed = 0, spend = () => {} } = {}) {
  const changed = new Set(), snapshot = new Uint32Array(ids.length), written = new Uint8Array(width * height);
  let matches = new BigUint64Array(0), words = new Uint32Array(0);
  for (let step = 0; step < steps; step++) {
    let effective = 0;
    rules.forEach((variants, rule) => {
      const kinds = variants.length, most = variants.reduce((sum, v) => sum + Math.max(0, w - v.w + 1) * Math.max(0, h - v.h + 1), 0);
      // The position and variant share the low 32 bits (a recipe canvas holds at most 4,194,304 pixels, a rule 8 variants).
      if (width * height * kinds > 4294967296) throw new RangeError(`rewriteIds: ${width}×${height} pixels × ${kinds} variants do not fit 32 bits`);
      let found = 0;
      snapshot.set(ids); written.fill(0);
      variants.forEach((v, variant) => {
        spend(Math.max(0, w - v.w + 1) * Math.max(0, h - v.h + 1) * v.w * v.h);
        for (let top = y; top + v.h <= y + h; top++) for (let left = x; left + v.w <= x + w; left++) {
          let ok = true;
          for (let j = 0; j < v.h && ok; j++) for (let i = 0; i < v.w; i++) {
            const want = v.match[j * v.w + i];
            if (want >= 0 && snapshot[(top + j) * width + left + i] !== want) { ok = false; break; }
          }
          if (!ok) continue;
          if (found === matches.length) {
            const grown = new BigUint64Array(Math.min(most, Math.max(1024, found * 2)));
            grown.set(matches); matches = grown; words = new Uint32Array(grown.buffer);
          }
          words[2 * found + KEY_WORD] = hash(seed, step, rule, variant, left, top);
          words[2 * found + 1 - KEY_WORD] = (top * width + left) * kinds + variant;
          found++;
        }
      });
      matches.subarray(0, found).sort();
      let count = 0;
      for (let n = 0; n < found; n++) {
        if (count >= limit) break;
        const low = words[2 * n + 1 - KEY_WORD], variant = low % kinds, cell = (low - variant) / kinds, top = Math.floor(cell / width), left = cell - top * width;
        if (chance < 1 && random(seed, step, rule, variant, left, top, 1) >= chance) continue;
        const v = variants[variant];
        let clash = false, alters = false;
        for (let j = 0; j < v.h && !clash; j++) for (let i = 0; i < v.w; i++) {
          const k = j * v.w + i, at = (top + j) * width + left + i;
          if ((v.match[k] >= 0 || v.replace[k] >= 0) && written[at]) { clash = true; break; }
          if (v.replace[k] >= 0 && ids[at] !== v.replace[k]) alters = true;
        }
        if (clash || !alters) continue;
        for (let j = 0; j < v.h; j++) for (let i = 0; i < v.w; i++) {
          const k = j * v.w + i, at = (top + j) * width + left + i;
          if (v.replace[k] < 0) continue;
          written[at] = 1;
          if (ids[at] !== v.replace[k]) { ids[at] = v.replace[k]; changed.add(at); effective++; }
        }
        count++;
      }
    });
    if (!effective) break;
  }
  return changed;
}

// ---- The body of a drawing ---------------------------------------------------------------------------------------
// What a frame's drawn pixels amount to: `pixels`, how many; `square`, the side of the largest square they fill;
// `thin`, how many lie in no drawn 2 by 2 block (lines and dots one pixel wide); and `loose`, how many lie in pieces
// of LOOSE_PIECE pixels or fewer, a piece being pixels joined by a side or a corner (bits scattered on their own);
// `piece`, the width and height of the box round the largest piece, and `most`, its pixels; and `pieces`, how many
// there are of more than LOOSE_PIECE pixels.
// `drawn(p)` says whether pixel p (y × width + x) is drawn. `scratch` is bodyScratch(width, height), made once and
// used for every frame of that size.
export const LOOSE_PIECE = 6;
export const bodyScratch = (width, height) => ({ filled: new Uint16Array(width * height), mask: new Uint8Array(width * height), stack: new Int32Array(width * height) });
export function frameBody(width, height, drawn, { filled, mask, stack }) {
  const area = width * height;
  let square = 0, pixels = 0, thin = 0, loose = 0, most = 0, pieces = 0, piece = [0, 0];
  for (let p = 0; p < area; p++) mask[p] = drawn(p) ? 1 : 0;
  const at = (x, y) => x >= 0 && y >= 0 && x < width && y < height && mask[y * width + x] !== 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const p = y * width + x;
    if (!mask[p]) { filled[p] = 0; continue; }
    pixels++;
    filled[p] = x && y ? 1 + Math.min(filled[p - 1], filled[p - width], filled[p - width - 1]) : 1;
    if (filled[p] > square) square = filled[p];
    const block = (dx, dy) => at(x + dx, y) && at(x, y + dy) && at(x + dx, y + dy);
    if (!block(1, 1) && !block(-1, 1) && !block(1, -1) && !block(-1, -1)) thin++;
  }
  // Each piece is walked once: a pixel is marked 2 as it joins the stack.
  for (let p = 0; p < area; p++) {
    if (mask[p] !== 1) continue;
    let top = 0, size = 0, left = width, right = 0, up = height, down = 0;
    stack[top++] = p; mask[p] = 2;
    while (top) {
      const q = stack[--top], x = q % width, y = (q - x) / width;
      size++;
      left = Math.min(left, x); right = Math.max(right, x); up = Math.min(up, y); down = Math.max(down, y);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const r = ny * width + nx;
        if (mask[r] === 1) { mask[r] = 2; stack[top++] = r; }
      }
    }
    if (size <= LOOSE_PIECE) loose += size; else pieces++;
    if (size > most) { most = size; piece = [right - left + 1, down - up + 1]; }
  }
  return { square, pixels, thin, loose, piece, most, pieces };
}
