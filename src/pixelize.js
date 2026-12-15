// Pixel art as an image model or an enlarging export delivers it, made into true pixels: a picture drawn on a small
// canvas and enlarged (each art pixel 3.5 or 8 screen pixels wide, with soft edges and thousands of near-equal
// colours) becomes that small canvas again, in one small palette, with its sprites cut apart into equal frames.
// It is the one lossy step in importing and runs only when asked for. What must stay true: the same picture gives the
// same result on every JavaScript engine (fixed scan orders, sums and comparisons only, no randomness); alpha comes
// out fully on or off; every frame shares one palette; a picture with no pixel grid is refused, not guessed at; a
// sheet enlarged whole on one grid comes back pixel for pixel; and a sprite's outline comes back unbroken, which is
// why each sprite is read on the grid it was drawn on and its edge cells from their outer side.
import { PixelError } from './core.js';

const fail = message => { throw new PixelError('import', message); };
const OPAQUE = 128;            // Alpha from here up is a drawn pixel; below it, soft edge or empty.
const FINEST = 2, COARSEST = 64; // The pitches searched for, in source pixels per art pixel.
const STEPS = 64;              // Pitches are tried in 64ths: 3.5, 5.25 and 10.5 are exact.
const JOIN = 2;                // Empty columns or rows up to this many art pixels wide stay inside one sprite.
export const PIXELIZE_COLORS = 16;
export const PIXELIZE_ALIGN = ['sheet', 'center', 'ground'];
// When a grid is believed. `sure` is how many times the chance spread its gridlines stand out by, on the weaker of
// the two axes: real grids score 6 and up (clean ones 12 to 30), a picture without one under 5. A small clean
// enlargement has too few lines to reach that, but nearly all its change falls on them, which chance does not do.
const SURE = 5.5, CLEAN = { sure: 3, share: 0.5 }, FAINT = 8;
// A grid believed as the layout of a sheet (see `pixelize`) has nearly no share of the change on its lines: 0.014 to
// 0.019 on image-model sheets in 256-pixel cells, where enlarged pixel art has 0.1 and up even with noise at 16.
const SPACED = 0.05;

// How much colour changes across each boundary between neighbouring columns (or rows), summed along it, less what
// the average boundary would have for as many drawn pixels: art pixels are flat inside and step at their edges, so
// the boundaries with more than their share are the gridlines. Counting each boundary against its own length keeps
// the layout of the sheet out of it (a line through six sprites is not a stronger line than one through two), and
// `spread` is what a boundary differs from its share by, the scale chance works on. `from` and `to` are the
// boundaries looked at, `low` and `high` how far along them: the whole picture, or one sprite.
function boundaries(image, solid, across, from, to, low, high) {
  const { data, width } = image, step = across ? 1 : width;
  const sum = new Float64Array(to + 1), pairs = new Float64Array(to + 1);
  let total = 0, drawn = 0;
  for (let a = from + 1; a < to; a++) {
    let s = 0, p = 0;
    for (let b = low; b < high; b++) {
      const at = across ? b * width + a : a * width + b, here = solid[at], there = solid[at - step];
      if (!here && !there) continue;
      p++;
      if (here !== there) { s += 255; continue; }
      const i = at * 4, j = (at - step) * 4;
      s += Math.abs(data[i] - data[j]) + Math.abs(data[i + 1] - data[j + 1]) + Math.abs(data[i + 2] - data[j + 2]);
    }
    sum[a] = s; pairs[a] = p; total += s; drawn += p;
  }
  const level = drawn ? total / drawn : 0, over = new Float64Array(to + 1);
  let squares = 0;
  for (let a = from + 1; a < to; a++) { over[a] = sum[a] - level * pairs[a]; squares += over[a] * over[a]; }
  return { over, pairs, level, spread: to - from > 1 ? Math.sqrt(squares / (to - from - 1)) : 0, from, to };
}
// A boundary's value at a position that need not be whole. A gridline that falls inside a column makes that column
// a blend of its two art pixels, so the step shows half on each side of it: both boundaries count.
function across(values, at) {
  const a = Math.floor(at), f = at - a;
  if (a < 0 || a + 1 >= values.length) return 0;
  return f < 0.25 ? values[a] : f > 0.75 ? values[a + 1] : values[a] + values[a + 1];
}
// A comb of this pitch at its best place along an axis, against the lines midway between its own. Midway is inside
// the art pixels when the pitch is right, and on gridlines too when the pitch is double, so a doubled pitch scores
// nothing. `sure` is the difference in chance spreads for that many lines; `share` how much of the change per drawn
// pixel falls on the comb, 1 when all of it does.
function comb(axis, pitch) {
  const { over, pairs, level, spread, from, to } = axis, offsets = 2 * Math.max(2, Math.ceil(2 * pitch));
  const sums = new Float64Array(offsets), drawn = new Float64Array(offsets), lines = new Float64Array(offsets);
  for (let k = 0; k < offsets; k++) for (let at = from + k * pitch / offsets; at <= to; at += pitch) { sums[k] += across(over, at); drawn[k] += across(pairs, at); lines[k]++; }
  let sure = 0, share = 0;
  if (spread) for (let k = 0; k < offsets; k++) {
    const o = (k + offsets / 2) % offsets, here = (sums[k] - sums[o]) / (spread * Math.sqrt(lines[k] + lines[o]));
    if (here > sure) { sure = here; share = ((drawn[k] ? sums[k] / drawn[k] : 0) - (drawn[o] ? sums[o] / drawn[o] : 0)) / (level * pitch); }
  }
  return { sure, share };
}

