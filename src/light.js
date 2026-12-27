// Light that spreads from what shines, for effects whose fire, lava or arcs light what is around them. `spreadLight`
// floods light from the cells that shine through a grid of open and solid cells: it loses 1 / reach with every pixel
// of open air and 1 / depth with every pixel into or out of a solid. So the light takes the shape of the space it is
// in: it lights the faces of solids and leaves their insides dark, and what lies behind a solid is lit only round its
// corners, by a longer way, and so less. A light made this way is never a disc laid over a scene: where it shows and
// how far it gets come from what it meets. (The model is the one the game Tetherbore lights its tunnels with.)
// What must stay true: browser-compatible and the same on every engine (only + − × ÷; cells start in index order and
// their neighbours are visited in the order of STEP), and light is never raised by less than CLEAR, which is what ends
// the flood.
// The formats that have such a light (a fluid effect's `shine`, a particle effect's) share the rest of this file too:
// `readLight` reads how the light looks, `meanOfFive` turns what shines into each cell's power, `lightCodes` cuts a
// frame's light into the colours of what it falls on and `codeGrid` makes those a grid operation. What shines, and
// what is solid, each format says for itself.
import { fail, parseColor } from './core.js';
import { fields, number } from './authoring.js';
import { patternProblem, ditherThreshold, feathersOf, hash } from './craft.js';

const DIAGONAL = 1.41421356, KNIGHT = 2.23606798, CLEAR = 1 / 1024;
// The sixteen steps from a cell: [across, down, length, then the two cells the step passes between, as offsets]. With
// the knight's moves beside the straight and diagonal ones, light in the open falls off in a round, not an octagon.
const STEP = [
  [1, 0, 1, 0, 0, 0, 0], [-1, 0, 1, 0, 0, 0, 0], [0, 1, 1, 0, 0, 0, 0], [0, -1, 1, 0, 0, 0, 0],
  [1, 1, DIAGONAL, 1, 0, 0, 1], [-1, 1, DIAGONAL, -1, 0, 0, 1], [1, -1, DIAGONAL, 1, 0, 0, -1], [-1, -1, DIAGONAL, -1, 0, 0, -1],
  [1, 2, KNIGHT, 0, 1, 1, 1], [-1, 2, KNIGHT, 0, 1, -1, 1], [1, -2, KNIGHT, 0, -1, 1, -1], [-1, -2, KNIGHT, 0, -1, -1, -1],
  [2, 1, KNIGHT, 1, 0, 1, 1], [-2, 1, KNIGHT, -1, 0, -1, 1], [2, -1, KNIGHT, 1, 0, 1, -1], [-2, -1, KNIGHT, -1, 0, -1, -1]
];

// A flood's working memory for a width × height grid: made once and used for every frame of a run.
export function createLight(width, height) {
  const N = width * height;
  return { width, height, light: new Float64Array(N), queue: new Int32Array(N), queued: new Uint8Array(N) };
}

// The light that reaches every cell: `power` is how much each cell shines of itself (0 for one that doesn't; 1 is a
// full light), `solid` marks the cells that drink light, `reach` is how many pixels of open air a full light crosses
// before it is gone, and `depth` how many pixels into a solid it gets. Each cell takes the most light that reaches it
// by any way: its own, or a neighbour's less the step between them. A step that starts or ends in a solid costs the
// solid's rate. So does a diagonal step between two solid cells that touch at their corners, and a knight's move past
// a solid cell, so no light leaks through a wall one pixel thick. Returns `memory.light`, which the next call
// overwrites.
export function spreadLight(memory, power, solid, reach, depth) {
  const { width, height, light, queue, queued } = memory, N = width * height, air = 1 / reach, rock = 1 / depth;
  let head = 0, waiting = 0;
  light.fill(0);
  for (let c = 0; c < N; c++) if (power[c] > 0) { light[c] = power[c]; queue[waiting++] = c; queued[c] = 1; }
  while (waiting) {
    const c = queue[head];
    head = head + 1 === N ? 0 : head + 1; waiting--; queued[c] = 0;
    const here = light[c], x = c % width, y = (c - x) / width;
    for (let s = 0; s < 16; s++) {
      const step = STEP[s], nx = x + step[0], ny = y + step[1];
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      const j = ny * width + nx;
      let through = solid[c] || solid[j];
      if (!through && s > 3) {
        const a = solid[c + step[4] * width + step[3]], b = solid[c + step[6] * width + step[5]];
        through = s > 7 ? a || b : a && b;
      }
      const next = here - (through ? rock : air) * step[2];
      if (next <= light[j] + CLEAR) continue;
      light[j] = next;
      if (!queued[j]) { queue[head + waiting < N ? head + waiting : head + waiting - N] = j; waiting++; queued[j] = 1; }
    }
  }
  return light;
}

