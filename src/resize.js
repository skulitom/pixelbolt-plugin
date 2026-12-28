// A recipe on a canvas of another size: the same drawing, cut to a window or given margins, never scaled. The window
// is chosen from what the frames draw (the one holding the most drawn pixels), every operation moves by one whole
// offset (a layer's by its own x and y as well), and the result renders exactly as that window of the original does:
// a margin shows the background, or nothing. With fewer frames (`keepFrames`): evenly spaced frames of each
// animation, playing as long as before. Browser-compatible.
import { CANVAS_SIDE, FRAME_AREA, frameAreaProblem, frameTotalProblem, isObject, layerOffset, parseColor, renderProject, fail } from './core.js';
import { frameParts } from './fx.js';
import { retainedMaterials } from './materials.js';
import { snapFrame } from './temporal.js';


// "32x32", "32×32" or [32, 32]: an animation frame's size, at most CANVAS_SIDE a side and FRAME_PIXELS in all.
export function readSize(value, path = 'size') {
  const parts = typeof value === 'string' ? /^(\d{1,4})[x×](\d{1,4})$/i.exec(value.trim())?.slice(1).map(Number) : value;
  if (!Array.isArray(parts) || parts.length !== 2 || parts.some(side => !Number.isInteger(side) || side < 1 || side > CANVAS_SIDE)) {
    fail(path, `expected a canvas size such as "32x32", each side from 1 to ${CANVAS_SIDE}`);
  }
  const problem = frameAreaProblem(parts[0], parts[1]);
  if (problem) fail(path, problem);
  return parts;
}

// Where the new canvas starts along one axis, in the old canvas's pixels (negative when it grows). `drawn` counts the
// drawn pixels of every frame per column or row. A smaller canvas takes the window with the most of them; a tie, and
// a larger canvas, keep an edge the drawing touches as an edge (a floor stays the floor) and centre otherwise.
function start(drawn, size) {
  const old = drawn.length, low = drawn[0] > 0, high = drawn[old - 1] > 0;
  const preferred = high && !low ? old - size : low && !high ? 0 : Math.floor((old - size) / 2);
  if (size >= old) return preferred;
  let sum = 0;
  for (let i = 0; i < size; i++) sum += drawn[i];
  let best = 0, most = sum;
  for (let at = 1; at + size <= old; at++) {
    sum += drawn[at + size - 1] - drawn[at - 1];
    if (sum > most || (sum === most && Math.abs(at - preferred) <= Math.abs(best - preferred))) { best = at; most = sum; }
  }
  return best;
}

// Operations that only place something: they move with the canvas. The rest read the whole canvas (an outline, a
// flood fill, a dither's pattern), so the same operation on another canvas would draw something else.
const PLACED = new Set(['pixel', 'rect', 'ellipse', 'line', 'polygon', 'clear', 'grid', 'stamp', 'panel', 'text', 'copy', 'autotile', 'box', 'tilemap', 'replace']);

// What a move puts partly off the canvas keeps only its part on it, and what it puts wholly off is left out: a
// plain grid keeps those rows and columns, a plain stamp becomes a copy of that rectangle of its symbol, a pixel
// goes. None of it was ever drawn, and left in the recipe every later validate, render and export would report it as
// clipped, a warning nobody can act on after asking for the cut. Anything scaled, flipped or turned is left as it is.
function onCanvas(op, { width, height, symbols }) {
  if (op.op === 'pixel') return op.x >= 0 && op.y >= 0 && op.x < width && op.y < height ? op : null;
  const source = op.op === 'grid' ? op.rows : op.op === 'stamp' ? symbols?.[op.symbol] : null;
  if ((op.scale ?? 1) !== 1 || op.flipX || op.flipY || op.rotate || !Array.isArray(source) || source.some(row => typeof row !== 'string')) return op;
  const rows = source.map(row => [...row]), wide = Math.max(0, ...rows.map(row => row.length));
  const top = Math.max(0, -op.y), bottom = Math.min(rows.length, height - op.y), left = Math.max(0, -op.x), right = Math.min(wide, width - op.x);
  if (bottom <= top || right <= left) return null;
  if (!top && !left && bottom === rows.length && right === wide) return op;
  const at = { x: op.x + left, y: op.y + top };
  // Cropping a stamp bakes its visible native window into a copy.
  const { turn, ...stamp } = op;
  return op.op === 'grid' ? { ...op, ...at, rows: rows.slice(top, bottom).map(row => row.slice(left, right).join('')) }
    : { ...stamp, op: 'copy', ...at, sx: left, sy: top, w: right - left, h: bottom - top };
}

