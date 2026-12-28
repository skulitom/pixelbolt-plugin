// What a render delivered, and how it differs from what the user asked for (`expect`). Each problem names the file
// and the call that fixes it, so an agent can correct an export before handing it on. Read-only: it never changes
// the bundle.
import { PixelError, isObject, renderProject, displayScale, CANVAS_SIDE as CANVAS, FRAME_LIMIT, frameFits, frameAreaProblem, STILL_SIDE, FRAME_AREA, sheetColumns, stillsHaveNoAnimation, stillTileSet } from './core.js';
import { autotileFrames } from './autotile.js';
import { briefPixelFaults } from './inspect.js';
import { idsOf } from './craft.js';

// The format's limits, as core.js enforces them, so no fix asks for a recipe the renderer refuses: an animation
// frame's side and area (from core.js), sheet.scale, source frames, their total area, and the names one animation
// lists. A pingpong of n names (n > 2) plays 2n - 2 frames, so an animation plays at most 2,046.
const SCALE = 16, SOURCE_FRAMES = 256, ATLAS = 16777216, NAMES = 1024, PLAYED = 2 * NAMES - 2;
// The pixels one export's APNG animations hold (export.js), and all of one render's GIFs (mcp.js, gif.js).
const EXPORT_PIXELS = 67108864, GIF_PIXELS = 67108864;
// The size asked of a frame file: at most a still's side, the most one PNG holds of a square.
// An asked side past which a size is offered as a smaller canvas enlarged: a still's (beside the still itself), and an
// animation's whose frames the export refuses at that size. Up to it, a size is the canvas itself, or refused.
const ENLARGED_PAST = 256;
const LIMITS = { width: STILL_SIDE, height: STILL_SIDE, frames: PLAYED, colors: 65536, gifScale: SCALE };
// Every field expect reads, those a grid guess is pointed from included.
const FIELDS = new Set([...Object.keys(LIMITS), 'transparent', 'loop', 'sheet', 'rows', 'columns']);
// The sprite sheet the user named: its size in pixels, or its grid (a one-row strip is { "rows": 1 }).
const SHEET = { width: ATLAS, height: ATLAS, columns: SOURCE_FRAMES, rows: SOURCE_FRAMES };

// `recipe`, when given, names its animations: a count asked under one of their names is pointed to expect.frames.
export function readExpect(expect, recipe) {
  if (expect === undefined) return undefined;
  if (expect === null || typeof expect !== 'object' || Array.isArray(expect)) throw new PixelError('expect', 'expected an object such as { "width": 32, "height": 32, "frames": 8 }');
  for (const [key, value] of Object.entries(expect)) {
    // loop: one answer for every animation, or an answer per animation name (an idle that loops beside a jump that ends).
    if (key === 'loop' && isObject(value)) {
      if (!Object.keys(value).length) throw new PixelError('expect.loop', 'expected true or false, or animation names with theirs such as { "idle": true, "jump": false }');
      for (const [name, each] of Object.entries(value)) if (typeof each !== 'boolean') throw new PixelError(`expect.loop.${name}`, 'expected true or false');
      continue;
    }
    if (key === 'loop') { if (typeof value !== 'boolean') throw new PixelError('expect.loop', 'expected true or false, or an answer per animation such as { "idle": true, "jump": false }'); continue; }
    if (key === 'transparent') { if (typeof value !== 'boolean') throw new PixelError(`expect.${key}`, 'expected true or false'); continue; }
    if (key === 'sheet') {
      if (value === null || typeof value !== 'object' || Array.isArray(value) || !Object.keys(value).length) throw new PixelError('expect.sheet', 'expected the sprite sheet the user asked for, such as { "width": 640, "height": 64 } or { "rows": 1 } for a one-row strip');
      for (const [field, count] of Object.entries(value)) {
        if (!Object.hasOwn(SHEET, field)) throw new PixelError(`expect.sheet.${field}`, 'unknown field; use width, height, columns or rows');
        if (!Number.isInteger(count) || count < 1 || count > SHEET[field]) throw new PixelError(`expect.sheet.${field}`, `expected a whole number from 1 to ${SHEET[field]}`);
      }
      continue;
    }
    // A sheet's grid is asked in expect.sheet: {"rows": 1} at the top level was a guess at a one-row strip. Both
    // fields, when both were given, are suggested together, beside any expect.sheet already there.
    if (key === 'rows' || key === 'columns') {
      const grid = ['columns', 'rows'].filter(field => Object.hasOwn(expect, field)), own = isObject(expect.sheet) ? expect.sheet : {};
      const sheet = { ...own, ...Object.fromEntries(grid.map(field => [field, Number.isInteger(expect[field]) && expect[field] > 0 && expect[field] <= SOURCE_FRAMES ? expect[field] : 1])) };
      throw new PixelError(`expect.${grid[0]}`, `unknown field${grid.length > 1 ? ', as is expect.rows' : ''}; a sheet's ${grid.join(' and ')} go in expect.sheet: {"sheet": {${Object.entries(sheet).map(([field, count]) => `${JSON.stringify(field)}: ${JSON.stringify(count)}`).join(', ')}}}`);
    }
    // A count under an animation's name was meant for expect.frames: every such key is suggested there, beside any
    // counts expect.frames already gives.
    const animations = isObject(recipe?.animations) ? recipe.animations : {}, meant = name => !FIELDS.has(name) && Object.hasOwn(animations, name);
    if (meant(key)) {
      const counts = { ...(isObject(expect.frames) && expect.frames), ...Object.fromEntries(Object.entries(expect).filter(([name]) => meant(name)).map(([name, count]) => [name, Number.isInteger(count) && count > 0 && count <= PLAYED ? count : 1])) };
      throw new PixelError(`expect.${key}`, `unknown field; ${JSON.stringify(key)} is an animation, and a count per animation goes in expect.frames: {"frames": {${Object.entries(counts).map(([name, count]) => `${JSON.stringify(name)}: ${JSON.stringify(count)}`).join(', ')}}}`);
    }
    if (!Object.hasOwn(LIMITS, key)) throw new PixelError(`expect.${key}`, 'unknown field; use width, height, frames, colors, transparent, loop, gifScale or sheet');
    // frames: one count for every animation, or a count per animation name.
    if (key === 'frames' && value !== null && typeof value === 'object' && !Array.isArray(value)) {
      if (!Object.keys(value).length) throw new PixelError('expect.frames', 'expected a whole number, or animation names with their counts such as { "idle": 4, "walk": 8 }');
      for (const [name, count] of Object.entries(value)) if (!Number.isInteger(count) || count < 1 || count > PLAYED) throw new PixelError(`expect.frames.${name}`, `expected a whole number from 1 to ${PLAYED}`);
      continue;
    }
    if (!Number.isInteger(value) || value < 1 || value > LIMITS[key]) throw new PixelError(`expect.${key}`, `expected a whole number from 1 to ${LIMITS[key]}${key === 'frames' ? ' (the frames each animation plays), or a count per animation such as { "idle": 4, "walk": 8 }' : ''}`);
  }
  return expect;
}

const gifFiles = gifs => gifs.map(gif => `gifs/${gif.animation}.gif`).slice(0, 8).join(', ');
const list = (names, limit = 8) => names.slice(0, limit).map(name => JSON.stringify(name)).join(', ') + (names.length > limit ? ` and ${names.length - limit} more` : '');
// The whole number k with canvas * k = asked on every given side, if there is one.
const wholeScale = (pairs, max) => {
  const scales = pairs.filter(([asked]) => asked !== undefined).map(([asked, canvas]) => asked / canvas);
  return scales.length && scales.every(k => k === scales[0] && Number.isInteger(k) && k >= 1 && k <= max) ? scales[0] : null;
};

// Why the exporter would refuse this project at canvas w x h and sheet.scale k, or null: the frames' total area, the
// animations' pixels and the atlas. A trimmed atlas packs each frame's visible bounds, so the change is rendered
// (with the current drawing) to measure it; an untrimmed one is a grid.
function exportBudget({ width, frames, animations, sheet }, w, h, k, recipe) {
  if (frames.length > 1 && !frameFits(w, h)) return frameAreaProblem(w, h);
  if (w * h * frames.length > FRAME_AREA) return `${frames.length} frames of ${w}x${h} pass the limit of 4,194,304 pixels of frames`;
  const played = Object.values(animations).reduce((sum, item) => sum + item.frames.length, 0);
  if (played * w * h * k * k > EXPORT_PIXELS) return `${played} played frames at ${w * k}x${h * k} pass the 67,108,864 animation pixels an export holds`;
  if (sheet.trim && recipe !== undefined) {
    try { renderProject({ ...recipe, width: w, height: h, sheet: { ...recipe.sheet, scale: k } }); }
    catch (error) { return error.path === 'project.sheet.scale' && error.message.includes(' atlas of ') ? `an atlas of ${frames.length} trimmed frames at sheet.scale ${k} passes 16,777,216 pixels` : `sheet.scale ${k} is refused (${error.message})`; }
  } else {
    // Columns the recipe leaves out follow the frame width.
    const columns = recipe?.sheet?.columns ?? (recipe === undefined && sheet.columns !== sheetColumns(frames.length, width) ? sheet.columns : sheetColumns(frames.length, w));
    if (columns * (w + sheet.padding * 2) * k * Math.ceil(frames.length / columns) * (h + sheet.padding * 2) * k > ATLAS) return `an atlas of ${frames.length} frames at ${w * k}x${h * k} passes 16,777,216 pixels`;
  }
  return null;
}
const tooBig = (reason, sheet) => `${reason}: ask for fewer frames or a smaller size${reason.includes('an atlas') && !sheet.trim ? ', or set sheet.trim if the frames have empty margins' : ''}`;