// The light on a floor, over what the flood left on the pixels `ground` marks. The flood takes the picture for one wall;
// a floor goes away from the viewer, so what glows above it lights a pool under itself, wide and shallow, and the higher
// it is the fainter: `row` is the canvas row it stands over (where the figures' feet are), a row of floor counts FLAT
// times its height as distance, and light is lost at 1 / reach a pixel. With no `row` the floor is seen from above, and
// a light lies round where it is drawn, a little flattened. What shines is gathered in blocks of BLOCK pixels.
// Each floor pixel takes the level of its dash, DASH pixels of one row a little brighter or darker than the next, so a
// pool ends in broken strokes along the ground and never in the line of an ellipse.
const BLOCK = 8, DASH = 5, FLAT = 2.6, ABOVE = 1.4;
export function floorLight(light, power, ground, width, height, { row, reach }) {
  const across = Math.ceil(width / BLOCK), best = new Map();
  for (let c = 0; c < power.length; c++) if (power[c] > 0) {
    const x = c % width, y = (c - x) / width, at = Math.floor(y / BLOCK) * across + Math.floor(x / BLOCK), known = best.get(at);
    if (!known || power[c] > known.power) best.set(at, { x, y, power: power[c] });
  }
  const sources = [...best.values()].map(({ x, y, power }) => { const up = row === null ? 0 : Math.max(0, row - y); return { x, y, up: up * up, power }; });
  for (let y = 0; y < height; y++) {
    const away = row === null ? 0 : (y - row) * FLAT, flat = away * away, shift = hash(y, 71) % DASH;
    for (let x0 = -shift; x0 < width; x0 += DASH) {
      let level = -1;
      for (let x = Math.max(0, x0); x < Math.min(width, x0 + DASH); x++) {
        const c = y * width + x;
        if (!ground[c]) continue;
        if (level < 0) {
          const middle = x0 + DASH / 2;
          level = 0;
          for (const s of sources) { const dx = middle - s.x, dy = row === null ? (y - s.y) * ABOVE : 0, now = s.power - Math.sqrt(dx * dx + dy * dy + s.up + flat) / reach; if (now > level) level = now; }
          if (level > 0) level = Math.max(0, level + (hash(x0, y, 72) / 4294967296 - 0.5) * 0.09);
        }
        light[c] = level;
      }
    }
  }
}

// The ground takes the light in more and finer steps than a figure does, and more of its hue: a pool of one flat tone is
// a spotlight's disc, and grey stone by a fire is brown. A step's colour is null where it would not show.
const POOL = [0.08, 0.2, 0.34, 0.5, 0.68];
export function floorColour(colour, light, band) {
  const share = (band + 1) / POOL.length, luma = lumaOf(colour), to = luma * (1 + 0.95 * share) + 10 * share * Math.min(1, luma / 40), glow = Math.max(1, lumaOf(light)), mix = 0.2 + 0.42 * share;
  const lit = [0, 1, 2].map(i => colour[i] * to / Math.max(1, luma) * (1 - mix) + light[i] * to / glow * mix), top = Math.max(255, ...lit);
  return lit.map(v => Math.min(255, Math.round(v * 255 / top / 4) * 4));
}
// The codes of a lit floor, one for each pixel `ground` marks that light reaches; `own(cell, band)` gives them.
export function floorCodes(lit, ground, own) {
  let codes = null;
  for (let c = 0; c < ground.length; c++) if (ground[c] && lit[c] >= POOL[0]) {
    let band = 0;
    while (band + 1 < POOL.length && lit[c] >= POOL[band + 1]) band++;
    const code = own(c, band);
    if (code) (codes ??= new Uint16Array(ground.length))[c] = code;
  }
  return codes;
}

// ---- A format's `shine` --------------------------------------------------------------------------------------------
// What each pixel of a frame is to the light: nothing drawn (it takes `wall`), something drawn that is no surface (it
// takes `smoke`), a surface (`colors`, or `dark` where no light reaches), or what shines, which takes nothing: light
// is never laid over what gives it.
export const EMPTY = 0, DRAWN = 1, SURFACE = 2, SHINING = 3;
const LISTS = ['colors', 'smoke', 'wall'], MOST = 16;