// What ties a recipe to its own canvas, so that no other size can draw it: an operation that reads the whole canvas,
// or a frame moved after it is drawn, which brings in what lay beside the window the new canvas never drew. Checked
// before the frame total, which fewer frames meet, so a refusal never sends the caller to a change that cannot help.
function tiedToCanvas(recipe, path) {
  recipe.frames.forEach((frame, index) => {
    const p = `frames[${index}]`;
    for (const key of ['flipX', 'flipY', 'wrap', 'tile', 'translate']) {
      if (key === 'translate' ? frame.translate?.some(Boolean) : frame[key]) fail(path, `${p}.${key} is tied to the canvas size, so this recipe cannot move to another one; change the size in its source instead`);
    }
    const lists = [[`${p}.ops`, frame.ops ?? []], ...(frame.layers ?? []).map((layer, li) => [`${p}.layers[${li}].ops`, layer.ops ?? []])];
    for (const [list, ops] of lists) ops.forEach((op, i) => {
      if (!PLACED.has(op.op) || (op.op === 'copy' && op.symbol === undefined)) {
        fail(path, `${list}[${i}] is ${op.op === 'copy' ? 'a copy from another frame' : `"${op.op}"`}, which reads the whole canvas, so this recipe cannot move to another canvas size; change the size in its source instead`);
      }
    });
  });
}

// What a frame-total refusal adds for a recipe of several animations, where fewer frames (--frames, frames) count per
// animation: the most of each a keep may leave for the frames kept to fit, and how many that keeps (keepFrames is the
// count), or else keeping fewer animations. Nothing for one animation, whose frames that fit the total already says.
function fewerRoute(recipe, width, height, path) {
  const lengths = Object.values(recipe.animations ?? {}).map(animation => animation.frames.length);
  if (lengths.length < 2) return '';
  const cli = path.startsWith('--'), fits = Math.floor(FRAME_AREA / (width * height)), left = count => keepFrames(recipe, count).recipe.frames.length;
  const animation = cli ? '--animation <name>' : 'animation <name>';
  // The largest count from 1 to one below the longest animation that fits, by halving: keeping more of each
  // animation keeps more in all (animations that share frames may stray by a frame, and the count named is exact).
  let low = 0, high = Math.min(256, Math.max(...lengths) - 1), kept = 0;
  while (low < high) {
    const mid = Math.floor((low + high + 1) / 2), count = left(mid);
    if (count <= fits) { low = mid; kept = count; } else high = mid - 1;
  }
  if (!low) return `; keep fewer animations with ${animation}`;
  return `; ${cli ? '--frames' : 'frames'} ${low} keeps ${kept} (${low} of each animation's, evenly spaced), or keep fewer animations with ${animation}`;
}

// `canvas`, { width, height, symbols }, also cuts what the move puts off the new canvas (not for a layer sorted by
// ground, where a grid stands on its lowest row).
function moveOps(ops, dx, dy, canvas) {
  return ops.map(op => {
    if (op.op === 'replace') return op;
    const moved = { ...op, x: (op.x ?? 0) + dx, y: (op.y ?? 0) + dy };
    if (op.op === 'line') { moved.x2 = op.x2 + dx; moved.y2 = op.y2 + dy; }
    if (op.ground !== undefined) moved.ground = op.ground + dy;
    return canvas ? onCanvas(moved, canvas) : moved;
  }).filter(Boolean);
}