// Where a grid of a known pitch begins, to an eighth of a pixel. The comb above reads two boundaries for a line
// between columns, so it places a line no closer than the pair; here each line reads its own spot, a boundary
// counting less the further the line is from it, and the whole-pixel gridlines pin the place.
function place({ over, from, to }, pitch) {
  let best = from, most = -Infinity;
  for (let k = 0; k < pitch * 8; k++) {
    let sum = 0, count = 0;
    for (let at = from + k / 8; at <= to; at += pitch) {
      const a = Math.floor(at), f = at - a;
      if (a >= 0 && a + 1 < over.length) sum += over[a] * (1 - f) + over[a + 1] * f;
      count++;
    }
    if (count && sum / count > most) { most = sum / count; best = from + k / 8; }
  }
  return best;
}

// The pixel grid of what is drawn in `box`: the whole picture, or one sprite. `found` is the grid it shows best,
// { pitch, sure, share, clear } (pitch 0 when what is drawn is too small to look in); `at(pitch)` is a grid of that
// pitch placed where it fits: { pitch, sure, share, clear, x, y }. A grid shows across and down alike, so each score is the weaker
// axis's: stripes show one way only. With `near`, a sprite's search stays within half as much again of the sheet's
// pitch: an image model draws each icon at about one size of pixel, not at any size. With `below`, only pitches finer
// than it are looked at.
function findGrid(image, solid, box, near, below = Infinity) {
  const x = boundaries(image, solid, true, box.x0, box.x1 + 1, box.y0, box.y1 + 1), y = boundaries(image, solid, false, box.y0, box.y1 + 1, box.x0, box.x1 + 1);
  const measure = pitch => {
    const a = comb(x, pitch), b = comb(y, pitch), sure = Math.min(a.sure, b.sure), share = Math.min(a.share, b.share);
    return { pitch, sure, share, clear: sure >= SURE || sure >= CLEAN.sure && share >= CLEAN.share };
  };
  const at = pitch => ({ ...measure(pitch), x: place(x, pitch), y: place(y, pitch) });
  // A comb with only a few lines fits by chance, so a pitch needs eight art pixels across what is drawn.
  const widest = Math.min(COARSEST, Math.floor(Math.min(box.x1 + 1 - box.x0, box.y1 + 1 - box.y0) / 8));
  const first = Math.ceil((near ? Math.max(FINEST, near / OWN.reach) : FINEST) * STEPS), last = Math.min(Math.floor((near ? Math.min(widest, near * OWN.reach) : widest) * STEPS), Math.ceil(below * STEPS) - 1);
  if (last < first) return { found: { pitch: 0, sure: 0, clear: false }, at };
  // Three and five times the pitch land on gridlines too, with a third and a fifth of the lines, and so score less:
  // the grid is the pitch that stands out most.
  let found = measure(first / STEPS);
  for (let k = first + 1; k <= last; k++) { const next = measure(k / STEPS); if (next.sure > found.sure) found = next; }
  // Between the 64ths: 1344 / 480 is 2.8, and a pitch a 500th out drifts a whole art pixel across such a sheet.
  // A pitch a hair longer has a line fewer and scores a hair more for it, so a finer pitch has to win clearly.
  const coarse = found.pitch, clearly = found.sure * 1.02;
  for (let k = -16; k <= 16 && coarse + k / (STEPS * 16) < below; k++) { const finer = measure(coarse + k / (STEPS * 16)); if (finer.sure > Math.max(clearly, found.sure)) found = finer; }
  // A small canvas enlarged to fill the picture has a pitch that divides both its sides. Take that pitch when it
  // fits about as well: it is the likelier grid, and it gives the canvas its whole size.
  let exact = found;
  if (!near) for (const cells of [Math.floor(image.width / found.pitch), Math.ceil(image.width / found.pitch)]) {
    const pitch = cells ? image.width / cells : 0, down = image.height / pitch;
    if (!cells || pitch >= below || Math.abs(pitch - found.pitch) > found.pitch / 128 || Math.abs(down - Math.round(down)) > 1 / 64) continue;
    const fit = measure(pitch);
    if (fit.sure >= found.sure * 0.9 && (exact === found || fit.sure > exact.sure)) exact = fit;
  }
  return { found: exact, at };
}

