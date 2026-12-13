// Advisory measurements on packed RGBA pixels. Coordinates are native, zero based. The input is read only.
// off-grid: a cell displaced from the common phase of at least three separate equal square marks, or a torn cell.
// mixed-size: a separate square of another side in that grid, or two visible source cell sizes.
// One square alone supplies no evidence of a grid. A whole-sheet enlargement preserves each pitch.
// uneven-steps: the thin stroke between two endpoints misses a Bresenham sample in both tie directions, or a
// reflection-supported outline has a gap. line-weight: the trace survives but has surplus ink (elbow or knot).
// soft-ramp: five consecutive distinct monotone samples, each within 16 grey steps or 16 alpha units of the last.
// flat-ramp: four straight RGB shades (within one rounding unit), or declared neighbours within four grey steps.
// The colour metric is craft's red-mean metric. A soft run takes precedence over its collinear sub-runs.
// dither: a broken repeated two-colour tile, a checker phase seam or a checker enlarged to multi-pixel cells.
// One phase at native scale stays quiet at every density, even across the whole frame. No aesthetic score or edits.
import { colorDistanceSquared, colorOf, idsOf, pixelId, traceLine } from './craft.js';
import { BlendOrigins, parseColor } from './recipe.js';

// Only a reporting call with enlarged cells needs a second provenance plane. Follow actual writes,
// including later erasure, clipping, hidden layers and offsets. Zero denotes the ordinary unit grid.
class CellOrigins extends BlendOrigins {
  constructor(size, mask, sizes) {
    super(size, mask);
    this.side = 1;
    this.sizes = sizes?.slice() ?? new Uint8Array(size);
  }
  set(at, mixed) {
    super.set(at, mixed);
    this.sizes[at] = this.side - 1;
  }
}

export function cellOrigins(recipe) {
  const enlarged = ops => Array.isArray(ops) && ops.some(op =>
    Number.isInteger(op?.scale) && op.scale > 1 && ['grid', 'text', 'stamp', 'copy'].includes(op.op));
  if (Array.isArray(recipe?.frames) && recipe.frames.some(f => enlarged(f?.ops) ||
    (Array.isArray(f?.layers) && f.layers.some(layer => enlarged(layer?.ops))))) return CellOrigins;
}

// Count each additional visible pitch once. An all-2× picture and a 2× sheet of an ordinary picture
// each have just one pitch. Pixel evidence still catches imported art without an operation history.
function pitches(ids, sizes, mark) {
  if (!sizes) return;
  const first = new Map();
  for (let i = 0; i < ids.length; i++) if (ids[i] && !first.has(sizes[i])) first.set(sizes[i], i);
  if (first.size < 2) return;
  const unit = Math.min(...first.keys());
  for (const [pitch, at] of first) if (pitch !== unit) mark?.('mixed-size', at, pitch - unit);
  return true;
}

// GIF and standalone sequence replies carry one note, limited to the frames that are played.
export function pitchNote(frames) {
  for (const frame of frames) {
    if (frame.cellSizes && pitches(idsOf(frame.data), frame.cellSizes)) {
      return `mixed-size: frame ${frame.name} combines different source cell sizes.`;
    }
  }
}

// Keep counts independent of the display limit. On a tie the first observation in scan order wins.
function collector(width, visit) {
  const kinds = new Map();
  function mark(code, index, severity = 1, box) {
    // A contact sheet can mark every observation without enlarging the agent's coordinate sample.
    if (visit) visit(code, index % width, Math.floor(index / width), box);
    let row = kinds.get(code);
    if (!row) {
      row = { code, count: 0, coordinates: [], severity: 0 };
      kinds.set(code, row);
    }
    row.count++;
    if (row.coordinates.length >= 32 && severity <= row.severity) return;
    const point = { x: index % width, y: Math.floor(index / width) };
    if (severity > row.severity) {
      row.severity = severity;
      if (box) row.box = box;
      row.coordinates.unshift(point);
      if (row.coordinates.length > 32) row.coordinates.pop();
    } else row.coordinates.push(point);
  }
  return { mark, results: () => [...kinds.values()].map(({ severity, ...row }) => row) };
}