// { recipe, resized: { from, offset, cut } }: `offset` is where the new canvas starts in the old one, `cut` the share
// of the drawn pixels (over every frame) that the new canvas leaves out.
export function resizeRecipe(recipe, size, path = 'size') {
  const [width, height] = readSize(size, path), project = renderProject(recipe), { width: oldWidth, height: oldHeight } = project;
  tiedToCanvas(recipe, path);
  const tooMany = frameTotalProblem(project.frames.length, width, height);
  if (tooMany) fail(path, `${tooMany}${fewerRoute(recipe, width, height, path)}`);
  const columns = new Array(oldWidth).fill(0), rows = new Array(oldHeight).fill(0);
  for (const frame of project.frames) {
    for (let y = 0; y < oldHeight; y++) for (let x = 0; x < oldWidth; x++) if (frame.data[(y * oldWidth + x) * 4 + 3]) { columns[x]++; rows[y]++; }
  }
  const ox = start(columns, width), oy = start(rows, height), dx = -ox, dy = -oy;
  let total = 0, kept = 0;
  for (const frame of project.frames) {
    for (let y = 0; y < oldHeight; y++) for (let x = 0; x < oldWidth; x++) if (frame.data[(y * oldWidth + x) * 4 + 3]) {
      total++;
      if (x >= ox && x < ox + width && y >= oy && y < oy + height) kept++;
    }
  }
  // What the old canvas cut off (an operation hanging over an edge, a layer moved past one) would show in a new
  // margin, so the list that drew it ends by clearing everything outside the part of the new canvas it could reach.
  // Frame operations draw before the layers and each layer draws on a canvas of its own, so each list clears for
  // itself, and only a list that was cut. A render names up to sixteen places that were cut, so a recipe with more is
  // asked frame by frame (what a frame continues changes nothing that is cut), and in a frame with more than that any
  // list may have been. A replace is never cut, since it reaches every pixel of its canvas: the margins too.
  const { animations, sheet, materials, materialStyle, ...single } = recipe;
  const timedFrames = pinTrackTimes(recipe);
  // The places cut in one frame, as paths within it (ops[2], layers[0], layers[1].ops[0]), or null for any.
  const cutIn = ({ from, ...frame }, index) => {
    const whole = !project.clippingOmitted || recipe.frames.length === 1;
    const made = whole ? project : renderProject({ ...single, frames: [{ ...frame, time: timedFrames[index].time }] });
    const under = `project.frames[${whole ? index : 0}].`;
    return made.clippingOmitted ? null : (made.clipping ?? []).filter(entry => entry.path.startsWith(under)).map(entry => entry.path.slice(under.length));
  };
  const overhangs = (cut, list, ops) => ops.some(op => op.op === 'replace')
    || (ops.length > 0 && (!cut || cut.some(at => at.startsWith(list) && (at.length === list.length || '.['.includes(at[list.length])))));
  // Clears for the new canvas outside columns x0 to x1 and rows y0 to y1 (ends excluded), none over another.
  const between = (value, low, high) => Math.max(low, Math.min(high, value));
  const outside = (x0, x1, y0, y1) => {
    x0 = between(x0, 0, width); x1 = between(x1, x0, width); y0 = between(y0, 0, height); y1 = between(y1, y0, height);
    return [
      x1 > x0 && y0 > 0 && { op: 'clear', x: x0, y: 0, w: x1 - x0, h: y0 },
      x1 > x0 && y1 < height && { op: 'clear', x: x0, y: y1, w: x1 - x0, h: height - y1 },
      x0 > 0 && { op: 'clear', x: 0, y: 0, w: x0, h: height },
      x1 < width && { op: 'clear', x: x1, y: 0, w: width - x1, h: height }
    ].filter(Boolean);
  };
  // Frame operations clear the background with the rest, so a visible one is painted back: once a pixel (it may be
  // partly clear), and in its own colour whatever the frame's palette says.
  const background = parseColor(recipe.background ?? 'transparent', project.palette), margins = outside(dx, dx + oldWidth, dy, dy + oldHeight);
  if (background[3]) margins.push(...margins.map(clear => ({ ...clear, op: 'rect', color: `#${background.map(value => value.toString(16).padStart(2, '0')).join('')}` })));
  const point = ([x, y]) => [x + dx, y + dy], canvas = { width, height, symbols: recipe.symbols };
  const frames = recipe.frames.map((frame, index) => {
    // Cropping grids and stamps needs actual texels. Project part pivots only
    // after scaling their vertices, so keep their fractional translation.
    const residuals = new Map();
    if (recipe.stableMotion) frame = snapFrame(frame,index,fail,residuals);
    const p = `frames[${index}]`, ops = moveOps(frame.ops ?? [], dx, dy, canvas);
    // A layer is drawn on a canvas of its own, cut by it, then moved by the layer's x and y and cut by the frame.
    // Here its operations take that move as well, so its canvas is the new one, and what either cut took is cleared.
    const offsets = (frame.layers ?? []).map(layer => layerOffset(layer, frame.groups));
    const moved = offsets.map(([x, y], li) => {
      const layer = frame.layers[li];
      return moveOps(layer.ops ?? [], dx + (layer.part ? 0 : x), dy + (layer.part ? 0 : y), layer.sort ? null : canvas);
    });
    const beyond = offsets.map(([x, y], li) => frame.layers[li].part ? outside(dx, dx + oldWidth, dy, dy + oldHeight)
      : outside(dx + Math.max(0, x), dx + oldWidth + Math.min(0, x), dy + Math.max(0, y), dy + oldHeight + Math.min(0, y)));
    const cut = margins.length || beyond.some(clears => clears.length) ? cutIn(frame, index) : [];
    if (margins.length && overhangs(cut, 'ops', frame.ops ?? [])) ops.push(...margins);
    const layers = frame.layers?.map(({ x, y, group, ...layer }, li) => {
      const scope = `layers[${li}]`;
      const partCut = layer.part && (!cut || cut.some(at => at.startsWith(`${scope}.part`)));
      if (beyond[li].length && (partCut || overhangs(cut, scope, layer.ops ?? []))) {
        // A sorted layer takes only what stands on the ground, and nothing that stands there erases.
        if (layer.sort) fail(path, `${p}.layers[${li}] is sorted by ground and draws past the canvas where the new one has a margin, which a sorted layer cannot clear, so this recipe cannot move to that canvas size; change the size in its source instead`);
        moved[li].push(...beyond[li]);
      }
      // The part pivot already includes the group move; post-part operations use canvas coordinates.
      const [rx,ry] = residuals.get(frame.layers[li]) ?? [0,0];
      return { ...layer, ...(layer.part && { x: offsets[li][0] + dx + rx, y: offsets[li][1] + dy + ry }), ...((layer.ops || moved[li].length > 0) && { ops: moved[li] }) };
    });
    const { groups, ...resizedFrame } = frame;
    return {
      ...resizedFrame,
      ...(frame.anchor && { anchor: point(frame.anchor) }),
      ...(frame.points && { points: Object.fromEntries(Object.entries(frame.points).map(([name, at]) => [name, point(at)])) }),
      ...((frame.ops || ops.length > 0) && { ops }),
      ...(layers && { layers }),
      // Corrections are single canvas pixels, and one outside the canvas is an error, so those cut off are left out.
      ...(frame.pixels && { pixels: frame.pixels.map(pixel => ({ ...pixel, x: pixel.x + dx, y: pixel.y + dy })).filter(pixel => pixel.x >= 0 && pixel.y >= 0 && pixel.x < width && pixel.y < height) })
    };
  });
  return {
    recipe: { ...recipe, width, height,
      ...(materialStyle?.light && {materialStyle:{...materialStyle,light:point(materialStyle.light).map(v=>Math.max(-4096,Math.min(4096,v)))}}),
      ...(materials && { materials:Object.fromEntries(Object.entries(materials).map(([key,m]) =>
      [key,m.surfaceY === undefined ? m : { ...m, surfaceY:Math.max(-4096,Math.min(4096,m.surfaceY+dy)) }])) }), ...(recipe.anchor && { anchor: point(recipe.anchor) }), frames },
    resized: { from: [oldWidth, oldHeight], offset: [ox, oy], cut: total === kept ? 0 : Math.max(0.001, Math.round((total - kept) / total * 1000) / 1000) }
  };
}