// The grid a sprite is read on. An image model that draws a sheet of separate things (eight icons) draws each on a
// grid of its own, a little finer or coarser and somewhere else, and the sheet's one grid then falls between that
// sprite's pixels: a one-pixel outline lands half in one cell and half in the next, and comes out broken or doubled.
// So each sprite is asked for its grid. It keeps the sheet's unless its own shows clearly better (`better` times the
// sheet's pitch here, and believed as a picture's grid is, or twice as sure as the sheet's pitch at `sure`), and
// at the sheet's pitch it is moved only when the sprite shows where its lines are. A sheet enlarged whole has every
// sprite on the sheet's grid, to the pixel, and is read exactly as that one grid reads it.
const OWN = { reach: 1.5, better: 1.15, sure: 4, moved: 0.25 };
function ownGrid(image, solid, box, sheet, given) {
  const seen = findGrid(image, solid, box, sheet.pitch), mine = seen.found;
  if (!mine.pitch) return sheet;
  const here = seen.at(sheet.pitch), far = (a, b) => { const d = ((a - b) % sheet.pitch + sheet.pitch) % sheet.pitch; return Math.min(d, sheet.pitch - d); };
  if (!given && mine.pitch !== sheet.pitch && mine.sure >= here.sure * OWN.better && (mine.clear || mine.sure >= OWN.sure && mine.sure >= 2 * here.sure)) return seen.at(mine.pitch);
  return here.sure >= CLEAN.sure && (far(here.x, sheet.x) > OWN.moved || far(here.y, sheet.y) > OWN.moved) ? here : sheet;
}