// An exact checker can have an arbitrary crop and phase. A full seam repeats one row or column instead of
// alternating. Confirm the orthogonal direction before treating a repeated stripe as a seam.
function checker(ids, w, h, mark) {
  const first = ids[0];
  let side = 1, rows = 1;
  while (side < w && ids[side] === first) side++;
  while (rows < h && ids[rows * w] === first) rows++;
  if (side !== rows || side * 3 > Math.min(w, h)) return false;
  const other = ids[side];
  const seams = [];
  for (let x = 1; x < w; x++) {
    if (ids[x] === ids[x - 1] && x % side === 0) {
      if (side !== 1) return false;
      seams.push(x);
    }
  }
  if (seams.length * 3 > w) return false;
  const columns = seams.length;
  for (let y = 1; y < h; y++) {
    if (ids[y * w] === ids[(y - 1) * w] && y % side === 0) {
      if (side !== 1) return false;
      seams.push(y * w);
    }
  }
  if ((seams.length - columns) * 3 > h) return false;
  for (let y = 0; y < h; y++) {
    const row = side === 1 ? ids[y * w] === other : Math.floor(y / side) % 2;
    for (let x = 0; x < w; x++) {
      const column = side === 1 ? ids[x] === other : Math.floor(x / side) % 2;
      if (ids[y * w + x] !== (row !== column ? other : first)) return false;
    }
  }
  if (side > 1) mark('dither', 0, side);
  for (const seam of seams) mark('dither', seam, seam < w ? h : w);
  return true;
}

// Recover the tile from repeated observations at each phase. Require at least four independent copies and
// actual transitions on both axes. Prefer perfect larger periods over an almost-matching smaller one.
function repeatedField(ids, w, h, mark) {
  if (Math.min(w, h) < 4) return false;
  if (checker(ids, w, h, mark)) return true;
  const first = ids[0];
  let best;
  for (let side = 2; side <= 8 && side * 2 <= Math.min(w, h); side *= 2) {
    const votes = new Int32Array(side * side);
    for (let y = 0; y < h; y++) {
      const row = y % side * side;
      for (let x = 0; x < w; x++) votes[row + x % side] += ids[y * w + x] === first ? 1 : -1;
    }
    let horizontal = false, vertical = false;
    for (let i = 0; i < votes.length; i++) {
      const from = i - i % side, positive = votes[i] > 0;
      const left = from + (i + side - 1) % side, right = from + (i + 1) % side;
      const up = (i + votes.length - side) % votes.length, down = (i + side) % votes.length;
      if (positive !== (votes[left] > 0) && positive !== (votes[right] > 0)) horizontal = true;
      if (positive !== (votes[up] > 0) && positive !== (votes[down] > 0)) vertical = true;
    }
    if (!horizontal || !vertical || votes.includes(0)) continue;
    const changed = [];
    const limit = Math.max(1, Math.floor(ids.length / 32));
    for (let y = 0; y < h && changed.length <= limit; y++) {
      const row = y % side * side;
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if ((ids[i] === first) !== (votes[row + x % side] > 0)) changed.push(i);
      }
    }
    if (!changed.length) return true;
    if (changed.length <= limit && (!best || changed.length < best.length)) best = changed;
  }
  if (!best) return false;
  for (const i of best) mark('dither', i);
  return true;
}

// In a painted frame a field can be surrounded by unrelated colours. Start at the top-left boundary
// of a two-colour panel. Its rows must contain only that pair. Accepted panels are disjoint in a row.
function ditherPanels(ids, w, h, mark) {
  for (let y = 0; y + 3 < h; y++) {
    for (let x = 0; x + 3 < w; x++) {
      const start = y * w + x, a = ids[start];
      if (!a || (x && ids[start - 1] === a) || (y && ids[start - w] === a)) continue;
      let run = 1;
      while (x + run < w && ids[start + run] === a) run++;
      if (x + run === w) break;
      const b = ids[start + run];
      if (!b || (x && ids[start - 1] === b) || (y && ids[start - w] === b)) continue;
      let width = run + 1;
      while (x + width < w && (ids[start + width] === a || ids[start + width] === b)) width++;
      if (width < 4 || run * 2 > width) continue;
      let height = 1;
      rows: for (; y + height < h; height++) {
        const row = start + height * w;
        for (let j = row; j < row + width; j++) if (ids[j] !== a && ids[j] !== b) break rows;
      }
      if (height < 4) continue;
      const panel = new Uint32Array(width * height);
      for (let j = 0; j < height; j++) {
        const from = start + j * w;
        panel.set(ids.subarray(from, from + width), j * width);
      }
      if (repeatedField(panel, width, height, (code, i, weight) => {
        mark(code, start + Math.floor(i / width) * w + i % width, weight);
      })) x += width - 1;
    }
  }
}

const greyUnit = 512 + 1024 + 767;
function close(a, b, step) {
  return Math.abs(a[3] - b[3]) <= step && colorDistanceSquared(a, b) <= greyUnit * step * step;
}