// What a reply says about a resize: nothing when the whole drawing is kept.
export function resizeWarning({ from, cut }, [width, height]) {
  if (!cut) return null;
  const share = cut < 0.01 ? 'under 1%' : `${Math.round(cut * 100)}%`;
  return `The ${width}×${height} canvas leaves out ${share} of what the ${from[0]}×${from[1]} drawing draws (cut, not scaled): look at it before delivering, and say so if it shows.`;
}

// The empty margins a larger canvas puts round the drawing's own canvas, by side, or null when there are none: what a
// reply says of a 16×32 flame asked for at 32×32, which fills half of what was asked.
export function resizeMargins({ from, offset }, [width, height]) {
  const sides = { left: -offset[0], right: offset[0] + width - from[0], top: -offset[1], bottom: offset[1] + height - from[1] };
  const margins = Object.fromEntries(Object.entries(sides).filter(([, pixels]) => pixels > 0));
  return Object.keys(margins).length ? margins : null;
}

// Sampling depends on the elapsed time in the full source. Pin only animated instances before
// rendering a frame on its own, dropping its predecessors or redistributing their durations.
function pinTrackTimes(recipe) {
  if ((!recipe.scaleTracks && !recipe.materials) || !Array.isArray(recipe.frames)) return recipe.frames;
  let elapsed = 0;
  return recipe.frames.map(frame => {
    const time = elapsed;
    elapsed += frame?.duration ?? 100;
    return frame?.time === undefined && Array.isArray(frame?.layers) && (recipe.materials || frame.layers.some(layer => typeof layer?.scale === 'string'))
      ? { ...frame, time } : frame;
  });
}
// A recipe whose animations play at most `count` frames: of an animation that lists more, evenly spaced ones are kept
// and the rest removed. A loop keeps frame floor(i × F / count), so the step across its seam is as even as the others;
// a one-shot or a pingpong keeps its first and last, where a one-shot's last is the last that draws anything, so an
// effect that fades to nothing keeps a picture in every frame. A kept frame lasts as long as the frames it stands
// for, so the animation plays as long as before. Returns { recipe, kept: { <animation>: "8 of 19" }, notes }.
export function keepFrames(recipe, count, path = 'frames') {
  if (!Number.isInteger(count) || count < 1 || count > 256) fail(path, 'expected how many frames each animation keeps, a whole number from 1 to 256');
  const timed = { ...recipe, frames: pinTrackTimes(recipe) };
  const { project, draws } = frameFacts(timed), names = recipe.frames.map(frame => frame.name), index = new Map(names.map((name, i) => [name, i]));
  const animations = recipe.animations ?? { default: { frames: names } }, kept = {}, next = {}, wanted = new Map(), dropped = new Set();
  for (const [key, animation] of Object.entries(animations)) {
    const listed = animation.frames.map(name => index.get(name)), F = listed.length, pingpong = animation.direction === 'pingpong';
    // A pingpong plays its inner frames twice: 2 × listed − 2 frames.
    const N = pingpong ? Math.max(2, Math.floor((count + 2) / 2)) : count, ends = pingpong || animation.loop === false;
    let last = F - 1;
    if (!pingpong) while (last >= N && !draws(listed[last])) last--;
    const picks = F <= N ? listed.map((_, i) => i) : Array.from({ length: N }, (_, i) => ends ? (N === 1 ? 0 : Math.round(i * last / (N - 1))) : Math.floor(i * F / N));
    picks.forEach((at, i) => {
      const frame = listed[at], lasts = listed.slice(at, picks[i + 1] ?? F).reduce((sum, each) => sum + project.frames[each].duration, 0);
      wanted.set(frame, (wanted.get(frame) ?? new Set()).add(lasts));
    });
    next[key] = { ...animation, frames: picks.map(at => names[listed[at]]) };
    if (F > N) { kept[key] = `${N} of ${F}`; for (const frame of listed) dropped.add(frame); }
  }
  if (!Object.keys(kept).length) return { recipe, kept, notes: [`Every animation already plays ${count} frame${count === 1 ? '' : 's'} or fewer, so none was removed.`] };
  // A frame still played, or one a remaining frame is drawn from (`from`, a copy), stays.
  const stays = new Set(wanted.keys()), sources = frame => [frame.from, ...[...(frame.ops ?? []), ...(frame.layers ?? []).flatMap(layer => layer.ops ?? [])].filter(op => op.op === 'copy').map(op => op.from)].filter(name => index.has(name)).map(name => index.get(name));
  for (let i = recipe.frames.length - 1; i >= 0; i--) if (stays.has(i) || !dropped.has(i)) for (const source of sources(recipe.frames[i])) stays.add(source);
  const remains = (_, i) => stays.has(i) || !dropped.has(i), notes = [];
  // A duration is the frame's own: one played at two lengths keeps the length it had.
  const frames = timed.frames.map((frame, i) => {
    const lasts = wanted.get(i);
    if (!lasts || (lasts.size === 1 && lasts.has(project.frames[i].duration))) return frame;
    if (lasts.size > 1) { notes.push(`Frame "${frame.name}" is played more than once, so it keeps its ${project.frames[i].duration} ms and its animations no longer play exactly as long as before.`); return frame; }
    const merged = [...lasts][0];
    if (merged > 60000) {
      notes.push(`Frame "${frame.name}" merged to ${merged} ms and was clamped to the 60000 ms frame limit.`);
      return { ...frame, duration: 60000 };
    }
    return { ...frame, duration: merged };
  }).filter(remains);
  // Frames kept only to draw others from are no longer played, so the animation that played every frame is spelled out.
  const explicit = recipe.animations !== undefined || frames.length > next.default.frames.length;
  const made = { ...recipe, frames, ...(explicit && { animations: next }) };
  if (made.materials) made.materials = retainedMaterials(made.materials, frames);
  return { recipe: keepHeadings(made, recipe.headings), kept, notes };
}