// A grid's cells along one side of the picture, each [from, to) in the picture's pixels; with a span, only the cells
// that reach into it.
function cells(offset, pitch, size, from = 0, to = size) {
  const out = []; let at = offset;
  while (at >= pitch / 2) at -= pitch;
  for (; at < to; at += pitch) { const a = Math.max(0, Math.round(at)), b = Math.min(size, Math.round(at + pitch)); if (b > a && b > from) out.push([a, b]); }
  return out;
}
// The art pixel under each cell of the grid: the middle value of the cell's core, where its neighbours have bled
// least, and drawn when most of the whole cell is. `part` is the pixels to read, one sprite's; the whole picture
// when left out.
const OUTLINE = 3072; // 32 levels on every channel, squared and summed: an outline against the body it is round.
function reduce(image, solid, grid, part) {
  const { data, width, height } = image, { pitch } = grid;
  const columns = cells(grid.x, pitch, width, part?.x0, part && part.x1 + 1), rows = cells(grid.y, pitch, height, part?.y0, part && part.y1 + 1), w = columns.length, h = rows.length;
  const out = new Uint8ClampedArray(w * h * 4), r = [], g = [], b = [], middle = list => list.sort((p, q) => p - q)[list.length >> 1];
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const [xa, xb] = columns[i], [ya, yb] = rows[j], inX = Math.floor((xb - xa - 1) / 4), inY = Math.floor((yb - ya - 1) / 4);
    let drawn = 0;
    for (let y = ya; y < yb; y++) for (let x = xa; x < xb; x++) drawn += solid[y * width + x];
    if (drawn * 2 < (xb - xa) * (yb - ya)) continue;
    r.length = g.length = b.length = 0;
    for (const [mx, my] of [[inX, inY], [0, 0]]) {
      for (let y = ya + my; y < yb - my; y++) for (let x = xa + mx; x < xb - mx; x++) {
        if (!solid[y * width + x]) continue;
        const at = (y * width + x) * 4; r.push(data[at]); g.push(data[at + 1]); b.push(data[at + 2]);
      }
      if (r.length) break;
    }
    const at = (j * w + i) * 4;
    out[at] = middle(r); out[at + 1] = middle(g); out[at + 2] = middle(b); out[at + 3] = 255;
  }
  // The outline. A cell on the silhouette has an empty cell beside it, and what the picture drew along that side is
  // the sprite's outline, when it has one. A model draws that line thinner than an art pixel in places (a third of
  // one on a diagonal), and the cell's middle value is then the body colour behind it: the outline comes out with
  // gaps. So such a cell is read again from its outer side, half a cell deep from where it starts being drawn, and
  // takes that colour when it is clearly another: a sprite without an outline has the same colour there.
  const empty = (i, j) => i < 0 || j < 0 || i >= w || j >= h || !out[(j * w + i) * 4 + 3], edge = out.slice();
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const at = (j * w + i) * 4, [xa, xb] = columns[i], [ya, yb] = rows[j], deepX = (xb - xa) >> 1, deepY = (yb - ya) >> 1;
    if (!out[at + 3] || !deepX || !deepY) continue;
    r.length = g.length = b.length = 0;
    const take = (x, y) => { const from = (y * width + x) * 4; r.push(data[from]); g.push(data[from + 1]); b.push(data[from + 2]); };
    for (const [di, dj] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      if (!empty(i + di, j + dj)) continue;
      if (di) for (let y = ya; y < yb; y++) for (let x = di < 0 ? xa : xb - 1, left = deepX, seen = false; x >= xa && x < xb && left; x -= di) { if (solid[y * width + x]) { take(x, y); seen = true; } if (seen) left--; }
      else for (let x = xa; x < xb; x++) for (let y = dj < 0 ? ya : yb - 1, left = deepY, seen = false; y >= ya && y < yb && left; y -= dj) { if (solid[y * width + x]) { take(x, y); seen = true; } if (seen) left--; }
    }
    if (!r.length) continue;
    const outer = [middle(r), middle(g), middle(b)], far = (outer[0] - out[at]) * (outer[0] - out[at]) + (outer[1] - out[at + 1]) * (outer[1] - out[at + 1]) + (outer[2] - out[at + 2]) * (outer[2] - out[at + 2]);
    if (far >= OUTLINE) edge.set(outer, at);
  }
  return { data: edge, width: w, height: h, columns, rows };
}

