// Free drawing in a Node script. The caller supplies the poses and colours in ordinary JS. Each
// callback paints one transparent native frame. Save one PNG, one animation, a native sheet or a full set of game files.
// APNG preserves native RGBA pixels and every millisecond. Only GIF has palette and scale options.
// For a frame-sized PNG keep the smaller lossless encoding, including any paint under zero alpha.
// The drawing functions return iterable notes even on clean draws. The default import chooses a writer by
// filename and prints its notes. Named writers leave reporting to the caller.
// Preset stamps reuse the compiled clip in playback order. Native RGBA stamps blend once per location.
// A stamp reports the marks inside the requested canvas in the caller’s local
// coordinates. Exclude transparent pixels, automatic padding and existing paint.
// Keyframes condense playback after compilation. They never change the original frame-selection rules.
// Tweens reach their endpoint on the final pose of a single play. For a loop the
// endpoint falls at the wrap, outside the sampled poses. Always use native milliseconds.
// Every drawing clock starts at zero. Sample motion at native frame onsets. Orbit offsets
// round opposite points away from zero at half pixels. A foot planted in
// world space must subtract the exact same travel as a scrolling ground, even across a loop.
// Only intact preset pose loops with fitted contacts supply a measured travel track.
// Named palettes choose complete swatches. Use a name for a ramp, a suffix for a single
// swatch and a dot to skip a slot when assigning keys. Existing custom inks take priority.
// Named metal paints have a narrow highlight. Custom ramps keep their three bands.
// An exact ink name takes priority over a three-key ramp. Short layer calls keep the current origin.
// A list of dots uses one ink. Paint in order so two translucent dots may overlap.
// Coordinates round once per local space. The contour is outside the union of a layer's marks,
// and highlights follow the shape's spans. Moving a shape must never change its light. A reflection copies
// the finished left half, including the lighting. A stroke blends just once. Shade its whole surface
// including one pixel beyond the crop. Clip and cut affect only the current group's pixels.
// An opaque span covers every pixel between its two clipped ends. Mark both ends in the group.
// A sealed outline fills any transparent pockets it encloses. Cut out intentional holes afterwards.
// A rim shades the first outer contour from the group's alpha mask. Keep all its original pixels.
// Composite only a group’s painted bounds plus its contour. Exposing its raw pixels includes the entire canvas.
// Lines and curves share one round brush. Reversing controls and widths preserves every pixel.
// Rounded boxes use the same inset on rows and columns, even when clipped.
// A star paints its whole silhouette once and lights the facets around each tip.
// A glass surface catches the light above the centre. An eye closes at zero height.
// Tilted ovals keep narrow tips connected and light the unstretched surface.
// A ring follows the inside of an oval in four-connected steps. All angles go clockwise from the right.
// Rotate existing points around a pivot or turn local offsets into canvas points.
// Keep both paths fractional until painted.
// A negative polar distance projects a point back along the ray. Shape radii stay nonnegative.
// Measure all clips together. Only contain allows independent adjustments after a shared fit
// fails. Never redraw a callback or turn distinct poses into a hold. If asked, report
// repeated poses within each clip after framing and before GIF colour reduction.
import path from 'node:path';
import { fail, isObject, optionColor, portableName, CANVAS_SIDE, STILL_SIDE, frameFits, frameTotalProblem,
  blend, polygonSpans, PNG_PIXELS } from './raster.js';
import { fields, integer, number, boolean } from './source-fields.js';
import { paintLine, cosDeg, sinDeg, atan2Deg, roundHalfAway, ease, EASINGS } from './craft.js';
import { compactPNG, encodePNG, encodeAPNG } from './png.js';
import { framing, frameTogether } from './draw-frame.js';
import { frameKind } from './frame-match.js';
import { writeFileGroup } from './write-group.js';

const position = n => number(n, 'coordinate', -16384, 16384);
const coord = n => Math.round(position(n));

// Seven swatches from outline to highlight. Short calls choose the strongest steps for each
// count. A full row with dots can keep just a few colours, e.g. ink('abc....', 'navy').
const INKS = {
  ember:  '621035 9b1e36 d83223 ff6120 ff9b26 ffd044 fff6b0',
  navy:   '0b0620 1c2055 2a357a 344d9f 5469bb 8196d9 c5c9ef',
  gold:   '571435 942b2a c45522 f68c22 ffc940 ffe178 fffbd8',
  copper: '22112f 63233a a43c32 d76832 fa9840 ffd266 fff7ac',
  ruby:   '540e36 8b1646 c02648 ef3746 ff6b48 ff9d72 ffe3a8',
  rose:   '240c2c 651745 a32351 db3464 ff6276 ffa785 ffedbc',
  plum:   '130c2c 391b52 54338c 8556c5 ba8be7 edc4fb fff3e0',
  blue:   '100b29 192652 294084 3269bb 66b5ed a4e9fa f1fffe',
  ice:    '121834 104064 107997 11aebb 46e6dc acfeeb f8fff4',
  mint:   '121735 125266 098d84 10b998 4ce99c a1fab8 effff0',
  leaf:   '18132e 16384b 226351 589e46 9ddd54 e2f777 fffacf',
  steel:  '1a112d 3e3350 6b6d90 829dc0 aed1df d4e4da fffff1',
  wood:   '1c102e 52213e 81383b 9f553d cb8051 e9b373 ffe0ac',
  slate:  '160c2a 382651 59426f 82638d a783a0 d9b7b2 fff1d6',
  coal:   '000000 11152b 242b45 364161 4d5b76 657e94 acbfcd',
  snow:   '202149 435987 778ec7 b2c6e6 cfdcec e7edf9 ffffff'
};
const SWATCHES = ['', '3', '24', '235', '1245', '12345', '012456', '0123456'];

// A palette name usually selects the same three shades as ink('abc', name). Keep
// the full ramp for glass and metallic reflections. Single-colour brushes use the midtone.
const metals = new Set(['gold', 'copper', 'steel']);
const solid = new Map(), ramps = new Map(), paints = new Map();
for (const [name, text] of Object.entries(INKS)) {
  const row = text.split(' ').map(rgb => optionColor(rgb));
  paints.set(name, row);
  row.forEach((tone, i) => solid.set(name + i, tone));
  solid.set(name, row[SWATCHES[1]]);
  ramps.set(name, metals.has(name) ? row : Array.from(SWATCHES[3], i => row[i]));
}

// A narrow highlight on a metal face, with a little light reflected
// into the far edge. The swatch numbers refer to the full seven colours.
function metalFace(depth) {
  if (depth < .14) return 4;
  if (depth < .23) return 6;
  if (depth < .33) return 5;
  if (depth < .57) return 4;
  if (depth < .72) return 3;
  return depth < .87 ? 2 : 3;
}

// The signed distance across one chord of the unit disk, as a fraction of its half-width.
// An extra pixel at a thin tip can be just outside the disk. Keep its lighting at the rim.
function chord(u, v) {
  const r = Math.sqrt(Math.max(0, 1 - v * v));
  return Math.abs(u) >= r ? Math.sign(u) : u / r;
}

function faceTone(tones, depth) {
  return tones[tones.length === 7 ? metalFace(depth) : depth < .30 ? 2 : depth > .61 ? 0 : 1];
}