// `recipe` with the `headings` lookup of what it still has: a heading whose frame was removed no longer has one, nor
// does a name whose animation was, and a lookup left with neither goes.
function keepHeadings(recipe, headings) {
  if (!isObject(headings)) return recipe;
  const frames = new Set(recipe.frames.map(frame => frame.name)), animations = recipe.animations ?? {};
  const left = (map, has) => Object.fromEntries(Object.entries(map).filter(([, name]) => has(name))), some = map => Object.keys(map).length > 0;
  const made = { ...headings };
  if (isObject(headings.frames)) { made.frames = left(headings.frames, name => frames.has(name)); if (!some(made.frames)) delete made.frames; }
  if (isObject(headings.animations)) {
    made.animations = Object.fromEntries(Object.entries(headings.animations).map(([name, by]) => [name, isObject(by) ? left(by, animation => Object.hasOwn(animations, animation)) : by]).filter(([, by]) => !isObject(by) || some(by)));
    if (!some(made.animations)) delete made.animations;
  }
  const { headings: old, ...rest } = recipe;
  return made.frames || made.animations ? { ...recipe, headings: made } : rest;
}

// What keepFrames reads of each frame: its duration (project.frames[i].duration) and whether it draws. An effect
// compiled for fewer frames (compileEffects' `frames`) may make more than a recipe's frames hold together, so when they
// do, and no frame is drawn from another, they are rendered a run at a time (frameParts) and only these are kept.
function frameFacts(recipe) {
  const area = recipe?.width * recipe?.height, frames = recipe?.frames;
  const drawsIn = ({ data }) => { for (let i = 3; i < data.length; i += 4) if (data[i]) return true; return false; };
  const copies = frame => frame?.from !== undefined || [...(frame?.ops ?? []), ...(frame?.layers ?? []).flatMap(layer => layer?.ops ?? [])].some(op => op?.op === 'copy');
  const parts = !recipe?.materials && Number.isInteger(area) && area >= 1 && Array.isArray(frames) && frames.length <= 256 && !frames.some(copies) ? frameParts(frames, area) : null;
  if (!parts || parts.length < 2) {
    const project = renderProject(recipe);
    return { project, draws: frame => drawsIn(project.frames[frame]) };
  }
  const facts = [];
  for (const part of parts) {
    for (const frame of renderProject({ ...recipe, frames: part, animations: { all: { frames: part.map(frame => frame.name) } } }).frames) facts.push({ duration: frame.duration, draws: drawsIn(frame) });
  }
  return { project: { frames: facts }, draws: frame => facts[frame].draws };
}