// One palette of at most `limit` colours for the whole canvas. An enlarged picture carries each art colour as a
// cloud of near-equal ones, so colours first gather round the commonest within NEAR of them: clean art comes back to
// the palette it was drawn in, a one-pixel highlight included. Only when that leaves more than the limit do the two
// groups least unlike join, again and again, a small group costing less to move than a large one. Each group takes
// the mean of its pixels. With `given`, the colours a game already has, each group then takes the nearest of those:
// the groups are gathered first so that an area of near-equal colours lands on one of them whole, not speckled
// between two.
const NEAR = 192, GROUPS = 512; // 192 is eight levels on every channel, squared and summed.
// How unlike two colours look, for choosing which to join. Red, green and blue alone put a leaf's green beside a
// grey or a brown as bright as it, nearer than two steps of one ramp are, and the leaf was the first thing a small
// palette gave up. So a change of hue counts again, as red against green and as yellow against blue: a ramp loses a
// step before a detail loses its colour.
function unlike(a, b) {
  const red = a[0] - b[0], green = a[1] - b[1], blue = a[2] - b[2], warm = red - green, sunny = (red + green) / 2 - blue;
  return red * red + green * green + blue * blue + warm * warm + sunny * sunny;
}
function quantize(canvas, limit, given) {
  const { data } = canvas, tally = new Map();
  for (let at = 0; at < data.length; at += 4) if (data[at + 3]) { const key = data[at] << 16 | data[at + 1] << 8 | data[at + 2]; tally.set(key, (tally.get(key) ?? 0) + 1); }
  // A clean enlargement comes back with the colours it was drawn in: there is nothing to gather.
  if (tally.size <= limit && !given) return { found: tally.size, kept: tally.size };
  const points = [...tally].sort((p, q) => q[1] - p[1] || p[0] - q[0]).map(([key, n]) => ({ key, c: [key >> 16, key >> 8 & 255, key & 255], n }));
  const apart = (a, b) => (a[0] - b[0]) * (a[0] - b[0]) + (a[1] - b[1]) * (a[1] - b[1]) + (a[2] - b[2]) * (a[2] - b[2]);
  let groups = points.map(point => ({ n: point.n, sum: point.c.map(v => v * point.n), members: [point.key] }));
  if (tally.size > limit) for (let near = NEAR; ; near *= 2) {
    groups = [];
    for (const point of points) {
      let pick = -1, far = near;
      for (let at = 0; at < groups.length; at++) { const d = apart(groups[at].seed, point.c); if (d <= far && (d < far || pick < 0)) { far = d; pick = at; } }
      if (pick < 0) { if (groups.length > GROUPS) break; groups.push({ seed: point.c, n: 0, sum: [0, 0, 0], members: [] }); pick = groups.length - 1; }
      const group = groups[pick];
      group.n += point.n; group.members.push(point.key);
      for (let k = 0; k < 3; k++) group.sum[k] += point.c[k] * point.n;
    }
    if (groups.length <= GROUPS) break;
  }
  const mean = group => group.sum.map(v => v / group.n);
  while (groups.length > limit) {
    let pick, cheap = Infinity; const means = groups.map(mean);
    for (let a = 0; a < groups.length; a++) for (let b = a + 1; b < groups.length; b++) {
      const cost = unlike(means[a], means[b]) * Math.sqrt(groups[a].n * groups[b].n / (groups[a].n + groups[b].n));
      if (cost < cheap) { cheap = cost; pick = [a, b]; }
    }
    const [a, b] = pick, into = groups[a], from = groups[b];
    into.n += from.n; into.members.push(...from.members);
    for (let k = 0; k < 3; k++) into.sum[k] += from.sum[k];
    groups.splice(b, 1);
  }
  const choice = new Map();
  for (const group of groups) {
    let colour = mean(group).map(Math.round);
    if (given) colour = given.reduce((best, next) => apart(next, colour) < apart(best, colour) ? next : best);
    for (const key of group.members) choice.set(key, colour);
  }
  for (let at = 0; at < data.length; at += 4) if (data[at + 3]) { const c = choice.get(data[at] << 16 | data[at + 1] << 8 | data[at + 2]); data[at] = c[0]; data[at + 1] = c[1]; data[at + 2] = c[2]; }
  // `spare` is which of the given colours nothing came nearest to, by their place in the list.
  const used = new Set(choice.values());
  return { found: tally.size, kept: new Set([...used].map(c => c.join())).size, ...(given && { given: given.length, spare: given.flatMap((colour, at) => used.has(colour) ? [] : [at]) }) };
}