// The sprite sheet against expect.sheet. A grid sheet is sheet.columns cells across (8 at most by default) and as many
// rows as the frames need; a trimmed atlas packs each frame's visible bounds, so its size follows the drawing and it
// has no grid. The fix is the column count that makes the asked sheet with the fewest empty cells, at the frame size
// expect asks for (a frame-size fix may change sheet.scale, and its cells with it). A fix that only changes the columns
// names the render's own option for the call made (call: "cli" or "mcp"), which needs no patch, when the option takes it
// (1 to the frame count); otherwise, and without a call, the patch.
function sheetProblem(project, expect, recipe, call, patch) {
  const { name, width, height, frames, sheet } = project, want = expect.sheet, n = frames.length, rows = c => Math.ceil(n / c);
  const got = sheet.trim ? { width: sheet.width, height: sheet.height, trimmed: true } : { width: sheet.width, height: sheet.height, columns: sheet.columns, rows: rows(sheet.columns) };
  if (Object.entries(want).every(([key, value]) => got[key] === value)) return null;
  const problem = fix => ({ file: `${name}.png`, asked: want, got, fix });
  let k = expect.width !== undefined || expect.height !== undefined ? wholeScale([[expect.width, width], [expect.height, height]], SCALE) : sheet.scale;
  // A frame size no whole scale makes, or one the export refuses: a sheet asked by its size waits for it, while a
  // grid asked by columns or rows alone doesn't depend on the cells' size.
  if (k === null || (k !== sheet.scale && exportBudget(project, width, height, k, recipe))) {
    if (want.width !== undefined || want.height !== undefined) return problem(k === null ? 'no whole sheet.scale makes the frame size asked for yet: fix the frame size first (its own problem), then render and check the sheet again' : `the frame size asked for is refused at sheet.scale ${k} (its own problem says why): settle the frame size first, then render and check the sheet again`);
    k = sheet.scale;
  }
  const cellW = (width + sheet.padding * 2) * k, cellH = (height + sheet.padding * 2) * k;
  const cells = `${cellW}x${cellH} cells${sheet.padding ? ` (each frame with ${sheet.padding * k} px of padding a side)` : ''}`;
  const fits = c => (want.width === undefined || c * cellW === want.width) && (want.height === undefined || rows(c) * cellH === want.height) && (want.columns === undefined || c === want.columns) && (want.rows === undefined || rows(c) === want.rows);
  let best = null;
  for (let c = 1; c <= SOURCE_FRAMES; c++) if (fits(c) && (best === null || c * rows(c) < best * rows(best))) best = c;
  if (best === null) return problem(`no grid of these ${n} frames makes that sheet: with ${cells}, c columns make a sheet c × ${cellW} px wide and ⌈${n} / c⌉ × ${cellH} px tall. Check the frame size and count the user asked for (expect width, height and frames) against the sheet's`);
  const sheetW = best * cellW, sheetH = rows(best) * cellH, empty = best * rows(best) - n;
  if (sheetW * sheetH > ATLAS) return problem(`a ${sheetW}x${sheetH} sheet passes the 16,777,216 pixels an atlas holds: ask for fewer frames or a smaller size`);
  const shape = `${best} column${best === 1 ? '' : 's'} by ${rows(best)} row${rows(best) === 1 ? '' : 's'} of ${cells}, a ${sheetW}x${sheetH} sheet${empty ? ` with ${empty} empty cell${empty === 1 ? '' : 's'}` : ''}`;
  if (best === sheet.columns && !sheet.trim) return problem(`the frame-size fix (sheet.scale ${k}) makes it: ${shape}`);
  if (k === sheet.scale && !sheet.trim && best <= n && call !== undefined) return problem(`${shape}: ${call === 'cli' ? `render again with --columns ${best}` : `pixel_render again with columns: ${best}`}`);
  // A recipe without a sheet field gets one, carrying the frame-size fix's scale so neither patch undoes the other.
  const whole = recipe !== undefined && recipe.sheet === undefined;
  const changes = whole ? [{ set: 'sheet', value: { ...(k !== sheet.scale && { scale: k }), columns: best } }] : [...(sheet.trim ? [{ set: 'sheet.trim', value: false }] : []), { set: 'sheet.columns', value: best }];
  const trimmed = sheet.trim ? 'a trimmed atlas packs each frame\'s visible bounds, so its size follows the drawing, while a grid of whole frames makes the asked sheet: ' : '';
  const scaled = k === sheet.scale ? '' : whole ? `, at the frame-size fix's sheet.scale ${k}, which this patch carries (apply it instead of that one)` : `, with the frame-size fix (sheet.scale ${k}) applied too`;
  return problem(`${trimmed}${shape}${scaled}: ${patch(JSON.stringify(changes.length === 1 ? changes[0] : changes))}, then render again`);
}