// Intermediate bands soften the change as a turning stroke crosses the highlight.
function metalStroke(light) {
  if (light >= 32) return 6;
  if (light >= 20) return 5;
  if (light >= 1) return 4;
  return light >= -18 ? 3 : 2;
}

// A width per vertex tapers each straight segment in steps along its longer axis.
function polyline(xy, widths, mark) {
  for (let i = 2; i < xy.length; i += 2) {
    const x = xy[i - 2], y = xy[i - 1], x2 = xy[i], y2 = xy[i + 1];
    const a = widths.length === 1 ? widths[0] : widths[i / 2 - 1];
    const b = widths.length === 1 ? a : widths[i / 2];
    if (a === b) { paintLine(x, y, x2, y2, (u, v) => mark(u, v, a)); continue; }
    // A Bresenham step advances one pixel on the longer axis, regardless of visiting order.
    const length = Math.max(Math.abs(x2 - x), Math.abs(y2 - y));
    paintLine(x, y, x2, y2, (u, v) => {
      const d = Math.max(Math.abs(u - x), Math.abs(v - y));
      mark(u, v, length ? Math.round((a * (length - d) + b * d) / length) : Math.max(a, b));
    });
  }
}

// The derivative of a Bézier is a weighted average of consecutive differences times
// its degree. Step often enough for neither axis to advance a whole pixel at once.
// Traverse the controls in a canonical order so rounding and corner choices also
// agree when a caller reverses a curve. Keep fractional coordinates until sampling.
function bezier(xy, widths, mark) {
  const xs = xy.filter((_, i) => i % 2 === 0), ys = xy.filter((_, i) => i % 2 === 1);
  const axes = [xs, ys, widths];
  let steps = 1, direction = 0;
  for (const axis of axes) {
    for (let i = 1; i < axis.length; i++) {
      const speed = Math.abs(axis[i] - axis[i - 1]) * (axis.length - 1);
      steps = Math.max(steps, Math.floor(speed) + 1);
      direction ||= axis[i - 1] - axis[axis.length - i];
    }
  }
  if (direction > 0) for (const axis of axes) axis.reverse();
  // Evaluate relative to a whole-pixel origin so an integer translation cannot
  // flip a sample on a rounding boundary. Equal coordinates stay exactly equal.
  function sampler(values) {
    const base = Math.floor(values[0]), [a, b, c, d] = values.map(v => v - base);
    if (b === undefined) return () => base;
    const mix = (x, y, t) => x + (y - x) * t;
    return t => {
      const ab = mix(a, b, t);
      if (c === undefined) return base + Math.round(ab);
      const bc = mix(b, c, t), abc = mix(ab, bc, t);
      if (d === undefined) return base + Math.round(abc);
      const bcd = mix(bc, mix(c, d, t), t);
      return base + Math.round(mix(abc, bcd, t));
    };
  }
  const [atX, atY, atWidth] = axes.map(sampler);
  // Keep one pending brush mark. Skip duplicates and cut the corner of a one-pixel
  // stair step if the previous and next marks already meet diagonally.
  let x0, y0, x, y, w;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps, a = atX(t), b = atY(t), size = atWidth(t);
    if (x === a && y === b) { w = Math.max(w, size); continue; }
    if (w === 1 && x0 !== undefined && Math.abs(x0 - a) === 1 && Math.abs(y0 - b) === 1) {
      x = a; y = b; w = size;
      continue;
    }
    if (w !== undefined) mark(x, y, w);
    x0 = x; y0 = y; x = a; y = b; w = size;
  }
  mark(x, y, w);
}

// Advance a fraction of one turn per clip, using milliseconds before any GIF rounding.
// Keep calculations in native pixels. Offsets are fractions of a cycle, so .5 gives
// the opposite leg even when one half has more frames than the other.
function motion(elapsed, duration, starts) {
  // Pick the window by pose number, interpolate by time. For whole endpoints the
  // weighted sum keeps an exact half pixel on the same side when reversing a move.
  function tween(from = 0, to = 1, mode = 'linear', start = 0, end = starts.length - 1) {
    number(from, 'tween.from', -3600000, 3600000);
    number(to, 'tween.to', -3600000, 3600000);
    if (!EASINGS.includes(mode)) fail('tween.mode', 'choose ' + EASINGS.join(', '));
    integer(start, 'tween.start', 0, starts.length - 1);
    integer(end, 'tween.end', 0, starts.length - 1);
    if (starts.length === 1) return from;
    if (end <= start) fail('tween.end', 'choose a pose after tween.start');
    const a = starts[start], b = starts[end];
    if (elapsed <= a) return from;
    if (elapsed >= b) return to;
    if (mode === 'linear') return ((b - elapsed) * from + (elapsed - a) * to) / (b - a);
    return from + (to - from) * ease(mode, (elapsed - a) / (b - a));
  }
  function angle(cycles, offset, path) {
    number(cycles, path + '.cycles', -1024, 1024);
    number(offset, path + '.offset', -1024, 1024);
    return 360 * (elapsed * cycles / duration + offset);
  }
  function wave(amount = 1, cycles = 1, offset = 0) {
    number(amount, 'wave.amount', -16384, 16384);
    return amount * sinDeg(angle(cycles, offset, 'wave')) + 0;
  }
  // Remove sub-millionth pixel noise before rounding an exact half step.
  const snap = n => roundHalfAway(Math.round(n * 1e7) / 1e7);
  // Whole offsets for layer, starting at the right and moving clockwise.
  function orbit(rx = 1, ry = rx, cycles = 1, offset = 0) {
    number(rx, 'orbit.rx', 0, 16384);
    number(ry, 'orbit.ry', 0, 16384);
    const a = angle(cycles, offset, 'orbit');
    return [snap(rx * cosDeg(a)), snap(ry * sinDeg(a))];
  }
  function travel(distance) {
    integer(distance, 'travel.distance', -16384, 16384);
    return roundHalfAway(distance * elapsed / duration);
  }
  function step(x, y, distance, lift, offset = 0, stance = .5) {
    position(x); position(y);
    integer(lift, 'step.lift', 1, 16384);
    number(offset, 'step.offset', -1024, 1024);
    number(stance, 'step.stance', 0, 1);
    if (!stance || stance === 1) fail('step.stance', 'use a fraction strictly between 0 and 1');
    // Offsets such as 1/3 and 1 + 1/3 must land on the same side of a
    // contact. The tolerance is below one millisecond even on the longest clip.
    const shift = travel(distance), start = offset - Math.floor(offset);
    const time = elapsed / duration + start, lap = time >= 1 - 1e-12 ? 1 : 0;
    // Centre the stance under x. Advance to the next print with
    // zero horizontal speed at both contacts. Only the grounded foot touches y.
    const plant = snap(distance * (stance / 2 - start)) + lap * distance;
    const airborne = time - lap - stance;
    if (airborne <= 1e-12) return [x + plant - shift, y];
    const u = airborne / (1 - stance);
    // A run spends part of each half-cycle airborne. Delay the passing pose
    // to keep the feet apart through flight, lifting the heel a little earlier.
    const flight = Math.max(0, .5 - stance);
    const v = Math.max(0, Math.min(1, (u - flight / 2) / (1 - flight)));
    const advance = snap(distance * v * v * (3 - 2 * v));
    const peak = .5 - .4 * flight, rise = Math.min(u / peak, (1 - u) / (1 - peak));
    return [x + plant + advance - shift, y - Math.max(1, snap(lift * rise * (2 - rise)))];
  }
  return { tween, wave, orbit, travel, step };
}