// The sprites on the canvas, in reading order: bands of drawn rows, and in each band runs of drawn columns, both
// allowing gaps of up to JOIN empty lines inside a sprite (a raised hand, a spark beside a blade). With a count, the
// narrowest gaps between neighbours in a band close first until that many sprites are left.
function sprites(canvas, count) {
  const { data, width, height } = canvas, drawn = (x, y) => data[(y * width + x) * 4 + 3] !== 0;
  const runs = (length, filled) => {
    const out = [];
    for (let at = 0, start = -1; at <= length; at++) {
      const on = at < length && filled(at);
      if (on && start < 0) start = at;
      if (!on && start >= 0) { const last = out.at(-1); if (last && start - last[1] - 1 <= JOIN) last[1] = at - 1; else out.push([start, at - 1]); start = -1; }
    }
    return out;
  };
  const bands = runs(height, y => { for (let x = 0; x < width; x++) if (drawn(x, y)) return true; return false; })
    .map(([top, bottom]) => ({ top, bottom, spans: runs(width, x => { for (let y = top; y <= bottom; y++) if (drawn(x, y)) return true; return false; }) }));
  // Frames stand at even steps along a row, so two runs much closer than the usual step are one thin frame in
  // pieces (the last wisps of smoke): they join, nearest first.
  if (count === undefined) for (const band of bands) for (;;) {
    const { spans } = band, steps = [];
    for (let i = 1; i < spans.length; i++) steps.push(spans[i][0] + spans[i][1] - spans[i - 1][0] - spans[i - 1][1]);
    if (steps.length < 3) break;
    const usual = steps.slice().sort((a, b) => a - b)[steps.length >> 1];
    let pick = 0;
    for (let i = 1; i < steps.length; i++) if (steps[i] < steps[pick]) pick = i;
    if (steps[pick] * 5 >= usual * 3) break;
    spans.splice(pick, 2, [spans[pick][0], spans[pick + 1][1]]);
  }
  const total = () => bands.reduce((sum, band) => sum + band.spans.length, 0), separate = total();
  if (count !== undefined) {
    if (count > separate) fail(`frames: expected at most ${separate}; the picture has ${separate} separate sprite${separate === 1 ? '' : 's'}`);
    while (total() > count) {
      let pick, narrow = Infinity;
      for (const band of bands) for (let i = 1; i < band.spans.length; i++) { const gap = band.spans[i][0] - band.spans[i - 1][1]; if (gap < narrow) { narrow = gap; pick = [band, i]; } }
      if (!pick) fail(`frames: ${count} would join sprites on different rows of the sheet; the picture has ${bands.length} rows of sprites`);
      pick[0].spans.splice(pick[1] - 1, 2, [pick[0].spans[pick[1] - 1][0], pick[0].spans[pick[1]][1]]);
    }
  }
  return bands.flatMap(band => band.spans.map(([left, right]) => {
    let weight = 0, area = 0, first = band.bottom, last = band.top;
    for (let y = band.top; y <= band.bottom; y++) for (let x = left; x <= right; x++) if (drawn(x, y)) { weight += x; area++; if (y < first) first = y; if (y > last) last = y; }
    return { left, right, top: band.top, bottom: band.bottom, first, last, middle: Math.round(weight / area) };
  }));
}

// How many art pixels long the longest separate thing on a canvas is, cut apart at every empty row and then at every
// empty column of that row, with nothing joined.
function longest({ data, width, height }) {
  const drawn = (x, y) => data[(y * width + x) * 4 + 3] !== 0, runs = (length, filled) => {
    const out = [];
    for (let at = 0, start = -1; at <= length; at++) {
      const on = at < length && filled(at);
      if (on && start < 0) start = at;
      if (!on && start >= 0) { out.push([start, at - 1]); start = -1; }
    }
    return out;
  };
  let most = 0;
  for (const [top, bottom] of runs(height, y => { for (let x = 0; x < width; x++) if (drawn(x, y)) return true; return false; })) {
    for (const [left, right] of runs(width, x => { for (let y = top; y <= bottom; y++) if (drawn(x, y)) return true; return false; })) {
      let first = bottom, last = top;
      for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) if (drawn(x, y)) { if (y < first) first = y; if (y > last) last = y; break; }
      most = Math.max(most, right - left + 1, last - first + 1);
    }
  }
  return most;
}