// Compare with the segment between the endpoints in RGB space. Use its longest axis as the denominator,
// so the test also works on deliberately uneven shade intervals and needs no division.
function straight(colors) {
  const a = colors[0], b = colors.at(-1);
  let axis = 0;
  for (let c = 1; c < 3; c++) if (Math.abs(b[c] - a[c]) > Math.abs(b[axis] - a[axis])) axis = c;
  const span = b[axis] - a[axis];
  if (!span || a[3] !== b[3]) return false;
  for (let j = 1; j < colors.length; j++) {
    const p = colors[j];
    if (p[3] !== a[3] || (p[axis] - colors[j - 1][axis]) * span <= 0) return false;
    for (let c = 0; c < 3; c++) {
      if (Math.abs((p[c] - a[c]) * span - (p[axis] - a[axis]) * (b[c] - a[c])) > Math.abs(span)) return false;
    }
  }
  return true;
}

function rampsIn(ids, w, h, palette, ramps, mark) {
  const colors = new Map(), declared = new Set();
  function color(id) {
    let rgba = colors.get(id);
    if (!rgba) { rgba = colorOf(id); colors.set(id, rgba); }
    return rgba;
  }
  for (const ramp of ramps) {
    const shades = ramp.map(key => parseColor(palette[key]));
    const keys = shades.map(shade => pixelId(shade, 0));
    let suspect = shades.length >= 4 && straight(shades) ? 0 : -1;
    for (let i = 1; i < shades.length && suspect < 0; i++) {
      if (close(shades[i - 1], shades[i], 4)) suspect = i - 1;
    }
    if (suspect < 0) continue;
    const place = ids.indexOf(keys[suspect]);
    if (place >= 0) {
      mark('flat-ramp', place, shades.length);
      for (const key of keys) declared.add(key);
    }
  }

  function scan(start, stride, length) {
    let softStart = -1, startShade = 0, hadSoft = false;
    const signs = [0, 0, 0, 0];
    function report(code, from, end) {
      const point = start + from * stride;
      mark(code, point, end - from, {
        x: point % w, y: Math.floor(point / w),
        w: stride === 1 && w > 1 ? end - from : 1, h: stride === 1 && w > 1 ? 1 : end - from
      });
    }
    for (let i = 1; i <= length; i++) {
      const at = start + i * stride, last = ids[at - stride], next = i < length ? ids[at] : 0;
      let soft = false;
      if (last && next && last !== next) {
        const a = color(last), b = color(next);
        soft = close(a, b, 16);
        if (soft) {
          for (let c = 0; c < 4; c++) {
            const delta = b[c] - a[c];
            if (delta * signs[c] < 0) { soft = false; break; }
            if (delta) signs[c] = delta;
          }
        }
      }
      if (soft) {
        if (softStart < 0) softStart = i - 1;
      } else if (softStart >= 0) {
        if (i - softStart >= 5) {
          report('soft-ramp', softStart, i);
          hadSoft = true;
        }
        softStart = -1;
        signs.fill(0);
      }
      // A hue bend anywhere in a continuous ramp is evidence against a straight blend, including a
      // bend at its last shade. Wait for the entire run before reporting its first four samples.
      if (!next || !last || last === next) {
        if (!hadSoft && i - startShade >= 4 && !declared.has(last)) {
          const shades = [];
          for (let j = startShade; j < i; j++) shades.push(color(ids[start + j * stride]));
          if (straight(shades)) report('flat-ramp', startShade, i);
        }
        startShade = i;
        hadSoft = false;
      }
    }
  }
  if (w >= 4) for (let y = 0; y < h; y++) scan(y * w, 1, w);
  if (h >= 4) for (let x = 0; x < w; x++) scan(x, w, h);
}