function canvas(width, height, pad, elapsed = 0, duration = 1, starts = [0]) {
  let data = new Uint8ClampedArray(width * height * 4), left = pad, top = pad;
  const palette = new Map(), color = c => palette.get(c) ?? solid.get(c) ?? optionColor(c);
  const at = (x, y) => (y * width + x) * 4;
  const inside = (x, y) => x >= 0 && x < width && y >= 0 && y < height;
  // Single-character stamp keys in order, or an object when the names should read as words.
  function ink(colors, swatches) {
    if (typeof colors === 'string') {
      const text = typeof swatches === 'string' ? swatches.trim() : '';
      const name = text.toLowerCase(), named = Object.hasOwn(INKS, name);
      const keys = named ? colors.replaceAll('.', '') : colors;
      if (!keys || /[.\s]/.test(keys) || new Set(keys).size !== keys.length) fail('ink', 'use different one-character keys without spaces or dots');
      if (named && colors.length > 7) fail('ink', `${name} takes one to seven slots`);
      const row = (named ? INKS[name] : text).split(/\s+/);
      if (!named && (!text || colors.length !== row.length)) fail('ink', `expected ${colors.length} hex colours separated by spaces, one per key in "${colors}", or a palette like gold`);
      colors = Object.fromEntries(Array.from(colors, (key, i) =>
        [key, named ? row[SWATCHES[colors.length][i]] : row[i]]).filter(([key]) => key !== '.'));
    }
    if (!isObject(colors)) fail('ink', 'expected a map from names to hex colours or swatches');
    for (const [key, value] of Object.entries(colors)) palette.set(key, solid.get(value) ?? optionColor(value, {}, 'ink.' + key));
  }
  // One inclusive rectangle per isolated group. Erasing may leave the bounds too large but never
  // too small. All writes that can add a pixel to a group go through touch, except direct data access.
  let bounds;
  function touch(x, y) {
    if (bounds) {
      bounds.x0 = Math.min(bounds.x0, x); bounds.y0 = Math.min(bounds.y0, y);
      bounds.x1 = Math.max(bounds.x1, x); bounds.y1 = Math.max(bounds.y1, y);
    }
  }
  function put(x, y, rgba, strength = 1) {
    touch(x, y);
    const i = at(x, y);
    if (strength === 1 && rgba[3] === 255) {
      data[i] = rgba[0]; data[i + 1] = rgba[1]; data[i + 2] = rgba[2]; data[i + 3] = 255;
    } else blend(data, i, rgba, strength);
  }
  // A solid pixel, or any pixel against clear, is a copy. Avoid a four-byte view per sample.
  function over(x, y, src, j) {
    touch(x, y);
    const i = at(x, y);
    if (!data[i + 3] || src[j + 3] === 255) {
      data[i] = src[j]; data[i + 1] = src[j + 1]; data[i + 2] = src[j + 2]; data[i + 3] = src[j + 3];
    } else blend(data, i, src.subarray(j, j + 4));
  }
  function paint(x, y, rgba, strength = 1) {
    x += left; y += top;
    if (inside(x, y)) put(x, y, rgba, strength);
  }
  function dot(c, x, y, ...more) {
    if (more.length % 2) fail('dot', 'expected x,y pairs');
    x = coord(x); y = coord(y);
    const rgba = color(c);
    // Validate the entire mark before painting, including points outside the crop.
    for (let i = 0; i < more.length; i++) more[i] = coord(more[i]);
    paint(x, y, rgba);
    for (let i = 0; i < more.length; i += 2) paint(more[i], more[i + 1], rgba);
  }
  // Paste straight RGBA at native size. Stamps share a group's coordinates, masks and
  // contours. Read a stable snapshot if a script is copying pixels within this canvas.
  function paste(x, y, { width: w, height: h, data: src }, mark) {
    integer(w, 'stamp.width', 1, STILL_SIDE);
    integer(h, 'stamp.height', 1, STILL_SIDE);
    if (!(src instanceof Uint8Array || src instanceof Uint8ClampedArray) || src.length !== w * h * 4) {
      fail('stamp.data', 'expected four RGBA bytes per pixel');
    }
    x += left; y += top;
    if (src.buffer === data.buffer) src = new Uint8ClampedArray(src);
    for (let j = Math.max(-y, 0); j < Math.min(h, height - y); j++) {
      for (let i = Math.max(-x, 0); i < Math.min(w, width - x); i++) {
        const k = (j * w + i) * 4;
        if (src[k + 3]) {
          over(x + i, y + j, src, k);
          mark(x + i, y + j);
        }
      }
    }
  }
  function stamp(x, y, rows) {
    x = coord(x); y = coord(y);
    // Measure the stamp as it lands, before a mask, outline or later paint.
    // Keep a prop attached to its subject even inside a translated layer.
    let x0 = width, y0 = height, x1 = -1, y1 = -1;
    function mark(u, v) {
      if (u < pad || v < pad || u >= width - pad || v >= height - pad) return;
      x0 = Math.min(x0, u); x1 = Math.max(x1, u);
      y0 = Math.min(y0, v); y1 = Math.max(y1, v);
    }
    if (isObject(rows)) paste(x, y, rows, mark);
    else {
      if (typeof rows === 'string') rows = rows.trim().split(/\s+/);
      if (!Array.isArray(rows) || rows.some(row => typeof row !== 'string')) fail('stamp', 'expected a string, a list of rows or an RGBA image');
      rows.forEach((row, j) => {
        for (let i = 0; i < row.length; i++) if (row[i] !== '.' && row[i] !== ' ') {
          const rgba = color(row[i]);
          paint(x + i, y + j, rgba);
          if (rgba[3]) mark(x + i + left, y + j + top);
        }
      });
    }
    if (x1 < 0) return null;
    return {
      left: x0 - left, top: y0 - top, right: x1 - left, bottom: y1 - top,
      cx: (x0 + x1) / 2 - left, cy: (y0 + y1) / 2 - top
    };
  }

  // One solid, three tones or a named metal. A named ink such as 'red' stays
  // solid even if 'r', 'e' and 'd' are also keys. Three bare characters are never literal hex.
  function shades(c, named = ramps) {
    if (typeof c === 'string' && c.length === 3 && !palette.has(c)) {
      const keys = c.split('');
      if (keys.every(key => palette.has(key))) c = keys;
    }
    if (named.has(c) && !palette.has(c)) return named.get(c);
    if (!Array.isArray(c)) return [color(c)];
    if (c.length !== 3) fail('shade', 'expected [shadow, midtone, light]');
    return Array.from(c, color);
  }
  // For solid, unmasked rows use the same native byte order to read and write RGBA.
  // Each canvas or isolated group owns the entire buffer, starting at byte zero.
  function flat(rgba, rows) {
    const color = new Uint32Array(Uint8ClampedArray.from(rgba).buffer)[0];
    const pixels = new Uint32Array(data.buffer);
    for (const [y, x0, x1] of rows) {
      const row = y + top, lo = Math.max(x0 + left, 0), hi = Math.min(x1 + left, width - 1);
      if (row < 0 || row >= height || lo > hi) continue;
      touch(lo, row); touch(hi, row);
      pixels.fill(color, row * width + lo, row * width + hi + 1);
    }
  }
  // Measure the full shape, including off-canvas rows. Spans come in top to bottom order.
  // Boxes and ovals can give the full vertical span directly, even for a narrow crop.
  function fill(c, rows, column, keep) {
    const tones = shades(c), ramp = tones.length > 1;
    if (!ramp && !keep && tones[0][3] === 255) return flat(tones[0], rows);
    const columns = new Map();
    if (ramp && !column) for (const [y, x0, x1] of rows) {
      for (let x = Math.max(x0, -left); x <= Math.min(x1, width - 1 - left); x++) {
        const col = columns.get(x);
        if (col) col[1] = y; else columns.set(x, [y, y]);
      }
    }
    for (const [y, x0, x1] of rows) {
      if (y + top < 0 || y + top >= height) continue;
      for (let x = Math.max(x0, -left); x <= Math.min(x1, width - 1 - left); x++) {
        if (keep && !keep(x, y)) continue;
        if (!ramp) { paint(x, y, tones[0]); continue; }
        let span = columns.get(x);
        if (!span) columns.set(x, span = column(x));
        const [y0, y1] = span, u = (x - x0 + .5) / (x1 - x0 + 1), v = (y - y0 + .5) / (y1 - y0 + 1);
        const depth = u * .42 + v * .58;
        paint(x, y, faceTone(tones, depth));
      }
    }
  }
  function box(c, x, y, w, h, radius = 0) {
    x = coord(x); y = coord(y); w = coord(w); h = coord(h);
    if (w < 0 || h < 0) fail('box', 'expected nonnegative width and height');
    const limit = Math.max(0, Math.floor((Math.min(w, h) - 1) / 2));
    const r = Math.min(limit, Math.round(number(radius, 'box.radius', 0, 16384)));
    const rows = [], span = [y, y + h - 1], end = x + w - 1;
    const first = Math.max(y, -top), last = Math.min(span[1], height - 1 - top);
    if (!r) {
      for (let v = first; v <= last; v++) rows.push([v, x, end]);
      return fill(c, rows, () => span);
    }
    // At one pixel the usual disk covers its entire 3×3 square. Cut just
    // the corners. Keep at least one pixel between opposite arcs.
    const reach = ellipseExtent(r, r);
    const inset = d => d >= r ? 0 : r === 1 ? 1 : r - reach(r - d);
    for (let v = first; v <= last; v++) {
      const dx = inset(Math.min(v - y, span[1] - v));
      rows.push([v, x + dx, end - dx]);
    }
    fill(c, rows, u => {
      const dy = inset(Math.min(u - x, end - u));
      return [y + dy, span[1] - dy];
    });
  }
  // Horizontal reach at a row relative to the centre. The row past the tip has no pixels.
  function ellipseExtent(rx, ry) {
    return i => Math.abs(i) > ry ? -1 : Math.floor((rx + .5) * Math.sqrt(1 - i * i / ((ry + .5) * (ry + .5))));
  }
  // Light through glass brightens the lower edge. Keep the reflection towards the top
  // left and preserve a dark rim, even on a closed eye. Choose one colour per pixel so
  // a translucent lens and its glint each blend once.
  function glass(c, x, y, rx, ry, pupil) {
    x = coord(x); y = coord(y); rx = coord(rx); ry = coord(ry);
    if (rx < 0 || ry < 0) fail(pupil ? 'eye' : 'orb', 'expected nonnegative radii');
    const tones = shades(c, paints);
    const [dark, low, mid, high, light] = tones.length === 7 ? [tones[0], tones[2], tones[4], tones[5], tones[6]]
      : tones.length === 3 ? [tones[0], tones[0], tones[1], tones[1], tones[2]]
      : [tones[0], tones[0], tones[0], tones[0], [255, 255, 255, tones[0][3]]];
    const gx = Math.floor((rx + 1) * .38), gy = Math.floor((ry + 1) * .45);
    const glint = Math.floor((Math.min(rx, ry) + 1) * .2) + .25;
    const extent = ellipseExtent(rx, ry);
    for (let j = Math.max(-ry, -top - y); j <= Math.min(ry, height - 1 - top - y); j++) {
      const dx = extent(j), inner = Math.min(dx - 1, extent(Math.abs(j) + 1));
      for (let i = Math.max(-dx, -x - left); i <= Math.min(dx, width - 1 - left - x); i++) {
        const u = i / (rx + .5), v = j / (ry + .5);
        const g = (i + gx) * (i + gx) + (j + gy) * (j + gy);
        const d = v + .58 * u * u + .14 * u;
        let tone = d < -.03 ? low : d > .49 ? high : mid;
        if (pupil && u * u + (v + .12) * (v + .12) * .82 <= .27) tone = dark;
        if (g <= glint * glint && (i !== 0 || j !== 0)) tone = light;
        if (Math.abs(i) > inner) tone = dark;
        paint(x + i, y + j, tone);
      }
    }
  }
  function eye(c, x, y, rx = 1, ry = rx + 1) { glass(c, x, y, rx, ry, true); }
  function orb(c, x, y, rx, ry = rx) { glass(c, x, y, rx, ry, false); }
  function ellipse(c, x, y, rx, ry, keep) {
    if (rx < 0 || ry < 0) fail('oval', 'expected nonnegative radii');
    const rows = [];
    const extent = ellipseExtent(rx, ry);
    for (let i = Math.max(-ry, -top - y); i <= Math.min(ry, height - 1 - top - y); i++) {
      const dx = extent(i);
      rows.push([y + i, x - dx, x + dx]);
    }
    // Find the last row reaching this column with the very same rounding as the painted outline.
    fill(c, rows, u => {
      const dx = Math.abs(x - u);
      let lo = 0, hi = ry + 1;
      while (hi - lo > 1) {
        const mid = (hi + lo) >> 1;
        if (extent(mid) >= dx) lo = mid; else hi = mid;
      }
      return [y - lo, y + lo];
    }, keep);
  }
  // Scan the longer screen axis. Where a narrow end fits between two pixels, pick its
  // nearest pixel. The centre moves at most one step between slices, keeping tips joined.
  function oval(c, x, y, rx, ry = rx, angle = 0) {
    x = coord(x); y = coord(y); rx = coord(rx); ry = coord(ry);
    let turn = degrees(angle) % 180;
    if (turn < 0) turn += 180;
    if (turn >= 90) { [rx, ry] = [ry, rx]; turn -= 90; }
    if (!turn || rx === ry) return ellipse(c, x, y, rx, ry);
    if (rx < 0 || ry < 0) fail('oval', 'expected nonnegative radii');
    const tones = shades(c), s = sinDeg(turn), t = cosDeg(turn);
    const a = (rx + .5) * (rx + .5), b = (ry + .5) * (ry + .5);
    const xx = a * t * t + b * s * s, xy = (a - b) * s * t, yy = b * t * t + a * s * s;
    const across = xx > yy, major = Math.max(xx, yy), reach = Math.floor(Math.sqrt(major));
    const x0 = -left - x, y0 = -top - y, x1 = x0 + width - 1, y1 = y0 + height - 1;
    const start = Math.max(-reach, across ? x0 : y0), end = Math.min(reach, across ? x1 : y1);
    for (let i = start; i <= end; i++) {
      const centre = xy * i / major, half = Math.sqrt(a * b * Math.max(0, major - i * i)) / major;
      let lo = Math.ceil(centre - half), hi = Math.floor(centre + half);
      if (lo > hi) lo = hi = Math.sign(centre) * Math.round(Math.abs(centre));
      lo = Math.max(lo, across ? y0 : x0);
      hi = Math.min(hi, across ? y1 : x1);
      for (let j = lo; j <= hi; j++) {
        const dx = across ? i : j, dy = across ? j : i;
        if (tones.length === 1) { paint(x + dx, y + dy, tones[0]); continue; }
        // Undo the stretch before measuring light from the top left. Screen-aligned
        // shading alone loses the reflection on a narrow shape pointing down and right.
        const u = rx ? (t * dx + s * dy) / (rx + .5) : 0, v = ry ? (t * dy - s * dx) / (ry + .5) : 0;
        const nx = t * u - s * v, ny = s * u + t * v;
        const depth = .5 + .21 * chord(nx, ny) + .29 * chord(ny, nx);
        paint(x + dx, y + dy, faceTone(tones, depth));
      }
    }
  }
  const degrees = n => number(n, 'angle', -3600000, 3600000);
  function polar(x, y, r, angle) {
    number(x, 'polar.x', -16384, 16384); number(y, 'polar.y', -16384, 16384);
    number(r, 'polar.radius', -16384, 16384); degrees(angle);
    return [x + r * cosDeg(angle), y + r * sinDeg(angle)];
  }
  // A single local axis for all the marks on a moving part. Keep fractional offsets
  // until each brush uses them. On a 45° diagonal both components must be identical
  // in magnitude, or a point on a half-pixel pivot can wobble by a pixel. Likewise
  // the short side at 30° must be exactly half the length.
  function component(angle) {
    const value = sinDeg(angle);
    if (angle % 90 === 0) return value;
    if (angle % 45 === 0) return value < 0 ? -Math.sqrt(.5) : Math.sqrt(.5);
    if (angle % 30 === 0 && angle % 60 !== 0) return value < 0 ? -.5 : .5;
    return value;
  }
  function rotation(x, y, angle, local) {
    const name = local ? 'turn' : 'rotate';
    number(x, name + '.x', -16384, 16384); number(y, name + '.y', -16384, 16384);
    const a = degrees(angle) % 360, c = component(a + 90), s = component(a);
    const ox = local ? 0 : x, oy = local ? 0 : y;
    return (...xy) => {
      if (local && xy.length === 1) xy.push(0);
      if (!xy.length || xy.length % 2) fail(name, local ? 'expected a distance or one or more x,y pairs' : 'expected one or more x,y pairs');
      for (let i = 0; i < xy.length; i += 2) {
        const u = position(xy[i]) - ox, v = position(xy[i + 1]) - oy;
        if (!local && !a) continue;
        xy[i] = x + (c * u - s * v);
        xy[i + 1] = y + (s * u + c * v);
      }
      return xy;
    };
  }
  function turn(x, y, angle) { return rotation(x, y, angle, true); }
  function rotate(x, y, angle) { return rotation(x, y, angle, false); }
  // One polygon for all rays, including thin glints with zero inner radius. Match
  // each covered pixel to a tip, light that facet and lift the centre of the star.
  function star(c, x, y, r, tips = 5, inner, angle = -90) {
    x = coord(x); y = coord(y);
    number(r, 'star.radius', 0, 16384);
    integer(tips, 'star.tips', 3, 32);
    if (inner === undefined) inner = r * (tips === 4 ? .25 : .45);
    number(inner, 'star.inner', 0, r);
    const tones = shades(c), step = 360 / tips, start = degrees(angle) % 360;
    const points = [], rays = [];
    for (let i = 0; i < 2 * tips; i++) {
      const a = start + i * step / 2, u = cosDeg(a), v = sinDeg(a);
      const d = (i % 2 ? inner : r) * (1 + 1e-10);
      if (i % 2 === 0) rays.push([u, v]);
      // Resolve exact half-pixel projections the same way on opposite rays.
      points.push([d * u, d * v]);
    }
    // In a tip's coordinates the two edge normals are (rise, ±run).
    const rise = inner * sinDeg(step / 2), run = r - inner * cosDeg(step / 2);
    const length = Math.sqrt(rise * rise + run * run);
    function tone(dx, dy) {
      if (tones.length === 1) return tones[0];
      if (!dx && !dy) return tones.at(-1);
      const k = Math.floor((atan2Deg(dy, dx) - start + 360) / step + .5 + 1e-10) % tips;
      const [u, v] = rays[k], along = dx * u + dy * v, across = dy * u - dx * v;
      const side = across < -1e-10 ? -run : run;
      const light = (-.47 * (rise * u - side * v) - .88 * (rise * v + side * u)) / length;
      const depth = along + (rise ? Math.abs(across) * run / rise : 0);
      const value = .61 * light + .78 * Math.max(0, 1 - depth / r) - .12;
      return tones.length === 7 ? tones[value > .82 ? 6 : value > .47 ? 5 : value > 0 ? 4 : value > -.66 ? 3 : 2]
        : tones[value > .47 ? 2 : value > -.25 ? 1 : 0];
    }
    const x0 = -x - left, x1 = x0 + width - 1, y0 = -y - top, y1 = y0 + height - 1;
    function span(at, lo, hi, vertical = false) {
      if (at < (vertical ? x0 : y0) || at > (vertical ? x1 : y1)) return;
      const end = Math.min(hi, vertical ? y1 : x1);
      for (let i = Math.max(lo, vertical ? y0 : x0); i <= end; i++) {
        const dx = vertical ? at : i, dy = vertical ? i : at;
        paint(x + dx, y + dy, tone(dx, dy));
      }
    }
    // Reuse the same pixel staircase on opposite tips and quarter turns.
    // Each axis belongs to just one sector. Paint the centre exactly once.
    polygonSpans(points, true, () => {}, (dy, lo, hi) => {
      if (tips % 2) return span(dy, lo, hi);
      if (dy > 0) return;
      if (tips % 4 === 0) {
        if (!dy) {
          if (lo <= 0 && hi >= 0) span(0, 0, 0);
          return;
        }
        lo = Math.max(0, lo);
        span(-dy, lo, hi, true);
        span(dy, -hi, -lo, true);
      }
      if (!dy) lo = Math.max(0, lo);
      span(dy, lo, hi);
      span(-dy, -hi, dy ? -lo : Math.min(-1, -lo));
    });
  }
  function arc(c, x, y, radius, w = 1, from = 0, to = 360) {
    x = coord(x); y = coord(y);
    const r = Math.round(number(radius, 'arc.radius', 0, 16384));
    integer(w, 'arc.width', 1, 16385);
    const turn = degrees(to) - degrees(from), full = Math.abs(turn) >= 360;
    const ax = cosDeg(from), ay = sinDeg(from), bx = cosDeg(to), by = sinDeg(to);
    const wide = (turn < 0 ? turn + 360 : turn) > 180;
    const outer = (r + .5) * (r + .5);
    // Shrink the disk by w horizontal/vertical steps. The farthest point at that distance
    // lies on the longer axis. A one-pixel rim has no doubled corners at diagonal steps.
    // Test a clockwise sweep by its two boundary rays, including pixels on either ray.
    ellipse(c, x, y, r, r, (u, v) => {
      const dx = u - x, dy = v - y;
      if (dx * dx + dy * dy + w * (2 * Math.max(Math.abs(dx), Math.abs(dy)) + w) <= outer) return false;
      if (full) return true;
      if (!turn) return false;
      const after = ax * dy - ay * dx >= -1e-9, before = by * dx - bx * dy >= -1e-9;
      return wide ? after || before : after && before;
    });
  }
  function poly(c, ...xy) {
    if (xy.length < 6 || xy.length % 2) fail('poly', 'expected three or more x,y pairs');
    const points = [], rows = [];
    for (let i = 0; i < xy.length; i += 2) points.push([coord(xy[i]), coord(xy[i + 1])]);
    polygonSpans(points, true, () => {}, (y, a, b) => rows.push([y, a, b]));
    fill(c, rows);
  }
  function line(c, w, ...xy) {
    if (xy.length < 4 || xy.length % 2) fail('line', 'expected two or more x,y pairs');
    stroke(c, w, xy.map(coord), false);
  }
  function curve(c, w, ...xy) {
    if (xy.length !== 6 && xy.length !== 8) fail('curve', 'expected a start, one or two controls and an end as x,y pairs');
    stroke(c, w, xy.map(position), true);
  }
  // Sweep a round nib. Overlapping marks of the same stroke take alpha only once.
  function stroke(c, w, xy, curved) {
    const widths = Array.isArray(w) ? [...w] : [w], field = curved ? 'curve.width' : 'line.width';
    if (Array.isArray(w) && widths.length * 2 !== xy.length && !(curved && widths.length === 2)) {
      fail(field, curved ? 'give start and end widths or one per x,y pair' : 'give one width per x,y pair');
    }
    for (const size of widths) integer(size, field, 1, CANVAS_SIDE);
    const tones = shades(c), rgba = tones[0], ramp = tones.length > 1;
    const seen = !ramp && rgba[3] < 255 ? new Set() : null;
    // A shaded stroke is the union of round brush marks. Keep the deepest point at each pixel,
    // with one extra pixel for the lighting across a crop. A flat opaque line needs no mask.
    let x0 = 0, y0 = 0, pitch = width, tall = height;
    if (ramp) {
      // Only allocate and light the rectangle this stroke can cover, even on a large sheet.
      const radius = Math.floor(widths.reduce((a, b) => Math.max(a, b)) / 2);
      let x1 = 0, y1 = 0;
      x0 = width; y0 = height;
      for (let i = 0; i < xy.length; i += 2) {
        const x = Math.round(xy[i]) + left, y = Math.round(xy[i + 1]) + top;
        x0 = Math.min(x0, x - radius); x1 = Math.max(x1, x + radius + 1);
        y0 = Math.min(y0, y - radius); y1 = Math.max(y1, y + radius + 1);
      }
      x0 = Math.max(0, x0) - 1; y0 = Math.max(0, y0) - 1;
      pitch = Math.min(width, x1) - x0 + 1; tall = Math.min(height, y1) - y0 + 1;
      if (pitch <= 2 || tall <= 2) return;
    }
    const depth = ramp ? new Float32Array(pitch * tall) : null;
    function mark(x, y, w) {
      const r = (w - 1) / 2, offset = Math.floor(r);
      x += left - x0 - offset; y += top - y0 - offset;
      for (let j = Math.max(0, -y); j < Math.min(w, tall - y); j++) for (let i = Math.max(0, -x); i < Math.min(w, pitch - x); i++) {
        const dx = 2 * i - w + 1, dy = 2 * j - w + 1, z = w * w - dx * dx - dy * dy;
        if (z < 0) continue;
        const k = (y + j) * pitch + x + i;
        if (depth) { if (z > depth[k]) depth[k] = z; continue; }
        const pos = k * 4;
        if (seen?.has(pos)) continue;
        seen?.add(pos);
        put(x + i, y + j, rgba);
      }
    }
    if (curved) bezier(xy, widths, mark);
    else polyline(xy, widths, mark);
    if (depth) {
      const metal = tones.length === 7;
      // The height in half pixels. A weighted difference across the eight neighbours lights the
      // top left. Taking the slope after the whole stroke avoids seams at joints and tapers.
      for (let i = 0; i < depth.length; i++) if (depth[i]) depth[i] = Math.sqrt(depth[i]);
      for (let y = 1; y < tall - 1; y++) for (let x = 1; x < pitch - 1; x++) {
        const p = y * pitch + x;
        if (!depth[p]) continue;
        const slope = step => depth[p + step] - depth[p - step];
        // A stronger side light brings out thin vertical metal bars.
        const light = (metal ? 3 : 1) * slope(1) + 4 * slope(pitch) +
          3 * slope(pitch + 1) + (metal ? 1 : 2) * slope(pitch - 1);
        const tone = metal ? metalStroke(light) : light >= 16 ? 2 : light <= -12 ? 0 : 1;
        put(x + x0, y + y0, tones[tone]);
      }
    }
  }
  // A frame reuses its private group buffers. A caller can retain or mutate the pixels reached
  // through data at any later time, so a buffer it has seen must never go into the pool.
  const spare = [];
  function release({ src, x0, y0, x1, y1, exposed }) {
    if (exposed) return;
    for (let y = y0; y <= y1; y++) src.fill(0, at(x0, y), at(x1 + 1, y));
    spare.push(src);
  }
  // A group paints once in isolation. Even a failed or asynchronous callback must restore its parent.
  function isolate(dx, dy, draw, path) {
    const parent = bounds, dest = data;
    const group = { src: spare.pop() ?? new Uint8ClampedArray(data.length), exposed: false, x0: width, y0: height, x1: -1, y1: -1 };
    left += dx; top += dy; data = group.src; bounds = group;
    try {
      const result = draw();
      if (typeof result?.then === 'function') {
        // The caller gets the synchronous layer error even if the abandoned callback later rejects.
        Promise.resolve(result).catch(() => {});
        fail(path, 'draw the group synchronously');
      }
    } finally { data = dest; bounds = parent; left -= dx; top -= dy; }
    return group;
  }
  // Composite a group once against the existing paint. Clip keeps destination alpha
  // (source atop), and cut takes away the coverage of the drawn mask (destination out).
  function mask(draw, erase) {
    const group = isolate(0, 0, draw, erase ? 'cut' : 'clip');
    const { src, x0, y0, x1, y1 } = group;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const i = at(x, y), a = data[i + 3], coverage = src[i + 3];
      if (!a || !coverage) continue;
      if (erase) {
        data[i + 3] = Math.round(a * (255 - coverage) / 255);
        if (!data[i + 3]) data.fill(0, i, i + 3);
      } else {
        data[i + 3] = 255;
        blend(data, i, src.subarray(i, i + 4));
        data[i + 3] = a;
      }
    }
    release(group);
  }
  // Reflect the left half of the finished group across x. This mirrors stamps, contours and even-width
  // strokes exactly. A half-integer axis runs between columns. A pixel on the axis blends just once.
  function mirror(x, draw) {
    const twice = Math.round(number(x, 'mirror.x', -16384, 16384) * 2) + 2 * left;
    const group = isolate(0, 0, draw, 'mirror');
    const { src, x0, y0, x1, y1 } = group;
    const last = Math.min(x1, Math.floor(twice / 2));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= last; x++) {
      const j = at(x, y);
      if (!src[j + 3]) continue;
      const other = twice - x;
      over(x, y, src, j);
      if (other !== x && other < width) over(other, y, src, j);
    }
    release(group);
  }
  // Two outside bands. Light the first from the slope of the binary mask,
  // including diagonal neighbours, and draw a dark line around it.
  function rim(c, draw) {
    const ramp = shades(c, paints);
    if (ramp.length < 3) fail('rim', 'use a palette name or three shades');
    outline(0, 0, [ramp[1], ramp[0]], draw, { ramp });
  }
  function rimColor(src, x, y, ramp) {
    const hit = (u, v) => inside(u, v) && src[at(u, v) + 3] ? 1 : 0;
    const slope = (u, v) => hit(x + u, y + v) - hit(x - u, y - v);
    const light = 4 * slope(0, 1) + 3 * slope(1, 0) + 3 * slope(1, 1) + slope(-1, 1);
    if (ramp.length === 3) return ramp[light >= 6 ? 2 : light >= -6 ? 1 : 0];
    return ramp[light >= 9 ? 6 : light >= 7 ? 5 : light >= 2 ? 4 : light >= -6 ? 3 : 2];
  }
  function layer(dx, dy, edge, draw) {
    if (arguments.length === 2 && typeof dy === 'function') return layer(0, 0, dx, dy);
    const bands = edge == null ? [] : Array.isArray(edge) ? edge : [edge];
    if (bands.length > 255) fail('layer', 'at most 255 contour bands');
    outline(dx, dy, Array.from(bands, color), draw);
  }
  function seal(c, draw) {
    if (typeof draw !== 'function') fail('seal', 'expected a drawing function');
    outline(0, 0, [color(c)], draw, { sealed: true });
  }
  // Walk the transparent pixels reachable from the boundary in four directions.
  // The distance map is private and finished, so zero also serves as a visited mark.
  // Never consult the destination. A background or a neighbouring group cannot seal a gap.
  function fillPockets(dist, pitch, x0, y0, rgba) {
    const size = dist.length, queue = new Uint32Array(size);
    let end = 0;
    function visit(k) {
      if (dist[k] > 1) { dist[k] = 0; queue[end++] = k; }
    }
    for (let x = 0; x < pitch; x++) { visit(x); visit(size - pitch + x); }
    for (let i = 0; i < size; i += pitch) { visit(i); visit(i + pitch - 1); }
    for (let j = 0; j < end; j++) {
      const k = queue[j], x = k % pitch;
      if (x) visit(k - 1);
      if (x + 1 < pitch) visit(k + 1);
      if (k >= pitch) visit(k - pitch);
      if (k + pitch < size) visit(k + pitch);
    }
    for (let k = 0; k < size; k++) {
      if (dist[k] > 1) put(x0 + k % pitch, y0 + Math.floor(k / pitch), rgba);
    }
  }
  function outline(dx, dy, tones, draw, { ramp, sealed } = {}) {
    const group = isolate(coord(dx), coord(dy), draw, sealed ? 'seal' : ramp ? 'rim' : 'layer');
    if (group.x1 < 0) return release(group);
    const { src } = group, reach = tones.length;
    const x0 = Math.max(0, group.x0 - reach), x1 = Math.min(width - 1, group.x1 + reach);
    const y0 = Math.max(0, group.y0 - reach), y1 = Math.min(height - 1, group.y1 + reach);
    // Distance in horizontal and vertical steps from the union. The second sweep also composites.
    const pitch = x1 - x0 + 1, far = reach + 1;
    const dist = reach ? new Uint16Array(pitch * (y1 - y0 + 1)) : null;
    if (dist) {
      let k = 0;
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++, k++) {
        if (!src[at(x, y) + 3]) dist[k] = Math.min(far, x > x0 ? dist[k - 1] + 1 : far, y > y0 ? dist[k - pitch] + 1 : far);
      }
    }
    for (let y = y1; y >= y0; y--) for (let x = x1; x >= x0; x--) {
      const i = at(x, y);
      if (src[i + 3]) over(x, y, src, i);
      else if (dist) {
        const k = (y - y0) * pitch + x - x0;
        const d = Math.min(dist[k], x < x1 ? dist[k + 1] + 1 : far, y < y1 ? dist[k + pitch] + 1 : far);
        dist[k] = d;
        if (d <= reach) put(x, y, ramp && d === 1 ? rimColor(src, x, y, ramp) : tones[d - 1]);
      }
    }
    if (sealed) fillPockets(dist, pitch, x0, y0, tones[0]);
    release(group);
  }
  function glow(c, x, y, radius, strength = .6) {
    x = coord(x); y = coord(y);
    number(radius, 'glow.radius', 1, 4096);
    number(strength, 'glow.strength', 0, 1);
    const light = color(c), r = Math.ceil(radius);
    for (let j = Math.max(-r, -top - y); j <= Math.min(r, height - 1 - top - y); j++) {
      for (let i = Math.max(-r, -left - x); i <= Math.min(r, width - 1 - left - x); i++) {
        const d = Math.sqrt(i * i + j * j) / radius;
        if (d < 1) paint(x + i, y + j, light, Math.round((1 - d) * strength * 16) / 16);
      }
    }
  }
  return {
    ink, dot, stamp, box, oval, eye, orb, arc, star, polar, turn, rotate, poly, line, curve, layer, rim, seal, mirror, glow,
    ...motion(elapsed, duration, starts),
    clip: draw => mask(draw, false), cut: draw => mask(draw, true),
    get data() {
      if (bounds) {
        bounds.x0 = bounds.y0 = 0; bounds.x1 = width - 1; bounds.y1 = height - 1;
        bounds.exposed = true;
      }
      return data;
    }
  };
}