// A size past an animation frame's side or area (or one whose frames the export refuses at that size, `reason`), or a
// still's side past ENLARGED_PAST, is a smaller canvas exported at a whole sheet.scale. Offers the canvas nearest the
// current one (the least redrawing) and, when it differs, the one with the most detail. A still (one frame) may also be
// the asked size itself, drawn at one screen pixel per art pixel; that is offered after the enlargements, or alone when
// no whole scale makes the size. A still's canvas is held to a still's limits (STILL_SIDE, FRAME_AREA), an animation's
// to a frame's. The budgets count the frames expect asks for when it asks for more than the recipe has, so a fix still
// holds once the frames are added. `given`, when the call set the scale, says each scale as the call's option.
function largeSizeFix(expect, project, recipe, reason, given, patch, inspect) {
  const { width, height, sheet } = project, wanted = askedFrames(expect, project);
  const counted = wanted === project ? project : { ...project, frames: wanted.frames, animations: wanted.animations };
  const one = counted.frames.length === 1, most = one ? STILL_SIDE : CANVAS, scaleName = given ? given.option : 'sheet.scale';
  const fits = (w, h) => one ? w <= STILL_SIDE && h <= STILL_SIDE && w * h <= FRAME_AREA : frameFits(w, h);
  const asked = expect.width !== undefined && expect.height !== undefined ? `${expect.width}x${expect.height}` : expect.width !== undefined ? `a width of ${expect.width}` : `a height of ${expect.height}`;
  const still = (() => {
    if (!one) return null;
    const w = expect.width ?? width * sheet.scale, h = expect.height ?? height * sheet.scale;
    if (w > STILL_SIDE || h > STILL_SIDE || w * h > FRAME_AREA || exportBudget(project, w, h, 1, recipe)) return null;
    const own = given ? given.own : sheet.scale;
    const changes = [...(w !== width ? [{ set: 'width', value: w }] : []), ...(h !== height ? [{ set: 'height', value: h }] : []), ...(own !== 1 ? [{ set: 'sheet.scale', value: 1 }] : [])];
    return `a ${w}x${h} still at ${given ? '' : 'sheet.scale 1, '}one screen pixel per art pixel: ${patch(JSON.stringify(changes))}`;
  })();
  // Each route ends with the render that delivers it: a scale the call set is dropped for the still and named for each
  // enlargement, so no ending stands for another route's.
  const stillAgain = given ? `${given.again} without ${given.option}` : 'render again', withScale = k => given.option === 'scale' ? `scale: ${k}` : `--scale ${k}`;
  const tooLarge = `${asked} is more than a still holds at one screen pixel per art pixel (${STILL_SIDE} px a side, 4,194,304 pixels)`;
  const stillOnly = `no whole ${scaleName} makes ${asked} from this canvas, but a still may be up to ${STILL_SIDE} px a side, so make it ${still}, fit the drawing to the new canvas, ${inspect}, then ${stillAgain}`;
  const candidates = [];
  for (let k = 2; k <= SCALE; k++) {
    const w = expect.width === undefined ? width : expect.width / k, h = expect.height === undefined ? height : expect.height / k;
    if (Number.isInteger(w) && Number.isInteger(h) && fits(w, h)) candidates.push({ k, w, h, distance: Math.abs(w - width) + Math.abs(h - height) });
  }
  // Budgets are checked only for the candidates offered (a trimmed sheet is rendered to measure), nearest first.
  let refused = null;
  const verdicts = new Map(), passes = fit => {
    if (!verdicts.has(fit)) { const over = exportBudget(counted, fit.w, fit.h, fit.k, recipe); if (over && refused === null) refused = over; verdicts.set(fit, !over); }
    return verdicts.get(fit);
  };
  const nearest = [...candidates].sort((a, b) => a.distance - b.distance || a.k - b.k).find(passes), detailed = nearest && candidates.find(passes);
  if (!nearest && still) return stillOnly;
  if (!nearest && refused) return tooBig(`at every whole scale that makes ${asked}, ${refused}`, sheet);
  if (!nearest && reason !== FRAME_LIMIT) return tooBig(reason, sheet);
  if (!nearest) {
    // The smallest scale whose nearest canvas fits a side and area.
    let k = Math.min(SCALE, Math.ceil(Math.max(expect.width ?? 0, expect.height ?? 0) / most));
    const side = (value, canvas) => value === undefined ? canvas : Math.min(most, Math.max(1, Math.round(value / k)));
    while (k < SCALE && !fits(side(expect.width, width), side(expect.height, height))) k++;
    const w = side(expect.width, width), h = side(expect.height, height), over = exportBudget(counted, w, h, k, recipe);
    const head = one ? `${tooLarge}, sheet.scale stops at ${SCALE}, and no whole scale exports ${asked} exactly from this canvas` : `${reason}, sheet.scale at most ${SCALE}, and no whole scale exports ${asked} exactly from ${counted.frames.length} frames`;
    return over ? `${head}, and the nearest size, ${w * k}x${h * k}, is refused too (${over}): tell the user, and ask for fewer frames or a smaller size`
      : `${head}: tell the user, and offer ${w * k}x${h * k} (a ${w}x${h} canvas at ${scaleName} ${k}) instead`;
  }
  // A scale the call set is the call's to change: the patch leaves sheet.scale alone.
  const changes = (fit, alternative) => patch(JSON.stringify([...(expect.width !== undefined ? [{ set: 'width', value: fit.w }] : []), ...(expect.height !== undefined ? [{ set: 'height', value: fit.h }] : []), ...(given ? [] : [recipe !== undefined && recipe.sheet === undefined ? { set: 'sheet', value: { scale: fit.k } } : { set: 'sheet.scale', value: fit.k }])]), alternative);
  const alternative = nearest === detailed ? '' : ` (or ${changes(detailed, true)}, a ${detailed.w}x${detailed.h} canvas at ${scaleName} ${detailed.k}, for the most detail)`;
  const again = given ? `${given.again} with ${withScale(nearest.k)}${nearest === detailed ? '' : ` (${withScale(detailed.k)} for the ${detailed.w}x${detailed.h} canvas)`}` : 'render again';
  if (still) return `${asked} is a ${nearest.w}x${nearest.h} canvas at ${scaleName} ${nearest.k}, the nearest to the current ${width}x${height}: ${changes(nearest)}${alternative}; or, since this is a still, ${still}. Either way, fit the drawing to the new canvas, ${inspect}, then ${given ? `${again}, or without ${given.option} for the still` : again}`;
  return `${one ? tooLarge : reason}, so ${asked} is a ${nearest.w}x${nearest.h} canvas at ${scaleName} ${nearest.k}, the nearest to the current ${width}x${height}: ${changes(nearest)}${alternative}, fit the drawing to the new canvas, ${inspect}, then ${again}`;
}
// The project as the budgets count it once it has the frames expect asks for (each animation playing its asked count,
// and as many frames as the longest asks), or the project itself when expect asks for no more than it has.
function askedFrames(expect, project) {
  const counts = typeof expect.frames === 'number' ? Object.fromEntries(Object.keys(project.animations).map(key => [key, expect.frames])) : isObject(expect.frames) ? expect.frames : {};
  const most = Math.max(project.frames.length, ...Object.values(counts));
  if (most === project.frames.length && Object.entries(counts).every(([key, n]) => !Object.hasOwn(project.animations, key) || n <= project.animations[key].frames.length)) return project;
  const animations = Object.fromEntries(Object.entries(project.animations).map(([key, item]) => [key, { frames: { length: Math.max(item.frames.length, counts[key] ?? 0) } }]));
  return { frames: { length: most }, animations };
}

// What leaves see-through pixels after the background is drawn, in the named frames or the earlier frames they copy
// (`from`): frame-level clear and erasing dither, translate without wrap, and pixel corrections in a colour that is
// not opaque (corrections replace the RGBA after everything else). Layer clears erase only their own layer, so they
// don't count. Returns frame name -> kinds.
function erasers(recipe, names) {
  const frames = Array.isArray(recipe?.frames) ? recipe.frames : [], byName = new Map(frames.map(frame => [frame?.name, frame])), found = new Map();
  for (const start of names) for (let frame = byName.get(start), hops = 0; frame && hops <= frames.length; frame = byName.get(frame.from), hops++) {
    const kinds = [];
    for (const op of Array.isArray(frame.ops) ? frame.ops : []) {
      if (op?.op === 'clear') kinds.push('clear');
      else if (op?.op === 'dither' && op.erase === true) kinds.push('dither with erase');
      else if ((op?.op === 'fill' && colorAlpha(recipe, op.color, frame) < 255) || (op?.op === 'replace' && colorAlpha(recipe, op.to, frame) < 255)) kinds.push(`${op.op} to a see-through colour`);
      else if (op?.op === 'rewrite' && op.empty !== undefined) kinds.push('rewrite with empty');
    }
    if (Array.isArray(frame.translate) && frame.translate.some(Boolean) && frame.wrap !== true) kinds.push('translate');
    const alphas = Array.isArray(frame.pixels) ? frame.pixels.map(pixel => colorAlpha(recipe, pixel?.color, frame)) : [];
    if (alphas.includes(0)) kinds.push('"transparent" pixels');
    if (alphas.some(alpha => alpha > 0 && alpha < 255)) kinds.push('partly transparent pixels');
    if (kinds.length) found.set(frame.name, [...new Set([...(found.get(frame.name) ?? []), ...kinds])]);
  }
  return found;
}

// A colour's alpha as the recipe gives it (a frame palette, then the project palette, then hex): 0 for transparent,
// 255 when it can't tell.
function colorAlpha(recipe, color, frame) {
  const fromPalette = value => typeof recipe?.palette?.[value] === 'string' ? recipe.palette[value] : value;
  const value = typeof frame?.palette?.[color] === 'string' ? fromPalette(frame.palette[color]) : fromPalette(color);
  if (value === 'transparent') return 0;
  const hex = typeof value === 'string' ? /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(value)?.[1] : undefined;
  return hex?.length === 4 ? parseInt(hex[3] + hex[3], 16) : hex?.length === 8 ? parseInt(hex.slice(6), 16) : 255;
}
const backgroundAlpha = recipe => colorAlpha(recipe, recipe?.background ?? 'transparent');

// Which of the frames stay see-through over an opaque background: the recipe is rendered with one, so every op that
// replaces alpha counts (clear, fill, replace, rewrite, dither, translate, pixel corrections). Null if it can't tell.
function stillSeeThrough(recipe, holes) {
  if (recipe === undefined || recipe === null || typeof recipe !== 'object') return null;
  try {
    const wanted = new Set(holes), seeThrough = data => { for (let i = 3; i < data.length; i += 4) if (data[i] !== 255) return true; return false; };
    return renderProject({ ...recipe, background: '#000000' }).frames.filter(frame => wanted.has(frame.name) && seeThrough(frame.data)).map(frame => frame.name);
  } catch { return null; }
}

function opaqueFix(recipe, holes, patch, grid) {
  const opaque = backgroundAlpha(recipe) === 255, still = opaque ? holes : stillSeeThrough(recipe, holes) ?? holes;
  const found = erasers(recipe, still), culprits = [...found.keys()], kinds = [...new Set([...found.values()].flat())];
  // Name what the scan found; otherwise the frames, and the ops that can do it.
  const what = culprits.length ? `${kinds.join(', ')} in ${list(culprits)}` : `drawing in ${list(still)}: a clear, a fill, replace or rewrite to a see-through colour, a translate or a pixel correction; ${grid} shows the cells as "."`;
  if (opaque) return `the background is already opaque, but frame drawing erases it (${what}): remove those or paint over what they clear, then render again`;
  return `${patch('{ "set": "background", "value": "<palette key>" }')}${backgroundAlpha(recipe) > 0 ? ' (an opaque one: the current background is see-through)' : ''}${still.length ? `, and remove or paint over what erases it (${what})` : ''}, then render again`;
}