// Measure thin, single-colour strokes along their longer axis. A diagonal can be traced from either end,
// which reverses the decision at exact half cells. Do not join unrelated bends into invented straight lines.
function stroke(ids, w, ink, points, box, mark) {
  const { left, top, right, bottom } = box;
  const steep = bottom - top > right - left;
  const start = steep ? top : left, end = steep ? bottom : right;
  const length = end - start + 1;
  if (length < 5 || points.length < length - 1 || points.length > length + 2) return false;
  let first, last;
  for (const i of points) {
    const x = i % w, y = Math.floor(i / w), major = steep ? y : x;
    if (major === start) {
      if (first !== undefined) return false;
      first = i;
    }
    if (major === end) {
      if (last !== undefined) return false;
      last = i;
    }
  }
  function fit(a, b) {
    const missing = [], expected = new Int32Array(length);
    traceLine(a % w, Math.floor(a / w), b % w, Math.floor(b / w), (x, y) => {
      const i = y * w + x;
      expected[(steep ? y : x) - start] = i;
      if (ids[i] !== ink) missing.push(i);
    });
    return { missing, expected };
  }
  let best = fit(first, last);
  if (best.missing.length) {
    const reverse = fit(last, first);
    if (reverse.missing.length < best.missing.length) best = reverse;
  }
  if (best.missing.length > 2) return false;
  const extra = [];
  for (const i of points) {
    const major = steep ? Math.floor(i / w) : i % w;
    const deviation = Math.abs(i - best.expected[major - start]);
    if (deviation > (steep ? 1 : w)) return false;
    if (deviation) extra.push(i);
  }
  if (best.missing.length) {
    for (const i of extra.length ? extra : best.missing) mark('uneven-steps', i);
  } else {
    for (const i of extra) mark('line-weight', i);
  }
  return true;
}

// An oval's runs change with curvature. For a closed, thin bilateral outline the three other quadrants
// give a local reference. A lone minority sample is a gap or an extra pixel. Never require constant runs.
function outline(ids, w, ink, points, box, mark) {
  const { left, top, right, bottom } = box;
  if (right - left < 2 || bottom - top < 2 || points.length < 2 * Math.max(right - left, bottom - top) - 1) return false;
  const mismatch = new Set();
  for (const i of points) {
    const x = i % w, y = Math.floor(i / w), u = left + right - x, v = top + bottom - y;
    const horizontal = y * w + u, vertical = v * w + x, opposite = v * w + u;
    if (ids[horizontal] === ink && ids[vertical] === ink && ids[opposite] === ink) continue;
    mismatch.add(Math.min(i, horizontal, vertical, opposite));
    if (mismatch.size > 1) return protrusion(ids, w, ink, points, box, mark);
  }
  if (!mismatch.size) return true;
  const [corner] = mismatch, x = corner % w, y = Math.floor(corner / w);
  const u = left + right - x, v = top + bottom - y;
  if (u === x || v === y) return false;
  const group = [corner, y * w + u, v * w + x, v * w + u];
  const inside = group.filter(i => ids[i] === ink);
  if (inside.length === 1) mark('line-weight', inside[0]);
  else if (inside.length === 3) mark('uneven-steps', group.find(i => ids[i] !== ink));
  else return false;
  return true;
}

// A lone extra at the very end of an axis changes the measured centre. Only accept the smaller bounds
// if discarding that single pixel restores *both* reflections throughout the perimeter.
function protrusion(ids, w, ink, points, { left, top, right, bottom }, mark) {
  for (const [row, edge] of [[false, left], [false, right], [true, top], [true, bottom]]) {
    let extra;
    for (const i of points) {
      if ((row ? Math.floor(i / w) : i % w) !== edge) continue;
      if (extra !== undefined) { extra = undefined; break; }
      extra = i;
    }
    if (extra === undefined) continue;
    const cx = left + right + (row ? 0 : edge === left ? 1 : -1);
    const cy = top + bottom + (row ? edge === top ? 1 : -1 : 0);
    let symmetric = true;
    for (const i of points) {
      if (i === extra) continue;
      const x = i % w, y = Math.floor(i / w);
      if (ids[y * w + cx - x] !== ink || ids[(cy - y) * w + x] !== ink) {
        symmetric = false;
        break;
      }
    }
    if (!symmetric) continue;
    // If the lone tip bridges a gap diagonally, removing it would open the other end too. The
    // opposite tip is missing. A surplus pixel instead sits directly against the existing end.
    const inward = row ? (edge === top ? w : -w) : (edge === left ? 1 : -1);
    const across = row ? 1 : w;
    if (ids[extra + inward] === ink) mark('line-weight', extra);
    else if (ids[extra + inward - across] === ink && ids[extra + inward + across] === ink) {
      const missing = extra + inward * (row ? bottom - top + 1 : right - left + 1);
      if (missing < 0 || missing >= ids.length || (!row && Math.floor(missing / w) !== Math.floor(extra / w))) return false;
      mark('uneven-steps', missing);
    } else return false;
    return true;
  }
  return false;
}

