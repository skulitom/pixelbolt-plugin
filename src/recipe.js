// Browser-compatible, deterministic recipe validation, rasterization, guide overlays and atlas packing.
// No I/O and no dependencies. Shared primitives here are imported by src/inspect.js and re-exported by src/core.js.
import { reflection, streaks } from './reflect.js';
import { patternProblem, ditherThreshold, traceLine, paintLine, pixelId, colorOf, idsOf, ruleVariants, rewriteIds, ease } from './craft.js';
import { AUTOTILE_MODES, tilePieces, templatePiece, expandTilemap, isoLayout, autotileFrames } from './autotile.js';
import { layoutText } from './font.js';
import { motionPlan, paintBands, sampleMotion, settlePaint } from './temporal.js';
import { DISPLAY_SCALE, drawDetail, hasDrawing, rememberDrawing, localGrid, rigidMotion, texture, turnTexture } from './detail.js';
export { DISPLAY_SCALE, hasDrawing };
import { FINISHES, STATES, shadeObject, finishTexture, paletteLock, stateAmount, erode, fracture, crackPaint } from './finishes.js';
import { physicsProbe } from './material-physics.js';
import { placeMaterial, paintRunoff } from './material-support.js';
import { materialClocks, contactProbe, makeRoom, respond } from './material-motion.js';
import { retainedMaterials, surfaceSettings, surfacePatch, throughSurface, paintNormals } from './materials.js';
import { sampleInk, rimGroups, rimRules } from './ink.js';
import { layerOrder, depthFrame, captureLayer, measureDepth, visibilityWarning, showDepth } from './depth.js';
export class PixelError extends Error {
  constructor(path, message) { super(`${path}: ${message}`); this.name = 'PixelError'; this.path = path; }
}
// Largest JSON request accepted by the MCP server and the studio export endpoint. It exceeds the largest single
// animation frame the format allows (a 512x512 frame of explicit pixel corrections serializes to about 10 MB).
export const MAX_REQUEST_BYTES = 16 * 1024 * 1024;
export const fail = (path, message) => { throw new PixelError(path, message); };
// Several errors as one: the first, naming the others in its message and listing every one in `errors`. `stopped`
// says checking stopped at the cap of ten. Recipes and compiled sources report broken parts this way.
export function joinErrors(all, stopped = false) {
  if (all.length === 1) return all[0];
  const [first, ...rest] = all;
  const combined = new PixelError(first.path, `${first.message.slice(first.path.length + 2)}; ${rest.length} more error${rest.length === 1 ? '' : 's'}${stopped ? ' (checking stopped at 10)' : ''}: ${rest.map(error => error.message).join('; ')}`);
  combined.errors = all.map(error => ({ path: error.path, error: error.message }));
  if (stopped) combined.stopped = true;
  return combined;
}
// Nest a source or recipe error under the asset that owns it, keeping every field of a multi-error reply.
export function errorAt(where, error) {
  if (!(error instanceof PixelError)) return new PixelError(where, error.message);
  if (error.path === where || error.path.startsWith(where + '.') || error.path.startsWith(where + '[')) return error;
  const nested = (path, message) => new PixelError(`${where}.${path}`, message.slice(path.length + 2));
  return error.errors ? joinErrors(error.errors.map(item => nested(item.path, item.error)), error.stopped) : nested(error.path, error.message);
}
// An error as a reply carries it. One error has its message and path. Several are each said once, in `errors`, a
// message each (which starts with its path): the combined message would say them all a second time.
export const errorReply = error => error.errors
  ? { error: `${error.errors.length} errors${error.stopped ? ' (checking stopped at 10, so there may be more)' : ''}: fix every one in errors, then try again`, errors: error.errors.map(each => each.error) }
  : { error: error.message, ...(error.path && { path: error.path }) };

export const own = (obj, key) => Object.hasOwn(obj, key);
export const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
// Names agents often write for a field or operation the format names differently, offered as "did you mean".
const FIELD_ALIASES = { width: 'w', height: 'h', x1: 'x', y1: 'y', x0: 'x', y0: 'y', colour: 'color', fill: 'filled', frame: 'from', name: 'symbol', hold: 'duration', delay: 'duration', time: 'duration', ms: 'duration', length: 'duration' };
const OP_ALIASES = { circle: 'ellipse', oval: 'ellipse', rectangle: 'rect', square: 'rect', point: 'pixel', dot: 'pixel', flood: 'fill', floodfill: 'fill', erase: 'clear', label: 'text', print: 'text', sprite: 'stamp', image: 'grid', recolor: 'replace', recolour: 'replace', border: 'outline' };
// What the operations those names mean take, said with the suggestion: a circle is written with a centre and a radius,
// an ellipse with its box, and the name alone left an agent to look the fields up.
const OP_FIELDS = {
  ellipse: 'x, y, w, h (the box it fills: a circle of radius r about cx, cy is x cx - r, y cy - r, w and h 2r + 1), color and optionally filled', rect: 'x, y, w, h, color and optionally filled', pixel: 'x, y, color',
  fill: 'x, y, color (a flood fill from that pixel)', clear: 'x, y, w, h', text: 'x, y, text, color and optionally align', stamp: 'symbol, x, y', panel: 'symbol, x, y, w, h, slice', grid: 'x, y, rows',
  replace: 'from, to (two colours)', outline: 'color and optionally position, width'
};
// One letter changed, added or removed: a typo of the other name.
const oneEdit = (a, b) => {
  if (Math.abs(a.length - b.length) > 1 || a === b) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return a.slice(i + (a.length >= b.length ? 1 : 0)) === b.slice(i + (b.length >= a.length ? 1 : 0));
};
// The name in `names` that `key` most likely meant: a known alias, the same name in other case, or a one-letter typo.
export function meant(key, names, aliases = {}) {
  if (own(aliases, key) && names.includes(aliases[key])) return aliases[key];
  const lower = key.toLowerCase();
  return names.find(n => n.toLowerCase() === lower) ?? (key.length > 3 ? names.find(n => n.length > 3 && oneEdit(lower, n.toLowerCase())) : undefined);
}
function unknownName(kind, key, names, aliases = FIELD_ALIASES) {
  const guess = meant(key, names, aliases);
  const listed = kind === 'operation' ? 'operations' : 'fields here';
  return `unknown ${kind}${kind === 'operation' ? ` ${JSON.stringify(key)}` : ''}${guess ? `; did you mean "${guess}"?${kind === 'operation' && own(OP_FIELDS, guess) ? ` It takes ${OP_FIELDS[guess]}.` : ''}` : ''}${names.length <= 24 ? (guess ? ` ${listed[0].toUpperCase()}${listed.slice(1)}` : `; ${listed}`) + `: ${names.join(', ')}` : ''}`;
}
// Source readers keep the format error at the document and identify an unsupported version at its field.
export function sourceVersion(value, type) {
  const format = 'pixelforge-' + type;
  if (value?.format !== format) fail(type, `expected version-1 ${format}`);
  if (value.version !== 1) fail(type + '.version', `expected version-1 ${format}; set version to 1`);
}
export function object(value, path, keys) {
  if (!isObject(value)) fail(path, 'expected an object');
  for (const key of Object.keys(value)) if (value[key] === null) fail(`${path}.${key}`, 'null is not supported; omit optional fields to use defaults');
  if (keys) for (const key of Object.keys(value)) if (!keys.includes(key)) fail(`${path}.${key}`, unknownName('field', key, keys));
  return value;
}
export function integer(value, path, min = -4096, max = 4096) {
  if (value === undefined) fail(path, `missing; expected an integer from ${min} to ${max}`);
  if (!Number.isInteger(value) || value < min || value > max) fail(path, `expected an integer from ${min} to ${max}`);
  return value;
}
export function boolean(value, path) { if (typeof value !== 'boolean') fail(path, 'expected a boolean'); return value; }
function number(value, path, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) fail(path, `expected a number from ${min} to ${max}`);
  return value;
}
export function list(value, path, max = 2048) {
  if (!Array.isArray(value) || value.length > max) fail(path, `expected an array with at most ${max} items`);
  return value;
}
export function name(value, path) {
  if (typeof value !== 'string' || !/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(value)) fail(path, 'use 1–64 letters, digits, underscores or hyphens, starting with a letter');
  if (/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(value)) fail(path, 'reserved filename; choose a portable name');
  return value;
}
export { name as portableName };
export function point(value, path) {
  if (!Array.isArray(value) || value.length !== 2) fail(path, 'expected [x, y]');
  return [integer(value[0], `${path}[0]`), integer(value[1], `${path}[1]`)];
}
// Layers in a frame group take its translation on top of their own. The compositor, canvas
// resize and canvas-space patch advice all need the same effective offset.
export function layerOffset(layer, groups, path = 'layer', fractional = false) {
  const read = fractional ? number : integer;
  const x = read(layer.x ?? 0, `${path}.x`, -4096,4096), y = read(layer.y ?? 0, `${path}.y`, -4096,4096);
  if (layer.group === undefined) return [x, y];
  const group = name(layer.group, `${path}.group`);
  if (!groups || !own(groups, group)) fail(`${path}.group`, `unknown layer group "${group}"; declare it in this frame's groups`);
  const [dx, dy] = groups[group];
  return [x + dx, y + dy];
}
// A frame's facts as a tile, for engine tile sets: the terrain an autotile frame belongs to (frames of one set share
// it), its weight against the other frames that could fill the same cell, and collision polygons around its solid
// parts in canvas pixels (pixel corners, from 0 to the width and height), one-way when oneWay: bodies pass up through
// them and land on top. Exports turn the polygons into the engine's own; the renderer draws nothing from them. One
// polygon, or a list of up to 8 for a tile with separate solid parts, is kept as a list.
function tileFacts(value, path, width, height) {
  object(value, path, ['terrain', 'mask', 'mode', 'corners', 'weight', 'collision', 'oneWay']);
  const tile = {};
  if (value.terrain !== undefined) tile.terrain = name(value.terrain, `${path}.terrain`);
  // A tile drawn by hand says which neighbours it is for, which one drawn with `autotile` has from that operation.
  if (value.mode !== undefined) {
    if (!AUTOTILE_MODES.includes(value.mode)) fail(`${path}.mode`, `expected ${AUTOTILE_MODES.join(', ')}`);
    if (value.mask === undefined) fail(`${path}.mode`, 'mode says how to read mask; give the tile its mask');
    tile.mode = value.mode;
  }
  if (value.mask !== undefined) tile.mask = integer(value.mask, `${path}.mask`, 0, (value.mode ?? 'blob') === 'blob' ? 255 : 15);
  // A tile of a layered set names the terrains at its four corners (NW, NE, SW, SE) instead of one terrain.
  if (value.corners !== undefined) {
    if (!Array.isArray(value.corners) || value.corners.length !== 4) fail(`${path}.corners`, 'expected the terrains at the tile\'s four corners, [NW, NE, SW, SE], each a terrain name');
    if (value.terrain !== undefined) fail(`${path}.terrain`, 'a tile with corners belongs to the terrains they name; leave terrain out');
    if (value.mask !== undefined) fail(`${path}.mask`, 'a tile with corners is matched by them; leave mask out');
    tile.corners = value.corners.map((corner, i) => name(corner, `${path}.corners[${i}]`));
  }
  if (value.weight !== undefined) tile.weight = integer(value.weight, `${path}.weight`, 1, 1000);
  if (value.collision !== undefined) {
    const where = `${path}.collision`, several = Array.isArray(value.collision) && Array.isArray(value.collision[0]?.[0]);
    if (several && value.collision.length > 8) fail(where, 'expected up to 8 polygons');
    tile.collision = several ? value.collision.map((polygon, k) => collisionPolygon(polygon, `${where}[${k}]`, width, height)) : [collisionPolygon(value.collision, where, width, height)];
  }
  if (value.oneWay !== undefined) {
    boolean(value.oneWay, `${path}.oneWay`);
    if (tile.collision === undefined) fail(`${path}.oneWay`, 'oneWay makes the collision polygon one-way; give the tile a collision polygon');
    tile.oneWay = value.oneWay;
  }
  return tile;
}
function collisionPolygon(polygon, where, width, height) {
  if (!Array.isArray(polygon) || polygon.length < 3 || polygon.length > 32) fail(where, 'expected 3–32 points [x, y] around the solid part of the tile, in canvas pixels: [[0, 0], [16, 0], [16, 16], [0, 16]] is a whole 16-pixel tile; a tile with separate solid parts takes a list of polygons');
  const points = polygon.map((at, i) => {
    const [x, y] = point(at, `${where}[${i}]`);
    if (x < 0 || y < 0 || x > width || y > height) fail(`${where}[${i}]`, `[${x}, ${y}] is outside the ${width}×${height} canvas; points are pixel corners from [0, 0] to [${width}, ${height}]`);
    return [x, y];
  });
  const n = points.length, side = (a, b, c) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
  // Collinear c on segment ab.
  const on = (a, b, c) => Math.min(a[0], b[0]) <= c[0] && c[0] <= Math.max(a[0], b[0]) && Math.min(a[1], b[1]) <= c[1] && c[1] <= Math.max(a[1], b[1]);
  const meet = (a, b, c, d) => { const s1 = side(a, b, c), s2 = side(a, b, d), s3 = side(c, d, a), s4 = side(c, d, b); return (s1 !== s2 && s3 !== s4 && s1 * s2 <= 0 && s3 * s4 <= 0) || (!s1 && on(a, b, c)) || (!s2 && on(a, b, d)) || (!s3 && on(c, d, a)) || (!s4 && on(c, d, b)); };
  for (let i = 0; i < n; i++) if (points[i][0] === points[(i + 1) % n][0] && points[i][1] === points[(i + 1) % n][1]) fail(`${where}[${(i + 1) % n}]`, 'repeats the point before it; list each corner once');
  for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) {
    if (i === 0 && j === n - 1) continue;
    if (meet(points[i], points[(i + 1) % n], points[j], points[(j + 1) % n])) fail(where, `the edge from point ${i} to ${(i + 1) % n} crosses or touches the edge from point ${j} to ${(j + 1) % n}; list the corners in order around the shape`);
  }
  if (!points.reduce((sum, [x, y], i) => sum + x * points[(i + 1) % n][1] - points[(i + 1) % n][0] * y, 0)) fail(where, 'the points enclose no area');
  return points;
}
// A palette override (a frame's, a layer's, a pose's): keys of `palette` to colours or palette names, read as exact
// hex colours. `rule` is said at a key the palette doesn't declare.
export function paletteOverride(value, palette, path, rule) {
  object(value, path);
  const overrides = {};
  for (const [key, colour] of Object.entries(value)) {
    if (!own(palette, key)) fail(`${path}.${key}`, rule);
    overrides[key] = toHex(parseColor(colour, palette, `${path}.${key}`));
  }
  return overrides;
}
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

// Moves an exact colour (a pixel id) along the ramp that lists it, clamped at the ramp's ends: shift(id, -1) is one
// step darker. Ramps are lists of palette keys; a colour shared by keys in two ramps follows the first. Returns null
// for colours on no ramp.
export function rampShifter(palette, ramps) {
  const colours = ramps.map(keys => keys.map(key => parseColor(key, palette))), place = new Map();
  colours.forEach((ramp, r) => ramp.forEach((rgba, i) => { const id = pixelId(rgba, 0); if (id && !place.has(id)) place.set(id, [r, i]); }));
  return (id, steps) => {
    const at = place.get(id);
    if (!at) return null;
    const ramp = colours[at[0]];
    return ramp[Math.max(0, Math.min(ramp.length - 1, at[1] + steps))];
  };
}

// Coloured light: each colour goes to the tone of one ramp nearest its own lightness, then `steps` along it, so what the
// light falls on keeps its drawing and takes the light's hue. Blended, warm light on blue snow is grey. What is much
// darker than the ramp's darkest stays: light does not fill a black line. Answers as rampShifter does.
const LEFT_DARK = 48;
export function rampOnto(palette, keys) {
  const light = c => (c[0] * 3 + c[1] * 6 + c[2]) / 10, ramp = keys.map(key => parseColor(key, palette)), tones = ramp.map(light), known = new Map();
  return (id, steps) => {
    if (!known.has(id)) {
      const own = [id >>> 24 & 255, id >>> 16 & 255, id >>> 8 & 255, id & 255], tone = light(own);
      let best = 0;
      tones.forEach((each, i) => { if (Math.abs(each - tone) < Math.abs(tones[best] - tone)) best = i; });
      const next = ramp[Math.max(0, Math.min(ramp.length - 1, best + steps))];
      known.set(id, Math.min(...tones) - tone > LEFT_DARK ? null : [next[0], next[1], next[2], own[3]]);
    }
    return known.get(id);
  };
}

// Every pixel one RGBA colour, written once and doubled: about 20 times quicker than setting it pixel by pixel.
export function fillColor(data, color) {
  data.set(color, 0);
  for (let filled = 4; filled < data.length; filled *= 2) data.copyWithin(filled, 0, Math.min(filled, data.length - filled));
  return data;
}
export function blend(data, i, color, opacity = 1) {
  const a = color[3] / 255 * opacity;
  if (a === 0) return;
  if (a === 1) { data.set(color, i); return; }
  const old = data[i + 3] / 255, out = a + old * (1 - a);
  for (let c = 0; c < 3; c++) data[i + c] = Math.round((color[c] * a + data[i + c] * old * (1 - a)) / out);
  data[i + 3] = Math.round(out * 255);
}
// Final-pixel provenance for palette inspection. Allocate a byte per pixel only after the
// first mix. Exact writes clear it, even when they write the very same RGBA as a previous mix.
export class BlendOrigins {
  constructor(size, mask) { this.size = size; this.mask = mask?.slice(); }
  set(at, mixed) {
    if (mixed) (this.mask ??= new Uint8Array(this.size))[at] = 1;
    else if (this.mask) this.mask[at] = 0;
  }
  paint(data, i, color, opacity = 1, inherited = false) {
    if (!color[3] || !opacity) return;
    this.set(i / 4, inherited || opacity < 1 || (color[3] < 255 && data[i + 3] > 0));
    blend(data, i, color, opacity);
  }
}
// Exact colours a rendered frame declares beyond the project palette, including copied pixels.
export const frameColours = frame => [...Object.values(frame.palette ?? {}),
  ...(frame.layerPalettes ?? []).flatMap(entry => Object.values(entry.palette)), ...(frame.inherited ?? [])];
// Text rows are all as wide as the first: every miscounted row at once, with its own width, so a hand-typed grid is
// fixed in one pass. What a recipe's grid, a source format's symbol and a patch's rows are checked with.
export function sameWidth(rows, path) {
  const width = rows[0].length, uneven = rows.flatMap((row, y) => row.length === width ? [] : [y]);
  if (uneven.length) fail(`${path}[${uneven[0]}]`, `all rows must be ${width} characters wide, as row 0 is: ${uneven.slice(0, 8).map(y => `row ${y} has ${rows[y].length}`).join(', ')}${uneven.length > 8 ? ` and ${uneven.length - 8} more rows differ` : ''}`);
}
// A grid covers an animation frame: up to CANVAS_SIDE rows of CANVAS_SIDE characters and FRAME_PIXELS cells. A source
// that keeps a smaller canvas reads its rows with its own `side`.
export function readRows(rows, path, palette, side = CANVAS_SIDE) {
  list(rows, path, side);
  if (!rows.length) fail(path, 'grid must contain at least one row');
  if (typeof rows[0] !== 'string' || rows[0].length < 1 || rows[0].length > side) fail(`${path}[0]`, `row must contain 1–${side} characters`);
  const width = rows[0].length;
  rows.forEach((row, y) => { if (typeof row !== 'string') fail(`${path}[${y}]`, `all rows must be ${width} characters wide`); });
  sameWidth(rows, path);
  if (width * rows.length > ROW_CELLS) fail(path, `a ${width}×${rows.length} grid is ${grouped(width * rows.length)} cells; a grid holds at most ${grouped(ROW_CELLS)}, as an animation frame does, so split it into several grids`);
  const unknown = new Map();
  rows.forEach((row, y) => {
    for (const char of row) if (char !== '.' && char !== ' ') {
      // Rows are indexed by UTF-16 code unit, so an astral character (emoji) would split in two.
      if (char.length !== 1) fail(`${path}[${y}]`, `grid characters must be single UTF-16 code units, not ${JSON.stringify(char)}`);
      if (!own(palette, char) && !unknown.has(char)) unknown.set(char, y);
    }
  });
  if (unknown.size) {
    const [[first, y], ...others] = unknown;
    fail(`${path}[${y}]`, `unknown palette character ${JSON.stringify(first)}${others.length ? `; also ${others.slice(0, 8).map(([char, row]) => `${JSON.stringify(char)} in row ${row}`).join(', ')}` : ''}`);
  }
  return { rows, width, height: rows.length };
}
const round6 = value => Math.round(value * 1e6) / 1e6;