export function printNotes(result) {
  for (const note of result.notes) console.log(note);
  return result;
}

// Script entry point. Require the path of an actual file in every mode. Try a
// common placement before adjusting poses. Report every adjustment.
// Keep all encoders, limits, checks and file publication in the named functions.
async function draw(file, width, height, ...args) {
  const extension = typeof file === 'string' ? path.extname(file).toLowerCase() : '';
  const png = extension === '.png', animated = extension === '.gif' || extension === '.apng';
  if (!png && !animated && !(extension === '.json' && file.endsWith('.atlas.json'))) {
    fail('file', 'use a .png, .gif, .apng or .atlas.json output path');
  }
  const timing = png ? undefined : args.shift();
  const [paint, options = {}] = args;
  if (typeof paint !== 'function' || args.length > 2) fail('draw', png
    ? 'expected a drawing function and optional settings after the size'
    : 'expected timing, a drawing function and optional settings after the size');
  if (!isObject(options)) fail('options', 'expected an object');
  const settings = { ...options };
  if (settings.margin === undefined && settings.fit === undefined && settings.contain === undefined) {
    settings.contain = [width, height].some(n => n === 1 || n === 2) ? 0 : 1;
  }
  if (png) return printNotes(await still(file, width, height, paint, settings));
  if (settings.distinct === undefined) settings.distinct = true;
  if (animated) {
    const write = extension === '.apng' ? apng : gif;
    return printNotes(await write(file, width, height, timing, paint, settings));
  }
  return printNotes(await sheet(path.dirname(file), path.basename(file, '.atlas.json'), width, height, timing, paint, settings));
}

