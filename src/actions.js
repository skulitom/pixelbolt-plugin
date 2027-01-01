// Shared Node-side action layer for the CLI (bin/pixelbolt.js) and the MCP server (src/mcp.js).
// Each action runs one resolved operation in memory — validate, compile, patch, inspect, render, scene view,
// import or sequence — and returns structured results (rendered projects, bundles, GIFs, images, summaries, checks
// and warnings) without touching argv, stdio, revision stores or output paths. `call` ('cli' or 'mcp') shapes option
// names in error messages and check fixes so both interfaces stay identical in behavior while keeping their own wording.
import path from 'node:path';
import { createHash } from 'node:crypto';
export { projectSummary, validateAction } from './validate.js';
import { PixelError, isObject, portableName, renderProject, inspectProject, stackViews, paletteUse, compareProjects, briefDiagnostics, briefComparison, stillsHaveNoAnimation, largestScale, displayScale, columnsOfCall } from './core.js';
import { patchRecipe } from './patch.js';
import { applyOverlay } from './overlays.js';
import { compilePoses, compileAutotile } from './authoring.js';
import { compileScene } from './scene-bake.js';
import { frameBody, bodyScratch, LOOSE_PIECE } from './craft.js';
import { inspectMotion } from './motion.js';
import { clipTrack } from './clip-track.js';
import { inspectWalks } from './walk-scan.js';
import { inspectPoseSheet, compileStackSlices } from './stack.js';
import { createBundle, describeAnimations } from './export.js';
import { animationGIF, STILLS_GIF_NOTE } from './gif.js';
import { readExpect, checkDelivery } from './check.js';
import { revisionIdFromText } from './revisions.js';
import { readEmbeddedRecipe } from './share.js';
import { createSequence, createSceneSequence, createBodiesSequence, createPowderSequence } from './sequence.js';
import { readSize, resizeRecipe, resizeWarning, resizeMargins, keepFrames, keepAnimations } from './resize.js';
import { tilemapOf } from './autotile.js';
import { testMapScale } from './terrain.js';
import { prepareScene, renderScene, sceneImage, sceneColors } from './scene.js';
import { decodePNG, importPNG } from './import.js';
import { importCutoutPNG } from './cutout-import.js';
import { compilePreset, COMPILERS, frameShape } from './presets.js';
import { recolorRecipe } from './recolor.js';

// One render's GIFs hold 67,108,864 pixels in all, a GIF frame per played frame: checked before any is encoded,
// so the scale named fits every animation of the export.
export const RENDER_GIF_PIXELS = 67108864;

const FORMAT_LIST = 'pixelforge-poses, pixelforge-autotile, pixelforge-fx, pixelforge-fluid, pixelforge-wave, pixelforge-crystal, pixelforge-powder, pixelforge-bodies, pixelforge-stack or pixelforge-normals';
// Option name in an error message for CLI (`--size`) vs MCP (`size`).
const optionName = (call, key) => (call === 'cli' ? `--${key}` : key);
const refuse = (call, key, message) => { throw call === 'cli' ? new Error(message) : new PixelError(key, message); };

// What an imported PNG is named when no explicit name is given, if its basename is a valid recipe name.
export const nameFromFile = file => path.basename(file).replace(/\.[^.]*$/, '').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^[^A-Za-z]+/, '').slice(0, 64) || undefined;

// Compiles a source format (or shipped preset) to a recipe, applying optional theme recolour, animation filter, frame
// thinning, canvas resize and autotile test-map rendering.
// A compiled recipe under another name, for what it now is: a frost nova in poison's colours is a poison nova. What
// the compiler named for the recipe takes the name too (an animation of the old name, frames "<old>-<n>"), so the
// sheet, its atlas and each GIF say the same thing. They keep their names where a new one would be taken or too long,
// and in a sprite stack, whose headings list them.
function renameRecipe(recipe, name) {
  const old = recipe.name, mine = text => typeof text === 'string' && (text === old || text.startsWith(`${old}-`)), to = text => (mine(text) ? name + text.slice(old.length) : text);
  const clear = names => { const moved = names.map(to), lower = moved.map(text => text.toLowerCase()); return moved.every(text => text.length <= 64) && new Set(lower).size === lower.length; };
  if (recipe.headings || !clear(recipe.frames.map(frame => frame.name)) || !clear(Object.keys(recipe.animations ?? {}))) return { ...recipe, name };
  const copied = op => (op.op === 'copy' && op.from !== undefined ? { ...op, from: to(op.from) } : op);
  return {
    ...recipe, name,
    frames: recipe.frames.map(frame => ({ ...frame, name: to(frame.name), ...(frame.from !== undefined && { from: to(frame.from) }), ...(frame.ops && { ops: frame.ops.map(copied) }),
      ...(frame.layers && { layers: frame.layers.map(layer => (layer.ops ? { ...layer, ops: layer.ops.map(copied) } : layer)) }) })),
    ...(recipe.animations && { animations: Object.fromEntries(Object.entries(recipe.animations).map(([key, value]) => [to(key), Array.isArray(value?.frames) ? { ...value, frames: value.frames.map(to) } : value])) })
  };
}
export function compileAction(document, { preset, slices, frames, animation, size, recolor, name, compiler, resolution, call = 'mcp', formatCheck = false, withTestMap = false } = {}) {
  const format = document?.format;
  if (formatCheck && preset === undefined && format !== 'pixelforge-scene' && !Object.hasOwn(COMPILERS, format ?? '')) throw new PixelError('source.format', `expected ${FORMAT_LIST} or pixelforge-scene`);
  if (slices !== undefined && typeof slices !== 'boolean') throw new PixelError('slices', 'expected true or false');
  if (slices && format !== 'pixelforge-stack') {
    refuse(call, 'slices', call === 'cli' ? '--slices writes the slices of a sprite stack source (a pixelforge-stack), to stack at run time' : 'slices are a sprite stack\'s (a pixelforge-stack source), to stack at run time');
  }
  if (slices) {
    for (const [key, value] of [['frames', frames], ['animation', animation], ['size', size]]) {
      if (value !== undefined) refuse(call, key, `${optionName(call, key)} shapes baked frames; a slice sheet is the stack's slices as they are, so ${call === 'cli' ? 'omit it with --slices' : 'leave it out with slices'}`);
    }
  }
  const compile = compiler ?? (preset !== undefined ? compilePreset : format === 'pixelforge-scene' ? compileScene : COMPILERS[format] ?? compilePoses);
  const tileSet = compiler === compileAutotile || format === 'pixelforge-autotile';
  const made = slices ? compileStackSlices(document)
    : compile === compilePreset || compile === COMPILERS['pixelforge-fx']
      ? compilePreset(document, { frames, animation, ...(call === 'cli' && { animationPath: '--animation' }) })
      : compile(document);
  let recipe = made.recipe, metadata = made.metadata, kept, resized, cut;
  if (resolution?.plan) metadata = { ...metadata, authoring: resolution.plan };
  const warnings = [...(made.warnings ?? []), ...(resolution?.plan ? resolution.warnings ?? [] : [])], preview = made.preview;
  let recolored;
  if (recolor !== undefined) {
    // Only palette colours change, so everything after it (the frames kept, the canvas) sees the same drawing.
    const themed = recolorRecipe(recipe, document, recolor, optionName(call, 'recolor'));
    recipe = themed.recipe; recolored = themed.recolored;
    if (themed.warning) warnings.push(themed.warning);
  }
  if (animation !== undefined) {
    if (tileSet) refuse(call, 'animation', `${optionName(call, 'animation')} keeps animations, and a tile set has none to choose from`);
    recipe = keepAnimations(recipe, animation, optionName(call, 'animation')).recipe;
  }
  if (frames !== undefined) {
    if (tileSet) refuse(call, 'frames', `${optionName(call, 'frames')} thins animations, and the frames of a tile set are its tiles`);
    const thinned = keepFrames(recipe, frames, optionName(call, 'frames'));
    recipe = thinned.recipe; kept = thinned.kept; warnings.push(...thinned.notes);
    if (metadata) metadata = { ...metadata, kept };
  }
  if (size !== undefined) {
    if (tileSet) refuse(call, 'size', call === 'cli' ? '--size: a tile set\'s size is its tile, set in the source' : 'a tile set\'s size is its tile, set in the source');
    const moved = resizeRecipe(recipe, size, optionName(call, 'size'));
    recipe = moved.recipe; resized = moved.resized; cut = resizeWarning(resized, [recipe.width, recipe.height]);
    if (cut) warnings.push(cut);
    if (metadata) metadata = { ...metadata, resized };
  }
  if (name !== undefined) recipe = renameRecipe(recipe, portableName(name, optionName(call, 'name')));
  const project = renderProject(recipe);
  const madeSummary = { name: project.name, width: project.width, height: project.height, frames: project.frames.length, ...describeAnimations(project, recipe) };
  const margins = resized && resizeMargins(resized, [project.width, project.height]);
  const testMap = withTestMap && preview ? inspectProject(renderProject(preview), { scale: testMapScale(preview) }) : null;
  const tilemap = preview ? tilemapOf(recipe, metadata) : null;
  const projectWarnings = project.warnings.filter(text => !(cut && text.startsWith('Some drawing falls outside the canvas')));
  return { recipe, project, made: madeSummary, metadata, preview, testMap, tilemap, resized, margins, kept, recolored, warnings, projectWarnings, cut };
}

// Applies targeted edits or a saved overlay to a resolved recipe, renders before and after, and compares them.
export function patchAction(base, { changes, overlay, imageWhenUnchanged = false } = {}) {
  const before = renderProject(base);
  const applied = overlay !== undefined ? applyOverlay(base, overlay) : patchRecipe(base, changes);
  const { recipe, edits } = applied, after = renderProject(recipe);
  const { image, ...report } = compareProjects(before, after, { imageWhenUnchanged });
  return { recipe, edits, rebased: Boolean(applied.rebased), before, after, image, report, comparison: briefComparison(report) };
}

// Load the detectors only for a diagnostic request. The in-memory action remains synchronous, including
// for browser-like callers that supply their own measurements or ask only for the original frame counts.
export async function inspectCommand(recipe, options = {}) {
  const measure = options.inspection?.diagnostics === true ? await import('./pixel-faults.js') : undefined;
  return inspectAction(recipe, options, measure);
}

// What a recipe drawn beside another is asked to show: the same view, and of a shipped preset (an item with an
// `animation`: its name, or null for none named) its own frames, since the first recipe's frame and animation names
// are not its own. Where the first shows one animation, the preset shows the one named or its only one.
function besideInspection(item, other, inspection, project) {
  if (item.animation === undefined) {
    // A frame asked for that this recipe calls something else is the one in its place, where both have as many: an
    // artist whose new version renamed its frames could not hold them against the last one's.
    if (!Array.isArray(inspection.frames) || other.frames.length !== project.frames.length || other.stills !== project.stills) return inspection;
    const named = ({ frames }, ref) => frames.findIndex(frame => frame.name === ref);
    return { ...inspection, frames: inspection.frames.map(ref => { const place = named(project, ref); return place >= 0 && named(other, ref) < 0 ? other.frames[place].name : ref; }) };
  }
  const { animation, frames, stack, every, ...rest } = inspection, names = Object.keys(other.animations ?? {});
  const own = item.animation ?? (names.length === 1 ? names[0] : undefined);
  return animation === undefined || own === undefined ? rest : { ...rest, animation: own, ...(every !== undefined && { every }) };
}