/**
 * How a `shine` looks, read the same way for every format: `reach` (the pixels of open air a full light crosses),
 * `depth` (the pixels it gets into a solid; a solid drinks light about as much faster than air as rock does in the
 * game the model is from), `ease` (the share of the way each pixel's light moves in a frame to what reached it),
 * `thresholds` (rising shares of full light) and a palette key for each of them in `colors`, `smoke` and `wall`,
 * feathered in below its threshold through `dither` and `pattern` as a look's bands are, and `dark`. A colour that is
 * fully clear has code 0: at that level what is drawn shows as it is.
 * A format that reads `light` itself (the colour of the light, which sprites take in colours of their own: litColour)
 * may leave the lists out: its bands are then two and hard, since feathered ones read as speckle on a drawn figure.
 * `own` names the fields the format reads itself (what shines), `on` says what its colors and smoke lie on, for the
 * messages, and `key(value, path, palette)` is the format's check of a one-character palette key.
 */
export function readLight(value, path, { palette, seed, key }, own, on) {
  fields(value, [...own, 'reach', 'depth', 'ease', 'thresholds', ...LISTS, 'dark', 'dither', 'pattern'], path);
  const lit = own.includes('light') && value.light !== undefined;
  if (lit && value.thresholds === undefined) value = { ...value, thresholds: [0.3, 0.62] };
  if (lit && value.colors !== undefined) fail(`${path}.light`, 'give light (sprites are lit in their own colours) or colors (these colours lie on them), not both');
  if (!Array.isArray(value.thresholds) || !value.thresholds.length || value.thresholds.length > MOST) fail(`${path}.thresholds`, `expected 1–${MOST} rising shares of full light, each above 0 and at most 1: one for each colour`);
  const thresholds = value.thresholds.map((share, i) => {
    number(share, `${path}.thresholds[${i}]`, 0.001, 1);
    if (i && share <= value.thresholds[i - 1]) fail(`${path}.thresholds[${i}]`, 'thresholds must rise from one colour to the next');
    return share;
  });
  const code = (name, where) => { const known = key(name, where, palette); return parseColor(palette[known], palette)[3] ? known.charCodeAt(0) : 0; };
  if (!lit && !LISTS.some(list => value[list] !== undefined)) fail(`${path}.colors`, `expected ${on.light ?? ''}colors (the light on ${on.colors}), smoke (on ${on.smoke}) or wall (on the empty pixels): palette keys, one for each threshold`);
  const [colors, smoke, wall] = LISTS.map(list => {
    if (value[list] === undefined) return null;
    if (!Array.isArray(value[list]) || value[list].length !== thresholds.length) fail(`${path}.${list}`, `expected ${thresholds.length} palette keys, one for each threshold, from the least light to the most`);
    return value[list].map((name, i) => code(name, `${path}.${list}[${i}]`));
  });
  const pattern = value.pattern ?? 'bayer4', problem = patternProblem(pattern);
  if (problem) fail(`${path}.pattern${problem[0]}`, problem[1]);
  const reach = number(value.reach, `${path}.reach`, 2, 128);
  return {
    reach, colors, smoke, wall, thresholds, gaps: thresholds.map((share, i) => share - (i ? thresholds[i - 1] : 0)),
    dark: value.dark === undefined ? 0 : code(value.dark, `${path}.dark`), dither: number(value.dither ?? (lit ? 0 : 0.5), `${path}.dither`, 0, 1), threshold: ditherThreshold(pattern, [0, 0], seed),
    depth: number(value.depth ?? reach / 2.6, `${path}.depth`, 0.5, 64), ease: number(value.ease ?? 0.5, `${path}.ease`, 0.05, 1)
  };
}

// The mean of `level` over the five by five cells about each one, into `power` (through `across`, the sums along each
// row): the body of a flame lights and a lone bright pixel barely does. Beyond the canvas nothing shines.
export function meanOfFive(level, across, power, width, height) {
  for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
    let sum = 0;
    for (let k = Math.max(0, i - 2); k <= Math.min(width - 1, i + 2); k++) sum += level[j * width + k];
    across[j * width + i] = sum;
  }
  for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
    let sum = 0;
    for (let k = Math.max(0, j - 2); k <= Math.min(height - 1, j + 2); k++) sum += across[k * width + i];
    power[j * width + i] = sum / 25;
  }
}