export { draw as default };

// A single native PNG, with the same brushes and optional margin as a sprite. No atlas or game files.
export async function still(file, width, height, draw, options = {}) {
  if (typeof file !== 'string' || !/\.png$/i.test(file)) fail('file', 'expected a PNG path ending in .png');
  integer(width, 'width', 1, STILL_SIDE);
  integer(height, 'height', 1, STILL_SIDE);
  const problem = frameTotalProblem(1, width, height);
  if (problem) fail('size', problem);
  fields(options, ['margin', 'fit', 'contain'], 'options');
  const plan = framing(width, height, options), { pad } = plan;
  const p = canvas(width + 2 * pad, height + 2 * pad, pad);
  await draw(p);
  const image = { data: p.data };
  const note = pad && frameTogether([image], width, height, plan);
  // Compare two lossless encodings for sprites. Larger stills pay for just one compression.
  const encode = frameFits(width, height) ? compactPNG : encodePNG;
  await writeFileGroup([{ file, data: encode(image.data, width, height) }], false);
  return { file, width, height, notes: note ? [note] : [] };
}

function repeatedPoses(clips) {
  const pairs = [];
  let count = 0;
  for (const [key, { frames }] of Object.entries(clips)) {
    if (frames.length < 2) continue;
    const kind = frameKind(frames);
    for (let i = 0; i < frames.length; i++) {
      const first = kind(i);
      if (first === i) continue;
      count++;
      if (pairs.length < 3) pairs.push(`${key}[${i}] = [${first}]`);
    }
  }
  if (count > pairs.length) pairs.push(`and ${count - pairs.length} more`);
  if (count) return `Repeated poses in ${pairs.join(', ')}. Check for unintended holds.`;
}

