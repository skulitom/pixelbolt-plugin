// Both launchers take a trusted script, shapes or one preset clip. Resolve
// paths from the caller. Keep script execution outside the server and MCP.
// --find reads the local catalog. Never load a caller's module on a search.
// The launcher also accepts projectile directions confirmed by that same catalog.
// Recolour effects and remove declared backgrounds at compilation. Reflect
// finished poses and their landmarks together, after any requested fit.
// The array form has the default writer's argument order. A single animation
// can take its clock and a stamp for each pose from the same preset. Resolve it
// once and keep one-shot playback unless a script asks for a different mode.
// Preserve the source clock unless explicitly overridden. Play the same frames
// and times in an atlas as in a single animation. Only scale the GIF.
// For a PNG without --preset, read a short list of brushes. Never import the output path,
// evaluate instructions or dispatch a method outside the list of shapes below.
// For function exports preserve the named helpers and print returned notes just once.
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { PixelError, fail, isObject, portableName } from './raster.js';
import { boolean, fields, integer } from './source-fields.js';

// Numeric arguments end at the next brush. Variable-length brushes already check
// their point counts. Reject extra coordinates for the fixed signatures here.
// Cap variable lists too so spreading a long line stays within the JS call stack.
const sizes = { box: [4, 5], oval: [3, 5], orb: [3, 4], eye: [2, 4], star: [3, 6], arc: [3, 6],
  dot: [2], line: [5], curve: [7], poly: [6] };
const numeric = s => /^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(s);

function glyph(file, w, [h, ...words]) {
  if (!numeric(w) || !numeric(h) || !words.length) fail('glyph', 'expected width, height and shapes. Use --help glyph');
  return [file, Number(w), Number(h), p => {
    let i = 0;
    while (i < words.length) {
      const shape = words[i++], ink = words[i++];
      if (!Object.hasOwn(sizes, shape)) fail('glyph', `unknown brush ${shape}. Use --help glyph`);
      const [min, max = 8192] = sizes[shape], args = [];
      while (i < words.length && numeric(words[i])) args.push(Number(words[i++]));
      if (!ink || args.length < min || args.length > max) fail(shape, 'check the ink and number of coordinates. Use --help glyph');
      if (ink === 'clear') p.cut(() => p[shape]('coal0', ...args));
      else p[shape](ink, ...args);
    }
  }];
}

// Keep the name and optional animation first. Reject repeated options and
// requests that would silently have no effect on the chosen file type.
function playback(words, ext, atlas) {
  const start = words.findIndex(word => word.startsWith('-'));
  const names = start < 0 ? words : words.slice(0, start);
  if (!names.length || names.length > 2 || names.some(word => !word)) {
    fail('preset', 'give a preset name and optionally an animation. Use --help preset');
  }
  const options = {};
  const amount = (s, key, max) => {
    if (!/^\d+$/.test(s)) fail(key, 'expected a whole number');
    return integer(Number(s), key, 1, max);
  };
  for (let i = names.length; i < words.length; i++) {
    const flag = words[i];
    const mode = ['--loop', '--once', '--ping-pong'].includes(flag);
    if (!mode && !['--keyframes', '--ms', '--scale', '--transparent', '--flip-x', '--recolor', '--fit'].includes(flag)) fail('preset', 'unknown option. Use --help preset');
    const key = mode ? 'playback' : flag.slice(2);
    if (Object.hasOwn(options, key)) fail(key, 'choose one value');
    if (key === 'transparent' || key === 'flip-x') options[key] = true;
    else if (key === 'fit') {
      const value = words[++i];
      if (!value || value.startsWith('--')) fail(key, 'expected a side limit or WxH');
      options.fit = /^\d+$/.test(value) ? Number(value) : value;
    } else if (key === 'recolor') {
      const value = words[++i];
      if (!value || value.startsWith('--')) fail(key, 'expected a theme or colour');
      options.recolor = value;
    } else if (key === 'scale') {
      if (!atlas && ext !== '.gif') fail(key, 'only the GIF can be enlarged');
      options.scale = amount(words[++i], key, 16);
    } else if (ext === '.png') fail(key, 'choose a GIF, APNG or atlas for playback');
    else if (mode) options.playback = flag;
    else if (key === 'keyframes') options.keyframes = amount(words[++i], key, 256);
    else {
      const times = (words[++i] ?? '').split(',', 257);
      if (times.length > 256) fail(key, 'expected at most 256 delays');
      options.ms = times.map(n => amount(n, key, 60000));
    }
  }
  const bounce = options.playback === '--ping-pong';
  const cap = options.keyframes ?? 256;
  // The return trip reuses only interior poses. Count them toward the same cap.
  const keyframes = ext === '.png' ? 1 : bounce ? Math.floor(cap / 2) + 1 : cap;
  return { ...options, keyframes, bounce, names };
}