// A colour as it looks under a light of the colour `light`, `share` 0 to 1 of the way to fully lit: brighter, and leant
// toward the light's own colour. What is dark (an outline) hardly rises, so it stays an outline, and what is bright
// already rises less, so pale skin and cloth aren't bleached. Null where the light would not show.
// Judged blind on figures in and beside spells, a colour laid over the figure lost every vote to this and brightening
// alone lost 11 of 12: a figure belongs to a spell when it takes the spell's hue. Multiplying by the light turned wood
// under violet to salmon and steel under fire to mud. A colour rises and leans less the more its hue opposes the
// light's: it gives back little of such a light, two opposed hues mix to grey, and a brown made bright is orange.
const lumaOf = ([r, g, b]) => (r * 299 + g * 587 + b * 114) / 1000;
export function litColour(colour, light, share) {
  const luma = lumaOf(colour);
  if (luma <= 34) return null;
  const dark = Math.min(1, luma / 60), room = Math.max(0, Math.min(1, (200 - luma) / 120)), glow = Math.max(1, lumaOf(light));
  // How far each is from grey, in three channels: where they point away from each other the hues are opposed.
  const own = [0, 1, 2].map(i => colour[i] / luma - 1), its = [0, 1, 2].map(i => light[i] / glow - 1);
  const size = v => Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]), across = size(own) * size(its);
  const apart = across > 0 ? -(own[0] * its[0] + own[1] * its[1] + own[2] * its[2]) / across : 0;
  const against = Math.max(0, Math.min(1, apart * 2.2)) * Math.min(1, size(own) * 1.5), rise = share * (1 - 0.5 * against);
  const to = luma * (1 + 0.5 * rise * room) + 22 * rise * dark * room, mix = 0.42 * share * (0.5 + 0.5 * room) * (1 - 0.85 * against);
  const lit = [0, 1, 2].map(i => colour[i] * to / luma * (1 - mix) + light[i] * to / glow * mix), top = Math.max(255, ...lit);
  // In steps of four, so near colours become one and a palette holds them all.
  const rgb = lit.map(v => Math.min(255, Math.round(v * 255 / top / 4) * 4));
  return lumaOf(rgb) - luma > 5 ? rgb : null;
}

// A frame's light as palette codes (0 where none shows), or null if none shows anywhere: `lit` is each pixel's light
// and `kinds` what each pixel is (EMPTY, DRAWN, SURFACE or SHINING). `shine` is what readLight returned, and
// `own(cell, band)` the code of a surface's own colour under that band of light, where it is lit so.
export function lightCodes(shine, lit, kinds, width, height, own = null, laid = null) {
  const { colors, smoke, wall, thresholds, gaps, dark } = shine, N = width * height, n = thresholds.length, lists = [wall, smoke, colors], feathers = feathersOf(shine, width, height);
  let codes = laid;
  for (let c = 0; c < N; c++) {
    const kind = kinds[c];
    if (kind === SHINING) continue;
    const keys = lists[kind];
    if (!keys && !(kind === SURFACE && (dark || own))) continue;
    const value = lit[c];
    let band = 0;
    while (band < n && value >= thresholds[band] - feathers[c] * gaps[band]) band++;
    const code = band ? (keys ? keys[band - 1] : own && kind === SURFACE ? own(c, band - 1) : 0) : kind === SURFACE ? dark : 0;
    if (code) (codes ??= new Uint16Array(N))[c] = code;
  }
  return codes;
}

// Crop a canvas of UTF-16 palette keys to the cells that draw and count those cells.
// A mask sees the codes in row order in both passes, including the readback of each cropped row.
export function croppedGrid(codes, width, height, keep = null) {
  let x0 = width, y0 = height, x1 = -1, y1 = -1, pixels = 0;
  if (codes) for (let c = 0; c < codes.length; c++) if (codes[c] && (!keep || keep(c))) {
    const x = c % width, y = (c - x) / width;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
    pixels++;
  }
  if (x1 < 0) return { op: null, pixels: 0 };
  const rows = [], row = new Uint16Array(x1 - x0 + 1), empty = '.'.repeat(row.length);
  for (let y = y0; y <= y1; y++) {
    const start = y * width + x0;
    let blank = true;
    for (let x = 0; x < row.length; x++) {
      const c = start + x, code = codes[c];
      row[x] = code && (!keep || keep(c)) ? code : 46;
      if (row[x] !== 46) blank = false;
    }
    if (blank) rows.push(empty);
    else if (row.length <= 4096) rows.push(String.fromCharCode.apply(null, row));
    else {
      let text = '';
      for (let x = 0; x < row.length; x += 4096) text += String.fromCharCode.apply(null, row.subarray(x, x + 4096));
      rows.push(text);
    }
  }
  return { op: { op: 'grid', x: x0, y: y0, rows }, pixels };
}

// Palette codes over a canvas as a grid operation cropped to what they draw, or null if they draw nothing; with `keep`,
// only the pixels it passes.
export function codeGrid(codes, width, height, keep = null) {
  return croppedGrid(codes, width, height, keep).op;
}