// Whether two thirds of what an animation draws are pixels that never change, in 20 colours or more: a building whose
// chimney smokes was held beside a fire and a torch. No shipped effect is both: what an effect stands in (an
// aquarium, a waterfall's rocks) is as still but has 16 colours at most, and the stone portal's 31 cover less.
const STILL_COLOURS = 20, stillDrawings = new WeakMap();
const stillDrawing = project => {
  if (stillDrawings.has(project)) return stillDrawings.get(project);
  const { frames } = project, colours = new Set();
  let still = 0, drawn = 0;
  if (!project.stills && frames.length > 1) for (let i = 0; i < project.width * project.height * 4; i += 4) {
    const { data } = frames[0], [r, g, b, a] = [data[i], data[i + 1], data[i + 2], data[i + 3]];
    let same = a === 255;
    for (const { data: other } of frames) {
      if (other[i + 3]) drawn++;
      same &&= other[i] === r && other[i + 1] === g && other[i + 2] === b && other[i + 3] === a;
    }
    if (same) { still += frames.length; colours.add(r << 16 | g << 8 | b); }
  }
  const is = colours.size >= STILL_COLOURS && still * 3 >= drawn * 2;
  stillDrawings.set(project, is);
  return is;
};
// A picture or a character, which is not held beside effects: a drawing with shading ramps (posed and stacked figures
// have them and no effect does: a breathing dragon, all of whose pixels move, was sent to compare itself with a torch),
// a figure typed in rows, by what it does
// (FIGURE_PLAYS, words no shipped effect starts an animation's name with), a scene, whose every frame leaves less
// than a fiftieth of its canvas empty, and a drawing that mostly keeps still (stillDrawing).
const FIGURE_PLAYS = /^(?:idle|walk|run|jump|attack|hurt|stand|sit|sleep|fly|swim)(?![a-z])/i;
export const pictured = project => {
  if (project.ramps?.length || Object.keys(project.animations ?? {}).some(name => FIGURE_PLAYS.test(name)) || stillDrawing(project)) return true;
  const area = project.width * project.height, empty = area / 50;
  return project.frames.length > 0 && project.frames.every(({ data }) => { let clear = 0; for (let i = 3; i < data.length && clear < empty; i += 4) if (!data[i]) clear++; return clear < empty; });
};
// Beside other recipes an effect shows what plays: its whole animations, not the halves an effect round a character is
// also compiled to (<name>-back and <name>-front), which would make its sheet three times as long and draw it smaller
// than the ones it is compared with. Asking for an animation, frames or a stack still shows those.
const wholeAnimations = project => { const names = Object.keys(project.animations ?? {}); return names.filter(name => !(/-(?:back|front)$/.test(name) && names.includes(name.replace(/-(?:back|front)$/, '')))); };
function wholes(project, inspection) {
  if (inspection.animation !== undefined || inspection.frames !== undefined || inspection.stack !== undefined) return inspection;
  const whole = wholeAnimations(project);
  if (whole.length === Object.keys(project.animations ?? {}).length) return inspection;
  return { ...inspection, frames: whole.flatMap(name => project.animations[name].frames.map(index => project.frames[index].name)) };
}

