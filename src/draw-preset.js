// Native preset stamps for the drawing API. Select one clip through the usual compiler,
// retaining playback order and contact metadata. A prepared drawing skill can supply a saved
// native clip. Both paths use the same validation, pose reduction and runtime clock.
// On request fit one native timeline to a common grid, including its landmarks.
// Mirror only selected frames, including their runtime pivots, marker offsets
// and measured horizontal travel. Never modify the original data.
// Keep the animation choices useful from JavaScript and the drawing command.
// Omit only declared backgrounds on request. Never turn a foreground colour
// transparent. Check the result after choosing poses. Preserve the source
// object when there is no backdrop so the installer can reuse native data.
// For effect themes save the recipe before recolouring or rendering.
// Retain source palette ownership, compiler warnings and selected effect.
// Build the search listing while the source's complete project is in memory.
import { fail, isObject } from './raster.js';
import { boolean, fields, integer } from './source-fields.js';
import { frameAt } from './runtime.js';

// Only use measured steps. The sidecar fitter checks against the final rendered points, rejects
// conflicting feet and compares drift against constant speed. Thinning drops contacts with the poses.
async function travelOf(project, metadata, key) {
  const clip = project.animations[key], motion = metadata?.animations?.[key];
  if (metadata?.format !== 'pixelforge-pose-metadata' || !clip.loop || !motion?.speed ||
    motion.entries?.length !== clip.frames.length || !motion.entries.every(e => Array.isArray(e.contacts))) return;
  const { clipTrack } = await import('./clip-track.js');
  const { travel } = clipTrack(project, { animation: key, metadata, travel: true });
  if (!travel) return;
  const x = [0];
  for (const step of travel.steps) x.push(x.at(-1) + travel.direction * step / travel.unitsPerPixel);
  return x;
}

// Body backgrounds sit under the simulation. Powder can inherit an opaque
// backdrop from its starter table. In recipes an artist can paint the sky in
// several colours. Hide only whole, explicitly named background layers.
function withoutBackdrop(source) {
  if (source?.format === 'pixelforge-bodies' && isObject(source.effects)) {
    if (!Object.values(source.effects).some(e => isObject(e) && Object.hasOwn(e, 'background'))) return source;
    const effects = Object.entries(source.effects).map(([name, effect]) => {
      if (!isObject(effect)) return [name, effect];
      const { background, ...rest } = effect;
      return [name, rest];
    });
    return { ...source, effects: Object.fromEntries(effects) };
  }
  if (source?.format === 'pixelforge-powder' && source.background !== 'transparent') {
    return { ...source, background: 'transparent' };
  }
  if (source?.format === undefined && Array.isArray(source?.frames)) {
    const backdrop = layer => /^(background|sky|backdrop)$/i.test(layer?.name);
    if ((source.background ?? 'transparent') === 'transparent' &&
      !source.frames.some(f => Array.isArray(f?.layers) && f.layers.some(backdrop))) return source;
    const frames = source.frames.map(frame => {
      if (!Array.isArray(frame?.layers)) return frame;
      const layers = frame.layers.map(layer => backdrop(layer)
        ? { ...layer, visible: false } : layer);
      return { ...frame, layers };
    });
    return { ...source, background: 'transparent', frames };
  }
  return source;
}

function hasClearPixel({ data }) {
  for (let i = 3; i < data.length; i += 4) if (data[i] === 0) return true;
  return false;
}

async function sourceOf(name) {
  const { findPreset, loadPreset, presetPart, effectSource } = await import('./presets.js');
  const { name: whole, effect } = presetPart(name), entry = await findPreset(whole);
  const { source } = await loadPreset(entry);
  return effect === undefined ? source : effectSource(entry, source, effect, 'preset');
}

async function compile(name, { animation, frames, keyframes, size, recolor, transparent }, prepared) {
  const { compileAction } = await import('./actions.js');
  const document = prepared ? prepared.source : await sourceOf(name);
  if (keyframes !== undefined && document.format === 'pixelforge-autotile') {
    fail('keyframes', 'expected an animation. The frames of a tile set are its tiles');
  }
  const result = compileAction(transparent ? withoutBackdrop(document) : document, {
    preset: name, frames, size, recolor, animation: animation === undefined ? undefined : [animation],
    // Run the ordinary palette, selection, rendering and warning paths. Only
    // the initial simulation is supplied by an installed effect snapshot.
    compiler: prepared && (() => prepared)
  });
  return nativeClip(name, result, keyframes);
}

async function nativeClip(name, { project, warnings, projectWarnings, metadata }, keyframes) {
  const { width, height, animations } = project, keys = Object.keys(animations);
  if (!keys.length) fail('animation', 'expected a preset with at least one animation');
  if (keys.length > 1) fail('animation', `choose one animation of ${name} from ${keys.join(', ')}`);
  const key = keys[0], clip = animations[key];
  const images = project.frames.map(({ name, data, duration, anchor, points }) => ({
    name, width, height, data, duration, ...(anchor && { anchor }), ...(points && { points })
  }));
  const poses = clip.frames.map(index => images[index]);
  return {
    width, height, animation: key, frames: poses, loop: clip.loop,
    travel: keyframes < poses.length ? undefined : await travelOf(project, metadata, key),
    notes: [...warnings, ...projectWarnings]
  };
}