// Draw the timeline just once. Only a full sprite bundle can include a review image.
async function drawClips(width, height, timing, draw, options, format) {
  integer(width, 'width', 1, CANVAS_SIDE);
  integer(height, 'height', 1, CANVAS_SIDE);
  const allowed = ['margin', 'fit', 'contain', 'distinct'];
  if (format !== 'apng') allowed.push('scale', 'background', 'dither');
  if (format === 'sprite') allowed.push('look');
  fields(options, allowed, 'options');
  const { margin, fit, contain, distinct, ...pack } = options;
  if (distinct !== undefined) boolean(distinct, 'distinct');
  const plan = framing(width, height, { margin, fit, contain }), { pad } = plan;
  const { checkDither, timed } = await import('./pack-clip.js');
  checkDither(options);
  if (options.look !== undefined) boolean(options.look, 'look');
  if (options.scale !== undefined) integer(options.scale, 'scale', 1, 16);
  if (!isObject(timing) || !Object.keys(timing).length) fail('timing', 'expected a named still or animation with its frame times');
  let count = 0;
  const animations = Object.fromEntries(Object.entries(timing).map(([key, spec]) => {
    portableName(key, 'animation');
    if (key.length > 60) fail('animation', 'leave room for the frame number by using at most 60 characters');
    const ms = isObject(spec) ? spec.ms : spec, n = Array.isArray(ms) ? ms.length : 1;
    count += n;
    if (!n || count > 256 || count * width * height > PNG_PIXELS) fail(key, 'expected 1 to 256 frames within one sheet');
    for (let i = 0; i < n; i++) integer(Array.isArray(ms) ? ms[i] : ms, key + '[' + i + ']', 1, 60000);
    return [key, { frames: new Array(n) }];
  }));
  const clips = timed(animations, { timing });
  for (const [key, { frames, ms, loop }] of Object.entries(clips)) {
    const starts = [0];
    for (let i = 0; i < frames.length; i++) starts.push(starts[i] + (Array.isArray(ms) ? ms[i] : ms));
    const duration = starts.at(-1);
    if (loop === false) starts.pop();
    for (let i = 0; i < frames.length; i++) {
      const p = canvas(width + 2 * pad, height + 2 * pad, pad, starts[i], duration, starts);
      await draw(p, i, key, starts[i]);
      frames[i] = { data: p.data, width, height };
      if (pad) frames[i].pose = [key, i];
    }
  }
  const notes = [
    pad && frameTogether(Object.values(clips).flatMap(clip => clip.frames), width, height, plan),
    distinct && repeatedPoses(clips)
  ].filter(Boolean);
  return { clips, pack: { ...pack, autoScale: 4 }, notes };
}

