// Execute Pixelbolt tools against their on-disk revisions. A supervised tool runs in its own thread.
// The public entry point also exports the stdio server and its protocol limits.
import { readFile, writeFile, appendFile, mkdir, lstat, realpath, stat, rename, rm, copyFile, link, constants } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import { PixelError, MAX_REQUEST_BYTES, errorReply, isObject, renderProject, inspectProject, briefCells, briefComparison } from './core.js';
import { createRevisionStore } from './revisions.js';
import { ensureOutputFolder, removeEmptyOutputFolders, writeFailure } from './write-group.js';
import { prepareStack } from './stack.js';
import { encodePNG } from './png.js';
import { writeBundle, embedBundleRecipe, outputSummary, describeAnimations, formatJSON } from './export.js';
import { spriteFrames, retexture, canvasTexture } from './godot.js';
import { shareLink } from './share.js';
import { briefCheck } from './check.js';
import { createSequence, createSceneSequence, createBodiesSequenceForCall, figuresSummary } from './sequence.js';
import { compilePoses, draftViews, fields, motionPoses } from './authoring.js';
import { sceneImage } from './scene.js';
import { createSceneBundle, sceneGIF } from './scene-export.js';
import { resolveReferences, assertInside } from './resolve.js';
import { RECOLOR_FORMATS } from './recolor.js';
import { PNG_BYTES } from './import.js';
import { presetReply, findPreset, loadPreset, presetNext, presetPart, effectSource, yardsticksOf, isPresetName, shippedShapes, COMPILERS } from './presets.js';
import { TOPICS, SECTIONED, helpText, jsonTopic, isSchema, resolveTopic } from './help.js';
import { skillCommand } from './skill.js';
import { validateAction, compileAction, patchAction, inspectCommand, prepareRender, renderAction, checkEditableExport, sceneViewAction, importAction, sequenceAction } from './actions.js';
import { tools, sequenceInput, pictureTools, textContent, exportFolder } from './mcp-stdio.js';
export { MAX_ARGUMENT_DEPTH, parseTextArguments, startMCP, TOOL_TIME_LIMIT, TOOL_MEMORY_LIMIT } from './mcp-stdio.js';