// Different animations compared (a new effect beside shipped ones: their frames are not the same frames, as a
// drawing's colour variants are), with nothing asked about which frames or how large, are each one row of the same
// number of frames, spread evenly over what each plays, all at one scale: what a reviewer sees of each is the same.
// A sheet of every frame at its own best scale drew a long effect on a large canvas at a third the size of the
// short one it was put beside to be judged by. A row is at most 1,568 pixels wide, the longest side a model reads
// an image at without shrinking it, and its cells at most 512 tall: eight cells at the largest scale from 3 to 8
// that holds them, or else the largest scale that holds five, with as many of five to eight as fit (four at scale 2
// for a canvas too wide for five there, a beam's: at scale 1 no finish shows; and four or three at scale 1 for one
// too wide for five even there, an overlay 320 across, which was otherwise compared with nothing and told nothing).
// The first recipe, the one being worked on, is drawn whole above the others where that fits: its frames in lines as
// wide as a row, each of as many of its own cells as that holds (a canvas narrower than the widest has more to a
// line), six lines at most, at a scale from 2 to the rows' that keeps the image under 1.4 million pixels, which a
// model still reads about as drawn. Of those it is the scale and lines that show the most of its frames (evenly
// spaced where not all), and then the largest scale. One look then shows both what each frame does and how it
// stands beside the shipped ones; agents given only the rows looked twice a round, once at the rows and once at
// their own frames, or skipped the rows, and so did those shown 5 of 22 frames (a tall canvas beside a taller one).
// Where its canvas is smaller than theirs, the first is then enlarged on its own (`own`) to the largest scale up to 8
// at which its cells are no larger than the rows' and it still shows as many of its frames, in lines of even length:
// a 32 by 32 draft beside rows of 64 by 64 at scale 3 was drawn in cells 96 pixels a side, a quarter of theirs, and
// every agent given such a request looked at each draft a second time enlarged, or wrote that its frames were "too
// small to judge". Blind judges shown those drafts as large as the rows marked them no higher: what they named
// (shapes that do not read, noise, flat fills) is in the pixels, and is what a draft is enlarged to show its maker.
// `asked` is the inspection asked of each recipe, the first's first. Returns the options of every row, the frames
// of the first and its cells to a line where it is drawn whole, and the animation each plays, or null where the
// recipes are drawn as before: one drawing's variants, stills, a recipe with several animations and none chosen,
// canvases too wide for those cells, or cells and a scale that were asked for.
// They are drawn on a dark ground where none was asked for, not on the grey checker of every other look: most
// effects are light and play over a scene darker than they are. On mid grey a dark effect shows as well as a light
// one: clouds of dark ink that read well there were called muddy by judges who saw them on a dark ground, beside
// shipped dark effects, which carry a light rim; and agents drawing pale ones asked for a dark background themselves.
const STRIP_WIDTH = 1568, STRIP_HEIGHT = 512, STRIP_PIXELS = 1400000, STRIP_BAND = 16, STRIP_VIEWS = ['color', 'silhouette', 'grayscale'], STRIP_GROUND = [35, 37, 46];
const hex = color => `#${color.map(channel => channel.toString(16).padStart(2, '0')).join('')}`;
function besideStrip(projects, asked) {
  // A picture or a character is no effect: beside others it is drawn like any recipe, and not measured as one.
  if (pictured(projects[0])) return null;
  if (asked.some(view => ['frames', 'stack', 'region', 'scale', 'maxCells', 'columns', 'step', 'offset', 'every', 'under'].some(key => view[key] !== undefined) || !STRIP_VIEWS.includes(view.view ?? 'color'))) return null;
  // What each plays: the animation asked for, or the only one it has.
  const plays = projects.map((project, index) => {
    const whole = wholeAnimations(project), name = asked[index].animation ?? (whole.length === 1 ? whole[0] : undefined);
    return name !== undefined && !project.stills && Object.hasOwn(project.animations, name) && project.animations[name].frames.length > 1 ? name : undefined;
  });
  if (plays.includes(undefined)) return null;
  const frames = projects.map((project, index) => project.animations[plays[index]].frames.map(frame => project.frames[frame].name).join(' '));
  if (frames.every(each => each === frames[0])) return null;
  const wide = Math.max(...projects.map(project => project.width)), high = Math.max(...projects.map(project => project.height));
  const fits = (count, scale) => count * wide * scale + (count + 1) * Math.max(2, scale) <= STRIP_WIDTH && (scale === 1 || high * scale <= STRIP_HEIGHT);
  const across = scale => [8, 7, 6, 5, ...(scale <= 2 ? [4] : []), ...(scale === 1 ? [3] : [])].find(count => fits(count, scale));
  const scales = [8, 7, 6, 5, 4, 3, 2, 1], scale = scales.find(each => each >= 3 && fits(8, each)) ?? scales.find(across);
  if (!scale) return null;
  const length = projects[0].animations[plays[0]].frames.length, gap = each => Math.max(2, each);
  const tall = (project, each, lines = 1) => lines * project.height * each + (lines + 1) * gap(each) + STRIP_BAND;
  const whole = scales.filter(each => each >= 2 && each <= scale).map(each => {
    const cells = across(each), broad = cells * wide * each + (cells + 1) * gap(each), line = Math.min(length, Math.floor((broad - gap(each)) / (projects[0].width * each + gap(each))));
    const rest = projects.slice(1).reduce((sum, project) => sum + tall(project, each), 0);
    const lines = [6, 5, 4, 3, 2, 1].map(count => Math.min(count, Math.ceil(length / line))).find(count => broad * (tall(projects[0], each, count) + rest) <= STRIP_PIXELS);
    return { scale: each, cells, line, first: lines ? Math.min(length, lines * line) : 0 };
  }).reduce((best, each) => each.first > (best ? best.first : Math.min(length, across(scale))) ? each : best, undefined);
  const ground = asked[0].background === undefined && asked.every(view => (view.view ?? 'color') === 'color') && { ground: STRIP_GROUND };
  if (whole) {
    const others = projects.slice(1), cellWide = Math.max(...others.map(project => project.width)) * whole.scale, cellHigh = Math.max(...others.map(project => project.height)) * whole.scale;
    const broad = whole.cells * wide * whole.scale + (whole.cells + 1) * gap(whole.scale), rest = others.reduce((sum, project) => sum + tall(project, whole.scale), 0);
    for (const own of scales) {
      if (own <= whole.scale) break;
      if (projects[0].width * own > cellWide || projects[0].height * own > cellHigh) continue;
      const line = Math.min(length, Math.floor((broad - gap(own)) / (projects[0].width * own + gap(own))));
      if (line < 1) continue;
      const lines = Math.ceil(whole.first / line);
      if (lines > 6 || broad * (tall(projects[0], own, lines) + rest) > STRIP_PIXELS) continue;
      whole.own = own; whole.line = Math.ceil(whole.first / lines);
      break;
    }
  }
  return whole ? { options: { maxCells: whole.cells, scale: whole.scale }, first: whole.first, line: whole.line, ...(whole.own && { own: whole.own }), length, plays, ...ground } : { options: { maxCells: across(scale), scale }, plays, ...ground };
}
// What a row of that comparison amounts to in numbers, over every frame it plays (frameBody in craft.js): its canvas;
// `draws`, the pixels its fullest frame draws; `thickest`, the side of the largest square it fills; `holds`, the
// side of the largest square it fills in the middle one of the frames it draws in, ordered by that (half of them
// are no thicker); and `loose`, the share of all it draws that is bits of a few pixels. A new effect is small, thin
// or scattered beside a shipped one in these before anyone says so. `draws` is a count: rows are seen at one scale,
// where a small drawing is small whatever its canvas, and agents shown only a share cut the canvas down to raise it.
// `fills` is that frame as a share of its own canvas, in whole percent rounded down: a count alone was waved away
// on a canvas the request named ("it cannot be fixed here"), and of 420 rows blind judges marked, the 41 that filled
// under 8% of a canvas up to 128 pixels a side averaged 4.0 of 10 where the other 379 averaged 6.5, whatever they
// counted (a torch of 99 pixels that fills a fifth of its 16 by 32 was marked 6.8). `holds` is what the marks of
// those judges followed most closely over 99 rows of
// new and shipped effects (more closely than `thickest`, which one full frame sets): a puff 16 pixels thick for two
// frames that is loose grains for the other fourteen was marked as the grains.
// On the dark ground (`ground`, its colour) there is also `stands`: how far the fiftieth of all it draws that
// differs most from that ground is from it, of 255, in the channel that differs most, each pixel as it shows there
// (a see-through one mixed with the ground). A channel and not brightness, since a pure red is as dark as the
// ground and plain on it. A fiftieth, because a dark body shows by its rim or its lights and those are a small part
// of it: a radar's dark screen under a bright sweep stands 117 or more off, where translucent dark ink with nothing
// light in it stood 59 and 60 and was marked lowest of all. None of the shipped effects it is put beside is under 149.
// And `shows`: the most of its canvas that is FAINT or more from that ground in one frame, in whole percent rounded
// down (`lit`, those pixels). A few bright pixels are enough for `stands`: dark red drops with a highlight each
// stood 205 off and showed on 2% of their canvas, a dark grey key 220 and 3%, and judges called both muddy. Of the
// 182 rows agents made on canvases up to 128 a side, the 34 that showed on under 4% averaged 4.0 of 10 and the other
// 148 6.3 (4% to 6%: 5.8; from 6% up: 6.3), and of the 236 shipped animations that fill 8% of such a canvas all but
// two show on 4% or more (a torch that is a small flame under a wide grey plume, and a bridge of rope).
// And `apart`: in how many of the frames it draws in the drawing is APART_PIECES pieces or more (each over
// LOOSE_PIECE pixels) with none of them half of what the frame draws, beside how many frames it draws in. That is
// what several small things with nothing to belong to measure as: over every draft of the nineteen new animations
// of one round, the hail, the code rain, the stink lines and a firework's stars were so in a fifth to all of their
// frames, and the heart, the lock, the medal, the flame and ten others in a tenth at most. Blind judges marked the
// four requests of that kind 4.6 of 10 from either model where the other fifteen averaged 6.7 ("specks", "clutter",
// "no focal shape"), though each cleared every floor above. It is no floor: a firework is such a drawing and was
// marked 7, code rain is one by its request, and what clears the number fastest is a slab drawn under the things,
// which judges who had the request took for something in the game's way. So it is said as what the draft is
// (apartNote), in a draft's line and in `next`, with the two things that gave such rows something to belong to.
const APART_PIECES = 4, APART_SHARE = 4;
function rowBody(project, name, ground) {
  const { width, height } = project, scratch = bodyScratch(width, height), squares = [], off = new Uint32Array(256);
  let most = 0, square = 0, pixels = 0, loose = 0, piece = [0, 0], lit = 0, apart = 0;
  for (const index of project.animations[name].frames) {
    const { data } = project.frames[index], body = frameBody(width, height, p => data[p * 4 + 3] !== 0, scratch);
    if (body.pixels > most) { most = body.pixels; piece = body.piece; }
    square = Math.max(square, body.square); pixels += body.pixels; loose += body.loose;
    if (body.pixels) squares.push(body.square);
    if (body.pieces >= APART_PIECES && body.most * 2 < body.pixels) apart++;
    if (!ground) continue;
    let light = 0;
    for (let p = 0; p < data.length; p += 4) {
      const alpha = data[p + 3];
      if (!alpha) continue;
      let far = 0;
      for (let c = 0; c < 3; c++) far = Math.max(far, Math.abs(Math.floor((data[p + c] * alpha + ground[c] * (255 - alpha) + 127) / 255) - ground[c]));
      off[far]++;
      if (far >= FAINT) light++;
    }
    lit = Math.max(lit, light);
  }
  squares.sort((a, b) => a - b);
  let stands = 255;
  if (ground) for (let above = 0; stands > 0 && (above += off[stands]) * 50 < pixels; stands--);
  return { piece, lit, apart: [apart, squares.length], row: { canvas: `${width}x${height}`, draws: most, fills: `${Math.floor(100 * most / (width * height))}%`, thickest: square, holds: squares.length ? squares[(squares.length - 1) >> 1] : 0, loose: `${pixels ? Math.round(100 * loose / pixels) : 0}%`, ...(ground && { stands: pixels ? stands : 0, shows: `${Math.floor(100 * lit / (width * height))}%` }) } };
}
// Where the first of those is plainly the small, thin or scattered one, the reply says so in words before any marks
// are given (`weak`): its fullest frame draws half or less of what the least of the others draws (and under FAIR
// percent of its own canvas: a count of pixels held a casing 13 pixels long on the 32 by 32 its request named to
// effects on 64 by 64, the agent that drew it found that unfair and left it, and of the rows agents made on canvases
// up to 128 a side those that filled 8% to 12% averaged 5.4 of 10, 12% to 16% 6.0 and 16% to 24% 6.0: past 12% the
// marks stopped following the count), nothing in it is more than half as thick as the thinnest of theirs, or a tenth
// or more of what it draws is loose bits and that is twice the most of theirs. Agents given the numbers alone explained them
// away (a small subject, a slender one), and judges shown the result called it the weakest row for its size. One as
// thick as theirs at its fullest is still the weak one where half its frames hold 4 pixels or less (THIN) and half
// or less of what the thinner of theirs holds: its body is there for a moment and the rest is what flew off it. (Not
// at any thickness: a shipped block of ice that bursts into drawn shards holds 6 beside a cloud's 13, and rows that
// held 3 or less averaged 4.7 of 10 from the judges where those holding 6 to 8 averaged 5.9.)
// And one with nothing three eighths of the range from the dark ground's colour (FAINT, between the ink and the radar
// of rowBody's note) is lost on a dark scene, whatever its size. One that has something that far off, and fills its
// share of a canvas up to EFFECT_SIDE, is still the dim one where under DIM percent of that canvas is so in any frame
// (rowBody's `shows`): the 12 such rows that nothing else was said of averaged 4.7 of 10. It is sent to LIT percent,
// where the marks levelled off, as one under SPARSE is sent to FAIR. One under SPARSE is told only that: drawn
// larger, more of it shows.
// Thickness is said only of one with nothing STOUT pixels thick. Rows whose thickest part was under 7 averaged 4.3
// of 10 (35 of them), those of 7 to 9 5.8 (24) and of 10 or more 6.3 (123); and of the rows nothing else was said
// of, 5.6 under 7 (8) against 6.4 from 7 up (128): past 7 the marks stopped following it. Held to half of theirs at
// any thickness, a key 8 pixels thick beside smoke 18 and 31 thick was told to fatten; its agent called that a poor
// fit for a prop and left it, and what made its row the weakest, dark grey on a dark ground, was not said.
// Three findings need nothing to compare with, and are said in the replies of render and inspect, without being
// asked, of any recipe that plays one animation of four frames to EFFECT_FRAMES (effectWeak): its fullest frame
// fills under 8% of a canvas up to 128 pixels a side (SPARSE, EFFECT_SIDE: the 41 rows of rowBody's note; a screen
// of snow is thin by nature, and its rows were marked no lower for it), a fifth or more of what it draws is loose
// bits (BITS), or it is under FAINT. An agent that writes a recipe by hand, or with a script of its own, compiles no
// source and so never saw the line that sends an effect to the look beside shipped ones: seven of the nine Sonnet
// agents of one round delivered without that look, and the four requests that were for small things (sparks, beads
// of rain, a swarm, a casing) were the four marked lowest. Those who did look explained `weak` away where the request named the canvas or
// called the thing small ("small separate silhouettes are exactly what was asked for"), so it says what the frame
// fills, what judges made of frames like it, that nobody who sees it has the request, and how much larger clears it.
// Apart from that the reply says where the first draws along a canvas edge (`edges`): 8 pixels or more of one frame
// on the top, left or right (rowCut; the bottom is the ground an effect stands on). It is no part of `weak`, which
// every draft can clear: a recipe does not say which sides its effect is meant to leave by (an fx source's `edges`
// does, and its compile honours them), so an agent whose beam left by the right side as declared could never clear
// a `weak` that named it, and stopped believing the rest. A particle effect cut off where it should not be is
// warned of when it compiles; gas, which reaches an edge in most shipped simulations on purpose, is not, so this is
// where a jet that runs out of canvas is told.
function rowCut(project, name) {
  const { width, height } = project, most = { top: 0, left: 0, right: 0 };
  for (const index of project.animations[name].frames) {
    const { data } = project.frames[index], on = (x, y) => data[(y * width + x) * 4 + 3] !== 0;
    let top = 0, left = 0, right = 0;
    for (let x = 0; x < width; x++) if (on(x, 0)) top++;
    for (let y = 0; y < height; y++) { if (on(0, y)) left++; if (on(width - 1, y)) right++; }
    most.top = Math.max(most.top, top); most.left = Math.max(most.left, left); most.right = Math.max(most.right, right);
  }
  return Object.entries(most).filter(([, pixels]) => pixels >= 8);
}
const listed = values => values.length === 1 ? `${values[0]}` : `${values.slice(0, -1).join(', ')} and ${values.at(-1)}`;
const stripEdges = (name, cut) => cut.length ? `${name} draws along ${listed(cut.map(([side, pixels]) => `${pixels} pixels of the canvas's ${side} edge`))}, and whatever reaches past an edge is cut off there: right where it is meant to come from or leave by that side (a beam, a jet from a mouth at the edge), and where it is not, keep it inside or grow the canvas that way.` : undefined;
// What clears the count is said as a scale each way, with the box round the largest piece of that frame then and
// now (`piece`, from rowBody): told only a number of pixels, an agent that drew with a script of its own made its
// casing 1.4 times as large, was still short, and gave up ("it cannot be cleared without making it oversized"),
// where 1.3 times again would have done. One under SPARSE is sent to FAIR, not to SPARSE: agents did the least that
// cleared the line, and one that is cleared at 8% and told at once, beside others, to reach 12% takes neither
// seriously. And it says that no kind of thing is let off, with the marks: two agents in two left sparks at 6% and
// 7% because "a ricochet is thin by nature", and such effects were the four lowest of the nine kinds judged.
const FAINT = 96, DIM = 4, LIT = 6, THIN = 4, STOUT = 7, SPARSE = 8, FAIR = 12, EFFECT_SIDE = 128, EFFECT_FRAMES = 128, BITS = 20;
function stripWeak([first, ...others], call, { piece: [across, down], lit }) {
  const loose = row => Number.parseInt(row.loose, 10), least = key => Math.min(...others.map(row => row[key])), pixels = count => `${count} pixel${count === 1 ? '' : 's'}`;
  const [wide, high] = first.canvas.split('x').map(Number), area = wide * high;
  const found = [];
  const sparse = Number.parseInt(first.fills, 10) < SPARSE && Math.max(wide, high) <= EFFECT_SIDE, fewer = others.length > 0 && first.draws * 2 <= least('draws') && first.draws * 100 < FAIR * area;
  if (sparse || fewer) {
    const fair = Math.ceil(FAIR * area / 100), clears = sparse ? fair : Math.min(Math.floor(least('draws') / 2) + 1, fair);
    // The scale in tenths, by whole numbers: the least at which the frame's pixels, grown by its square, reach `clears`.
    let tenths = 11;
    while (first.draws && first.draws * tenths * tenths < clears * 100) tenths++;
    const grown = side => Math.ceil(side * tenths / 10);
    found.push([
      `its fullest frame draws ${pixels(first.draws)}, ${first.fills} of its ${first.canvas} canvas, where ${others.length ? `theirs draw ${listed(others.map(row => row.draws))} (${listed(others.map(row => row.fills))} of theirs)` : `the shipped effects fill ${SPARSE}% to 48% of theirs, a fifth in the middle`}${sparse ? `, and of the effects blind judges have marked, those that filled under ${SPARSE}% of their canvas averaged 4 of 10 where the rest averaged 6.5` : ''}`,
      `draw what is in it ${first.draws ? `about ${Math.floor(tenths / 10)}${tenths % 10 ? `.${tenths % 10}` : ''} times as large each way` : 'larger'}${sparse ? ' inside its canvas' : ' (on a larger canvas where the request leaves the size open, inside this one where it names it)'}${first.draws ? `, its largest piece ${grown(across)} by ${grown(down)} pixels or more where it is ${across} by ${down} now` : ''}, so that the frame draws ${clears} pixels or more (${Math.floor((200 * clears + area) / (2 * area))}% of the canvas${sparse ? `, where the marks of new effects levelled off; a fifth of it is ${Math.round(area / 5)}` : ''})${sparse ? ", however small, thin or tiny the request calls the thing and whatever kind it is (of nine new effects each made four times, the four of small things, sparks, beads of rain, a swarm and a spent casing, were the four judges marked lowest: 3.5 of 10 where the other five averaged 6.3); the request's word is about the thing in its scene, and the drawing is seen at this size by people who do not have the request; only a size in pixels the request gives for the thing itself stands against this; what shipped small things have around them counts toward it (a flash where it starts, a glow that stays where it hit, a streak behind it, a puff or a glint where it lands)" : ''}`
    ]);
  }
  if (others.length && first.thickest < STOUT && first.thickest * 2 <= least('thickest')) found.push([`nothing in it is more than ${pixels(first.thickest)} thick where theirs are ${listed(others.map(row => row.thickest))}, and of the new effects blind judges have marked, those with nothing ${STOUT} pixels thick averaged 4.3 of 10 where the rest averaged 6.2`, `give its main shape a filled body ${STOUT + 1} pixels or more thick with a light side, a dark side and an outline (a streak, a line or a chain is drawn as a ribbon that thick which tapers at its ends, or lies on such a body: a cloud, a glow)`]);
  else if (others.length && first.holds <= THIN && first.holds * 2 <= least('holds')) found.push([`in half of the frames it draws in, nothing is more than ${pixels(first.holds)} thick where theirs hold ${listed(others.map(row => row.holds))}`, 'keep a filled body (a cloud, a glow, a ring with width) through the main action, with the small things coming from it']);
  if (loose(first) >= BITS || (others.length && loose(first) >= 10 && loose(first) >= 2 * Math.max(...others.map(loose)))) found.push([`${first.loose} of what it draws is bits of ${LOOSE_PIECE} pixels or fewer${others.length ? ` where theirs have ${listed(others.map(row => row.loose))}` : ''}`, 'draw fewer, bigger things']);
  const dim = first.shows !== undefined && !sparse && Math.max(wide, high) <= EFFECT_SIDE && Number.parseInt(first.shows, 10) < DIM;
  if (first.stands < FAINT) found.push([others.length ? `on this dark ground nearly all of it is within ${first.stands} levels (of 255) of the ground's colour, where the strongest colours of theirs stand ${listed(others.map(row => row.stands))} off it` : `on a dark scene (${hex(STRIP_GROUND)}) nearly all of it is within ${first.stands} levels (of 255) of the scene's colour, where the strongest colours of the shipped effects stand 149 or more off it`, `give it a rim, a core or highlights ${FAINT} levels or more off that colour, light enough to show on a dark scene (a dark effect keeps its dark body inside them)`]);
  else if (dim) found.push([
    `no frame of it has more than ${pixels(lit)}, ${first.shows} of its canvas, that ${lit === 1 ? 'is' : 'are'} ${FAINT} levels (of 255) or more off ${others.length ? `this dark ground's colour, where theirs have ${listed(others.map(row => row.shows))} of theirs` : `a dark scene's colour (${hex(STRIP_GROUND)})`}, and of the new effects blind judges have marked, those with under ${DIM}% of their canvas that far off it averaged 4 of 10 where the rest averaged 6.3`,
    `make more of it light, until a frame has ${Math.ceil(LIT * area / 100)} pixels or more that far off that colour (${LIT}% of the canvas, where those marks levelled off): a lighter main colour, a lit side or a bright core on its main shape, or a light rim 2 pixels wide round a body that is dark by nature (dark red drops and a dark grey key, each with a highlight of a few pixels, were called muddy and marked 4 and 5)`
  ]);
  // Frames that draw and do not show (a dark see-through wedge, a vignette, though the animation's best frame clears
  // the two lines above) were said here for one build, and taken out: what cleared that line was a rim or an
  // outline the request had not asked for ("a bright jagged red line inside the vignette", said all four judges who
  // had the request), and the blind marks of such rows did not move.
  return found.length ? `${first.name}${others.length ? '' : ' as an effect'}, before any marks are given: ${found.map(each => each[0]).join('; ')}. Change that first: ${found.map(each => each[1]).join('; ')} (${call === 'cli' ? 'pixelbolt help craft "New effects"' : 'pixel_help with topic "craft" and name "New effects"'}, steps 5 and 6).` : undefined;
}
// What an effect lacks alone (stripWeak with nothing beside it): of a recipe that plays one animation of four frames
// to EFFECT_FRAMES (effectPlays: that animation). Longer, it is a simulation to watch (a hoop that turns for 240
// frames round three balls), which is not held to what an effect fills, and neither is a picture or a character
// (pictured): agents drawing a ship and a goblin were sent to compare them
// with a fire spell and a torch, and one with a bridge at dusk to compare it with a vortex. `look` is the call that draws it beside the
// shipped effects, which the line ends by naming.
const effectPlays = project => {
  const whole = project.stills || pictured(project) ? [] : wholeAnimations(project), frames = whole.length === 1 ? project.animations[whole[0]].frames.length : 0;
  return frames >= 4 && frames <= EFFECT_FRAMES ? whole[0] : undefined;
};
export function effectWeak(project, call = 'mcp', look) {
  const plays = effectPlays(project);
  if (plays === undefined) return undefined;
  const body = rowBody(project, plays, STRIP_GROUND), weak = stripWeak([{ name: project.name, ...body.row }], call, body);
  return weak && look ? `${weak} Then look at it beside shipped effects: ${look}.` : weak;
}
// How a new animation is worked on, said in the replies an agent reads on its way (`next`) and not only in the skill
// and the craft notes. Twenty Sonnet agents given it as rules in their job (the look beside shipped effects after
// every draft, a sentence naming the weakest part of their row after each look, eight drafts or more) were marked
// 6.2 of 10 by blind judges where twenty given the same requests and the tool's pages alone were marked 5.4, and
// above them on 17 of the 20 requests. With the pages alone five of ten took no such look, of what they did not call
// an effect (a piece of UI, a status icon, a swarm: "that comparison targets particle effects"), made about four
// drafts, and delivered what cleared `weak` with its weakest part named in their own report. So a plain look at a
// recipe that plays one animation, and its render, say it of whatever the recipe shows (effectNext), and the look
// beside the shipped effects says what to do with it before anything else it says (stripNext): it was the last
// sentence of a legend that agents cut from the reply with grep.
export const effectNext = (project, look) => look && effectPlays(project) !== undefined
  ? `An animation you built or changed is looked at beside shipped effects after every draft, whatever it shows (an effect, an icon or a piece of UI that moves, a pickup, a prop, weather) and however it was made (a source compiled, a recipe written by hand or by a script): ${look}. That reply says what to do with the look, through eight drafts or more of an animation no preset covers. A preset or an example as it ships, and a character's poses, need none.`
  : undefined;