// A duration makes one still, a list gives each pose its time. The object form sets loop like pack.
export async function sprite(directory, name, width, height, timing, draw, options = {}) {
  portableName(name, 'name');
  const { clips, pack, notes: drawingNotes } = await drawClips(width, height, timing, draw, options, 'sprite');
  const { savePack } = await import('./pack.js');
  const result = await savePack(directory, name, clips, pack);
  result.notes ??= [];
  result.notes.unshift(...drawingNotes);
  return result;
}

// Just the native PNG frames, sheet, timed atlas and GIFs. Share sprite's drawing clock.
export async function sheet(directory, name, width, height, timing, draw, options = {}) {
  portableName(name, 'name');
  const { clips, pack, notes: drawingNotes } = await drawClips(width, height, timing, draw, options, 'sheet');
  const { saveSheet } = await import('./pack-sheet.js');
  const result = await saveSheet(directory, name, clips, pack);
  result.notes.unshift(...drawingNotes);
  return result;
}

// One animation always has an explicit duration per frame, including holds.
async function animate(format, width, height, timing, draw, options) {
  const { clips, pack, notes } = await drawClips(width, height, { [format]: timing }, draw, options, format);
  const { frames, ms, loop = true } = clips[format];
  const images = frames.map(({ data }, i) => ({ data, duration: Array.isArray(ms) ? ms[i] : ms }));
  return { images, loop, pack, notes };
}