// Canvas sizes. A recipe with several frames (an animation) is at most CANVAS_SIDE pixels a side and FRAME_PIXELS a
// frame (320×180, 480×270, 640×360, 512×512 and 1024×256 fit), the same as a scene's view. A recipe with a single
// frame (a still: a backdrop, mural or wallpaper drawn at one pixel per screen pixel) may be up to 4096 a side. Every
// recipe's frames share FRAME_AREA pixels in all, which keeps a still and the studio, the playground, the MCP server
// and the atlas within bounds: 16 frames of 512×512, 72 of 320×180.
export const CANVAS_SIDE = 1024, FRAME_PIXELS = 262144, STILL_SIDE = 4096, FRAME_AREA = 4194304;
// Pose sources (describeStampRecipe, authoring.js) keep 256 a side: a rig's per-frame cost is not budgeted.
export const POSE_SIDE = 256;
// The most cells one grid or symbol holds: a whole animation frame.
const ROW_CELLS = FRAME_PIXELS;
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
// What may stand in a layer with sort "ground", and what works on an area instead.
const STANDING = new Set(['pixel', 'rect', 'ellipse', 'line', 'polygon', 'grid', 'stamp', 'panel', 'text', 'copy', 'autotile', 'box']);
const AREA = new Set(['clear', 'fill', 'replace', 'tilemap', 'outline', 'dither', 'shade', 'reflect', 'rewrite']);

// `stills: false` keeps a document to the animation limit even with one frame, and `side` gives a source that keeps a
// smaller canvas its own (pose sources compile to animations at most POSE_SIDE a side).
function readProject(spec, { stills = true, side: most = CANVAS_SIDE } = {}) {
  object(spec, 'project', ['$schema', 'version', 'name', 'width', 'height', 'palette', 'ramps', 'background', 'symbols', 'parts', 'scaleTracks', 'frames', 'animations', 'sheet', 'anchor', 'headings', 'stableRims', 'stableMotion', 'depth', 'materials', 'materialStyle']);
  if (spec.stableMotion !== undefined) boolean(spec.stableMotion, 'project.stableMotion');
  if (spec.stableRims !== undefined) boolean(spec.stableRims, 'project.stableRims');
  if (spec.version !== 1) fail('project.version', 'expected 1');
  const projectName = name(spec.name, 'project.name');
  const frameCount = Array.isArray(spec.frames) ? spec.frames.length : 0, still = stills && frameCount === 1;
  const side = (value, path) => {
    if (stills && frameCount > 1 && Number.isInteger(value) && value > most && value <= STILL_SIDE) fail(path, `expected an integer from 1 to ${most}; only a single-frame still may be larger (up to ${STILL_SIDE}), and this recipe has ${frameCount} frames`);
    return integer(value, path, 1, still ? STILL_SIDE : most);
  };
  const width = side(spec.width, 'project.width'), height = side(spec.height, 'project.height');
  if (still && width * height > FRAME_AREA) fail('project', `a ${width}×${height} still is ${grouped(width * height)} pixels; a still holds at most 4,194,304 (1920×1080, 2560×1440 and 2048×2048 fit), so draw it smaller or enlarge a smaller canvas with sheet.scale`);
  if ((frameCount > 1 || !stills) && width * height > FRAME_PIXELS) fail('project', `${frameAreaProblem(width, height)}, so draw it smaller or enlarge a smaller canvas with sheet.scale${stills ? '; only a single-frame still may be larger' : ''}`);
  const palette = spec.palette ?? {};
  object(palette, 'project.palette');
  if (own(palette, '$ref')) fail('project.palette.$ref', 'palette files are resolved by the CLI, MCP or resolveRecipe(); inline the palette to render here');
  if (Object.keys(palette).length > 256) fail('project.palette', 'at most 256 colors are allowed');
  for (const [key, value] of Object.entries(palette)) {
    if (key === '.' || key === ' ') fail(`project.palette.${key}`, '"." and space are reserved: in grid rows they leave the pixel alone and need no palette entry (a transparent colour is "transparent" under another key)');
    if (!key || key.length > 64 || key === 'transparent') fail(`project.palette.${key}`, 'invalid or reserved palette name');
    parseColor(value, {}, `project.palette.${key}`);
  }
  // Ramps list palette keys from dark to light. `shade` and scene ramp lighting move a colour along its ramp instead of
  // inventing a darker one, so shading keeps the palette. A key belongs to one ramp.
  const ramps = spec.ramps === undefined ? [] : list(spec.ramps, 'project.ramps', 64), rampKeys = new Set();
  ramps.forEach((ramp, r) => {
    list(ramp, `project.ramps[${r}]`, 32);
    if (ramp.length < 2) fail(`project.ramps[${r}]`, 'a ramp lists 2–32 palette keys from dark to light');
    ramp.forEach((key, i) => {
      if (typeof key !== 'string' || !own(palette, key)) fail(`project.ramps[${r}][${i}]`, 'expected a key of the project palette');
      if (rampKeys.has(key)) fail(`project.ramps[${r}][${i}]`, `${JSON.stringify(key)} is already in a ramp; a key belongs to one ramp`);
      rampKeys.add(key);
    });
  });
  const background = parseColor(spec.background ?? 'transparent', palette, 'project.background');
  const projectAnchor = spec.anchor === undefined ? null : point(spec.anchor, 'project.anchor');
  const symbols = Object.create(null);
  object(spec.symbols ?? {}, 'project.symbols');
  for (const [key, rows] of Object.entries(spec.symbols ?? {})) {
    name(key, `project.symbols.${key}`);
    symbols[key] = readRows(rows, `project.symbols.${key}`, palette, most);
  }
  list(spec.frames, 'project.frames', 256);
  if (!spec.frames.length) fail('project.frames', 'at least one frame is required');
  const total = frameTotalProblem(spec.frames.length, width, height);
  if (total) fail('project.frames', total);
  object(spec.animations ?? {}, 'project.animations');
  const animationCount = spec.animations === undefined ? 1 : Object.keys(spec.animations).length;
  // Support files: sheet, atlas, SpriteFrames, recipe, CSS, player, preview and README, and a Godot TileSet and a Tiled
  // tileset for a tile set.
  if (10 + spec.frames.length + animationCount > 65535) fail('project.animations', `bundle exceeds the ZIP32 limit of 65,535 files; at most ${65535 - 10 - spec.frames.length} animations fit alongside these frames and 10 support files`);
  return { projectName, width, height, palette, ramps, background, projectAnchor, symbols };
}

/**
 * Puts a shared palette file's colours into a document whose palette links it (`"palette": { "$ref": "shared.json",
 * ...local entries }`). `shared` is the file as read, `{ palette, ramps }`: entries the document sets itself win, and a
 * recipe or pose source without ramps of its own takes the file's (autotile, effect, fluid, wave and normals sources
 * have no ramps). A document without a link comes back as it is. The renderer never reads files: the CLI and MCP read
 * the file (src/resolve.js), and the studio is sent the one its recipe links, so both draw a linked recipe alike.
 */
