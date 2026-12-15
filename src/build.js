// Build a project's art from its manifest. Resolve and plan the whole delivery before touching outputs.
// The renderer owns every exported byte. Only recorded, unchanged files may be replaced without --force.
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { lstat, readFile, readdir, realpath, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { compileAction, renderAction } from './actions.js';
import { readRecolor } from './recolor.js';
import { errorReply, exportsStill, fail, isObject, isStills, meant, paletteOverride, parseColor, PixelError, portableName } from './core.js';
import { formatJSON, sameFiles } from './export.js';
import { withFileGroups, writeFailure, writeFileGroup } from './write-group.js';
import { animationGIF, renderProject } from './index.js';
import { COMPILERS, findPreset, loadPreset, PRESET_FOLDER } from './presets.js';
import { assertInside, linkPalette, resolveReferences } from './resolve.js';
import { readSize } from './resize.js';
import { parseFrameRate } from './frame-rate.js';
import { point } from './recipe.js';
import { buildView, frameOf, layerMap, nameList, requireNames, selectRecipe, withMetadata } from './build-views.js';
import { INPUTS, OUTPUT_OPTIONS as OPTIONS, VERSION, selectors } from './build-options.js';

const MANIFEST = 'pixelbolt.build.json', RECORD = 'pixelbolt.build.lock.json';
const NOTE = `Written by pixelbolt build: what it wrote, so it never replaces a file changed by hand. Commit it beside ${MANIFEST}; don't edit it.`;
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const folderOutput = kind => kind === 'sheet' || kind === 'bundle';
const folded = process.platform === 'win32' || process.platform === 'darwin';
const fileKey = file => folded ? file.toLowerCase() : file;
const json = value => JSON.stringify(value, null, 2) + '\n';
const sha = data => 'sha256:' + createHash('sha256').update(data).digest('hex');
const fileHash = (file, bytes) => sha(/\.(json|tres|tsx|css|html|txt|js)$/i.test(file)
  ? Buffer.from(bytes.toString('latin1').replaceAll('\r\n', '\n'), 'latin1') : bytes);
const canCompare = file => /\.(png|gif|ico|svg)$/i.test(file);
const missing = error => { if (error.code !== 'ENOENT') throw error; return null; };
const readBytes = file => readFile(file).catch(missing);
function parseJSON(bytes, where) {
  try { return JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, '')); }
  catch (error) { fail(where, `expected valid JSON (${error.message})`); }
}
function unknown(key, keys) {
  const guess = meant(key, keys) ?? keys.find(name => {
    // Also recognise two adjacent letters typed in the other order.
    if (name.length !== key.length) return false;
    let i = 0;
    while (i < name.length && key[i] === name[i]) i++;
    return key[i] === name[i + 1] && key[i + 1] === name[i] && key.slice(i + 2) === name.slice(i + 2);
  });
  return `unknown ${JSON.stringify(key)}${guess ? `; did you mean "${guess}"?` : ''}; choose from ${keys.join(', ')}`;
}
function checkFields(value, keys, where) {
  if (!isObject(value)) fail(where, 'expected an object');
  for (const key of Object.keys(value)) if (!keys.includes(key)) fail(`${where}.${key}`, unknown(key, keys));
}
function oneOf(value, keys, where) {
  const found = keys.filter(key => Object.hasOwn(value, key));
  if (found.length !== 1) fail(where, `expected exactly one of ${keys.join(', ')}`);
  return found[0];
}
function nonemptyArray(value, where) {
  if (!Array.isArray(value) || !value.length) fail(where, 'expected a non-empty array');
  return value;
}
function relative(value, where, folder = false) {
  if (typeof value !== 'string' || !value.trim() || path.win32.isAbsolute(value) || /^[a-z]:/i.test(value) || value.includes('\0'))
    fail(where, 'expected a non-empty relative path inside the manifest folder');
  const parts = value.split(/[/\\]/);
  if (parts.includes('..')) fail(where, 'a path must stay inside the manifest folder and contain no .. segment');
  if (process.platform === 'win32' && parts.some(part => part !== '.' && (/[<>:"|?*]|[. ]$/.test(part) || /^(con|nul|prn|aux|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))))
    fail(where, 'expected a Windows file path without reserved names or characters');
  const name = parts.filter(part => part && part !== '.').join('/') || '.';
  if (name === '.' && !folder) fail(where, 'expected a file inside the manifest folder');
  return name;
}
function outputSpec(value, where) {
  if (!isObject(value)) fail(where, 'expected an output object');
  const kinds = Object.keys(OPTIONS);
  if (!kinds.some(k => Object.hasOwn(value, k))) {
    const bad = Object.keys(value).find(k => !Object.values(OPTIONS).flat().includes(k));
    if (bad) fail(where + '.' + bad, unknown(bad, kinds));
  }
  const kind = oneOf(value, kinds, where), keys = OPTIONS[kind];
  const dest = relative(value[kind], `${where}.${kind}`, folderOutput(kind));
  if (['ico', 'svg', 'aseprite'].includes(kind) && !dest.toLowerCase().endsWith('.' + kind))
    fail(where + '.' + kind, 'expected a .' + kind + ' file');
  if (kind === 'gif' && !/\.gif$/i.test(dest)) fail(`${where}.gif`, 'pixelbolt gif requires a .gif file');
  if (kind === 'still' && !/\.png$/i.test(dest)) fail(`${where}.still`, 'expected a .png file');
  if (folderOutput(kind) && /\.(png|apng|gif|ico|svg|aseprite|jpe?g|webp|json|tres|tsx|tmx|mov|mp4)$/i.test(dest)) fail(`${where}.${kind}`, 'pixelbolt render takes an output folder');
  for (const key of Object.keys(value)) if (key !== kind && !keys.includes(key)) {
    if (!Object.values(OPTIONS).flat().includes(key)) fail(where + '.' + key, unknown(key, keys));
    const command = kind === 'gif' ? 'pixelbolt gif' : `a ${kind} output`;
    fail(`${where}.${key}`, `${key} is not supported by a ${kind} output; ${command} takes ${new Intl.ListFormat('en').format(keys)}`);
  }
  const options = Object.fromEntries(keys.filter(key => Object.hasOwn(value, key)).map(key => [key, value[key]]));
  for (const [key, val] of Object.entries(options)) {
    if (key === 'paper2d' || key === 'plain') {
      if (typeof val !== 'boolean') fail(where + '.' + key, 'expected true or false');
    } else if (key === 'motionTrack') {
      checkFields(val, ['animation','contacts','speed','travel','direction','steps','cues'], where + '.motionTrack');
    } else if (key === 'swatches') {
      if (nonemptyArray(val, where + '.swatches').length > 65535) fail(where + '.swatches', 'choose at most 65535 palette entries');
      val.forEach((color, i) => parseColor(color, {}, where + '.swatches[' + i + ']'));
    } else if (key === 'layers' && kind === 'aseprite') {
      if (nonemptyArray(val, where + '.layers').length > 64) fail(where + '.layers', 'choose at most 64 layers');
      const names = new Set();
      for (const [i, layer] of val.entries()) {
        const at = where + '.layers[' + i + ']';
        checkFields(layer, ['name', ...selectors, 'entry', 'frames', 'visible'], at);
        if (typeof layer.name !== 'string' || !layer.name.trim() || layer.name.length > 128 || names.has(layer.name))
          fail(at + '.name', 'choose distinct layer names of 1 to 128 characters');
        names.add(layer.name);
        if (layer.visible !== undefined && typeof layer.visible !== 'boolean') fail(at + '.visible', 'expected true or false');
        if (layer.entry !== undefined) {
          if (typeof layer.entry !== 'string' || !NAME.test(layer.entry)) fail(at + '.entry', 'expected a sprite entry name');
          if (selectors.some(k => layer[k] !== undefined)) fail(at, 'choose entry or local layer and colour selections');
        }
        if (layer.frames !== undefined) {
          if (!layer.entry) fail(at + '.frames', 'frame mapping requires an entry');
          for (const name of nonemptyArray(layer.frames, at + '.frames'))
            if (typeof name !== 'string' || !name.trim()) fail(at + '.frames', 'choose a non-empty list of frame names');
        }
        for (const k of selectors) if (layer[k] !== undefined) nameList(layer[k], at + '.' + k);
        if (layer.keepColors && layer.omitColors) fail(at + '.omitColors', 'choose keepColors or omitColors');
      }
    } else if (key === 'sizes') {
      const seen = new Set();
      for (const [i, item] of nonemptyArray(val, where + '.sizes').entries()) {
        const field = where + '.sizes[' + i + ']';
        if (isObject(item)) {
          checkFields(item, ['size', 'entry', 'frame'], field);
          for (const k of ['entry', 'frame']) if (item[k] !== undefined && (typeof item[k] !== 'string' || !item[k].trim()))
            fail(field + '.' + k, 'expected a non-empty name');
        }
        const size = isObject(item) ? item.size : item;
        if (!Number.isInteger(size) || size < 1 || size > 256 || seen.has(size)) fail(field, 'choose distinct whole sizes from 1 to 256');
        seen.add(size);
      }
    } else if (key === 'fps') {
      if (!['string', 'number'].includes(typeof val)) fail(where + '.fps', 'expected a frame rate above 0 and up to 240');
      parseFrameRate(val, where + '.fps');
    } else if (key === 'filename') {
      if (typeof val !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,119}\.png$/.test(val) || /^(con|nul|prn|aux|com[1-9]|lpt[1-9])\./i.test(val))
        fail(where + '.filename', 'expected a portable PNG file name such as spark_8x2.png without a folder');
    } else if (key === 'godot') {
      if (typeof val !== 'boolean') fail(where + '.godot', 'expected true or false for a SpriteFrames file');
    } else if (selectors.includes(key) || key === 'order' || key === 'blink') nameList(val, where + '.' + key);
    else if (key === 'scale') {
      if (!Number.isInteger(val) || val < 1 || val > 16) fail(`${where}.scale`, 'expected a whole number from 1 to 16');
    } else if (key === 'columns') {
      if (!Number.isInteger(val) || val < 1 || val > 999) fail(`${where}.columns`, 'expected a whole number from 1 to the frame count');
    } else if (typeof val !== 'string' || !val.trim()) fail(`${where}.${key}`, `expected a ${key === 'background' ? 'colour' : 'name'}`);
  }
  if (options.keepColors && options.omitColors) fail(where + '.omitColors', 'choose keepColors or omitColors, not both');
  const key = kind + ' ' + (options.filename ? path.posix.join(dest, options.filename) : dest);
  const view = kind === 'sheet' || kind === 'still' ? keys.some(k => !['frame', 'scale', 'columns'].includes(k) && Object.hasOwn(options, k)) : false;
  return { kind, dest, options, where, key, view };
}
function compileOptions(value, where) {
  if (value === undefined) return;
  checkFields(value, ['size', 'frames', 'animation', 'recolor', 'name'], where);
  const { size, frames, recolor, name } = value;
  if (size !== undefined) {
    if (typeof size !== 'string') fail(`${where}.size`, 'expected a canvas size such as "32x32"');
    readSize(size, `${where}.size`);
  }
  if (frames !== undefined && (!Number.isInteger(frames) || frames < 1 || frames > 256)) fail(`${where}.frames`, 'expected how many frames each animation keeps, a whole number from 1 to 256');
  const animation = typeof value.animation === 'string' ? value.animation.split(',') : value.animation;
  if (animation !== undefined && (!Array.isArray(animation) || !animation.length || animation.some(name => typeof name !== 'string' || !name.trim()))) fail(`${where}.animation`, 'expected one or more animation names');
  if (recolor !== undefined) readRecolor(recolor, `${where}.recolor`);
  if (name !== undefined) portableName(name, `${where}.name`);
  return { size, frames, animation, recolor, name };
}
function readEntries(manifest) {
  const seen = new Set();
  return nonemptyArray(manifest.entries, 'entries').map((value, index) => {
    const name = value?.name, at = `entries[${index}]`;
    if (typeof name !== 'string' || !NAME.test(name)) fail(`${at}.name`, 'expected 1–64 letters, digits, dots, underscores or hyphens, starting with a letter or digit');
    const where = `entries.${name}`;
    if (seen.has(name.toLowerCase())) fail(`${where}.name`, 'entry names must be unique ignoring case');
    seen.add(name.toLowerCase());
    checkFields(value, ['name', ...INPUTS, 'compile', 'outputs', 'palette', 'layerGroups', 'metadata'], where);
    const { palette, layerGroups, metadata } = value;
    if (metadata !== undefined) {
      const root = where + '.metadata';
      checkFields(metadata, ['anchor', 'points', 'animations'], root);
      if (!Object.keys(metadata).length) fail(root, 'expected anchor, points or animations');
      if (metadata.anchor !== undefined) point(metadata.anchor, root + '.anchor');
      if (metadata.points !== undefined) {
        if (!isObject(metadata.points)) fail(root + '.points', 'expected frame names mapped to points');
        for (const [name, points] of Object.entries(metadata.points)) {
          const at = root + '.points.' + name;
          if (!isObject(points)) fail(at, 'expected point names mapped to coordinate pairs');
          for (const [key, pair] of Object.entries(points)) point(pair, at + '.' + key);
        }
      }
      if (metadata.animations !== undefined) {
        if (!isObject(metadata.animations)) fail(root + '.animations', 'expected named animations or {} for stills');
        for (const [name, clip] of Object.entries(metadata.animations)) {
          const at = root + '.animations.' + name;
          checkFields(clip, ['frames', 'direction', 'loop'], at);
          nonemptyArray(clip.frames, at + '.frames');
          if (clip.loop !== undefined && typeof clip.loop !== 'boolean') fail(at + '.loop', 'expected true or false');
          if (clip.direction !== undefined && !['forward', 'reverse', 'pingpong'].includes(clip.direction))
            fail(at + '.direction', 'expected forward, reverse or pingpong');
        }
      }
    }
    if (palette !== undefined) {
      if (!isObject(palette) || !Object.keys(palette).length) fail(where + '.palette', 'expected colour replacements by key or { "$ref": "colors.json" }');
      if (Object.hasOwn(palette, '$ref')) relative(palette.$ref, where + '.palette.$ref');
    }
    if (layerGroups !== undefined) {
      if (!isObject(layerGroups) || !Object.keys(layerGroups).length) fail(where + '.layerGroups', 'expected group names mapped to lists of layer names');
      for (const [key, members] of Object.entries(layerGroups)) {
        portableName(key, where + '.layerGroups');
        nameList(members, where + '.layerGroups.' + key);
      }
    }
    const kind = oneOf(value, INPUTS, where), field = `${where}.${kind}`;
    const input = kind === 'preset' ? value.preset : relative(value[kind], field);
    if (kind === 'preset' && (typeof input !== 'string' || !input.trim())) fail(field, 'expected a shipped preset name');
    if (kind === 'file' && !/\.json$/i.test(input)) fail(field, 'expected a .json recipe or compiler source');
    if (kind === 'module' && !/\.(js|mjs)$/i.test(input)) fail(field, 'expected a .js or .mjs module');
    const outputs = nonemptyArray(value.outputs, `${where}.outputs`).map((o, i) => outputSpec(o, `${where}.outputs[${i}]`));
    const extended = Boolean(palette || layerGroups || metadata || outputs.some(o => o.view || ['ico', 'svg', 'aseprite'].includes(o.kind) || o.options.fps !== undefined));
    if (layerGroups || metadata) for (const out of outputs) if (out.kind === 'sheet') out.view = true;
    return { name, where, field, kind, input, palette, layerGroups, metadata, extended, compile: compileOptions(value.compile, `${where}.compile`), outputs };
  });
}

// assertInside checks existing links. Walk the parents too: a new leaf below a junction has no realpath yet.
// The canonical future path catches two spellings of an output even before either file exists.
function locations(root) {
  const cache = new Map();
  async function locate(file, where) {
    if (cache.has(file)) return cache.get(file);
    const disk = path.join(root, file);
    let real, info;
    if (file === '.') {
      real = await realpath(root);
      info = await stat(root);
    } else {
      const parent = await locate(path.posix.dirname(file), where);
      if (parent.info && !parent.info.isDirectory()) fail(where, `${parent.disk} is a file where a folder is required`);
      const link = await lstat(disk, { bigint: true }).catch(missing);
      info = link;
      real = path.join(parent.real, path.basename(file));
      if (link?.isSymbolicLink()) {
        await assertInside(disk, root, where);
        info = await stat(disk, { bigint: true }).catch(missing);
        if (!info) fail(where, `${file} is a dangling link`);
        real = await realpath(disk);
      } else if (link) real = await realpath(disk);
    }
    const result = { disk, real, info };
    cache.set(file, result);
    return result;
  }
  return locate;
}

// The CLI resolver can compile the colour source nested inside a normals input. Inline that source now but defer
// its compiler until a rebuild, so checking and skipping a normals entry cost no compilation either.
const compileNested = Symbol('compile colour source');
const deferredCompilers = Object.fromEntries(Object.entries(COMPILERS).map(([format, compiler]) =>
  [format, document => ({ recipe: { ...document, [compileNested]: compiler } })]));
const require = createRequire(import.meta.url), commonJSVersions = new WeakMap();
async function moduleValue(file, bytes) {
  const url = pathToFileURL(file), hash = sha(bytes).slice(7);
  url.searchParams.set('sha256', hash);
  // Node also exposes module.exports as a default export. Its CommonJS cache keys .js by real path alone, as its
  // loader's own fs.realpathSync spells it: that keeps a Windows short name (RUNNER~1) that the native one expands.
  const key = realpathSync(file), cached = require.cache[key];
  if (cached && commonJSVersions.get(cached) !== hash) delete require.cache[key];
  const { default: value } = await import(url.href);
  if (require.cache[key]) commonJSVersions.set(require.cache[key], hash);
  return value;
}
// When resolution fails partway, it cannot return the list of files it read. Reserve the named palettes and
// recipe references in that input so another entry can still build safely, even under --force.
async function protectReferences(value, baseDir, inputs, root, visited = new Set()) {
  if (!value || typeof value !== 'object') return;
  for (const [key, child] of Object.entries(value)) {
    if (typeof child !== 'string' || !['recipe', '$ref'].includes(key)) {
      if (child && typeof child === 'object') await protectReferences(child, baseDir, inputs, root, visited);
      continue;
    }
    const file = path.resolve(baseDir, child);
    inputs.add(file);
    if (key === 'recipe' && !visited.has(file)) {
      visited.add(file);
      let nested;
      try {
        await assertInside(file, root, 'recipe');
        if ((await stat(file)).isFile()) nested = parseJSON(await readFile(file), file);
      } catch { continue; }
      await protectReferences(nested, path.dirname(file), inputs, root, visited);
    }
  }
}
async function loadInput(entry, directory, inputs) {
  let baseDir = directory, original;
  if (entry.kind === 'preset') {
    const preset = await findPreset(entry.input, entry.field);
    const file = path.join(PRESET_FOLDER, preset.file);
    inputs.add(file);
    const { source, inlined } = await loadPreset(preset);
    baseDir = PRESET_FOLDER;
    // Only a linked source needs its original palette link for compile's save/read round trip.
    original = inlined.length ? parseJSON(await readFile(file), entry.field) : source;
  } else {
    const file = path.join(directory, entry.input), bytes = await readFile(file);
    baseDir = path.dirname(file);
    if (entry.kind === 'module') {
      const value = await moduleValue(file, bytes);
      original = typeof value === 'function' ? await value({ name: entry.name, directory }) : value;
      if (!isObject(original)) fail(entry.field, 'expected a default export returning a recipe or compiler source');
      original = JSON.parse(JSON.stringify(original));
    } else original = parseJSON(bytes, entry.field);
  }
  const scene = original?.format === 'pixelforge-scene';
  if (scene) {
    if (original.version !== undefined) entry.extended = true;
    for (const out of entry.outputs) {
      if (!['gif', 'bundle'].includes(out.kind))
        fail(out.where + '.' + out.kind, 'a scene takes bundle or gif. For a single export use pixelbolt scene or pixelbolt gif');
      const bad = Object.keys(out.options).find(key => out.kind === 'bundle' || key === 'animation');
      if (bad) fail(out.where + '.' + bad, out.kind === 'bundle' ? 'a scene bundle takes only its folder' : 'a scene GIF takes fps, scale and background');
    }
    for (const key of ['compile', 'layerGroups', 'metadata', 'palette']) if (entry[key] !== undefined)
      fail(entry.where + '.' + key, 'set scene properties in the scene document and sprite properties on its assets');
  } else for (const out of entry.outputs) if (out.options.fps !== undefined)
    fail(out.where + '.fps', 'fps applies to scene GIFs. A sprite uses the durations of its frames.');
  if (!isObject(original)) fail(entry.field, 'expected a recipe or compiler source object');
  const compilers = original.format === 'pixelforge-normals' ? deferredCompilers : COMPILERS;
  const root = entry.kind === 'preset' ? PRESET_FOLDER : directory;
  const resolution = await resolveReferences(original, { baseDir, compilers, root }).catch(async error => {
    if (!scene) await protectReferences(original, baseDir, inputs, root);
    throw error;
  });
  for (const file of resolution.files) inputs.add(file);
  let document = resolution.document, set = [];
  if (scene) return { document, scene, resolution, baseDir };
  if (entry.palette) {
    const where = entry.where + '.palette';
    const resolved = await resolveReferences({ palette: entry.palette }, { baseDir: directory, root: directory })
      .catch(error => { fail(where, error.message); });
    for (const file of resolved.files) inputs.add(file);
    const overrides = paletteOverride(resolved.document.palette, document.palette ?? {}, where,
      'choose a colour key declared by this input: ' + Object.keys(document.palette ?? {}).slice(0, 20).join(', '));
    document = { ...document, palette: { ...document.palette, ...overrides } };
    set = Object.keys(overrides);
  }
  const source = entry.kind === 'preset' || Object.hasOwn(COMPILERS, document.format);
  if (!source && entry.compile) fail(`${entry.where}.compile`, 'compile options require a compiler source or a preset; this input is already a recipe');
  const name = entry.compile?.name ?? portableName(outputName(document), `${entry.field}.name`);
  return { document, name, source, baseDir, resolution, set };
}
function makeRecipe(entry, directory, stats) {
  return entry.recipe ??= compileRecipe(entry, directory, stats);
}
async function compileRecipe(entry, directory, stats) {
  const { document, source, baseDir, resolution, set } = entry.loaded;
  if (!source) return withMetadata(document, entry);
  let input = document;
  if (document.recipe?.[compileNested]) {
    stats.compiled++;
    input = { ...document, recipe: document.recipe[compileNested](document.recipe).recipe };
  }
  stats.compiled++;
  // A colour the entry's palette sets is the colour asked for, so a theme leaves that key as set.
  const recolor = entry.compile?.recolor !== undefined && set.length ? `${entry.compile.recolor} ${set.map(key => `-${key}`).join(' ')}` : entry.compile?.recolor;
  let { recipe, metadata } = compileAction(input, { ...entry.compile, recolor, ...(entry.kind === 'preset' && { preset: entry.input }), call: 'cli' });
  if (metadata?.poses) entry.poseMetadata = metadata;
  if (resolution.palettes.length && !(document.format === 'pixelforge-stack' && !entry.compile && entry.kind !== 'preset')) {
    recipe = linkPalette(recipe, { baseDir, resolution }, path.join(directory, MANIFEST));
    recipe = (await resolveReferences(recipe, { baseDir: directory, compilers: COMPILERS })).document;
  }
  return withMetadata(JSON.parse(JSON.stringify(recipe)), entry);
}

// Keep recipe object order: palettes, animations and the recipe JSON inside a bundle can all depend on it.
function fingerprint(entry, out, version) {
  const { document, resolution, source } = entry.loaded;
  return sha(JSON.stringify([1, version, entry.kind, entry.input, document,
    ...(resolution.plan ? [resolution.plan] : []),
    source && resolution.palettes.map(({ shared, sharedRamps }) => [shared, sharedRamps]), entry.compile, out.kind, out.dest, out.options, ...(entry.layerGroups ? [entry.layerGroups] : []),
    ...(entry.metadata ? [{ metadata: entry.metadata }] : []),
    ...(out.references ? [...out.references.values()].map(ref => fingerprint(ref, { kind: 'reference' }, version)) : [])]));
}

// References consume recipes, never generated files. They can point forward or across
// --only selections. The fingerprint follows the source without following its outputs.
function connectReferences(entries) {
  const byName = new Map(entries.map(e => [e.name, e]));
  for (const entry of entries) for (const out of entry.outputs) {
    if (!entry.loaded) continue;
    const key = out.kind === 'aseprite' ? 'layers' : 'sizes';
    for (const [index, item] of (out.options[key] ?? []).entries()) {
      if (!item.entry) continue;
      const ref = byName.get(item.entry), where = out.where + '.' + key + '[' + index + '].entry';
      if (!ref || ref.loaded?.scene) fail(where, 'choose a sprite entry from ' + entries.filter(e => !e.loaded?.scene).map(e => e.name).join(', '));
      if (!ref.loaded && entry.selected) fail(where, 'could not load the referenced entry ' + ref.name);
      (out.references ??= new Map()).set(ref.name, ref);
    }
  }
}

function projectFor(recipe, cache, stats) {
  if (!cache.has('project')) { stats.rendered++; cache.set('project', renderProject(recipe)); }
  return cache.get('project');
}
function sheetNames(name) { return [`${name}.png`, `${name}.atlas.json`]; }
function knownFiles(out, loaded) {
  if (!folderOutput(out.kind)) return [out.dest];
  if (!loaded) return [];
  if (loaded.scene) return ['scene.json', 'scene.png', 'alignment.json', 'unlit.png', 'preview.html'].map(file => path.posix.join(out.dest, file));
  const { document } = loaded, name = out.options.filename?.slice(0, -4) ?? loaded.name, names = sheetNames(name);
  if (out.options.godot) names.push(name + '.tres');
  if (out.kind === 'bundle') {
    names.push(`${name}.pixel.json`, 'README.txt', 'preview.html');
    if (!out.options.plain) names.push(name+'.normal.png', name+'.normal_y_up.png', name+'.canvas.tres');
    if (!loaded.source && Array.isArray(document.frames)) {
      for (const frame of document.frames) names.push(`frames/${portableName(frame?.name, 'project.frames.name')}.png`);
      if (!exportsStill(document, { ...document, sheet: document.sheet ?? {}, stills: isStills(document) })) {
        names.push(`${name}.css`, `${name}.tres`, 'player.js');
        if (!out.options.plain) names.push(name+'.lit.tres');
        for (const animation of Object.keys(document.animations ?? { default: {} })) names.push(`animations/${portableName(animation, 'project.animations')}.png`);
      }
    }
  }
  return names.map(name => path.posix.join(out.dest, name));
}

async function renderOutput(recipe, out, cache, stats, map, directory, poseMetadata) {
  if (['ico', 'svg', 'aseprite'].includes(out.kind)) {
    const { options, where, dest } = out, project = projectFor(recipe, cache, stats);
    if (out.kind === 'svg') {
      const { frameSVG } = await import('./svg.js');
      const first = frameOf(project, options.frame, where + '.frame');
      let alt;
      if (options.blink) {
        // Named as the manifest has them: selectRecipe would call the list omitColors (P-261).
        requireNames(options.blink, new Set(Object.keys(recipe.palette ?? {})), where + '.blink');
        const masked = selectRecipe(recipe, { omitColors: options.blink }, where + '.blink');
        stats.rendered++;
        alt = frameOf(renderProject(masked), options.frame, where + '.frame');
      }
      return new Map([[dest, Buffer.from(frameSVG(project, first, alt))]]);
    }
    const reference = async name => {
      const ref = out.references.get(name);
      return projectFor(await makeRecipe(ref, directory, stats), ref.cache ??= new Map(), stats);
    };
    if (out.kind === 'aseprite') {
      const { aseprite } = await import('./aseprite.js');
      return new Map([[dest, await aseprite(recipe, project, out, map, reference, stats)]]);
    }
    const { icon } = await import('./ico.js');
    return new Map([[dest, await icon(project, options, where, reference)]]);
  }
  if (out.view || out.kind === 'still') {
    const files = buildView(recipe, out, map, cache, stats);
    return new Map([...files].map(([file, data]) => [file, Buffer.from(data.buffer, data.byteOffset, data.byteLength)]));
  }
  const { kind, dest, options } = out;
  if (kind === 'gif') {
    if (!cache.has('gif')) { stats.rendered++; cache.set('gif', renderProject(recipe)); }
    const { scale, background, animation } = options;
    const { data } = animationGIF(cache.get('gif'), animation, { scale, background });
    return new Map([[dest, data]]);
  }
  const { scale, columns, motionTrack: track, paper2d } = options, plain = options.plain === true;
  const key = JSON.stringify([scale, columns, track, paper2d, plain]);
  const motionTrack = track && { ...track, ...(poseMetadata && !track.contacts && { metadata: poseMetadata }) };
  if (!cache.has(key)) {
    stats.rendered++;
    cache.set(key, (await renderAction(recipe, { scale, columns, motionTrack, paper2d, plain, call: 'cli' })).bundle);
  }
  const { files, project } = cache.get(key);
  const names = kind === 'sheet' ? sheetNames(project.name) : files.keys();
  return new Map(Array.from(names, name => [path.posix.join(dest, name), files.get(name)]));
}

function readRecord(bytes) {
  if (!bytes) return new Map();
  const record = parseJSON(bytes, RECORD);
  if (!isObject(record?.entries)) fail(RECORD, 'expected a build record with an entries object');
  for (const [name, entry] of Object.entries(record.entries)) {
    const where = `${RECORD}.entries.${name}`;
    if (!NAME.test(name) || !isObject(entry?.outputs)) fail(where, 'expected a named entry with recorded outputs');
    for (const [key, out] of Object.entries(entry.outputs)) {
      const space = key.indexOf(' '), kind = key.slice(0, space), dest = key.slice(space + 1);
      if (!Object.hasOwn(OPTIONS, kind) || relative(dest, where, folderOutput(kind)) !== dest || !isObject(out?.files) ||
          typeof out.pixelbolt !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(out.inputs))
        fail(where, `invalid recorded output "${key}"`);
      const folder = kind === 'sheet' && dest.endsWith('.png') ? path.posix.dirname(dest) : dest;
      for (const [file, hash] of Object.entries(out.files)) {
        if (relative(file, where) !== file || !/^sha256:[a-f0-9]{64}$/.test(hash)) fail(where, `invalid recorded file "${file}"`);
        if (folderOutput(kind) ? (folder !== '.' && !file.startsWith(folder + '/')) : file !== dest) fail(where, `${file} does not belong to ${key}`);
      }
    }
  }
  return new Map(Object.entries(record.entries));
}
// JSON.stringify orders integer-like object keys numerically. Entry names may be numbers, so serialize each
// named entry in the Map's manifest order, with ordinary two-space JSON indentation.
function recordText(entries) {
  const lines = [...entries].map(([name, entry]) => `    ${JSON.stringify(name)}: ${JSON.stringify(entry, null, 2).replaceAll('\n', '\n    ')}`);
  return `{\n  "note": ${JSON.stringify(NOTE)},\n  "entries": {${lines.length ? '\n' + lines.join(',\n') + '\n  ' : ''}}\n}\n`;
}
function selectEntries(only, entries) {
  if (only === undefined) return new Set(entries.map(e => e.name));
  const names = entries.map(e => e.name), wanted = new Set();
  for (const name of (Array.isArray(only) ? only : only.split(',')).map(s => s.trim())) {
    const found = names.find(other => other.toLowerCase() === name.toLowerCase());
    if (!found) fail('--only', `${unknown(name, names)} (manifest entries)`);
    wanted.add(found);
  }
  return wanted;
}
function fieldError(error, where, options = {}) {
  if (!(error instanceof Error)) error = new Error(String(error));
  if (error instanceof PixelError && (error.path.startsWith('entries.') || error.errors)) return error;
  // Only a field the user wrote can take the blame: compile options carry every key, written or not (P-261).
  const key = Object.keys(options).find(key => options[key] !== undefined &&
    (error.path === `--${key}` || error.path?.endsWith(`.${key}`) || error.message.startsWith(`--${key} `)));
  if (!key) return new PixelError(where, error.message);
  // The field the user wrote takes the place of a shared command's own name for the same option (gif.background on a
  // sheet, --scale), so the reply names one field, once (P-261). A source's own field (autotile.animation) and a
  // recipe path (project.frames, project.sheet.scale) stay in the message as context.
  const option = error instanceof PixelError && /^(?:--|(?:gif|render)\.)[A-Za-z]+$/.test(error.path) && error.message.startsWith(error.path + ': ');
  return new PixelError(`${where}.${key}`, option ? error.message.slice(error.path.length + 2) : error.message);
}
function outputReport(result, list, out, files) {
  if (!files.length) return;
  result[list].push(...files);
}
const refusal = (file, reason) => ({ file, reason, message: `${file} ${reason === 'edited' ? 'was changed by hand' : 'already exists without a matching build record'}; move it to keep it, or run pixelbolt build --force to replace it` });

// On a case-folding filesystem a renamed frame can still occupy the same file. Use the new spelling whenever
// possible so an old record never schedules that file for removal immediately after rebuilding it.
function withLeftovers(current, old) {
  const files = new Set(current), keys = new Set([...files].map(fileKey));
  for (const file of Object.keys(old ?? {})) if (!keys.has(fileKey(file))) files.add(file);
  return files;
}
const recordedHashes = out => new Map(Object.entries(out.old?.files ?? {}).map(([name, hash]) => [fileKey(name), hash]));
// Where the file system ignores letter case, writing Sprite.png over sprite.png keeps the old name, and writing
// Out/a.png into out/ keeps the folder's, which a case-sensitive checkout then misses. Each part of `file` (relative
// to the manifest's folder) is looked up in its folder's listing: null when every existing part is spelt as written,
// else `{ spelt, folder }` with the path as far as the first part spelt otherwise, and whether that part is a folder.
// A folder that keeps case (Windows' per-folder setting) lists the exact name, so nothing differs there.
async function respelling(root, file, listings) {
  if (!folded) return null;
  const parts = file.split('/');
  let folder = root;
  for (const [i, part] of parts.entries()) {
    if (!listings.has(folder)) listings.set(folder, await readdir(folder).catch(() => []));
    const names = listings.get(folder);
    if (names.includes(part)) { folder = path.join(folder, part); continue; }
    const spelt = names.find(name => name.toLowerCase() === part.toLowerCase());
    return spelt === undefined ? null : { spelt: [...parts.slice(0, i), spelt].join('/'), folder: i < parts.length - 1 };
  }
  return null;
}
// Whether a file on disk with this hash is one the build wrote: this output's record, or any other record of it
// (a renamed entry, an output whose kind changed, an orphaned record kept through a run that refused something).
const ownedBy = (out, key, hash) => out.ownHashes.get(key) === hash || Boolean(out.owned.get(key)?.has(hash));
const caseMessage = (file, spelt) => `${file} would go into ${spelt} on disk, a folder named in other letter case; rename that folder, or the path in the manifest, so a case-sensitive checkout finds it`;

// Make ownership independent of entry order. Check both future paths (including junctions above a new folder)
// and existing file identities. A recorded leftover is also a write target: removing it must pass the same checks.
async function checkClaims(entries, directory, inputs, locate, keep) {
  const paths = new Map(), identities = new Map(), targets = new Map(), directories = new Set();
  const inputPaths = new Set([...inputs].map(file => fileKey(path.resolve(file))));
  async function claim(file, where) {
    const { real, disk, info } = await locate(file, where);
    const key = fileKey(real);
    if (inputPaths.has(fileKey(disk)) || inputPaths.has(key)) fail(where, `${file} would replace an input or the build record`);
    if (info && !info.isFile()) fail(where, `${file} must be a file; a folder or special file has that name`);
    const id = info?.ino ? `${info.dev}:${info.ino}` : undefined;
    const previous = paths.get(key) ?? identities.get(id);
    if (previous) fail(where, `two outputs would write ${file} (${previous} and ${where})`);
    paths.set(key, where);
    if (id) identities.set(id, where);
    targets.set(disk, where);
    for (let dir = path.dirname(key); !directories.has(dir); dir = path.dirname(dir)) {
      directories.add(dir);
      if (dir === path.dirname(dir)) break;
    }
  }
  for (const entry of entries) {
    for (const out of entry.outputs) {
      const names = withLeftovers([...out.known, ...(out.bytes?.keys() ?? [])], out.old?.files);
      for (const name of names) await claim(name, `${out.where}.${out.kind}`);
    }
    if (keep && entry.selected) await claim(entry.keep, '--keep');
  }
  for (const [key, where] of paths) if (directories.has(key)) fail(where, `one output needs ${key} as a folder and another as a file`);
  for (const key of inputPaths) if (directories.has(key)) fail('build', `an output needs ${key} as a folder, but it names an input or the build record`);
  const [same] = await sameFiles([...targets.keys()], [...inputs]);
  if (same) fail(targets.get(same), `${path.relative(directory, same)} would replace an input or the build record`);
}
async function examine(entry, out, version, locate) {
  const inputs = fingerprint(entry, out, version), old = out.old, problems = [], unrecorded = [];
  const report = (reason, message, file) => problems.push({ entry: entry.name, ...(file ? { file } : { output: out.key }), reason, message });
  // A pin update leaves intact deliveries from 0.23.0 in place. Recompute with the
  // recorded version to distinguish that single edit from a changed recipe or option.
  const upgraded = entry.pinned && !entry.extended && old?.pixelbolt === '0.23.0' && old.pixelbolt !== version &&
    old.inputs === fingerprint(entry, out, old.pixelbolt);
  if (old && old.pixelbolt !== version && !upgraded) report('version', `built by Pixelbolt ${old.pixelbolt}; running ${version}`);
  else if (old && old.inputs !== inputs && !upgraded) report('stale', 'the inputs or output options changed; run pixelbolt build');
  const files = withLeftovers(out.known, old?.files), hashes = recordedHashes(out), listings = new Map();
  for (const file of files) {
    const { disk } = await locate(file, out.where), bytes = await readBytes(disk);
    const hash = bytes && fileHash(file, bytes), recorded = hashes.has(fileKey(file));
    // Once an output is recorded, its record says which files it makes: a predicted name it never wrote is no
    // missing file, or a wrong guess would keep the output stale for ever. Before any record, the names are a guess.
    if (!bytes) { if (recorded || !old) report('missing', `${file} is missing; run pixelbolt build`, file); continue; }
    const spelt = await respelling(out.root, file, listings);
    if (spelt?.folder) report('case', caseMessage(file, spelt.spelt), file);
    // A renamed entry or an output whose kind changed finds its files recorded under the old name: still the build's.
    else if (!recorded && out.owned.get(fileKey(file))?.has(hash)) report('stale', `${file} is recorded under another entry or output; run pixelbolt build`, file);
    else if (!recorded) {
      const problem = { entry: entry.name, ...refusal(file, 'unrecorded') };
      problems.push(problem);
      // build calls a file another record names "edited" (deliver), so --check's adoption count leaves it out.
      if (out.owned.has(fileKey(file))) uncounted.add(problem);
      else unrecorded.push({ problem, before: bytes, spelt });
    }
    else if (hashes.get(fileKey(file)) !== hash) {
      if (out.owned.get(fileKey(file))?.has(hash)) report('stale', `${file} holds what another record of it names; run pixelbolt build`, file);
      else problems.push({ entry: entry.name, ...refusal(file, 'edited') });
    }
    else if (spelt) report('stale', `${file} is named ${spelt.spelt} on disk; run pixelbolt build to rename it`, file);
  }
  return { inputs, problems, files, unrecorded };
}
async function planOutput(entry, out, locate, version, options, result) {
  const { inputs, problems, files, unrecorded } = await examine(entry, out, version, locate);
  if (out.kind === 'aseprite' && problems.some(p => p.reason === 'edited' || p.reason === 'unrecorded')) {
    // A hand-finished source belongs to the artist, even with --force. Leave its original
    // record alone so subsequent checks continue to distinguish it from a generated file.
    result.kept.push(out.dest);
    return;
  }
  if (options.check) {
    result.problems.push(...problems);
    if (!problems.length) outputReport(result, 'skipped', out, [...files]);
    // Render only an output with unrecorded files, to say what build would do with each (P-253): a check whose
    // record covers every file stays a read of hashes.
    if (!unrecorded.length) return;
    out.inputs = inputs;
    out.unrecorded = unrecorded;
    return true;
  }
  if (!problems.length) { outputReport(result, 'skipped', out, [...files]); return; }
  // With identical inputs/version the recorded hash already tells us the bytes a render would make.
  const edits = problems.filter(p => p.reason === 'edited');
  if (out.old?.inputs === inputs && out.old.pixelbolt === version && edits.length && !options.force) {
    result.refused.push(...edits.map(p => refusal(p.file, 'edited')));
    return;
  }
  out.inputs = inputs;
  return true;
}
// A kept compiled recipe can stay linked to its source palette. Rebase the reference
// for the actual destination. Keep an existing, unchanged inline copy from an older build.
function prepareKeep(entry, directory, recipe) {
  const inline = Buffer.from(entry.loaded.scene ? json(recipe) : formatJSON(recipe));
  entry.keepBytes = inline;
  if (entry.kind === 'preset' || !entry.loaded.source || !entry.loaded.resolution.palettes.length) return;
  const linked = linkPalette(recipe, entry.loaded, path.join(directory, entry.keep));
  if (linked !== recipe) {
    entry.legacyKeep = inline;
    entry.keepBytes = Buffer.from(formatJSON(linked));
  }
}

async function renderEntry(entry, directory, options, result) {
  if (entry.loaded.scene) {
    const { document, resolution } = entry.loaded;
    const { createSceneBundle, sceneGIF } = await import('./scene-export.js');
    const { prepareScene } = await import('./scene.js');
    const settings = { sourceWarnings: resolution.warnings, plan: resolution.plan };
    if (options.keep !== undefined) prepareKeep(entry, directory, document);
    const pending = entry.outputs.filter(o => o.inputs);
    let bundle, scene;
    for (const out of pending.filter(o => o.kind === 'bundle')) {
      bundle ??= await createSceneBundle(document, settings);
      scene = bundle.scene;
      out.bytes = new Map([...bundle.files].map(([key, data]) => [path.posix.join(out.dest, key), data]));
    }
    for (const out of pending.filter(o => o.kind === 'gif')) {
      scene ??= prepareScene(document, settings);
      const gif = sceneGIF(scene, out.options);
      out.bytes = new Map([[out.dest, gif.data]]);
    }
    result.stats.rendered++;
    result.rendered.push(entry.name);
    return;
  }
  const recipe = await makeRecipe(entry, directory, result.stats);
  if (options.keep !== undefined) prepareKeep(entry, directory, recipe);
  const cache = entry.cache ??= new Map();
  const map = entry.layerGroups || entry.outputs.some(o => o.options.layers)
    ? layerMap(recipe, entry.layerGroups, entry.where + '.layerGroups') : undefined;
  for (const out of entry.outputs.filter(out => out.inputs)) {
    try {
      out.bytes = await renderOutput(recipe, out, cache, result.stats, map, directory, entry.poseMetadata);
    } catch (error) {
      // Rendering can discover a bad recipe for the first time. Check the unmodified input
      // on this error path so a scale or column override that alone broke export keeps its own path.
      if (error instanceof PixelError && /^project(?:\.|$)/.test(error.path)) {
        try { renderProject(recipe); } catch (cause) {
          result.failed.push({ entry: entry.name, [entry.kind]: entry.input, ...errorReply(cause) });
          continue;
        }
      }
      result.failed.push({ entry: entry.name, ...errorReply(fieldError(error, out.where, out.options)) });
    }
  }
  if (cache.size) result.rendered.push(entry.name);
}

// Recheck ownership against the bytes observed by deliver, then retain this group's backups until the lock is saved.
async function applyChanges(changes, groups) {
  const files = changes.map(({ disk, before, after, respell }) => ({
    file: disk, expected: before, previous: respell || undefined, data: after, remove: after === null
  }));
  try { await writeFileGroup(files, true, groups); }
  catch (error) {
    if (error.code === 'ESTALE') fail(error.output, 'changed during build; run pixelbolt build again');
    if (error.output && error.code) {
      const recovery = error.recovery?.length ? ' ' + error.recovery.join('. ') : '';
      fail(error.output, `${writeFailure(error)}. Choose a writable output path and run pixelbolt build again.${recovery}`);
    }
    throw error;
  }
}
// Say how an unrecorded image differs from the render, in build's refusal and in --check alike. True when its pixels
// and playback match, so --adopt may keep its bytes; an unreadable file keeps the plain refusal.
async function comparePixels(problem, before, after, rendered) {
  const { compareOutput } = await import('./build-compare.js');
  const diff = compareOutput(problem.file, before, after, rendered);
  if (!diff || diff.unreadable) return false;
  Object.assign(problem, diff);
  if (diff.differentPixels === 0 && !diff.timingChanged) {
    problem.message = problem.file + ' has identical pixels. Use pixelbolt build --adopt to keep these bytes.';
    return true;
  }
  const at = diff.firstFrame === undefined ? '' : ' starting at frame ' + diff.firstFrame;
  problem.message = problem.file + ' differs by ' + diff.differentPixels + ' pixels' + at +
    (diff.timingChanged ? ' and has different timing' : '') + '. Move it aside or pass --force to replace it.';
  return false;
}
// --check's `unrecorded` problems that build would not refuse as unrecorded (it records or renames a file with its
// own bytes, and calls one another record names edited): its adoption count leaves them out, as build's does.
const uncounted = new WeakSet();
// The images --check judged against a render (compared, unreadable or respelled): only these make it give the count.
const judged = new WeakSet();
const recordOnly = file => file + ' has the bytes the build writes. Run pixelbolt build to record it.';
// --check's half of adoption (P-253): an output with unrecorded files is rendered, and each file on disk is judged
// against what build would write there, in build's own words.
async function checkUnrecorded(entry, out, locate, result) {
  for (const { problem, before, spelt } of out.unrecorded) {
    const after = out.bytes.get(problem.file);
    if (after === undefined) continue;
    if (fileHash(problem.file, after) === fileHash(problem.file, before)) {
      uncounted.add(problem);
      problem.message = recordOnly(problem.file);
    } else if (canCompare(problem.file)) {
      judged.add(problem);
      if (!spelt) await comparePixels(problem, before, after, out.bytes);
    }
  }
  // A bundle's frames and animations are named only by the render, so examine never saw them: build would.
  const examined = new Set([...withLeftovers(out.known, out.old?.files)].map(fileKey));
  const hashes = recordedHashes(out), listings = new Map();
  for (const [file, after] of out.bytes) {
    const key = fileKey(file);
    if (examined.has(key)) continue;
    // A folder is never renamed for an output (deliver), so a folder spelt otherwise is refused whatever it holds.
    const spelt = await respelling(out.root, file, listings);
    if (spelt?.folder) { result.problems.push({ entry: entry.name, file, reason: 'case', message: caseMessage(file, spelt.spelt) }); continue; }
    const before = await readBytes((await locate(file, out.where)).disk);
    const previous = before && fileHash(file, before);
    if (!before || ownedBy(out, key, previous)) continue;
    const known = hashes.has(key) || out.owned.has(key);
    const problem = { entry: entry.name, ...refusal(file, known ? 'edited' : 'unrecorded') };
    if (fileHash(file, after) === previous) {
      uncounted.add(problem);
      problem.message = recordOnly(file);
    } else if (!known && canCompare(file)) {
      judged.add(problem);
      if (!spelt) await comparePixels(problem, before, after, out.bytes);
    }
    result.problems.push(problem);
  }
}
async function deliver(out, locate, { force, adopt }, result, version, groups, planned) {
  const changes = [], skipped = [], adopted = [], removed = [], files = Object.create(null), refused = [];
  const hashes = recordedHashes(out), listings = new Map();
  for (const file of withLeftovers(out.bytes.keys(), out.old?.files)) {
    const disk = (await locate(file, out.where)).disk, before = await readBytes(disk);
    const previous = before && fileHash(file, before), after = out.bytes.get(file);
    const spelt = after === undefined ? null : await respelling(out.root, file, listings);
    // A folder is never renamed for an output: other files may live in it. Say what to do instead.
    if (spelt?.folder) { refused.push({ file, reason: 'case', message: caseMessage(file, spelt.spelt) }); continue; }
    const respell = before !== null && spelt ? path.join(out.root, spelt.spelt) : undefined;
    if (after === undefined) {
      if (before === null) continue;
      if (previous !== hashes.get(fileKey(file))) {
        refused.push({ file, reason: 'edited', message: `${file} is no longer generated and was edited; move it to keep it or remove it and rebuild` });
      } else { changes.push({ disk, before, after: null }); removed.push(file); }
    } else {
      const hash = fileHash(file, after), key = fileKey(file), known = hashes.has(key) || out.owned.has(key);
      if (out.kind === 'aseprite' && before && !ownedBy(out, key, previous)) {
        result.kept.push(file);
        return;
      }
      files[file] = hash;
      if (hash === previous && !respell) {
        if (adopt && !known && canCompare(file)) adopted.push(file);
        else skipped.push(file);
      }
      else if (hash !== previous && before && !force && !ownedBy(out, key, previous)) {
        const problem = refusal(file, known ? 'edited' : 'unrecorded');
        if (!known && !respell && canCompare(file) && await comparePixels(problem, before, after, out.bytes) && adopt) {
          files[file] = previous;
          adopted.push(file);
          continue;
        }
        refused.push(problem);
      }
      else changes.push({ disk, before, after, file, respell });
    }
  }
  if (refused.length) { result.refused.push(...refused); return; }
  if (planned) planned.push(...changes);
  else await applyChanges(changes, groups);
  outputReport(result, 'written', out, changes.filter(c => c.after !== null).map(c => c.file));
  result.adopted.push(...adopted);
  outputReport(result, 'skipped', out, skipped);
  result.removed.push(...removed);
  return { pixelbolt: version, inputs: out.inputs, files };
}

function outputName(document) {
  return document.name ?? (document.format === 'pixelforge-normals' ? `${document.recipe?.name}-normal` : undefined);
}

const looksLikeRecipe = doc => isObject(doc) && typeof doc.name === 'string' &&
  typeof doc.width === 'number' && typeof doc.height === 'number' && Array.isArray(doc.frames);

async function init(directory, manifest, version) {
  if (await lstat(manifest).catch(missing)) fail(MANIFEST, `${manifest} already exists; --init only writes a first manifest`);
  const files = [], skipped = [], entries = [], used = new Set(), sheets = new Set();
  async function walk(folder) {
    for (const item of await readdir(path.join(directory, folder), { withFileTypes: true })) {
      const file = path.posix.join(folder, item.name);
      if (item.isSymbolicLink()) skipped.push({ file, reason: 'symbolic link' });
      else if (item.isDirectory()) {
        if (item.name.startsWith('.') || item.name === 'node_modules') skipped.push({ file, reason: 'excluded folder' });
        else await walk(file);
      } else if (item.isFile() && /\.json$/i.test(file)) files.push(file);
    }
  }
  await walk('.');
  for (const file of files.sort()) {
    const disk = path.join(directory, file), base = path.posix.basename(file);
    let reason, doc;
    if ([MANIFEST, RECORD].includes(base)) reason = 'build manifest or record';
    else if (/\.pixel\.json$/i.test(file) && await stat(disk.replace(/\.pixel\.json$/i, '.atlas.json')).catch(missing)) reason = 'exported recipe beside its atlas';
    else {
      try { doc = parseJSON(await readFile(disk), file); } catch (error) { reason = error.message; }
      if (!reason && doc?.format === 'pixelforge-scene') reason = 'scene';
      else if (!reason && doc?.format === 'pixelforge-normals' && !looksLikeRecipe(doc.recipe)) reason = 'normal pass for its colour recipe';
      else if (!reason && !Object.hasOwn(COMPILERS, doc?.format) && !looksLikeRecipe(doc)) reason = 'not a recipe or compiler source';
    }
    if (reason) { skipped.push({ file, reason }); continue; }
    const stem = base.slice(0, -5).replace(/[^A-Za-z0-9._-]/g, '-').replace(/^[^A-Za-z0-9]+/, '').slice(0, 64) || 'art';
    let name = stem;
    for (let i = 2; used.has(name.toLowerCase()); i++) {
      const suffix = `-${i}`;
      name = stem.slice(0, 64 - suffix.length) + suffix;
    }
    used.add(name.toLowerCase());
    let sheet = path.posix.dirname(file);
    const sheetKey = () => fileKey(path.posix.join(sheet, `${outputName(doc)}.png`));
    while (sheets.has(sheetKey())) sheet = path.posix.join(sheet, name);
    sheets.add(sheetKey());
    entries.push({ name, file, outputs: [{ sheet }] });
  }
  if (!entries.length) fail(MANIFEST, `no recipes or compiler sources found in ${directory}`);
  await writeFile(manifest, json({ pixelbolt: version, entries }), { flag: 'wx' });
  skipped.sort((a, b) => a.file < b.file ? -1 : a.file > b.file ? 1 : 0);
  return { ok: true, manifest, entries: entries.map(e => e.name), ...(skipped.length && { skipped }), next: 'Run pixelbolt build. It refuses files already there with other bytes; --force replaces them with what it renders.' };
}
// What the record holds that the manifest no longer names: whole entries (unless --only leaves them out) and outputs.
function orphans(entries, oldEntries, only) {
  const found = [];
  for (const [name, old] of oldEntries) {
    const entry = entries.find(e => e.name === name);
    if (entry ? !entry.selected : only !== undefined) continue;
    for (const [output, saved] of Object.entries(old.outputs)) if (!entry?.outputs.some(o => o.key === output)) found.push({ entry: name, output, saved });
  }
  return found;
}
function finish(result) {
  // build refuses unrecorded files; --check reports what build would refuse, and counts once it compared an image.
  const unowned = [...result.refused, ...result.problems].filter(r => r.reason === 'unrecorded' && !uncounted.has(r));
  const compared = result.refused.length ? unowned.some(r => canCompare(r.file)) : unowned.some(r => judged.has(r));
  if (unowned.length && !result.adopted.length && compared) {
    const same = unowned.filter(r => r.differentPixels === 0 && !r.timingChanged).length;
    result.adoption = `${same} of ${unowned.length} unrecorded files have matching pixels and playback. Use pixelbolt build --adopt to keep matching images.`;
  }
  result.ok = !(result.problems.length || result.refused.length || result.failed.length);
  for (const [key, value] of Object.entries(result)) if (Array.isArray(value) && !value.length) delete result[key];
  return result;
}

// Keep the programmatic list complete. The CLI counts untouched files and caps long
// change lists, including files inside bundles. Validation and ownership errors stay actionable.
export function briefBuild({ stats, manifest, record, ...result }, shown) {
  if (stats) {
    if (result.skipped) result.skipped = result.skipped.length;
    if (result.ok && !result.written && !result.adopted && !result.removed && !result.orphaned) delete result.rendered;
    for (const key of ['written', 'removed', 'adopted', 'kept', 'rendered', 'orphaned']) {
      const files = result[key];
      if (files?.length > 20) {
        result[key] = files.slice(0, 20);
        result[key + 'Count'] = files.length;
      }
    }
  }
  return { ok: result.ok, ...(manifest && { manifest: shown(manifest) }), ...result, ...(record && { record: shown(record) }) };
}

// Build, check, or initialize a manifest. Supplying version lets a caller exercise version changes offline.
export async function build(target = '.', options = {}, version = options.version) {
  if (options.adopt && (options.check || options.init || options.force)) fail('--adopt', 'cannot be combined with --check, --init or --force');
  if (options.init && (options.check || options.only !== undefined || options.keep !== undefined)) fail('--init', 'cannot be combined with --check, --only or --keep');
  if (options.check && (options.force || options.keep !== undefined)) fail('--check', 'cannot be combined with --force or --keep');
  const absolute = path.resolve(target), info = await stat(absolute).catch(missing);
  let directory = absolute;
  if (!info && (options.init || path.basename(absolute) !== MANIFEST || !(await stat(path.dirname(absolute)).catch(missing))?.isDirectory()))
    fail('build', `${absolute} does not exist; give the folder that holds ${MANIFEST}, or that file`);
  if (!info?.isDirectory()) {
    if (options.init || path.basename(absolute) !== MANIFEST) fail('build', `expected a folder or ${MANIFEST}; that is the manifest name the build reads`);
    directory = path.dirname(absolute);
  }
  const manifest = path.join(directory, MANIFEST), record = path.join(directory, RECORD);
  version ??= JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')).version;
  if (options.init) return init(directory, manifest, version);
  let locate = locations(directory);
  await locate(MANIFEST, MANIFEST);
  const bytes = await readBytes(manifest);
  if (!bytes) fail(MANIFEST, `missing in ${directory}; run pixelbolt build --init`);
  const spec = parseJSON(bytes, MANIFEST);
  checkFields(spec, ['$schema', 'pixelbolt', 'entries'], MANIFEST);
  if (spec.$schema !== undefined && (typeof spec.$schema !== 'string' || !spec.$schema.trim()))
    fail('$schema', 'expected a schema location for your editor');
  const result = { ok: true, manifest, written: [], skipped: [], adopted: [], kept: [], refused: [], removed: [], orphaned: [], failed: [],
    problems: [], rendered: [], record, stats: { compiled: 0, rendered: 0 } };
  if (spec.pixelbolt !== undefined && (typeof spec.pixelbolt !== 'string' || !VERSION.test(spec.pixelbolt))) fail('pixelbolt', 'expected an exact Pixelbolt version such as "0.22.0"');
  if (spec.pixelbolt !== undefined && spec.pixelbolt !== version) {
    const message = `manifest pins Pixelbolt ${spec.pixelbolt}, running ${version}; run npx pixelbolt@${spec.pixelbolt} build or change the pin`;
    if (!options.check) fail('pixelbolt', message);
    result.problems.push({ file: MANIFEST, reason: 'version', message });
    return finish(result);
  }
  const entries = readEntries(spec), selected = selectEntries(options.only, entries);
  await locate(RECORD, RECORD);
  const oldBytes = await readBytes(record), oldEntries = readRecord(oldBytes), nextEntries = new Map();
  // Every file any recorded output wrote, with its hash: what the build may replace, whichever entry made it.
  const owned = new Map();
  for (const old of oldEntries.values()) for (const saved of Object.values(old.outputs)) for (const [file, hash] of Object.entries(saved.files)) {
    const key = fileKey(file);
    owned.set(key, (owned.get(key) ?? new Set()).add(hash));
  }
  const inputs = new Set([manifest]);
  const keep = options.keep === undefined ? undefined : relative(options.keep, '--keep', true);
  // Resolve inputs for ownership even with --only: another entry's shared palette must never become an output.
  for (const entry of entries) {
    entry.selected = selected.has(entry.name);
    entry.pinned = spec.pixelbolt !== undefined;
    if (entry.kind !== 'preset') {
      const { disk, real } = await locate(entry.input, entry.field);
      inputs.add(disk);
      inputs.add(real);
    }
    if (keep && entry.selected) entry.keep = relative(path.posix.join(keep, `${entry.name}.json`), '--keep');
    for (const out of entry.outputs) if (folderOutput(out.kind)) await locate(out.dest, `${out.where}.${out.kind}`);
    const old = oldEntries.get(entry.name)?.outputs ?? {};
    for (const out of entry.outputs) {
      out.old = Object.hasOwn(old, out.key) ? old[out.key] : undefined;
      out.owned = owned;
      out.ownHashes = recordedHashes(out);
      out.root = directory;
      out.known = knownFiles(out);
    }
    try {
      const loaded = await loadInput(entry, directory, inputs);
      for (const out of entry.outputs) out.known = knownFiles(out, loaded);
      entry.loaded = loaded;
    } catch (error) { if (entry.selected) result.failed.push({ entry: entry.name, ...errorReply(fieldError(error, entry.field)) }); }
  }
  connectReferences(entries);
  // Module factories have now finished. Check paths against the current filesystem.
  locate = locations(directory);
  const realRecord = (await locate(RECORD, RECORD)).real;
  if ([...inputs].some(file => [record, realRecord].some(target => fileKey(file) === fileKey(target))) || (await sameFiles([record], [...inputs])).length) fail(RECORD, 'the build record would replace an input');
  inputs.add(record);
  inputs.add(realRecord);
  await checkClaims(entries, directory, inputs, locate, keep);
  for (const entry of entries.filter(e => e.selected && e.loaded)) {
    let needed = false;
    for (const out of entry.outputs) {
      try { if (await planOutput(entry, out, locate, version, options, result)) needed = true; }
      catch (error) { result.failed.push({ entry: entry.name, ...errorReply(fieldError(error, out.where)) }); }
    }
    if (needed) {
      try { await renderEntry(entry, directory, options, result); }
      catch (error) { result.failed.push({ entry: entry.name, ...errorReply(fieldError(error, entry.compile ? `${entry.where}.compile` : entry.field, entry.compile)) }); }
    } else if (keep) {
      // --keep asks for every selected entry's recipe: a source whose outputs are current is compiled for it, not rendered.
      try { prepareKeep(entry, directory, await makeRecipe(entry, directory, result.stats)); }
      catch (error) { result.failed.push({ entry: entry.name, ...errorReply(fieldError(error, entry.compile ? `${entry.where}.compile` : entry.field, entry.compile)) }); }
    }
  }
  const orphaned = orphans(entries, oldEntries, options.only);
  if (options.check) {
    // What the render names is claimed as build claims it, so a folder where a frame goes fails here as it does there.
    if (result.rendered.length) await checkClaims(entries, directory, inputs, locate, keep);
    for (const entry of entries) for (const out of entry.outputs) if (out.unrecorded && out.bytes) await checkUnrecorded(entry, out, locate, result);
    // What --check rendered was only to compare with: it wrote nothing, so the reply lists nothing as rendered.
    result.rendered.length = 0;
    for (const { entry, output } of orphaned) result.problems.push({ entry, output, reason: 'orphaned', message: 'recorded by an earlier build but no longer in the manifest; pixelbolt build drops it from the record and leaves its files' });
    return finish(result);
  }
  if (result.rendered.length) await checkClaims(entries, directory, inputs, locate, keep);
  // Extended manifests validate every output and its ownership before the first disk write.
  // Old manifests retain their documented independent-entry recovery behavior.
  const atomic = options.adopt || entries.some(entry => entry.extended);
  if (atomic && (result.failed.length || result.refused.length)) return finish(result);
  return withFileGroups(async groups => {
    const planned = atomic ? [] : undefined;
    for (const entry of entries) {
      const old = oldEntries.get(entry.name);
      if (!entry.selected) {
        if (old) nextEntries.set(entry.name, old);
        continue;
      }
      const outputs = Object.create(null);
      for (const out of entry.outputs) {
        let saved = out.old;
        if (out.bytes) {
          try { saved = await deliver(out, locate, options, result, version, groups, planned) ?? saved; }
          catch (error) { result.failed.push({ entry: entry.name, ...errorReply(fieldError(error, out.where)) }); }
        }
        if (saved) outputs[out.key] = saved;
      }
      if (Object.keys(outputs).length) nextEntries.set(entry.name, { outputs });
      if (entry.keepBytes) {
        try {
          const disk = (await locate(entry.keep, '--keep')).disk, before = await readBytes(disk);
          if (before && [entry.keepBytes, entry.legacyKeep].some(bytes => bytes && fileHash(entry.keep, before) === fileHash(entry.keep, bytes)))
            result.skipped.push(entry.keep);
          else if (before && !options.force) result.refused.push({ file: entry.keep, reason: 'existing', message: 'a different kept recipe is there; choose another --keep folder or pass --force' });
          else {
            const change = { disk, before, after: entry.keepBytes };
            if (planned) planned.push(change);
            else await applyChanges([change], groups);
            result.written.push(entry.keep);
          }
        } catch (error) { result.failed.push({ entry: entry.name, ...errorReply(fieldError(error, '--keep')) }); }
      }
    }
    for (const [name, old] of oldEntries) if (!entries.some(entry => entry.name === name) && options.only !== undefined) nextEntries.set(name, old);
    // An orphaned output leaves the record only in a run where nothing was refused or failed: until then its files are
    // still known as the build's, so renaming an entry while a file is refused never turns its outputs into strangers.
    const clean = !result.refused.length && !result.failed.length;
    // Adoption is a partial match operation. Only unrecorded differences may coexist
    // with independent matches. A malformed input or an edited recorded file aborts it.
    if (planned && !clean && !(options.adopt && !result.failed.length && result.refused.every(r => r.reason === 'unrecorded'))) {
      result.written.length = result.removed.length = result.adopted.length = 0;
      return finish(result);
    }
    if (planned?.length) await applyChanges(planned, groups);
    for (const { entry, output, saved } of orphaned) {
      result.orphaned.push({ entry, output });
      if (!clean) nextEntries.set(entry, { outputs: { ...nextEntries.get(entry)?.outputs, [output]: saved } });
    }
    const after = Buffer.from(recordText(nextEntries));
    if ((oldBytes || nextEntries.size) && (!oldBytes || fileHash(RECORD, oldBytes) !== fileHash(RECORD, after))) {
      try { await applyChanges([{ disk: record, before: oldBytes, after }], groups); }
      catch (error) { fail(RECORD, `could not save the build record (${writeFailure(error)}). Make the record and its directory writable, then run pixelbolt build again.`); }
    }
    return finish(result);
  });
}