export async function apng(file, width, height, timing, draw, options = {}) {
  if (typeof file !== 'string' || !/\.apng$/i.test(file)) fail('file', 'expected an APNG path ending in .apng');
  const { images, loop, notes } = await animate('apng', width, height, timing, draw, options);
  const duration = images.reduce((total, frame) => total + frame.duration, 0);
  await writeFileGroup([{ file, data: encodeAPNG(images, width, height, loop) }], false);
  return { file, width, height, frames: images.length, duration, loop, notes };
}

// A single GIF uses the packed playback rules and the rounded clock of the file that was written.
export async function gif(file, width, height, timing, draw, options = {}) {
  if (typeof file !== 'string' || !/\.gif$/i.test(file)) fail('file', 'expected a GIF path ending in .gif');
  const { images, loop, pack, notes: drawingNotes } = await animate('gif', width, height, timing, draw, options);
  const project = { width, height, frames: images, animations: { gif: { loop, frames: images.map((_, i) => i) } } };
  const { packedGIF } = await import('./pack-clip.js');
  const encoded = packedGIF(project, 'gif', pack);
  const { scale, duration, notes } = encoded;
  notes.unshift(...drawingNotes);
  await writeFileGroup([{ file, data: encoded.data }], false);
  return { file, width: encoded.width, height: encoded.height, scale, frames: images.length, duration, loop, notes };
}

export async function preset(name, options) {
  const { readPreset } = await import('./draw-preset.js');
  return readPreset(name, options);
}