function grid(marks, w, mark, measured) {
  const sizes = new Map();
  for (const { x, y, side, hole } of marks) {
    if (side < 2 || hole !== undefined) continue;
    const key = (side * 4096 + y % side) * 4096 + x % side;
    const entry = sizes.get(key) ?? { x, y, side, count: 0 };
    entry.count++;
    sizes.set(key, entry);
  }
  let base;
  for (const item of sizes.values()) {
    if (item.count >= 3 && (!base || item.count > base.count)) base = item;
  }
  if (!base || base.count * 2 <= marks.length) return;
  for (const cell of marks) {
    const place = cell.y * w + cell.x;
    if (cell.hole !== undefined) {
      if (cell.side === base.side) mark('off-grid', cell.hole);
    } else if (cell.side !== base.side) {
      if (!measured) mark('mixed-size', place, Math.abs(cell.side - base.side));
    } else if ((cell.x - base.x) % base.side || (cell.y - base.y) % base.side) mark('off-grid', place);
  }
}

// Components use eight neighbours, so a one-pixel diagonal is a single stroke. The work queue is also
// the component's coordinate list. Keep it bounded by the frame size even when the image is solid.
function geometry(ids, w, h, mark, singleInk, onlyGrid = false, measured = false) {
  const seen = new Uint8Array(ids.length), queue = new Uint32Array(ids.length), marks = [];
  // A missing sample can split a stroke into two or three disjoint pieces. Fit across that gap only
  // when all the ink fits the same one-pixel corridor and both endpoints support the trace.
  if (singleInk) {
    let size = 0, left = w, right = 0, top = h, bottom = 0;
    for (let i = 0; i < ids.length && size <= Math.max(w, h) + 2; i++) {
      if (ids[i] !== singleInk) continue;
      const x = i % w, y = Math.floor(i / w);
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      bottom = y;
      queue[size++] = i;
    }
    if (size <= Math.max(w, h) + 2 && stroke(ids, w, singleInk, queue.subarray(0, size), { left, top, right, bottom }, mark)) return;
  }
  for (let start = 0; start < ids.length; start++) {
    const ink = ids[start];
    if (!ink || seen[start]) continue;
    queue[0] = start;
    seen[start] = 1;
    let size = 1, left = w, top = Math.floor(start / w), right = 0, bottom = top;
    for (let p = 0; p < size; p++) {
      const i = queue[p], x = i % w, y = Math.floor(i / w);
      if (x < left) left = x;
      if (x > right) right = x;
      if (y > bottom) bottom = y;
      const endX = Math.min(w - 1, x + 1), endY = Math.min(h - 1, y + 1);
      for (let yy = Math.max(0, y - 1); yy <= endY; yy++) {
        for (let j = yy * w + Math.max(0, x - 1); j <= yy * w + endX; j++) {
          if (ids[j] === ink && !seen[j]) {
            seen[j] = 1;
            queue[size++] = j;
          }
        }
      }
    }
    const width = right - left + 1, height = bottom - top + 1;
    if (size === width * height) {
      if (width === height) marks.push({ x: left, y: top, side: width });
      continue;
    }
    if (width === height && size === width * height - 1) {
      let hole = top * w + left;
      while (ids[hole] === ink) hole += hole % w === right ? w - width + 1 : 1;
      marks.push({ x: left, y: top, side: width, hole });
      continue;
    }
    if (onlyGrid || size > 2 * (width + height) || size < 3) continue;
    const points = queue.subarray(0, size), box = { left, top, right, bottom };
    if (!stroke(ids, w, ink, points, box, mark)) outline(ids, w, ink, points, box, mark);
  }
  grid(marks, w, mark, measured);
}

// Render checks report only the grid evidence in the delivered picture. A native square cell stays
// square under the common integer enlargement used for the PNG, APNG and GIF.
export function gridFaults(ids, width, height, sizes) {
  const { mark, results } = collector(width);
  const measured = pitches(ids, sizes, mark);
  geometry(ids, width, height, mark, 0, true, measured);
  return results();
}

// The caller supplies idsOf(frame.data), which inspection already builds for its cleanup measurements.
export function pixelFaults(ids, width, height, { palette = {}, ramps = [] } = {}, visit, sizes) {
  const { mark, results } = collector(width, visit);
  const measured = pitches(ids, sizes, mark);
  const first = ids[0];
  let second, several = false;
  for (const id of ids) {
    if (id === first) continue;
    if (second === undefined) second = id;
    else if (id !== second) { several = true; break; }
  }
  if (ramps.length || several) rampsIn(ids, width, height, palette, ramps, mark);
  if (second === undefined || (!several && repeatedField(ids, width, height, mark))) return results();
  if (several) ditherPanels(ids, width, height, mark);
  geometry(ids, width, height, mark, !several && (!first || !second) ? first || second : 0, false, measured);
  return results();
}