function timeline(clip, { playback, bounce, ms }) {
  const frames = bounce ? [...clip.frames, ...clip.frames.slice(1, -1).reverse()] : clip.frames;
  const loop = playback === undefined ? clip.timing.loop : playback !== '--once';
  if (ms && ms.length > 1 && ms.length !== frames.length) fail('ms', 'give one delay or one per output frame (' + frames.length + ')');
  const times = ms?.length === 1 ? frames.map(() => ms[0]) : ms ?? frames.map(f => f.duration);
  return { frames, timing: { ms: times, loop } };
}

// Select one named preset clip, keeping the native pixel grid. A still takes a
// representative pose. An atlas keeps playback order and the compiler's landmarks.
async function fromPreset(api, file, words) {
  const ext = path.extname(file).toLowerCase(), atlas = file.endsWith('.atlas.json');
  if (!atlas && !['.gif', '.apng', '.png'].includes(ext)) fail('file', 'choose .png, .gif, .apng or .atlas.json');
  const name = atlas ? portableName(path.basename(file, '.atlas.json'), 'name') : null;
  const options = playback(words, ext, atlas);
  const { names: [preset, requested], keyframes, transparent, recolor, scale = 1 } = options;
  const animation = requested && !/\d$/.test(requested) && (preset === 'fireball' || preset.endsWith('-spells'))
    ? await (await import('./preset-catalog.js')).aimedAnimation(preset, requested, api.search)
    : requested;
  // A pose budget rules out autotile collections, whose tiles are not poses.
  const clip = await api.preset(preset, { animation, keyframes, transparent, recolor, fit: options.fit, flipX: options['flip-x'] });
  const { width, height, notes } = clip;
  const { frames, timing } = timeline(clip, options);
  let result;
  if (atlas) {
    const { saveSheet } = await import('./pack-sheet.js');
    const key = portableName(clip.animation, 'animation');
    result = await saveSheet(path.dirname(file), name, { [key]: { ...timing, frames } }, { scale });
  } else if (ext === '.png') {
    result = await api.still(file, width, height, p => p.stamp(0, 0, frames[0]));
  } else {
    const paint = (p, i) => p.stamp(0, 0, frames[i]);
    result = ext === '.apng' ? await api.apng(file, width, height, timing, paint)
      : await api.gif(file, width, height, timing, paint, { scale });
  }
  api.printNotes({ notes: [...notes, ...result.notes] });
}