const imageContent = ({ data, width, height }) => ({ type: 'image', mimeType: 'image/png', data: encodePNG(data, width, height).toString('base64') });
// The call that draws a recipe beside the two shipped effects nearest it, as the replies of pixel_render and
// pixel_inspect name it where an effect is weak alone.
const BESIDE_LOOK = 'pixel_inspect with this revision and "beside": ["shipped"]';
function viewSummary({ sheet: { data, ...sheet }, nativeSheet, grids, legend, cells, ...view }, brief = false) {
  return { ...(brief ? { count: cells.length } : { cells: briefCells(cells) }), ...view, sheet, ...(nativeSheet && { nativeSheet: { ...nativeSheet, data: undefined } }) };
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

const sequenceSummary = info => ({ directory: 'sequence', pattern: info.pattern, first: info.first, frames: info.frames, fps: info.fps.label, seconds: info.seconds, width: info.width, height: info.height, alpha: info.alpha, placement: info.placement, loop: info.loop, ...(info.events && { events:info.events }), notes: info.notes, ffmpeg: info.commands });
// An MCP call writes at most this much sequence: the studio's download cap. Longer or larger shots go through
// `pixelbolt sequence`, which a person runs on purpose.
const SEQUENCE_BYTES = 512 * 1048576;
// Rigid-body matches and powder clips budget their distinct video pixels before simulation. Larger sequences stream through the CLI.
const SEQUENCE_PIXELS = 550_000_000;
function checkSequenceSize(frames) {
  const total = [...frames.files.values()].reduce((sum, bytes) => sum + bytes.length, 0);
  if (total > SEQUENCE_BYTES) throw new PixelError('sequence', `these ${frames.info.frames} frames come to ${Math.ceil(total / 1048576)} MB, more than one call writes (${SEQUENCE_BYTES / 1048576} MB); lower the size, fps or seconds, or use the pixelbolt sequence command for longer shots`);
  return frames;
}
const withResolved = (summary, resolved) => resolved.length ? { ...summary, resolved } : summary;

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
  // The drafts of new animations that have been looked at beside others: a line each, the draft's key (draftKey in
  // actions.js) and the name its recipe went by, in one file that is only ever appended to, as a revision's sources
  // are, so servers sharing a directory never drop each other's, and a damaged line is skipped. What pixel_inspect
  // counts drafts by, and pixel_render: the CLI reads the same from the look images in a folder. The last 4,096 looks
  // are read (each append is its line and the empty one before it).
  const looksFile = path.join(output, '.revisions', 'looks'), LOOK_LINE = /^([a-f0-9]{18}) ([A-Za-z][A-Za-z0-9_-]{0,127})$/;
  const storedLooks = async () => {
    let text;
    try { text = await readFile(looksFile, 'utf8'); } catch (error) { if (error.code === 'ENOENT') return []; storageFailure(error); }
    const drafts = new Map();
    for (const line of text.split('\n').slice(-8192)) { const [, key, name] = LOOK_LINE.exec(line) ?? []; if (key) drafts.set(name, (drafts.get(name) ?? new Set()).add(key)); }
    return [...drafts].map(([name, keys]) => ({ name, drafts: [...keys] }));
  };
  const relativeToRoot = files => files.map(file => path.relative(root, file).split(path.sep).join('/'));
  // Import and recovery share the same file boundary, including symlink and size checks.
  const pngFile = async (name, field) => {
    if (typeof name !== 'string' || !name.trim()) throw new PixelError(field, 'expected a PNG file path relative to the server root');
    const file = path.resolve(root, name);
    await assertInside(file, root, field);
    const unreadable = error => { throw new PixelError(field, `could not read ${name} (${error.code ?? error.message}). Give an existing PNG file relative to the server root ${root}.`); };
    const info = await stat(file).catch(unreadable);
    if (!info.isFile()) throw new PixelError(field, `${name} is not a regular file. Give an existing PNG file relative to the server root ${root}.`);
    if (info.size > PNG_BYTES) throw new PixelError(field, `${name} exceeds ${PNG_BYTES} bytes`);
    return { file, bytes: await readFile(file).catch(unreadable) };
  };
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
    const named = [['atlas', ['.atlas.json']], ['.tres', ['.tres', '.lit.tres', '.tileset.tres', '.canvas.tres']], ['.tsx', ['.tsx']]];
    for (const [kind, endings] of named) for (const item of plan.filter(each => endings.some(ending => each.file === project.name + ending))) {
      const beside = saved => saved.find(each => fold(path.dirname(each.destination)) === fold(path.dirname(item.destination))) ?? saved[0];
      const lit = item.file === `${project.name}.lit.tres` || (item.file === `${project.name}.tres` &&
        bundle.files.has(`${project.name}.canvas.tres`) && !bundle.files.has(`${project.name}.lit.tres`));
      const canvas = lit ? beside(canvases) : undefined;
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
        if (args.tool !== undefined) {
          if (Object.keys(args).some(key => key !== 'tool' && key !== 'name')) throw new PixelError('tool', 'use tool alone or with name for one option');
          const tool = tools.find(entry => entry.name === args.tool);
          if (!tool) throw new PixelError('tool', 'expected one of ' + tools.map(entry => entry.name).join(', '));
          const options = tool.inputSchema.properties;
          if (args.name !== undefined && !Object.hasOwn(options, args.name)) throw new PixelError('name', `options of ${tool.name}: ${Object.keys(options).join(', ')}`);
          return { content: [textContent(args.name === undefined ? tool : options[args.name])] };
        }
        // (A word that is another topic's part, `terrain`, is read as that topic and part.)
        { const [topic, part] = resolveTopic(args.topic, args.name); if (topic !== args.topic) { args.topic = topic; if (part !== undefined) args.name = part; } }
        // Markdown topics come back as written (the guide and workflow with their sections listed first); JSON ones without the files' indentation.
        if (args.topic !== undefined && !TOPICS.includes(args.topic)) throw new PixelError('topic', `expected one of ${TOPICS.join(', ')}`);
        if (args.name !== undefined && args.topic !== 'preset' && args.topic !== 'draw' && !SECTIONED.has(args.topic) && !isSchema(args.topic)) throw new PixelError('name', 'name goes with topic "preset" (the preset whose source to return), "draw" (a format such as "gif"), "guide", "workflow" and "craft" (the section to return) or a schema topic (the part to return, such as "effects")');
        if (args.full !== undefined && args.topic !== 'presets') throw new PixelError('full', 'full goes with topic "presets" (every preset\'s file and animations)');
        if (args.find !== undefined && (args.topic !== 'presets' || args.full)) throw new PixelError('find', 'find goes with topic "presets", without full (the presets a few words match)');
        if (args.brief !== undefined && (args.topic !== undefined && args.topic !== 'presets' || args.brief && args.full))
          throw new PixelError('brief', 'use brief alone or with topic "presets", without full');
        if (args.brief && args.topic === undefined)
          return { content: [textContent(await helpText('craft', 'A first recipe'))] };
        if (args.topic === 'presets') {
          const reply = body => ({ content: [textContent(body)] });
          return reply(await presetReply(args, { cache: path.join(output, '.presets'),
            ...(onCatalog && { onCatalog: body => onCatalog(reply(body)) }) }));
        }
        if (args.topic === 'preset') {
          // ice-spells:impact is that one effect of the set, with the symbols and colours it uses.
          const { name: whole, effect } = presetPart(args.name), entry = await findPreset(whole, 'name', effect === undefined), loaded = await loadPreset(entry), { inlined } = loaded;
          const source = effect === undefined ? loaded.source : effectSource(entry, loaded.source, effect);
          return { content: [textContent({ name: entry.name, ...(effect !== undefined && { effect }), file: `examples/${entry.file}`, ...(inlined.length && { inlined }), next: presetNext(entry, false, effect), source })] };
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
        if (isMotion && (layers !== undefined || (reference !== undefined && inspection.track?.chain === undefined) || beside !== undefined)) throw new PixelError('arguments', 'use track.layers for a point mask, reference needs track.chain, omit beside');
        if (!walks && poseSheet === undefined && !isMotion && (speed !== undefined || ground !== undefined || suppliedMetadata !== undefined || inspection.track !== undefined)) throw new PixelError('arguments', 'speed, ground and track require view: motion; metadata needs motion or walks');
        const { view: _mode, ...modeOptions } = inspection;
        if (beside !== undefined && (!Array.isArray(beside) || !beside.length || beside.length > 8)) throw new PixelError('beside', 'expected an array of 1 to 8 revision ids ("shipped" in it is the two shipped effects nearest this one)');
        const readRecipeRevision = async (id, where) => {
          const doc = await read(id);
          if (Object.hasOwn(COMPILERS, doc?.format ?? '')) throw new PixelError(where, `revision ${id} is a ${doc.format} sourceRevision; pass the compiled recipe revision instead`);
          return doc;
        };
        // "shipped" in place of a revision: the two shipped effects nearest this recipe in colour, shape and how it
        // plays, each compiled as it ships and shown with its own frames, as the CLI's --beside shipped names them.
        const shipped = () => Promise.all(yardsticksOf(recipe, inspection.animation).map(async item => {
          const [preset, animation] = item.split(':');
          const made = compileAction((await loadPreset(await findPreset(preset))).source, { preset, ...(animation !== undefined && { animation: [animation] }), call: 'mcp' });
          return { id: item.replace(':', ' '), recipe: made.recipe, animation: animation ?? null };
        }));
        const besideItems = beside === undefined ? [] : (await Promise.all(beside.map(async (id, i) => id !== 'shipped' ? [{ id, recipe: await readRecipeRevision(id, `beside[${i}]`) }] : beside.indexOf(id) === i ? shipped() : []))).flat();
        if (besideItems.length > 8) throw new PixelError('beside', 'expected 1 to 8 recipes, and "shipped" is two of them');
        const referenceDoc = reference === undefined ? undefined : await readRecipeRevision(reference, 'reference');
        // A recipe that goes by a shipped preset's name is that preset, not a draft of a new animation.
        const looks = besideItems.length && typeof recipe?.name === 'string' && !await isPresetName(recipe.name) ? await storedLooks() : undefined;
        const inspected = await inspectCommand(recipe, {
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
          besideLook: BESIDE_LOOK,
          shipped: await shippedShapes(),
          ...(looks && { looks, closeLook: ({ frames, scale }) => `pixel_inspect with this revision, "frames": ${JSON.stringify(frames)} and "scale": ${scale}` }),
          formatBesideName: (item, other) => item.animation === undefined ? `${other.name} ${item.id}` : item.id,
          formatBesideError: (item, other, error) => new PixelError(error.path ?? 'beside', `${item.animation === undefined ? `revision ${item.id} (${other.name})` : `the shipped effect ${item.id}`}: ${error.message}`)
        });
        const { project, drawn: view, comparison } = inspected;
        const content = [textContent(withResolved({ ok: true, revision: await keep(recipe, sources), ...(inspectionSource && { sourceRevision: revision ?? await keep(inspectionSource, sources) }), name: project.name, width: project.width, height: project.height, frames: project.frames.length, ...describeAnimations(project, recipe), ...(view.weak && { weak: view.weak }), ...(view.next && { next: view.next }), ...viewSummary(view), ...(inspected.palette && { palette: inspected.palette }), warnings: [...poseWarnings, ...project.warnings] }, resolved)), imageContent(view.sheet)];
        // A look beside others is counted once the recipe is kept, so the store is there to hold it.
        if (inspected.look && LOOK_LINE.test(`${inspected.look.key} ${inspected.look.name}`) && !looks.some(each => each.name === inspected.look.name && each.drafts.includes(inspected.look.key))) await appendFile(looksFile, `\n${inspected.look.key} ${inspected.look.name}\n`).catch(storageFailure);
        if (view.nativeSheet) content.push(imageContent(view.nativeSheet));
        if (view.grids) content.push(textContent(gridText(view)));
        if (inspected.playback) {
          const { reviewFiles } = await import('./review-files.js');
          const files = reviewFiles(inspected.playback), directory = await newFolder(project.name);
          await writeBundle({ files }, directory);
          content.push(textContent({ directory, playback: [...files.keys()] }));
        }
        if (comparison && reference !== undefined) {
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
        const { animation, listFiles, sequence, share, embedRecipe, saveAs, overwrite, brief } = options;
        if (brief && listFiles) throw new PixelError('brief', 'choose brief for a short reply or listFiles for every file');
        if (overwrite !== undefined && saveAs === undefined) throw new PixelError('overwrite', 'give saveAs destinations to replace, or omit overwrite for a new export folder');
        if (options.scale !== undefined && (!Number.isInteger(options.scale) || options.scale < 1 || options.scale > 16)) throw new PixelError('scale', 'expected a whole number from 1 to 16: how many times to enlarge every exported pixel');
        // columns: sheet.columns for this export the same way (a one-row strip), from 1 to the frame count.
        if (options.columns !== undefined && (!Number.isInteger(options.columns) || options.columns < 1 || options.columns > 256)) throw new PixelError('columns', 'expected a whole number from 1 to the frame count: how many frames across the sheet');
        const { preset, fromPng, size, frames: count, recolor, base } = options;
        const fresh = preset !== undefined || fromPng !== undefined;
        if (fresh && [spec, revision, preset, fromPng].filter(v => v !== undefined).length !== 1) {
          throw new PixelError('arguments', 'send just one of project, revision, preset or fromPng');
        }
        const from = fresh ? { sources: fromPng === undefined ? [] : [fromPng], resolved: [] } : await recipeFrom(spec, revision);
        const { resolved, sources } = from;
        let change, sourcePng;
        if (fresh || size !== undefined || count !== undefined || recolor !== undefined || changes !== undefined || base !== undefined) {
          const document = preset === undefined ? from.recipe : (await loadPreset(await findPreset(preset))).source;
          const png = fromPng === undefined ? undefined : (await pngFile(fromPng, 'fromPng')).bytes;
          const prepared = await prepareRender(document, { preset, size, frames: count, recolor, png, changes, base });
          from.recipe = prepared.recipe;
          change = prepared.change;
          sourcePng = prepared.sourcePng;
        }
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
        // A GIF named in saveAs uses the automatic playback scale unless gif specifies one. Stills have none, and saveAs
        // says so.
        const impliedGif = options.gif === undefined && saveAs !== null && typeof saveAs === 'object' && Object.keys(saveAs).some(key => key === 'gif' || key.startsWith('gifs/')) && !(isObject(from.recipe?.animations) && !Object.keys(from.recipe.animations).length);
        const { recipe, bundle, view, gifs, gifNotes, check, weak, next } = await renderAction(from.recipe, {
          reportGrid: true,
          besideLook: BESIDE_LOOK,
          shipped: await shippedShapes(),
          ...(typeof from.recipe?.name === 'string' && !await isPresetName(from.recipe.name) && { looks: await storedLooks() }),
          scale: options.scale,
          columns: options.columns,
          normal: normalDoc, plain: options.plain,
          motionTrack: options.motionTrack,
          stableRims: options.stableRims,
          paper2d: options.paper2d, emissive: options.emissive,
          animation,
          gif: impliedGif ? {} : options.gif,
          expect: options.expect,
          call: 'mcp',
          checkStillsAnimation: true,
          previewView: brief ? 'brief' : true
        });
        const frames = sequence === undefined ? null : checkSequenceSize(createSequence(bundle.project, { ...(options.motionTrack && sequence?.events && { animation:options.motionTrack.animation }), ...(animation !== undefined && { animation }), ...(sequence !== null && typeof sequence === 'object' ? sequence : { fps: undefined }) },
          undefined, options.motionTrack && sequence?.events ? JSON.parse(bundle.files.get(bundle.project.name + '.motion.json')) : undefined));
        let shared;
        if (share === true) {
          try { const link = await shareLink(recipe, version); shared = { link, characters: link.length }; }
          catch (error) { shared = { error: error.message }; }
        }
        // Every PNG this call writes carries the recipe, video frames included.
        if (embedRecipe === true) for (const files of [bundle, frames]) if (files) await embedBundleRecipe(files, recipe, version);
        if (change && embedRecipe === true) change.verified = await checkEditableExport(bundle, recipe, gifs, sourcePng);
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
        const paths = outputSummary(out, files, listFiles === true);
        if (brief) delete paths.files;
        return {
          content: [textContent(withResolved({
            ok: true, revision: savedRevision, ...(change && { change }), directory: out, ...paths,
            frames: bundle.project.frames.length, ...(!brief && describeAnimations(bundle.project, recipe)), playback: path.join(out, 'preview.html'),
            ...(gifs.length && { gifs: { directory: 'gifs', count: gifs.length, scale: gifs[0].scale, width: gifs[0].width, height: gifs[0].height, ...(gifs.length <= 16 && { files: gifs.map(item => `gifs/${item.animation}.gif`) }), notes: gifNotes } }),
            ...(frames && { sequence: sequenceSummary(frames.info) }),
            ...(saves.length && { saved: saves.map(item => ({ file: item.file, path: item.destination, ...(item.replaced && { replaced: true }), ...(item.note && { note: item.note }) })) }),
            ...(weak && { weak }), ...(next && { next }),
            check: briefCheck(check), preview: viewSummary(view, brief),
            ...((!brief || bundle.project.warnings.length) && { warnings: bundle.project.warnings }), ...(shared && { share: shared })
          }, resolved)), imageContent(view.sheet)], ...(preview && preview(bundle.project, {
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
        const referenced = [], resolution = args.preset !== undefined ? { document: (await loadPreset(await findPreset(args.preset))).source, files: [] }
          : await resolveReferences(args.source, { baseDir: root, root, revisions: id => { referenced.push(id); return read(id); }, compilers: COMPILERS });
        const { document, files: sourceFiles } = resolution;
        const format = document?.format;
        if (args.preset === undefined && format !== 'pixelforge-scene' && !Object.hasOwn(COMPILERS, format ?? '')) throw new PixelError('source.format', 'expected pixelforge-poses, pixelforge-scene, pixelforge-autotile, pixelforge-fx, pixelforge-fluid, pixelforge-wave, pixelforge-crystal, pixelforge-powder, pixelforge-bodies, pixelforge-stack or pixelforge-normals');
        for (const key of ['size', 'frames', 'animation', 'slices', 'recolor']) if (args[key] !== undefined && (args.draftViews !== undefined || args.sequence !== undefined)) throw new PixelError(key, `${key} goes with a compile that returns a recipe; leave out draftViews and sequence (a sequence has its own size and length)`);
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
          const limits = { budget: SEQUENCE_PIXELS, command: skillCommand(version) };
          const frames = checkSequenceSize(format === 'pixelforge-bodies'
            ? await createBodiesSequenceForCall(document, args.sequence, limits)
            : sequenceAction(document, args.sequence, limits)), out = await newFolder(document.name);
          await writeBundle(frames, path.join(out, 'sequence'));
          return { content: [textContent({ ok: true, name: document.name, directory: out, sequence: sequenceSummary(frames.info), figures: figuresSummary(frames.info.figures), ended: frames.info.ended })] };
        }
        const { recipe, project, made, metadata, testMap: map, tilemap, margins, kept, recolored, warnings: compiledWarnings, projectWarnings } = compileAction(document, {
          resolution,
          preset: args.preset,
          slices: args.slices,
          frames: args.frames,
          animation: args.animation,
          size: args.size,
          recolor: args.recolor,
          call: 'mcp',
          withTestMap: true
        });
        const view = inspectProject(project, { maxCells: 256 });
        const inputs = [...relativeToRoot(sourceFiles), ...(await Promise.all(referenced.map(sourcesOf))).flat()];
        // An effect written or changed by hand is judged beside shipped ones: the reply names the call that is that
        // look, as the CLI's does (its compile hint), with the two effects it draws under this one.
        const judged = args.preset === undefined && RECOLOR_FORMATS.includes(format) && yardsticksOf(recipe);
        return { content: [textContent({ ok: true, revision: await keep(recipe, inputs), ...(((format === 'pixelforge-stack' && (document.sockets || document.paths || document.poses)) || (format === 'pixelforge-poses' && (document.walkCycles || document.walkReview))) && { sourceRevision: await keep(document, inputs) }), ...made, preview: viewSummary(view), ...(map && { testMap: 'the second image: every tile of the set over a test map', ...(tilemap && { tilemap }) }), ...(margins && { margins }), ...(kept && { kept }), ...(recolored && { recolored }), warnings: [...compiledWarnings, ...projectWarnings], ...(judged && { hint: `Look at it with pixel_inspect: this revision and "beside": ["shipped"] draw its frames in lines above a row each of ${judged.join(' and ')}, shipped effects in its colours that it is held to for size, weight and finish whatever their subject, at one scale, with what each draws in numbers. That is the look for anything built or changed by hand, after every draft (eight drafts or more of what no preset covers, two of a preset tuned to a request it covers): its reply says what to do with it, and pixel_help with topic "craft" and name "New effects" (step 7) what to look for.` }), ...(args.metadata === true && { metadata, ...(document.motions && { motionPoses: motionPoses(document) }) }) }), imageContent(view.sheet), ...(map ? [imageContent(map.sheet)] : [])], ...(preview && preview(project)) };
      } else if (name === 'pixel_scene') {
        const { document, files: sources, warnings: sourceWarnings, plan } = await resolveReferences(args.scene, { baseDir: root, root, revisions: read, compilers: COMPILERS });
        const { scene, frame, image, summary: baseSummary } = sceneViewAction(document, { sourceWarnings, time: args.time ?? 0, lit: args.lit ?? true, density: args.density ?? false, view: args.view ?? 'color', scale: args.scale, guides: args.guides });
        const summary = { ok: true, ...baseSummary, ...(plan && { authoring: plan }), tilemaps: frame.placements.filter(p => p.tilemap).map(p => ({ name: p.name, tiles: p.tiles })), ...(sources.length && { resolved: sources.map(file => path.relative(root, file).split(path.sep).join('/')) }) };
        // The sequence is built before anything is written, so a refused one leaves no folder behind.
        const frames = args.sequence === undefined ? null : checkSequenceSize(createSceneSequence(scene, document.name, args.sequence, plan));
        // One new folder holds whatever the call writes: the scene bundle, the sequence, or both.
        const bundle = args.export === true ? await createSceneBundle(document, { sourceWarnings, plan }) : null;
        if (args.gif !== undefined && (args.gif === null || typeof args.gif !== 'object' || Array.isArray(args.gif))) throw new PixelError('gif', 'expected an object such as {} or { "scale": 4 }');
        if (args.gif !== undefined) {
          const allowed = Object.keys(properties.gif.properties);
          for (const key of Object.keys(args.gif)) if (!allowed.includes(key)) throw new PixelError(`gif.${key}`, `unknown option; use ${allowed.join(', ')}`);
        }
        const gif = args.gif === undefined ? null : sceneGIF(scene, args.gif);
        // Each sidecar stands alone. In a combined reply the scene already names its enlarged placements.
        const uniqueNotes = notes => notes.filter(note => !note.startsWith('mixed-size:') || !summary.warnings.includes(note));
        if (gif) gif.notes = uniqueNotes(gif.notes);
        if (bundle || frames || gif) {
          const out = summary.directory = await newFolder(document.name);
          if (gif) { const { data, notes, ...facts } = gif; await writeFile(path.join(out, `${document.name}.gif`), data, { flag: 'wx' }); summary.gif = { file: path.join(out, `${document.name}.gif`), width: facts.width, height: facts.height, frames: facts.frames, fps: facts.fps.label, duration: facts.duration, colors: facts.colors, bytes: data.length, ...(notes.length && { notes }) }; }
          if (frames) {
            await writeBundle(frames, path.join(out, 'sequence'));
            summary.sequence = sequenceSummary({ ...frames.info, notes: uniqueNotes(frames.info.notes) });
          }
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
          ({ file, bytes } = await pngFile(args.path, 'path'));
        }
        const imported = importAction(bytes, { name: args.name, file, atlas: args.atlas, frame: args.frame, padding: args.padding, frames: args.frames, cutout: args.cutout, pixelize: args.pixelize, colors: args.colors, pitch: args.pitch, names: args.names, align: args.align });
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