// A recipe that keeps only the animations named, and the frames they play or are drawn from: one spell out of a
// preset that holds thirteen. Returns { recipe, dropped } (the animations left out).
export function keepAnimations(recipe, names, path = 'animation') {
  const wanted = (Array.isArray(names) ? names : [names]).filter(name => typeof name === 'string' && name);
  const has = Object.keys(recipe.animations ?? {});
  if (!wanted.length) fail(path, 'expected the name of an animation to keep');
  for (const name of wanted) if (!has.includes(name)) fail(path, `no animation ${JSON.stringify(name)}; this one has ${has.length ? has.join(', ') : 'only its frames in order, with no named animation'}`);
  const index = new Map(recipe.frames.map((frame, i) => [frame.name, i])), stays = new Set(wanted.flatMap(name => recipe.animations[name].frames.map(frame => index.get(frame))));
  const sources = frame => [frame.from, ...[...(frame.ops ?? []), ...(frame.layers ?? []).flatMap(layer => layer.ops ?? [])].filter(op => op.op === 'copy').map(op => op.from)].filter(name => index.has(name)).map(name => index.get(name));
  for (let i = recipe.frames.length - 1; i >= 0; i--) if (stays.has(i)) for (const source of sources(recipe.frames[i])) stays.add(source);
  const made = { ...recipe, frames: pinTrackTimes(recipe).filter((_, i) => stays.has(i)), animations: Object.fromEntries(wanted.map(name => [name, recipe.animations[name]])) };
  return { recipe: keepHeadings(made, recipe.headings), dropped: has.filter(name => !wanted.includes(name)) };
}