export function inlineSharedPalette(document, { palette, ramps = null }) {
  if (!isObject(document) || !isObject(document.palette) || !own(document.palette, '$ref')) return document;
  const { $ref, ...local } = document.palette;
  const inherit = ramps && (document.format === undefined || document.format === 'pixelforge-poses') && document.ramps === undefined;
  return { ...document, palette: { ...palette, ...local }, ...(inherit && { ramps }) };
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

function sampledLine([start,end], visit) {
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

// Probe a small square around the pixel centre. Use half-open crossings as
// in polygonSpans, so touching fills share a sample without leaving a crack.
// Spans visit cells left to right, even when clipped or split by concavities.
function coverageRow(row, sides, crossings) {
  const radius = 1/4;
  function scan(y) {
    const cuts = [];
    for (const side of sides) {
      if (y >= side.y && y < side.endY) cuts.push(side.x + (y-side.y)*(side.endX-side.x)/(side.endY-side.y));
    }
    cuts.sort((a,b) => a-b);
    let i = 0;
    return x => {
      while (i < cuts.length && cuts[i] <= x-radius) i++;
      const left = i & 1;
      while (i < cuts.length && cuts[i] <= x+radius) i++;
      return left | ((i & 1) << 1);
    };
  }
  const above = scan(row-radius), below = scan(row+radius);
  let i = 0;
  return x => {
    while (i < crossings.length && crossings[i] <= x) i++;
    return above(x) | (below(x) << 2) | ((i & 1) << 4);
  };
}

// A part keeps its original vertices, including negative coordinates. Its instance scales around
// the local pivot. Fractional placement reflects the path before sampling the pixel grid.
const partFields = { pixel: [], line: ['x2', 'y2'], polygon: ['points', 'filled'] };
const trackEases = ['linear', 'hold', 'in', 'out', 'inOut'];
const trackLimit = 256 * 60000;
function scalePair(value, path) {
  if (!Array.isArray(value)) { const s = number(value, path, 0, 16); return [s, s]; }
  if (value.length !== 2) fail(path, 'expected a scale or [scaleX, scaleY]');
  return value.map((s, i) => number(s, `${path}[${i}]`, 0, 16));
}
function readPart(part, path, palette) {
  object(part, path, ['pivot', 'ops']);
  const pivot = point(part.pivot ?? [0, 0], `${path}.pivot`);
  const shapes = list(part.ops, `${path}.ops`).map((op, i) => {
    const p = `${path}.ops[${i}]`;
    object(op, p);
    if (typeof op.op !== 'string' || !own(partFields, op.op)) fail(`${p}.op`, 'a polygon part takes polygon, line or pixel');
    object(op, p, ['op', 'x', 'y', 'color', ...partFields[op.op]]);
    parseColor(op.color, palette, `${p}.color`);
    const x = integer(op.x ?? 0, `${p}.x`), y = integer(op.y ?? 0, `${p}.y`);
    let points = [[x, y]], filled = true;
    if (op.op === 'line') points.push([integer(op.x2, `${p}.x2`), integer(op.y2, `${p}.y2`)]);
    if (op.op === 'polygon') {
      points = polygonPoints(op, p).map(([px, py]) => [px + x, py + y]);
      filled = boolean(op.filled ?? true, `${p}.filled`);
    }
    return { color: op.color, filled, points: points.map(([px, py]) => [px - pivot[0], py - pivot[1]]) };
  });
  return shapes;
}
function polygonPoints(op, path) {
  if (!Array.isArray(op.points) || op.points.length < 3 || op.points.length > 256) fail(`${path}.points`, 'expected 3–256 vertices as [x, y] pairs');
  return op.points.map((at, i) => point(at, `${path}.points[${i}]`));
}
function readTrack(track, path) {
  object(track, path, ['keys', 'loop', 'ease']);
  const loop = boolean(track.loop ?? false, `${path}.loop`), easing = track.ease ?? 'linear';
  if (!trackEases.includes(easing)) fail(`${path}.ease`, `expected ${trackEases.join(', ')}`);
  list(track.keys, `${path}.keys`, 256);
  if (!track.keys.length || (loop && track.keys.length < 2)) fail(`${path}.keys`, 'expected at least one scale key, or two for a loop');
  let previous = -1;
  const keys = track.keys.map((key, i) => {
    const p = `${path}.keys[${i}]`;
    object(key, p, ['at', 'scale']);
    const at = integer(key.at, `${p}.at`, 0, trackLimit);
    if (at <= previous || (loop && i === 0 && at !== 0)) fail(`${p}.at`, 'key times must increase; a loop starts at 0 ms');
    previous = at;
    return { at, scale: scalePair(key.scale, `${p}.scale`) };
  });
  return { keys, loop, easing };
}
function definitions(value, path, read) {
  const entries = Object.entries(object(value ?? {}, path));
  if (entries.length > 64) fail(path, 'at most 64 definitions');
  return new Map(entries.map(([key, definition]) => {
    const p = `${path}.${key}`;
    return [name(key, p), read(definition, p)];
  }));
}
function sampleTrack({ keys, loop, easing }, time) {
  const last = keys[keys.length - 1];
  if (loop) time = ((time % last.at) + last.at) % last.at;
  if (time <= keys[0].at) return keys[0].scale;
  if (time >= last.at) return last.scale;
  const i = keys.findIndex(key => key.at >= time), a = keys[i - 1], b = keys[i];
  if (time === b.at) return b.scale;
  const t = ease(easing, (time - a.at) / (b.at - a.at));
  return a.scale.map((start, axis) => start + t * (b.scale[axis] - start));
}

// Depth references are project-wide, with one unambiguous instance per participating frame.
// Each frame resolves its own order because a beam or a foreground prop may come and go.
function readStyle(spec) {
  const p='project.materialStyle', s=spec.materialStyle ?? {};
  if (spec.materialStyle !== undefined) object(spec.materialStyle,p,['light','sun','bounce','resolution','pitch','palette']);
  const tint = (key,fallback) => {
    if (s[key] === undefined) return fallback;
    const c=parseColor(s[key],spec.palette,p+'.'+key);
    if (c[3]!==255) fail(p+'.'+key,'use an opaque colour');
    return c;
  };
  if (s.resolution!==undefined && !['auto','low','high'].includes(s.resolution)) fail(p+'.resolution','expected auto, low or high');
  let lock;
  if (s.palette!==undefined && boolean(s.palette,p+'.palette')) {
    const colours=Object.values(spec.palette ?? {}).map(c=>parseColor(c)).filter(c=>c[3]===255);
    if (!colours.length) fail(p+'.palette','add opaque colours to the project palette');
    lock=paletteLock(colours);
  }
  return { light:s.light===undefined ? null : point(s.light,p+'.light'), sun:tint('sun',[255,248,221]),
    bounce:tint('bounce',[85,178,213]), resolution:s.resolution ?? 'auto', lock,
    pitch:s.pitch===undefined ? 1 : integer(s.pitch,p+'.pitch',1,8) };
}

function readMaterials(spec) {
  if (spec.materials === undefined) return null;
  const path = 'project.materials', known = new Set(spec.frames.flatMap(f => Array.isArray(f?.layers) ? f.layers.map(l => l?.name) : []));
  const ref = (key,p) => {
    if (!known.has(name(key,p))) fail(p, `unknown layer "${key}"`);
  };
  object(spec.materials,path);
  return definitions(spec.materials, path, (rule,p) => {
    const key = p.slice(path.length+1);
    ref(key,p);
    const fields = ['type','bevel','detail'];
    const medium=['water','smoke','fog','glass'].includes(rule?.type);
    const finish=FINISHES.includes(rule?.type);
    if (!['smoke','fog'].includes(rule?.type)) fields.push('physics');
    if (medium || finish) fields.push('strength','period','state');
    if (medium) fields.push('affects','surfaceY','refraction','tint','paintSurface');
    if (medium && rule.type!=='glass') fields.push('react');
    object(rule,p,fields);
    if (!medium && !finish && rule.type!=='solid') fail(p+'.type','expected solid, water, glass, fog, smoke or '+FINISHES.join(', '));
    if (rule.physics!==undefined && typeof rule.physics!=='boolean') {
      const q=p+'.physics', config=object(rule.physics,q,['temperature','power','range','group','breakSpeed','support']);
      if (config.support!==undefined) {
        const at=q+'.support', target=config.support;
        if (medium) fail(at,'only solid objects can request support');
        if (typeof target!=='boolean') {
          ref(target,at);
          if (target===key) fail(at,'a layer cannot support itself');
          const other=spec.materials[target];
          if (['water','glass','fog','smoke'].includes(other?.type)) fail(at,'choose a solid support layer');
          if (other?.physics && other.physics.group!==config.group) fail(at,'support must be in the same physics group');
        }
      }
      if (config.temperature!==undefined) number(config.temperature,q+'.temperature',-1,4);
      if (config.power!==undefined) number(config.power,q+'.power',-4,4);
      if (config.range!==undefined) number(config.range,q+'.range',0,1024);
      if (config.group!==undefined) name(config.group,q+'.group');
      if (config.breakSpeed!==undefined) {
        if (!['glass','crystal','ice'].includes(rule.type)) fail(q+'.breakSpeed','only glass, crystal and ice can fracture');
        number(config.breakSpeed,q+'.breakSpeed',1,4096);
      }
    }
    if (rule.physics && rule.state!==undefined) fail(p+'.state','choose physics or a timed state on this layer');
    if (rule.react!==undefined) boolean(rule.react,p+'.react');
    if (rule.state!==undefined) {
      const q=p+'.state', state=object(rule.state,q,['kind','from','to','start','duration','repeat']);
      const kinds=medium ? ['crack'] : STATES;
      if ((medium && rule.type!=='glass') || !kinds.includes(state.kind)) fail(q+'.kind',medium ? 'only glass supports crack' : 'expected '+kinds.join(', '));
      for (const k of ['from','to']) if (state[k]!==undefined) number(state[k],q+'.'+k,0,1);
      if (state.start!==undefined) integer(state.start,q+'.start',0,15360000);
      if (state.duration!==undefined) integer(state.duration,q+'.duration',1,15360000);
      if (state.repeat!==undefined) boolean(state.repeat,q+'.repeat');
    }
    if (rule.bevel !== undefined) integer(rule.bevel,p+'.bevel',0,32);
    if (rule.detail !== undefined) number(rule.detail,p+'.detail',0,1);
    if (rule.strength !== undefined) number(rule.strength,p+'.strength',0,1);
    if (rule.refraction !== undefined) integer(rule.refraction,p+'.refraction',0,2);
    if (rule.period !== undefined) integer(rule.period,p+'.period',0,60000);
    if (rule.paintSurface !== undefined) boolean(rule.paintSurface,p+'.paintSurface');
    if (rule.surfaceY !== undefined) integer(rule.surfaceY,p+'.surfaceY');
    if (rule.affects !== undefined) {
      const targets = list(rule.affects,p+'.affects',64);
      if (!targets.length || new Set(targets).size !== targets.length) fail(p+'.affects','expected distinct layer names');
      for (const other of targets) {
        ref(other,p+'.affects');
        if (other === key) fail(p+'.affects','a medium cannot affect itself');
      }
    }
    const settings = finish ? { bevel:5, detail:.32, strength:1, ...rule } : surfaceSettings(rule);
    settings.autoPeriod = rule.period===undefined && (rule.react || (spec.materialStyle && medium && rule.type!=='glass'));
    if (rule.tint !== undefined) {
      settings.tint = parseColor(rule.tint,spec.palette,p+'.tint');
      if (settings.tint[3] !== 255) fail(p+'.tint','use an opaque tint and adjust strength');
    }
    return settings;
  });
}

function readDepth(spec) {
  if (spec.depth === undefined) return null;
  const path = 'project.depth', names = new Set(), protectedBy = new Map();
  const known = new Set(spec.frames.flatMap(frame => Array.isArray(frame?.layers) ? frame.layers.map(l => l?.name) : []));
  const ref = (key, p) => {
    if (!known.has(name(key, p))) fail(p, `unknown layer "${key}"`);
    names.add(key);
  };
  const lists = ['inFrontOf', 'behind', 'protectFrom', 'allowCoverBy'];
  object(spec.depth, path);
  const byName = definitions(spec.depth, path, (rule, p) => {
    const key = p.slice(path.length + 1);
    ref(key, p);
    object(rule, p, ['requireVisible', ...lists]);
    if (rule.requireVisible !== undefined) boolean(rule.requireVisible, `${p}.requireVisible`);
    if (rule.allowCoverBy !== undefined && !rule.requireVisible) fail(`${p}.allowCoverBy`, 'needs requireVisible set to true');
    for (const field of lists) {
      if (rule[field] === undefined) continue;
      const where = `${p}.${field}`, values = list(rule[field], where, 64);
      if (!values.length || values.length !== new Set(values).size) fail(where, 'expected one or more distinct layer names');
      for (const other of values) {
        ref(other, where);
        if (other === key) fail(where, 'a layer cannot reference itself');
        if (field === 'protectFrom') {
          if (!protectedBy.has(other)) protectedBy.set(other, new Set());
          protectedBy.get(other).add(key);
        }
      }
    }
    return rule;
  });
  return { names, byName, protectedBy, watch: [...byName.values()].some(r => r.requireVisible) };
}

export function previewDepth(frame, options) {
  return showDepth(frame, options, blend);
}

export function renderProject(spec, options = {}, Origins) {
  return renderFrames(spec, options, null, false, Origins);
}

// Large FX reviews consume independent drawing operations as they are painted. Each visit
// borrows its canvas until the next frame. A trimmed sheet or a frame that might read another
// needs the complete images for validation and uses the ordinary renderer.
export function visitEffectFrames(spec, visit) {
  const safe = Array.isArray(spec?.frames) && !spec.sheet?.trim && spec.frames.every(frame =>
    isObject(frame) && frame.from === undefined && frame.layers === undefined &&
    (frame.ops === undefined || (Array.isArray(frame.ops) && frame.ops.every(op =>
      isObject(op) && ['stamp', 'grid', 'line', 'pixel'].includes(op.op)))));
  if (!safe) {
    renderProject(spec).frames.forEach((frame, i) => visit(frame.data, i));
    return;
  }
  renderFrames(spec, {}, visit);
}

// Generated grid and tile frames can be checked without painting. Each source cell, transform and
// work charge is validated before drawing, and an untrimmed atlas depends only on dimensions.
export function validateCompiledGrids(spec) {
  const checkGrids = !spec?.sheet?.trim && Array.isArray(spec?.frames) &&
    spec.frames.every(frame => isObject(frame) && Object.keys(frame).every(key => ['name', 'duration', 'palette', 'tile', 'ops'].includes(key)) &&
      (frame.ops === undefined || (Array.isArray(frame.ops) && frame.ops.every(op =>
        op?.op === 'grid' || op?.op === 'stamp' || op?.op === 'autotile' || op?.op === 'text' || op?.op === 'rect' ||
        (op?.op === 'copy' && typeof op.symbol === 'string' && op.from === undefined)))));
  renderFrames(spec, {}, null, checkGrids);
}

// Keep the per-pixel loop separate from frame validation. Ordinary renders need
// neither ownership nor cell-size tracking, even on a frame with many layers.
function compositeLayer(data, origins, pixels, layerOrigins, bounds, width, height, lx, ly, opacity, clip, lp) {
  for (let y = bounds[1]; y <= bounds[3]; y++) for (let x = bounds[0]; x <= bounds[2]; x++) {
    const tx = x + lx, ty = y + ly, i = (y * width + x) * 4;
    if (!pixels[i + 3]) continue;
    if (tx >= 0 && tx < width && ty >= 0 && ty < height) {
      const to = (ty * width + tx) * 4;
      if (pixels[i + 3] === 255 && opacity === 1) {
        data[to] = pixels[i]; data[to + 1] = pixels[i + 1]; data[to + 2] = pixels[i + 2]; data[to + 3] = 255;
        origins.set(to / 4, layerOrigins.mask?.[i / 4]);
      } else origins.paint(data, to, pixels.subarray(i, i + 4), opacity, layerOrigins.mask?.[i / 4]);
    } else clip(lp);
  }
}

// Defer the extra native draw until a screen view is requested. A single
// anonymous list has no markers or layers and cannot request another local draw.
function localTexture(grid, spec, bounds, opacity, fallback) {
  const {width, height, stableRims} = spec;
  const palette = {...spec.palette}, ops = structuredClone(grid.ops);
  const crop = [Math.max(0, bounds[0]-1), Math.max(0, bounds[1]-1),
    Math.min(width-1, bounds[2]+1), Math.min(height-1, bounds[3]+1)];
  let saved;
  return () => {
    if (saved) return saved;
    try {
      const p = renderProject({ version:1, name:'local', width, height, palette, stableMotion:true,
        stableRims, frames:[{ name:'local', ops }] });
      saved = texture(p.frames[0].data, width, crop, grid.dx, grid.dy, opacity);
    } catch (error) {
      // A legal input coordinate can cross the coordinate limit after a shift.
      if (!(error instanceof PixelError)) throw error;
      saved = fallback;
    }
    return saved;
  };
}

function renderFrames(spec, options, visit, checkGrids = false, Origins = BlendOrigins, learning = null, motion = null, probe = null) {
  object(options, 'render', ['layers', 'stats', 'owners', 'widths', 'depth', 'jitter', 'normals']);
  if (options.normals !== undefined) boolean(options.normals,'render.normals');
  if (options.jitter !== undefined) boolean(options.jitter, 'render.jitter');
  if (options.depth !== undefined) boolean(options.depth, 'render.depth');
  if (options.widths !== undefined) boolean(options.widths, 'render.widths');
  if (options.stats !== undefined) boolean(options.stats, 'render.stats');
  if (options.owners !== undefined) boolean(options.owners, 'render.owners');
  if (options.layers !== undefined) {
    renderProject(spec); // Validate the complete recipe before hiding any drawing.
    list(options.layers, 'render.layers', 64);
    if (!options.layers.length) fail('render.layers', 'select at least one named layer');
    const known = new Set(spec.frames.flatMap(f => (f.layers ?? []).map(l => l.name).filter(Boolean)));
    for (const ref of options.layers) if (typeof ref !== 'string' || !known.has(ref)) fail('render.layers', `unknown layer ${JSON.stringify(ref)}`);
    const isolated = structuredClone(spec); isolated.background = 'transparent';
    const rules = readDepth(spec);
    for (const frame of isolated.frames) {
      delete frame.ops; delete frame.pixels;
      const layers = frame.layers ?? [];
      frame.layers = layerOrder(layers, rules, 'render.layers', fail).map(i => layers[i]).filter(layer => options.layers.includes(layer.name));
    }
    if (isolated.materials) isolated.materials = retainedMaterials(isolated.materials, isolated.frames);
    if (rules) {
      // The full recipe already resolved the order. Only masks between selected layers still apply.
      isolated.depth = {};
      for (const [key, rule] of rules.byName) {
        const protectFrom = rule.protectFrom?.filter(ref => options.layers.includes(ref));
        if (options.layers.includes(key) && protectFrom?.length) isolated.depth[key] = { protectFrom };
      }
    }
    return renderProject(isolated, { ...options, layers: undefined }, Origins);
  }
  const { projectName, width, height, palette, ramps, background, projectAnchor, symbols } = readProject(spec);
  const sourceRecipe=spec;
  const original = spec.frames, references = new Map(), turns = new WeakMap();
  const display = !learning && !checkGrids && !visit && !probe;
  let groups = learning?.groups;
  if (!learning && (spec.stableMotion || spec.stableRims || options.jitter)) {
    let count = 0;
    const frames = spec.frames.map((f,i) => {
      const path = `project.frames[${i}]`;
      object(f, path);
      for (const key of ['groups','points']) if (f[key] !== undefined) {
        object(f[key], path+'.'+key);
        if (Object.keys(f[key]).length > 64) fail(path+'.'+key, 'at most 64 entries per frame');
      }
      list(f.layers ?? [], path+'.layers', 64);
      const check = (item,p) => {
        object(item,p);
        list(item.ops ?? [],p+'.ops');
        count += item.ops?.length ?? 0;
        if (count > 20000) fail(p, 'project exceeds 20,000 drawing operations');
      };
      check(f,path);
      (f.layers ?? []).forEach((l,j) => check(l,`${path}.layers[${j}]`));
      return { name: name(f.name, path+'.name'), duration: integer(f.duration ?? 100, path+'.duration',1,60000) };
    });
    const playback = isStills(spec) ? {} : readAnimations(spec, frames);
    if (spec.stableRims) groups = rimGroups(frames.length, playback);
    if (spec.stableMotion || options.jitter) {
      motion = motionPlan(spec, playback, fail);
      spec = motion.spec;
    }
  }
  const depthRules = readDepth(spec), visibility = [];
  const materials = learning ? null : readMaterials(spec);
  const style = !learning && (materials || spec.materialStyle!==undefined) ? readStyle(spec) : null;
  let clocks, feedback, physics=probe?.physics;
  if (materials && [...materials.values()].some(m=>m.physics || m.react || m.autoPeriod || m.state || FINISHES.includes(m.type))) {
    const track=spec.frames.map((f,i)=>{
      const p=`project.frames[${i}]`;
      object(f,p);
      return { name:name(f.name,p+'.name'),duration:integer(f.duration ?? 100,p+'.duration',1,60000) };
    });
    clocks=materialClocks(isStills(spec) ? {} : readAnimations(spec,track),track);
    // Advance object states before measuring water and smoke. Their dry
    // pass must see receding material, including at translated positions.
    const bodies = !probe && physicsProbe(materials,width,height,fail);
    if (bodies) {
      renderFrames(sourceRecipe, {}, null, false, BlendOrigins, null, null, bodies);
      physics=bodies.finish(clocks,track);
    }
    const dry = !probe && contactProbe(materials,width,height,fail);
    if (dry) {
      dry.physics=physics;
      renderFrames(sourceRecipe, {}, null, false, BlendOrigins, null, null, dry);
      feedback=dry.finish(clocks);
    }
  }
  const capture = options.depth || (depthRules?.watch && !learning) || depthRules?.protectedBy.size;
  // Learn rims and optional local motion samples once, before any playback.
  // All frames read the same immutable reference, including at the loop seam.
  const linePixels = spec.stableRims ? paintLine : traceLine;
  const rules = new Map(), inkSamples = options.widths ? [] : null;
  if ((spec.stableRims || spec.stableMotion) && !learning && !checkGrids) {
    const pools = new Map();
    renderFrames(spec, {}, null, false, BlendOrigins, { pools, groups }, spec.stableMotion ? motion : null);
    if (spec.stableRims) for (const [part,rule] of rimRules(pools)) rules.set(part,rule);
  }
  const parts = definitions(spec.parts, 'project.parts', (value, path) => readPart(value, path, palette));
  const tracks = definitions(spec.scaleTracks, 'project.scaleTracks', readTrack);
  // Rectangles, ellipses and dither or shade regions may overhang the canvas: up to 512 pixels, or twice the canvas's
  // side when that is over 256.
  const boxWidth = Math.max(512, 2 * width), boxHeight = Math.max(512, 2 * height);
  let activePalette = palette;
  const color = (value, path) => parseColor(value, activePalette, path);
  let work = 0, operationCount = 0, layerPixels = 0;
  // With owners, each frame also records what drew each pixel last: a number into ownerNames (a layer's name, or
  // layers[i] for an unnamed one, background, frame.ops or frame.pixels), 0 for nothing. Only the parts view asks.
  const ownerNames = options.owners ? [] : null, ownerIds = new Map();
  const ownerId = label => { if (!ownerIds.has(label)) { ownerNames.push(label); ownerIds.set(label, ownerNames.length); } return ownerIds.get(label); };
  // What each kind of operation has cost, so the error that stops the drawing says where the work went.
  const costs = new Map();
  let drawing = null;
  const spend = amount => { work += amount; if (work > 67108864) fail('project', `drawing work exceeds the 67-million-pixel budget${spentOn()}`); };
  const spentOn = () => {
    if (!drawing) return '; simplify repeated operations';
    const { kind, path, before } = drawing, had = costs.get(kind) ?? { pixels: 0, count: 0 };
    costs.set(kind, { pixels: had.pixels + work - before, count: had.count + 1 });
    const [most, { pixels, count }] = [...costs].reduce((a, b) => b[1].pixels > a[1].pixels ? b : a), whole = Math.round(pixels / 1e6);
    return ` at ${path}; ${count} ${most} operation${count === 1 ? '' : 's'} took about ${whole} million. Simplify repeated operations${most === 'reflect' ? ' (a smaller smear, h or w costs less)' : ''}; what stands still can be drawn in one frame and taken into the others with copy`;
  };
  // An invalid drawing operation is noted and skipped while the rest are checked, so one reply names every broken
  // operation (up to ten) instead of one per run. Operations don't depend on each other being valid, and a render that
  // noted one returns no pixels. Anything else (a frame field, animations, the sheet, a budget) still stops at once.
  const noted = [];
  const note = (error, p) => {
    const inside = error instanceof PixelError && !error.errors && (error.path === p || error.path.startsWith(`${p}.`) || error.path.startsWith(`${p}[`));
    if (!inside) throw error;
    noted.push(error);
    if (noted.length === 10) throw together();
  };
  // The first error, naming the others in its message and listing every one in `errors`.
  const together = (last = null) => joinErrors(last && !last.errors && !noted.includes(last) ? [...noted, last] : noted, noted.length === 10);
  const checked = run => { try { return run(); } catch (error) { throw noted.length && !error.errors ? together(error) : error; } };
  // Clipping is counted per source location so an agent can find the operation that overhangs.
  const clipped = new Map();
  let clippedSamples = 0;
  const clip = (path, pixels = 1, painted = true) => {
    if (painted) clippedSamples += pixels;
    clipped.set(path, (clipped.get(path) ?? 0) + pixels);
  };
  // Outlines that found nothing in their buffer to surround, by the operation's path.
  const hollow = [];
  // Whether the frames are an animation's; frames that never play are pictures of their own.
  const plays = Array.isArray(spec.frames) && spec.frames.length > 1 && !(isObject(spec.animations) && !Object.keys(spec.animations).length);
  // Frames that set a palette and draw nothing of their own, as [name, the frame continued or undefined]: a frame
  // palette recolours the frame's own drawing, so there it changes nothing.
  const idlePalettes = [];
  const rendered = new Map(), frameNames = new Set();
  // Colours a frame takes from an earlier frame as exact RGBA, which its own palettes need not name: what the frame it
  // continues (`from`) or copies from recoloured with a frame or layer palette, and what that frame took the same way.
  // Diagnostics count them as declared for the frame (`inherited`); drawing never reads them.
  let taken = null;
  const take = source => {
    for (const value of frameColours(source)) taken.add(value);
  };
  // The row an operation stands on, for a layer with sort "ground": its `ground`, or the lowest row it draws (a
  // stamp's or grid's bottom after scale and rotation, a line's lower end, a shape's bottom edge). Text needs `ground`,
  // since accents and alignment move it. Operations that work on an area rather than stand on the ground are refused.
  // Malformed values count as their own y here and are reported when the operation is drawn.
  const whole = (value, fallback) => (Number.isInteger(value) ? value : fallback);
  const standingRow = (op, p) => {
    if (!isObject(op) || typeof op.op !== 'string') return 0;
    if (!STANDING.has(op.op)) {
      if (AREA.has(op.op)) fail(`${p}.op`, `${op.op} works on an area rather than standing on the ground; draw it in a layer without sort`);
      return 0;
    }
    if (op.ground !== undefined) return integer(op.ground, `${p}.ground`);
    if (op.op === 'text') fail(`${p}.ground`, 'text in a layer with sort "ground" needs ground: the row it stands on');
    const y = whole(op.y, 0), turned = op.rotate === 90 || op.rotate === 270, scale = whole(op.scale, 1);
    const box = (w, h) => y + (turned ? w : h) * scale - 1;
    if (op.op === 'pixel') return y;
    if (op.op === 'line') return Math.max(y, whole(op.y2, y));
    if (op.op === 'polygon') return y + (Array.isArray(op.points) && op.points.length && op.points.length <= 256 ? Math.max(...op.points.map(pt => whole(pt?.[1], 0))) : 0);
    if (op.op === 'rect' || op.op === 'ellipse') return y + whole(op.h, 1) - 1;
    if (op.op === 'grid') return Array.isArray(op.rows) && typeof op.rows[0] === 'string' ? box(op.rows[0].length, op.rows.length) : y;
    const grid = typeof op.symbol === 'string' && own(symbols, op.symbol) ? symbols[op.symbol] : null;
    if (op.op === 'stamp') return grid ? box(grid.width, grid.height) : y;
    if (op.op === 'panel') return box(whole(op.w, 1), whole(op.h, 1));
    if (op.op === 'autotile') return grid ? y + grid.width / 2 - 1 : y;
    if (op.op === 'box') return y + Math.floor((whole(op.w, 2) + whole(op.d, 2)) / 2) + whole(op.h, 0) - 1;
    // copy: the copied rectangle, from a symbol or from an earlier frame (the canvas).
    const [sourceWidth, sourceHeight] = grid ? [grid.width, grid.height] : [width, height];
    return box(whole(op.w, sourceWidth - whole(op.sx, 0)), whole(op.h, sourceHeight - whole(op.sy, 0)));
  };
  // Charge the full span to the work budget, then paint only the pixels that reach the destination.
  function paintSpan(row, left, right, path, paint) {
    const length = right - left + 1;
    spend(length);
    if (row < 0 || row >= height) { clip(path, length); return; }
    const first = Math.max(0, left), last = Math.min(width - 1, right);
    const lost = length - Math.max(0, last - first + 1);
    if (lost) clip(path, lost);
    for (let px = first; px <= last; px++) paint(px, row);
  }
  const bandScratch = {};
  // Operations draw in list order; ground-sorted layers draw far to near and ties keep list order.
  // A part layer paints its transformed geometry first, then any canvas-space operations.
  function drawOps(data, ops, path, origins, bounds = null, sorted = false, instance = null, beneath = null) {
    // All operations in this list draw with the same frame or layer palette.
    let colours;
    // Conservative dirty bounds, including writes later erased. Global operations still see the complete buffer.
    const touch = (x, y) => {
      if (!bounds) return;
      if (x < bounds[0]) bounds[0] = x;
      if (y < bounds[1]) bounds[1] = y;
      if (x > bounds[2]) bounds[2] = x;
      if (y > bounds[3]) bounds[3] = y;
    };
    if (instance) {
      const { shapes, scale, dx, dy, signX, signY, residual } = instance;
      const projected = residual && (residual.some(Boolean) || !scale.every(Number.isInteger));
      for (const shape of shapes) {
        if (++operationCount > 20000) fail(instance.path, 'project exceeds 20,000 drawing operations');
        const c = color(shape.color, instance.path);
        const points = shape.points.map(([x,y]) => projected
          ? [signX * x * scale[0] + residual[0], signY * y * scale[1] + residual[1]]
          : [Math.round(x * scale[0]), Math.round(y * scale[1])]);
        const paint = (x, y) => {
          if (c[3]) touch(x, y);
          origins.paint(data, (y * width + x) * 4, c);
        };
        const span = projected
          ? (row, left, right) => paintSpan(dy + row, dx + left, dx + right, instance.path, paint)
          : (row, left, right) => paintSpan(dy + signY * row, dx + (signX > 0 ? left : -right), dx + (signX > 0 ? right : -left), instance.path, paint);
        const dot = (x,y) => span(y,x,x);
        if (points.length === 1) dot(Math.round(points[0][0]), Math.round(points[0][1]));
        else if (points.length === 2 && projected) sampledLine(points,dot);
        else if (points.length === 2) linePixels(...points[0], ...points[1], dot);
        else polygonSpans(points, shape.filled, spend, span);
      }
    }
    list(ops, path);
    const bands = spec.stableMotion && !checkGrids && !sorted && !instance
      ? paintBands(ops, data, width, bandScratch) : null;
    const order = ops.map((_, index) => index), refused = new Set();
    if (sorted) {
      // An operation a sorted layer cannot take is noted like any other broken one, before the layer draws, and
      // skipped; the rest still sort and are still checked.
      const rows = ops.map((op, index) => {
        const p = `${path}[${index}]`;
        try { return standingRow(op, p); } catch (error) { note(error, p); refused.add(index); return 0; }
      });
      order.sort((a, b) => rows[a] - rows[b] || a - b);
    }
    // Stamps in a particle frame use the same field names. Read each operation
    // as it is drawn and share the table for this list.
    const transform = ['scale', 'flipX', 'flipY', 'rotate'];
    let fields;
    for (const index of order) {
      // A budget, not a broken operation: it stops the check, joined to whatever was noted before it.
      if (++operationCount > 20000) fail(path, 'project exceeds 20,000 drawing operations');
      if (refused.has(index)) continue;
      const p = `${path}[${index}]`;
      const outer = drawing, kind = ops[index]?.op, before = work;
      drawing = { kind, path: p, before };
      try { drawOp(ops[index], p, index+1); } catch (error) { note(error, p); }
      drawing = outer;
      const cost = costs.get(kind);
      if (cost) { cost.pixels += work - before; cost.count++; } else costs.set(kind, { pixels: work - before, count: 1 });
    }
    bands?.finish();
    function drawOp(op, p, id) {
      object(op, p);
      fields ??= {
        pixel: ['x', 'y', 'color', 'ground'], rect: ['x', 'y', 'w', 'h', 'color', 'filled', 'ground'],
        ellipse: ['x', 'y', 'w', 'h', 'color', 'filled', 'ground'], line: ['x', 'y', 'x2', 'y2', 'color', 'ground'],
        polygon: ['x', 'y', 'points', 'color', 'filled', 'ground'],
        clear: ['x', 'y', 'w', 'h'], fill: ['x', 'y', 'color'],
        grid: ['x', 'y', 'rows', ...transform, 'remap', 'ground'],
        stamp: ['x', 'y', 'symbol', ...transform, 'remap', 'ground', 'turn'], replace: ['from', 'to'],
        text: ['x', 'y', 'text', 'color', 'align', 'spacing', 'lineHeight', ...transform, 'ground'],
        panel: ['x', 'y', 'symbol', 'w', 'h', 'slice', ...transform, 'remap', 'ground'],
        copy: ['x', 'y', 'from', 'symbol', 'sx', 'sy', 'w', 'h', ...transform, 'remap', 'ground'],
        autotile: ['x', 'y', 'symbol', 'mask', 'mode', 'remap', 'ground'],
        box: ['x', 'y', 'w', 'd', 'h', 'top', 'left', 'right', 'edge', 'ground'],
        tilemap: ['x', 'y', 'tile', 'rows', 'legend', 'outside', 'empty', 'classes', 'seed', 'layout'],
        outline: ['color', 'diagonal', 'position', 'width', 'directions'],
        dither: ['x', 'y', 'w', 'h', 'color', 'erase', 'density', 'direction', 'pattern', 'offset', 'seed', 'scale', 'over'],
        shade: ['x', 'y', 'w', 'h', 'points', 'steps', 'onto', 'below', 'shape', 'density', 'direction', 'pattern', 'offset', 'seed', 'scale', 'over'],
        reflect: ['x', 'y', 'w', 'h', 'line', 'own', 'color', 'reach', 'strength', 'wave', 'gap', 'smear', 'streaks', 'phase', 'seed', 'over', 'skip'],
        rewrite: ['x', 'y', 'w', 'h', 'rules', 'empty', 'steps', 'chance', 'limit', 'seed', 'rotate', 'mirror']
      };
      if (typeof op.op !== 'string' || !own(fields, op.op)) fail(`${p}.op`, typeof op.op === 'string' ? unknownName('operation', op.op, Object.keys(fields), OP_ALIASES) : `unknown operation ${JSON.stringify(op.op)}; operations: ${Object.keys(fields).join(', ')}`);
      object(op, p, ['op', ...fields[op.op]]);
      if (op.ground !== undefined && !sorted) fail(`${p}.ground`, 'ground orders a layer with sort "ground"; set sort on this layer, or remove ground');
      const x = integer(op.x ?? 0, `${p}.x`), y = integer(op.y ?? 0, `${p}.y`);
      let coverage;
      const put = (px, py, c, erase = false, mixed = false) => {
        if (px < 0 || py < 0 || px >= width || py >= height) { clip(p, 1, !erase && c[3]); return; }
        const at = (py * width + px) * 4;
        if (bands && c[3]) bands.mark(at / 4, c[3] === 255 ? id : -id, coverage?.(px-x));
        if (!erase && c[3]) touch(px, py);
        if (erase) { data.fill(0, at, at + 4); origins.set(at / 4, false); }
        else if (c[3] === 255) {
          // An opaque sample replaces all four channels, including a copied pixel's blend provenance.
          data[at] = c[0]; data[at + 1] = c[1]; data[at + 2] = c[2]; data[at + 3] = 255;
          origins.set(at / 4, mixed);
        } else origins.paint(data, at, c, 1, mixed);
      };
      // Palette characters, optionally remapped to other palette keys or colors for this operation only.
      const paletteSampler = () => {
        if (op.remap === undefined) {
          colours ??= Object.create(null);
          return char => char === '.' || char === ' ' ? null : (colours[char] ??= color(char, `${p}.rows`));
        }
        const remap = new Map(), cache = new Map();
        object(op.remap, `${p}.remap`);
        for (const [char, value] of Object.entries(op.remap)) {
          if (char.length !== 1 || char === '.' || char === ' ') fail(`${p}.remap.${char}`, 'remap keys are single grid characters other than dot or space');
          remap.set(char, color(value, `${p}.remap.${char}`));
        }
        return char => {
          if (char === '.' || char === ' ') return null;
          if (!cache.has(char)) cache.set(char, remap.get(char) ?? color(char, `${p}.rows`));
          return cache.get(char);
        };
      };
      // Draws a w x h source through flip, rotation and integer scale; flips happen before rotation. `shift` moves
      // the drawing by [dx, dy], given the scale, rotation and vertical flip (text alignment, and accents above the
      // first line).
      const drawCells = (w, h, sample, shift = () => [0, 0], mixedAt) => {
        const scale = integer(op.scale ?? 1, `${p}.scale`, 1, 16);
        const flipX = boolean(op.flipX ?? false, `${p}.flipX`), flipY = boolean(op.flipY ?? false, `${p}.flipY`);
        const rotate = integer(op.rotate ?? 0, `${p}.rotate`, 0, 270);
        if (rotate % 90) fail(`${p}.rotate`, 'expected 0, 90, 180 or 270 degrees clockwise');
        spend(w * h * scale * scale);
        if (checkGrids) return;
        if (origins.sizes) origins.side = scale;
        const [dx, dy] = shift({ scale, rotate, flipY }), left = x + dx, top = y + dy;
        for (let gy = 0; gy < h; gy++) for (let gx = 0; gx < w; gx++) {
          const c = sample(gx, gy);
          if (!c) continue;
          let px = flipX ? w - 1 - gx : gx, py = flipY ? h - 1 - gy : gy;
          if (rotate === 90) [px, py] = [h - 1 - py, px];
          else if (rotate === 180) [px, py] = [w - 1 - px, h - 1 - py];
          else if (rotate === 270) [px, py] = [py, w - 1 - px];
          const mixed = mixedAt?.(gx, gy);
          for (let sy = 0; sy < scale; sy++) for (let sx = 0; sx < scale; sx++) put(left + px * scale + sx, top + py * scale + sy, c, false, mixed);
        }
        if (origins.sizes) origins.side = 1;
      };
      // The canvas-anchored threshold field shared by dither and shade: a region from x/y (to the canvas edge unless w/h
      // say otherwise), a density or [from, to] ramp along a direction, and a pattern. The returned function visits
      // every pixel of the region, optionally limited by `inside(i, j, w, h)`, whose threshold is below the density.
      const densityField = (fallback, inside = null, region = null) => {
        const [left, top, w, h] = region ?? [x, y, integer(op.w ?? Math.max(1, width - x), `${p}.w`, 1, boxWidth), integer(op.h ?? Math.max(1, height - y), `${p}.h`, 1, boxHeight)];
        const ramp = Array.isArray(op.density);
        if (ramp && op.density.length !== 2) fail(`${p}.density`, 'expected a number from 0 to 1, or [from, to]');
        const [from, to] = ramp ? op.density : [op.density ?? fallback, op.density ?? fallback];
        number(from, `${p}.density${ramp ? '[0]' : ''}`, 0, 1); number(to, `${p}.density${ramp ? '[1]' : ''}`, 0, 1);
        if (op.direction !== undefined && !ramp) fail(`${p}.direction`, 'direction applies to a density ramp such as [0, 1]');
        const direction = op.direction ?? 'down';
        if (!['down', 'up', 'right', 'left', 'radial'].includes(direction)) fail(`${p}.direction`, 'expected down, up, right, left or radial');
        const pattern = op.pattern ?? 'bayer4', problem = patternProblem(pattern);
        if (problem) fail(`${p}.pattern${problem[0]}`, problem[1]);
        if (op.seed !== undefined && pattern !== 'noise' && pattern !== 'value') fail(`${p}.seed`, 'seed chooses the noise or value pattern; set pattern to noise or value');
        if (op.scale !== undefined && pattern !== 'value') fail(`${p}.scale`, 'scale sets the size of the value pattern\'s clumps; set pattern to value');
        const seed = integer(op.seed ?? 0, `${p}.seed`, 0, 2147483647), clumps = integer(op.scale ?? 4, `${p}.scale`, 1, 64);
        const threshold = ditherThreshold(pattern, op.offset === undefined ? [0, 0] : point(op.offset, `${p}.offset`), seed, clumps);
        return visit => {
          spend(w * h);
          for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
            if (inside && !inside(i, j, w, h)) continue;
            let s = 0;
            if (direction === 'radial') { const u = (i + 0.5) / w * 2 - 1, v = (j + 0.5) / h * 2 - 1; s = Math.min(1, Math.sqrt(u * u + v * v)); }
            else s = direction === 'down' ? (j + 0.5) / h : direction === 'up' ? 1 - (j + 0.5) / h : direction === 'right' ? (i + 0.5) / w : 1 - (i + 0.5) / w;
            const px = left + i, py = top + j;
            if (!(threshold(px, py) < from + (to - from) * s)) continue;
            if (px < 0 || py < 0 || px >= width || py >= height) { clip(p); continue; }
            visit(px, py);
          }
        };
      };
      // `over`: only pixels whose exact current colour is listed.
      const overSet = (key = 'over') => op[key] === undefined ? null : new Set((typeof op[key] === 'string' ? [op[key]] : list(op[key], `${p}.${key}`, 64)).map((value, i) => pixelId(color(value, typeof op[key] === 'string' ? `${p}.${key}` : `${p}.${key}[${i}]`), 0)));
      // One autotile tile at left/top: the four quarters that a neighbour mask selects from a template symbol two tiles
      // wide and three tall (see autotile.js). Blob masks are reduced (a diagonal counts only with both of its sides); a
      // corner tile's quarters are the inner quarters of the four cells it sits between.
      const drawTemplate = (grid, mask, mode, left, top, sample, where) => {
        const tile = grid.width / 2;
        if (!Number.isInteger(tile) || tile % 2 || grid.height !== tile * 3) fail(where, 'an autotile template is two tiles wide and three tall, with an even tile size');
        const pieces = tilePieces(mode, mask), q = tile / 2;
        spend(tile * tile);
        if (checkGrids) return;
        for (const [position, [ox, oy]] of [['tl', [0, 0]], ['tr', [q, 0]], ['bl', [0, q]], ['br', [q, q]]]) {
          if (!pieces[position]) continue;
          const [sx, sy] = templatePiece(tile, pieces[position].from, pieces[position].piece);
          for (let gy = 0; gy < q; gy++) for (let gx = 0; gx < q; gx++) { const c = sample(grid.rows[sy + gy][sx + gx]); if (c) put(left + ox + gx, top + oy + gy, c); }
        }
      };
      if (op.op === 'pixel') { spend(1); put(x, y, color(op.color, `${p}.color`)); }
      else if (['rect', 'ellipse', 'clear'].includes(op.op)) {
        const w = integer(op.w, `${p}.w`, 1, boxWidth), h = integer(op.h, `${p}.h`, 1, boxHeight);
        const c = op.op === 'clear' ? [0, 0, 0, 0] : color(op.color, `${p}.color`);
        const filled = op.filled === undefined ? true : boolean(op.filled, `${p}.filled`);
        spend(w * h);
        if (checkGrids) return;
        const inside = (i, j) => ((i + .5 - w / 2) / (w / 2)) ** 2 + ((j + .5 - h / 2) / (h / 2)) ** 2 <= 1;
        if (!bands && filled && (c[3] === 255 || op.op === 'clear') && w * h >= 256) {
          const middle = Math.ceil(w / 2), words = new Uint32Array(data.buffer, data.byteOffset, data.length / 4);
          // Reading and writing the same four bytes as a word also works on a big-endian engine.
          const ink = new Uint32Array(Uint8Array.from(c).buffer)[0];
          for (let j = 0; j < h; j++) {
            let inset = 0;
            if (op.op === 'ellipse') {
              // The original pixel-centre test is monotone up to the middle and symmetric beyond it.
              let high = middle;
              while (inset < high) {
                const mid = (inset + high) >>> 1;
                if (inside(mid, j)) high = mid; else inset = mid + 1;
              }
              if (inset === middle) continue;
            }
            const py = y + j, span = w - 2 * inset;
            const left = Math.max(0, x + inset), right = Math.min(width, x + w - inset);
            const drawn = py < 0 || py >= height ? 0 : Math.max(0, right - left);
            if (drawn < span) clip(p, span - drawn, c[3]);
            if (!drawn) continue;
            const first = py * width + left;
            words.fill(ink, first, first + drawn);
            origins.mask?.fill(0, first, first + drawn);
            origins.sizes?.fill(0, first, first + drawn);
            if (c[3]) { touch(left, py); touch(right - 1, py); }
          }
          return;
        }
        for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
          const draw = op.op === 'ellipse'
            ? inside(i, j) && (filled || !inside(i - 1, j) || !inside(i + 1, j) || !inside(i, j - 1) || !inside(i, j + 1))
            : filled || i === 0 || j === 0 || i === w - 1 || j === h - 1;
          if (draw) put(x + i, y + j, c, op.op === 'clear');
        }
      } else if (op.op === 'line') {
        const x2 = integer(op.x2, `${p}.x2`), y2 = integer(op.y2, `${p}.y2`), c = color(op.color, `${p}.color`);
        spend(Math.max(Math.abs(x2 - x), Math.abs(y2 - y)) + 1);
        const curve = motion?.paths.get(op);
        const mark = (px,py) => put(px,py,c);
        if (curve) sampledLine(curve,mark);
        else linePixels(x,y,x2,y2,mark);
      } else if (op.op === 'polygon') {
        const points = polygonPoints(op, p);
        const c = color(op.color, `${p}.color`), filled = boolean(op.filled ?? true, `${p}.filled`);
        const paint = (px, py) => put(px, py, c);
        const prepare = bands && filled && c[3] === 255
          ? (row, sides, cuts) => { coverage = coverageRow(row, sides, cuts); } : undefined;
        // A traced edge can miss a quadrant in the adjacent column. Count
        // its coverage without painting there, even across a one-cell gap
        // between spans. Never advance the crossing cursor twice for a cell.
        let last;
        const cover = (px, py) => {
          const i = py * width + px;
          if (px < 0 || px >= width || py < 0 || py >= height || i === last) return;
          bands.cover(i, coverage(px-x));
          last = i;
        };
        polygonSpans(motion?.paths.get(op) ?? points, filled, spend, (row, left, right) => {
          if (coverage) cover(left+x-1, row+y);
          paintSpan(row+y, left+x, right+x, p, paint);
          if (coverage) cover(right+x+1, row+y);
        }, prepare);
      } else if (op.op === 'grid' || op.op === 'stamp') {
        if (op.op === 'stamp' && typeof op.symbol !== 'string') fail(`${p}.symbol`, 'expected a string naming a symbol');
        const grid = op.op === 'grid' ? readRows(op.rows, `${p}.rows`, palette) : symbols[op.symbol];
        if (!grid) fail(`${p}.symbol`, `unknown symbol ${JSON.stringify(op.symbol)}`);
        const sample = paletteSampler();
        if (op.turn !== undefined) {
          object(op.turn, p+'.turn', ['source','angle','pivot','at','flipX']);
          const source = symbols[name(op.turn.source,p+'.turn.source')];
          if (!source) fail(p+'.turn.source','expected the original symbol of this turn');
          if (op.rotate || op.flipY || (op.scale ?? 1) !== 1 || ops.length !== 1 || instance)
            fail(p+'.turn','a turned stamp needs its own layer without another transform');
          const turn = { angle:integer(op.turn.angle,p+'.turn.angle',-360,360),
            pivot:point(op.turn.pivot,p+'.turn.pivot'), at:point(op.turn.at,p+'.turn.at'),
            flipX:boolean(op.turn.flipX ?? false,p+'.turn.flipX') };
          const {width:w,height:h,rows} = source;
          if (op.flipX) {
            turn.pivot[0] = w - 1 - turn.pivot[0];
            turn.at[0] = grid.width - 1 - turn.at[0];
            turn.angle = -turn.angle;
            turn.flipX = !turn.flipX;
          }
          spend(w*h);
          if (display) {
            const pixels = new Uint8ClampedArray(w*h*4);
            for (let j=0;j<h;j++) for (let i=0;i<w;i++) {
              const c = sample(rows[j][turn.flipX ? w-1-i : i]);
              if (c) pixels.set(c,4*(j*w+i));
            }
            turns.set(op, { pixels,w,h,turn });
          }
        }
        drawCells(grid.width, grid.height, (gx, gy) => sample(grid.rows[gy][gx]));
      } else if (op.op === 'panel') {
        // A symbol laid at any size, as a 9-slice: its corners stay as they are drawn, and what lies between the margins
        // repeats from the left and from the top, so a pattern in the middle keeps its pixels and is never stretched.
        const grid = symbols[name(op.symbol, `${p}.symbol`)];
        if (!grid) fail(`${p}.symbol`, `unknown symbol ${JSON.stringify(op.symbol)}`);
        const slice = op.slice;
        if (!Number.isInteger(slice) && !(Array.isArray(slice) && slice.length === 4)) fail(`${p}.slice`, 'expected the margin that keeps its corners, or [top, right, bottom, left]');
        const [top, right, bottom, left] = Array.isArray(slice) ? slice.map((side, i) => integer(side, `${p}.slice[${i}]`, 0, 512)) : Array(4).fill(integer(slice, `${p}.slice`, 0, 512));
        const along = (side, whole, before, after) => {
          const middle = whole - before - after, across = side === 'w';
          if (middle < 1) fail(`${p}.slice`, `the margins take ${before + after} ${across ? 'columns' : 'rows'} of a symbol ${whole} ${across ? 'wide' : 'tall'}; leave at least one between them to repeat`);
          const size = integer(op[side] ?? whole, `${p}.${side}`, 1, 4096);
          if (size < before + after) fail(`${p}.${side}`, `the corners alone are ${before + after} ${across ? 'wide' : 'tall'}; make it at least that`);
          return [size, i => i < before ? i : i >= size - after ? i - size + whole : before + (i - before) % middle];
        };
        const [w, column] = along('w', grid.width, left, right), [h, row] = along('h', grid.height, top, bottom), sample = paletteSampler();
        drawCells(w, h, (gx, gy) => sample(grid.rows[row(gy)][column(gx)]));
      } else if (op.op === 'text') {
        // Text in the built-in font. x is the block's left edge, its centre or its right edge, by `align`; y is the
        // top of the first line's capitals, and the accents of capitals in that line reach two rows above it.
        if (typeof op.text !== 'string' || !op.text.length || op.text.length > 512) fail(`${p}.text`, 'expected 1–512 characters');
        if (op.text.split('\n').length > 64) fail(`${p}.text`, 'at most 64 lines');
        const align = op.align ?? 'left';
        if (!['left', 'center', 'right'].includes(align)) fail(`${p}.align`, 'expected left, center or right');
        const spacing = integer(op.spacing ?? 1, `${p}.spacing`, 0, 16), lineHeight = integer(op.lineHeight ?? 10, `${p}.lineHeight`, 1, 64);
        const block = layoutText(op.text, { spacing, lineHeight, align }, message => fail(`${p}.text`, message)), c = color(op.color, `${p}.color`);
        if (block.width > 4096) fail(`${p}.text`, `a line is ${block.width} pixels wide; break it into lines`);
        // The accent rows above the first line (-block.top of them) end up on one side of the drawn block, by the
        // rotation and vertical flip. Only where that side is the top or the left does the block move back by them,
        // and alignment measures the letters without them, so the letters stay put whether or not a line has accents.
        drawCells(block.width, block.height, (gx, gy) => block.rows[gy][gx] === '#' ? c : null, ({ scale, rotate, flipY }) => {
          const accents = -block.top, across = rotate % 180 !== 0, first = !flipY !== (rotate === 90 || rotate === 180);
          const drawn = (across ? block.height - accents : block.width) * scale, back = first ? -accents * scale : 0;
          const aligned = align === 'center' ? -Math.floor(drawn / 2) : align === 'right' ? -drawn : 0;
          return across ? [aligned + back, 0] : [aligned, back];
        });
      } else if (op.op === 'copy') {
        // Copies a rectangle of a symbol (palette characters) or of an earlier frame (exact RGBA).
        if ((op.from === undefined) === (op.symbol === undefined)) fail(p, 'copy needs exactly one of from (an earlier frame) or symbol');
        let sourceWidth, sourceHeight, read, mixedAt;
        if (op.symbol !== undefined) {
          if (typeof op.symbol !== 'string') fail(`${p}.symbol`, 'expected a string naming a symbol');
          const grid = symbols[op.symbol];
          if (!grid) fail(`${p}.symbol`, `unknown symbol ${JSON.stringify(op.symbol)}`);
          const sample = paletteSampler();
          [sourceWidth, sourceHeight, read] = [grid.width, grid.height, (sx, sy) => sample(grid.rows[sy][sx])];
        } else {
          if (typeof op.from !== 'string' || !rendered.has(op.from)) fail(`${p}.from`, 'must name an earlier frame');
          // A frame copy keeps exact RGBA; remap swaps exact colours, named by project palette key or hex, for others.
          const previous = rendered.get(op.from), source = previous.data, swaps = new Map();
          take(previous);
          if (op.remap !== undefined) {
            object(op.remap, `${p}.remap`);
            if (Object.keys(op.remap).length > 256) fail(`${p}.remap`, 'at most 256 colours');
            for (const [key, value] of Object.entries(op.remap)) {
              const from = parseColor(key, palette, `${p}.remap.${key}`), id = pixelId(from, 0);
              if (!from[3]) fail(`${p}.remap.${key}`, 'frame copies skip transparent pixels; remap visible colours');
              if (swaps.has(id)) fail(`${p}.remap.${key}`, `another key already names ${toHex(from)}`);
              swaps.set(id, color(value, `${p}.remap.${key}`));
            }
          }
          [sourceWidth, sourceHeight, read] = [width, height, (sx, sy) => { const at = (sy * width + sx) * 4; return source[at + 3] ? swaps.get(pixelId(source, at)) ?? source.subarray(at, at + 4) : null; }];
          if (previous.blendMask) mixedAt = (sx, sy) => {
            const at = sy * width + sx;
            return previous.blendMask[at] && !swaps.has(pixelId(source, at * 4));
          };
        }
        const sx = integer(op.sx ?? 0, `${p}.sx`, 0, sourceWidth - 1), sy = integer(op.sy ?? 0, `${p}.sy`, 0, sourceHeight - 1);
        const w = integer(op.w ?? sourceWidth - sx, `${p}.w`, 1, sourceWidth - sx), h = integer(op.h ?? sourceHeight - sy, `${p}.h`, 1, sourceHeight - sy);
        drawCells(w, h, (gx, gy) => read(sx + gx, sy + gy), undefined, mixedAt && ((gx, gy) => mixedAt(sx + gx, sy + gy)));
      } else if (op.op === 'autotile') {
        // One tile of an autotile set. The autotile compiler emits one per frame, so editing the template redraws every tile.
        if (typeof op.symbol !== 'string') fail(`${p}.symbol`, 'expected a string naming a template symbol');
        const grid = symbols[op.symbol];
        if (!grid) fail(`${p}.symbol`, `unknown symbol ${JSON.stringify(op.symbol)}`);
        const mode = op.mode ?? 'blob';
        if (!AUTOTILE_MODES.includes(mode)) fail(`${p}.mode`, 'expected blob, cardinal or corner');
        drawTemplate(grid, integer(op.mask, `${p}.mask`, 0, mode === 'blob' ? 255 : 15), mode, x, y, paletteSampler(), `${p}.symbol`);
      } else if (op.op === 'box') {
        // An isometric box from the top-left of its bounds: a 2:1 top face whose right edge runs `w` pixels across and
        // left edge `d`, over a left and a right face `h` pixels tall. Each pixel belongs to the face its centre lies in
        // (tested on doubled coordinates, so on whole numbers), so edges step two pixels across for each one down and
        // boxes laid on a 2:1 grid meet with no gap or overlap. `edge` marks the top's front edges and the corner
        // between the sides. A face without a colour is left out; h 0 and a top alone is a floor diamond.
        const w = integer(op.w, `${p}.w`, 2, 512), d = integer(op.d, `${p}.d`, 2, 512), h = integer(op.h ?? 0, `${p}.h`, 0, 512);
        for (const [key, value] of [['w', w], ['d', d]]) if (value % 2) fail(`${p}.${key}`, 'expected an even number: a 2:1 edge runs two pixels across for each one down');
        const faces = ['top', 'left', 'right'].map(key => (op[key] === undefined ? null : color(op[key], `${p}.${key}`)));
        if (!faces.some(Boolean)) fail(`${p}.top`, 'give at least one face a colour: top, left or right');
        const edge = op.edge === undefined ? null : color(op.edge, `${p}.edge`), across = w + d, down = across / 2 + h;
        spend(across * down);
        // 0 top, 1 left, 2 right, -1 outside the box.
        const face = (i, j) => {
          if (i < 0 || j < 0 || i >= across || j >= down) return -1;
          const s = 2 * i + 4 * j + 3 - 2 * d, t = 4 * j - 2 * i + 2 * d + 1;
          if (s > 0 && s < 4 * w && t > 0 && t < 4 * d) return 0;
          const below = i < w ? t - 4 * d : s - 4 * w;
          return below > 0 && below < 4 * h ? (i < w ? 1 : 2) : -1;
        };
        for (let j = 0; j < down; j++) for (let i = 0; i < across; i++) {
          const f = face(i, j);
          if (f < 0 || !faces[f]) continue;
          const marked = edge && ((f === 0 && face(i, j + 1) > 0) || (f === 1 && face(i + 1, j) === 2));
          put(x + i, y + j, marked ? edge : faces[f]);
        }
      } else if (op.op === 'tilemap') {
        // A character map drawn from this recipe's symbols and autotile templates, with the legend, variants and rules of
        // scene tilemaps (see expandTilemap in autotile.js). Later operations see the composed result: dither over its
        // floor colours, rewrite rules at its corners, an outline around it.
        if (op.tile === undefined) fail(`${p}.tile`, 'expected [width, height]: the distance between cells in pixels');
        const tile = point(op.tile, `${p}.tile`);
        if (tile.some(n => n < 1 || n > CANVAS_SIDE)) fail(`${p}.tile`, `cells are 1–${CANVAS_SIDE} pixels wide and tall, as a scene tilemap's are`);
        // An iso map lays cells on a 2:1 diamond grid, back to front; each symbol stands on its diamond, bottoms aligned
        // and centred across, so a block taller than the tile rises above its cell.
        if (op.layout !== undefined && op.layout !== 'square' && op.layout !== 'iso') fail(`${p}.layout`, 'expected square or iso');
        const iso = op.layout === 'iso';
        if (iso && tile.some(n => n % 2)) fail(`${p}.tile`, 'an iso tile has an even width and height');
        const expanded = expandTilemap(op, { path: p, fail, kinds: ['symbol', 'template'], text: 'symbol', masked: kind => kind !== 'template', exists: (kind, key) => own(symbols, key) });
        // Corner tiles sit half a cell up and left of the cell they were found from: a template's cells say so with
        // mode, a symbol's with corner.
        if (expanded.cells.some(cell => cell.mode === 'corner' || cell.corner)) {
          if (iso) fail(`${p}.legend`, 'corner tiles sit where four square cells meet; an iso map takes symbols without autotile corner');
          if (tile.some(n => n % 2)) fail(`${p}.tile`, 'corner tiles sit where four cells meet, half a cell up and left of one; use an even cell width and height');
        }
        const sample = paletteSampler();
        const cells = iso ? isoLayout(expanded.cells, expanded.rows, tile) : expanded.cells.map(cell => ({ ...cell, left: cell.x * tile[0], top: cell.y * tile[1] }));
        for (const cell of cells) {
          const grid = symbols[cell.name];
          if (cell.kind === 'template') {
            if (iso) fail(`${p}.legend`, `template ${JSON.stringify(cell.name)} draws square tiles; an iso map takes symbols`);
            drawTemplate(grid, cell.mask, cell.mode, x + cell.left, y + cell.top, sample, `${p}.legend: template ${JSON.stringify(cell.name)}`); continue;
          }
          const left = x + cell.left + (iso ? Math.floor((tile[0] - grid.width) / 2) : 0), top = y + cell.top + (iso ? tile[1] - grid.height : 0);
          spend(grid.width * grid.height);
          for (let gy = 0; gy < grid.height; gy++) for (let gx = 0; gx < grid.width; gx++) { const c = sample(grid.rows[gy][gx]); if (c) put(left + gx, top + gy, c); }
        }
      } else if (op.op === 'outline') {
        // Outside rings surround the visible pixels drawn so far in this buffer (frame or layer); inside rings recolor
        // its edge pixels. `directions` marks, on a 3×3 grid centred on a visible pixel, the sides that get the line:
        // an outside line appears there, an inside line recolors pixels whose neighbour there is transparent.
        const c = color(op.color, `${p}.color`);
        if (op.diagonal !== undefined && op.directions !== undefined) fail(`${p}.directions`, 'use directions or diagonal, not both');
        const diagonal = boolean(op.diagonal ?? false, `${p}.diagonal`), position = op.position ?? 'outside';
        if (!['outside', 'inside', 'middle'].includes(position)) fail(`${p}.position`, 'expected outside, inside or middle');
        const size = integer(op.width ?? 1, `${p}.width`, 1, 8);
        const square = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]];
        let around = diagonal ? square : [[0, -1], [-1, 0], [1, 0], [0, 1]];
        if (op.directions !== undefined) {
          const rows = list(op.directions, `${p}.directions`, 3);
          if (rows.length !== 3 || rows.some(row => typeof row !== 'string' || !/^[x.]{3}$/.test(row)) || rows[1][1] !== '.' || !rows.join('').includes('x')) fail(`${p}.directions`, 'expected three rows of three x or . characters, with a . in the centre and at least one x');
          around = rows.flatMap((row, dy) => [...row].flatMap((mark, dx) => (mark === 'x' ? [[dx - 1, dy - 1]] : [])));
        }
        spend(width * height * size);
        const solid = new Uint8Array(width * height), paint = new Uint8Array(width * height);
        for (let i = 0; i < solid.length; i++) solid[i] = data[i * 4 + 3] ? 1 : 0;
        if (!solid.includes(1)) hollow.push(p);
        const within = (px, py) => px >= 0 && py >= 0 && px < width && py < height;
        const outer = position === 'inside' ? 0 : position === 'outside' ? size : Math.ceil(size / 2);
        const inner = position === 'outside' ? 0 : position === 'inside' ? size : Math.floor(size / 2);
        // A diagonal advances 1/√2 pixels per cross and 2/√2 per square.
        // Mix them to approximate a round pen. Explicit kernels stay exact.
        const round = spec.stableRims && op.diagonal === undefined && op.directions === undefined;
        const kernel = (ring, count) => round && ring < Math.round(count * (Math.SQRT2 - 1)) ? square : around;
        const grown = solid.slice(), open = solid.map(v => 1 - v);
        for (let ring = 0; ring < outer; ring++) {
          const neighbours = kernel(ring, outer);
          const next = [];
          for (let py = 0; py < height; py++) for (let px = 0; px < width; px++) {
            if (!grown[py * width + px] && neighbours.some(([dx, dy]) => within(px - dx, py - dy) && grown[(py - dy) * width + px - dx])) next.push(py * width + px);
          }
          for (const i of next) { grown[i] = 1; paint[i] = 1; }
        }
        // The canvas edge does not count as transparent, so a shape cut by the canvas gets no line there.
        for (let ring = 0; ring < inner; ring++) {
          const neighbours = kernel(ring, inner);
          const next = [];
          for (let py = 0; py < height; py++) for (let px = 0; px < width; px++) {
            if (solid[py * width + px] && !open[py * width + px] && neighbours.some(([dx, dy]) => within(px + dx, py + dy) && open[(py + dy) * width + px + dx])) next.push(py * width + px);
          }
          for (const i of next) { open[i] = 1; paint[i] = 1; }
        }
        for (let i = 0; i < paint.length; i++) if (paint[i]) {
          if (c[3]) touch(i % width, Math.floor(i / width));
          origins.paint(data, i * 4, c);
        }
      } else if (op.op === 'dither') {
        // Ordered dither: draws `color` (or erases) where the canvas-anchored pattern's threshold is below the density.
        const erase = boolean(op.erase ?? false, `${p}.erase`);
        if (erase === (op.color !== undefined)) fail(p, 'dither needs a color, or erase: true to clear pixels');
        const c = erase ? null : color(op.color, `${p}.color`), field = densityField(0.5), over = overSet();
        field((px, py) => { if (!over || over.has(pixelId(data, (py * width + px) * 4))) put(px, py, c, erase); });
      } else if (op.op === 'shade') {
        // Moves every pixel of the region `steps` along its colour's ramp (negative darkens), clamped at the ramp's ends,
        // so a shadow or a pool of light keeps the palette whatever it falls on. Colours on no ramp stay as they are. The
        // density field gives a dithered edge; shape "ellipse" keeps to the ellipse inside the region.
        if (!ramps.length) fail(p, 'shade moves colours along the recipe\'s ramps; declare ramps, lists of palette keys from dark to light');
        const lit = op.onto === undefined ? undefined : ramps.find(keys => keys.includes(op.onto));
        if (op.onto !== undefined && !lit) fail(`${p}.onto`, 'expected a palette key on one of the ramps: the colour of the light, with darker and lighter tones of it beside it');
        const steps = integer(op.steps ?? (lit ? 0 : -1), `${p}.steps`, -8, 8);
        if (!steps && !lit) fail(`${p}.steps`, 'expected a nonzero number of steps: negative darkens, positive lightens');
        const below = boolean(op.below ?? false, `${p}.below`);
        if (below && !beneath) fail(`${p}.below`, 'below reads the layers under this one, so it goes in a layer\'s ops; frame ops see their own drawing without it');
        const shape = op.shape ?? 'rect';
        if (!['rect', 'ellipse'].includes(shape)) fail(`${p}.shape`, 'expected rect or ellipse, or points for any other outline');
        let inside = shape === 'ellipse' ? (i, j, w, h) => ((i + .5 - w / 2) / (w / 2)) ** 2 + ((j + .5 - h / 2) / (h / 2)) ** 2 <= 1 : null, region = null;
        if (op.points !== undefined) {
          for (const key of ['w', 'h', 'shape']) if (op[key] !== undefined) fail(`${p}.${key}`, 'points give the region itself');
          // Corners need not be whole numbers.
          const whole = at => Array.isArray(at) ? at.map(n => Number.isFinite(n) ? Math.round(n) : n) : at;
          const corners = polygonPoints({ ...op, points: Array.isArray(op.points) ? op.points.map(whole) : op.points }, p), xs = corners.map(at => at[0]), ys = corners.map(at => at[1]);
          const left = Math.min(...xs), top = Math.min(...ys), w = Math.max(...xs) - left + 1, h = Math.max(...ys) - top + 1;
          if (w > boxWidth || h > boxHeight) fail(`${p}.points`, `expected a region of at most ${boxWidth} by ${boxHeight} pixels`);
          const cells = new Uint8Array(w * h);
          polygonSpans(corners, true, spend, (row, first, last) => { for (let px = Math.max(first, left); px <= Math.min(last, left + w - 1); px++) cells[(row - top) * w + px - left] = 1; });
          inside = (i, j) => cells[j * w + i];
          region = [x + left, y + top, w, h];
        }
        const shift = lit ? rampOnto(activePalette, lit) : rampShifter(activePalette, ramps), field = densityField(1, inside, region), over = overSet();
        field((px, py) => {
          const at = (py * width + px) * 4;
          let from = data, i = at;
          if (below && !data[at + 3]) {
            const bx = px + beneath.lx, by = py + beneath.ly;
            if (bx < 0 || by < 0 || bx >= width || by >= height) return;
            from = beneath.data; i = (by * width + bx) * 4;
          }
          const id = pixelId(from, i);
          if (!id || (over && !over.has(id))) return;
          const next = shift(id, steps);
          if (next) { if (from !== data) touch(px, py); data.set(next, at); origins.set(at / 4, false); }
        });
      } else if (op.op === 'reflect') {
        // Mirrors what stands above the waterline into the water below it (see reflect.js). In a layer it also sees the
        // layers under this one, so the water, what stands by it and its reflection can be three layers; `own` keeps to
        // this layer's drawing, for one thing that floats.
        const slanted = op.line !== undefined;
        if (slanted === (op.y !== undefined)) fail(p, 'reflect needs its waterline: y, or line for one that slants');
        const line = slanted ? list(op.line, `${p}.line`, 64).map((value, i) => point(value, `${p}.line[${i}]`)) : [[0, integer(op.y, `${p}.y`, 1, height - 1)]];
        if (slanted) {
          if (line.length < 2) fail(`${p}.line`, 'expected 2 to 64 points from left to right');
          line.forEach(([lx, ly], i) => {
            if (ly < 1 || ly > height - 1 || lx < 0 || lx > width - 1) fail(`${p}.line[${i}]`, `expected a point on the canvas, its y from 1 to ${height - 1}`);
            if (i && lx <= line[i - 1][0]) fail(`${p}.line[${i}]`, 'the points run from left to right, each x greater than the last');
          });
          for (const key of ['x', 'w']) if (op[key] !== undefined) fail(`${p}.${key}`, 'line gives the columns itself, from its first point to its last');
        }
        const rx = slanted ? line[0][0] : integer(op.x ?? 0, `${p}.x`, 0, width - 1), rw = slanted ? line.at(-1)[0] - rx + 1 : integer(op.w ?? width - rx, `${p}.w`, 1, width - rx);
        // The waterline's row at each column, and the highest and lowest of them.
        const shore = Int32Array.from({ length: rw }, (_, i) => {
          const k = line.findIndex(each => each[0] >= rx + i);
          if (!slanted || k < 1) return line[0][1];
          const [ax, ay] = line[k - 1], [bx, by] = line[k];
          return Math.round(ay + (by - ay) * (rx + i - ax) / (bx - ax));
        });
        const high = shore.reduce((a, b) => Math.min(a, b)), low = shore.reduce((a, b) => Math.max(a, b));
        const rh = integer(op.h ?? height - high, `${p}.h`, 1, height - high), own = boolean(op.own ?? false, `${p}.own`);
        const water = color(op.color, `${p}.color`), over = overSet(), skip = overSet('skip');
        const reach = integer(op.reach ?? Math.min(low, rh * 2), `${p}.reach`, 1, low), candidates = Object.keys(activePalette).map(key => color(key, p)).filter(c => c[3] === 255);
        const seen = (px, py, through = true) => {
          const at = (py * width + px) * 4;
          if (data[at + 3] || !beneath || !through) return [data, at];
          const bx = px + beneath.lx, by = py + beneath.ly;
          return bx < 0 || by < 0 || bx >= width || by >= height ? [data, at] : [beneath.data, (by * width + bx) * 4];
        };
        const wet = boolean(op.streaks ?? false, `${p}.streaks`), smear = integer(op.smear ?? (wet ? Math.min(32, Math.round(reach / 6)) : 0), `${p}.smear`, 0, 32);
        spend(rw * rh * (smear ? 6 * smear + 5 : 2));
        // On a slant a column may be read after the one beside it was painted, so what is painted waits for the end.
        const strokes = [];
        (wet ? streaks : reflection)({ w: rw, h: rh, reach, smear, water, candidates: candidates.length ? candidates : [water], spend, seed: integer(op.seed ?? 0, `${p}.seed`, 0, 2147483647), phase: number(op.phase ?? 0, `${p}.phase`, 0, 1),
          strength: number(op.strength ?? 0.35, `${p}.strength`, 0, 1), wave: number(op.wave ?? 2, `${p}.wave`, 0, 16), gap: number(op.gap ?? 0.3, `${p}.gap`, 0, 1),
          read: (i, up) => {
            const px = Math.max(0, Math.min(width - 1, rx + i)), py = shore[Math.max(0, Math.min(rw - 1, i))] - 1 - up;
            if (py < 0) return null;
            const [from, at] = seen(px, py, !own);
            return from[at + 3] < 128 || skip?.has(pixelId(from, at)) ? null : from.subarray(at, at + 4);
          }
        }, (i, j, c, from = i) => { const py = shore[Math.max(0, Math.min(rw - 1, from))] + j; if (py >= shore[i] && py < height && (!over || over.has(pixelId(...seen(rx + i, py))))) strokes.push(rx + i, py, c); });
        for (let k = 0; k < strokes.length; k += 3) put(strokes[k], strokes[k + 1], strokes[k + 2]);
      } else if (op.op === 'rewrite') {
        // Markov-style rules: small palette grids matched against exact RGBA and replaced in place (see craft.js).
        const rx = integer(op.x ?? 0, `${p}.x`, 0, width - 1), ry = integer(op.y ?? 0, `${p}.y`, 0, height - 1);
        const rw = integer(op.w ?? width - rx, `${p}.w`, 1, width - rx), rh = integer(op.h ?? height - ry, `${p}.h`, 1, height - ry);
        if (op.empty !== undefined && (typeof op.empty !== 'string' || op.empty.length !== 1 || op.empty === '.' || op.empty === ' ' || own(palette, op.empty))) fail(`${p}.empty`, 'choose one character that is not a dot, space or palette key to stand for transparent pixels');
        list(op.rules, `${p}.rules`, 16);
        if (!op.rules.length) fail(`${p}.rules`, 'expected 1–16 rules');
        const turns = { rotate: boolean(op.rotate ?? false, `${p}.rotate`), mirror: boolean(op.mirror ?? false, `${p}.mirror`) };
        const rules = op.rules.map((rule, r) => {
          const rp = `${p}.rules[${r}]`;
          object(rule, rp, ['match', 'replace']);
          const cells = key => {
            const rows = list(rule[key], `${rp}.${key}`, 8), w = typeof rows[0] === 'string' ? rows[0].length : 0;
            if (!rows.length || w < 1 || w > 8) fail(`${rp}.${key}`, 'expected 1–8 rows of 1–8 characters');
            return { w, h: rows.length, cells: rows.flatMap((row, j) => {
              if (typeof row !== 'string' || row.length !== w) fail(`${rp}.${key}[${j}]`, `all rows must be ${w} characters wide`);
              return [...row].map(char => {
                if (char === '.' || char === ' ') return -1;
                if (char === op.empty) return 0;
                if (char.length !== 1 || !own(palette, char)) fail(`${rp}.${key}[${j}]`, `unknown palette character ${JSON.stringify(char)}${op.empty === undefined ? '; set empty to match or erase transparent pixels' : ''}`);
                return pixelId(color(char, `${rp}.${key}[${j}]`), 0);
              });
            }) };
          };
          const match = cells('match'), replace = cells('replace');
          if (match.w !== replace.w || match.h !== replace.h) fail(`${rp}.replace`, 'replace must be the same size as match');
          if (replace.cells.every(v => v < 0)) fail(`${rp}.replace`, 'replace keeps every pixel; use palette keys or the empty character');
          return ruleVariants({ w: match.w, h: match.h, match: match.cells, replace: replace.cells }, turns);
        });
        const steps = integer(op.steps ?? 1, `${p}.steps`, 1, 64), seed = integer(op.seed ?? 0, `${p}.seed`, 0, 2147483647);
        const chance = op.chance === undefined ? 1 : number(op.chance, `${p}.chance`, 0, 1), limit = op.limit === undefined ? Infinity : integer(op.limit, `${p}.limit`, 1, FRAME_PIXELS);
        const ids = idsOf(data);
        for (const index of rewriteIds(ids, width, height, rules, { x: rx, y: ry, w: rw, h: rh, steps, chance, limit, seed, spend })) {
          touch(index % width, Math.floor(index / width));
          data.set(colorOf(ids[index]), index * 4);
          origins.set(index, false);
        }
      } else if (op.op === 'replace') {
        const from = color(op.from, `${p}.from`), to = color(op.to, `${p}.to`);
        spend(width * height);
        for (let i = 0; i < data.length; i += 4) if (from.every((c, j) => data[i + j] === c)) {
          touch(i / 4 % width, Math.floor(i / 4 / width));
          data.set(to, i);
          origins.set(i / 4, false);
        }
      } else if (op.op === 'fill') {
        if (x < 0 || y < 0 || x >= width || y >= height) fail(p, 'fill seed must be inside the canvas');
        const c = color(op.color, `${p}.color`), target = data.slice((y * width + x) * 4, (y * width + x) * 4 + 4);
        const visited = new Uint8Array(width * height), stack = [y * width + x];
        spend(width * height);
        while (stack.length) {
          const at = stack.pop();
          if (visited[at]) continue;
          visited[at] = 1;
          if (!target.every((v, j) => data[at * 4 + j] === v)) continue;
          data.set(c, at * 4);
          origins.set(at, false);
          const px = at % width, py = Math.floor(at / width);
          touch(px, py);
          if (px > 0) stack.push(at - 1); if (px + 1 < width) stack.push(at + 1);
          if (py > 0) stack.push(at - width); if (py + 1 < height) stack.push(at + width);
        }
      }
    }
  }
  let elapsed = 0;
  let borrowed = checkGrids ? new Uint8ClampedArray(0) : null;
  const frames = checked(() => spec.frames.map((frame, index) => {
    const metrics = inkSamples && new Map();
    if (metrics) inkSamples.push(metrics);
    function readInk(data, bounds, key, ops) {
      // A nested polygon painting or changing cel, never a static stamp,
      // tile field, hand-authored grid, nor an explicit outline operation.
      const cel = ops?.length === 1 && ops[0]?.op === 'stamp';
      const eligible = cel || (ops?.[0]?.op === 'polygon' &&
        ops.slice(1).some(o => o?.op === 'polygon') && !ops.some(o => o?.op === 'outline'));
      if (!metrics && !eligible) return;
      const id = eligible && groups && `${groups[index]}:${cel ? 'stamp' : 'paint'}:${key}`;
      const rule = id && rules.get(id);
      if (!metrics && !learning && !rule) return;
      let pool;
      if (id && learning) {
        if (!learning.pools.has(id)) learning.pools.set(id, { votes: new Map(), cel, stamp: ops[0].symbol });
        pool = learning.pools.get(id);
        if (!cel || pool.stamp !== ops[0].symbol) pool.painted = true;
      }
      const sample = sampleInk(data, width, bounds, pool, rule, metrics);
      if (sample) metrics.set(key, sample);
    }
    const p = `project.frames[${index}]`;
    // A field a frame doesn't have is noted like a broken operation and the frame is read without it, so the same
    // reply still names what else is wrong: another frame's operations, an animation that lists a missing frame.
    try { object(frame, p, ['name', 'duration', 'time', 'from', 'translate', 'wrap', 'flipX', 'flipY', 'palette', 'anchor', 'points', 'groups', 'tile', 'ops', 'layers', 'pixels']); }
    catch (error) { if (!isObject(frame) || !error.message.includes('unknown field')) throw error; note(error, p); }
    const frameName = name(frame.name, `${p}.name`);
    if (frameNames.has(frameName.toLowerCase())) fail(`${p}.name`, `duplicate frame ${frameName}; names must also be unique ignoring case`);
    frameNames.add(frameName.toLowerCase());
    const duration = integer(frame.duration ?? 100, `${p}.duration`, 1, 60000);
    const time = integer(frame.time ?? elapsed, `${p}.time`, 0, trackLimit);
    elapsed += duration;
    const clock=clocks?.[index], history=feedback?.[index];
    const materialTime=frame.time ?? clock?.time ?? time;
    if (frame.groups !== undefined) {
      object(frame.groups, `${p}.groups`);
      if (Object.keys(frame.groups).length > 64) fail(`${p}.groups`, 'at most 64 layer groups per frame');
      for (const [key, offset] of Object.entries(frame.groups)) {
        name(key, `${p}.groups.${key}`); point(offset, `${p}.groups.${key}`);
      }
    }
    let overrides = null;
    if (frame.palette !== undefined) {
      overrides = paletteOverride(frame.palette, palette, `${p}.palette`, 'frame palettes recolor keys declared in the project palette');
    }
    activePalette = overrides ? { ...palette, ...overrides } : palette;
    if (overrides && Object.keys(overrides).length && ![frame.ops, frame.layers, frame.pixels].some(list => Array.isArray(list) && list.length)) idlePalettes.push([frameName, typeof frame.from === 'string' ? frame.from : undefined]);
    const frameAnchor = frame.anchor === undefined ? projectAnchor : point(frame.anchor, `${p}.anchor`);
    let points = null;
    if (frame.points !== undefined) {
      object(frame.points, `${p}.points`);
      if (Object.keys(frame.points).length > 64) fail(`${p}.points`, 'at most 64 named points per frame');
      points = Object.fromEntries(Object.entries(frame.points).map(([key, value]) => [name(key, `${p}.points.${key}`), point(value, `${p}.points.${key}`)]));
    }
    const tile = frame.tile === undefined ? null : tileFacts(frame.tile, `${p}.tile`, width, height);
    let normals = options.normals ? new Uint8ClampedArray(width*height*4) : null;
    let data = borrowed ? borrowed.fill(0) : new Uint8ClampedArray(width * height * 4), owner = ownerNames && new Uint16Array(width * height);
    let origins = new Origins(width * height);
    taken = new Set();
    if (frame.from !== undefined) {
      if (typeof frame.from !== 'string' || !rendered.has(frame.from)) fail(`${p}.from`, 'must name an earlier frame');
      take(rendered.get(frame.from));
      data.set(rendered.get(frame.from).data);
      if (normals) normals.set(rendered.get(frame.from).normals);
      origins = new Origins(width * height, rendered.get(frame.from).blendMask, rendered.get(frame.from).cellSizes);
      owner?.set(rendered.get(frame.from).owners);
    } else if (!checkGrids && background.some(Boolean)) {
      fillColor(data, background);
      if (owner && background[3]) owner.fill(ownerId('background'));
    }
    const translate = frame.translate ?? [0, 0];
    list(translate, `${p}.translate`, 2);
    if (translate.length !== 2) fail(`${p}.translate`, 'expected [x, y]');
    const dx = integer(translate[0], `${p}.translate[0]`), dy = integer(translate[1], `${p}.translate[1]`);
    const flipX = boolean(frame.flipX ?? false, `${p}.flipX`), flipY = boolean(frame.flipY ?? false, `${p}.flipY`);
    const wrap = boolean(frame.wrap ?? false, `${p}.wrap`);
    if (dx || dy || flipX || flipY) {
      const transformed = new Uint8ClampedArray(data.length), moved = owner && new Uint16Array(owner.length);
      const movedOrigins = new Origins(width * height);
      const turned = normals && new Uint8ClampedArray(normals.length);
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        let px = (flipX ? width - 1 - x : x) + dx, py = (flipY ? height - 1 - y : y) + dy;
        if (wrap) { px = ((px % width) + width) % width; py = ((py % height) + height) % height; }
        if (px >= 0 && py >= 0 && px < width && py < height) {
          transformed.set(data.subarray((y * width + x) * 4, (y * width + x) * 4 + 4), (py * width + px) * 4);
          if (moved) moved[py * width + px] = owner[y * width + x];
          if (turned && normals[(y*width+x)*4+3]) {
            const at = (y*width+x)*4, to = (py*width+px)*4;
            turned.set(normals.subarray(at,at+4),to);
            if (flipX) turned[to] = 256-turned[to];
            if (flipY) turned[to+1] = 256-turned[to+1];
          }
          if (origins.mask?.[y * width + x]) movedOrigins.set(py * width + px, true);
          if (origins.sizes) movedOrigins.sizes[py * width + px] = origins.sizes[y * width + x];
        } else if (data[(y * width + x) * 4 + 3]) clip(`${p}.translate`);
      }
      data = transformed; owner = moved; origins = movedOrigins; normals = turned;
    }
    // Frame operations may draw anywhere and erase: what they changed is theirs.
    const unchanged = owner && frame.ops?.length ? data.slice() : null;
    drawOps(data, frame.ops ?? [], `${p}.ops`, origins);
    if ((learning || rules.size || metrics) && frame.ops?.length && !background[3] && frame.from === undefined)
      readInk(data,[0,0,width-1,height-1],'frame.ops',frame.ops);
    if (unchanged) {
      const id = ownerId('frame.ops');
      for (let at = 0; at < owner.length; at++) {
        const i = at * 4;
        if (data[i] !== unchanged[i] || data[i + 1] !== unchanged[i + 1] || data[i + 2] !== unchanged[i + 2] || data[i + 3] !== unchanged[i + 3]) owner[at] = data[i + 3] ? id : 0;
      }
    }
    list(frame.layers ?? [], `${p}.layers`, 64);
    const canvas = [0,0,width-1,height-1], surfaces = [];
    const flatFrame = !frame.layers?.length && (frame.from === undefined || frame.ops?.length);
    if (normals && !flatFrame && (frame.ops?.length || (frame.from === undefined && background[3]))) {
      normals.fill(0);
      paintNormals(normals,data,width,canvas);
    }
    const depth = capture ? depthFrame(width, height, frame, data, options.depth) : null;
    const framePalette = activePalette, layerPalettes = [];
    // The native compositor owns the edit grid. Save separate paint only
    // where the screen compositor can use a more precise placement.
    const source = original[index], corrections = [], planes = [];
    const retain = display && !noted.length && (spec.stableMotion || frame.ops?.[0]?.turn ||
      frame.layers?.some(l => l?.ops?.[0]?.turn));
    let moving = false;
    function place(raw, layer, image, bounds, lx, ly, opacity, instance, clipped, key, filtered = false, finish) {
      const first = layer.ops?.[0], op = raw.ops?.[0];
      const [dx, dy] = instance || layer === frame ? [0, 0] : layerOffset(raw, source.groups, p, true);
      const x = dx + (op?.x ?? 0), y = dy + (op?.y ?? 0);
      if (!filtered && turns.has(first)) {
        const { pixels, w, h, turn } = turns.get(first);
        const turned=turnTexture(pixels,w,h,x,y,turn,opacity);
        planes.push(finish ? finishTexture(turned,finish) : turned);
        moving = true;
        return;
      }
      if (bounds[2] < 0) return;
      const single = !instance && layer.ops?.length === 1 && ['stamp','grid','pixel','rect','ellipse'].includes(first?.op);
      // A stack of integer-aligned marks moves as one cel. Their individual
      // offsets were already snapped together with the group in motionPlan.
      const group = !instance && (dx !== lx || dy !== ly) && raw.ops?.every(o =>
        ['stamp','grid','pixel','rect','ellipse'].includes(o?.op) && Number.isInteger(o.x ?? 0) && Number.isInteger(o.y ?? 0));
      const tx = single ? x - (first.x ?? 0) : group ? dx : lx;
      const ty = single ? y - (first.y ?? 0) : group ? dy : ly;
      const cel = texture(image, width, bounds, tx, ty, opacity);
      let placed;
      if (!filtered && spec.stableMotion && !noted.length && !layer.palette && !frame.palette && !layer.sort &&
          !instance && !clipped && !dx && !dy && first && ['polygon','line'].includes(first.op) && !raw.ops.some(o => o?.op === 'reflect' || o?.below === true)) {
        if (key) {
          const ref = references.get(key);
          if (!ref) references.set(key, {ops: raw.ops, cel:finish?.original ?? cel});
          else {
            const transform = rigidMotion(ref.ops, raw.ops);
            if (transform) placed = {...ref.cel, opacity, motion: transform};
          }
        }
        if (!placed && raw.ops.length > 1) {
          const grid = localGrid(raw.ops, source.points);
          if (grid) placed = localTexture(grid, spec, bounds, opacity, cel);
        }
      }
      moving ||= !!placed || tx !== lx || ty !== ly;
      planes.push(placed && finish ? finishTexture(placed,{...finish,fallback:cel}) : placed ?? cel);
    }
    if (retain) {
      const box = [0, 0, width-1, height-1];
      if (!frame.from && frame.ops?.length && (!background[3] || turns.has(frame.ops[0]))) {
        if (background[3]) planes.push({ pixels: Uint8ClampedArray.from(background), background: true });
        place(source, frame, data, box, 0, 0, 1, null, clippedSamples > 0, framePalette);
      } else if (frame.from || frame.ops?.length || background[3]) planes.push(texture(data, width, box));
    }
    // Reuse a layer scratch buffer; clear only dirty rows after compositing. Empty layers allocate nothing extra.
    const pixels = (frame.layers ?? []).length ? new Uint8ClampedArray(data.length) : null;
    const layerOrigins = new Origins(width * height);
    const order = layerOrder(frame.layers ?? [], depthRules, `${p}.layers`, fail);
    if (materials) {
      const seen = new Set();
      const subjects = new Set([...materials.values()].flatMap(m=>m.react ? m.affects ?? [] : []));
      for (const m of materials.values()) if (typeof m.physics?.support==='string') subjects.add(m.physics.support);
      for (const li of order) {
        const key = frame.layers[li]?.name, rule = materials.get(key);
        if ((rule || subjects.has(key)) && seen.has(key)) fail(`${p}.layers[${li}].name`,'a material needs a unique layer name');
        if (rule?.affects?.some(other => seen.has(other))) fail(`${p}.layers[${li}]`,`draw "${key}" before the layers it affects, or use depth to set the order`);
        seen.add(key);
      }
    }
    let stored = 0;
    for (const li of order) {
      const layer = frame.layers[li];
      const lp = `${p}.layers[${li}]`;
      object(layer, lp, ['name', 'visible', 'opacity', 'x', 'y', 'group', 'palette', 'sort', 'ops', 'part', 'flipX', 'flipY', 'scale', 'delay']);
      if (layer.sort !== undefined && layer.sort !== 'ground') fail(`${lp}.sort`, 'expected "ground": draw this layer\'s operations far to near by the row each stands on');
      if (layer.name !== undefined) name(layer.name, `${lp}.name`);
      // A layer palette recolors keys for this layer's drawing only, on top of the frame's palette, so one layer can
      // flash or cycle while other drawing that shares the key keeps its colour.
      let layerOverrides = null;
      if (layer.palette !== undefined) {
        layerOverrides = paletteOverride(layer.palette, palette, `${lp}.palette`, 'layer palettes recolor keys declared in the project palette');
        layerPalettes.push({ layer: layer.name ?? li, palette: layerOverrides });
      }
      activePalette = layerOverrides ? { ...framePalette, ...layerOverrides } : framePalette;
      const visible = boolean(layer.visible ?? true, `${lp}.visible`), opacity = layer.opacity ?? 1;
      if (typeof opacity !== 'number' || !Number.isFinite(opacity) || opacity < 0 || opacity > 1) fail(`${lp}.opacity`, 'expected a number from 0 to 1');
      let [lx, ly] = layerOffset(layer, frame.groups, lp), instance = null;
      if (layer.part !== undefined) {
        const shapes = parts.get(name(layer.part, `${lp}.part`));
        if (!shapes) fail(`${lp}.part`, `unknown polygon part "${layer.part}"`);
        if (layer.sort !== undefined) fail(`${lp}.sort`, 'a polygon part draws in definition order');
        const signX = boolean(layer.flipX ?? false, `${lp}.flipX`) ? -1 : 1;
        const signY = boolean(layer.flipY ?? false, `${lp}.flipY`) ? -1 : 1;
        let scale;
        if (typeof layer.scale === 'string') {
          const track = tracks.get(layer.scale);
          if (!track) fail(`${lp}.scale`, `unknown scale track "${layer.scale}"`);
          scale = sampleTrack(track, time - integer(layer.delay ?? 0, `${lp}.delay`, -trackLimit, trackLimit));
        } else {
          if (layer.delay !== undefined) fail(`${lp}.delay`, 'delay needs a named scale track');
          scale = scalePair(layer.scale ?? 1, `${lp}.scale`);
        }
        instance = { shapes, scale, dx: lx, dy: ly, signX, signY, residual: motion?.residuals.get(layer), path: `${lp}.part` };
        lx = 0; ly = 0;
      } else for (const key of ['flipX', 'flipY', 'scale', 'delay']) {
        if (layer[key] !== undefined) fail(`${lp}.${key}`, `${key} needs a polygon part on this layer`);
      }
      let filtered = false, finishDisplay, shifted;
      const bounds = [width, height, -1, -1], beforeClip = clippedSamples;
      drawOps(pixels, layer.ops ?? [], `${lp}.ops`, layerOrigins, bounds, layer.sort === 'ground', instance, { data, lx: Math.round(lx), ly: Math.round(ly) });
      activePalette = framePalette;
      if (visible && opacity > 0 && bounds[2] >= 0) {
        const area = (bounds[2] - bounds[0] + 1) * (bounds[3] - bounds[1] + 1);
        layerPixels += area; spend(area);
        if (motion && spec.stableMotion && learning) sampleMotion(motion,index,layer,bounds,pixels,width,lx,ly);
        if (motion && spec.stableMotion && !learning) settlePaint(motion,index,layer,pixels,width,layerOrigins);
        if ((learning && spec.stableRims) || rules.size || metrics) readInk(pixels,bounds,layer.name ?? `layers[${li}]`,layer.ops);
        const base = materials?.get(layer.name);
        const material = base?.autoPeriod ? { ...base, period:clock.duration } : base;
        const state=material?.state, amount=material?.strength ? stateAmount(state,materialTime,clock) : 0;
        const events=history?.media.get(layer.name);
        const response=material?.physics && physics?.samples?.[index]?.[layer.name];
        const placement=physics?.placements[index]?.get(layer.name);
        const erosion=response ? response.burn || response.melt :
          (state?.kind==='burn' || state?.kind==='melt') ? amount : 0;
        if (!placement && (lx || ly) && (erosion || events?.some(e=>e.impact))) {
          shifted=makeRoom(pixels,layerOrigins,bounds,width,height,lx,ly);
          if (shifted) { lx-=shifted[0]; ly-=shifted[1]; }
        }
        const ctx=style && {pixels,width,height,lx,ly,bounds,origins:layerOrigins,spend,style,clock,time:materialTime};
        if (erosion && !(placement && response.melt)) {
          erode(response ? (response.burn ? 'burn' : 'melt') : state.kind,erosion,ctx,response?.origin);
          filtered=true;
        }
        if (placement) {
          placeMaterial(placement,ctx);
          if (lx || ly) shifted=[lx,ly];
          lx=ly=ctx.lx=ctx.ly=0;
          filtered=true;
        }
        const wet=Math.max(history?.wet.get(layer.name) ?? 0,response?.wet ?? 0);
        const heat=response?.heat ?? 0;
        if (!probe && (heat || wet || FINISHES.includes(material?.type))) {
          const original=retain && ['polygon','line'].includes(layer.ops?.[0]?.op) ? texture(pixels,width,bounds,lx,ly,opacity) : null;
          if (shadeObject(material,ctx,wet,amount,heat)) {
            if (!filtered) finishDisplay={material,style,clock,time:materialTime,wet,amount,heat,original};
          }
        }
        if (placement?.water.length) paintRunoff(placement,ctx);
        let cover, patch;
        const span=()=> (bounds[2]-bounds[0]+1)*(bounds[3]-bounds[1]+1);
        for (const surface of surfaces) if (surface.rule.affects.includes(layer.name)) {
          spend(span());
          if (normals) cover ??= new Uint8Array(span());
          if (throughSurface(surface,pixels,width,bounds,lx,ly,surface.time,layerOrigins,cover)) {
            if (surface.cracks) crackPaint(surface.cracks,ctx,surface.rule.strength,surface);
            filtered = true;
          }
        }
        if (!probe && material?.strength && (material.affects || material.paintSurface)) {
          if (material.affects) {
            stored += area;
            if (stored > FRAME_AREA) fail(lp,'medium masks exceed 4,194,304 pixels in this frame');
          }
          patch = surfacePatch(material,pixels,width,bounds,lx,ly,opacity);
          patch.time=material.autoPeriod ? materialTime : time;
          patch.style=style;
          if (material.paintSurface) {
            spend(area);
            if (throughSurface(patch,pixels,width,bounds,lx,ly,patch.time,layerOrigins,null,true)) filtered = true;
          }
          if (material.react && respond(patch,events,ctx)) {
            if (span()>area && cover) {
              const expanded=new Uint8Array(span());
              const stride=bounds[2]-bounds[0]+1;
              for (let j=0;j<patch.h;j++) expanded.set(cover.subarray(j*patch.w,(j+1)*patch.w),
                (patch.y-ly-bounds[1]+j)*stride+patch.x-lx-bounds[0]);
              cover=expanded;
            }
            filtered=true;
          }
        }
        const cracking=response?.crack ?? (state?.kind==='crack' ? amount : 0);
        if (!probe && cracking) {
          const cracks=fracture(bounds[2]-bounds[0]+1,bounds[3]-bounds[1]+1,cracking,style.pitch,response?.hit?.point);
          crackPaint(cracks,ctx,material.strength);
          if (patch) patch.cracks=cracks;
          filtered=true;
        }
        if (span()>area) { spend(span()-area); layerPixels+=span()-area; }
        if (!probe && (filtered || finishDisplay)) style.lock?.(pixels,width,bounds);

        if (depth) captureLayer(depth, layer, li, pixels, bounds, lx, ly, clippedSamples - beforeClip, depthRules);
        if (materials && depth?.layers.at(-1).mask) filtered=true;
        probe?.record(index,layer.name,pixels,bounds,lx,ly,opacity);
        if (patch?.rule.affects) {
          // Keep the unshaded surface for later actors, minus protected pixels.
          const mask = depth?.layers.at(-1).mask;
          if (mask) for (let j=0; j<patch.h; j++) for (let i=0; i<patch.w; i++) {
            const k=(patch.y-ly-bounds[1]+j)*(bounds[2]-bounds[0]+1)+patch.x-lx-bounds[0]+i;
            if (mask[k]) patch.data[(j*patch.w+i)*4+3]=0;
          }
          surfaces.push(patch);
        }
        if (normals) paintNormals(normals,pixels,width,bounds,lx,ly,opacity,material,cover);
        compositeLayer(data, origins, pixels, layerOrigins, bounds, width, height, lx, ly, opacity, clip, lp);
        if (owner || origins.sizes) {
          const id = owner && ownerId(layer.name ?? `layers[${li}]`);
          for (let y = bounds[1]; y <= bounds[3]; y++) for (let x = bounds[0]; x <= bounds[2]; x++) {
            const tx = x + lx, ty = y + ly;
            if (pixels[(y * width + x) * 4 + 3] && tx >= 0 && tx < width && ty >= 0 && ty < height) {
              if (owner) owner[ty * width + tx] = id;
              if (origins.sizes) origins.sizes[ty * width + tx] = layerOrigins.sizes[y * width + x];
            }
          }
        }
      }
      if (retain && !noted.length && visible && opacity > 0) {
        const key = layer.name && motion?.layers[index].get(layer.name) && layer.name;
        if (shifted) {
          const [x,y]=layerOffset(source.layers[li],source.groups,lp,true);
          const tx=lx+x-Math.round(x), ty=ly+y-Math.round(y);
          planes.push(texture(pixels,width,bounds,tx,ty,opacity));
          moving ||= tx!==lx || ty!==ly;
        } else place(source.layers[li], layer, pixels, bounds, lx, ly, opacity, instance, beforeClip !== clippedSamples, key, filtered, finishDisplay);
      }
      if (depth && (!visible || !opacity || bounds[2] < 0)) captureLayer(depth, layer, li, pixels, bounds, lx, ly, clippedSamples - beforeClip, depthRules);
      for (let y = bounds[1]; y <= bounds[3]; y++) {
        const start = y * width + bounds[0], end = y * width + bounds[2] + 1;
        pixels.fill(0, start * 4, end * 4); layerOrigins.mask?.fill(0, start, end);
      }
    }
    // Final canvas-space corrections replace RGBA, including transparency, after all layers.
    list(frame.pixels ?? [], `${p}.pixels`, FRAME_PIXELS);
    spend((frame.pixels ?? []).length);
    for (const [i, pixel] of (frame.pixels ?? []).entries()) {
      const pp = `${p}.pixels[${i}]`;
      object(pixel, pp, ['x', 'y', 'color']);
      const x = integer(pixel.x, `${pp}.x`, 0, width - 1), y = integer(pixel.y, `${pp}.y`, 0, height - 1);
      const rgba = color(pixel.color, `${pp}.color`);
      if (moving) corrections.push({x,y,color:rgba});
      data.set(rgba, (y * width + x) * 4);
      if (depth) depth.corrections.set(y * width + x, rgba);
      origins.set(y * width + x, false);
      // A correction over drawn pixels recolours them (a pose's inner lines recolour its parts' outlines), so they
      // stay their owner's; one on empty canvas is its own.
      if (owner) owner[y * width + x] = !data[(y * width + x) * 4 + 3] ? 0 : owner[y * width + x] || ownerId('frame.pixels');
    }
    activePalette = palette;
    const result = { name: frameName, duration, data, ...(owner && { owners: owner }), ...(frameAnchor && { anchor: frameAnchor }), ...(points && { points }), ...(tile && { tile }), ...(overrides && { palette: overrides }), ...(layerPalettes.length && { layerPalettes }), ...(taken.size && { inherited: [...taken] }) };
    if (normals) {
      if (flatFrame) {
        normals.fill(0);
        paintNormals(normals,data,width,canvas);
      }
      for (let i = 0; i < data.length; i += 4) {
        if (!data[i+3]) { if (normals[i+3]) normals.fill(0,i,i+4); }
        else {
          if (!normals[i+3]) { normals[i] = normals[i+1] = 128; normals[i+2] = 255; }
          normals[i+3] = data[i+3];
        }
      }
      result.normals = normals;
    }
    if (moving) rememberDrawing(data, width, height, planes, corrections);
    if (depth && !learning && (options.depth || depthRules?.watch)) measureDepth(depth, depthRules, frameName, visibility);
    if (options.depth) {
      if (motion) for (const l of depth.layers) l.jitter = motion.rows[index].get(frame.layers[l.index]) ?? 0;
      result.depth = depth;
    }
    if (visit) {
      visit(data, index);
      borrowed = data;
    }
    rendered.set(frameName, result);
    if (origins.mask?.includes(1)) result.blendMask = origins.mask;
    if (origins.sizes) result.cellSizes = origins.sizes;
    return result;
  }));
  const animations = checked(() => readAnimations(spec, frames));
  const headings = checked(() => readHeadings(spec, frames, animations));
  const sheet = checked(() => readSheet(spec, frames, width, height));
  if (noted.length) throw together();
  if (checkGrids) return;
  // What a whole picture (every pixel of it opaque: a scene, a backdrop) or a frame that no animation plays (a layer kept
  // to copy from) loses past its canvas was cut on purpose; what a sprite loses in a frame that plays was not.
  const played = new Set(plays ? Object.values(animations).flatMap(item => item.frames) : []), pictures = new Map();
  const picture = path => {
    const n = /^project\.frames\[(\d+)\]/.exec(path)?.[1];
    if (n === undefined || !frames[n]) return false;
    if (!pictures.has(n)) pictures.set(n, played.size > 0 && !played.has(Number(n)) || frames[n].data.every((value, i) => i % 4 !== 3 || value === 255));
    return pictures.get(n);
  };
  const warnings = [], clipping = [...clipped].map(([path, pixels]) => ({ path, pixels })), slips = clipping.filter(({ path }) => !picture(path));
  if (visibility.length) warnings.push(visibilityWarning(visibility));
  if (physics) warnings.push(...physics.warnings);
  // An outline surrounds what its own buffer holds: a frame's ops and each of its layers are buffers apart, so an
  // outline among the ops of a frame drawn in layers has nothing to surround. In a frame that draws nothing at all
  // (an effect's empty frame) it is no mistake.
  const idle = hollow.filter(path => frames[Number(/frames\[(\d+)\]/.exec(path)?.[1])]?.data.some((value, i) => i % 4 === 3 && value));
  if (idle.length) warnings.push(`An outline drew nothing: ${idle[0]}${idle.length > 1 ? ` and ${idle.length - 1} more` : ''} surrounds what its own buffer holds, and a frame's ops and each of its layers are buffers apart. Put the outline at the end of the layer it should surround.`);
  // A frame continued with `from` keeps that frame's pixels as exact colours, and a frame palette recolours only what
  // the frame itself draws: with nothing drawn, the frame is the same picture again. (A lit fuse and a relic's glint
  // were written so and never showed.)
  if (idlePalettes.length) {
    const [frameName, from] = idlePalettes[0], more = idlePalettes.length > 1 ? ` (and ${idlePalettes.length - 1} more frame${idlePalettes.length > 2 ? 's' : ''})` : '';
    warnings.push(`Frame "${frameName}"${more} sets a palette but draws nothing of its own, so the palette changes nothing${from ? `: it continues "${from}" in that frame's exact colours` : ''}. A frame palette recolours the frame's own drawing: stamp the symbol again in this frame${from ? `, or copy from "${from}" with remap` : ''}.`);
  }
  if (slips.length) warnings.push(`Some drawing falls outside the canvas and is clipped: ${slips[0].path} (${slips[0].pixels} px)${slips.length > 1 ? ` and ${slips.length - 1} more location${slips.length > 2 ? 's' : ''}` : ''}.`);
  return {
    name: projectName, width, height, frames, animations, palette, ramps,
    ...(headings && { headings }),
    ...(isStills(spec) && { stills: true }),
    ...(spec.animations === undefined && stillTileSet(spec, { name: projectName, frames }) && { stillTiles: true }),
    ...(options.stats && physics?.samples && { physics:physics.samples }),
    ...(options.stats && { work: { pixels: work, layerPixels, operations: operationCount } }),
    ...(ownerNames && { ownerNames }),
    ...(inkSamples && { inkSamples }),
    ...(motion && !learning && { jitter: motion.report }),
    ...(depthRules?.watch && { visibility }),
    sheet,
    warnings, ...(clipping.length && { clipping: clipping.slice(0, 16), ...(clipping.length > 16 && { clippingOmitted: clipping.length - 16 }) })
  };
}

// Compiler-only validation/timing for the stamp subset emitted by compilePoses. It shares header, animation and
// atlas validation. Depth masks require the full renderer. Otherwise a stamp cannot erase, so visible
// symbol bounds suffice to compute the trimmed atlas, including flips and canvas clipping. Frames drawn the same way,
// recolouring the same drawn keys, share a cell here; the renderer compares pixels, so it also shares frames that only
// come out the same: this sheet is an upper bound on the renderer's, not a copy of it.
export function describeStampRecipe(spec) {
  if (spec?.depth !== undefined) return renderProject(spec);
  const { width, height, palette, symbols } = readProject(spec, { stills: false, side: POSE_SIDE });
  if (spec.background !== undefined) fail('project.background', 'compiler stamp recipes omit the background');
  // Only a trimmed atlas shares pictures by their stamps and palette overrides.
  // Every atlas still charges the visible stamp bounds to the drawing-work limit.
  const boxes = spec.sheet?.trim === true ? [] : null;
  const frameNames = new Set(), boundsBySymbol = new Map(), keysBySymbol = new Map();
  let work = 0, operations = 0;
  const spend = amount => { work += amount; if (work > 67108864) fail('project', 'drawing work exceeds the 67-million-pixel budget; simplify repeated operations'); };
  const base = new Map(Object.keys(palette).map(key => [key, parseColor(key, palette)[3]]));
  // A frame palette (a posed figure's hit flash) may make a key transparent or opaque; bounds are cached for the
  // project palette's alphas only.
  const symbolBounds = (symbol, alpha) => {
    if (alpha !== base || !boundsBySymbol.has(symbol)) {
      const grid = symbols[symbol], bounds = [grid.width, grid.height, -1, -1];
      for (let y = 0; y < grid.height; y++) for (let x = 0; x < grid.width; x++) if (alpha.get(grid.rows[y][x])) {
        bounds[0] = Math.min(bounds[0], x); bounds[1] = Math.min(bounds[1], y);
        bounds[2] = Math.max(bounds[2], x); bounds[3] = Math.max(bounds[3], y);
      }
      if (alpha !== base) return bounds;
      boundsBySymbol.set(symbol, bounds);
    }
    return boundsBySymbol.get(symbol);
  };
  // The palette keys a symbol's rows use: a frame palette changes a frame's picture only where it recolours one.
  const symbolKeys = symbol => {
    if (!keysBySymbol.has(symbol)) keysBySymbol.set(symbol, new Set(symbols[symbol].rows.join('')));
    return keysBySymbol.get(symbol);
  };
  const frames = spec.frames.map((frame, index) => {
    const p = `project.frames[${index}]`;
    object(frame, p, ['name', 'duration', 'palette', 'anchor', 'points', 'layers', 'pixels']);
    const frameName = name(frame.name, `${p}.name`);
    if (frameNames.has(frameName.toLowerCase())) fail(`${p}.name`, `duplicate frame ${frameName}; names must also be unique ignoring case`);
    frameNames.add(frameName.toLowerCase());
    const duration = integer(frame.duration ?? 100, `${p}.duration`, 1, 60000);
    if (frame.anchor !== undefined) point(frame.anchor, `${p}.anchor`);
    if (frame.points !== undefined) {
      object(frame.points, `${p}.points`);
      if (Object.keys(frame.points).length > 64) fail(`${p}.points`, 'at most 64 named points per frame');
      for (const [key, value] of Object.entries(frame.points)) { name(key, `${p}.points.${key}`); point(value, `${p}.points.${key}`); }
    }
    const overrides = frame.palette === undefined ? null : paletteOverride(frame.palette, palette, `${p}.palette`, 'frame palettes recolor keys declared in the project palette');
    const alpha = overrides && Object.entries(overrides).some(([key, hex]) => parseColor(hex)[3] !== base.get(key)) ? new Map([...base, ...Object.entries(overrides).map(([key, hex]) => [key, parseColor(hex)[3]])]) : base;
    let left = width, top = height, right = -1, bottom = -1;
    const drawn = boxes && overrides ? new Set() : null;
    list(frame.layers ?? [], `${p}.layers`, 64);
    for (const [li, layer] of (frame.layers ?? []).entries()) {
      const lp = `${p}.layers[${li}]`;
      object(layer, lp, ['name', 'ops']); name(layer.name, `${lp}.name`);
      list(layer.ops, `${lp}.ops`);
      if (layer.ops.length !== 1) fail(`${lp}.ops`, 'expected one compiler stamp');
      if (++operations > 20000) fail(`${lp}.ops`, 'project exceeds 20,000 drawing operations');
      const op = layer.ops[0], at = `${lp}.ops[0]`;
      object(op, at, ['op', 'symbol', 'x', 'y', 'flipX', 'turn']);
      if (op.op !== 'stamp' || typeof op.symbol !== 'string' || !own(symbols, op.symbol)) fail(`${at}.symbol`, 'expected a known compiler stamp');
      const x = integer(op.x ?? 0, `${at}.x`), y = integer(op.y ?? 0, `${at}.y`);
      const flip = boolean(op.flipX ?? false, `${at}.flipX`), grid = symbols[op.symbol], box = symbolBounds(op.symbol, alpha);
      spend(grid.width * grid.height);
      if (op.turn) spend(symbols[op.turn.source].width * symbols[op.turn.source].height);
      if (drawn) for (const key of symbolKeys(op.symbol)) drawn.add(key);
      if (box[2] < 0) continue;
      let x0 = x + (flip ? grid.width - 1 - box[2] : box[0]), x1 = x + (flip ? grid.width - 1 - box[0] : box[2]);
      let y0 = y + box[1], y1 = y + box[3];
      if (x0 < 0 || y0 < 0 || x1 >= width || y1 >= height) {
        // A cropped symbol may have holes at its edge; intersecting rectangles alone would overestimate its bounds.
        x0 = width; y0 = height; x1 = -1; y1 = -1;
        for (let gy = Math.max(0, -y); gy < Math.min(grid.height, height - y); gy++) {
          for (let dx = Math.max(0, -x); dx < Math.min(grid.width, width - x); dx++) {
            if (!alpha.get(grid.rows[gy][flip ? grid.width - 1 - dx : dx])) continue;
            x0 = Math.min(x0, x + dx); x1 = Math.max(x1, x + dx);
            y0 = Math.min(y0, y + gy); y1 = Math.max(y1, y + gy);
          }
        }
      }
      if (x1 < 0) continue;
      spend((x1 - x0 + 1) * (y1 - y0 + 1));
      left = Math.min(left, x0); right = Math.max(right, x1);
      top = Math.min(top, y0); bottom = Math.max(bottom, y1);
    }
    // Final pixels in palette keys, such as a posed figure's inner lines.
    list(frame.pixels ?? [], `${p}.pixels`, FRAME_PIXELS);
    spend((frame.pixels ?? []).length);
    for (const [i, pixel] of (frame.pixels ?? []).entries()) {
      const pp = `${p}.pixels[${i}]`;
      object(pixel, pp, ['x', 'y', 'color']);
      const x = integer(pixel.x, `${pp}.x`, 0, width - 1), y = integer(pixel.y, `${pp}.y`, 0, height - 1);
      if (typeof pixel.color !== 'string' || !alpha.has(pixel.color)) fail(`${pp}.color`, 'expected a palette key');
      drawn?.add(pixel.color);
      if (!alpha.get(pixel.color)) continue;
      left = Math.min(left, x); right = Math.max(right, x);
      top = Math.min(top, y); bottom = Math.max(bottom, y);
    }
    // Frames drawn by the same stamps and corrections, recolouring the same drawn keys the same way, are one picture
    // and share a cell, as the renderer's do. A palette entry that keeps its key's colour, or recolours a key the frame
    // never stamps, changes nothing drawn.
    if (boxes) {
      const recoloured = drawn && Object.entries(overrides).filter(([key, hex]) => drawn.has(key) && toHex(parseColor(key, palette)) !== hex).sort(([a], [b]) => a < b ? -1 : 1);
      boxes.push(right < 0 ? { index, sx: 0, sy: 0, w: 1, h: 1, empty: true, key: 'empty' }
        : { index, sx: left, sy: top, w: right - left + 1, h: bottom - top + 1, key: JSON.stringify([frame.layers ?? [], frame.pixels ?? [], recoloured?.length ? recoloured : null]) });
    }
    return { name: frameName, duration };
  });
  const animations = readAnimations(spec, frames);
  readHeadings(spec, frames, animations);
  const sheet = readSheet(spec, frames, width, height, boxes);
  return { frames, animations, sheet };
}

// Whether a recipe's frames are stills (its "animations" is an empty map), and whether it names animations of its own
// (neither stills nor the field left out, which plays every frame in order).
export const isStills = spec => isObject(spec?.animations) && !Object.keys(spec.animations).length;
export const namesAnimations = spec => isObject(spec?.animations) && Object.keys(spec.animations).length > 0;
// What a GIF, video frames or a check say of stills: there is no animation to play, and how to make one.
export const stillsHaveNoAnimation = (what, tiles = false) => {
  const kind = tiles ? 'tiles (a tile set whose recipe names no animations)' : 'stills ("animations": {} in the recipe)';
  const hint = 'list the frames to play under "animations", such as { "loop": { "frames": ["a", "b"] } }';
  return `the frames are ${kind}, so there is no animation to ${what}: ${hint}${tiles ? '' : ', or remove the field to play every frame in order'}`;
};
// The implicit flipbook of the tiles in a terrain set has no playback. Trimming removes the grid needed to export
// a Godot or Tiled resource, but the tiles are still individual frames unless the recipe names an animation.
export function stillTileSet(spec, project) {
  if (namesAnimations(spec)) return false;
  const tiles = autotileFrames(spec), modes = new Map();
  if (new Set(tiles.map(tile => tile.mask)).size < 2 && !project.frames.some(frame => frame.tile)) return false;
  for (const tile of tiles) {
    const terrain = tile.terrain ?? project.name;
    if ((modes.get(terrain) ?? tile.mode) !== tile.mode) return false;
    modes.set(terrain, tile.mode);
  }
  return true;
}
// Whether an export of the recipe plays nothing: stills, or a still tile set. Either has only the flipbook of every
// frame, which no export animates.
export const exportsStill = (spec, project) => project.stills === true || stillTileSet(spec, project);
// The atlas metadata an export writes: for one that plays nothing (exportsStill), the frames alone, with no
// `animations` or `meta.frameTags`. Every exported atlas goes through here (createBundle's, the playground's), so a
// still atlas is the same wherever it is downloaded.
export function exportAtlas(spec, project, metadata) {
  if (!exportsStill(spec, project)) return metadata;
  const { animations, meta: { frameTags, ...meta }, ...rest } = metadata;
  return { ...rest, meta };
}

function readAnimations(spec, frames) {
  const animations = Object.create(null), animationNames = new Set();
  object(spec.animations ?? {}, 'project.animations');
  // No animations field plays every frame in order. An empty map says the frames are stills (icons, UI states, tiles):
  // they keep that flipbook, so a viewer can still step through them, and renderProject marks the project `stills`,
  // which no export, reply or GIF animates.
  for (const [key, animation] of Object.entries(namesAnimations(spec) ? spec.animations : { default: { frames: frames.map(f => f.name) } })) {
    const p = `project.animations.${key}`;
    name(key, p);
    if (animationNames.has(key.toLowerCase())) fail(p, 'animation names must also be unique ignoring case');
    animationNames.add(key.toLowerCase());
    object(animation, p, ['frames', 'direction', 'loop']);
    list(animation.frames, `${p}.frames`, 1024);
    if (!animation.frames.length) fail(`${p}.frames`, 'at least one frame is required');
    const indices = animation.frames.map((ref, i) => { if (!frames.some(frame => frame.name === ref)) fail(`${p}.frames[${i}]`, `unknown frame ${JSON.stringify(ref)}`); return frames.findIndex(f => f.name === ref); });
    const direction = animation.direction ?? 'forward';
    if (!['forward', 'reverse', 'pingpong'].includes(direction)) fail(`${p}.direction`, 'expected forward, reverse or pingpong');
    if (direction === 'reverse') indices.reverse();
    if (direction === 'pingpong' && indices.length > 2) indices.push(...indices.slice(1, -1).reverse());
    const loop = boolean(animation.loop ?? true, `${p}.loop`);
    animations[key] = { frames: indices, loop, duration: indices.reduce((sum, i) => sum + frames[i].duration, 0) };
  }
  return animations;
}

// A recipe may say which frames and animations show its subject at which heading, in whole degrees: a sprite stack's
// turn, or a character drawn facing eight ways. `frames` maps a heading to the frame that stands at it, `animations` an
// animation's name to the animation that plays it at each heading, and `toward` a heading to the direction on screen
// the subject faces there ([x, y], y down). An atlas carries it as meta.headings, where a game picks the nearest
// heading (runtime.js). Returns the map as written, or undefined.
function readHeadings(spec, frames, animations) {
  if (spec.headings === undefined) return undefined;
  const path = 'project.headings', headings = object(spec.headings, path, ['frames', 'animations', 'toward']);
  if (headings.frames === undefined && headings.animations === undefined) fail(path, 'expected frames, animations or both: which frame or animation stands at each heading');
  const degrees = (key, at) => { if (!/^(0|[1-9]\d{0,2})$/.test(key) || Number(key) > 359) fail(at, 'a heading is a whole number of degrees from 0 to 359, written without leading zeros'); };
  const byHeading = (value, at, known, what) => {
    const entries = Object.entries(object(value, at));
    if (!entries.length) fail(at, 'expected at least one heading');
    for (const [key, ref] of entries) {
      degrees(key, `${at}.${key}`);
      if (typeof ref !== 'string' || !known(ref)) fail(`${at}.${key}`, `unknown ${what} ${JSON.stringify(ref)}`);
    }
  };
  if (headings.frames !== undefined) byHeading(headings.frames, `${path}.frames`, ref => frames.some(frame => frame.name === ref), 'frame');
  if (headings.animations !== undefined) {
    const named = Object.entries(object(headings.animations, `${path}.animations`));
    if (!named.length || named.length > 64) fail(`${path}.animations`, 'expected 1–64 named animations, each with the animation that plays it at each heading');
    if (spec.animations === undefined) fail(`${path}.animations`, 'the recipe names no animations');
    for (const [key, value] of named) { name(key, `${path}.animations.${key}`); byHeading(value, `${path}.animations.${key}`, ref => own(animations, ref), 'animation'); }
  }
  if (headings.toward !== undefined) {
    for (const [key, value] of Object.entries(object(headings.toward, `${path}.toward`))) {
      const at = `${path}.toward.${key}`;
      degrees(key, at);
      if (!Array.isArray(value) || value.length !== 2) fail(at, 'expected [x, y], the direction on screen the subject faces at this heading (y down)');
      const [x, y] = value.map((part, i) => number(part, `${at}[${i}]`, -1, 1));
      if (!x && !y) fail(at, 'a direction is not [0, 0]');
    }
  }
  return headings;
}

export function readSheet(spec, frames, width, height, boxes = null) {
  const sheet = object(spec.sheet ?? {}, 'project.sheet', ['columns', 'padding', 'scale', 'trim']);
  const columns = integer(sheet.columns ?? sheetColumns(frames.length, width), 'project.sheet.columns', 1, 256);
  const padding = integer(sheet.padding ?? 0, 'project.sheet.padding', 0, 16);
  const scale = integer(sheet.scale ?? 1, 'project.sheet.scale', 1, 16);
  const trim = boolean(sheet.trim ?? false, 'project.sheet.trim');
  const layout = trim ? (boxes ? packBoxes(boxes, padding, scale) : packTrimmed(frames, width, height, padding, scale)) : null;
  const sheetWidth = layout ? layout.width : columns * (width + padding * 2) * scale, sheetHeight = layout ? layout.height : Math.ceil(frames.length / columns) * (height + padding * 2) * scale;
  // A trimmed atlas is packed again at each smaller scale only when it does not fit, to name the largest that does.
  const trimmedAt = k => (boxes ? packBoxes(boxes, padding, k) : packTrimmed(frames, width, height, padding, k));
  sheetFits({ count: frames.length, width, height, columns, padding, scale, trim }, [sheetWidth, sheetHeight], trim ? trimmedAt : null);
  return { columns, padding, scale, width: sheetWidth, height: sheetHeight, ...(layout && { trim: true, layout: layout.cells }) };
}

// The atlas and each frame (every frame is also exported on its own) must each fit one PNG at the sheet's scale. When
// they do not, the refusal is at project.sheet.scale and names the largest scale at which both fit; fewer columns only
// where the last row leaves empty cells and a narrower grid fits, and what to change when even scale 1 does not fit.
// `size` is the atlas at the sheet's scale; `trimmedAt(k)` packs a trimmed atlas at scale k (a grid needs no packing).
function sheetFits({ count, width, height, columns, padding, scale, trim }, size, trimmedAt = null) {
  const frameFits = k => width * height * k * k <= PNG_PIXELS;
  const cells = c => c * Math.ceil(count / c) * (width + padding * 2) * (height + padding * 2);
  const atlasFits = (k, c = columns) => { const packed = trimmedAt?.(k); return (packed ? packed.width * packed.height : cells(c) * k * k) <= PNG_PIXELS; };
  const frameFirst = !frameFits(scale);
  if (!frameFirst && size[0] * size[1] <= PNG_PIXELS) return;
  let fits = scale - 1;
  while (fits >= 1 && !(frameFits(fits) && atlasFits(fits))) fits--;
  // The widest grid with fewer cells (and no more columns than frames) that fits at scale k, named at the largest scale
  // where one fits when that is above `fits`.
  const narrower = k => { if (trimmedAt || !frameFits(k)) return 0; for (let c = Math.min(columns - 1, count); c >= 1; c--) if (cells(c) < cells(columns) && atlasFits(k, c)) return c; return 0; };
  let at = scale, columnsFit = 0;
  while (at > fits && !(columnsFit = narrower(at))) at--;
  const what = frameFirst
    ? `a ${width}×${height} frame at scale ${scale} is ${width * scale}×${height * scale}`
    : `at scale ${scale} ${count === 1 ? 'one' : `the ${count}`}${trim ? ' trimmed' : ''} frame${count === 1 ? '' : 's'} of ${width}×${height} make${count === 1 ? 's' : ''} an atlas of ${size[0]}×${size[1]}`;
  const columnsAdvice = columnsFit ? `sheet.columns ${columnsFit} at scale ${at}` : '';
  const advice = fits
    ? `scale ${fits} is the largest that fits${columnsAdvice ? `, or ${columnsAdvice}` : ''}`
    : columnsAdvice ? `${columnsAdvice} fits`
      : `it does not fit even at scale 1: use fewer frames${padding ? ', less padding' : ''} or a smaller size`;
  fail('project.sheet.scale', `${what}, past the 16,777,216 pixels one PNG holds; ${advice}`);
}
// sheetFits' refusal for a render whose call set the columns (CLI --columns, MCP columns), which take the place of the
// recipe's sheet.columns: its columns advice names that option, since a patch of sheet.columns would change nothing.
export function columnsOfCall(error, option) {
  if (error?.path !== 'project.sheet.scale' || !error.message.includes(' sheet.columns ')) return error;
  return new PixelError(error.path, error.message.slice(error.path.length + 2).replace(' sheet.columns ', ` ${option} `));
}

// Deterministic shelf packing of each frame's visible bounds (tallest first, then recipe order).
// Cell coordinates are exported pixels; source bounds are unscaled canvas pixels.
function packTrimmed(frames, width, height, padding, scale) {
  const row = (box, y) => { const from = ((box.sy + y) * width + box.sx) * 4; return frames[box.index].data.subarray(from, from + box.w * 4); };
  const boxes = frames.map((frame, index) => {
    let left = width, top = height, right = -1, bottom = -1;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (frame.data[(y * width + x) * 4 + 3]) {
      if (x < left) left = x; if (x > right) right = x; if (y < top) top = y; if (y > bottom) bottom = y;
    }
    if (right < 0) return { index, sx: 0, sy: 0, w: 1, h: 1, empty: true, key: 'empty' };
    const box = { index, sx: left, sy: top, w: right - left + 1, h: bottom - top + 1 };
    // FNV-1a over the picture finds candidates; `same` then compares them byte for byte.
    let hash = 0x811c9dc5;
    for (let y = 0; y < box.h; y++) for (const byte of row(box, y)) hash = Math.imul(hash ^ byte, 0x01000193);
    return { ...box, key: hash >>> 0 };
  });
  const same = (a, b) => {
    if (a.empty) return true;
    for (let y = 0; y < a.h; y++) { const p = row(a, y), q = row(b, y); for (let i = 0; i < p.length; i++) if (p[i] !== q[i]) return false; }
    return true;
  };
  return packBoxes(boxes, padding, scale, same);
}

// Frames whose trimmed pictures are the same share one cell: a hold, or a frame moved whole (each keeps its own
// sx, sy, so it is drawn where it stands). A box's `key` names its picture; `same` settles boxes of equal size and key.
function packBoxes(boxes, padding, scale, same = () => true) {
  const cellWidth = box => (box.w + padding * 2) * scale, cellHeight = box => (box.h + padding * 2) * scale;
  const first = new Map(), twins = new Map();
  const packed = boxes.filter(box => {
    const group = `${box.w}x${box.h}:${box.key}`, others = first.get(group) ?? [], twin = others.find(other => same(other, box));
    if (twin) { twins.set(box, twin); return false; }
    first.set(group, [...others, box]);
    return true;
  });
  const target = Math.max(...packed.map(cellWidth), Math.ceil(Math.sqrt(packed.reduce((sum, box) => sum + cellWidth(box) * cellHeight(box), 0))));
  const cells = new Array(boxes.length);
  let cursorX = 0, cursorY = 0, shelf = 0, used = 0;
  for (const box of [...packed].sort((a, b) => cellHeight(b) - cellHeight(a) || a.index - b.index)) {
    if (cursorX > 0 && cursorX + cellWidth(box) > target) { cursorY += shelf; cursorX = 0; shelf = 0; }
    cells[box.index] = { x: cursorX + padding * scale, y: cursorY + padding * scale, sx: box.sx, sy: box.sy, w: box.w, h: box.h, ...(box.empty && { empty: true }) };
    cursorX += cellWidth(box); shelf = Math.max(shelf, cellHeight(box)); used = Math.max(used, cursorX);
  }
  for (const [box, twin] of twins) cells[box.index] = { ...cells[twin.index], sx: box.sx, sy: box.sy };
  return { width: used, height: cursorY + shelf, cells };
}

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

// Perspective guides drawn over an enlarged review image, never into art: a horizon row, rays from up to three
// vanishing points and an isometric grid of tile diagonals. Coordinates are canvas pixel corners, like anchors.
export function readGuides(value, path = 'guides') {
  object(value, path, ['horizon', 'vanish', 'iso']);
  if (!Object.keys(value).length) fail(path, 'name a horizon, vanish points or an iso grid');
  const guides = {};
  if (value.horizon !== undefined) guides.horizon = integer(value.horizon, `${path}.horizon`, -4096, 8192);
  if (value.vanish !== undefined) {
    list(value.vanish, `${path}.vanish`, 3);
    if (!value.vanish.length) fail(`${path}.vanish`, 'expected 1–3 points [x, y]');
    guides.vanish = value.vanish.map((p, i) => { if (!Array.isArray(p) || p.length !== 2) fail(`${path}.vanish[${i}]`, 'expected [x, y]'); return [integer(p[0], `${path}.vanish[${i}][0]`, -16384, 16384), integer(p[1], `${path}.vanish[${i}][1]`, -16384, 16384)]; });
  }
  if (value.iso !== undefined) {
    const iso = object(value.iso, `${path}.iso`, ['tile', 'at']);
    if (!Array.isArray(iso.tile) || iso.tile.length !== 2) fail(`${path}.iso.tile`, 'expected [width, height] of one diamond tile, such as [32, 16]');
    guides.iso = { tile: [integer(iso.tile[0], `${path}.iso.tile[0]`, 2, 256), integer(iso.tile[1], `${path}.iso.tile[1]`, 1, 256)], at: iso.at === undefined ? [0, 0] : point(iso.at, `${path}.iso.at`) };
  }
  return guides;
}
const GUIDE_COLORS = { horizon: [255, 176, 32, 220], vanish: [40, 210, 255, 150], iso: [130, 255, 120, 120] };
// Draws `guides` into `target` (an RGBA image `targetWidth` wide) inside `box` ({left, top, w, h} in target pixels),
// where canvas pixel corner (region.x, region.y) sits at the box's corner and each canvas pixel is `scale` wide.
export function drawGuides(target, targetWidth, box, scale, region, guides) {
  const toX = x => box.left + (x - region.x) * scale, toY = y => box.top + (y - region.y) * scale;
  const right = box.left + box.w, bottom = box.top + box.h;
  // A segment in target pixels, clipped to the box (Liang–Barsky), then stepped one pixel at a time.
  const segment = (x0, y0, x1, y1, color) => {
    let t0 = 0, t1 = 1;
    const dx = x1 - x0, dy = y1 - y0;
    for (const [p, q] of [[-dx, x0 - box.left], [dx, right - 1 - x0], [-dy, y0 - box.top], [dy, bottom - 1 - y0]]) {
      if (p === 0) { if (q < 0) return; continue; }
      const t = q / p;
      if (p < 0) { if (t > t1) return; if (t > t0) t0 = t; } else { if (t < t0) return; if (t < t1) t1 = t; }
    }
    const ax = x0 + t0 * dx, ay = y0 + t0 * dy, bx = x0 + t1 * dx, by = y0 + t1 * dy, steps = Math.max(1, Math.ceil(Math.max(Math.abs(bx - ax), Math.abs(by - ay))));
    let last = -1;
    for (let i = 0; i <= steps; i++) {
      const x = Math.round(ax + (bx - ax) * i / steps), y = Math.round(ay + (by - ay) * i / steps);
      if (x < box.left || y < box.top || x >= right || y >= bottom) continue;
      const at = (y * targetWidth + x) * 4;
      if (at !== last) blend(target, at, color);
      last = at;
    }
  };
  // Canvas extent of the box, for lines that cross all of it.
  const cx0 = region.x, cy0 = region.y, cx1 = region.x + box.w / scale, cy1 = region.y + box.h / scale;
  if (guides.iso) {
    const [w, h] = guides.iso.tile, [x0, y0] = guides.iso.at, m = h / w;
    // Tile edges run through each diamond's top corner (x0 + w/2, y0) at slopes ±h/w, one line every h rows.
    for (const sign of [1, -1]) {
      const c0 = y0 - sign * m * (x0 + w / 2), at = x => sign * m * x;
      const low = Math.min(cy0 - at(cx0), cy0 - at(cx1)), high = Math.max(cy1 - at(cx0), cy1 - at(cx1));
      for (let k = Math.ceil((low - c0) / h); k <= Math.floor((high - c0) / h); k++) {
        const c = c0 + k * h;
        segment(toX(cx0), toY(at(cx0) + c), toX(cx1), toY(at(cx1) + c), GUIDE_COLORS.iso);
      }
    }
  }
  for (const [vx, vy] of guides.vanish ?? []) {
    // Rays through eight evenly spaced points on each side of the box, extended across it.
    const span = Math.max(cx1 - cx0, cy1 - cy0) * 2;
    for (let i = 0; i < 8; i++) {
      const f = (i + 0.5) / 8, x = cx0 + (cx1 - cx0) * f, y = cy0 + (cy1 - cy0) * f;
      for (const [px, py] of [[x, cy0], [x, cy1], [cx0, y], [cx1, y]]) {
        const reach = Math.max(Math.abs(px - vx), Math.abs(py - vy));
        if (!reach) continue;
        const k = 1 + span / reach;
        segment(toX(vx), toY(vy), toX(vx + (px - vx) * k), toY(vy + (py - vy) * k), GUIDE_COLORS.vanish);
      }
    }
  }
  if (guides.horizon !== undefined) segment(toX(cx0), toY(guides.horizon), toX(cx1), toY(guides.horizon), GUIDE_COLORS.horizon);
}

// Packs frames into one RGBA sheet. `trim: false` forces the uniform grid even for a trimmed recipe (aligned
// material passes need identical rectangles). Points and `anchorPx` are exported pixels; `pivot` and `anchor` are
// both the anchor as a share of the source size (0-1), TexturePacker's convention, which Phaser and PixiJS read as
// a sprite's origin.
export function buildAtlas(project, { trim } = {}) {
  const { width, height, frames, sheet } = project, s = sheet.scale;
  const trimmed = Boolean(sheet.trim) && trim !== false;
  const gridWidth = sheet.columns * (width + sheet.padding * 2) * s, gridHeight = Math.ceil(frames.length / sheet.columns) * (height + sheet.padding * 2) * s;
  const atlasWidth = trimmed ? sheet.width : gridWidth, atlasHeight = trimmed ? sheet.height : gridHeight;
  // Only a grid asked of a trimmed recipe (trim: false) can pass what readSheet allowed.
  if (atlasWidth * atlasHeight > PNG_PIXELS) sheetFits({ count: frames.length, width, height, columns: sheet.columns, padding: sheet.padding, scale: s, trim: false }, [atlasWidth, atlasHeight]);
  const data = new Uint8ClampedArray(atlasWidth * atlasHeight * 4);
  const entries = Object.create(null);
  const extras = frame => ({
    ...(frame.anchor && { pivot: { x: round6(frame.anchor[0] / width), y: round6(frame.anchor[1] / height) }, anchor: { x: round6(frame.anchor[0] / width), y: round6(frame.anchor[1] / height) }, anchorPx: { x: frame.anchor[0] * s, y: frame.anchor[1] * s } }),
    ...(frame.points && { points: Object.fromEntries(Object.entries(frame.points).map(([key, [x, y]]) => [key, { x: x * s, y: y * s }])) }),
    ...(frame.tile && { tile: { ...frame.tile, ...(frame.tile.collision && { collision: frame.tile.collision.map(polygon => polygon.map(([x, y]) => ({ x: x * s, y: y * s }))) }) } })
  });
  frames.forEach((frame, i) => {
    // The atlas owns its destination. An already-sized RGBA frame can be read directly.
    const exact = s === 1 && frame.data instanceof Uint8ClampedArray && frame.data.length === width * height * 4;
    const pixels = exact ? frame.data : scalePixels(frame.data, width, height, s), rowBytes = width * s * 4;
    if (trimmed) {
      const cell = sheet.layout[i], w = cell.w * s, h = cell.h * s;
      if (!cell.empty) for (let row = 0; row < h; row++) {
        const from = ((cell.sy * s + row) * width * s + cell.sx * s) * 4;
        data.set(pixels.subarray(from, from + w * 4), ((cell.y + row) * atlasWidth + cell.x) * 4);
      }
      entries[frame.name] = { frame: { x: cell.x, y: cell.y, w, h }, rotated: false, trimmed: true, spriteSourceSize: { x: cell.sx * s, y: cell.sy * s, w, h }, sourceSize: { w: width * s, h: height * s }, duration: frame.duration, ...extras(frame) };
      return;
    }
    const x = ((i % sheet.columns) * (width + sheet.padding * 2) + sheet.padding) * s;
    const y = (Math.floor(i / sheet.columns) * (height + sheet.padding * 2) + sheet.padding) * s;
    const w = width * s, h = height * s;
    for (let row = 0; row < h; row++) data.set(pixels.subarray(row * rowBytes, (row + 1) * rowBytes), ((y + row) * atlasWidth + x) * 4);
    entries[frame.name] = { frame: { x, y, w, h }, rotated: false, trimmed: false, spriteSourceSize: { x: 0, y: 0, w, h }, sourceSize: { w, h }, duration: frame.duration, ...extras(frame) };
  });
  const animations = Object.fromEntries(Object.entries(project.animations).map(([key, a]) => [key, { ...a, frames: a.frames.map(i => frames[i].name) }]));
  const frameTags = [];
  for (const [key, a] of Object.entries(project.animations)) {
    const tag = frameTag(key, a.frames);
    if (tag) frameTags.push({ ...tag, loop: a.loop });
  }
  const meta = { app: 'Pixelbolt', version: '1', image: `${project.name}.png`, format: 'RGBA8888', size: { w: atlasWidth, h: atlasHeight }, scale: String(s), frameTags, ...(project.headings && { headings: project.headings }) };
  return { data, width: atlasWidth, height: atlasHeight, metadata: { frames: entries, animations, meta } };
}

// An Aseprite-style tag for an animation that plays one run of frames in recipe order: forward, backward, or forward
// and back without repeating either end (a ping-pong of a, b, c plays a, b, c, b). `from` and `to` are indices into
// the atlas's frames, lowest first. Any other sequence (holds, skips, frames from all over) has no from/to range, so
// it gets no tag: the atlas's `animations` lists every animation in full.
export function frameTag(name, sequence) {
  const first = sequence[0], last = sequence.at(-1), runs = (list, step) => list.every((index, i) => i === 0 || index - list[i - 1] === step);
  if (runs(sequence, 1)) return { name, from: first, to: last, direction: 'forward' };
  if (runs(sequence, -1)) return { name, from: last, to: first, direction: 'reverse' };
  if (sequence.length % 2 === 0) {
    const peak = sequence.length / 2, up = sequence.slice(0, peak + 1), down = sequence.slice(peak + 1);
    if (runs(up, 1) && down.every((index, i) => index === up[peak - 1 - i])) return { name, from: first, to: up[peak], direction: 'pingpong' };
  }
  return null;
}
export const toHex = color => '#' + [...color].slice(0, color[3] === 255 ? 3 : 4).map(v => v.toString(16).padStart(2, '0')).join('');
