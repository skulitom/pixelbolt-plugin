// Atlas packing for rendered recipes and direct drawing sheets.
// Use the same dimensions, grid, alpha, timing, anchors and tags for both. Browser-safe.
// Keep this independent of the recipe renderer and of the PNG and GIF codecs.
import { fail, scalePixels, PNG_PIXELS } from './raster.js';

// Exported stills are a collection of named frames, with no implicit flipbook.
export function atlasForExport(metadata, still) {
  if (!still) return metadata;
  const { animations, meta: { frameTags, ...meta }, ...rest } = metadata;
  return { ...rest, meta };
}

// The atlas and each frame (every frame is also exported on its own) must each fit one PNG at the sheet's scale. When
// they do not, the refusal is at project.sheet.scale and names the largest scale at which both fit; fewer columns only
// where the last row leaves empty cells and a narrower grid fits, and what to change when even scale 1 does not fit.
// `size` is the atlas at the sheet's scale; `trimmedAt(k)` packs a trimmed atlas at scale k (a grid needs no packing).
export function sheetFits({ count, width, height, columns, padding, scale, trim }, size, trimmedAt = null) {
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

const round6 = value => Math.round(value * 1e6) / 1e6;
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