// How far a new animation is, said in `weak`, where agents look for what stands between a draft and its delivery.
// Twenty Sonnet agents given the five rules in the skill and the routine in `next` all took the look (four of ten
// had before) and made 6 drafts where those given the rules in their job made 11. Thirteen wrote that they knew the
// rule of eight and stopped "on judgment"; eight of them gave as the reason that the last reply held no `weak`
// line, or that their numbers were above the shipped rows' ("no `weak` line appeared, and it fills 34% of the
// canvas against 16-17%"); eleven named the weak part of what they delivered in their own report. Blind judges
// marked the same twenty requests 5.6 of 10 from agents who stopped at about four drafts, 6.0 from these and 6.4
// from those who went past eight. So until the eighth draft looked at beside others (DRAFTS) the line stays: it
// says which draft this is and that it is not yet one to deliver, that numbers above the rows' are only the floor,
// and what to do now: a part of the animation to look at enlarged, another each draft (closeFrames), and the part
// of it a stranger would point at fixed in the next. The first says once that this holds whatever the animation
// shows and however it is drawn (eight of the twelve who drew frames with a script of their own took the rules for
// particle effects), with those marks. Told all of it on every look, three of five agents went past eight where
// none of the five had, and they called the line long and generic ("kept printing the 'eight drafts' speech"),
// one made near-identical drafts to reach the count, and two delivered at three and six drafts with the line in
// front of them ("stayed on regardless"), each on a render whose check said ok. So a render that is checked
// against what was asked for (expect), which is how a delivery is told from a look at a GIF, lists an early draft,
// or one that was not looked at, as a problem of that check (earlyProblem); without expect it says so in `weak`
// (renderWeak).
// Whether an animation is new is told by its frames. `shipped` is every frame of every shipped preset by shape
// (frameShape in presets.js: its opaque pixels cut to their box, so whatever the colours, the timing, which frames
// are kept and how much canvas is round them; the interface's to hand over), and a draft is held against it
// (shippedShare). One whose every frame that draws something is a shipped frame is that preset: it is counted as
// no draft and told nothing of drafts. (An agent tuning a preset under a name of its own, told at each look what
// each kind takes, called it nagging; all fourteen recipes of the agents given such requests were of this kind.)
// One that keeps three frames and a quarter of them is a preset cut by a smaller canvas or changed in part, which
// takes two drafts and not eight, unless it is on its way to a new animation: its line says what each kind takes,
// and so does its render in `weak`, until three drafts of it that differ in more than colour have been looked at
// (NEW_SHAPES: a draft's key ends in a key of what it draws whatever the colours, so one recoloured any number of
// times is one shape). Any other is a new animation's from its first look: of 799 drafts of new animations none
// kept more than two shipped frames, by chance or for a frame as plain as a dot. Its line is flat, says once that
// a render checked against the request fails until the eighth, and that check fails from the first draft looked
// at. (Before the frames were held against anything, the first two looks of
// every animation said what each kind takes, or nothing, and one agent in five delivered a new animation there:
// one had looked at one draft of its five beside others, one stopped at its second, "the render check only
// nudges".) Where the shipped shapes are not known, every animation is told what each kind takes until its third
// such draft. And only a recipe that plays one animation is counted: a sheet of a character's several is no draft
// of one.
// With that check four of five agents reached eight drafts, and three of the four said what the later ones were:
// "small tweaks just to raise the counter", looks "run with output discarded". Where the same routine had lifted
// the marks, the job had the agent hand in the sentence it wrote of each draft's weakest part, so each draft had
// to have one. So the line and `next` say that those sentences are handed over with the animation, and the render
// of the one delivered says how many there are (handover), in the notes of its check, which go to the user.
// The count is the interface's to keep, since nothing here touches a disk: `looks` is what earlier looks recorded,
// each { name, drafts }, and the look that comes back is what this one records (the CLI keeps it in the look
// images themselves, the MCP server in its store). A draft is known by its canvas and the pixels of the frames it
// plays (draftKey), so one looked at twice, or saved under another file name, is one draft, and so is one whose
// timing alone changed. The looks of an animation are those under its name read without case or punctuation, those
// under a name that starts with it or that it starts with, and whichever showed these same pixels under any name
// (sameAnimation): fourteen of twenty agents rendered what they delivered from a copy named for the sheet the
// request asked for (clover_pickup, then clover_pickup_sheet), and one went from wave-crash to wave_crash halfway.
// Without `looks` nothing is counted and the replies are as they were.
const DRAFTS = 8, DRAFTS_WORD = 'eight', DRAFTS_ORDINAL = 'eighth', DRAFT_KEYS = 64, NEW_SHAPES = 3, SHIPPED_FRAMES = 3, SHIPPED_SHARE = 4;
const DRAFT_MARKS = 'of twenty requests for one, each made three times over, blind judges marked those stopped at about four drafts 5.6 of 10, those stopped at about six 6.0 and those taken past eight 6.4';
const TUNED = 'a shipped preset changed for a request it covers takes two';
const draftCount = count => `${count} draft${count === 1 ? '' : 's'}`;
const draftKey = (project, plays) => {
  const size = project.width * project.height, canvas = `${project.width}x${project.height}`, mask = Buffer.alloc(size);
  const pixels = createHash('sha256').update(canvas), shape = createHash('sha256').update(canvas);
  for (const index of project.animations[plays].frames) {
    const { data } = project.frames[index];
    pixels.update(data);
    for (let p = 0; p < size; p++) mask[p] = data[p * 4 + 3] === 0 ? 0 : 1;
    shape.update(mask);
  }
  return pixels.digest('hex').slice(0, 12) + shape.digest('hex').slice(0, 6);
};
const shapesOf = drafts => new Set(drafts.map(key => key.slice(12))).size;
const plainName = name => name.toLowerCase().replace(/[^a-z0-9]+/g, '');
const sameAnimation = (one, other) => { const a = plainName(one), b = plainName(other); return a && b ? a.startsWith(b) || b.startsWith(a) : one === other; };
// fresh: the draft is no shipped preset's in any part (shippedShare 'none'), so its animation is new.
function draftsSeen(project, plays, looks, name, fresh) {
  const key = draftKey(project, plays), shown = looks.find(look => look.drafts.includes(key))?.name;
  const earlier = [...new Set(looks.filter(look => sameAnimation(look.name, name) || (shown !== undefined && sameAnimation(look.name, shown))).flatMap(look => look.drafts))];
  const drafts = [...earlier.filter(each => each !== key), key].slice(-DRAFT_KEYS);
  return { name, key, drafts, count: drafts.length, looked: earlier.includes(key), earlier: earlier.length, isNew: fresh || shapesOf(drafts) >= NEW_SHAPES, wasNew: (fresh && earlier.length > 0) || shapesOf(earlier) >= NEW_SHAPES };
}
// How much of what an animation plays is a shipped preset's drawing, by the frames of it that draw something:
// 'all' where every one is a shipped frame, 'part' where a quarter of them or more are, and three at least either
// way; 'none' otherwise. Undefined where the shipped shapes are not known.
function shippedShare(project, plays, shipped) {
  if (!shipped?.size || plays === undefined) return undefined;
  let drawn = 0, found = 0;
  for (const index of project.animations[plays].frames) {
    const shape = frameShape(project.width, project.height, project.frames[index].data);
    if (shape === undefined) continue;
    drawn++;
    if (shipped.has(shape)) found++;
  }
  return found < SHIPPED_FRAMES || found * SHIPPED_SHARE < drawn ? 'none' : found === drawn ? 'all' : 'part';
}
function draftWeak(weak, row, seen, call, closer, apart) {
  if (!seen || seen.count >= DRAFTS) return weak;
  // A look of frames that were looked at before adds no draft, and says so ("identical to draft 3, not counted" was
  // what agents who looked twice at one draft wished the line said).
  const again = seen.looked ? ' (its frames were looked at before, so this look adds none)' : '';
  const takes = `the ${DRAFTS_WORD} or more a new animation takes`, of = seen.isNew ? `draft ${seen.count} of ${takes}${again}` : `draft ${seen.count} looked at beside others${again}, of ${takes} before it is delivered (${TUNED})`;
  // Said once, by the look that first takes it for a new animation: what its render is held to. ("The gate is only
  // discoverable by hitting it", wrote one who met it at a seventh draft.)
  const first = seen.isNew && !seen.wasNew, held = 'a render checked against the request fails that check';
  if (weak) return `${weak} It is ${of}${seen.isNew ? ' before it is delivered' : ''}${first ? `; until the ${DRAFTS_ORDINAL}, ${held}` : ''}.`;
  // Said once, by the first look of the animation.
  const once = seen.earlier ? '' : ` ${seen.isNew ? 'No shipped preset draws these frames, so that' : 'That'} holds whatever it shows and however it is drawn${call === 'cli' ? ' (the look images in its folder keep the count)' : ''}: ${DRAFT_MARKS}.`;
  return `${row === seen.name ? 'This' : row} is ${of}${seen.isNew ? ', and not yet one to deliver' : ''}: its numbers clear only the floor (size, weight, light).${once}${first ? ` Until the ${DRAFTS_ORDINAL}, ${held}.` : ''}${apart ? ` ${apartNote(apart, call, seen.earlier > 0)}` : ''} Now look at ${closer ? `${closer.what} enlarged (${closer.command})` : 'its frames enlarged'}${closer?.asks && !(apart && !seen.earlier) ? `: ${closer.asks} Write` : ', write'} down the part a stranger would point at first (one sentence a draft, handed over with it) and the three words that stranger would call the row, and fix that part in draft ${seen.count + 1}.`;
}
// What a draft of several small things with nothing to belong to is told (rowBody's `apart`), in its line and in
// `next`. Three rules given to agents in their job (one near piece that leads; the place the things happen, drawn
// as a solid body; fewer, larger pieces with tails) lifted the blind marks of the four such requests by 1.1 of 10
// over eight trials, and judges who were given the request then took the plain row as often as the new one: seven
// of thirteen had a pond, a slab, a mound, a cloud or a bar drawn under the effect ("would cover the character it
// sits over"), and tails had made comets and worms of drops. So it names the lead and what the request itself
// puts the things on, and rules the rest out; how each is drawn is in the craft notes. It is said in full by an
// animation's first look, where it stands in for that turn's question, and in a line by the looks after it (`again`):
// a request for code rain is such a drawing to its last draft, and a line that never changes is read as a notice.
// It rules out a line joining the pieces as it rules out a ground: four brackets round a target, a reticle, were
// once joined by a thin ring to clear it, which both judges who had the request called in the way.
const apartOf = ({ apart: [frames, drawn] }) => drawn >= 4 && frames * APART_SHARE >= drawn ? [frames, drawn] : undefined;
const apartNote = ([frames, drawn], call, again) => { const help = `${call === 'cli' ? 'pixelbolt help craft "New effects"' : 'pixel_help with topic "craft" and name "New effects"'}, step 5, "Many small things"`; return again
  ? `In ${frames} of the ${drawn} frames it draws in it is several small things with nothing to belong to (${APART_PIECES} pieces or more, none of them half of what is drawn): one of them near and large gives the eye something to follow, and no ground, base or line joining them that the request does not name (${help}).`
  : `In ${frames} of the ${drawn} frames it draws in, it is ${APART_PIECES} pieces or more with none of them half of what is drawn: several small things with nothing to belong to, which people who do not have the request call specks or clutter, whatever they are. Give the eye one thing to follow: one of them drawn near and large and kept in view through the whole action, and what the request says they land on or come out of, but no ground, base or line joining them that it does not name; pieces it names that make one shape (four brackets round a target) are each drawn larger instead (${help}).`; };
