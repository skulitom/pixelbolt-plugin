// Serve the Pixelbolt tools over stdio. Only ping and cancellation bypass the queue.
// Read reusable tool state from disk and finish cleanup before dispatching the next call.
import { readFile, writeFile, appendFile, mkdir, mkdtemp, lstat, realpath, stat, rename, rm, copyFile, link, constants } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import childProcess from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import { PixelError, MAX_REQUEST_BYTES, CANVAS_SIDE, errorReply, isObject, meant, renderProject, inspectProject, briefCells, briefComparison } from './core.js';
import { createRevisionStore } from './revisions.js';
import { ensureOutputFolder, removeEmptyOutputFolders, writeFailure } from './write-group.js';
import { prepareStack } from './stack.js';
import { encodePNG } from './png.js';
import { writeBundle, embedBundleRecipe, outputSummary, describeAnimations, formatJSON } from './export.js';
import { spriteFrames, retexture, canvasTexture } from './godot.js';
import { shareLink } from './share.js';
import { briefCheck } from './check.js';
import { createSequence, createSceneSequence, figuresSummary } from './sequence.js';
import { compilePoses, draftViews, fields } from './authoring.js';
import { sceneImage } from './scene.js';
import { createSceneBundle, sceneGIF } from './scene-export.js';
import { resolveReferences, assertInside } from './resolve.js';
import { PNG_BYTES } from './import.js';
import { listPresets, briefListing, findListing, findPreset, loadPreset, presetNext, COMPILERS } from './presets.js';
import { TOPICS, SECTIONED, helpText, jsonTopic, isSchema, resolveTopic } from './help.js';
import { skillCommand } from './skill.js';
import { discoverRequest, discoverResult, completeResult } from './mcp-discover.js';
import { loadSkill } from './mcp-skills.js';
import { validateAction, compileAction, patchAction, inspectAction, renderAction, sceneViewAction, importAction, sequenceAction } from './actions.js';