// How to make one animation play `want` frames within the limits: source frames, names per list, pingpong's 2n - 2,
// and the export's budgets (the animations' pixels; for new source frames, their area and the atlas too).
function framesFix(key, want, named, direction, project, recipe, total, edit) {
  const { width, height, sheet, animations } = project, s = sheet.scale;
  const pingpong = want % 2 === 0 && want >= 4 ? want / 2 + 1 : null;
  if (want > NAMES && pingpong === null) return `no animation plays ${want} frames: one lists at most ${NAMES} names, and a pingpong of n names plays 2n-2, an even number up to ${PLAYED}; tell the user, or play ${want - 1} or ${want + 1}`;
  const played = total - animations[key].frames.length + want;
  if (played * width * height * s * s > EXPORT_PIXELS) return tooBig(`${want} frames in "${key}" make ${played} played frames at ${width * s}x${height * s}, past the 67,108,864 animation pixels an export holds`, { trim: true });
  if (!named) {
    const head = 'the recipe has no animations field, so every frame plays once in order';
    const cap = want > SOURCE_FRAMES ? `a recipe holds at most ${SOURCE_FRAMES} frames` : exportBudget({ ...project, frames: { length: want }, animations: {}, sheet: { ...sheet, trim: false, columns: recipe?.sheet?.columns ?? sheetColumns(want, width) } }, width, height, s);
    if (!cap) return `${head}: add or remove frames (${edit}insert or remove under frames) until there are ${want}, or add an animation that lists ${want} frame names (a name may repeat)`;
    return want <= NAMES
      ? `${head}, and ${cap}: add an animation that lists ${want} frame names in play order (a name may repeat), ${edit}set "animations" to { "${key}": { "frames": [${want} names] } }, then render again`
      : `${head}, and ${cap}: add a pingpong animation of ${pingpong} frame names, which plays ${want}: ${edit}set "animations" to { "${key}": { "frames": [${pingpong} names], "direction": "pingpong" } }, then render again`;
  }
  if (direction === 'pingpong') {
    const options = [...(pingpong !== null ? [`list ${pingpong} names in animations.${key}.frames`] : []), ...(want <= NAMES ? [`set animations.${key}.direction to "forward" and list ${want} names`] : [])];
    return `"${key}" is pingpong, which plays 2n-2 frames for n names: ${options.join(', or ')}`;
  }
  // More frames are new poses; a repeated name only holds one, so it is offered as a hold, not as the way to add frames.
  const count = animations[key].frames.length;
  return want > NAMES
    ? `one animation lists at most ${NAMES} names: set animations.${key}.direction to "pingpong" and list ${pingpong} names, which play ${want}`
    : want > count
      ? `make "${key}" play ${want} frames: draw the ${want - count} more poses it needs (${edit}insert under frames, or more frames in the source it was compiled from) and list all ${want} names in animations.${key}.frames; repeat a name only for a deliberate hold, then render again`
      : `make "${key}" play ${want} frames: compile its preset or source again with frames: ${want} (--frames ${want}), or list ${want} names in animations.${key}.frames, keeping evenly spaced poses, then render again`;
}

// Motion: the silhouettes of loops that look wrong in play: a body that leaves its ground row, frames that hop
// unevenly or jump at the loop, and frames that hold on (nearly) the same picture. Advisory only, since a hop, a
// flicker or a puff may move that way on purpose: it adds notes and never a problem. One-shots (bursts that grow
// and fade, fluids that settle) and scattered particles change unevenly by design, so only loops are judged, and
// the ground and steps only where every frame is a body: its drawn pixels cover at least SOLID of its box. A recipe
// without animations (an icon or item sheet) plays its frames as one loop only by default, so it gets no notes.
// The outline of a spell, a flame or a splash wanders by a few pixels every frame while its compiler keeps the loop
// seamless, so a loop is judged by its whole silhouette and by its largest body, and a lift, uneven or join note
// needs both; an uneven step or a jump at the loop must also redraw REDRAW times the pixels of a usual step, and a
// tall body's lowest row may wobble a row for every WOBBLE rows of its height.
const MOTION_ENTRIES = 64, MOTION_NOTES = 8, MOTION_PAIRS = 6, SOLID = 0.4, REDRAW = 1.5, WOBBLE = 12;
const median = values => { const sorted = [...values].sort((a, b) => a - b), mid = sorted.length >> 1; return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2; };
const largestStep = steps => steps.reduce((most, item) => Math.max(most, item.step), 0);
const series = (items, limit) => items.length > limit ? `${items.slice(0, limit).join(', ')} and ${items.length - limit} more` : items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : items[0];

// Whether two source frames hold the same pixels (fully transparent pixels are equal whatever their colour): each
// frame is hashed once, and compared in full only with earlier frames of the same hash.
function samePixels(frames) {
  const kinds = new Map(), buckets = new Map();
  const equal = (a, b) => { for (let i = 0; i < a.length; i += 4) if ((a[i + 3] || b[i + 3]) && (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2] || a[i + 3] !== b[i + 3])) return false; return true; };
  const kind = index => {
    if (kinds.has(index)) return kinds.get(index);
    const { data } = frames[index];
    let hash = 0x811c9dc5;
    for (let i = 0; i < data.length; i += 4) hash = Math.imul(hash ^ (data[i + 3] && (data[i] | data[i + 1] << 8 | data[i + 2] << 16 | data[i + 3] << 24)), 16777619);
    const bucket = buckets.get(hash) ?? [], match = bucket.find(other => equal(frames[other].data, data)) ?? index;
    if (match === index) buckets.set(hash, [...bucket, index]);
    kinds.set(index, match); return match;
  };
  return (a, b) => kind(a) === kind(b);
}

// The box of a frame's largest body, its largest group of drawn pixels touching side or corner, with that group's
// pixel count: [x, y, w, h, count], or null for an empty frame.
function largestBody({ data }, width, height) {
  const size = width * height, seen = new Uint8Array(size), stack = new Int32Array(size);
  let best = null;
  for (let start = 0; start < size; start++) {
    if (seen[start] || !data[start * 4 + 3]) continue;
    let top = 0, count = 0, x0 = width, y0 = height, x1 = -1, y1 = -1;
    seen[start] = 1; stack[top++] = start;
    while (top) {
      const c = stack[--top], x = c % width, y = (c - x) / width;
      count++;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const X = x + dx, Y = y + dy, n = Y * width + X;
        if ((dx || dy) && X >= 0 && Y >= 0 && X < width && Y < height && !seen[n] && data[n * 4 + 3]) { seen[n] = 1; stack[top++] = n; }
      }
    }
    if (!best || count > best[4]) best = [x0, y0, x1 - x0 + 1, y1 - y0 + 1, count];
  }
  return best;
}

// What one loop's boxes say: its steps between neighbouring played frames (and the wrap from the last back to the
// first), whether every frame is a body (its pixels, count(i), cover at least SOLID of its box), and whether it leaves
// its ground row, steps unevenly or jumps at the wrap. A pair that shows one source frame twice is a hold on purpose
// (an attack hold, a pingpong turn), and an empty frame has no outline.
function judgeLoop(box, count, order) {
  const lowest = box.map(item => item && item[1] + item[3] - 1), steps = [];
  for (let i = 0; i < order.length; i++) {
    const j = (i + 1) % order.length, a = box[i], b = box[j];
    if (!a || !b || order[i] === order[j]) continue;
    const step = Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[0] + a[2] - b[0] - b[2]), Math.abs(a[1] + a[3] - b[1] - b[3]));
    steps.push({ from: i, to: j, wrap: j === 0, step, sources: [order[i], order[j]].sort((x, y) => x - y).join() });
  }
  const inner = steps.filter(item => !item.wrap), wrap = steps.find(item => item.wrap), most = largestStep(inner);
  const solid = box.every((item, i) => !item || count(i) >= SOLID * item[2] * item[3]);
  // The ground is the lowest row at least half the frames stand on (on a tie, the one lower on screen). A body whose
  // frames leave it by 2 rows or more lifts or sinks; a wobble of one row, or no common row at all (a projectile, a
  // swirl), is left alone.
  const rows = lowest.filter(row => row !== null), counts = new Map();
  for (const row of rows) counts.set(row, (counts.get(row) ?? 0) + 1);
  const [ground, standing] = [...counts].reduce((best, entry) => (entry[1] > best[1] || (entry[1] === best[1] && entry[0] > best[0]) ? entry : best), [null, 0]);
  const heights = box.filter(Boolean).map(item => item[3]), wobble = heights.length ? Math.max(1, Math.floor(median(heights) / WOBBLE)) : 1;
  const away = lowest.reduce((far, row, i) => (row !== null && Math.abs(row - ground) > (far === null ? wobble : Math.abs(lowest[far] - ground)) ? i : far), null);
  const lifts = solid && rows.length > 0 && standing * 2 >= rows.length && away !== null;
  const typical = inner.length ? median(steps.map(item => item.step)) : 0, uneven = solid && inner.length > 0 && most >= 3 && most >= 2 * typical;
  // A pingpong's wrap plays its first step backwards (the turn), which the uneven note already weighs.
  const turn = wrap !== undefined && inner.some(item => item.sources === wrap.sources);
  const within = inner.length ? median(inner.map(item => item.step)) : 0, joins = solid && wrap !== undefined && !turn && inner.length > 0 && wrap.step >= 3 && wrap.step >= 2 * within;
  return { steps, inner, wrap, most, rows, ground, standing, away, lifts, typical, uneven, within, joins };
}