// What a render to deliver is told of a new animation's drafts, as a problem of its check.
const earlyProblem = (seen, look) => !seen?.wasNew || (seen.looked && seen.count >= DRAFTS) ? undefined : seen.looked
  ? { asked: `a new animation delivered after ${DRAFTS_WORD} drafts or more looked at beside others`, got: `${draftCount(seen.count)} looked at`, fix: `go on from the reply of this draft's look: draft ${seen.count + 1} fixes the part it points at and is looked at the same way, and the ${DRAFTS_ORDINAL} or a later one is rendered to deliver (${DRAFT_MARKS})` }
  : { asked: 'the draft delivered to be one that was looked at beside shipped effects', got: `not looked at, where ${seen.earlier === 1 ? 'an earlier draft of it was' : `${seen.earlier} earlier drafts of it were`}`, fix: `${look ?? 'look at it beside shipped effects'}, and do what its reply says before it is rendered again` };
function renderWeak(weak, seen, look) {
  if (!seen?.earlier) return weak;
  if (!seen.looked) return weak ?? (look ? `${seen.name} as it is rendered here has not been looked at beside shipped effects, where ${seen.earlier === 1 ? 'an earlier draft of it has' : `${seen.earlier} earlier drafts of it have`}: ${look}.` : undefined);
  if (seen.count >= DRAFTS) return weak;
  const after = `${weak ? `${weak} ` : ''}${seen.name} is rendered after ${draftCount(seen.count)} looked at beside others, `;
  return seen.wasNew ? `${after}of the ${DRAFTS_WORD} or more that an animation no preset covers takes before it is delivered (${DRAFT_MARKS}). Rendered to deliver, it is early: the reply of its look says what the next draft fixes.`
    : `${after}where a new animation takes ${DRAFTS_WORD} or more before it is delivered and ${TUNED}: the reply of its look says what the next draft fixes.`;
}
// What goes to the user with a new animation delivered, as a note of its check: how many drafts there were, each
// with its sentence.
const handover = seen => seen?.wasNew && seen.looked && seen.count >= DRAFTS
  ? `A new animation, ${seen.count} drafts of it looked at beside shipped effects: the sentence written of each draft's weakest part is handed over with it, with the three words a stranger would call each, and what the weakest part of this one still is.`
  : undefined;