// A supplied delay list sets the pose count. To shorten, keep the most
// representative poses. To lengthen, spend an equal share of the new poses
// on each source pose, including the last. A single delay retimes all poses.
async function fromArray(api, args) {
  const [file, width, height, clock, paint, ...rest] = args;
  if (typeof file !== 'string' || !/\.(gif|apng)$/i.test(file) || !isObject(clock) || !Object.hasOwn(clock, 'preset')) {
    return api.default(...args);
  }
  fields(clock, ['preset', 'animation', 'recolor', 'transparent', 'flipX', 'ms', 'loop', 'keyframes', 'fit'], 'timing');
  const { preset, ms, loop, keyframes, ...options } = clock;
  if (typeof preset !== 'string' || !preset) fail('preset', 'expected a preset name');
  if (typeof paint !== 'function' || rest.length > 1) fail('draw', 'expected a drawing function and optional settings');
  if (loop !== undefined) boolean(loop, 'loop');
  if (keyframes !== undefined) integer(keyframes, 'keyframes', 1, 256);
  const list = Array.isArray(ms);
  if (list) {
    integer(ms.length, 'ms.length', 1, 256);
    for (let i = 0; i < ms.length; i++) integer(ms[i], 'ms[' + i + ']', 1, 60000);
  } else if (ms !== undefined) integer(ms, 'ms', 1, 60000);
  const cap = Math.min(keyframes ?? 256, list ? ms.length : 256);
  const clip = await api.preset(preset, { ...options, keyframes: cap });
  const delays = ms === undefined ? clip.timing.ms : list ? ms : clip.frames.map(() => ms);
  const timing = { ms: delays, loop: loop ?? clip.timing.loop };
  const count = delays.length;
  await api.default(file, width, height, timing, (p, i, key, elapsed) => {
    p.frame = clip.frames[Math.floor(i * clip.frames.length / count)];
    return paint(p, i, key, elapsed);
  }, ...rest);
  api.printNotes(clip);
}

export async function runDrawing(command, load, samples) {
  const [file, kind, ...rest] = process.argv.slice(2);
  const error = message => {
    console.error(message);
    process.exitCode = 1;
  };
  if (file === '--help' && kind === 'glyph' && !rest.length) {
    console.log('out.png W H box HEX x y w h oval clear x y r poly HEX ...xy line HEX w ...xy');
    return;
  }
  if (file === '--help' && kind === 'preset' && !rest.length) {
    console.log('out.gif --preset fox walk\n# .png .apng .atlas.json\n# --fit WxH --flip-x --transparent --recolor frost --keyframes N --once|--loop|--ping-pong --ms N --scale N (GIF)');
    return;
  }
  if (file === '--help') {
    const key = kind ?? 'sheet', examples = await samples();
    if (!Object.hasOwn(examples, key) || rest.length) return error('Use --help png, icon, glyph, gif, apng, sheet, stamp or preset.');
    console.log('// ' + command + '\n' + examples[key]);
    return;
  }
  const searching = file === '--find';
  if (!file || !searching && file.startsWith('-')) return error('Pass a drawing script. Example: ' + command);
  const png = /\.png$/i.test(file), selected = kind === '--preset';
  if (!selected && !searching && !png && (kind !== undefined || /\.(?:gif|apng|atlas\.json)$/i.test(file))) {
    return error('Pass a script alone or use --help glyph or --help preset.');
  }
  const api = await load();
  const script = png || selected || searching ? null : (await import(pathToFileURL(file))).default;
  // Keep validation messages short. Preserve the stack and source location of script errors.
  try {
    if (searching) {
      const find = api.search ?? (await import('./preset-catalog.js')).drawSearch;
      console.log(JSON.stringify(await find([kind, ...rest].join(' '))));
    } else if (selected) {
      await fromPreset(api, file, rest);
    } else if (png) {
      await api.default(...glyph(file, kind, rest));
    } else if (Array.isArray(script)) {
      await fromArray(api, script);
    } else if (typeof script === 'function') {
      const { sprite, sheet, still, gif, apng, preset } = api;
      const result = await script({ sprite, sheet, still, gif, apng, preset });
      if (result?.notes?.length) api.printNotes(result);
    } else {
      error('Use export default with a drawing array or function.');
    }
  } catch (cause) {
    if (!(cause instanceof PixelError)) throw cause;
    error(cause.message);
  }
}