// The pixels two frames differ in (fully transparent pixels are equal whatever their colour).
function redrawnPixels(a, b) {
  let n = 0;
  for (let i = 0; i < a.length; i += 4) if ((a[i + 3] || b[i + 3]) && (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2] || a[i + 3] !== b[i + 3])) n++;
  return n;
}

// boxes: frame -> silhouette, and drawn: frame -> its count of pixels with alpha > 0, both from the scan in
// checkDelivery, so each source frame is measured once. recipe: whether it names its animations and sets loop.
// A single body judges the same by its silhouette and by its largest body, while sparks, embers or drops breaking off
// a spell, a flame or a splash move the silhouette without the body making that move (see REDRAW and WOBBLE).
function reviewMotion(project, names, boxes, drawn, recipe, cli) {
  const motion = {}, notes = [], same = samePixels(project.frames), named = recipe?.animations !== undefined, bodies = new Map();
  const bodyOf = frame => { if (!bodies.has(frame)) bodies.set(frame, largestBody(frame, project.width, project.height)); return bodies.get(frame); };
  for (const key of names) {
    const { frames: order, loop } = project.animations[key];
    if (order.length < 2) continue;
    const box = order.map(index => boxes.get(project.frames[index])), lowest = box.map(item => item && item[1] + item[3] - 1);
    motion[key] = { box: box.slice(0, MOTION_ENTRIES), lowest: lowest.slice(0, MOTION_ENTRIES), ...(order.length > MOTION_ENTRIES && { omitted: order.length - MOTION_ENTRIES }) };
    if (!named || !loop) continue;
    const label = i => JSON.stringify(project.frames[order[i]].name), own = [];
    const whole = judgeLoop(box, i => drawn.get(project.frames[order[i]]), order), { steps, inner, wrap, most, rows, ground, standing, away, typical, within } = whole;
    const core = order.map(index => bodyOf(project.frames[index])), body = judgeLoop(core, i => core[i][4], order);
    // Pingpong plays a pair both ways; it is named once.
    const once = list => { const seen = new Set(); return list.filter(item => !seen.has(item.sources) && seen.add(item.sources)); };
    // A loop by default may be a one-shot whose recipe leaves out loop: false; a jump or a fast strike is then intended. It goes on the animation's first lift, uneven or join note.
    let hint = recipe.animations[key]?.loop === undefined ? ` If it should play once, set animations.${key}.loop to false.` : '';
    if (whole.lifts && body.lifts) own.push(`"${key}" loops, but its lowest visible row leaves row ${ground} (where ${standing} of its ${rows.length}${rows.length === order.length ? '' : ' drawn'} frames stand) for row ${lowest[away]}${lowest[away] > ground ? ' below it' : ''} (${label(away)}): a body that stands on the ground should keep its lowest row on one row in every frame (squash it onto that row rather than lifting or sinking it). A hop, a jump, a run's flight frames or something that floats may leave the ground on purpose.`);
    if (own.length) { own[0] += hint; hint = ''; }
    // How many pixels each step redraws, against the median step: a hand-drawn hop or a jump back to the start redraws
    // much more than its neighbours, a boiling projectile about as much in every frame.
    const redrawn = new Map(), redraw = item => { if (!redrawn.has(item)) redrawn.set(item, redrawnPixels(project.frames[order[item.from]].data, project.frames[order[item.to]].data)); return redrawn.get(item); };
    const stands = item => redraw(item) >= REDRAW * median(steps.map(redraw));
    const uneven = whole.uneven && body.uneven && inner.some(item => item.step === most && stands(item)), joins = whole.joins && body.joins && stands(wrap);
    if (uneven) {
      const top = once(inner.filter(item => item.step === most)).map(item => `from ${label(item.from)} to ${label(item.to)}`);
      own.push(`"${key}" moves unevenly: ${series(top, 3)} the silhouette moves ${most} px, while the median step is ${typical} px. Space the frames so each step changes the silhouette by a similar amount, or add in-between frames. Where only breath, a spark or a weapon reaches out for a moment, leave it.${hint}`);
      hint = '';
    }
    if (joins) own.push(`"${key}" jumps when it loops: from ${label(wrap.from)} back to ${label(wrap.to)} the silhouette moves ${wrap.step} px, while the median step is ${within} px. Make the last frame lead into the first.${hint}`);
    // Pixel-identical frames share a silhouette, so only neighbours that don't move are compared. With another
    // duration, an identical frame changes the timing on purpose: a hold, like a repeated frame name.
    const identical = steps.filter(item => item.step === 0 && same(order[item.from], order[item.to]));
    const duration = i => project.frames[order[i]].duration, twins = once(identical.filter(item => duration(item.from) === duration(item.to)));
    if (twins.length) {
      // Runs of identical neighbours read as one hold: "a" = "b" = "c".
      const runs = [];
      for (const item of twins) {
        const last = runs.at(-1);
        if (last?.to === item.from) { last.names.push(label(item.to)); last.to = item.to; } else runs.push({ to: item.to, names: [label(item.from), label(item.to)] });
      }
      own.push(runs.length === 1 && runs[0].names.length === 2 ? `"${key}": ${runs[0].names.join(' and ')} are identical; drop one (and add its duration to the other) or change it.`
        : `"${key}" has identical neighbouring frames: ${series(runs.map(run => run.names.join(' = ')), MOTION_PAIRS)}; keep one of each (with their durations added up) or change the others.`);
    }
    // When the motion jumps somewhere, the steps that barely move are where it holds instead (identical frames are
    // named above or are holds).
    if (uneven || joins) {
      const biggest = largestStep(steps), small = Math.max(1, Math.floor(biggest / 4)), held = new Set(identical.map(item => item.sources));
      const still = once(steps.filter(item => item.step <= small && !held.has(item.sources)));
      if (still.length) {
        const moved = largestStep(still), pairs = still.map(item => `${label(item.from)} → ${label(item.to)}`);
        own.push(`In "${key}", ${series(pairs, MOTION_PAIRS)} ${still.length === 1 ? 'is' : 'are'} nearly the same (${moved ? `the silhouette moves at most ${moved} px` : 'the silhouette does not move'}) while another step moves ${biggest} px: the motion holds, then jumps.`);
      }
    }
    if (own.length && !notes.length) own[0] += cli
      ? ` From the export folder, pixelbolt inspect ${project.name}.pixel.json --animation ${key} shows its frames in play order.`
      : ` pixel_inspect with view: "motion" and animation: "${key}" shows its frames in play order.`;
    notes.push(...own);
  }
  // Every animation is reviewed, so the cut is counted; the count is a note of its own, outside the cap.
  const cut = notes.length - MOTION_NOTES;
  return { motion: Object.keys(motion).length ? motion : undefined, notes: cut > 0 ? [...notes.slice(0, MOTION_NOTES), `${cut} more motion note${cut === 1 ? '' : 's'} not shown: pass animation to check one animation at a time.`] : notes };
}

// project: the rendered project; recipe: its source (for animation directions and whether it names animations);
// gifs: the animationGIF results written beside it, or undefined when the command writes no GIFs (a render without gif);
// animation: check only that animation and its frames; call: the render it checks, "cli" or "mcp", so a fix can name
// that call's own option (a sheet's columns).
// A check as a reply carries it: the silhouette boxes only of the animations a note is about. The boxes are a note's
// evidence, and beside an animation with nothing to say they are rows of numbers to read past.
export function briefCheck(check) {
  if (!check.motion) return check;
  const cited = Object.entries(check.motion).filter(([key]) => check.notes?.some(note => note.includes(JSON.stringify(key))));
  if (cited.length) return { ...check, motion: Object.fromEntries(cited) };
  const { motion, ...rest } = check;
  return rest;
}