// The frames a closer look starts from, four of what it plays, and what they are: by turns its middle, how it
// starts, how it ends (the turn of a loop: its last two frames and its first two), the four that change least
// among frames that all draw something, and the four round its fullest, so that each draft is looked at somewhere
// the last was not. They are given as positions (a run, 9-12, where they follow one another) unless a frame's name
// could be taken for one, and by name then; at the largest scale from 2 to 8 that keeps four in a row a model
// reads whole (STRIP_WIDTH).
// With each go a question (`asks`), a kind of fault a turn: the ones judges gave as reasons, and agents named in
// their own handover sentences, of rows that had cleared every number (a medal cut by the top edge, a glow in
// bands, columns that blur into one another, an end that leaves a lump). Once a row's numbers passed, the line had
// only counted ("nothing flagged pieces touching or bits left hanging"); nine agents given the list in their job,
// with the three words below, were marked 0.7 of 10 above nine given the same requests without it.
const CLOSE_TURNS = ['middle', 'start', 'end', 'still', 'full'];
const CLOSE_ASKS = {
  all: 'would someone who never read the request name the thing from them, is each a different step of it, and does each part stand off a dark scene and off the part it lies on?',
  middle: 'would someone who never read the request name the thing from these alone, is each a step of it, and does each part stand off a dark scene and off the part it lies on (no see-through mud, no blur or dither that reads as noise)?',
  start: 'does the thing start whole and inside the frame (nothing cut by an edge, no stub of it), on a shape that reads at once?',
  end: 'does it end clean, with nothing left hanging and no lump or speck where the thing was?',
  loop: 'does the loop turn without a jump, nothing popping in whole or gone at once?',
  still: 'is each a different step, and is the thing in any of them a stick, a sliver or a lump?',
  full: 'do its pieces stay apart (none touching or blurring into the next), does any glow read as light and not as mud or bands, and is there one place to look?'
};
function closeFrames(project, plays, draft = 1) {
  const played = project.animations[plays].frames, count = played.length, size = project.width * project.height;
  const window = from => played.slice(Math.max(0, Math.min(count - 4, from)), Math.max(0, Math.min(count - 4, from)) + 4);
  const drawn = played.map(index => { const { data } = project.frames[index]; let pixels = 0; for (let p = 3; p < size * 4; p += 4) if (data[p] !== 0) pixels++; return pixels; });
  const turn = count <= 4 ? 'all' : CLOSE_TURNS[(draft - 1) % CLOSE_TURNS.length];
  let four = window((count >> 1) - 2), what = 'its middle frames', asks = CLOSE_ASKS.middle;
  if (turn === 'all') { four = played.slice(); what = 'its frames'; asks = CLOSE_ASKS.all; }
  else if (turn === 'start') { four = window(0); what = 'how it starts'; asks = CLOSE_ASKS.start; }
  else if (turn === 'end') {
    if (project.animations[plays].loop === false) { four = window(count - 4); what = 'how it ends'; asks = CLOSE_ASKS.end; }
    else { four = [played[count - 2], played[count - 1], played[0], played[1]]; what = 'the turn of its loop (its last two frames, then its first two)'; asks = CLOSE_ASKS.loop; }
  } else if (turn === 'still') {
    // How many pixels differ between each frame and the one after it; the window whose three steps change least.
    const steps = played.slice(1).map((index, at) => { const a = project.frames[played[at]].data, b = project.frames[index].data; let pixels = 0; for (let p = 0; p < size * 4; p += 4) if (a[p] !== b[p] || a[p + 1] !== b[p + 1] || a[p + 2] !== b[p + 2] || a[p + 3] !== b[p + 3]) pixels++; return pixels; });
    let best = -1, least = Infinity;
    for (let from = 0; from + 4 <= count; from++) {
      if (drawn.slice(from, from + 4).some(pixels => pixels === 0)) continue;
      const change = steps[from] + steps[from + 1] + steps[from + 2];
      if (change < least) { least = change; best = from; }
    }
    if (best !== -1) { four = window(best); what = 'the frames of it that change least'; asks = CLOSE_ASKS.still; }
  } else if (turn === 'full') { four = window(drawn.indexOf(Math.max(...drawn)) - 1); what = 'its fullest frames'; asks = CLOSE_ASKS.full; }
  const positions = !project.frames.some(frame => /^\d+(?:-\d+)?$/.test(frame.name)), run = four.every((index, at) => !at || index === four[at - 1] + 1);
  return { frames: !positions ? four.map(index => project.frames[index].name) : run ? [`${four[0]}-${four.at(-1)}`] : four.map(String), scale: Math.max(2, Math.min(8, Math.floor(STRIP_WIDTH / (4 * project.width)))), what, asks };
}
// Beside the sentence, a draft's look asks for three words: what someone who never read the request would call the
// row. Agents given that in their job wrote "vines" of stink lines, "glowing demon eye" of a medal, "rain with
// comets" of hail, and changed the drawing until the words were the request's subject; nearly all of thirteen called
// it the most useful of what they were given. And before one is delivered the request is read again beside the
// frames: what was added to please a stranger (a base, a ground) is what the user did not ask for.
function stripNext(call, seen, closer, known, lined, apart) {
  if (known) return 'Its frames are a shipped preset\'s, whatever the colours, timing or canvas, so it is no draft of a new animation: compare it with what the request names (the subject, how it moves, its size and colours), and tune what differs.';
  const reader = 'someone would who does not have the request and is not told which row is new', points = 'specks, a grey lump, a muddy fade or a glow in bands, a frame that jumps, the subject cut by an edge, a frame where it is a stick or a sliver, pieces that blur into one another, bits left hanging, frames that barely change';
  const words = 'the three words that person would call your row', asked = 'everything it names is there, as many, in the colours and in the order it gives, and nothing it did not name is drawn where the game\'s own art goes (a ground, a base, a backdrop)';
  // Where a draft's line carries the note of several small things, `next` does not say it again.
  const note = apart && !(seen && lined && seen.count < DRAFTS) ? ` ${apartNote(apart, call, seen?.earlier > 0)}` : '';
  const rows = `The rows under yours are what it is held to for size, weight and finish, whatever they show: ${call === 'cli' ? '--beside <name>,<name>:<animation> puts others of its kind there (pixelbolt presets --find <word> lists them)' : 'pixel_compile with "preset": "<name>" gives another of its kind as a revision to put in "beside" (pixel_help with topic "presets" and find lists them)'}.`;
  if (seen && seen.count >= DRAFTS) return `Draft ${seen.count} of ${seen.name} looked at beside others. Read the image as ${reader}${closer ? `, and look at ${closer.what} enlarged (${closer.command})${closer.asks ? `: ${closer.asks}` : '.'}` : '.'} Where your row is the weakest here, or has a part that person would point at first (${points}), write that part down and fix it in the next draft, looked at this way again. Where it has none and ${words} are the request's subject, read the request once more beside the frames: ${asked}. Then this one is ready to deliver, with the sentence and the three words written of each draft; a spell, an attack or an explosion is also shown staged, in a second file: a caster, a target and lit ground (${call === 'cli' ? 'pixelbolt help craft Effects' : 'pixel_help with topic "craft" and name "Effects"'}).${note} ${rows}`;
  // In full at an animation's first look. After it, a sentence of what `weak` does not say: where that holds the
  // draft's line (lined), how the image is read and where the next draft goes.
  if (seen?.earlier) return lined ? `As at its first look, read the image as ${reader}; draft ${seen.count + 1} goes in files of its own.`
    : `As at its first look: read the image as ${reader}, write down the weakest part of your row in one sentence and ${words}${closer ? `, look at that part enlarged (${closer.command} shows ${closer.what}; give it the frames the part is in)` : ''}, and fix that part in draft ${seen.count + 1}, in files of its own.${note}`;
  return `Read the image as ${reader}: shapes that read at this size, beats, colour and finish. Then write down${seen ? ', to hand over with it,' : ''} one sentence, "The weakest part of my row is ..." (the part that person would point at first: ${points}), and ${words}: where those are not the request's subject, the drafts that follow change the drawing until they are${closer ? `. Look at the weakest part enlarged (${closer.command} shows ${closer.what}; give it the frames the part is in)` : ''}. ${seen ? `Draft ${seen.count + 1}` : 'The next draft'}, in files of its own, fixes that part or replaces it with a piece of a shipped effect, and is looked at this way again${seen ? `. The one delivered, from the ${DRAFTS_ORDINAL} on${seen.isNew ? '' : ' (the second of a shipped preset changed for a request it covers)'}, is` : ': eight drafts or more of an animation no preset covers (the shipped effects each took more) before one is delivered, and the one delivered is'} not the weakest row here, or has no part left that such a person would point at, and it shows the request: ${asked}.${note} ${rows}`;
}
const stripLook = ({ options: { maxCells, scale }, first, line, own, length, ground }) => `${first === undefined ? `Each row is up to ${maxCells} frames of what it plays, evenly spaced, every row at scale ${scale}.` : `The first is ${first === length ? `every frame it plays (${length})` : `${first} of the ${length} frames it plays, evenly spaced`}, ${first > line ? `${line} to a line` : 'in one line'}; each of the others is one row of up to ${maxCells} of its frames, evenly spaced; ${own ? `the first at scale ${own} and the others at scale ${scale}: its canvas is smaller than theirs, so it is drawn larger here for its pixels to show (its cells no larger than theirs), one of its pixels ${own % scale ? (own / scale).toFixed(1) : own / scale} times as large as one of theirs; where it is used and judged it is at their scale, that much smaller than it looks here` : `all at scale ${scale}`}.`}${ground ? ' They are on a dark ground, where most effects are seen and a dark one must still show; background gives another.' : ''} draws: the pixels its fullest frame draws; fills: that frame as a share of its canvas; thickest: the side in pixels of the largest square it fills; holds: that side in half of its frames or more; loose: the share of all it draws that is bits of ${LOOSE_PIECE} pixels or fewer${ground ? `; stands: how far its strongest colours are from the ground's, of 255; shows: the most of its canvas that is ${FAINT} or more from it in one frame` : ''}.`;