// `image` is { data: straight RGBA, width, height }. Returns the frames laid in one row, each sprite in a cell of
// one size, with a transparent pixel round the largest: { image, frame: [w, h], frames, grid }. `colors` is the most
// colours to keep, or the colours themselves ("#1f5fa8", …) for every pixel to take the nearest of.
// `align` says where a sprite stands in its cell. `sheet` (the default) is for a character's frames: sprites on one
// row of the sheet keep their heights against each other, so a jump still rises, and each is centred across on its
// weight, not its outline, so a swinging tail or a thrust blade does not push the body aside. `ground` stands every
// sprite's lowest pixel on one line, for a splash or a run whose frames the picture drew at uneven heights;
// `center` centres each sprite's outline both ways, for icons.
export function pixelize(image, { colors = PIXELIZE_COLORS, pitch, frames: count, align = 'sheet' } = {}) {
  const listed = Array.isArray(colors), hex = value => typeof value === 'string' && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(value);
  if (listed ? !colors.length || colors.length > 256 || !colors.every(hex) : !Number.isInteger(colors) || colors < 2 || colors > 256) fail('colors: expected the most colours to keep, a whole number from 2 to 256, or the colours to keep, 1 to 256 of them written like #1f5fa8');
  const given = listed ? colors.map(value => { const full = value.length === 4 ? value.replace(/[0-9a-f]/gi, digit => digit + digit) : value; return [1, 3, 5].map(at => parseInt(full.slice(at, at + 2), 16)); }) : undefined;
  if (pitch !== undefined && (typeof pitch !== 'number' || !(pitch >= 1 && pitch <= COARSEST))) fail(`pitch: expected the width of one art pixel in the picture's own pixels, a number from 1 to ${COARSEST}`);
  if (count !== undefined && (!Number.isInteger(count) || count < 1 || count > 256)) fail('frames: expected a whole number from 1 to 256');
  if (!PIXELIZE_ALIGN.includes(align)) fail(`align: expected ${PIXELIZE_ALIGN.join(', ').replace(/, (?=[^,]+$)/, ' or ')}`);
  const { data, width, height } = image, solid = new Uint8Array(width * height), box = { x0: width, y0: height, x1: -1, y1: -1 };
  for (let y = 0, at = 0; y < height; y++) for (let x = 0; x < width; x++, at++) if (data[at * 4 + 3] >= OPAQUE) {
    solid[at] = 1;
    if (x < box.x0) box.x0 = x; if (x > box.x1) box.x1 = x; if (y < box.y0) box.y0 = y; if (y > box.y1) box.y1 = y;
  }
  if (box.x1 < 0) fail('pixelize: the picture has nothing drawn (no pixel is at least half opaque)');
  // A sheet lays its sprites out in cells, and the cells repeat as gridlines do: a pitch that divides a cell (64 of a
  // 256-pixel cell) meets every sprite's edge and rim whether or not anything inside the sprites is drawn on a grid,
  // and reads the sheet as sprites of three or four art pixels with gutters of one. So a grid is believed when its
  // lines hold a real share of the change (`SPACED`), as enlarged pixel art's do however small its sprites, or when
  // it leaves something eight art pixels long with nothing joined. One that does neither is the layout (`layout`, the
  // first such pitch), and the grid is looked for below it.
  let seen = pitch === 1 ? { found: {} } : findGrid(image, solid, box), layout, kept;
  for (let tries = 0; pitch !== 1 && seen.found.clear && !kept && tries < 4; tries++) {
    const at = seen.at(seen.found.pitch), read = reduce(image, solid, at);
    if (at.share >= SPACED || longest(read) >= 8) kept = { grid: at, canvas: read };
    else { layout ??= seen.found.pitch; seen = findGrid(image, solid, box, undefined, seen.found.pitch); }
  }
  const found = { ...seen.found, clear: !!kept }, size = value => Math.round(value * 1000) / 1000;
  if (pitch === undefined && !found.clear) {
    const wide = [512, 384, 256, 128].find(w => width / w >= FINEST);
    const advice = `give pitch (--pitch), the picture's width divided by the width of the canvas you want${wide ? ` (${width} ÷ ${wide} is ${size(width / wide)})` : ''}; 1 keeps every pixel and only reduces the colours and cuts the frames apart`;
    if (!found.pitch && !layout) fail(`pixelize: what is drawn is ${box.x1 - box.x0 + 1}×${box.y1 - box.y0 + 1} pixels, too small to find a pixel grid in (it takes 16 each way). To import it anyway ${advice}`);
    fail(`pixelize: found no pixel grid: the picture is smooth, blurred or already at its own size${layout ? ` (${size(layout)} pixels to an art pixel fits how its sprites are spaced, not their pixels: no sprite comes out 8 art pixels long)` : found.sure >= CLEAN.sure + 1 ? ` (the nearest to one is ${size(found.pitch)} pixels to an art pixel, too faint to trust)` : ''}. To shrink it anyway ${advice}`);
  }
  const grid = pitch === 1 ? { pitch: 1, sure: 0, clear: true, x: 0, y: 0 } : pitch === undefined ? kept.grid : seen.at(pitch);
  const canvas = pitch === undefined ? kept.canvas : reduce(image, solid, grid), cut = sprites(canvas, count), reach = Math.ceil(grid.pitch);
  // Each sprite as the sheet's grid reads it, or read again on a grid of its own, from its pixels and a cell round
  // them. `lead` is how far below the top of its row of the sheet it starts, in its own art pixels.
  const parts = cut.map(sprite => {
    const whole = { canvas, left: sprite.left, right: sprite.right, first: sprite.first, last: sprite.last, middle: sprite.middle, lead: sprite.first - sprite.top, pitch: grid.pitch };
    if (grid.pitch === 1) return whole;
    const part = { x0: Math.max(0, canvas.columns[sprite.left][0] - reach), x1: Math.min(width, canvas.columns[sprite.right][1] + reach) - 1, y0: Math.max(0, canvas.rows[sprite.first][0] - reach), y1: Math.min(height, canvas.rows[sprite.last][1] + reach) - 1 };
    const drawn = { x0: part.x1, y0: part.y1, x1: part.x0, y1: part.y0 };
    for (let y = part.y0; y <= part.y1; y++) for (let x = part.x0; x <= part.x1; x++) if (solid[y * width + x]) {
      if (x < drawn.x0) drawn.x0 = x; if (x > drawn.x1) drawn.x1 = x; if (y < drawn.y0) drawn.y0 = y; if (y > drawn.y1) drawn.y1 = y;
    }
    const mine = ownGrid(image, solid, drawn, grid, pitch !== undefined);
    if (mine === grid) return whole;
    const read = reduce(image, solid, mine, part), own = { canvas: read, left: read.width, right: -1, first: read.height, last: -1, pitch: mine.pitch };
    let weight = 0, area = 0;
    for (let y = 0; y < read.height; y++) for (let x = 0; x < read.width; x++) if (read.data[(y * read.width + x) * 4 + 3]) {
      weight += x; area++;
      if (x < own.left) own.left = x; if (x > own.right) own.right = x; if (y < own.first) own.first = y; if (y > own.last) own.last = y;
    }
    return area ? { ...own, middle: Math.round(weight / area), lead: Math.round(whole.lead * grid.pitch / mine.pitch) } : whole;
  });
  // Where each sprite stands: its column of weight (or its outline's middle) on one column of the cell, the cell
  // just wide enough for the widest reach each way; its rows as the sheet has them, or its own lowest on one line.
  for (const part of parts) {
    if (align === 'center') part.middle = (part.left + part.right + 1) >> 1;
    if (align !== 'sheet') part.lead = 0;
    part.rows = part.lead + part.last - part.first + 1;
  }
  const before = Math.max(...parts.map(s => s.middle - s.left)), after = Math.max(...parts.map(s => s.right - s.middle));
  const w = before + after + 3, tall = Math.max(...parts.map(s => s.rows)), h = tall + 2;
  const sheet = new Uint8ClampedArray(w * parts.length * h * 4);
  parts.forEach((part, n) => {
    const from = part.canvas, dx = n * w + 1 + before - part.middle, dy = 1 + part.lead + (align === 'ground' ? tall - part.rows : align === 'center' ? (tall - part.rows) >> 1 : 0) - part.first;
    for (let y = part.first; y <= part.last; y++) for (let x = part.left; x <= part.right; x++) {
      const at = (y * from.width + x) * 4;
      if (from.data[at + 3]) sheet.set(from.data.subarray(at, at + 4), ((y + dy) * w * parts.length + x + dx) * 4);
    }
  });
  const palette = quantize({ data: sheet }, given ? 256 : colors, given);
  if (given) palette.spare = palette.spare.map(at => colors[at]);
  // What the caller should know about the grid: how sure it is; when a pitch was given, whether the picture has
  // that grid, and the grid it does show when that is another; and the sprites read at a pitch of their own.
  const other = pitch !== undefined && pitch !== 1 && found.clear && Math.abs(found.pitch - pitch) > pitch / 64;
  const apart = parts.filter(part => part.pitch !== grid.pitch).map(part => part.pitch);
  return {
    image: { data: sheet, width: w * parts.length, height: h }, frame: [w, h], frames: parts.length,
    grid: {
      pitch: grid.pitch, canvas: [canvas.width, canvas.height], colors: palette,
      ...(grid.pitch !== 1 && { sure: Math.round(grid.sure * 10) / 10, clear: grid.clear, faint: grid.clear && grid.sure < FAINT }),
      ...(other && { found: size(found.pitch) }),
      ...(apart.length && { own: { sprites: apart.length, from: size(Math.min(...apart)), to: size(Math.max(...apart)) } })
    }
  };
}