// `scale`, when the call set one (CLI --scale, MCP scale, which `call` names), is the scale the call put over the
// recipe's own sheet.scale (`recipeScale`, 1 when it has none): a fix to the export's scale then says the call's option,
// since a patch of sheet.scale would not change what the same call exports.
export function checkDelivery(project, { recipe, gifs, expect, animation, call, scale: called, recipeScale = 1, getRevision, gridFaults, early, handover } = {}) {
  const { name, width, height, sheet, animations } = project, scale = sheet.scale, stills = project.stills === true;
  const cli = call === 'cli', edit = cli ? '' : 'pixel_patch ';
  const inspectExport = `pixelbolt inspect ${name}.pixel.json`, inspect = cli ? 'pixelbolt inspect revised.json' : 'pixel_inspect';
  // Encode the edit once in the form its caller can use. A CLI patch reads a list from disk.
  // The MCP revision identifies the rendered recipe and is needed only when a fix offers a patch.
  let revision;
  const patch = (edits, alternative = false) => {
    const changes = edits.startsWith('[') ? edits : '[' + edits + ']';
    if (cli) return `in the export folder, save ${changes} as edits.json and run pixelbolt patch ${name}.pixel.json --changes edits.json --out revised.json`;
    const tool = alternative ? '' : 'pixel_patch ';
    if (call !== 'mcp') return tool + edits;
    revision ??= getRevision?.();
    return tool + '{' + (revision ? '"revision":' + JSON.stringify(revision) + ',' : '') + '"changes":' + changes + '}';
  };
  const given = called !== undefined && call !== undefined ? { option: call === 'cli' ? '--scale' : 'scale', own: recipeScale, again: call === 'cli' ? 'render again' : 'pixel_render again' } : null;
  // A still tile set (core's stillTileSet: a tile set whose recipe names no animations) and stills play nothing, by
  // the rule the export writes them with (core's exportsStill): no animated PNGs, so no loop or motion to check.
  const tileSet = Array.isArray(recipe?.frames) && stillTileSet(recipe, project), still = stills || tileSet;
  const noAnimation = what => stillsHaveNoAnimation(what, !stills && tileSet);
  // Stills keep their flipbook for viewing, but it is no animation to check.
  if (animation !== undefined && still) throw new PixelError('animation', noAnimation('choose'));
  if (animation !== undefined && !Object.hasOwn(animations, animation)) throw new PixelError('animation', `no animation named "${animation}"; choose one of: ${Object.keys(animations).join(', ')}`);
  const names = animation === undefined ? Object.keys(animations) : [animation];
  const frames = animation === undefined ? project.frames : [...new Set(animations[animation].frames)].sort((a, b) => a - b).map(index => project.frames[index]);
  // clear: frames with a fully transparent pixel; seeThrough: with a partly transparent one; solid: fully opaque.
  // boxes: each frame's silhouette [x, y, w, h] (alpha > 0), null when empty, and drawn: its pixels with alpha > 0,
  // for the motion review.
  const colors = new Set(), empty = [], clear = [], seeThrough = [], solid = [], boxes = new Map(), drawn = new Map();
  for (const frame of frames) {
    let transparent = 0, opaque = 0, left = width, right = -1, top = -1, bottom = -1;
    const { data } = frame, pixels = data.length >> 2;
    for (let y = 0, i = 0; y < height; y++) {
      let row = false;
      for (let x = 0; x < width; x++, i += 4) {
        const alpha = data[i + 3];
        if (alpha === 0) { transparent++; continue; }
        colors.add(((data[i] << 24) | (data[i + 1] << 16) | (data[i + 2] << 8) | alpha) >>> 0); if (alpha === 255) opaque++;
        if (x < left) left = x;
        if (x > right) right = x;
        row = true;
      }
      if (row) { if (top < 0) top = y; bottom = y; }
    }
    if (transparent === pixels) empty.push(frame.name);
    if (transparent) clear.push(frame.name);
    if (transparent + opaque !== pixels) seeThrough.push(frame.name);
    if (opaque === pixels) solid.push(frame.name);
    boxes.set(frame, top < 0 ? null : [left, top, right - left + 1, bottom - top + 1]); drawn.set(frame, pixels - transparent);
  }
  // A tile set's inner tiles, with its terrain on all four sides, are solid by design: its background shows on the
  // tiles with an open side, so only those are judged for transparency. A corner set's empty tile draws nothing by
  // design.
  const tiles = Array.isArray(recipe?.frames) ? autotileFrames(recipe) : [], set = new Set(tiles.map(tile => tile.mask)).size > 1;
  const inner = new Set(set ? tiles.filter(tile => (tile.mode === 'blob' ? (tile.mask & 85) === 85 : tile.mask === 15)).map(tile => tile.frame) : []);
  const emptyTiles = new Set(set ? tiles.filter(tile => tile.mode === 'corner' && tile.mask === 0).map(tile => tile.frame) : []);
  const judged = frames.filter(frame => !inner.has(frame.name)), open = judged.length ? judged : frames, clearOpen = clear.filter(frameName => open.some(frame => frame.name === frameName));
  const played = Object.fromEntries(names.slice(0, 16).map(key => [key, { frames: animations[key].frames.length, loop: animations[key].loop }]));
  const grid = [];
  if (gridFaults) {
    for (const frame of frames) {
      const measurements = gridFaults(idsOf(frame.data), width, height, frame.cellSizes);
      for (const finding of measurements) grid.push({ ...finding, frame: frame.name });
    }
  }
  const delivered = {
    size: [width * scale, height * scale], ...(scale !== 1 && { canvas: [width, height], scale }),
    // A still tile set and stills play nothing: their frames are tiles or stills, and a "default" loop of them is noise.
    ...(tileSet ? { tiles: project.frames.length } : stills ? { stills: project.frames.length } : { animations: played, ...(names.length > 16 && { animationsOmitted: names.length - 16 }) }),
    colors: colors.size, transparent: clearOpen.length === open.length ? true : clearOpen.length ? 'some frames' : false,
    ...(seeThrough.length && { partlyTransparent: seeThrough.length === frames.length ? true : 'some frames' }),
    ...(gifs?.length && { gifs: [gifs[0].width, gifs[0].height] }),
    // A default grid that wraps into more rows is said, since a one-row strip is what a sheet of frames often means;
    // not when the recipe chose its columns, or when expect.sheet checks the sheet (its problem says what came out).
    ...(!sheet.trim && project.frames.length > sheet.columns && recipe?.sheet?.columns === undefined && expect?.sheet === undefined && { sheet: { size: [sheet.width, sheet.height], columns: sheet.columns, rows: Math.ceil(project.frames.length / sheet.columns) } })
  };
  const frameFiles = still ? `${name}.png and frames/` : `${name}.png, frames/ and animations/`;
  // Nothing visible at all is never a delivery, whatever was asked: it is a problem even without expect. A few empty
  // frames (a blink-out, an effect that ends empty) are only a note.
  const blank = empty.length === frames.length ? { file: animation === undefined ? frameFiles : `animations/${animation}.png`, asked: 'something visible', got: `${frames.length === 1 ? 'one frame' : `all ${frames.length} frames`}, fully transparent`,
    fix: `nothing is drawn inside the canvas. A recipe compiled from a source (poses, fx, fluid, wave) may place its drawing outside it: read the compile warnings, fix the source (a pose part without attach stands at the pose origin plus its at) and compile again. ${cli ? `From the export folder, run ${inspectExport} and add drawing operations to the empty frames` : 'Otherwise pixel_inspect the frames and draw them (pixel_patch)'}, then render again` } : null;
  // Empty frames that only end a one-shot (an effect that ends empty, as the effects guide asks) are intended.
  const ending = new Map(), elsewhere = new Set(), blankFrames = new Set(empty);
  for (const key of names) {
    const order = animations[key].frames.map(index => project.frames[index].name);
    let tail = order.length;
    if (animations[key].loop === false) while (tail > 0 && blankFrames.has(order[tail - 1])) tail--;
    order.forEach((frame, i) => { if (blankFrames.has(frame)) (i >= tail ? ending.set(frame, true) : elsewhere.add(frame)); });
  }
  const unexpected = empty.filter(frame => !emptyTiles.has(frame) && !(ending.has(frame) && !elsewhere.has(frame)));
  const notes = unexpected.length && !blank ? [`Frame${unexpected.length === 1 ? '' : 's'} ${list(unexpected)} ${unexpected.length === 1 ? 'is' : 'are'} fully transparent; if that is not intended, draw ${unexpected.length === 1 ? 'it' : 'them'}${cli ? ' in the recipe' : ' (pixel_patch)'} or ${still ? 'remove' : 'take'} ${unexpected.length === 1 ? 'it' : 'them'}${still ? '' : ' out of the animation'}.`] : [];
  const { motion, notes: moves } = still ? { notes: [] } : reviewMotion(project, names.slice(0, 16), boxes, drawn, recipe, cli);
  notes.push(...moves);
  // handover: what the caller says goes to the user with a new animation (actions.js).
  if (handover) notes.push(handover);
  // Stills have no loop or GIF to ask for, and a still tile set no loop.
  const fields = `width, height, frames, colors, transparent, ${still ? '' : 'loop, '}${stills || gifs === undefined ? '' : 'gifScale, '}sheet`;
  const findings = grid.length ? briefPixelFaults(grid) : undefined;
  if (!expect) return { ...(blank && { ok: false }), delivered, ...(findings && { findings }), ...(motion && { motion }), ...(blank && { problems: [blank] }), ...(notes.length && { notes }), hint: `Pass ${cli ? '--expect' : 'expect'} with what the user asked for (${fields}) to check every file against it.` };

  // early: what the caller found of a new animation's drafts (actions.js), the first thing a delivery is told.
  const problems = early ? [{ file: frameFiles, ...early }] : [], named = recipe?.animations !== undefined;
  const asked = { ...(expect.width !== undefined && { width: expect.width }), ...(expect.height !== undefined && { height: expect.height }) };
  if ((expect.width !== undefined && expect.width !== width * scale) || (expect.height !== undefined && expect.height !== height * scale)) {
    const k = wholeScale([[expect.width, width], [expect.height, height]], 16);
    // A size an animation frame holds is the canvas itself; a larger one is a smaller canvas enlarged (largeSizeFix), as
    // is a still's past ENLARGED_PAST, whatever an animation frame holds, and one past it whose frames the export
    // refuses at that size. Each fix is held to the exporter's budgets at the size it proposes.
    const past = Math.max(expect.width ?? 0, expect.height ?? 0) > ENLARGED_PAST;
    const large = k === null && (project.frames.length === 1 ? past : !frameFits(expect.width ?? width, expect.height ?? height));
    const refused = k === null && !large ? exportBudget(project, expect.width ?? width, expect.height ?? height, 1, recipe) : null;
    const over = k !== null ? exportBudget(project, width, height, k, recipe) : past ? null : refused;
    // The direct fix's patch, whole: the canvas asked for and, when the sheet enlarges it, sheet.scale back to 1. A scale
    // the call set is dropped from the call instead (and the recipe's own, under it, patched to 1).
    const enlarged = scale !== 1 && (given ? given.own !== 1 : true), scaleName = given ? given.option : 'sheet.scale';
    const sets = [...Object.entries(asked), ...(enlarged ? [['sheet.scale', 1]] : [])].map(([field, value]) => `{ "set": "${field}", "value": ${value} }`);
    const rescaled = given && k !== null && (k === given.own ? `${given.again} without ${given.option}` : `${given.again} with ${given.option === 'scale' ? `scale: ${k}` : `--scale ${k}`}`);
    const fix = over ? tooBig(over, sheet)
      : rescaled ? `${k === 1 ? `${scaleName} ${scale} enlarges every export: ` : ''}${rescaled}`
      : k !== null
      ? `${k === 1 ? `sheet.scale ${scale} enlarges every export: ` : ''}${patch(recipe !== undefined && recipe.sheet === undefined ? `{ "set": "sheet", "value": { "scale": ${k} } }` : `{ "set": "sheet.scale", "value": ${k} }`)}, then render again`
      : large || refused ? largeSizeFix(expect, project, recipe, refused ?? FRAME_LIMIT, given, patch, inspect)
      : `the canvas is ${width}x${height}${scale !== 1 ? ` at ${scaleName} ${scale}` : ''}: change the recipe's ${Object.keys(asked).join(' and ')}${enlarged ? ' with sheet.scale 1' : ''} (${patch(sets.length === 1 ? sets[0] : `[${sets.join(', ')}]`)}), fit the drawing to it, ${inspect}, then ${given && scale !== 1 ? `${given.again} without ${given.option}` : 'render again'}`;
    problems.push({ file: frameFiles, asked, got: { width: width * scale, height: height * scale }, fix });
  }
  const sheetMiss = expect.sheet === undefined ? null : sheetProblem(project, expect, recipe, call, patch);
  if (sheetMiss) problems.push(sheetMiss);
  if (still && expect.gifScale !== undefined) problems.push({ file: 'gifs/', asked: { gifScale: expect.gifScale }, got: stills ? 'stills' : 'tiles', fix: noAnimation('make a GIF of') });
  else if (gifs !== undefined || (call === 'cli' && expect.gifScale !== undefined)) {
    // Only the GIFs of the animations being checked.
    const checked = new Set(names), scoped = (gifs ?? []).filter(gif => checked.has(gif.animation));
    // A GIF should be the asked frame size, times gifScale when one was asked for.
    const gifScale = expect.gifScale ?? 1, sized = expect.width !== undefined || expect.height !== undefined || expect.gifScale !== undefined;
    const wantW = (expect.width ?? width * scale) * gifScale, wantH = (expect.height ?? height * scale) * gifScale, k = wholeScale([[wantW, width], [wantH, height]], Infinity);
    // "gif" writes every animation, and one render's GIFs hold at most 67,108,864 pixels in all.
    const played = Object.values(animations).reduce((sum, item) => sum + item.frames.length, 0);
    const gifPixels = k === null ? 0 : played * width * height * k * k;
    const automatic = displayScale(project, played);
    const gifFix = k === null ? 'fix the frame size first (see the problem above), then render the GIFs again'
      : k > 16 ? `a GIF that size needs scale ${k}, above the limit of 16: ask for a smaller gifScale, or lower sheet.scale`
        : gifPixels > GIF_PIXELS ? `the GIFs of every animation at scale ${k} pass the 67,108,864 pixels a render's GIFs hold: ask for a smaller size or gifScale, or shorten the animations`
          : call === 'cli' ? `render again with --gif-scale ${k}`
            : `render again with "gif": { "scale": ${k} }${k === 1 && automatic === 1 ? ' or "gif": {}' : ''}`;
    if (gifs === undefined) notes.push(`No GIF was written. To measure expect.gifScale, ${gifFix}.`);
    else if (expect.gifScale !== undefined && !scoped.length) problems.push({ file: 'gifs/', asked: { width: wantW, height: wantH }, got: 'no GIF', fix: gifFix });
    const wrong = sized ? scoped.filter(gif => gif.width !== wantW || gif.height !== wantH) : [];
    // GIFs a whole number of times the asked size were enlarged on purpose, by a scale the call itself gave, most
    // often because the user asked for a larger one to post. That is not a mismatch, so it is a note: it says the size
    // and how to have it checked, and how to get GIFs of the frames' own size if that was wanted.
    const times = wrong.length && expect.gifScale === undefined && wantW === width * scale && wantH === height * scale && wrong.every(gif => gif.width === wrong[0].width && gif.height === wrong[0].height) && wrong[0].width % wantW === 0 && wrong[0].width / wantW === wrong[0].height / wantH ? wrong[0].width / wantW : 1;
    if (times > 1 && automatic > 1)
      notes.push(`The GIFs use ${times}× playback (${wrong[0].width}×${wrong[0].height}). Set "gifScale" to ${times} in expect to check that size. For native GIFs, ${gifFix}.`);
    else if (times > 1) notes.push(`The GIFs are ${times} times the frame size (${wrong[0].width}×${wrong[0].height}), as the scale asked for makes them. If the user asked for GIFs that size, "gifScale": ${times} in expect checks it; if they asked for GIFs at the frames' own size, ${gifFix}.`);
    else if (wrong.length) problems.push({ file: gifFiles(wrong), asked: { width: wantW, height: wantH }, got: { width: wrong[0].width, height: wrong[0].height }, fix: gifFix });
    // A GIF background blends every pixel onto one colour, so GIFs can be opaque where the frames are not. The call
    // chose that itself, most often to show the sprite on something, so it is a note as an enlarged GIF is. (Opaque frames
    // always make an opaque GIF, so only the transparent side needs a GIF check.)
    const opaque = expect.transparent === true && clearOpen.length === open.length ? scoped.filter(gif => !gif.transparent) : [];
    if (opaque.length) notes.push(`The frames are transparent, as asked; ${gifFiles(opaque)} ${opaque.length === 1 ? 'is' : 'are'} opaque, on the "background" this call gave. If the user asked for transparent GIFs, render again without it.`);
    const many = expect.colors !== undefined && colors.size <= expect.colors ? scoped.filter(gif => gif.colors > expect.colors) : [];
    if (many.length) problems.push({ file: gifFiles(many), asked: `at most ${expect.colors} colours`, got: many[0].colors, fix: 'a GIF background adds its colour and blends soft edges into new ones: render again without it, or with a background from the palette' });
  }
  // Every animation's played frames, counted once: framesFix weighs a change to one of them against the export.
  const total = expect.frames === undefined ? 0 : Object.values(animations).reduce((sum, item) => sum + item.frames.length, 0);
  const playing = key => animations[key].frames.length;
  const framesProblem = (key, want) => ({ file: `animations/${key}.png`, asked: want, got: playing(key), fix: framesFix(key, want, named, recipe?.animations?.[key]?.direction, project, recipe, total, edit) });
  if (still && expect.frames !== undefined) {
    // Stills and tiles are counted as frames; a count per animation asks for animations they don't have.
    if (typeof expect.frames === 'object') problems.push({ file: 'animations/', asked: expect.frames, got: `${project.frames.length} ${stills ? 'stills' : 'tiles'}`, fix: noAnimation('count') });
    else if (expect.frames !== project.frames.length) problems.push({ file: frameFiles, asked: expect.frames, got: project.frames.length, fix: `make it ${expect.frames} frames: ${edit}insert or remove under frames, then render again` });
  } else if (expect.frames !== null && typeof expect.frames === 'object') {
    // A count per animation name: each named animation in scope is checked, and a missing one is a miss.
    for (const [key, want] of Object.entries(expect.frames)) {
      if (animation !== undefined && key !== animation) continue;
      if (!Object.hasOwn(animations, key)) {
        problems.push({ file: `animations/${key}.png`, asked: want, got: 'no such animation', fix: `the recipe has no animation "${key}" (it has ${list(Object.keys(animations))}): rename one, or ${cli ? `add ${JSON.stringify(key)} to the recipe's animations with a list of ${want} frame names` : `add it with pixel_patch { "set": "animations.${key}", "value": { "frames": [${want} frame names] } }`}, then render again` });
        continue;
      }
      if (playing(key) !== want) problems.push(framesProblem(key, want));
    }
  } else if (expect.frames !== undefined) {
    // One count for every animation. A one-frame animation beside longer ones is a still (a standing pose, a prop),
    // not a short animation, so it is left out, with a note.
    const want = expect.frames, moving = names.filter(key => playing(key) > 1), judged = moving.length ? moving : names;
    const misses = judged.filter(key => playing(key) !== want), matching = judged.filter(key => playing(key) === want);
    const oneFrame = names.filter(key => !judged.includes(key));
    const distinct = new Set(names.flatMap(key => animations[key].frames)).size, sum = names.reduce((all, key) => all + playing(key), 0);
    const inAll = names.length > 1 && !matching.length && (distinct === want || sum === want);
    if (oneFrame.length && !inAll) notes.push(`expect.frames counts the frames each animation plays; ${list(oneFrame)} ${oneFrame.length === 1 ? 'plays' : 'play'} one frame (a still beside the animations) and ${oneFrame.length === 1 ? 'was' : 'were'} not counted. To check ${oneFrame.length === 1 ? 'it' : 'them'}, give frames per animation, such as { ${JSON.stringify(oneFrame[0])}: 1 }.`);
    // No animation plays the count, but the animations' frames add up to it: the request was most likely the sheet's
    // frames in all. Padding each animation to that count would spoil them, so say what the count means instead.
    if (inAll) {
      const counts = Object.fromEntries(names.slice(0, 16).map(key => [key, playing(key)]));
      problems.push({ file: 'animations/', asked: want, got: counts,
        fix: `expect.frames counts the frames each animation plays, and none plays ${want}, but the ${names.length} animations ${distinct === want ? `hold ${want} different frames` : `play ${want} frames between them`}. If the user asked for ${want} frames in all, check each animation instead${names.length <= 16 ? `: "expect": { "frames": ${JSON.stringify(counts)} }` : ' with frames per animation name'}. If they asked for one animation of ${want} frames, give that animation more poses (${edit}insert under frames, or more frames in its source) and list them in it, then render again` });
    } else {
      // Animations that already play the count suggest the request was about them alone: said once, with the first.
      const only = matching.length ? `; or, if the request was ${want} frames for ${list(matching)} only, check per animation: "frames": ${JSON.stringify(Object.fromEntries(matching.slice(0, 8).map(key => [key, want])))}` : '';
      misses.forEach((key, index) => { const problem = framesProblem(key, want); problems.push(only && !index ? { ...problem, fix: problem.fix + only } : problem); });
    }
  }
  if (expect.colors !== undefined && colors.size > expect.colors) problems.push({ file: frameFiles, asked: `at most ${expect.colors} colours`, got: colors.size, fix: cli
    ? `Merge similar palette colours in the recipe, render again, then run ${inspectExport} --diagnostics in the new export folder`
    : 'merge similar colours with pixel_patch recolor (or fewer palette entries), check with pixel_inspect diagnostics, then render again' });
  if (expect.transparent === true && clearOpen.length !== open.length) {
    const filled = open.map(frame => frame.name).filter(frameName => !clear.includes(frameName));
    // Sprites and tiles in one set: a wall is meant to be solid, and the sprites are what was asked about. In a set with
    // animations (a flame beside its walls), a tile is a frame that none of them plays.
    const played = new Set(Object.values(animations).flatMap(({ frames }) => frames).map(index => project.frames[index].name));
    if (clearOpen.length && (stills || !filled.some(frameName => played.has(frameName)))) notes.push(`The sprites are transparent, as asked; ${list(filled)} ${filled.length === 1 ? 'has' : 'have'} no transparent pixel, as a tile has none. If one of those is a sprite, remove the fill behind it and render again.`);
    else problems.push({ file: frameFiles, asked: 'a transparent background', got: `no transparent pixel in ${list(filled)}`, fix: `${patch('{ "set": "background", "value": "transparent" }')} and remove any fill that covers the whole canvas, then render again${clearOpen.length ? '; or, where those are meant to be solid (tiles in a set with sprites), render again without expect.transparent' : ''}` });
  }
  if (expect.transparent === false && solid.length !== frames.length) {
    const holes = frames.map(frame => frame.name).filter(frameName => !solid.includes(frameName));
    problems.push({ file: frameFiles, asked: 'an opaque background', got: `${holes.some(frameName => seeThrough.includes(frameName)) ? 'transparent or partly transparent' : 'transparent'} pixels in ${list(holes)}`, fix: opaqueFix(recipe, holes, patch, cli ? `from the export folder, ${inspectExport} --grid` : 'pixel_inspect with grid: true') });
  }
  const looped = isObject(expect.loop) ? Object.entries(expect.loop).filter(([key]) => animation === undefined || key === animation) : expect.loop === undefined ? [] : names.map(key => [key, expect.loop]);
  if (expect.loop !== undefined && still) {
    const loops = isObject(expect.loop) ? Object.values(expect.loop).includes(true) : expect.loop;
    problems.push({ file: 'animations/', asked: loops ? 'a loop' : 'one play', got: stills ? 'stills' : 'tiles', fix: noAnimation(loops ? 'loop' : 'play') });
  } else for (const [key, want] of looped) {
    // One answer for all, met by some: a set of loops and one-shots, whose own mix may be what was asked.
    const mixed = typeof expect.loop === 'boolean' && looped.some(([other]) => animations[other].loop === want) ? `; or, where this one is meant to ${want ? 'play once' : 'loop'}, ask for each: "loop": ${looped.length <= 8 ? JSON.stringify(Object.fromEntries(looped.map(([other]) => [other, animations[other].loop]))) : `{ "${key}": ${!want}, ... }`}` : '';
    if (!Object.hasOwn(animations, key)) { problems.push({ file: `animations/${key}.png`, asked: want ? 'a loop' : 'one play', got: 'no such animation', fix: `expect.loop names "${key}", and the recipe has ${list(Object.keys(animations))}: name one of those, or rename one` }); continue; }
    if (animations[key].loop === want) continue;
    const fix = named
      ? `${patch(`{ "set": "animations.${key}.loop", "value": ${want} }`)}, then render again`
      : project.frames.length <= 16
        ? `the recipe has no animations field: ${patch(`{ "set": "animations", "value": ${JSON.stringify({ [key]: { frames: project.frames.map(frame => frame.name), loop: want } })} }`)}, then render again`
        : `the recipe has no animations field: ${edit}set "animations" to { "${key}": { "frames": [every frame's name, in order], "loop": ${want} } }, then render again`;
    problems.push({ file: `animations/${key}.png`, asked: want ? 'a loop' : 'one play', got: animations[key].loop ? 'a loop' : 'one play', fix: fix + mixed });
  }
  // The specific mismatches first, then nothing-visible, which the cap of 16 never cuts.
  const listed = blank ? [...problems.slice(0, 15), blank] : problems.slice(0, 16);
  return { ok: !listed.length, delivered, ...(findings && { findings }), ...(motion && { motion }), ...(listed.length && { problems: listed }), ...(notes.length && { notes }) };
}