// Renders a recipe and runs one of the four inspection modes (walks, poseSheet, motion, or contact sheet),
// with optional beside stacking, reference comparison, diagnostics briefing and palette usage report.
export function inspectAction(recipe, { layers, walks = false, poseSheet, motion, inspection = {}, metadata, reference, beside = [], palette = false, full = false, call = 'mcp', label, besideLook, looks, shipped, closeLook, formatBesideName, formatBesideError } = {}, pixelFaults) {
  const layerOptions = layers === undefined ? {} : { layers };
  const owners = walks || inspection.view === 'parts' || Boolean(motion) || palette === true;
  const project = renderProject(recipe, { ...layerOptions, ...(inspection.diagnostics && { widths: true, jitter: true }), ...(owners && { owners: true }) }, pixelFaults?.cellOrigins(recipe));
  const comparison = reference === undefined || motion?.track?.chain !== undefined ? null : compareProjects(renderProject(reference, layerOptions), project);
  let share = beside.length ? { sheets: Math.min(9, beside.length + 1) } : undefined;
  // native gives the first recipe's own cells at 1x beside the stacked image; a grid is one recipe's pixels as text.
  if (beside.length && inspection.grid) {
    refuse(call, 'beside', call === 'cli' ? '--beside draws several recipes in one image, and --grid writes one recipe\'s pixels as text: run inspect --grid on that recipe without --beside' : 'beside draws several recipes in one image, and grid writes one recipe\'s pixels as text: inspect that recipe with grid and no beside');
  }
  const peers = beside.map(item => { const other = renderProject(item.recipe, layerOptions); return { item, other, asked: besideInspection(item, other, inspection, project) }; });
  const rows = beside.length && !walks && poseSheet === undefined && !motion ? besideStrip([project, ...peers.map(peer => peer.other)], [inspection, ...peers.map(peer => peer.asked)]) : null;
  if (rows) share = { ...share, row: rows.options.maxCells };
  // What a recipe beside others shows: its row of the comparison (the first its frames, in lines as wide as a row),
  // or what it plays (wholes).
  const shown = (candidate, asked, index) => rows ? { ...asked, animation: rows.plays[index], ...rows.options, ...(index === 0 && rows.first !== undefined && { maxCells: rows.first }), ...(index === 0 && rows.own && { scale: rows.own }), ...(rows.ground && { background: hex(rows.ground) }) } : wholes(candidate, asked);
  let view;
  if (walks) view = inspectWalks(project, inspection, metadata, recipe);
  else if (poseSheet !== undefined) view = inspectPoseSheet(project, poseSheet, inspection);
  else if (motion) view = inspectMotion(project, { ...motion, metadata }, recipe, reference);
  else { const lead = rows?.line ? { ...share, row: rows.line } : share; view = inspectProject(project, beside.length ? shown(project, inspection, 0) : inspection, pixelFaults ? { ...lead, pixelFaults: pixelFaults.pixelFaults } : lead); }
  const playback = view.playback;
  if (playback) { const { playback: _, ...report } = view; view = report; }
  let drawn = view, look;
  if (beside.length) {
    const others = [];
    for (const [index, { item, other, asked }] of peers.entries()) {
      let peer;
      try { peer = inspectProject(other, shown(other, asked, index + 1), share); } catch (error) { throw formatBesideError ? formatBesideError(item, other, error) : error; }
      others.push({ ...peer, name: formatBesideName ? formatBesideName(item, other) : (item.name ?? other.name) });
    }
    drawn = stackViews([{ ...view, name: label ?? project.name }, ...others]);
    if (rows) {
      const bodies = drawn.stack.map((row, index) => rowBody(index ? peers[index - 1].other : project, rows.plays[index], rows.ground));
      const stack = drawn.stack.map((row, index) => ({ ...row, ...bodies[index].row })), edges = stripEdges(stack[0].name, rowCut(project, rows.plays[0]));
      // Which draft of its animation this is, where the interface keeps count (`looks`), and what this look adds to it.
      const share = shippedShare(project, rows.plays[0], shipped), known = share === 'all';
      const seen = Array.isArray(looks) && wholeAnimations(project).length === 1 && !known ? draftsSeen(project, rows.plays[0], looks, project.name, share === 'none') : undefined, measured = stripWeak(stack, call, bodies[0]);
      const close = seen && closeLook ? closeFrames(project, rows.plays[0], seen.count) : undefined, closer = close && { what: close.what, command: closeLook(close), asks: close.asks };
      // Said of a drawing that is nobody's but the draft's own: a shipped preset cut to a smaller canvas or changed in
      // part is not told that its shards have nothing to belong to.
      const apart = share === 'none' || seen?.isNew ? apartOf(bodies[0]) : undefined, weak = draftWeak(measured, stack[0].name, seen, call, closer, apart);
      if (seen) look = { name: seen.name, key: seen.key, drafts: seen.drafts };
      drawn = { ...drawn, stack, ...(weak && { weak }), next: stripNext(call, seen, measured || seen?.count >= DRAFTS ? closer : undefined, known, !measured, apart), ...(edges && { edges }), look: stripLook(rows) };
    }
  } else if (layers === undefined && !walks && poseSheet === undefined && !motion) {
    // Alone, an effect is told what it lacks whatever it would be put beside.
    const weak = effectWeak(project, call, besideLook);
    if (weak) drawn = { ...drawn, weak };
    // And how it is worked on, where the look is a plain one: not a region, a grid, chosen frames or a comparison.
    const next = !inspection.grid && !palette && reference === undefined && ['frames', 'stack', 'region', 'under'].every(key => inspection[key] === undefined) && shippedShare(project, effectPlays(project), shipped) !== 'all' ? effectNext(project, besideLook) : undefined;
    if (next) drawn = { ...drawn, next };
  }
  if (drawn.diagnostics && !full) drawn.diagnostics = briefDiagnostics(drawn.diagnostics);
  if (view.guides && view.sheet.scale > 1 && !drawn.diagnostics?.findings.some(f => f.code === 'mixed-size')) {
    project.warnings.push(overlayWarning);
  }
  return { project, view, drawn, comparison, ...(playback && { playback }), ...(look && { look }), ...(palette === true && { palette: paletteUse(project) }) };
}

// Resolve the optional starting point before applying export overrides. A base identifies the
// exact compiled recipe before any patch. An embedded recipe never resolves file references.
export async function prepareRender(document, { preset, size, frames, recolor, png, changes, base, call = 'mcp' } = {}) {
  const summary = {};
  if (size !== undefined && preset === undefined) refuse(call, 'size', 'size needs a preset. Use scale to enlarge an existing recipe.');
  for (const [key, value] of Object.entries({ frames, recolor })) {
    if (value !== undefined && preset === undefined) refuse(call, key, `${optionName(call, key)} needs ${optionName(call, 'preset')} on a render`);
  }
  if (preset !== undefined) {
    const compiled = compileAction(document, { preset, size, frames, recolor, call });
    document = compiled.recipe;
    summary.preset = preset;
    if (compiled.kept && Object.keys(compiled.kept).length) summary.kept = compiled.kept;
    if (compiled.recolored) summary.recolored = compiled.recolored;
    if (compiled.warnings.length) summary.warnings = compiled.warnings;
  } else if (png !== undefined) {
    const packed = await readEmbeddedRecipe(png);
    if (!packed) refuse(call, 'fromPng', 'No embedded recipe. Use a PNG exported with embedRecipe or import its pixels.');
    if (packed.kind !== 'project') refuse(call, 'fromPng', 'Expected an embedded sprite recipe. Recover this source with import --embedded first.');
    document = packed.recipe;
    summary.recovered = packed.version;
  }
  const id = revisionIdFromText(JSON.stringify(document));
  if (base !== undefined && base !== id) {
    const destination = call === 'cli' ? '--out for the output folder' : 'saveAs for paths, e.g. {"sheet":"art/hero.png","gif":"art/hero.gif"}';
    refuse(call, 'base', `Stale recipe. The input fingerprint is ${id}. Review the source before retrying. Use base only for a known 12-hex revision and ${destination}.`);
  }
  if (changes !== undefined) {
    const patched = patchRecipe(document, changes);
    document = patched.recipe;
    summary.edits = patched.edits.slice(0, 8);
    if (patched.edits.length > 8) summary.omitted = patched.edits.length - 8;
  }
  return { recipe: document, sourcePng: png, change: { base: id, ...summary } };
}

// Check the encoded sheet before either transport starts publishing. A recovered
// PNG can also be an individual frame, a preview or a large image that the
// bounded still decoder cannot compare. The recipe remains authoritative.
function inspectPlayback(gif, project) {
  // Inspect our encoder's blocks. Compressed pixels contain arbitrary bytes,
  // so follow each size field instead of searching for control markers.
  const bytes = Buffer.from(gif.data.buffer, gif.data.byteOffset, gif.data.byteLength);
  const requirePart = ok => {
    if (!ok) throw new PixelError('gif', 'Encoded GIF playback failed verification. No files were written.');
  };
  const palette = flags => flags & 128 ? 3 * (2 << (flags & 7)) : 0;
  requirePart(bytes.length >= 14 && bytes.toString('ascii', 0, 6) === 'GIF89a' &&
    bytes.readUInt16LE(6) === gif.width && bytes.readUInt16LE(8) === gif.height);
  let i = 13 + palette(bytes[10]), loop = false, count = 0, duration = 0, exact = true;
  const sequence = project.animations[gif.animation].frames;
  if (bytes[i] === 0x21 && bytes[i + 1] === 0xff) {
    requirePart(i + 19 <= bytes.length && bytes[i + 2] === 11 && bytes.toString('ascii', i + 3, i + 14) === 'NETSCAPE2.0' &&
      bytes[i + 14] === 3 && bytes[i + 15] === 1 && bytes.readUInt16LE(i + 16) === 0 && bytes[i + 18] === 0);
    loop = true;
    i += 19;
  }
  while (i < bytes.length && bytes[i] !== 0x3b) {
    requirePart(i + 19 <= bytes.length && bytes[i] === 0x21 && bytes[i + 1] === 0xf9 &&
      bytes[i + 2] === 4 && bytes[i + 7] === 0 && bytes[i + 8] === 0x2c && count < sequence.length);
    const delay = bytes.readUInt16LE(i + 4) * 10;
    if (delay !== project.frames[sequence[count]].duration) exact = false;
    duration += delay;
    count++;
    i += 19 + palette(bytes[i + 17]);
    while (i < bytes.length && bytes[i]) i += bytes[i] + 1;
    requirePart(bytes[i++] === 0);
  }
  requirePart(i === bytes.length - 1 && bytes[i] === 0x3b && loop === gif.loop && count === sequence.length &&
    count === gif.frames && duration === gif.duration);
  return exact;
}

export async function checkEditableExport(bundle, recipe, gifs, sourcePng) {
  const sheet = bundle.files.get(bundle.project.name + '.png');
  const embedded = await readEmbeddedRecipe(sheet);
  if (embedded?.kind !== 'project' || JSON.stringify(embedded.recipe) !== JSON.stringify(recipe)) {
    throw new PixelError('embedRecipe', 'Exported sheet did not recover its recipe. No files were written.');
  }
  const check = { recipeReopened: true };
  if (sourcePng) {
    const source = (await readEmbeddedRecipe(sourcePng))?.recipe;
    if (Array.isArray(source?.frames) && source.frames.length === recipe.frames?.length) {
      const edited = [];
      for (const [index, frame] of source.frames.entries()) {
        const current = recipe.frames[index];
        if (frame.duration !== current.duration) {
          edited.push({ frame: current.name, before: frame.duration, after: current.duration });
          frame.duration = current.duration;
        }
      }
      if (edited.length && JSON.stringify(source) === JSON.stringify(recipe)) {
        check.onlyDurationsChanged = true;
        check.changedFrames = edited.slice(0, 8);
        if (edited.length > 8) check.omittedFrames = edited.length - 8;
      }
    }
    try {
      const before = decodePNG(sourcePng), after = decodePNG(sheet);
      check.samePixels = before.width === after.width && before.height === after.height &&
        Buffer.from(before.data).equals(Buffer.from(after.data));
    } catch (error) {
      if (!(error instanceof PixelError)) throw error;
      check.samePixels = null;
      check.pixelCheck = 'Input or output falls outside the PNG decoder limits.';
    }
  }
  if (gifs.length) {
    const timing = gifs.map(gif => inspectPlayback(gif, bundle.project));
    check.gifPlaybackChecked = true;
    check.gifMatchesFrameDurations = timing.every(Boolean);
    check.playback = gifs.slice(0, 8).map(({ animation, frames, duration, loop }) => ({ animation, frames, duration, loop }));
    if (gifs.length > 8) check.omitted = gifs.length - 8;
  }
  return check;
}