const versions = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
// The server's instructions, sent by initialize and by server/discover (the 2026-07-28 handshake).
const instructions = 'Use Pixelbolt when the user wants pixel art: sprites and sprite sheets, tiles and tilesets, icons, pixel effects (fire, smoke, explosions, water, sparks) or short frame animations for a game or a video, saved as PNG, GIF, APNG or numbered frames. Do not use it for photos, vector logos or full-resolution illustrations. It runs locally, with no account and no API key. Call pixel_help for the JSON format. Use small grids and reusable symbols. Tools that take project return a recipe revision. Send that id as revision on later recipe calls. Call pixel_inspect to see every frame (grid: true reads exact pixels), pixel_patch to make targeted edits and check what changed, and pixel_render to export game-ready files: pass it expect (what the user asked for) and fix what its check reports. pixel_compile builds recipes from pose sources, autotile templates, particle and spell-shape effect sources, fluid sources (smoke, fire, explosions, magic, water), rigid-body sources (bouncing, toppling, things that hang and swing on ropes and hinges, flags and banners, territory matches) and normals sources (lighting passes derived from a colour recipe); start fire, smoke, explosions, splashes and spells from a preset (pixel_help topic presets, then pixel_compile with preset, plus size and frames for the canvas and frame count asked for). pixel_scene takes a scene manifest on each call. Its assets can reference recipes with {"revision": id}. It draws a still or, with gif, one looping GIF. Before you deliver, look and refine: compare the contact sheet from pixel_compile, pixel_inspect or pixel_render with what the request names (the subject and where it is, how it moves, its size and colours), fix the worst difference, and look again, at least twice for an effect or an animation; a preset the user named, as it ships, needs one look. A preset or first draft that passes expect has the right files, not yet the right picture.';
const UI_URI = 'ui://pixelbolt/viewer', UI_MIME = 'text/html;profile=mcp-app';
const pictureTools = new Set(['pixel_inspect', 'pixel_patch', 'pixel_compile', 'pixel_render', 'pixel_scene', 'pixel_import']);
const textContent = value => ({ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) });
const imageContent = ({ data, width, height }) => ({ type: 'image', mimeType: 'image/png', data: encodePNG(data, width, height).toString('base64') });
function viewSummary({ sheet: { data, ...sheet }, nativeSheet, grids, legend, cells, ...view }) {
  return { cells: briefCells(cells), ...view, sheet, ...(nativeSheet && { nativeSheet: { ...nativeSheet, data: undefined } }) };
}
// Rulers let an agent read grid coordinates without counting characters: a row per digit of the largest x, so a
// frame up to CANVAS_SIDE wide reads x 1000 apart from x 0.
function gridText({ region, legend, grids }) {
  const label = String(region.y + region.h - 1).length, xs = Array.from({ length: region.w }, (_, i) => region.x + i);
  const rulers = [1000, 100, 10, 1].filter(p => p === 1 || xs.at(-1) >= p).map(p => ' '.repeat(label + 2) + xs.map(x => (x >= p || p === 1 ? Math.floor(x / p) % 10 : ' ')).join(''));
  const parts = Object.values(legend).some(entry => entry.part !== undefined);
  const lines = [`${parts ? 'Part' : 'Palette'}-key grids for x ${region.x}–${region.x + region.w - 1}, y ${region.y}–${region.y + region.h - 1}. "." is ${parts ? 'empty' : 'transparent'}.`];
  for (const [symbol, entry] of Object.entries(legend)) lines.push(entry.part !== undefined ? `${symbol} = ${entry.part} ${entry.color}` : symbol === '?' ? `? = ${entry.colors} more colors without a symbol` : `${symbol} = ${entry.palette ? `palette "${entry.palette}" ${entry.color}` : `${entry.color}, not in the palette`}`);
  for (const { frame, rows } of grids) lines.push('', frame, ...rulers, ...rows.map((row, y) => `${String(region.y + y).padStart(label)}  ${row}`));
  return lines.join('\n');
}
// JSON-RPC clients normally send "id" before "params", so an oversized request's id is usually in its first bytes.
function leadingId(prefix) {
  const head = prefix.split('"params"')[0], match = /"id"\s*:\s*("(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?)/.exec(head);
  try { return match ? JSON.parse(match[1]) : null; } catch { return null; }
}
// Tool arguments nest a few levels deep (a scene holding recipes, a patch value holding a recipe). Handing a value to
// the worker copies it recursively, so a request of a few kilobytes nested thousands deep would overflow the stack.
export const MAX_ARGUMENT_DEPTH = 128;
function deeperThan(value, limit) {
  const stack = [[value, 1]];
  while (stack.length) {
    const [item, depth] = stack.pop();
    if (depth > limit) return true;
    for (const child of Object.values(item)) if (child !== null && typeof child === 'object') stack.push([child, depth + 1]);
  }
  return false;
}
// Some clients send an object or list argument as JSON text: agents that call a tool without loading its schema often
// pass the recipe as a string (P-041). Text that parses to the type the tool's schema declares is used as that value,
// and `parsed` names it so the reply can say so; other text in such an argument is an error that says what to send.
export function parseTextArguments(args, properties) {
  const parsed = [];
  for (const [key, value] of Object.entries(args)) {
    const type = properties[key]?.type;
    if (typeof value !== 'string' || (type !== 'object' && type !== 'array')) continue;
    const kind = type === 'array' ? 'a list' : 'an object';
    let json;
    try { json = JSON.parse(value); } catch (cause) { throw new PixelError(key, `expected ${kind}, got text that is not JSON (${cause.message}). Send ${key} as ${kind} itself, not inside a string${key === 'project' && /^\s*[a-f0-9]{12}\s*$/.test(value) ? '; to reuse a saved recipe, send its id as revision' : ''}`); }
    if (type === 'array' ? !Array.isArray(json) : json === null || typeof json !== 'object' || Array.isArray(json)) throw new PixelError(key, `expected ${kind}, got text holding ${Array.isArray(json) ? 'a list' : json === null ? 'null' : typeof json === 'object' ? 'an object' : `a ${typeof json}`}. Send ${key} as ${kind} itself, not inside a string`);
    args = { ...args, [key]: json };
    parsed.push(`${key} arrived as JSON text and was read as ${kind}`);
  }
  return { args, parsed };
}

// Check only the option shapes published in tools/list. Recipes, source formats and patch values
// use their domain validators, which can explain what a particular drawing or edit requires.
function checkOptionType(value, schema, path) {
  if (!schema || value === undefined) return;
  const variants = schema.oneOf ?? [schema];
  const typesOf = variant => variant.type === undefined ? (variant.enum ? ['string'] : []) : [variant.type].flat();
  const actual = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
  const matches = type => type === actual || (type === 'integer' && Number.isInteger(value));
  const variant = variants.find(spec => !typesOf(spec).length || typesOf(spec).some(matches));
  if (!variant) {
    const types = [...new Set(variants.flatMap(typesOf))];
    const form = { array: 'an array', object: 'an object', boolean: 'a boolean (true or false)', integer: 'an integer', number: 'a number', string: 'text' };
    throw new PixelError(path, 'expected ' + types.map(type => form[type]).join(' or ') + '; received ' + actual + (schema.description ? '. ' + schema.description : ''));
  }
  if (actual === 'array' && variant.items) value.forEach((item, i) => checkOptionType(item, variant.items, `${path}[${i}]`));
  if (actual === 'object' && (variant.properties || typeof variant.additionalProperties === 'object')) {
    for (const [key, item] of Object.entries(value)) {
      const child = Object.hasOwn(variant.properties ?? {}, key) ? variant.properties[key] : variant.additionalProperties;
      if (typeof child === 'object') checkOptionType(item, child, path + '.' + key);
    }
  }
}

const sequenceSummary = info => ({ directory: 'sequence', pattern: info.pattern, first: info.first, frames: info.frames, fps: info.fps.label, seconds: info.seconds, width: info.width, height: info.height, alpha: info.alpha, placement: info.placement, loop: info.loop, notes: info.notes, ffmpeg: info.commands });
// An MCP call writes at most this much sequence: the studio's download cap. Longer or larger shots go through
// `pixelbolt sequence`, which a person runs on purpose.
const SEQUENCE_BYTES = 512 * 1048576;
// And at most this many pixels of different frames from a bodies match, which a call draws in about half its time
// limit; a longer match is refused before it is simulated, naming the command line. (Bodies are drawn at the video's
// pixels, which costs about twice what enlarging the sprite sheet's did: at the 1.5e9 this was, a match it let in
// was simulated for 50 s and then stopped. 600 frames of the territory, crate-smash and blade-bloom presets at 1080 by
// 1920 take 34, 30 and 59 s; this lets in 241, 600 and 462 of them.)
const SEQUENCE_PIXELS = 0.5e9;
function checkSequenceSize(frames) {
  const total = [...frames.files.values()].reduce((sum, bytes) => sum + bytes.length, 0);
  if (total > SEQUENCE_BYTES) throw new PixelError('sequence', `these ${frames.info.frames} frames come to ${Math.ceil(total / 1048576)} MB, more than one call writes (${SEQUENCE_BYTES / 1048576} MB); lower the size, fps or seconds, or use the pixelbolt sequence command for longer shots`);
  return frames;
}
const withResolved = (summary, resolved) => resolved.length ? { ...summary, resolved } : summary;

// A single call owns one unique export folder. In a stdio session the protocol process allocates
// it so it can discard unfinished files after the tool process exits. Existing directories survive.
function exportFolder(directory) {
  const parents = new Set();
  let pending;
  return {
    async open(name) {
      await ensureOutputFolder(directory, parents);
      pending = await mkdtemp(path.join(directory, name + '-'));
      return pending;
    },
    async discard() {
      let problem;
      if (pending) {
        try { await rm(pending, { recursive: true, force: true }); }
        catch (cause) { problem = `Could not remove the incomplete export at ${pending}: ${writeFailure(cause)}.`; }
      }
      await removeEmptyOutputFolders(parents);
      return problem;
    }
  };
}

// Runs one tool call and returns its MCP result; every failure comes back as an isError result. startMCP runs it in a
// worker thread (mcp-worker.js), so a call that takes too long or runs out of memory can be stopped without stopping
// the server. Nothing is kept between calls except the revisions and output folders on disk.
export function createToolRunner({ directory, root, version, openExport, onCatalog, protectCopies = work => work(() => {}, () => {}) }) {
  const output = path.resolve(directory), store = createRevisionStore(output);
  function storageFailure(error) {
    if (!error.code) throw error;
    const reason = ['ENOTDIR', 'EEXIST'].includes(error.code) ? 'a file occupies part of the directory path' : writeFailure(error);
    throw new PixelError('--out', `MCP storage at ${output} could not be used: ${reason}. Restart the server with --out set to a writable directory for revisions and exports.`);
  }
  const read = id => store.read(id).catch(storageFailure);
  // The files a revision's recipe references (palettes and assets) are kept beside it as absolute paths, so saveAs
  // never writes over them, even when the recipe comes back as a revision through a server with another root. One
  // JSON string per line, only ever appended to, so servers sharing an export directory never drop each other's
  // entries; a damaged line is skipped.
  const sourcesFile = id => path.join(output, '.revisions', `${id}.sources`);
  const sourcesOf = async id => {
    let text;
    try { text = await readFile(sourcesFile(id), 'utf8'); } catch (error) { if (error.code === 'ENOENT') return []; storageFailure(error); }
    return [...new Set(text.split('\n').flatMap(line => { try { const item = JSON.parse(line); return typeof item === 'string' ? [item] : []; } catch { return []; } }))];
  };
  const keep = async (recipe, sources) => {
    // Each file as named and as resolved, so a link that is later removed or moved still leaves the real file named.
    const named = sources.map(file => path.resolve(root, file)), resolved = await Promise.all(named.map(file => canonical(file).catch(() => file)));
    const id = await store.remember(recipe).catch(storageFailure), known = new Set(await sourcesOf(id)), added = [...new Set([...named, ...resolved])].filter(item => !known.has(item));
    // Each append starts on a new line, so one cut short by a crash spoils only itself.
    if (added.length) await appendFile(sourcesFile(id), '\n' + added.map(item => JSON.stringify(item)).join('\n') + '\n').catch(storageFailure);
    return id;
  };
  const relativeToRoot = files => files.map(file => path.relative(root, file).split(path.sep).join('/'));
  // Inline file references are resolved inside the root; revisions store the resolved recipe, so they stay immutable.
  const recipeFrom = async (project, revision, source = false) => {
    if ((project === undefined) === (revision === undefined)) throw new PixelError('arguments', 'send either project or revision');
    // A source where a recipe goes (a sourceRevision sent as the revision, say) is told what to send, not which of its
    // fields a recipe lacks. `source`: the call reads a source too (a stack's socket rotation or pose sheet).
    const drawn = recipe => {
      if (!source && typeof recipe?.format === 'string' && Object.hasOwn(COMPILERS, recipe.format)) throw new PixelError(project === undefined ? 'revision' : 'project.format', `this is a ${recipe.format} source, not a recipe: pixel_compile it, then send the revision that returns`);
      return recipe;
    };
    if (project === undefined) { const recipe = drawn(await read(revision)); return { recipe, resolved: [], sources: await sourcesOf(revision) }; }
    const { document, files } = await resolveReferences(project, { baseDir: root, root }), resolved = relativeToRoot(files);
    return { recipe: drawn(document), resolved, sources: resolved };
  };
  // saveAs: copies of chosen export files at the paths the user named, inside the server root. Everything is checked
  // before anything is written, on real paths (symbolic links and junctions resolved): a file this export lacks, a
  // changed file type, a path outside the root or inside the revision store, the palette and asset files the recipe
  // references (as the CLI's exports never write over them), one file named
  // twice, one path inside another, or an existing file without overwrite.
  // Windows and macOS file systems ignore case by default, so `hero.png` and `HERO.png` are one file there.
  const fold = name => (process.platform === 'win32' || process.platform === 'darwin' ? name.toLowerCase() : name);
  const inside = (parent, child) => { const relative = path.relative(fold(parent), fold(child)); return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)); };
  // Only a missing file counts as missing: any other error (a null byte, no permission) stops the call.
  const entry = target => lstat(target).catch(error => { if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null; throw error; });
  const nearest = async target => {
    let folder = target;
    while (!(await entry(folder))) {
      if (path.dirname(folder) === folder) throw new PixelError('saveAs', `${folder} does not exist`);
      folder = path.dirname(folder);
    }
    return folder;
  };
  // Names Windows can't create (or would quietly change): reserved characters, device names, a trailing dot or space.
  const windowsName = part => /[<>:"|?*]/.test(part) || /^(con|prn|aux|nul|com[0-9\u00b9\u00b2\u00b3]|lpt[0-9\u00b9\u00b2\u00b3])(\..*)?$/i.test(part) || /[. ]$/.test(part);
  const canonical = async target => { const folder = await nearest(target); return path.join(await realpath(folder), path.relative(folder, target)); };
  // The root can be a whole home folder (the desktop bundle's default), so saveAs writes only art: PNG, GIF and the JSON
  // and Godot SpriteFrames, TileSets and CanvasTextures that describe it, never to a hidden name (settings live in
  // .config, .vscode, .claude.json), and overwrite replaces a JSON file only if it is a recipe, atlas or sequence (an
  // object with frames), never a settings file, and a .tres only if it is the same kind of resource (a SpriteFrames, a
  // TileSet or a CanvasTexture, each only by its own kind), never a project's other resources.
  const SAVED_TYPES = ['.png', '.gif', '.json', '.tres', '.tsx'];
  const hidden = relative => relative.split(path.sep).some(part => part.startsWith('.'));
  // Where a home folder keeps app settings without a leading dot.
  const SETTINGS = { win32: 'AppData', darwin: 'Library' }[process.platform];
  // Whether an existing file is the kind a save may replace: its text, judged by `is`. One too large to read, unreadable
  // or not that kind of text is not.
  const fileIs = async (file, size, is) => { if (size > MAX_REQUEST_BYTES) return false; try { return is(await readFile(file, 'utf8')); } catch { return false; } };
  const spriteJSON = (file, size) => fileIs(file, size, text => { const value = JSON.parse(text); return value !== null && typeof value === 'object' && !Array.isArray(value) && Object.hasOwn(value, 'frames'); });
  const godotResource = (file, size, type) => fileIs(file, size, text => new RegExp(`^\\[gd_resource type="${type}"[ \\]]`).test(text));
  const tiledTileset = (file, size) => fileIs(file, size, text => /^﻿?(?:<\?xml[^>]*\?>\s*)?<tileset[\s>]/.test(text));
  // The Godot project a path is in: the nearest folder above it with a project.godot. Godot loads textures only from
  // inside its project, so a saved .tres there needs its sheet there too. The search may pass above the root, so a
  // folder it can't read counts as having none.
  const godotProject = async folder => {
    for (let at = folder; ; at = path.dirname(at)) {
      if ((await lstat(path.join(at, 'project.godot')).catch(() => null))?.isFile()) return at;
      if (path.dirname(at) === at) return null;
    }
  };
  // A saved atlas names its sheet in meta.image, which loadSpriteSheet() and browsers read as a URL relative to the
  // atlas. A name reads back as itself only if every part of it survives that: #, ? and % cut it short or decode it,
  // a backslash becomes a separator, and spaces at either end are dropped.
  const imagePath = (atlasPath, sheetPath) => path.relative(path.dirname(atlasPath), sheetPath).split(path.sep).join('/');
  const readsAsURL = image => image.split('/').every(part => {
    if (part === '..') return true;
    try { return part !== '' && part !== '.' && decodeURIComponent(new URL(part, 'http://host/').pathname.slice(1)) === part && !/[?#]/.test(part); }
    catch { return false; }
  });
  const planSaves = async (saveAs, overwrite, bundle, gifs, animation, sequence, inputs) => {
    if (saveAs === undefined) return [];
    if (saveAs === null || typeof saveAs !== 'object' || Array.isArray(saveAs) || !Object.keys(saveAs).length) throw new PixelError('saveAs', 'expected an object such as { "sheet": "assets/hero.png", "gif": "assets/hero.gif" }');
    const { project } = bundle, base = path.resolve(root), realBase = await realpath(base), store = await canonical(path.join(path.resolve(directory), '.revisions')), exportDirectory = await canonical(path.resolve(directory));
    // A source that can't be resolved any more (a disconnected drive, a dangling link) is compared as written.
    const own = await Promise.all(inputs.map(file => canonical(path.resolve(root, file)).catch(() => path.resolve(root, file))));
    const names = Object.keys(project.animations), only = animation ?? (names.length === 1 ? names[0] : undefined);
    const aliases = { sheet: `${project.name}.png`, atlas: `${project.name}.atlas.json`, godot: `${project.name}.tres`, tileset: `${project.name}.tileset.tres`, tiled: `${project.name}.tsx`, recipe: `${project.name}.pixel.json`, gif: `gifs/${only}.gif`, apng: `animations/${only}.png` };
    // The home folder's settings folder is off limits, unless the root itself is inside it.
    const settings = SETTINGS ? [path.join(os.homedir(), SETTINGS)] : [];
    if (settings.length) settings.push(await realpath(settings[0]).catch(() => settings[0]));
    const guarded = settings.filter(folder => !inside(folder, base) && !inside(folder, realBase));
    const plan = [], seen = new Set();
    for (const [key, target] of Object.entries(saveAs)) {
      const where = `saveAs.${key}`;
      // Stills have no SpriteFrames, animated PNGs or GIFs, and their flipbook is no animation to name.
      if (project.stills && (['godot', 'gif', 'apng'].includes(key) || /^(?:gifs|animations)\//.test(key))) throw new PixelError(where, `the frames are stills ("animations": {}), so this export has no SpriteFrames, animated PNGs or GIFs: save sheet, atlas or a still's own PNG, such as frames/${project.frames[0].name}.png`);
      if ((key === 'gif' || key === 'apng') && only === undefined) throw new PixelError(where, `the project has ${names.length} animations: pass animation, or name the file, such as ${key === 'gif' ? `gifs/${names[0]}.gif` : `animations/${names[0]}.png`}`);
      const file = Object.hasOwn(aliases, key) ? aliases[key] : key;
      const bytes = file.startsWith('gifs/') ? gifs.find(item => `gifs/${item.animation}.gif` === file)?.data : file.startsWith('sequence/') ? sequence?.files.get(file.slice(9)) : bundle.files.get(file);
      if (!bytes && (key === 'tileset' || key === 'tiled')) throw new PixelError(where, `this export has no ${key === 'tiled' ? 'Tiled tileset' : 'Godot TileSet'}: only a recipe whose frames are an autotile set (compiled from a pixelforge-autotile source) or whose frames have a tile field has one`);
      if (!bytes && (key === 'godot' || key === 'apng') && bundle.files.has(`${project.name}.tileset.tres`)) throw new PixelError(where, 'this export is a tile set with no animations of its own, so it has no SpriteFrames or animated PNGs: save tileset, the Godot TileSet, and sheet');
      if (!bytes && project.stillTiles && file.startsWith('gifs/')) throw new PixelError(where, 'this tile set has no named animation to save as a GIF: save sheet or a tile PNG, or list the frames to play under "animations"');
      if (!bytes) throw new PixelError(where, `this export has no ${file}; use ${(project.stills || project.stillTiles) ? 'sheet, atlas, tileset, tiled, recipe' : 'sheet, atlas, godot, tileset, tiled, recipe, gif, apng'} or a file it lists, such as frames/${project.frames[0].name}.png`);
      if (/\.(css|html)$/i.test(file)) throw new PixelError(where, `${file} loads other export files by relative path, so a copy elsewhere would show nothing: save the files it uses (sheet, atlas, animations) instead, and keep ${file} in the export folder`);
      const type = path.extname(file).toLowerCase();
      if (!SAVED_TYPES.includes(type)) throw new PixelError(where, `saveAs copies PNG, GIF and JSON files and the Godot .tres and Tiled .tsx (sheet, atlas, godot, tileset, tiled, recipe, GIFs, animations, frames, sequence frames): keep ${file} in the export folder`);
      if (typeof target !== 'string' || !target.trim()) throw new PixelError(where, 'expected a path such as "assets/hero.png"');
      if (path.extname(target).toLowerCase() !== type) throw new PixelError(where, `${file} is a ${type} file: give a path ending in ${type}`);
      if (/[\u0000-\u001f]/.test(target)) throw new PixelError(where, 'contains a control character');
      const destination = path.resolve(base, target);
      if (!inside(base, destination) || destination === base) throw new PixelError(where, `must stay inside ${base}`);
      if (process.platform === 'win32' && path.relative(base, destination).split(path.sep).some(windowsName)) throw new PixelError(where, `${target} is not a name Windows can create: no < > : " | ? *, no device names such as con or nul, and no dot or space at the end of a name`);
      // Reject non-files (including dangling symlinks) before realpath so a broken link gives a clean PixelError.
      const existing = await entry(destination);
      if (existing && !existing.isFile()) throw new PixelError(where, `${destination} exists and is not a file`);
      // The nearest folder that exists must be a folder, and the real path inside the root and outside the store.
      const folder = await nearest(path.dirname(destination)), real = await canonical(destination);
      if (!(await stat(await realpath(folder))).isDirectory()) throw new PixelError(where, `${folder} is a file, not a folder`);
      if (!inside(realBase, real) || fold(real) === fold(realBase)) throw new PixelError(where, `must stay inside ${base}`);
      if (inside(store, real)) throw new PixelError(where, 'must not be inside the revision store');
      if (inside(real, exportDirectory)) throw new PixelError(where, `must not be the export directory ${path.resolve(directory)} or a folder above it`);
      if (hidden(path.relative(base, destination)) || hidden(path.relative(realBase, real))) throw new PixelError(where, `${target} is or is inside a hidden file or folder (a name starting with "."): saveAs writes only visible files`);
      if (guarded.some(folder => inside(folder, destination) || inside(folder, real))) throw new PixelError(where, `${target} is inside ${guarded[0]}, where apps keep their settings: saveAs writes only art`);
      // Like the CLI's exports, never over the files this render was made from, even with overwrite.
      if (own.some(input => fold(input) === fold(real))) throw new PixelError(where, `${target} is a palette or asset file this recipe references; choose another name`);
      if (existing && overwrite !== true) throw new PixelError(where, `${destination} already exists: choose a new name, or pass "overwrite": true to replace it`);
      if (existing && type === '.json' && !(await spriteJSON(destination, existing.size))) throw new PixelError(where, `${destination} is not a recipe, atlas or sequence (a JSON object with frames), so overwrite won't replace it: choose a new name`);
      const resource = file.endsWith('.tileset.tres') ? 'TileSet' : file.endsWith('.canvas.tres') ? 'CanvasTexture' : 'SpriteFrames';
      if (existing && type === '.tres' && !(await godotResource(destination, existing.size, resource))) throw new PixelError(where, `${destination} is not a Godot ${resource} resource, so overwrite won't replace it: choose a new name`);
      if (existing && type === '.tsx' && !(await tiledTileset(destination, existing.size))) throw new PixelError(where, `${destination} is not a Tiled tileset, so overwrite won't replace it: choose a new name`);
      const id = fold(real);
      if (seen.has(id)) throw new PixelError(where, `${target} is named twice`);
      const clash = [...seen].find(other => inside(other, id) || inside(id, other));
      if (clash !== undefined) throw new PixelError(where, `${target} and another saveAs path would need one to be a folder of the other`);
      seen.add(id);
      plan.push({ key, target, file, destination, bytes, replaced: Boolean(existing) });
    }
    // A saved atlas, .tres or .tsx names the sheet it describes relative to itself (Godot and Tiled read it from the
    // file's own folder): a saved sheet, the one in its own folder first, or else the export folder's, whose name is
    // only known once that folder exists (null here). An export with a normal pass has a CanvasTexture, which names
    // the sheet and its normal map, and its SpriteFrames draws through that. So a saved CanvasTexture names a normal
    // map too, by the same rule (item.normal), and that export's saved SpriteFrames names a CanvasTexture saved in the
    // same call in place of the sheet; with none saved it names the plain sheet, which no light shades, and its entry
    // in the reply says so (item.note).
    const copies = ending => plan.filter(item => item.file === project.name + ending);
    const sheets = copies('.png'), normals = copies('.normal_y_up.png'), canvases = copies('.canvas.tres');
    const named = [['atlas', ['.atlas.json']], ['.tres', ['.tres', '.tileset.tres', '.canvas.tres']], ['.tsx', ['.tsx']]];
    for (const [kind, endings] of named) for (const item of plan.filter(each => endings.some(ending => each.file === project.name + ending))) {
      const beside = saved => saved.find(each => fold(path.dirname(each.destination)) === fold(path.dirname(item.destination))) ?? saved[0];
      const lit = item.file === `${project.name}.tres` && bundle.files.has(`${project.name}.canvas.tres`), canvas = lit ? beside(canvases) : undefined;
      // The textures the file names: for each, its saved copy (if any), its export file and the save that adds a copy.
      const textures = [canvas ? { what: 'CanvasTexture', copy: canvas, save: `saveAs.${project.name}.canvas.tres` } : { what: 'sheet', copy: beside(sheets), file: `${project.name}.png`, save: 'saveAs.sheet' }];
      if (item.file === `${project.name}.canvas.tres`) textures.push({ what: 'normal map', copy: beside(normals), file: `${project.name}.normal_y_up.png`, save: `saveAs.${project.name}.normal_y_up.png` });
      item.rebase = textures[0].copy ? textures[0].copy.destination : null;
      if (textures[1]) item.normal = textures[1].copy ? textures[1].copy.destination : null;
      if (lit && !canvas) item.note = `draws the plain sheet, without the normal map's lighting: to keep it lit, save ${project.name}.canvas.tres and ${project.name}.normal_y_up.png with it`;
      for (const { what, copy, file, save } of textures) {
        // The export folder is <directory>/<name>-<6 letters or digits>, so its own name can't add these characters.
        const target = copy ? copy.destination : path.join(path.resolve(directory), `${project.name}-x`, file);
        if (path.isAbsolute(path.relative(path.dirname(item.destination), target))) throw new PixelError(`saveAs.${item.key}`, `the ${kind} is on another drive than the export folder, so it can't name the export's ${what}: save the ${what} too, such as ${save}`);
        if (kind === 'atlas') {
          const image = imagePath(item.destination, target);
          if (!readsAsURL(image)) throw new PixelError(`saveAs.${item.key}`, `the atlas would name its sheet as ${image}, which reads as another name when it is loaded as a URL: choose a sheet path${copy ? '' : ' in saveAs, or an export directory,'} without #, ?, %, backslashes or spaces at either end of a name`);
        }
        if (kind === '.tres') {
          const godotFolder = await godotProject(path.dirname(item.destination));
          if (godotFolder && !inside(godotFolder, target)) throw new PixelError(`saveAs.${item.key}`, `${item.destination} is in the Godot project ${godotFolder}, but its ${what} ${copy ? `${copy.destination} is` : 'would stay in the export folder,'} outside it, and Godot loads textures only from inside the project: save the ${what} into the project too, such as ${save}`);
        }
      }
    }
    return plan;
  };
  // The bytes a saved .tsx gets: its image named relative to it, with / separators.
  const rebasedTiled = (bytes, tsxPath, sheetPath) => {
    const image = imagePath(tsxPath, sheetPath).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
    return Buffer.from(Buffer.from(bytes).toString('utf8').replace(/(<image source=")[^"]*(")/, (_, open, close) => `${open}${image}${close}`));
  };
  // The bytes a saved .tres gets: its sheet named relative to it, with / separators. (A SpriteFrames takes a saved
  // CanvasTexture as its sheet, and a CanvasTexture names its normal map as it does its sheet.)
  const rebasedSpriteFrames = (atlas, tresPath, sheetPath) => Buffer.from(spriteFrames(atlas.metadata, { image: imagePath(tresPath, sheetPath) }).text);
  const rebasedTileSet = (bytes, tresPath, sheetPath) => Buffer.from(retexture(Buffer.from(bytes).toString('utf8'), imagePath(tresPath, sheetPath)));
  const rebasedCanvasTexture = (tresPath, sheetPath, normalPath) => Buffer.from(canvasTexture({ diffuse: imagePath(tresPath, sheetPath), normal: imagePath(tresPath, normalPath) }));
  // The bytes a saved atlas gets: its meta.image pointing at the given sheet, relative to the atlas, with / separators.
  const rebasedAtlas = (bytes, atlasPath, sheetPath) => {
    const atlas = JSON.parse(Buffer.from(bytes).toString('utf8'));
    atlas.meta = { ...atlas.meta, image: imagePath(atlasPath, sheetPath) };
    return Buffer.from(JSON.stringify(atlas, null, 2) + '\n');
  };
  // Every copy is first written to a temporary file beside its destination, so a write that fails leaves no copy and
  // replaces nothing. Then each goes in place under the staged file's own identity: a new file is linked in (copied
  // where links aren't supported) only if nothing is there yet; a file being replaced first gets a second name (a hard
  // link, or a copy) holding its old bytes, and the new file is renamed over it in one step, so the destination is
  // never missing, even if the call is stopped, and a hard link to the old file keeps the old bytes. If a step fails,
  // what this call put in place is undone (replaced files get their old bytes back, new copies are removed), but only
  // where the file is still the one it placed, so another server's later write is never undone; a backup that can't
  // be put back is kept, and the error names it. The error is the entry that could not be written, by the key and
  // path the caller gave, and why in a few words: the system's own message names the temporary files.
  const temporaryIn = folder => path.join(folder, `.pixelbolt-${randomUUID()}.tmp`);
  const identity = async file => { const info = await stat(file, { bigint: true }).catch(() => null); return info && `${info.dev}:${info.ino}`; };
  const REFUSALS = { EACCES: 'no permission to write there', EPERM: 'no permission to write there, or the file is open in another program', EBUSY: 'the file is open in another program', EROFS: 'the disk is read-only', ENOSPC: 'the disk is full', EDQUOT: 'the disk quota is used up', EEXIST: 'a file appeared there after the paths were checked', ENOENT: 'its folder went missing after the paths were checked', ENOTDIR: 'a folder in it became a file after the paths were checked' };
  const whyNot = (error, destination) => {
    // Windows reports a name it can't hold as a missing file. It counts UTF-16 units, other systems bytes.
    const long = part => (process.platform === 'win32' ? part.length : Buffer.byteLength(part)) > 255;
    if (error.code === 'ENAMETOOLONG' || destination.split(path.sep).some(long)) return 'a name in it is too long for the disk';
    return REFUSALS[error.code] ?? (error.code ? `${/^\w+: ([^,]+)/.exec(error.message)?.[1] ?? 'the system refused it'}, ${error.code}` : error.message);
  };
  const writeSaves = async (saves, replace, bytesOf, beforePublish, checkCancelled) => {
    const staged = [], placed = [], backups = new Set(), kept = [], folders = new Set();
    let writing;
    try {
      for (const item of saves) {
        writing = item;
        await ensureOutputFolder(path.dirname(item.destination), folders);
        staged.push(temporaryIn(path.dirname(item.destination)));
        await writeFile(staged.at(-1), bytesOf(item), { flag: 'wx' });
        checkCancelled();
      }
      await beforePublish();
      for (const [index, item] of saves.entries()) {
        writing = item;
        // A rename or link keeps the file's identity, so it is known before anyone else can touch the destination.
        let mine = await identity(staged[index]), backup = null;
        if (!replace) {
          try { await link(staged[index], item.destination); }
          catch (error) {
            if (error.code === 'EEXIST') throw error;
            await copyFile(staged[index], item.destination, constants.COPYFILE_EXCL);
            mine = await identity(item.destination);
          }
        } else {
          if (await entry(item.destination)) {
            backup = temporaryIn(path.dirname(item.destination));
            await link(item.destination, backup).catch(() => copyFile(item.destination, backup, constants.COPYFILE_EXCL));
            backups.add(backup);
          }
          await rename(staged[index], item.destination);
        }
        placed.push({ destination: item.destination, backup, mine });
        checkCancelled();
      }
    } catch (error) {
      for (const step of placed.reverse()) {
        if (step.mine === null || await identity(step.destination) !== step.mine) continue;
        try { if (step.backup) await rename(step.backup, step.destination); else await rm(step.destination, { force: true }); }
        catch { kept.push(step); }
      }
      const left = kept.map(step => (step.backup ? `${step.destination} could not be put back: its old bytes are kept at ${step.backup}` : `${step.destination} was written and could not be removed`));
      throw new PixelError(`saveAs.${writing.key}`, `${writing.target} could not be written (${whyNot(error, writing.destination)}), so ${left.length ? `the other saveAs files were undone, but ${left.join('; ')}` : 'no saveAs file was written or changed'}`);
    } finally {
      const keep = new Set(kept.map(step => step.backup));
      await Promise.all([...staged, ...[...backups].filter(file => !keep.has(file))].map(file => rm(file, { force: true })));
      await removeEmptyOutputFolders(folders);
    }
  };
  return async function runTool(name, args, ui = false) {
    const local = openExport ? null : exportFolder(output);
    let pendingFolder;
    const newFolder = async label => {
      pendingFolder = await (openExport ?? local.open)(label).catch(storageFailure);
      return pendingFolder;
    };
    try {
      const properties = tools.find(tool => tool.name === name)?.inputSchema.properties;
      for (const [key, value] of Object.entries(args)) {
        if (!properties || !Object.hasOwn(properties, key)) continue;
        // Help's name and search readers give examples of the text they accept.
        if (name === 'pixel_help' && properties[key].type === 'string') continue;
        // The compact scene and compile listings refer to render's sequence fields. Their readers also check which apply.
        checkOptionType(value, key === 'sequence' ? sequenceInput : properties[key], key);
      }
      // Keep PNG encoding and the viewer modules out of ordinary calls, including clients without MCP Apps.
      const preview = ui && pictureTools.has(name) ? (await import('./mcp-preview.js')).previewMeta : null;
      const { project: spec, revision, changes, ...options } = args;
      if (name === 'pixel_help') {
        if (args.name !== undefined && typeof args.name !== 'string') throw new PixelError('name', 'expected text: a preset\'s name, a section heading or a word to find, or a schema path such as effects.bodies');
        // (A word that is another topic's part, `terrain`, is read as that topic and part.)
        { const [topic, part] = resolveTopic(args.topic, args.name); if (topic !== args.topic) { args.topic = topic; if (part !== undefined) args.name = part; } }
        // Markdown topics come back as written (the guide and workflow with their sections listed first); JSON ones without the files' indentation.
        if (args.topic !== undefined && !TOPICS.includes(args.topic)) throw new PixelError('topic', `expected one of ${TOPICS.join(', ')}`);
        if (args.name !== undefined && args.topic !== 'preset' && !SECTIONED.has(args.topic) && !isSchema(args.topic)) throw new PixelError('name', 'name goes with topic "preset" (the preset whose source to return), "guide", "workflow" and "craft" (the section to return) or a schema topic (the part to return, such as "effects")');
        if (args.full !== undefined && args.topic !== 'presets') throw new PixelError('full', 'full goes with topic "presets" (every preset\'s file and animations)');
        if (args.find !== undefined && (args.topic !== 'presets' || args.full)) throw new PixelError('find', 'find goes with topic "presets", without full (the presets a few words match)');
        if (args.topic === 'presets') {
          const reply = listing => {
            const body = args.find !== undefined ? findListing(listing, args.find) : args.full ? listing : briefListing(listing);
            if (listing.note && !body.note) body.note = listing.note;
            return { content: [textContent(body)] };
          };
          return reply(await listPresets({ cache: path.join(output, '.presets'),
            ...(onCatalog && { onCatalog: listing => onCatalog(reply(listing)) }) }));
        }
        if (args.topic === 'preset') {
          const entry = await findPreset(args.name, 'name', true), { source, inlined } = await loadPreset(entry);
          return { content: [textContent({ name: entry.name, file: `examples/${entry.file}`, ...(inlined.length && { inlined }), next: presetNext(entry), source })] };
        }
        const text = await helpText(args.topic, args.name);
        // A schema's outline is text; the schema, a part of it and the example are JSON, sent without indentation.
        return { content: [textContent(jsonTopic(args.topic) && /^\s*[{[]/.test(text) ? JSON.parse(text) : text)] };
      } else if (name === 'pixel_validate') {
        const { recipe, resolved, sources } = await recipeFrom(spec, revision), { project, summary, frameGrid: grid } = validateAction(recipe, { fps: options.fps });
        const { name: _name, ...rest } = summary;
        return { content: [textContent(withResolved({ ok: true, revision: await keep(recipe, sources), ...rest, timing: briefCells(project.frames.map(({ name, duration }) => ({ name, duration }))), ...(grid && { frameGrid: grid }) }, resolved))] };
      } else if (name === 'pixel_inspect') {
        const { layers, reference, beside, palette, source, rotate, poseSheet, metadata: suppliedMetadata, speed, ground, ...inspection } = options;
        let recipe, resolved, sources, inspectionSource, metadata = suppliedMetadata, poseWarnings = [];
        const walks = inspection.view === 'walks';
        if (walks) for (const key of Object.keys(options)) if (!['view', 'source', 'metadata', 'scale', 'background'].includes(key))
          throw new PixelError(key, 'walks reviews every phase of every walk and takes only scale and background alongside the source or compiled recipe with metadata');
        if (poseSheet !== undefined) {
          for (const key of Object.keys(options)) if (!['poseSheet', 'source', 'scale', 'background'].includes(key))
            throw new PixelError(key, 'poseSheet takes scale and background alongside the source or its revision');
        }
        if (source !== undefined) {
          if (spec !== undefined || revision !== undefined || suppliedMetadata !== undefined) throw new PixelError('arguments', 'source replaces project, revision and metadata');
          const input = await resolveReferences(source, { baseDir: root, root });
          resolved = sources = relativeToRoot(input.files);
          if (walks) inspectionSource = input.document;
          if (rotate !== undefined || poseSheet !== undefined) recipe = input.document;
          else if (input.document?.format === 'pixelforge-stack') throw new PixelError('rotate', 'send rotate to inspect a socket, poseSheet for named poses, or use pixel_compile for the authored turntable');
          else ({ recipe, metadata, warnings: poseWarnings = [] } = compilePoses(input.document));
        } else {
          const motionRevision = revision !== undefined && (walks || inspection.view === 'motion');
          ({ recipe, resolved, sources } = await recipeFrom(spec, revision, rotate !== undefined || poseSheet !== undefined || motionRevision));
          if (motionRevision && recipe.format === 'pixelforge-poses') {
            if (suppliedMetadata !== undefined) throw new PixelError('metadata', 'this pose source revision supplies its own metadata');
            if (walks) inspectionSource = recipe;
            ({ recipe, metadata, warnings: poseWarnings = [] } = compilePoses(recipe));
          } else if (motionRevision && Object.hasOwn(COMPILERS, recipe?.format ?? '')) {
            throw new PixelError('revision', `this is a ${recipe.format} source revision; ${walks ? 'view: walks' : 'view: motion'} reviews character poses or compiled recipes`);
          }
        }
        if (poseSheet !== undefined) {
          if (spec !== undefined || recipe?.format !== 'pixelforge-stack') throw new PixelError('poseSheet', 'send a sprite stack as source, or its sourceRevision as revision');
          inspectionSource = recipe;
          recipe = prepareStack(inspectionSource).poseStudy(poseSheet);
        } else if (rotate !== undefined) {
          fields(rotate, ['socket', 'heading', 'degrees'], 'rotate');
          if (spec !== undefined || recipe?.format !== 'pixelforge-stack') throw new PixelError('rotate', 'send a sprite stack as source, or its sourceRevision as revision');
          if (inspection.view === 'motion') throw new PixelError('rotate', 'motion review uses character poses; omit view: motion for a socket rotation');
          inspectionSource = recipe;
          recipe = prepareStack(inspectionSource).rotationStudy(rotate.heading, rotate.socket).recipe(rotate.degrees);
        }
        const isMotion = !walks && poseSheet === undefined && inspection.view === 'motion';
        if (isMotion && (layers !== undefined || reference !== undefined || beside !== undefined)) throw new PixelError('arguments', 'motion review uses the complete animation; omit layers, reference and beside');
        if (!walks && poseSheet === undefined && !isMotion && (speed !== undefined || ground !== undefined || suppliedMetadata !== undefined || inspection.track !== undefined)) throw new PixelError('arguments', 'speed, ground and track require view: motion; metadata needs motion or walks');
        const { view: _mode, ...modeOptions } = inspection;
        if (beside !== undefined && (!Array.isArray(beside) || !beside.length || beside.length > 8)) throw new PixelError('beside', 'expected an array of 1 to 8 revision ids');
        const readRecipeRevision = async (id, where) => {
          const doc = await read(id);
          if (Object.hasOwn(COMPILERS, doc?.format ?? '')) throw new PixelError(where, `revision ${id} is a ${doc.format} sourceRevision; pass the compiled recipe revision instead`);
          return doc;
        };
        const besideItems = beside === undefined ? [] : await Promise.all(beside.map(async (id, i) => ({ id, recipe: await readRecipeRevision(id, `beside[${i}]`) })));
        const referenceDoc = reference === undefined ? undefined : await readRecipeRevision(reference, 'reference');
        const inspected = inspectAction(recipe, {
          layers,
          walks,
          poseSheet,
          motion: isMotion ? { ...modeOptions, ...(speed !== undefined && { speed }), ...(ground !== undefined && { ground }) } : undefined,
          inspection: walks ? modeOptions : inspection,
          metadata,
          reference: referenceDoc,
          beside: besideItems,
          palette: palette === true,
          call: 'mcp',
          formatBesideName: (item, other) => `${other.name} ${item.id}`,
          formatBesideError: (item, other, error) => new PixelError(error.path ?? 'beside', `revision ${item.id} (${other.name}): ${error.message}`)
        });
        const { project, drawn: view, comparison } = inspected;
        const content = [textContent(withResolved({ ok: true, revision: await keep(recipe, sources), ...(inspectionSource && { sourceRevision: revision ?? await keep(inspectionSource, sources) }), name: project.name, width: project.width, height: project.height, frames: project.frames.length, ...describeAnimations(project, recipe), ...viewSummary(view), ...(inspected.palette && { palette: inspected.palette }), warnings: [...poseWarnings, ...project.warnings] }, resolved)), imageContent(view.sheet)];
        if (view.nativeSheet) content.push(imageContent(view.nativeSheet));
        if (view.grids) content.push(textContent(gridText(view)));
        if (reference !== undefined) {
          const { image, ...report } = comparison;
          content.push(textContent({ reference, comparison: briefComparison(report), ...(image && { comparisonImage: { region: image.region, frames: image.frames, omitted: image.omitted ?? 0 } }) }));
          if (image) content.push(imageContent(image.sheet));
        }
        // The player plays the project only when the inspection shows it as it plays (all frames or one animation, any
        // zoom or backdrop); a selection, region, review mode, grid, guide or comparison shows the inspection's own image.
        const playable = poseSheet === undefined && reference === undefined && beside === undefined && Object.entries(inspection).every(([key, value]) => ['animation', 'scale', 'background', 'maxCells', 'native'].includes(key) || (key === 'view' && value === 'color'));
        return {
          content, ...(preview && (playable ? preview(project, { animation: inspection.animation })
            : preview({ width: view.sheet.width, height: view.sheet.height, frames: [{ name: 'inspection', duration: 100, data: view.sheet.data }], animations: {} })))
        };
      } else if (name === 'pixel_patch') {
        if ((changes === undefined) === (options.overlay === undefined)) throw new PixelError('arguments', 'send either changes or overlay');
        const { recipe: base, resolved, sources } = await recipeFrom(spec, revision);
        const { recipe, edits, rebased, after, image, comparison } = patchAction(base, options.overlay === undefined ? { changes } : { overlay: options.overlay });
        const baseId = await keep(base, sources);
        const summary = { ok: true, revision: await keep(recipe, sources), base: baseId, edits, ...(rebased && { rebased: true }), ...comparison, ...(image && { image: { region: image.region, frames: image.frames, ...(image.omitted && { omitted: image.omitted }), scale: image.sheet.scale } }), warnings: after.warnings };
        return { content: [textContent(withResolved(summary, resolved)), ...(image ? [imageContent(image.sheet)] : [])], ...(preview && preview(after)) };
      } else if (name === 'pixel_render') {
        const { animation, listFiles, sequence, share, embedRecipe, saveAs, overwrite } = options;
        if (overwrite !== undefined && saveAs === undefined) throw new PixelError('overwrite', 'give saveAs destinations to replace, or omit overwrite for a new export folder');
        if (options.scale !== undefined && (!Number.isInteger(options.scale) || options.scale < 1 || options.scale > 16)) throw new PixelError('scale', 'expected a whole number from 1 to 16: how many times to enlarge every exported pixel');
        // columns: sheet.columns for this export the same way (a one-row strip), from 1 to the frame count.
        if (options.columns !== undefined && (!Number.isInteger(options.columns) || options.columns < 1 || options.columns > 256)) throw new PixelError('columns', 'expected a whole number from 1 to the frame count: how many frames across the sheet');
        const from = await recipeFrom(spec, revision), { resolved, sources } = from;
        // normal: a normal recipe (inline or a revision) or the source that derives one, exported beside the colour sheet.
        // Its files, and those behind any revision it names, are inputs too: saveAs never writes over them.
        let normalDoc, normalSources = [];
        if (options.normal !== undefined) {
          if (!isObject(options.normal)) throw new PixelError('normal', 'expected a normal recipe, {"revision": id} or a pixelforge-normals source');
          const referenced = [], revision = id => { referenced.push(id); return read(id); };
          const { document: given, files = [] } = options.normal.revision !== undefined && options.normal.version === undefined ? { document: await revision(options.normal.revision) } : await resolveReferences(options.normal, { baseDir: root, root, revisions: revision, compilers: COMPILERS });
          normalDoc = given;
          normalSources = [...relativeToRoot(files), ...(await Promise.all(referenced.map(sourcesOf))).flat()];
        }
        // A GIF named in saveAs needs GIFs: the frames' own size unless gif says otherwise. Stills have none, and saveAs
        // says so.
        const impliedGif = options.gif === undefined && saveAs !== null && typeof saveAs === 'object' && Object.keys(saveAs).some(key => key === 'gif' || key.startsWith('gifs/')) && !(isObject(from.recipe?.animations) && !Object.keys(from.recipe.animations).length);
        const { recipe, bundle, view, gifs, gifNotes, check } = await renderAction(from.recipe, {
          scale: options.scale,
          columns: options.columns,
          normal: normalDoc,
          animation,
          gif: impliedGif ? {} : options.gif,
          expect: options.expect,
          call: 'mcp',
          checkStillsAnimation: true,
          previewView: true
        });
        const frames = sequence === undefined ? null : checkSequenceSize(createSequence(bundle.project, { ...(animation !== undefined && { animation }), ...(sequence !== null && typeof sequence === 'object' ? sequence : { fps: undefined }) }));
        let shared;
        if (share === true) {
          try { const link = await shareLink(recipe, version); shared = { link, characters: link.length }; }
          catch (error) { shared = { error: error.message }; }
        }
        // Every PNG this call writes carries the recipe, video frames included.
        if (embedRecipe === true) for (const files of [bundle, frames]) if (files) await embedBundleRecipe(files, recipe, version);
        const saves = await planSaves(saveAs, overwrite, bundle, gifs, animation, frames, [...sources, ...normalSources]);
        const out = await newFolder(bundle.project.name);
        const files = await writeBundle(bundle, out);
        if (frames) {
          const sequenceFiles = await writeBundle(frames, path.join(out, 'sequence'));
          if (listFiles === true) files.push(...sequenceFiles);
        }
        if (gifs.length) await mkdir(path.join(out, 'gifs'));
        for (const item of gifs) {
          const file = path.join(out, 'gifs', `${item.animation}.gif`);
          await writeFile(file, item.data, { flag: 'wx' });
          if (listFiles === true) files.push(file);
        }
        const savedRevision = await keep(recipe, sources);
        // A copy that can't be written undoes the copies, not the export: the folder and the revision are whole, and
        // the error carries both under the names a finished render gives them.
        try {
          if (saves.length) await protectCopies((beforePublish, checkCancelled) => writeSaves(saves, overwrite === true, item => {
            if (item.rebase === undefined) return item.bytes;
            const sheet = item.rebase ?? path.join(out, `${bundle.project.name}.png`);
            if (item.file.endsWith('.canvas.tres')) return rebasedCanvasTexture(item.destination, sheet, item.normal ?? path.join(out, `${bundle.project.name}.normal_y_up.png`));
            if (item.file.endsWith('.tileset.tres')) return rebasedTileSet(item.bytes, item.destination, sheet);
            if (item.file.endsWith('.tsx')) return rebasedTiled(item.bytes, item.destination, sheet);
            return item.file.endsWith('.tres') ? rebasedSpriteFrames(bundle.atlas, item.destination, sheet) : rebasedAtlas(item.bytes, item.destination, sheet);
          }, beforePublish, checkCancelled), { revision: savedRevision, directory: out });
        } catch (error) {
          error.message += `. The export itself was written to ${out}: use its files, or send revision "${savedRevision}" with saveAs paths that can be written`;
          throw Object.assign(error, { made: { revision: savedRevision, directory: out } });
        }
        return {
          content: [textContent(withResolved({ ok: true, revision: savedRevision, directory: out, ...outputSummary(out, files, listFiles === true), frames: bundle.project.frames.length, ...describeAnimations(bundle.project, recipe), playback: path.join(out, 'preview.html'), ...(gifs.length && { gifs: { directory: 'gifs', count: gifs.length, scale: gifs[0].scale, width: gifs[0].width, height: gifs[0].height, ...(gifs.length <= 16 && { files: gifs.map(item => `gifs/${item.animation}.gif`) }), notes: gifNotes } }), ...(frames && { sequence: sequenceSummary(frames.info) }), ...(saves.length && { saved: saves.map(item => ({ file: item.file, path: item.destination, ...(item.replaced && { replaced: true }), ...(item.note && { note: item.note }) })) }), check: briefCheck(check), preview: viewSummary(view), warnings: bundle.project.warnings, ...(shared && { share: shared }) }, resolved)), imageContent(view.sheet)], ...(preview && preview(bundle.project, {
            animation, files: [...new Set([
              ...files.filter(file => path.dirname(file) === out && /\.(?:png|atlas\.json|pixel\.json|tres|tsx)$/.test(file)),
              ...saves.map(item => item.destination), ...gifs.map(item => path.join(out, 'gifs', item.animation + '.gif')),
              ...files, ...(frames ? [...frames.files.keys()].map(file => path.join(out, 'sequence', file)) : [])
            ])],
            verdict: check.ok === true ? 'passed' : check.ok === false ? 'failed' : 'not-checked', ...(shared?.link && { shareLink: shared.link })
          }))
        };
      } else if (name === 'pixel_compile') {
        if ((args.source === undefined) === (args.preset === undefined)) throw new PixelError('arguments', 'send either source or preset');
        // A preset compiles exactly as its file does; its files are the package's, so none is recorded as a source.
        const referenced = [], { document, files: sourceFiles } = args.preset !== undefined ? { document: (await loadPreset(await findPreset(args.preset))).source, files: [] }
          : await resolveReferences(args.source, { baseDir: root, root, revisions: id => { referenced.push(id); return read(id); }, compilers: COMPILERS });
        const format = document?.format;
        if (args.preset === undefined && !Object.hasOwn(COMPILERS, format ?? '')) throw new PixelError('source.format', 'expected pixelforge-poses, pixelforge-autotile, pixelforge-fx, pixelforge-fluid, pixelforge-wave, pixelforge-crystal, pixelforge-powder, pixelforge-bodies, pixelforge-stack or pixelforge-normals');
        for (const key of ['size', 'frames', 'animation', 'slices']) if (args[key] !== undefined && (args.draftViews !== undefined || args.sequence !== undefined)) throw new PixelError(key, `${key} goes with a compile that returns a recipe; leave out draftViews and sequence (a sequence has its own size and length)`);
        // Drafts of turned grid parts to correct and paste into the source's views; nothing is compiled or kept.
        if (args.draftViews !== undefined) {
          if (format !== 'pixelforge-poses') throw new PixelError('draftViews', 'draft views turn grid parts of a pixelforge-poses source');
          if (args.metadata !== undefined || args.sequence !== undefined) throw new PixelError('draftViews', 'draftViews replaces compiling; leave out metadata and sequence');
          // A sheet too large to draw is left out, saying why; the drafts come back either way.
          const { drafts, sheet, noSheet } = draftViews(document, args.draftViews);
          return { content: [textContent({ ok: true, drafts, sheet: sheet ? 'one row per draft: the flat drawing, the turn the compiler draws today without a view, the draft, and any drawn view used at that angle; the anchor is outlined in magenta, named points in cyan' : `not drawn: ${noSheet}`, next: 'Drafts, not art: correct the rows of each by eye, then add the view to parts.<name>.views in your source. A view is drawn within 22.5° of its key. Nothing was written.' }), ...(sheet ? [imageContent(sheet)] : [])] };
        }
        // A bodies match or a falling-sand clip written as numbered video frames, stepped frame after frame, so it may
        // run past 256 frames.
        if (args.sequence !== undefined) {
          if (format !== 'pixelforge-bodies' && format !== 'pixelforge-powder') throw new PixelError('sequence', 'pixel_compile writes video frames for a pixelforge-bodies match or a pixelforge-powder clip; for other sources compile, then pixel_render with sequence');
          if (args.metadata !== undefined) throw new PixelError('metadata', 'sequence writes video frames, not a recipe; omit metadata');
          const frames = checkSequenceSize(sequenceAction(document, args.sequence, { budget: SEQUENCE_PIXELS, command: skillCommand(version) })), out = await newFolder(document.name);
          await writeBundle(frames, path.join(out, 'sequence'));
          return { content: [textContent({ ok: true, name: document.name, directory: out, sequence: sequenceSummary(frames.info), figures: figuresSummary(frames.info.figures), ended: frames.info.ended })] };
        }
        const { recipe, project, made, metadata, testMap: map, tilemap, margins, kept, warnings: compiledWarnings, projectWarnings } = compileAction(document, {
          preset: args.preset,
          slices: args.slices,
          frames: args.frames,
          animation: args.animation,
          size: args.size,
          call: 'mcp',
          withTestMap: true
        });
        const view = inspectProject(project, { maxCells: 256 });
        const inputs = [...relativeToRoot(sourceFiles), ...(await Promise.all(referenced.map(sourcesOf))).flat()];
        return { content: [textContent({ ok: true, revision: await keep(recipe, inputs), ...(((format === 'pixelforge-stack' && (document.sockets || document.paths || document.poses)) || (format === 'pixelforge-poses' && (document.walkCycles || document.walkReview))) && { sourceRevision: await keep(document, inputs) }), ...made, preview: viewSummary(view), ...(map && { testMap: 'the second image: every tile of the set over a test map', ...(tilemap && { tilemap }) }), ...(margins && { margins }), ...(kept && { kept }), warnings: [...compiledWarnings, ...projectWarnings], ...(args.metadata === true && { metadata }) }), imageContent(view.sheet), ...(map ? [imageContent(map.sheet)] : [])], ...(preview && preview(project)) };
      } else if (name === 'pixel_scene') {
        const { document, files: sources, warnings: sourceWarnings } = await resolveReferences(args.scene, { baseDir: root, root, revisions: read, compilers: COMPILERS });
        const { scene, frame, image, summary: baseSummary } = sceneViewAction(document, { sourceWarnings, time: args.time ?? 0, lit: args.lit ?? true, density: args.density ?? false, view: args.view ?? 'color', scale: args.scale, guides: args.guides });
        const summary = { ok: true, ...baseSummary, tilemaps: frame.placements.filter(p => p.tilemap).map(p => ({ name: p.name, tiles: p.tiles })), ...(sources.length && { resolved: sources.map(file => path.relative(root, file).split(path.sep).join('/')) }) };
        // The sequence is built before anything is written, so a refused one leaves no folder behind.
        const frames = args.sequence === undefined ? null : checkSequenceSize(createSceneSequence(scene, document.name, args.sequence));
        // One new folder holds whatever the call writes: the scene bundle, the sequence, or both.
        const bundle = args.export === true ? await createSceneBundle(document, { sourceWarnings }) : null;
        if (args.gif !== undefined && (args.gif === null || typeof args.gif !== 'object' || Array.isArray(args.gif))) throw new PixelError('gif', 'expected an object such as {} or { "scale": 4 }');
        if (args.gif !== undefined) {
          const allowed = Object.keys(properties.gif.properties);
          for (const key of Object.keys(args.gif)) if (!allowed.includes(key)) throw new PixelError(`gif.${key}`, `unknown option; use ${allowed.join(', ')}`);
        }
        const gif = args.gif === undefined ? null : sceneGIF(scene, args.gif);
        if (bundle || frames || gif) {
          const out = summary.directory = await newFolder(document.name);
          if (gif) { const { data, notes, ...facts } = gif; await writeFile(path.join(out, `${document.name}.gif`), data, { flag: 'wx' }); summary.gif = { file: path.join(out, `${document.name}.gif`), width: facts.width, height: facts.height, frames: facts.frames, fps: facts.fps.label, duration: facts.duration, colors: facts.colors, bytes: data.length, ...(notes.length && { notes }) }; }
          if (frames) { await writeBundle(frames, path.join(out, 'sequence')); summary.sequence = sequenceSummary(frames.info); }
          // The export's own warnings too (a shade placement left out of the planes, a tile set Godot or Tiled can't
          // take), each once.
          if (bundle) Object.assign(summary, { ...outputSummary(out, await writeBundle(bundle, out), false), playback: path.join(out, 'preview.html'), warnings: [...new Set([...frame.warnings, ...bundle.warnings])] });
        }
        return { content: [textContent(summary), imageContent(image)], ...(preview && preview({ width: frame.width, height: frame.height, frames: [{ name: document.name, duration: 100, data: sceneImage(frame, { mode: args.view ?? 'color', guides: args.guides }).data }], animations: {} })) };
      } else if (name === 'pixel_import') {
        if ((args.data === undefined) === (args.path === undefined)) throw new PixelError('arguments', 'send either data (base64 PNG) or path');
        let bytes, file;
        if (args.data !== undefined) {
          if (typeof args.data !== 'string' || !args.data.trim()) throw new PixelError('data', 'expected a base64-encoded PNG string');
          bytes = Buffer.from(args.data, 'base64');
        } else {
          if (typeof args.path !== 'string' || !args.path.trim()) throw new PixelError('path', 'expected a PNG file path relative to the server root');
          file = path.resolve(root, args.path);
          await assertInside(file, root, 'path');
          const unreadable = error => { throw new PixelError('path', `could not read ${args.path} (${error.code ?? error.message}). Give an existing PNG file relative to the server root ${root}.`); };
          const info = await stat(file).catch(unreadable);
          if (!info.isFile()) throw new PixelError('path', `${args.path} is not a regular file. Give an existing PNG file relative to the server root ${root}.`);
          if (info.size > PNG_BYTES) throw new PixelError('path', `${args.path} exceeds ${PNG_BYTES} bytes`);
          bytes = await readFile(file).catch(unreadable);
        }
        const imported = importAction(bytes, { name: args.name, file, atlas: args.atlas, frame: args.frame, padding: args.padding, frames: args.frames, cutout: args.cutout });
        const project = renderProject(imported.recipe), view = inspectProject(project, { maxCells: 256 });
        const inputs = args.path === undefined ? [] : [args.path];
        let cutout;
        if (imported.source) {
          const sourceFile = path.join(await newFolder(project.name), project.name + '.poses.json');
          await writeFile(sourceFile, formatJSON(imported.source), { flag: 'wx' });
          inputs.push(sourceFile);
          cutout = { sourceFile, sourceRevision: await keep(imported.source, inputs), ...describeAnimations(project, imported.recipe), warnings: imported.warnings };
        }
        return { content: [textContent({ ok: true, revision: await keep(imported.recipe, inputs), ...cutout, name: project.name, width: project.width, height: project.height, frames: project.frames.length, provenance: imported.provenance, ...(imported.notes && { notes: imported.notes }), preview: viewSummary(view) }), imageContent(view.sheet)], ...(preview && preview(project)) };
      }
    } catch (cause) {
      if (!cause.made) {
        if (pendingFolder && cause.code) cause = new PixelError('--out', `Could not write ${cause.path ?? pendingFolder}: ${writeFailure(cause)}. Choose a writable MCP export folder with --out.`);
        const cleanup = await local?.discard();
        if (cleanup) cause.message += '. ' + cleanup;
      }
      return { isError: true, content: [textContent({ ...errorReply(cause), ...cause.made })] };
    }
  };
}

// Limits on one tool call, in milliseconds and megabytes. A call past either is stopped and answered with an isError
// result that names the limit; the server keeps serving. The memory limit bounds JavaScript objects (a runaway particle
// or tile expansion), not pixel buffers.
export const TOOL_TIME_LIMIT = 50_000, TOOL_MEMORY_LIMIT = 2048;
// Requests that may wait behind a running call before the server stops reading (see startMCP).
const MAX_WAITING = 256;
function stopped(name, why, args, version) {
  let advice = 'Make the work smaller (canvas or video size, frames, scale, particles, simulation steps) or split it across calls.';
  if (name === 'pixel_help') {
    advice = typeof args?.topic === 'string' && resolveTopic(args.topic, args.name)[0] === 'presets'
      ? 'Run pixelbolt presets in the shell for the full listing, or request a known preset directly with pixel_help {"topic":"preset","name":"campfire"}.'
      : 'Read the help in the shell with pixelbolt help, followed by the topic and section you need.';
  } else if (name === 'pixel_compile' && args?.sequence !== undefined) {
    advice = `A long match runs on the command line, which has no time limit: ${skillCommand(version)} sequence <source.json> --out <new folder> --fps 30; or use a smaller size or fewer frames.`;
  }
  return { isError: true, content: [textContent({ error: `${name} ${why} and was stopped. ${advice}` })] };
}

// Keep the protocol in this process and the memory-limited tool thread in a child. Cancelling or
// losing the child cannot end the protocol. The queue waits for its exit before starting a replacement.
function createToolHost({ directory, root, version, timeLimit, memoryLimit }) {
  let worker = null;
  const spawn = () => {
    const child = childProcess.fork(new URL('./mcp-worker.js', import.meta.url), [], {
      execArgv: [], stdio: ['ignore', 'pipe', 'inherit', 'ipc'], serialization: 'advanced', windowsHide: true
    });
    child.stdout.pipe(process.stderr, { end: false });
    const exited = new Promise(resolve => child.once('close', (code, signal) => {
      if (worker?.child === child) worker = null;
      resolve(signal ? `signal ${signal}` : `exit code ${code}`);
    }));
    const ready = new Promise(resolve => {
      child.once('message', message => resolve(message === 'ready' ? null : new Error(message.error?.message ?? 'The tool worker could not start.')));
      child.once('error', resolve);
      exited.then(why => resolve(new Error(`The tool worker ended during startup (${why}).`)));
      child.send({ directory, root, version, memoryLimit }, error => { if (error) resolve(error); });
    });
    return { child, ready, exited };
  };
  async function run(name, args, signal, ui = false) {
    const current = worker ??= spawn(), { child } = current;
    const failure = await current.ready;
    if (failure) {
      child.kill(); await current.exited;
      return { isError: true, content: [textContent({ error: failure.message })] };
    }
    const cancelled = { isError: true, content: [textContent({ error: `${name} was cancelled` })] };
    if (signal?.aborted) return cancelled;
    return new Promise(resolve => {
      const owned = exportFolder(directory);
      let finished = false, copying = false, keepExport = false, opening, pendingStop, catalogAtDeadline;
      const finish = async (value, retire = false) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer); signal?.removeEventListener('abort', cancel);
        child.off('message', message).off('error', failed).off('close', ended);
        if (retire) {
          child.kill('SIGKILL');
          await current.exited;
        }
        if (opening && value.isError && !keepExport) {
          await opening;
          const cleanup = await owned.discard();
          if (cleanup) {
            const detail = JSON.parse(value.content[0].text);
            value = { ...value, content: [textContent({ ...detail, error: detail.error + '. ' + cleanup })] };
          }
        }
        resolve(value);
      };
      const failed = error => finish(error.code === 'ERR_WORKER_OUT_OF_MEMORY' ? stopped(name, `ran out of memory (${memoryLimit} MB)`, args, version) :
        { isError: true, content: [textContent({ error: `${name}: ${error.message}. Retry the call in a fresh worker.` })] }, true);
      const ended = (code, signal) => finish(stopped(name, `ended unexpectedly (${signal ? 'signal ' + signal : 'exit code ' + code})`, args, version));
      // A forced exit inside saveAs could strand a backup or interrupt rollback. The thread asks
      // before staging and publishing, then confirms its finally block finished. Ping remains live.
      const sendWorker = command => {
        try { child.send(command, error => { if (error) failed(error); }); } catch (cause) { failed(cause); }
      };
      const stop = value => {
        if (!copying) { finish(value, true); return; }
        pendingStop = value;
        sendWorker('cancel-copies');
      };
      const message = reply => {
        if (reply.copyPhase === 'done') {
          copying = false;
          if (pendingStop) {
            const failure = JSON.parse(pendingStop.content[0].text);
            const { directory, revision, path, detail } = reply.copyResult;
            const text = `${failure.error} ${detail}. The export was written to ${directory}. Reuse revision "${revision}".`;
            finish({ isError: true, content: [textContent({ error: text, path, directory, revision })] }, true);
          }
        } else if (reply.copyPhase === 'stage' || reply.copyPhase === 'publish') {
          copying = true;
          keepExport = true;
          sendWorker(pendingStop ? 'cancel-copies' : reply.copyPhase + '-copies');
        } else if (typeof reply.openExport === 'string') {
          const answer = data => { if (!finished) sendWorker({ exportFolder: data }); };
          opening = owned.open(reply.openExport).then(folder => answer({ folder }),
            cause => answer({ error: { code: cause.code, message: cause.message } }));
        } else if (reply.catalogAtDeadline) catalogAtDeadline = reply.catalogAtDeadline;
        else if (reply.error) failed(reply.error);
        else finish(reply.result);
      };
      const cancel = () => stop(cancelled);
      const timer = setTimeout(() => stop(catalogAtDeadline ?? stopped(name, `took longer than ${timeLimit / 1000} s`, args, version)), timeLimit);
      child.on('message', message).on('error', failed).on('close', ended);
      signal?.addEventListener('abort', cancel, { once: true });
      try { child.send({ name, args, ...(ui && { ui }) }, error => { if (error) failed(error); }); }
      catch (cause) { failed(cause); }
    });
  }
  async function close() {
    const idle = worker;
    if (!idle) return;
    if (idle.child.connected) idle.child.send('close', error => { if (error) idle.child.kill(); });
    await idle.exited;
  }
  return { run, close };
}

function toolDefinitions() {
  // The recipe's full JSON Schema is about 30 KB; repeated in four tool listings it cost every client about 30,000
  // tokens before the first call. The server checks recipes itself and names the path of any mistake, so the tools
  // describe the recipe briefly and pixel_help's schema topic carries the full schema. Option descriptions stay short
  // for the same reason: pixel_help's guide topic explains every option, and the listing has a byte cap (see the test).
  const source = {
    project: { type: 'object', description: 'A version-1 Pixelbolt recipe: {"version": 1, "name", "width", "height", "palette", "symbols"?, "frames": [{"name", "duration"?, "from"?, "ops"?, "layers"?}], "animations"?}; see pixel_help.' },
    revision: { type: 'string', pattern: '^[a-f0-9]{12}$', description: 'Revision id from an earlier response, sent instead of project.' }
  };
  const projectInput = { type: 'object', properties: source, additionalProperties: false };
  const renderInput = {
    ...projectInput, properties: {
      ...source, animation: { type: 'string', description: 'Preview this animation in playback order; every animation is exported either way.' }, listFiles: { type: 'boolean', default: false, description: 'List every exported file, not only the key ones.' }, scale: { type: 'integer', minimum: 1, maximum: 16, description: 'Enlarge every exported pixel this many times (a PNG at 4x): the recipe\'s sheet.scale, set for this export and kept in the revision returned.' }, columns: { type: 'integer', minimum: 1, maximum: 256, description: 'Frames across the sheet, 1 to the frame count (sheet.columns, for this export): a one-row strip is the frame count.' }, normal: { type: 'object', description: 'A normal recipe aligned with this one, {"revision": id} of one, or a pixelforge-normals source: exported beside the sheet with a Godot CanvasTexture that lights the sprite.' }, gif: { type: 'object', properties: { scale: { type: 'integer', minimum: 1, maximum: 16, default: 1, description: 'Default 1, the frames\' own size; enlarge only for posting.' }, background: { type: 'string', description: 'Palette name or opaque hex to blend onto. Default: 1-bit transparency.' } }, additionalProperties: false, description: 'Also write each animation as a GIF in gifs/ ({} for defaults): exact colours, at most 256 per frame.' }, sequence: {
        type: 'object', required: ['fps'], additionalProperties: false, description: 'Also write numbered PNG frames with alpha for a video editor into sequence/, with the ffmpeg command for a .mov.', properties: {
          fps: { type: ['number', 'string'], description: '24, 25, 30, 60, "23.976", "29.97", "59.94" or a fraction such as "30000/1001".' },
          animation: { type: 'string', description: 'Default: the previewed animation, or the first.' }, step: { type: 'integer', minimum: 1, maximum: 60, default: 1, description: 'Video frames per sampled frame; 2 animates on twos.' },
          size: { type: 'string', description: '720p, 1080p, 1440p, 4k, vertical, square or WIDTHxHEIGHT. Default: the sprite at scale.' },
          scale: { type: 'integer', minimum: 1, maximum: 256, description: 'Integer sprite magnification.' }, fit: { enum: ['contain', 'cover'], default: 'contain', description: 'Fit the sprite inside the canvas or fill it.' },
          align: { enum: ['top-left', 'top', 'top-right', 'left', 'center', 'right', 'bottom-left', 'bottom', 'bottom-right'], default: 'center', description: 'Sprite placement on the video canvas.' },
          offset: { type: 'array', items: { type: 'integer' }, minItems: 2, maxItems: 2, default: [0, 0], description: '[x, y] added to the aligned position.' },
          background: { type: 'string', description: 'Palette name or opaque hex. Default: transparent.' },
          loops: { type: 'integer', minimum: 1, maximum: 1000, default: 1, description: 'Number of passes through the animation.' }, seconds: { type: 'number', exclusiveMinimum: 0, maximum: 3600, description: 'Clip length instead of loops.' }
        }
      }, share: { type: 'boolean', default: false, description: 'Also return a playground link that reopens this recipe in a browser.' }, embedRecipe: { type: 'boolean', default: false, description: 'Embed the recipe in the exported PNGs so they reopen in the playground.' }, expect: { type: 'object', properties: { width: { type: 'integer', minimum: 1, description: 'Expected frame width in pixels.' }, height: { type: 'integer', minimum: 1, description: 'Expected frame height in pixels.' }, frames: { type: ['integer', 'object'], minimum: 1, additionalProperties: { type: 'integer', minimum: 1 }, description: 'Frames each animation plays, or per animation: {"idle": 4, "walk": 8}.' }, colors: { type: 'integer', minimum: 1, description: 'Maximum distinct colors.' }, transparent: { type: 'boolean', description: 'Whether frames should have transparency.' }, loop: { type: 'boolean', description: 'Expected animation looping.' }, gifScale: { type: 'integer', minimum: 1, maximum: 16, description: 'Expected GIF magnification.' }, sheet: { type: 'object', properties: { width: { type: 'integer', minimum: 1, description: 'Sheet width in pixels.' }, height: { type: 'integer', minimum: 1, description: 'Sheet height in pixels.' }, columns: { type: 'integer', minimum: 1, description: 'Sheet columns.' }, rows: { type: 'integer', minimum: 1, description: 'Sheet rows.' } }, additionalProperties: false, description: 'The sprite sheet the user named: its size, or its grid ({"rows": 1} for a one-row strip).' } }, additionalProperties: false, description: 'What the user asked for: frame size, frames per animation, at most colors, a transparent background, loop, GIF scale, the sheet. The reply\'s check lists each miss and the call that fixes it.' }, saveAs: { type: 'object', additionalProperties: { type: 'string' }, description: 'Also write files where the user asked, relative to the server root: {"sheet"|"atlas"|"godot"|"tileset"|"tiled"|"recipe"|"gif"|"apng" or a listed file such as "gifs/walk.gif": "assets/hero.png"}. A GIF here implies gif: {}.' }, overwrite: { type: 'boolean', default: false, description: 'Let saveAs replace existing files. Default: refuse.' }
    }
  };
  const validateInput = { ...projectInput, properties: { ...source, fps: { type: ['number', 'string'], description: 'Also check timing against a video frame rate (24, 25, "29.97", 30, 60 or a fraction): frameGrid lists durations off the grid.' } } };
  const coordinate = (minimum, maximum, description) => ({ type: 'integer', minimum, maximum, description });
  const guides = { type: 'object', description: 'Perspective guides: {horizon: row, vanish: [[x, y], …up to 3], iso: {tile: [32, 16], at: [x, y]}}.' };
  const inspectInput = {
    ...projectInput, properties: {
      guides,
      ...source,
      source: { type: 'object', description: 'Pose source for walks or motion, or stack for rotate or poseSheet. For walks, reuse sourceRevision as revision.' },
      poseSheet: {
        type: 'object', required: ['poses', 'headings'], additionalProperties: false, description: 'Named pose rows × camera headings; optional focus path, crop size and fixed socket phase. Reuse sourceRevision.',
        properties: {
          poses: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 16, uniqueItems: true, description: 'Named poses in row order.' }, headings: { type: 'array', items: { type: 'integer', minimum: 0, maximum: 359 }, minItems: 1, maxItems: 16, uniqueItems: true, description: 'Camera angles in column order, degrees.' },
          focus: { type: 'string', description: 'Path to center in each view.' }, size: { type: 'integer', minimum: 8, maximum: 256, default: 64, description: 'Focused crop side in pixels.' }, phase: { type: 'integer', minimum: 0, maximum: 359, default: 0, description: 'Fixed socket phase in degrees.' }
        }
      },
      rotate: {
        type: 'object', required: ['socket', 'heading', 'degrees'], additionalProperties: false,
        description: 'Lock the camera and turn one socket. Send source once, then reuse sourceRevision as revision.',
        properties: {
          socket: { type: 'string', description: 'Socket to rotate.' }, heading: { type: 'integer', minimum: 0, maximum: 359, description: 'Fixed camera angle in degrees.' }, degrees: {
            description: 'One or more angles from the authored socket pose.',
            oneOf: [
              { type: 'number', minimum: 0, maximum: 360 }, { type: 'array', minItems: 1, maxItems: 256, uniqueItems: true, items: { type: 'number', minimum: 0, maximum: 360 } }]
          }
        }
      },
      metadata: { type: 'object', description: 'Pose metadata from pixel_compile (metadata: true), for walks or motion review of a compiled revision.' },
      track: { type: 'object', description: 'Cutout motion: follow {part,rects,pivot?} from a stand, reporting wrong owners and normal foreground occlusions. Rects are [x,y,w,h].' },
      speed: { type: 'number', minimum: -4096, maximum: 4096, description: 'Motion view: pixels per second.' },
      ground: { type: 'integer', minimum: 0, maximum: CANVAS_SIDE - 1, description: 'Motion view: ground row.' },
      layers: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 64, description: 'Show only these named layers.' },
      reference: { type: 'string', description: 'Revision to compare against: adds a before/after image and the changed pixels.' }, beside: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 8, description: 'Revisions drawn under this one in the same view and image, to compare variants.' },
      frames: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 1024, description: 'Frame names to show, in order; * and ? match, as in "flash-*". Default: every frame.' },
      animation: { type: 'string', description: 'Show one animation in playback order instead of frames.' },
      stack: { type: 'array', items: { type: 'array', items: { type: 'string' } }, description: 'Cells of frames laid over one another, bottom first, instead of frames: [["body", "plate"]].' },
      region: { type: 'object', properties: { x: coordinate(0, 4095, 'Left pixel.'), y: coordinate(0, 4095, 'Top pixel.'), w: coordinate(1, 4096, 'Width in pixels.'), h: coordinate(1, 4096, 'Height in pixels.') }, required: ['x', 'y', 'w', 'h'], additionalProperties: false, description: 'Crop every frame to this canvas rectangle.' },
      grid: { type: 'boolean', default: false, description: 'Also return palette-key text grids with x/y rulers (at most 16,384 pixels).' },
      scale: { type: 'integer', minimum: 1, maximum: 16, description: 'Contact sheet scale. Default: the largest that fits about 1024 px, at least 1.' },
      background: { type: 'string', default: 'checker', description: 'checker (default), transparent, a palette name or a hex color.' },
      view: { enum: ['color', 'silhouette', 'grayscale', 'onion', 'tile', 'parts', 'motion', 'walks'], default: 'color', description: 'walks reviews every rigid walk cycle in the pose source. onion and motion need animation; motion reports gait and loop joins. parts colours pixels by their owner. tile repeats each frame 3x3.' },
      native: { type: 'boolean', default: false, description: 'Also return a 1x contact sheet.' },
      palette: { type: 'boolean', default: false, description: 'Also list each palette key with its colour, pixels and the parts it colours.' },
      diagnostics: { type: 'boolean', default: false, description: 'Advisory evidence: duplicate and empty frames, stray pixels, palette, loop joins, timing, cleanup counts.' },
      maxCells: { type: 'integer', minimum: 1, maximum: 256, description: 'Show at most this many evenly spaced cells; step and offset pick positions instead.' },
      step: { type: 'integer', minimum: 1, maximum: 1024, default: 1, description: 'Keep every step-th cell from offset; step 2 shows the A frames of an A/B strobe.' },
      offset: { type: 'integer', minimum: 0, maximum: 2047, default: 0, description: 'First sampled position, counting from zero.' },
      every: { type: 'integer', minimum: 10, maximum: 60000, description: 'With animation: a cell per this many ms of playback, so holds and pacing show.' }
    }
  };
  const patchInput = {
    ...projectInput, properties: {
      ...source,
      changes: {
        type: 'array', minItems: 1, maxItems: 1024, description: 'Edits applied in order. Paths match error paths, such as frames[3].duration; lists also accept [name] and [-] to append.', items: {
          type: 'object', properties: {
            set: { type: 'string', description: 'Path to replace, or an object field to add.' },
            insert: { type: 'string', description: 'List position to insert before; [-] appends.' },
            remove: { type: 'string', description: 'Object field or list item to delete.' },
            paint: { type: 'string', description: 'Frame path such as frames[blink]; value: [{x, y, color}] canvas pixels after all layers (transparent erases).' },
            grid: { type: 'string', description: 'Frame path; value: {x, y, rows, erase?, mask?}, dots keep pixels.' },
            move: { type: 'string', description: 'Frame path; value: {x, y, w, h, dx, dy, mask?}.' },
            recolor: { type: 'string', description: 'Frame path; value: {x, y, w, h, from, to, mask?}.' },
            cleanup: { type: 'string', description: 'Frame path; value: {corners?, strays?, x?, y?, w?, h?, mask?, colors?}. Proposes fixes for doubled corners and stray pixels; check the report.' },
            scope: { enum: ['frame', 'inherited'], default: 'inherited', description: 'Canvas edits: inherited (default), or frame to leave frames that inherit it unchanged.' },
            value: { description: 'Replacement or edit data for the chosen operation.' }
          }, additionalProperties: false
        }
      },
      overlay: { type: 'object', description: 'A saved pixelforge-overlay to apply instead of changes.' }
    }
  };
  return [
    { name: 'pixel_help', description: 'Read the quick start for recipes, operations, tools and workflow. Topics: guide (authoring and tool options), workflow (art techniques), craft (checklists), schema and example. Read a source schema with stack, poses, scenes, autotile, fx, fluid, wave, crystal, powder, bodies or normals. Use presets to list or search and preset with name to read one source. Guides and schemas can be read in parts.', inputSchema: { type: 'object', properties: { topic: { enum: TOPICS, description: 'Help topic. Omit for the quick start.' }, name: { type: 'string', description: 'With topic preset: which one; with guide, workflow or craft: a section heading, or a word to find; with a schema: a path such as effects.bodies, or all.' }, full: { type: 'boolean', default: false, description: 'With topic presets: each preset\'s file and animations too.' }, find: { type: 'string', description: 'With topic presets: only the presets these words match.' } }, additionalProperties: false }, annotations: { title: 'Pixelbolt guide and schema', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false } },
    { name: 'pixel_validate', description: 'Check a pixel art recipe for mistakes before inspecting or exporting it. Returns its revision id, size, frame timing, animations and clipping, without images or files.', inputSchema: validateInput, annotations: { title: 'Validate a pixel art recipe', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false } },
    { name: 'pixel_inspect', description: 'Look at pixel art, a sprite or an animation frame by frame to check how it looks, without exporting. Returns a PNG contact sheet of every frame (or the chosen frames, or one animation in playback order) with each cell\'s name and duration. grid: true adds palette-key text grids for exact pixels, region zooms in, and view: walks locates moving seams and crossings across all facings of a cutout character. Use this while iterating; call pixel_render to export.', inputSchema: inspectInput, annotations: { title: 'Inspect pixel art frames', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false } },
    { name: 'pixel_patch', description: 'Fix or tweak pixel art (one pixel, a colour, a frame or its timing) without redrawing it. Pass revision or project plus changes applied in order, such as {"set": "frames[blink].duration", "value": 120} or {"paint": "frames[blink]", "value": [{"x": 9, "y": 7, "color": "k"}]}; other paths look like palette.k or frames[blink].layers[body].ops[2].x2, and [*] is every item of a list (frames[*].layers[cape].palette recolours one layer in every frame). The patch is atomic and must validate. Returns the new revision, changed frames and a PNG when pixels can be compared. Timing edits appear in frames.durations.', inputSchema: patchInput, annotations: { title: 'Patch pixel art', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false } },
    { name: 'pixel_render', description: 'Export pixel art as game-ready files: sprite sheet, sprites, animations, GIFs or frames for a video. Writes a PNG sheet, atlas JSON, Godot 4 SpriteFrames (and, for an autotile set, a Godot TileSet and a Tiled tileset), frame PNGs, APNGs, CSS and a Canvas player to a new folder in the export directory, and returns the key files, a check of what was delivered and a contact sheet. Pass expect with what the user asked for, then fix every problem the check lists before handing the files on. Pass saveAs to also write files where the user asked.', inputSchema: renderInput, annotations: { title: 'Export pixel art files', readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false } },
    { name: 'pixel_compile', description: 'Compile a source or preset into an editable recipe revision and contact sheet. Source formats cover sprite stacks, rigged poses, autotiles, particles and spells, fluids (smoke, fire, explosions and liquids), rigid bodies, ropes and cloth, crystals, falling sand, waves and normal maps. Ask for metadata to inspect the compiled result.', inputSchema: { type: 'object', properties: { source: { type: 'object', description: 'A pixelforge-poses, pixelforge-autotile, pixelforge-fx, pixelforge-fluid, pixelforge-wave, pixelforge-crystal, pixelforge-powder, pixelforge-bodies, pixelforge-stack or pixelforge-normals document (see pixel_help topics). A normals source\'s recipe, or an fx symbol\'s {recipe, frame}, may be inline, a file under the server root or {"revision": id}.' }, preset: { type: 'string', description: 'Instead of source: a shipped preset by name, such as "smoke-puff" (pixel_help topic presets).' }, size: { type: 'string', description: 'A canvas size such as "32x32" for the compiled drawing: cut to the window holding the most of it, or given margins; never scaled.' }, frames: { type: 'integer', minimum: 1, maximum: 256, description: 'Keep this many evenly spaced frames of each animation that has more, playing as long as before; a count dividing a loop\'s frames keeps its step even. The way to fewer frames: lowering frames in a source cuts the effect short.' }, animation: { type: ['string', 'array'], items: { type: 'string' }, description: 'Keep only this animation (or these) of a source or preset that makes several.' }, metadata: { type: 'boolean', default: false, description: 'Return compiler metadata with the recipe.' }, slices: { type: 'boolean', default: false, description: 'Stacks only: the slices as a sheet to stack at run time, in place of baked headings.' }, draftViews: { type: 'object', additionalProperties: { type: 'array', items: { type: 'integer', minimum: 0, maximum: 359 }, maxItems: 16 }, description: 'Poses only, instead of compiling: draft grid parts turned to these angles, {"boot": [30, 330]}, as views to correct and paste into parts.<name>.views, with a comparison sheet.' }, sequence: { type: 'object', required: ['fps'], description: 'Bodies and falling sand only: write numbered PNG video frames (pixel_render\'s sequence options, animation naming the effect or clip) instead of a recipe; a match or clip may run past 256 frames.' } }, additionalProperties: false }, annotations: { title: 'Compile poses, tilesets, effects or fluids', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false } },
    { name: 'pixel_scene', description: 'Compose a pixelforge-scene and return its preview, placements, lights and warnings. Assets may be inline recipes, files under the server root or {"revision": id}. Export a replayable bundle, a looping GIF or numbered video frames. See pixel_help topic scenes.', inputSchema: { type: 'object', properties: { scene: { type: 'object', description: 'A pixelforge-scene manifest.' }, time: { type: 'integer', minimum: 0, default: 0, description: 'Elapsed whole milliseconds, including later loops.' }, lit: { type: 'boolean', default: true, description: 'Apply scene lighting.' }, density: { type: 'boolean', default: false, description: 'Outline placements: cyan at native size, red when enlarged.' }, view: { enum: ['color', 'grayscale', 'depth'], default: 'color', description: 'Preview colors, values or occlusion order.' }, guides, scale: { type: 'integer', minimum: 1, maximum: 16, description: 'Enlarge the scene preview.' }, export: { type: 'boolean', default: false, description: 'Write a replayable scene bundle.' }, gif: { type: 'object', properties: { scale: { type: 'integer', minimum: 1, maximum: 16, default: 1, description: 'Enlarge GIF frames.' }, fps: { type: ['number', 'string'], default: 25, description: 'Default 25.' }, background: { type: 'string', description: 'Opaque hex to blend onto. Default: 1-bit transparency.' } }, additionalProperties: false, description: 'Also write the whole scene as one looping GIF, through its duration once ({} for defaults).' }, sequence: { type: 'object', required: ['fps'], description: 'Also write numbered PNG frames for a video editor: pixel_render\'s sequence options, without animation and step.' } }, required: ['scene'], additionalProperties: false }, annotations: { title: 'Compose a pixel art scene', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } },
    { name: 'pixel_import', description: 'Import a native-resolution PNG or sprite sheet into an editable recipe revision. Supports RGB, RGBA, greyscale and indexed PNGs up to 8 bits per channel. A cutout also returns a pose sourceRevision for motion review.', inputSchema: { type: 'object', properties: { data: { type: 'string', description: 'Base64 PNG bytes.' }, path: { type: 'string', description: 'PNG file path relative to the server root.' }, name: { type: 'string', description: 'Name of the imported recipe.' }, atlas: { type: 'object', description: 'Unscaled Pixelbolt, Aseprite or TexturePacker atlas.' }, frame: { type: 'string', description: 'A sheet with no atlas: the size of one frame, such as "24x24".' }, padding: { type: 'integer', minimum: 0, maximum: 64, description: 'With frame: the empty border round each frame; found when left out.' }, frames: { type: 'integer', minimum: 1, maximum: 256, description: 'With frame: keep the first N cells, including empty frames.' }, cutout: { type: 'object', description: 'Optional source-pixel pivot and margin, plus views keyed by direction. Each view selects two feet and optional arms as [x,y,w,h] rectangles. Name the frame on a sheet. Mirror a profile only with mirror: true. See pixel_help topic guide, name cutout.' } }, additionalProperties: false }, annotations: { title: 'Import a PNG as a recipe', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false } }
  ];
}
const tools = toolDefinitions();
const sequenceInput = tools.find(tool => tool.name === 'pixel_render').inputSchema.properties.sequence;

export async function startMCP({ directory = 'output', root = process.cwd(), input = process.stdin, output = process.stdout, timeLimit = TOOL_TIME_LIMIT, memoryLimit = TOOL_MEMORY_LIMIT, skill = true, skillFolder } = {}) {
  const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  let skillLoad;
  const host = createToolHost({ directory: path.resolve(directory), root: path.resolve(root), version, timeLimit, memoryLimit });
  const send = value => output.write(JSON.stringify(value) + '\n');
  let initialized = false, ui = false, protocol = versions[0];
  // One request, already parsed and checked by receive(), answered in arrival order.
  async function handle(request, signal, respond = send) {
    const { id, method, params } = request;
    if (params !== undefined && !isObject(params)) {
      respond({ jsonrpc: '2.0', id, error: { code: -32602, message: 'Invalid params: send an object with named fields, or omit params.' } });
      return;
    }
    const context = discoverRequest(request, versions, UI_MIME);
    if (context?.error) { respond({ jsonrpc: '2.0', id, error: context.error }); return; }
    const error = (code, message) => respond({ jsonrpc: '2.0', id, error: { code: context && code === -32002 ? -32602 : code, message } });
    const result = value => respond({ jsonrpc: '2.0', id, result: context ? completeResult(method, value, version) : value });
    if (method === 'ping') { result({}); return; }
    if (method === 'initialize') {
      if (!params || typeof params.protocolVersion !== 'string') { error(-32602, 'protocolVersion is required'); return; }
      if (params.capabilities !== undefined && !isObject(params.capabilities)) { error(-32602, 'initialize capabilities must be an object. Send {} if the client declares none.'); return; }
      if (params.clientInfo !== undefined) {
        if (!isObject(params.clientInfo)) { error(-32602, 'initialize clientInfo must be an object with a client name and version.'); return; }
        for (const key of ['name', 'version']) if (typeof params.clientInfo[key] !== 'string') {
          error(-32602, `initialize clientInfo.${key} must be a string.`); return;
        }
      }
      // The first initialize settles the session. A repeat is answered as the first was, so what the client has been
      // told since (its tool list, whether the viewer is there) still holds.
      if (!initialized) {
        initialized = true;
        const mimeTypes = params.capabilities?.extensions?.['io.modelcontextprotocol/ui']?.mimeTypes;
        ui = Array.isArray(mimeTypes) && mimeTypes.includes(UI_MIME);
        if (versions.includes(params.protocolVersion)) protocol = params.protocolVersion;
      }
      result({ protocolVersion: protocol, capabilities: { tools: {}, ...(ui && { resources: {} }) }, serverInfo: { name: 'pixelbolt', version }, instructions }); return;
    }
    const served = context?.modern && skill && (method === 'server/discover' || method.startsWith('skills/') || method.startsWith('resources/'))
      && await (skillLoad ??= loadSkill(version, skillFolder));
    if (method === 'server/discover') { result(discoverResult(versions, context.ui, instructions, served)); return; }
    if (!initialized && !context) { error(-32000, 'Initialize the server first'); return; }
    const showUI = context ? context.ui : ui;
    if (method === 'tools/list') { result({ tools: showUI ? tools.map(tool => pictureTools.has(tool.name) ? { ...tool, _meta: { ui: { resourceUri: UI_URI }, 'ui/resourceUri': UI_URI } } : tool) : tools }); return; }
    if (served && served.answer(method, params?.uri, result, error)) return;
    if ((showUI || served) && method === 'resources/list') {
      const resources = showUI ? [{ uri: UI_URI, name: 'Pixelbolt viewer', description: 'Play and inspect pixel art frames and animations.', mimeType: UI_MIME }] : [];
      if (served) resources.push(served.resource);
      result({ resources }); return;
    }
    if ((showUI || served) && method === 'resources/templates/list') { result({ resourceTemplates: [] }); return; }
    if ((showUI || served) && method === 'resources/read') {
      if (!showUI || params?.uri !== UI_URI) { error(-32002, 'Resource not found'); return; }
      const { viewerHTML } = await import('./mcp-app.js');
      // A host border separates the player controls from chat; omitted CSP means no network access is needed.
      result({ contents: [{ uri: UI_URI, mimeType: UI_MIME, text: viewerHTML(version), _meta: { ui: { prefersBorder: true } } }] }); return;
    }
    if (method !== 'tools/call') { error(-32601, `Unknown method: ${method}`); return; }
    const tool = tools.find(t => t.name === params?.name);
    if (!tool) {
      const name = params?.name;
      const guess = typeof name === 'string' && meant(name, tools.map(entry => entry.name));
      const problem = typeof name === 'string' ? `Unknown tool ${JSON.stringify(name)}` : 'Expected a tool name in params.name';
      error(-32602, `${problem}. ${guess ? `Did you mean ${JSON.stringify(guess)}?` : 'Call tools/list for the available names.'}`);
      return;
    }
    let { arguments: args = {} } = params;
    let parsed;
    if (typeof args !== 'object' || args === null || Array.isArray(args)) { error(-32602, 'Invalid tool arguments: expected an object'); return; }
    // An option the tool lacks is named, with the ones it has: an agent that guessed one reads what to use instead.
    const unknown = Object.keys(args).filter(key => !Object.hasOwn(tool.inputSchema.properties, key));
    if (unknown.length) { error(-32602, `Invalid tool arguments: ${tool.name} has no option ${unknown.map(key => JSON.stringify(key)).join(', ')}; its options are ${Object.keys(tool.inputSchema.properties).join(', ')}`); return; }
    try { ({ args, parsed } = parseTextArguments(args, tool.inputSchema.properties)); } catch (cause) { result({ isError: true, content: [textContent({ error: cause.message, path: cause.path })] }); return; }
    if (deeperThan(args, MAX_ARGUMENT_DEPTH)) { error(-32602, `Invalid tool arguments: nested more than ${MAX_ARGUMENT_DEPTH} levels deep`); return; }
    let reply;
    try { reply = await host.run(params.name, args, signal, showUI); } catch (cause) { error(-32603, `Internal error: ${cause.message}`); return; }
    // A cancelled call gets no response: the client has stopped waiting for it (MCP cancellation).
    if (signal.aborted) return;
    result(parsed.length ? { ...reply, content: [...reply.content, textContent({ note: `${parsed.join('; ')}. Send JSON values as they are, not inside strings.` })] } : reply);
  }
  // Requests are answered one at a time in arrival order, so initialization comes first and two calls never share
  // memory. Only ping and cancellations skip the queue, so a client can check the server and stop a call while one
  // runs. `waiting` holds the requests queued or running, oldest first.
  const waiting = [];
  let queuedBytes = 0, last = Promise.resolve();
  function enqueue(id, method, bytes, work, respond = send) {
    const entry = { id, method, bytes, controller: new AbortController() }, { signal } = entry.controller;
    waiting.push(entry); queuedBytes += bytes;
    // No request may end the server: anything work() didn't answer is answered here, and the next one runs.
    entry.done = last = last.then(() => signal.aborted ? undefined : work(signal))
      .catch(cause => { if (!signal.aborted) respond({ jsonrpc: '2.0', id: id ?? null, error: { code: -32603, message: `Internal error: ${cause.message}` } }); })
      .finally(() => { waiting.splice(waiting.indexOf(entry), 1); queuedBytes -= bytes; });
    return entry.done;
  }
  const reply = (bytes, message, respond = send) => enqueue(undefined, undefined, bytes, () => respond(message), respond);
  const invalid = (id = null, message = 'Invalid request') => ({ jsonrpc: '2.0', id, error: { code: -32600, message } });
  function dispatch(request, bytes, respond) {
    if (!request || typeof request !== 'object' || Array.isArray(request) || request.jsonrpc !== '2.0' || typeof request.method !== 'string') {
      return reply(bytes, invalid(), respond);
    }
    if (Object.hasOwn(request, 'id') && typeof request.id !== 'string' && !Number.isInteger(request.id)) {
      return reply(bytes, invalid(null, 'Invalid request ID: send a string or an integer.'), respond);
    }
    if (!Object.hasOwn(request, 'id')) {
      // A cancelled request still waiting is skipped; a running one is stopped. initialize can't be cancelled.
      const target = request.method === 'notifications/cancelled' ? request.params?.requestId : undefined;
      if (typeof target === 'string' || typeof target === 'number') for (const entry of waiting) if (entry.id === target && entry.method !== 'initialize') entry.controller.abort();
      return;
    }
    if (request.method === 'ping') return handle(request, undefined, respond).catch(cause => respond({ jsonrpc: '2.0', id: request.id, error: { code: -32603, message: `Internal error: ${cause.message}` } }));
    return enqueue(request.id, request.method, bytes, signal => handle(request, signal, respond), respond);
  }
  async function receiveBatch(requests, bytes) {
    // An initialize in the preceding line can still be queued in the same input chunk.
    if (!initialized) await waiting.find(entry => entry.method === 'initialize')?.done;
    if (!initialized || protocol !== '2025-03-26' || !requests.length) { reply(bytes, invalid()); return; }
    if (requests.length > MAX_WAITING) { reply(bytes, invalid(null, `Split the batch into groups of at most ${MAX_WAITING} messages.`)); return; }
    const responses = [], collect = message => responses.push(message);
    const pending = requests.map(request => {
      if (request?.jsonrpc === '2.0' && Object.hasOwn(request, 'id') && request.method === 'initialize') {
        return reply(0, invalid(typeof request.id === 'string' || Number.isInteger(request.id) ? request.id : null, 'Send initialize separately from a batch.'), collect);
      }
      return dispatch(request, 0, collect);
    });
    // Each member is individually cancellable. A batch of pings can finish immediately. A batch
    // containing only notifications has no response. Count the whole line until its members finish.
    const complete = Promise.all(pending).then(() => { if (responses.length) send(responses); });
    enqueue(undefined, undefined, bytes, () => complete);
  }
  function receive(line, bytes) {
    let request;
    try { request = JSON.parse(line); } catch { reply(bytes, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); return; }
    if (Array.isArray(request)) return receiveBatch(request, bytes);
    dispatch(request, bytes, send);
  }
  const tooLarge = prefix => reply(0, { jsonrpc: '2.0', id: leadingId(prefix), error: { code: -32600, message: `Request exceeds ${MAX_REQUEST_BYTES} bytes. Send a recipe once and reuse its revision id, or split the work.` } });
  // A broken transport can interrupt the read loop while a worker is running or the queue is full.
  // Abort outstanding requests immediately, then wait for their cleanup and close the worker.
  const disconnected = () => { for (const entry of waiting) entry.controller.abort(); };
  input.on('error', disconnected);
  try {
    input.setEncoding('utf8');
    let pending = '', discarding = null;
    // An oversized line is answered with an error and skipped up to its newline; the server keeps serving.
    for await (const chunk of input) {
      pending += chunk;
      let newline;
      while ((newline = pending.indexOf('\n')) !== -1) {
        const line = pending.slice(0, newline).replace(/\r$/, ''), bytes = Buffer.byteLength(line); pending = pending.slice(newline + 1);
        if (discarding !== null) { tooLarge(discarding); discarding = null; }
        else if (bytes > MAX_REQUEST_BYTES) tooLarge(line.slice(0, 4096));
        else if (line.trim()) { const batch = receive(line, bytes); if (batch) await batch; }
        // Reading pauses while more than one request's worth waits, so a client can't queue without bound. ping and
        // cancellations sent meanwhile are read once the queue is short again.
        while (queuedBytes > MAX_REQUEST_BYTES || waiting.length > MAX_WAITING) await waiting[0].done;
      }
      if (Buffer.byteLength(pending) > MAX_REQUEST_BYTES) { if (discarding === null) discarding = pending.slice(0, 4096); pending = ''; }
    }
    if (discarding !== null) tooLarge(discarding);
    else if (pending.trim()) await receive(pending, Buffer.byteLength(pending));
  } catch (cause) {
    disconnected();
    throw cause;
  } finally {
    input.off('error', disconnected);
    try { await last; } finally { await host.close(); }
  }
}