// Match the canvas player. The left edge of pixel x moves to the right
// edge of pixel width - 1 - x, so world coordinates reflect about width / 2.
// Mirror each shared pose once, including any repeated holds.
function mirrored(poses, width) {
  const seen = new Map(), reflect = ([x, y]) => [width - x, y];
  return poses.map(pose => {
    if (seen.has(pose)) return seen.get(pose);
    const next = { ...pose, data: new Uint8ClampedArray(pose.data) };
    const pixels = new Uint32Array(next.data.buffer);
    for (let i = 0; i < pixels.length; i += width) pixels.subarray(i, i + width).reverse();
    if (pose.anchor) next.anchor = reflect(pose.anchor);
    if (pose.points) next.points = Object.fromEntries(Object.entries(pose.points).map(([name, p]) => [name, reflect(p)]));
    seen.set(pose, next);
    return next;
  });
}

// Read a single clip in playback order, retaining its native pixels and clock. Use the same
// resolver, compiler and playback rules as the CLI and game runtime, without writing a sheet.
export async function readPreset(name, options = {}, load) {
  fields(options, ['animation', 'frames', 'keyframes', 'size', 'fit', 'recolor', 'transparent', 'flipX'], 'preset');
  const { animation, frames, keyframes, size, fit, recolor, transparent, flipX } = options;
  if (fit !== undefined && size !== undefined) fail('fit', 'choose fit or size');
  const fitter = fit === undefined ? null : await import('./draw-fit.js');
  const target = fitter && await fitter.fitSize(fit);
  if (flipX !== undefined) boolean(flipX, 'flipX');
  if (transparent !== undefined) boolean(transparent, 'transparent');
  if (keyframes !== undefined) {
    integer(keyframes, 'keyframes', 1, 256);
    if (frames !== undefined) fail('keyframes', 'choose frames or keyframes');
  }
  if (animation !== undefined && (typeof animation !== 'string' || !animation)) fail('animation', 'expected one animation name');
  const saved = load && typeof name === 'string' && frames === undefined && size === undefined
    ? await load(name, animation, { transparent, recolor }) : undefined;
  const { animation: key, frames: poses, loop, travel: motion, notes } =
    saved?.frames ? saved : await compile(name, { animation, frames, keyframes, size, recolor, transparent }, saved);
  const duration = poses.reduce((t, f) => t + f.duration, 0);
  const shorten = keyframes !== undefined && keyframes < poses.length;
  const chosen = shorten ? (await import('./draw-poses.js')).keyPoses(poses, keyframes, loop) : poses;
  if (transparent && !chosen.every(hasClearPixel)) {
    fail('transparent', 'a frame still fills the canvas after removing declared backgrounds');
  }
  const path = shorten ? undefined : motion;
  const fitted = fitter ? fitter.fitClip(chosen, path, target) : { frames: chosen, travel: path };
  const { width, height } = fitted.frames[0];
  if (transparent && fitted.frames !== chosen && !fitted.frames.every(hasClearPixel)) {
    fail('fit', 'a smaller frame has no clear pixel. Try a larger canvas');
  }
  const ordered = flipX ? mirrored(fitted.frames, width) : fitted.frames;
  const timing = { ms: ordered.map(image => image.duration), loop };
  const travel = flipX ? fitted.travel?.map(x => x ? -x : 0) : fitted.travel;
  const atlas = { frames: ordered, animations: { [key]: { loop, duration, frames: ordered.map((_, i) => i) } } };
  return {
    width, height, animation: key, duration, timing, frames: ordered, ...(travel && { travel }),
    frameAt(ms) {
      if (!Number.isFinite(ms)) fail('time', 'expected milliseconds');
      return ordered[frameAt(atlas, key, ms)];
    },
    notes
  };
}

// Prepare one source at a time. Multi-clip sources go through the same named selection
// as a direct call, including its warnings and foot contacts. Skip tiles and scenes.
export async function* nativePresets(catalog = []) {
  const { presetEntries, loadPreset, projectFacts, compilePreset } = await import('./presets.js');
  const { RECOLOR_FORMATS } = await import('./recolor-themes.js');
  const { compileAction } = await import('./actions.js');
  for (const entry of await presetEntries()) {
    if (entry.kind === 'autotile') continue;
    const { name } = entry, { source } = await loadPreset(entry);
    // A named effect can have different warnings, palette keys and drawing
    // operations from the whole family. Capture exactly what compileAction
    // would have received for that selection, before it keeps the final frames.
    const themed = RECOLOR_FORMATS.includes(source.format);
    function build(options) {
      if (!themed) return { result: compileAction(source, options) };
      const made = compilePreset(source, options);
      const result = compileAction(source, { ...options, compiler: () => made });
      return { result, effect: { source, recipe: made.recipe, warnings: made.warnings } };
    }
    const whole = build({ preset: name }), all = whole.result;
    catalog.push({ name, kind: entry.kind, ...projectFacts(entry, source, all.project) });
    const keys = Object.keys(all.project.animations), cutout = withoutBackdrop(source);
    for (const key of keys) {
      const options = keys.length === 1 ? { preset: name } : { preset: name, animation: [key] };
      const { result, effect } = keys.length === 1 ? whole : build(options);
      // A declared background can be part of a simulation. Use the ordinary
      // compiler for the second version, never a colour key on finished art.
      const clear = cutout === source ? undefined : await nativeClip(name, compileAction(cutout, options));
      yield [name, await nativeClip(name, result), clear, effect];
    }
  }
}