// Prepares an export bundle, optional normal pass, optional GIFs (checking the 64 MP per-render GIF budget
// before encoding any), optional contact-sheet view, delivery check and what an effect lacks alone (`weak`) — all in
// memory before writing files.
export async function renderAction(givenRecipe, { scale, columns, name, normal: normalDocument, plain, stableRims, motionTrack, paper2d, emissive, animation, gif, gifScalePath, expect: rawExpect, call = 'mcp', besideLook, looks, shipped, checkStillsAnimation = false, previewView = false, reportGrid = false } = {}) {
  // name: the export's own files under another name than the recipe's, so the sheet is <name>.png and its atlas says
  // so. Frames and animations keep their names: a game plays them by those, whatever the sheet's file is called.
  if (stableRims !== undefined && isObject(givenRecipe)) givenRecipe = { ...givenRecipe, stableRims };
  const sourceRecipe = name !== undefined && isObject(givenRecipe) ? { ...givenRecipe, name: portableName(name, optionName(call, 'name')) } : givenRecipe;
  const expect = rawExpect === undefined ? undefined : readExpect(rawExpect, sourceRecipe);
  if (columns !== undefined && sourceRecipe?.sheet?.trim === true) {
    refuse(call, 'columns', `${optionName(call, 'columns')} lays the sheet out as a grid, and this recipe's sheet.trim packs each frame by its visible bounds, which ignores columns; ${call === 'cli' ? 'set sheet.trim to false in the input recipe' : 'pixel_patch {"set": "sheet.trim", "value": false}'} first`);
  }
  const recipeScale = Number.isInteger(sourceRecipe?.sheet?.scale) ? sourceRecipe.sheet.scale : 1;
  const forExport = { ...(scale !== undefined && { scale }), ...(columns !== undefined && { columns: Math.min(columns, 256) }) };
  // Only a sheet that is an object or missing takes export overrides; any other is left for the renderer to refuse.
  const recipe = Object.keys(forExport).length && isObject(sourceRecipe) && (sourceRecipe.sheet === undefined || isObject(sourceRecipe.sheet))
    ? { ...sourceRecipe, sheet: { ...sourceRecipe.sheet, ...forExport } }
    : sourceRecipe;
  const normal = normalDocument === undefined ? undefined : normalDocument?.format === 'pixelforge-normals' ? COMPILERS['pixelforge-normals'](normalDocument).recipe : normalDocument;
  const measurements = reportGrid ? await import('./pixel-faults.js') : undefined;
  const bundle = await createBundle(recipe, { normal, plain, motionTrack, paper2d, emissive, origins: measurements?.cellOrigins(recipe) }).catch(error => { throw columns === undefined ? error : columnsOfCall(error, optionName(call, 'columns')); });
  if (checkStillsAnimation && animation !== undefined && bundle.still) throw new PixelError('animation', stillsHaveNoAnimation('choose', bundle.project.stillTiles));
  // The rows asked for show in the preview too, where they fit across it: this call's, or a set of stills' own (a crop to a row).
  const across = columns ?? (bundle.still ? recipe.sheet?.columns : undefined);
  const view = previewView ? inspectProject(bundle.project, { ...(animation !== undefined && { animation }), maxCells: 256,
    ...(across !== undefined && across <= 256 && across * (bundle.project.width + 8) <= 1024 && { columns: across }) }, { compact: previewView === 'brief' }) : null;
  if (columns !== undefined && columns > bundle.project.frames.length) {
    const count = bundle.project.frames.length;
    refuse(call, 'columns', call === 'cli'
      ? `--columns expects a whole number from 1 to the frame count, ${count}: --columns ${count} is a one-row strip`
      : `expected a whole number from 1 to the frame count, ${count}: columns ${count} is a one-row strip`);
  }
  const wantsGif = gif !== undefined;
  if (wantsGif && (gif === null || typeof gif !== 'object' || Array.isArray(gif))) throw new PixelError('gif', 'expected an object such as {} or { "scale": 8 }');
  if (wantsGif && bundle.still) bundle.project.warnings.push(bundle.project.stillTiles ? 'gif: none written; ' + stillsHaveNoAnimation('make a GIF of', true) : STILLS_GIF_NOTE);
  if (wantsGif && !bundle.still) {
    const played = Object.values(bundle.project.animations).reduce((sum, item) => sum + item.frames.length, 0) * bundle.project.width * bundle.project.height;
    if (gif.scale === undefined) gif = { ...gif, scale: displayScale(bundle.project, played / (bundle.project.width * bundle.project.height)) };
    const at = gif.scale;
    if (Number.isInteger(at) && at >= 1 && at <= 16 && played * at * at > RENDER_GIF_PIXELS) {
      const fits = largestScale(played, RENDER_GIF_PIXELS, at);
      const pathKey = call === 'cli' ? (gifScalePath ?? (gif.scale === undefined ? '--gif' : '--gif-scale')) : 'gif';
      const hint = fits ? `${call === 'cli' ? '--gif-scale' : 'gif.scale'} ${fits} is the largest that fits` : 'shorten the animations';
      throw new PixelError(pathKey, `the GIFs of every animation at scale ${at} pass the 67,108,864 pixels one render's GIFs hold; ${hint}`);
    }
  }
  const gifs = wantsGif && !bundle.still ? Object.keys(bundle.project.animations).map(name => animationGIF(bundle.project, name, gif)) : [];
  const gifNotes = gifs.flatMap(item => item.notes.map(text => `${item.animation}: ${text}`)).slice(0, 16);
  const gridFaults = measurements?.gridFaults;
  // Of an animation whose drafts have been looked at beside others, whether this one was and how many were: by the
  // name the recipe came with, which the looks went by, whatever this export is called. A render checked against
  // what was asked for is a delivery, and an early one is a problem of that check (earlyProblem); any other says
  // it in `weak` (renderWeak).
  // A shipped preset's drawing, in whatever colours, is no draft, and is not sent to the look a built animation is.
  const plays = effectPlays(bundle.project), share = shippedShare(bundle.project, plays, shipped), known = share === 'all';
  const seen = Array.isArray(looks) && plays !== undefined && !known && typeof givenRecipe?.name === 'string' ? draftsSeen(bundle.project, plays, looks, givenRecipe.name, share === 'none') : undefined;
  const early = expect ? earlyProblem(seen, besideLook) : undefined;
  const check = checkDelivery(bundle.project, { recipe, gridFaults, gifs: (call === 'mcp' || wantsGif) && !bundle.still ? gifs : undefined, expect, animation, call, scale, recipeScale, early, handover: handover(seen),
    getRevision: () => revisionIdFromText(JSON.stringify(recipe)) });
  // What an effect lacks alone, said where every recipe passes on its way out, whether or not it was ever looked at.
  const weak = renderWeak(effectWeak(bundle.project, call, besideLook), early ? undefined : seen, besideLook), next = known || seen?.earlier ? undefined : effectNext(bundle.project, besideLook);
  return { recipe, bundle, view, gifs, gifNotes, check, ...(weak && { weak }), ...(next && { next }) };
}

const overlayWarning = 'mixed-size: review marks use screen pixels over the enlarged artwork.';

// Renders one frame and enlarged review image of a resolved scene document.
export function sceneViewAction(document, { time = 0, lit = true, density = false, view = 'color', scale, guides, sourceWarnings } = {}) {
  const scene = prepareScene(document, { sourceWarnings });
  const frame = renderScene(scene, { time, lit, density, depth: view === 'depth' });
  const resolvedScale = scale ?? Math.max(1, Math.min(8, Math.floor(768 / Math.max(frame.width, frame.height))));
  const image = sceneImage(frame, { mode: view, scale: resolvedScale, ...(guides !== undefined && { guides }) });
  if (image.mixedSize && !frame.warnings.some(note => note.startsWith('mixed-size:'))) frame.warnings.push(overlayWarning);
  const summary = {
    name: document.name,
    width: frame.width,
    height: frame.height,
    duration: scene.duration,
    time,
    scale: resolvedScale,
    colors: sceneColors(frame.data),
    placements: frame.placements.length,
    ...(frame.depth && { depth: frame.depth }),
    ...(frame.lights && { lights: frame.lights }),
    ...(frame.shadows && { shadows: frame.shadows }),
    ...(frame.camera && { camera: frame.camera }),
    ...(frame.haze && { haze: frame.haze }),
    warnings: frame.warnings
  };
  return { scene, frame, scale: resolvedScale, image, summary };
}

// Imports a PNG buffer as an ordinary recipe or (with cutout) an editable pose source + compiled recipe.
export function importAction(bytes, { name, file, atlas, frame, padding, frames, cutout, pixelize, colors, pitch, align, names, framePath = 'frame' } = {}) {
  const readPNG = cutout === undefined ? importPNG : importCutoutPNG;
  const resolvedName = name ?? (file ? nameFromFile(file) : undefined);
  return readPNG(bytes, {
    ...(resolvedName !== undefined && { name: resolvedName }),
    ...(atlas !== undefined && { atlas }),
    ...(frame !== undefined && { frame: readSize(frame, framePath) }),
    ...(padding !== undefined && { padding }),
    ...(frames !== undefined && { frames }),
    ...(pixelize !== undefined && { pixelize }),
    ...(colors !== undefined && { colors }),
    ...(pitch !== undefined && { pitch }),
    ...(align !== undefined && { align }),
    ...(names !== undefined && { names }),
    ...(cutout !== undefined && { cutout })
  });
}

// Builds a numbered-PNG video frame sequence for a recipe, source format or scene.
export function sequenceAction(document, settings, { stream = false, budget, command, animationPath, sourceWarnings, measurements, plan, motionTrack } = {}) {
  const format = document?.format;
  if (motionTrack !== undefined && format && format !== 'pixelforge-poses')
    throw new PixelError('motionTrack','choose a pose source or recipe for an explicit track');
  if (format === 'pixelforge-bodies') return createBodiesSequence(document, settings, { ...(stream && { stream }), ...(budget !== undefined && { budget }), ...(command !== undefined && { command }) });
  if (format === 'pixelforge-powder') return createPowderSequence(document, settings, { ...(stream && { stream }), ...(budget !== undefined && { budget }), ...(command !== undefined && { command }) });
  if (format === 'pixelforge-scene') return createSceneSequence(prepareScene(document, { sourceWarnings }), document.name, settings, plan);
  if (motionTrack !== undefined || format === 'pixelforge-poses' && settings.events) {
    const { recipe, metadata } = format ? COMPILERS[format](document) : { recipe: document };
    const project = renderProject(recipe, {}, measurements?.cellOrigins(recipe));
    const animation = settings.animation ?? motionTrack?.animation ?? Object.keys(project.animations)[0];
    if (motionTrack !== undefined) {
      if (!isObject(motionTrack)) throw new PixelError('motionTrack','expected track settings');
      const track = clipTrack(project,{animation,...motionTrack,...(metadata && !motionTrack.contacts && {metadata})});
      return createSequence(project,{...settings,animation,events:true},measurements?.pitchNote,track);
    }
    const track = metadata.animations?.[animation]?.entries?.every(e => Array.isArray(e.contacts))
      ? clipTrack(project, { metadata, animation }) : undefined;
    return createSequence(project,settings,measurements?.pitchNote,track);
  }
  const compiled = format === 'pixelforge-fx'
    ? compilePreset(document, { animation: settings.animation, ...(animationPath && { animationPath }) }).recipe
    : Object.hasOwn(COMPILERS, format ?? '') ? COMPILERS[format](document).recipe : document;
  return createSequence(renderProject(compiled, {}, measurements?.cellOrigins(compiled)), settings, measurements?.pitchNote);
}
