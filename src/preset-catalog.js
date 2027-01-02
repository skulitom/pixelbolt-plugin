// Node-side: the shipped examples an agent can start from instead of drawing an effect or a character from scratch.
// They are read from examples/ whenever they are asked for, so the listing always matches the folder. A preset is a
// top-level examples/*.fluid.json, *.fx.json, *.wave.json, *.crystal.json, *.powder.json, *.bodies.json or *.poses.json source, or a
// plain recipe whose animations all loop (a coin spin, a flickering ember) and that no source there compiles to. Titles
// and notes come from the Fluid, Effects and Powder labs' lists where those have one; anything else is described from its own
// name and animations. A listing reuses shipped measurements only for the same engine and resolved source.
// A short search for a preset and one exact animation reports the clock of that clip.
// Try exact names first, then common file descriptions and motion verbs. Do not treat a
// matching motion alone as a subject match. Never infer a clip from unmeasured names.
// For the projectile families, measure headings in screen coordinates. Never
// turn a direction into an angle for a pose or an isometric turntable.
// Warn of fully opaque native animations before drawing them.
// Requested dimensions and rates are search context. Always return the measured native clock.
// A shipped scene's stills and normal maps also resolve by exact filename.
// The catalog can resolve a plain source or reuse a verified summary without importing
// any compiler. On a miss, load the registry after module initialization. Always hash
// the entire engine, including the lazily loaded modules. Reuse facts in a private
// drawing skill only for identical engine files and index them for its own package.
import { SUBJECTS, isSubject } from './help.js';
import { readdir, readFile, writeFile, mkdir, rename, rm, stat } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { availableParallelism } from 'node:os';
import { measurePresets } from './preset-pool.js';
import { PixelError, isObject, parseColor } from './raster.js';
import { resolveReferences } from './resolve.js';
import { RECOLOR_FORMATS, themeOf, namesColour } from './recolor-themes.js';
import { PARTS } from './preset-parts.js';

export const PRESET_FOLDER = fileURLToPath(new URL('../examples/', import.meta.url));
const SOURCE = /^(.+)\.(fluid|fx|wave|crystal|powder|bodies|poses|autotile|stack)\.json$/;
// A shipped scene is no preset (nothing compiles it to a recipe), but it is the example to start a scene from, so its
// name finds its source too.
const SCENE = /^(.+)\.scene\.json$/;

// How to use the listing. Fewer frames come from compiling with `frames`: a source's own `frames` is its simulation
// or timeline length, so lowering it cuts the effect off before it ends instead of sampling it.
const USE_PRESET = 'Export with pixel_render {"preset": "<name>"} (pixelbolt render --preset <name> --look --out <dir>) or get a recipe with pixel_compile {"preset": "<name>"} (pixelbolt compile --preset <name> --out <new.json>). Both take size, frames and effect recolor (--size 32x32, --frames 8, --recolor frost).';
export const PRESET_GUIDE = `${USE_PRESET} For the source use pixel_help {"topic": "preset", "name": "<name>"}. Edit it and send it as source, or as project for a plain recipe. Fluid presets such as slime simulate liquids. For a breathing or squashing character, use a poses source with one mass body and motions.idle (slime-idle).`;

// What to do with a preset's source: a source compiles; a plain recipe already is one.
export const presetNext = (entry, shell = false, effect) => entry.kind === 'scene'
  ? (shell ? `A scene: pixelbolt presets ${entry.name} --out <new.scene.json> saves it, and each file its assets name is a preset to save beside it under that name (pixelbolt presets <asset> --out <that file>); then pixelbolt scene <new.scene.json> --image <view.png>.` : 'A scene: send source as pixel_scene\'s scene, with each asset\'s file name replaced by its recipe (pixel_compile {"preset": "<asset>"} gives a revision to name as {"revision": id}).')
  : entry.kind === 'recipe'
  ? (shell ? `It is already a recipe: pixelbolt presets ${entry.name} --out <new.json> saves it to edit, then validate, inspect or render that file.` : `It is already a recipe: edit source and send it as project to pixel_validate, pixel_inspect or pixel_render, or use pixel_compile {"preset": "${entry.name}"} for a revision of it as it ships.`)
  : effect !== undefined
  ? (shell ? `This is the ${effect} effect alone, with the symbols and colours it uses. Compile it as it ships with pixelbolt compile --preset ${entry.name} --animation ${effect} --out <new.json>, or save it to build on (pixelbolt presets ${entry.name}:${effect} --out <new source.json>) and compile that.` : `This is the ${effect} effect alone, with the symbols and colours it uses. Compile it as it ships with pixel_compile {"preset": "${entry.name}", "animation": "${effect}"}, or edit source and send it as pixel_compile's source.`)
  : (shell ? `Compile it as it ships with pixelbolt compile --preset ${entry.name} --out <new.json>, or save its source to edit (pixelbolt presets ${entry.name} --out <new source.json>) and compile that.` : `Compile it as it ships with pixel_compile {"preset": "${entry.name}"}, or edit source and send it as pixel_compile's source.`);

// The plain recipes are only known once read; each file is read once per call.
async function readJSON(file) {
  try { return JSON.parse((await readFile(path.join(PRESET_FOLDER, file), 'utf8')).replace(/^\uFEFF/, '')); } catch { return null; }
}
const loops = recipe => {
  if (!recipe || typeof recipe !== 'object' || recipe.format !== undefined || !Array.isArray(recipe.frames) || recipe.frames.length < 2) return false;
  const animations = recipe.animations && typeof recipe.animations === 'object' ? Object.values(recipe.animations) : [];
  return animations.length > 0 && animations.every(item => item && item.loop !== false && Array.isArray(item.frames) && item.frames.length > 1);
};

async function presetFiles() {
  return (await readdir(PRESET_FOLDER, { withFileTypes: true })).filter(entry => entry.isFile() && entry.name.endsWith('.json')).map(entry => entry.name).sort();
}

// Whether a recipe goes by a shipped preset's name (its file's, without .json and the format word, whatever the
// case): it is then that preset, as it ships or tuned to a request it covers, and not a new animation whose drafts
// are counted. Only the folder is listed: no preset is read or compiled for it.
export const isPresetName = async name => typeof name === 'string' && (await presetFiles()).some(file => (SOURCE.exec(file)?.[1] ?? file.slice(0, -5)).toLowerCase() === name.toLowerCase());

// Every preset file with its name: the file name without .json and the format word, or `<name>.<kind>` when two
// presets would share a name.
export async function presetEntries() {
  return entriesFrom(await presetFiles());
}

async function entriesFrom(files) {
  const sources = files.flatMap(file => { const match = SOURCE.exec(file); return match ? [{ file, base: match[1], kind: match[2] }] : []; });
  const compiledTo = new Set(sources.map(entry => entry.base)), recipes = [];
  // Plain recipes are independent. Keep their sorted order and limit the number of open files.
  const plain = files.filter(file => !SOURCE.test(file) && !compiledTo.has(file.slice(0, -5)));
  for (let first = 0; first < plain.length; first += 8) {
    const batch = plain.slice(first, first + 8), documents = await Promise.all(batch.map(readJSON));
    for (const [i, file] of batch.entries()) {
      const document = documents[i];
      if (loops(document)) recipes.push({ file, base: file.slice(0, -5), kind: 'recipe', document });
    }
  }
  const entries = [...sources, ...recipes].sort((a, b) => (a.base < b.base ? -1 : a.base > b.base ? 1 : a.kind < b.kind ? -1 : 1));
  // Names are matched ignoring case, so two bases that differ only in case share a name too.
  const count = new Map(), key = entry => entry.base.toLowerCase();
  for (const entry of entries) count.set(key(entry), (count.get(key(entry)) ?? 0) + 1);
  return entries.map(entry => ({ ...entry, name: count.get(key(entry)) > 1 ? `${entry.base}.${entry.kind}` : entry.base }));
}

// A scene can name a still or normal map outside the looping preset catalog. Match only
// top-level files the package actually ships and an asset pass of a shipped scene actually uses.
async function sceneRecipe(wanted) {
  const files = (await readdir(PRESET_FOLDER, { withFileTypes: true })).filter(item => item.isFile()).map(item => item.name);
  const file = files.find(name => name.toLowerCase() === wanted);
  if (!file) return;
  for (const name of files.filter(name => SCENE.test(name))) {
    const scene = await readJSON(name);
    const usesFile = Object.values(scene?.assets ?? {}).some(asset =>
      asset === file || [asset?.recipe, asset?.normal, asset?.emissive].includes(file));
    if (!usesFile) continue;
    const document = await readJSON(file);
    if (document?.version === 1 && document.format === undefined && Array.isArray(document.frames)) {
      return { file, base: file.slice(0, -5), name: file, kind: 'recipe', document };
    }
    break;
  }
}

// The preset a name means: its name, `<name>.<kind>` or its file name (as the listing gives it, examples/ and all),
// ignoring case. Names are matched against the folder's own listing, never used as a path.
export async function findPreset(name, where = 'preset', scenes = false) {
  if (typeof name !== 'string' || !name.trim()) throw new PixelError(where, 'expected a preset name such as "smoke-puff"; pixel_help {"topic": "presets"} lists them');
  const wanted = name.trim().toLowerCase().replace(/^examples\//, ''), files = await presetFiles();
  // A name can be the base, the base with its kind, or the whole filename. Check every
  // possible base together so case collisions keep their qualified names.
  const stem = wanted.replace(/\.json$/, ''), bases = new Set([wanted, stem, stem.replace(/\.[^.]+$/, '')]);
  const candidates = files.filter(file => bases.has((SOURCE.exec(file)?.[1] ?? file.slice(0, -5)).toLowerCase()));
  const sourcesOnly = candidates.length > 0 && candidates.every(file => SOURCE.test(file));
  let entries = await entriesFrom(sourcesOnly ? candidates : files);
  // Where a source is read, not compiled, a shipped scene answers to its name as well.
  if (scenes) for (const file of await readdir(PRESET_FOLDER)) { const match = SCENE.exec(file); if (match && [match[1], file].some(alias => alias.toLowerCase() === wanted)) return { file, base: match[1], name: match[1], kind: 'scene' }; }
  const found = entries.filter(entry => [entry.name, `${entry.base}.${entry.kind}`, entry.file].some(alias => alias.toLowerCase() === wanted));
  if (found.length === 1) return found[0];
  if (STILLS[stem]) return { file: `${stem}.json`, base: stem, name: stem, kind: 'recipe', document: await readJSON(`${stem}.json`) };
  if (wanted.endsWith('.json')) {
    const asset = await sceneRecipe(wanted);
    if (asset) return asset;
  }
  // A failed lookup suggests names from the complete catalog.
  if (sourcesOnly) entries = await entriesFrom(files);
  const shared = entries.filter(entry => entry.base.toLowerCase() === wanted);
  if (shared.length > 1) throw new PixelError(where, `"${name}" names ${shared.length} presets: use ${shared.map(entry => `"${entry.name}"`).join(' or ')}`);
  const near = entries.filter(entry => entry.name.toLowerCase().includes(wanted) || wanted.includes(entry.base.toLowerCase())).slice(0, 6);
  throw new PixelError(where, `no preset named "${name}"${near.length ? `; did you mean ${near.map(entry => `"${entry.name}"`).join(', ')}?` : '.'} pixel_help {"topic": "presets"} (pixelbolt presets in a shell) lists them`);
}

// A preset's source with the files it names (an fx symbol drawn from a pose source, say) inlined, so it compiles
// anywhere: as shipped, or edited and sent back as pixel_compile's source.
export async function loadPreset(entry) {
  const document = entry.document ?? await readJSON(entry.file);
  if (document === null) throw new PixelError('preset', `examples/${entry.file} could not be read`);
  // A scene keeps its assets as the files it names: inlined, the glade is 18 KB of tiles before its 2 KB of scene.
  if (entry.kind === 'scene') return { source: document, inlined: [] };
  const { document: resolved, files } = await resolveReferences(document, { baseDir: PRESET_FOLDER, root: PRESET_FOLDER });
  return { source: resolved, inlined: files.map(file => `examples/${path.relative(PRESET_FOLDER, file).split(path.sep).join('/')}`) };
}

// "ice-spells:impact" names one effect of a preset whose source holds several: the piece a new effect starts from.
export function presetPart(name) {
  const at = typeof name === 'string' ? name.indexOf(':') : -1;
  return at < 0 ? { name } : { name: name.slice(0, at), effect: name.slice(at + 1) };
}

// One line of facts per preset, from compiling it: what an agent compares with the request before picking one.
// Everything but the name, kind and file depends only on the engine and the preset's resolved source, so a cache
// (`store`, from openCache) keeps those facts under a key of both, and `fresh` marks facts to add to the local cache.
// With `measuring` false (past the listing's budget) only cached facts are used; `summary` is null without them.
const FACTS = ['for', 'size', 'frames', 'plays', 'colors', 'animations', 'durations', 'opaque', 'moreAnimations'];
export const isFacts = value => value !== null && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).every(key => FACTS.includes(key))
  && typeof value.for === 'string' && typeof value.size === 'string' && Number.isInteger(value.frames) && typeof value.plays === 'string'
  && Number.isInteger(value.colors) && value.animations !== null && typeof value.animations === 'object' && !Array.isArray(value.animations)
  && (value.durations === undefined || isObject(value.durations))
  && (value.opaque === undefined || Array.isArray(value.opaque)
    && value.opaque.every(key => typeof key === 'string' && Object.hasOwn(value.animations, key)));
async function summarize(entry, store, measuring, shipped) {
  const { source, id, known, included } = await prepare(entry, store, shipped), hit = known !== undefined;
  if (!hit && !measuring) return { summary: null };
  const facts = known ?? included ?? (await import('./presets.js')).measurePreset(entry, source);
  return { summary: { name: entry.name, kind: entry.kind, file: `examples/${entry.file}`, ...facts }, id, facts, fresh: !hit };
}
async function prepare(entry, store, shipped) {
  const { source } = await loadPreset(entry);
  const id = store || shipped ? factsKey(entry, source) : undefined;
  const known = store?.cached[id], included = shipped?.[id];
  return { source, id, known: isFacts(known) ? known : undefined, included: isFacts(included) ? included : undefined };
}

// A frame by what it draws, whatever its colours and wherever on a canvas it sits: its opaque pixels cut to their
// box. Undefined for a frame that draws nothing. A shipped preset recoloured, retimed, compiled with fewer frames
// or on a larger canvas keeps the shapes of its frames, so they tell its drawing from a new one (shippedShapes;
// shippedShare in actions.js).
const SHAPE_HEX = 5;
export function frameShape(width, height, data) {
  let left = width, top = height, right = -1, bottom = -1;
  for (let y = 0, at = 3; y < height; y++) for (let x = 0; x < width; x++, at += 4) if (data[at]) { if (x < left) left = x; if (x > right) right = x; if (y < top) top = y; bottom = y; }
  if (right < 0) return undefined;
  const w = right - left + 1, h = bottom - top + 1, mask = Buffer.alloc(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) mask[y * w + x] = data[((y + top) * width + x + left) * 4 + 3] ? 1 : 0;
  return createHash('sha256').update(`${w}x${h}`).update(mask).digest('hex').slice(0, SHAPE_HEX);
}

// The engine a listing is measured with: the package version and every file that can change a preset's facts (the
// compilers and renderer in src/, excluding the Studio HTTP server that the MCP bundle omits, and the labs' lists the titles come from), so a cache never outlives an engine
// change, released or not. It is hashed when this module loads, which is when the running code was read, and again for
// each listing: if the files changed since (an update under a running server), this process runs the old code, so it
// neither reads nor writes the cache. Null when the files can't be read, which turns the cache off.
const ENGINE_FOLDER = fileURLToPath(new URL('..', import.meta.url));
const ENGINE_FILES = ['package.json', 'studio/effects-controls.js', 'studio/fluid-controls.js', 'studio/powder-controls.js'];
async function engineFingerprint(copy) {
  try {
    const src = copy ? [...copy.keys()].filter(file => /^src\/[^/]+$/.test(file))
      : (await readdir(path.join(ENGINE_FOLDER, 'src'))).map(name => 'src/' + name);
    const files = src.filter(file => file.endsWith('.js') && file !== 'src/server.js').sort();
    const hash = createHash('sha256');
    for (const file of [...ENGINE_FILES, ...files]) {
      // MCP bundles store LF text even when the source checkout uses CRLF.
      const bytes = copy ? copy.get(file) : await readFile(path.join(ENGINE_FOLDER, file));
      const content = bytes.includes(13) ? bytes.toString('utf8').replace(/\r\n/g, '\n') : bytes;
      hash.update(`${path.basename(file)}\0`).update(content).update('\0');
    }
    return hash.digest('hex');
  } catch { return null; }
}
const LOADED_ENGINE = engineFingerprint();
const digest = text => createHash('sha256').update(text).digest('hex');
export const factsKey = (entry, source) => digest(JSON.stringify([entry.kind, entry.base, source]));

// The generator always compiles and renders the actual files, even when a previous index is installed.
export async function buildPresetFacts() {
  const { measured } = await import('./presets.js');
  const engine = await LOADED_ENGINE, facts = {}, shapes = new Set();
  for (const entry of await presetEntries()) {
    const { source } = await loadPreset(entry), { project, facts: found } = measured(entry, source);
    facts[factsKey(entry, source)] = found;
    for (const frame of project.frames) { const shape = frameShape(project.width, project.height, frame.data); if (shape) shapes.add(shape); }
  }
  if (!engine || engine !== await engineFingerprint()) throw new Error('The preset engine changed or could not be read. Run the generator again.');
  // shapes: every frame of every preset by shape, sorted, end to end.
  return { engine, checksum: digest(JSON.stringify(facts)), facts, shapes: [...shapes].sort().join('') };
}

// The shapes of every shipped preset's frames, from the facts shipped with this engine: what a draft is held
// against to tell a shipped drawing from a new one (`shipped` in actions.js). Empty where the facts are missing,
// damaged or measured with another engine: then no drawing is taken for shipped, nor for new before its third draft.
let shapesRead;
export const shippedShapes = () => shapesRead ??= (async () => {
  try {
    const { engine, shapes } = JSON.parse(await readFile(new URL('./preset-facts.json', import.meta.url), 'utf8'));
    if (engine === await LOADED_ENGINE && typeof shapes === 'string' && shapes.length % SHAPE_HEX === 0 && /^[a-f0-9]*$/.test(shapes)) return new Set(shapes.match(new RegExp(`.{${SHAPE_HEX}}`, 'g')) ?? []);
  } catch { /* none */ }
  return new Set();
})();

// Reuse the measurements shipped with this engine for exactly the resolved sources they describe.
// An edited source or engine still takes the normal measurement path. Each listing owns its returned facts.
async function shippedFacts(fingerprint) {
  if (!fingerprint) return;
  try {
    const { engine, checksum, facts } = JSON.parse(await readFile(new URL('./preset-facts.json', import.meta.url), 'utf8'));
    if (engine === fingerprint && isObject(facts) && checksum === digest(JSON.stringify(facts))) return facts;
  } catch { /* An installation without shipped facts measures the sources itself. */ }
}

// A plain drawing skill has a private package.json. Confirm every copied engine
// file against the original package before indexing that exact copy. Each lookup
// still checks the installed engine and the resolved source. No draft approvals.
export async function drawingFacts(copy) {
  const loaded = await LOADED_ENGINE;
  const facts = await shippedFacts(loaded);
  if (!facts) return;
  const original = new Map(copy);
  original.set('package.json', await readFile(path.join(ENGINE_FOLDER, 'package.json')));
  if (await engineFingerprint(original) !== loaded) return;
  const engine = await engineFingerprint(copy);
  if (engine) return { engine, checksum: digest(JSON.stringify(facts)), facts };
}

// The cache a listing reads and writes in `directory` (the MCP server's export directory gives `.presets` in it): one
// JSON file per engine, mapping a hash of each preset's resolved source to its facts. A missing or damaged file is
// measured afresh. A new file is written beside the old one and renamed over it, so servers that share the directory
// never read half a file, and the folder keeps the newest few engines' files (two versions sharing a directory both
// stay warm). Undefined when the engine changed under this process or can't be read: the listing then measures.
const KEEP_ENGINES = 3, STALE_TEMP_MS = 3600000;
async function openCache(directory, fingerprint) {
  if (!fingerprint) return undefined;
  const file = path.join(directory, `${fingerprint}.json`);
  let cached = {};
  try { const read = JSON.parse(await readFile(file, 'utf8')); if (read && typeof read === 'object' && !Array.isArray(read)) cached = read; } catch { /* measured afresh */ }
  async function save(entries) {
    // Only inside a folder that already exists (the server's export directory), so a listing alone, which pixel_help
    // gives, never creates the output folder in a user's project. It still writes there, so pixel_help isn't
    // annotated read-only.
    await mkdir(directory).catch(error => { if (error.code !== 'EEXIST') throw error; });
    const temp = path.join(directory, `${randomUUID()}.tmp`);
    try { await writeFile(temp, JSON.stringify(entries)); await rename(temp, file); } finally { await rm(temp, { force: true }); }
    const now = Date.now(), engines = [];
    for (const name of await readdir(directory)) {
      const full = path.join(directory, name);
      if (/^[0-9a-f]{64}\.json$/.test(name) && name !== path.basename(file)) engines.push({ full, time: (await stat(full)).mtimeMs });
      // A temp file a killed call left behind.
      else if (/^[0-9a-f-]{36}\.tmp$/.test(name) && now - (await stat(full)).mtimeMs > STALE_TEMP_MS) await rm(full, { force: true });
    }
    for (const { full } of engines.sort((a, b) => b.time - a.time).slice(KEEP_ENGINES - 1)) await rm(full, { force: true });
  }
  return { cached, save };
}

const unmeasuredPreset = entry => ({ name: entry.name, kind: entry.kind, file: `examples/${entry.file}`, unmeasured: true });

function presetListing(presets) {
  const unmeasured = presets.filter(entry => entry.unmeasured).length;
  return { guide: PRESET_GUIDE, presets, ...(unmeasured && { note: `${unmeasured} presets were listed without measuring them, to keep this call short; pixel_compile one by name to see it.` }) };
}

// The whole listing. A preset that fails to compile is listed with its error, so one broken file hides nothing else.
// A preset whose engine and source match the shipped measurements needs no compilation. Past `budget` milliseconds (a slow machine, a growing folder) the rest are listed by
// name, kind and file only, so the call stays well inside the MCP server's time limit. With `cache`, a folder, each
// preset is measured once per engine and source, and later listings read its facts from there, past the budget too.
// The cache only ever saves time: when it can't be read or written, the listing measures as it would without it.
// `concurrency: 1` uses the original in-thread path. Larger values are capped at eight and leave one available core
// free (at least one); cached facts and a lone miss never need a pool.
// `only`, a test of an entry, lists just those presets (a shell's `presets --find` can use cached entries without replacing the full cache).
export async function listPresets(options) {
  return measureListing(await presetEntries(), options);
}

async function measureListing(all, { budget = 20000, cache, only, onCatalog, concurrency = Math.max(1, Math.min(8, availableParallelism() - 1)) } = {}) {
  if (!Number.isInteger(concurrency) || concurrency < 1) throw new RangeError('concurrency must be a positive integer');
  concurrency = Math.min(concurrency, Math.max(1, Math.min(8, availableParallelism() - 1)));
  const loaded = cache !== undefined || budget > 0 ? await LOADED_ENGINE : null;
  const fingerprint = loaded && loaded === await engineFingerprint() ? loaded : null;
  const [store, shipped] = await Promise.all([
    cache === undefined ? undefined : openCache(cache, fingerprint).catch(() => undefined),
    budget > 0 ? shippedFacts(fingerprint) : undefined
  ]);
  const presets = [], kept = {};
  // Start the budget after setup (hashing the engine, reading the folder); source resolution and worker startup
  // count toward it, and only work already in flight can finish past it.
  const entries = only ? all.filter(only) : all, start = Date.now();
  // Resolve and check the cache before making a pool: a warm listing, or a single miss, needs no workers. The
  // explicit serial path keeps its original load/measure order. A non-positive budget uses that path too: at zero,
  // its inclusive clock check can admit the first preset before loading it. Pool preparation would lose that turn.
  // Both paths gather facts and save in preset order.
  // MCP records the names and cached facts before any compilation, including on a single-core host.
  const parallel = budget > 0 && (concurrency > 1 || onCatalog) ? await parallelSummaries(entries, store, start + budget, concurrency, onCatalog, shipped) : null;
  let added = 0;
  for (const [index, entry] of entries.entries()) {
    const measuring = Date.now() - start <= budget;
    try {
      const result = parallel ? parallel[index] : await summarize(entry, store, measuring, shipped);
      if (result.error !== undefined) { presets.push({ name: entry.name, kind: entry.kind, file: `examples/${entry.file}`, error: result.error }); continue; }
      const { summary, id, facts, fresh } = result;
      if (!summary) { presets.push(unmeasuredPreset(entry)); continue; }
      presets.push(summary);
      if (store) { kept[id] = facts; if (fresh) added++; }
    } catch (error) {
      if (!measuring) { presets.push(unmeasuredPreset(entry)); continue; }
      presets.push({ name: entry.name, kind: entry.kind, file: `examples/${entry.file}`, error: error.message });
    }
  }
  // Only presets in this listing are kept, so the file never grows past the folder.
  if (store && !only && (added || Object.keys(kept).length !== Object.keys(store.cached).length)) await store.save(kept).catch(() => {});
  return presetListing(presets);
}

// What pixel_help topic presets and `pixelbolt presets` return unless asked for the full listing: one line per preset,
// keyed by its name, with the facts an agent compares with a request and what the preset is for. The full listing
// (the file and every animation's frames) was 21 KB for 72 presets, read on every effect request.
export const BRIEF_NOTE = 'Each preset reads: kind, size, frames (in how many animations, when more than one), loop or one-shot, colours, then what it is for. pixel_help {"topic": "presets", "full": true} (pixelbolt presets --full) adds each preset\'s file and every animation\'s frames.';
export function briefListing({ guide, presets, note }) {
  const line = entry => {
    if (entry.error !== undefined) return `${entry.kind}; fails to compile: ${entry.error}`;
    if (entry.unmeasured) return `${entry.kind}; not measured, to keep this call short`;
    const count = Object.keys(entry.animations).length + (entry.moreAnimations ?? 0);
    return `${entry.kind}, ${entry.size}, ${entry.frames} frames${count > 1 ? ` in ${count} animations` : ''}, ${entry.plays}, ${entry.colors} colours. ${entry.for}`;
  };
  return { guide: `${guide} ${BRIEF_NOTE}`, presets: Object.fromEntries(presets.map(entry => [entry.name, line(entry)])), ...(note && { note }) };
}

// The presets a few words mean, so an agent reads the lines it can use and not the whole listing (8 KB for 73 presets,
// read for one line). In order: the presets whose names hold the most of the words, with those the words mean by
// another name (a shockwave is a nova, a comet a meteor); else those whose lines or animation names hold the most;
// else those named for the element a word names. A colour or an element beside something to find (a poison nova, a
// blue torch) is how to compile what was found, and the reply says so. A word matches as written or without a plural
// or -ing ending, ignoring case, and in a name as the start or the end of a compound too (campfire, fireball).
export const FIND_NOTE = `${USE_PRESET} Get the source with pixel_help {"topic": "preset", "name": "<name>"} (pixelbolt presets <name>). Find palette keys with pixel_inspect and palette: true (inspect --palette).`;
export function presetWords(query, where = 'find') {
  const words = typeof query === 'string' ? query.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean) : [];
  if (!words.length) throw new PixelError(where, 'expected words to look for, such as "fire" or "water splash"');
  return words;
}
// Shipped stills: no preset (nothing plays), but the examples a typed picture starts from, so their names find them and a
// search that finds no preset says so.
export const STILLS = { 'rpg-interface': 'a panel, buttons and bars', 'tiny-dungeon': 'heroes, monsters, things and tiles at 16×16' };
// What a still picture is asked for by is help.js's list of subjects. A search by one names its example beside whatever
// preset it finds: "icon" found the plus signs of a healing aura and nothing else.
const pictureNote = words => {
  // A subject may be two words (a health bar).
  const asked = words.flatMap((word, i) => [word, `${word} ${words[i + 1]}`]), subjects = SUBJECTS.filter(({ still, words: own }) => still && STILLS[still] && asked.some(word => isSubject({ words: own }, word)));
  const names = [...new Set(subjects.map(subject => subject.still))], section = subjects[0]?.section;
  return names.length ? { picture: `Where you can run a script, draw a picture of one in your own code and pack it: pixel_help {"topic": "craft", "name": "Drawing freely"} (pixelbolt help craft "Drawing freely"). As a recipe it is typed as a grid: pixel_help {"topic": "craft", "name": "${section}"} (pixelbolt help craft "${section}"), then ${names.map(name => `pixel_help {"topic": "preset", "name": "${name}"} (${STILLS[name]})`).join(' and ')}, a finished one to start from.` } : undefined;
};
const NOT_A_CHARACTER = /,? not a character/g;
// What each kind of preset is called, for a search word that names a kind rather than a preset.
const KIND_WORDS = { powder: 'sand powder sandbox grains falling', bodies: 'bodies body rigid physics ball balls box boxes crate crates rope ropes chain chains joint joints hinge hinges pendulum swinging hanging cloth', wave: 'wave waves ripple ripples portal', autotile: 'tile tiles tileset tilesets terrain terrains autotile ground floor platform', crystal: 'crystal crystals gem gems', fluid: 'fluid liquid gas smoke', fx: 'particles particle spell spells', poses: 'character rig' };
// Words that say nothing about which preset: left out of a search that has others.
const STOP = new Set(['a', 'an', 'the', 'of', 'for', 'with', 'and', 'in', 'on', 'to', 'up', 'effect', 'effects', 'animation', 'animated', 'pixel', 'art', 'sprite', 'loop', 'looping']);
// Other words for what presets show: the searches to make instead, then the words that mean them. A search is a
// preset's name or part of one, or a word of its line or of an animation's name ("projectile" is in every spell
// set). A word listed here finds a name only as a whole word, so light is not lightning and wind is not a windmill.
// A test holds that every search still finds a shipped preset.
const MEANS = [
  ['nova|dust wave|blast', 'shockwave'],
  ['nova|shield|healing circle', 'ring halo'],
  ['shield', 'barrier ward forcefield protection'],
  ['explosion|blast', 'boom bomb explode exploding detonation burst'],
  ['meteor', 'comet asteroid'],
  ['lightning strike|fireball|projectile', 'bolt'],
  ['projectile|fireball', 'arrow bullet missile shot'],
  ['plasma globe|fireball|projectile', 'orb'],
  ['teleport|lightning strike|healing circle', 'beam laser ray pillar'],
  ['lightning|electric', 'thunder zap shock electricity'],
  ['coin sparkle|sparks', 'spark glitter twinkle star confetti firework'],
  ['teleport|portal|healing circle', 'summon spawn warp'],
  ['portal', 'gate gateway rift'],
  ['area|healing circle|toxic pool', 'zone aoe hazard'],
  ['toxic pool|rain splash', 'puddle'],
  ['toxic pool', 'sludge swamp'],
  ['rain splash', 'raindrop raindrops drizzle shower downpour'],
  ['stun stars', 'stunned dizzy dazed daze knockout confused'],
  ['ground slam', 'stomp quake earthquake smash pound hammer'],
  ['aura|hero magic|buff|shield', 'aura'],
  ['buff|aura|hero magic|healing circle', 'charge level powerup'],
  ['plasma globe|aura|hero magic|buff', 'energy power'],
  ['healing circle|regen aura', 'heal cure regen regeneration recover'],
  ['slash|swing trail', 'cut swipe melee'],
  ['impact|slash', 'hit punch damage'],
  ['splash|slime burst|drip', 'blood gore bleed'],
  ['shadow', 'dark darkness curse hex void necrotic'],
  ['holy|healing circle', 'bless blessing divine'],
  ['frost|ice|freeze', 'frozen cold chill'],
  ['fire', 'blaze inferno'],
  ['dry ice|steam|smoke puff|boiling pot', 'mist fog haze vapor vapour'],
  ['smoke puff|dust wave|dry ice', 'cloud poof'],
  ['dust wave|swing trail|smoke puff', 'dash'],
  ['wall torch|campfire stones|lantern|teleport', 'light glow lamp'],
  ['torch', 'candle'],
  ['campfire', 'bonfire'],
  ['geyser|waterfall', 'fountain'],
  ['waterfall|dam break', 'river stream'],
  ['vortex|magic swirl', 'tornado whirlwind cyclone twister whirlpool spiral'],
  ['vortex|dust wave|leaves|flag', 'wind gust breeze'],
  ['leaves', 'leaf'],
  ['shards|crate smash|quarry blast', 'debris rubble shatter'],
  ['ice shatter|crate smash', 'break crack crumble destroy'],
  ['dust puff', 'landing land jump footstep skid'],
  ['lava bubble', 'magma molten pop'],
  ['level up', 'levelup upgrade rankup'],
  ['cannon', 'gun gunshot'],
  ['effects|dust wave|smoke puff', 'dust'],
  ['ember|effects|campfire stones', 'ember'],
  ['coin|chest', 'pickup loot treasure collectible'],
  ['geode|quartz cluster|pyrite|ice crystal', 'jewel diamond ruby emerald amethyst'],
  ['slime', 'jelly blob goo ooze']
];
export const PRESET_MEANINGS = new Map(MEANS.flatMap(([to, from]) => from.split(' ').map(word => [word, to.split('|').map(search => search.split(' '))])));
// The kinds of preset a theme recolours.
const RECOLORED = new Set(RECOLOR_FORMATS.map(format => format.slice('pixelforge-'.length)));

const wordsOf = text => text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
// A word as it may be written: itself, and without a plural or -ing ending (flames is flame, burning burn, blazing blaze).
const forms = word => [word, ...[[/(?<=[sxz]|ch|sh)es$/, ''], [/(?<!s)s$/, ''], [/ing$/, ''], [/ing$/, 'e']].map(([end, to]) => word.replace(end, to)).filter(form => form !== word && form.length >= 3)];
// Whether a text has the word among its own. A name may hold it as one half of a compound too (campfire, fireball,
// waterfall): four letters or more beside three or more, so a wheel holds no heel and a knight no night.
const holds = (text, word, compound = false) => {
  const mine = forms(word), halves = mine.filter(form => compound && form.length >= 4);
  return text.some(each => forms(each).some(form => mine.includes(form) || halves.some(half => form.length >= half.length + 3 && (form.startsWith(half) || form.endsWith(half)))));
};
const meanings = word => forms(word).map(form => PRESET_MEANINGS.get(form)).find(Boolean);
// The items that score highest, in their order; none when nothing scores.
const most = (items, score) => {
  const scored = items.map(item => [item, score(item)]), top = Math.max(0, ...scored.map(([, value]) => value));
  return top ? scored.filter(([, value]) => value === top).map(([item]) => item) : [];
};

// What words find among `all` (each a name and a kind). `texts` maps a measured preset's name to its line and
// animation names; without it only names are read, and `settled` is false when a line would have been needed.
// `hint` is a word of the search that asks for a colour, with the found presets a theme recolours (none: any effect),
// and `sought` is every word looked for.
function search(all, words, texts) {
  const content = words.filter(word => !STOP.has(word)), asked = content.length ? content : words;
  const names = new Map(all.map(entry => [entry.name, wordsOf(entry.name)])), lines = new Map([...texts ?? []].map(([name, text]) => [name, wordsOf(text)]));
  const inName = (entry, word, whole = false) => holds(names.get(entry.name), word, !whole);
  const inLine = (entry, word) => lines.has(entry.name) && holds(lines.get(entry.name), word);
  const direct = word => all.filter(entry => inName(entry, word, Boolean(meanings(word))));
  let settled = true;
  const byLine = list => {
    if (!texts) { settled = false; return []; }
    return most(all, entry => list.filter(word => inLine(entry, word)).length);
  };
  const sought = [];
  const reach = word => {
    const out = direct(word);
    for (const other of meanings(word) ?? []) {
      sought.push(...other);
      const named = most(all, entry => other.filter(each => inName(entry, each, true)).length);
      out.push(...(named.length ? named : byLine(other)));
    }
    return [...new Set(out)];
  };
  const seek = list => {
    sought.push(...list);
    const reached = list.map(reach), named = most([...new Set(reached.flat())], entry => reached.filter(each => each.includes(entry)).length);
    return named.length ? named : byLine(list);
  };
  // A colour or an element beside something to find is how to compile it (a poison nova, a blue torch). With only
  // such words, the thing is the last that is in a name, else the last (a green fire, a blue flame).
  const themed = asked.filter(word => themeOf(word) !== undefined), plain = asked.filter(word => themeOf(word) === undefined);
  const thing = plain.length ? undefined : themed.findLast(word => direct(word).length) ?? themed.at(-1);
  const subject = plain.length ? plain : [thing];
  let colour = plain.length ? themed[0] : themed.find(word => word !== thing), found = seek(subject);
  const missedSubject = !found.length && plain.length > 0;
  // Nothing by the other words: every word is one to find, as an ice wizard finds what is of ice.
  if (!found.length && plain.length && colour) { found = seek(asked); colour = undefined; }
  // Nothing by a word that names an element: the presets named for the element, as acid finds poison's.
  const element = !found.length && settled;
  if (element) found = all.filter(entry => asked.some(word => themeOf(word) !== undefined && inName(entry, themeOf(word))));
  const effects = () => found.filter(entry => RECOLORED.has(entry.kind));
  let hint;
  if (colour && found.length && settled) {
    // Made in that element already: those are the ones asked for. A line that says so asks for no other colour.
    const own = [colour, themeOf(colour)], same = found.filter(entry => own.some(each => inName(entry, each)));
    if (same.length) found = same;
    else if (effects().length && !found.some(entry => own.some(each => inLine(entry, each)))) hint = { word: colour, entries: effects() };
  } else if (!plain.length && settled) {
    // A word alone that is in a name is the thing. Otherwise a theme's or a colour's name is a colour to compile
    // in, and so is a word only a theme knows: for what the word means (blood: a splash), else for any effect.
    const word = colour ?? thing;
    if (!direct(word).length && (namesColour(word) || element)) hint = { word, entries: meanings(word) ? effects() : [] };
  }
  return { found, hint, sought, settled, missedSubject };
}
// The pieces of shipped effects (preset-parts.js) the words name: those the most of the words name, four at most.
// Shipped effects to put a new one beside, one-shots and loops, each with its canvas and the colour family it is in
// (tintOf): bold shapes, clear beats and a clean end or seam. They are the ones blind judges marked highest among the
// shipped effects of each colour, with the effects built since for what agents were asked for most.
export const YARDSTICKS = {
  once: [['fire-spells:impact', 64, 64, 'warm'], ['fire-explosion', 96, 96, 'warm'], ['lava-bubble', 48, 40, 'warm'], ['ground-slam', 96, 56, 'earth'], ['dust-puff', 64, 24, 'earth'],
    ['coin-sparkle', 64, 64, 'gold'], ['holy-spells:impact', 64, 64, 'gold'], ['level-up', 64, 96, 'gold'], ['healing-circle', 96, 72, 'green'], ['poison-spells:impact', 64, 64, 'green'],
    ['ice-shatter', 64, 64, 'blue'], ['teleport-in', 96, 128, 'blue'], ['slash-hit', 80, 64, 'blue'], ['frost-nova', 144, 96, 'blue'], ['shadow-spells:impact', 64, 64, 'purple'],
    ['smoke-puff', 32, 32, 'grey'], ['cannon-smoke', 128, 64, 'grey']],
  loop: [['fire-spells:buff', 64, 64, 'warm'], ['wall-torch', 64, 96, 'warm'], ['stun-stars', 48, 32, 'gold'], ['toxic-pool', 64, 48, 'green'], ['regen-aura', 48, 58, 'green'],
    ['ice-crystal', 96, 80, 'blue'], ['rain-splash', 64, 32, 'blue'], ['vortex', 64, 64, 'purple'], ['magic-swirl', 48, 48, 'purple'], ['chimney-smoke', 64, 96, 'grey'], ['steam-vent', 32, 48, 'grey']]
};
// The colour family most of a palette's colours are in (warm reds and oranges; the dull browns of earth; gold; green;
// blue; purple; grey), or none where it has only blacks and whites: what an effect looks like at a glance. Outline
// darks, highlights near white and colours mostly see-through say nothing, and a colour counts for as much as it is
// bright: the lights of an effect are its body and the darks its edges (gold stars edged in brown are gold).
// (Whole numbers only, so every engine agrees.)
export function tintOf(palette) {
  const counts = { warm: 0, earth: 0, gold: 0, green: 0, blue: 0, purple: 0, grey: 0 };
  for (const value of Object.values(isObject(palette) ? palette : {})) {
    let color;
    try { color = parseColor(value); } catch { continue; }
    const [r, g, b, a] = color, max = Math.max(r, g, b), delta = max - Math.min(r, g, b);
    if (a < 96 || max < 56) continue;
    if (delta * 5 < max) { if (max < 236) counts.grey += max; continue; }
    if (max === r) counts[g >= b ? (delta * 100 < 62 * max && max < 236 ? 'earth' : (g - b) * 60 < 36 * delta ? 'warm' : 'gold') : ((b - g) * 60 < 30 * delta ? 'warm' : 'purple')] += max;
    else if (max === g) counts[r > b && (r - b) * 60 > 40 * delta ? 'gold' : 'green'] += max;
    else counts[g > r || (r - g) * 60 < 15 * delta ? 'blue' : 'purple'] += max;
  }
  const top = Object.keys(counts).reduce((best, each) => counts[each] > counts[best] ? each : best);
  return counts[top] ? top : undefined;
}
// The two of those playing as an effect does that are nearest it: of its colour family first, then of a family next
// to it (TINT_NEAR), and among those the ones whose canvas is nearest its own in shape (a blow on the ground is wide,
// a burst square, a column or a flame tall, so the shape goes with the kind). An effect of fire is put beside fire,
// not beside rain because both are wide, and a gold one with one gold effect to go beside takes a fiery second.
// (Divisions only, so every engine agrees.)
const TINT_NEAR = { warm: ['gold', 'earth'], gold: ['warm'], earth: ['warm', 'grey'], grey: ['earth'], blue: ['purple'], purple: ['blue'], green: [] };
// One that is named as they are goes beside its namesake first, and that one's family: a healing burst round a hero
// was put beside two fires, since most of its colours are the hero's.
const NAMELESS = new Set(['spells', 'up', 'in', 'hit', 'puff', 'spell']);
export function yardsticks(loop, width, height, palette, name = '') {
  const said = new Set(String(name).toLowerCase().split(/[^a-z]+/)), alike = ([each]) => each.split(':')[0].split('-').some(word => said.has(word) && !NAMELESS.has(word));
  const all = YARDSTICKS[loop ? 'loop' : 'once'], namesake = all.find(alike);
  const tint = namesake?.[3] ?? tintOf(palette), far = ([, w, h]) => { const ratio = (width * h) / (height * w); return ratio < 1 ? 1 / ratio : ratio; };
  const apart = each => namesake && alike(each) ? -1 : each[3] === tint ? 0 : TINT_NEAR[tint]?.includes(each[3]) ? 1 : 2;
  return all.map((each, order) => [apart(each), far(each), order, each[0]]).sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]).slice(0, 2).map(each => each[3]);
}
// What a recipe is put beside where the shipped effects are asked for and not named: those of what it plays (the
// animation asked for, or its first: a recipe's animation loops unless it says not), its canvas and its colours.
export function yardsticksOf(recipe, animation) {
  const animations = isObject(recipe?.animations) ? recipe.animations : {}, played = animations[animation] ?? Object.values(animations)[0];
  return yardsticks(played?.loop !== false, recipe?.width, recipe?.height, recipe?.palette, recipe?.name);
}
export const PARTS_NOTE = 'parts are pieces of shipped effects that draw this, to build an effect no preset covers: pixel_help {"topic": "preset", "name": "<name>:<effect>"} (pixelbolt presets <name>:<effect> --out <new source.json>) gives that one effect as a source; copy the piece into yours whole, then move it, time it and recolour it. pixel_help {"topic": "craft", "name": "New effects"} (pixelbolt help craft "New effects") has the steps, and "Effect parts" every piece.';
// Every piece by what it shows, with the preset it is in: what a search that finds nothing hands over, so that the
// next search is for a thing a shipped piece draws and not for another word of the request.
export const partsMenu = () => PARTS.map(part => `${part.shows} (${part.from})`).join('; ');
export function findParts(words) {
  const asked = words.filter(word => !STOP.has(word));
  // A piece asked for by its line in that list, as written there, is that piece alone.
  const named = PARTS.filter(part => { const title = wordsOf(part.shows).filter(word => !STOP.has(word)); return title.length > 1 && title.every(word => asked.includes(word)); });
  if (named.length) return named.slice(0, 4);
  const scored = PARTS.map(part => [part, asked.filter(word => holds(part.words.split(' '), word)).length]), top = Math.max(0, ...scored.map(([, score]) => score));
  return top ? scored.filter(([, score]) => score === top).map(([part]) => part).slice(0, 4) : [];
}
// The presets to measure for a search that names alone settle; none when lines are needed, or nothing is found.
export const namedLike = (entries, words) => { const { found, settled } = search(entries, words); return settled ? found : []; };

// A clip can also name some other preset. Measure every possible owner even
// when the keyword search would have measured only those other names.
function toMeasure(all, words, find, brief) {
  const { subject, pairs } = brief ? briefQuery(all, words, find) : { subject: words };
  const named = new Set(namedLike(all, subject));
  if (!named.size) return;
  if (brief) for (const candidates of pairs) for (const [entry] of candidates) named.add(entry);
  return entry => named.has(entry);
}

// A launcher needs the names to pass to --preset. Only suggest animations
// present in this installation. A prepared archive has its own measurements.
export async function drawSearch(find, prepared) {
  const words = presetWords(find, '--find');
  const all = prepared ?? (await presetEntries()).filter(entry => entry.kind !== 'autotile');
  const listing = prepared ? { presets: all } : await measureListing(all, { only: toMeasure(all, words, find, true) });
  const reply = findListing(listing, find, '--find', all, { brief: true });
  if (!reply.presets) return { guide: 'No match. Try --help png, gif, apng or sheet.' };
  const names = Object.keys(reply.presets), name = names[0];
  if (names.length > 1 && wordsOf(name).join('-') !== briefQuery(all, words, find).subject.join('-')) {
    return { matches: names, ...(reply.more && { more: reply.more }) };
  }
  const entry = listing.presets.find(e => e.name === name);
  if (!entry.durations || entry.unmeasured || entry.error) return reply.presets;
  const keys = Object.keys(entry.animations);
  const key = reply.animation ?? (keys.length === 1 && !entry.moreAnimations ? keys[0] : undefined);
  if (key && entry.durations[key]) {
    const hint = entry.opaque?.includes(key) ? ', opaque (try --transparent)' : '';
    return { [name]: { [key]: `${entry.size}, ${entry.animations[key]}, ${entry.durations[key]} ms${hint}` } };
  }
  return { [name]: { size: entry.size, clips: keys, ...(entry.opaque && { opaque: entry.opaque }), ...(entry.moreAnimations && { more: entry.moreAnimations }) } };
}

// Discover names without compiling. Both interfaces use the same names and measurements, including
// the fallback MCP can send at its deadline. A query settled by names needs only those entries.
export async function presetReply({ find, full, brief }, { where = 'find', onCatalog, ...options } = {}) {
  const words = find === undefined ? undefined : presetWords(find, where);
  const all = await presetEntries();
  if (brief && !words) return presetNames(all);
  if (words && (brief || where === '--find')) {
    const only = toMeasure(all, words, find, brief);
    if (only) options.only = only;
  }
  const reply = listing => {
    const body = words ? findListing(listing, find, where, all, { brief }) : full ? listing : briefListing(listing);
    if (listing.note && !body.note) body.note = listing.note;
    return body;
  };
  if (onCatalog) options.onCatalog = listing => onCatalog(reply(listing));
  return reply(await measureListing(all, options));
}

function presetNames(entries) {
  const kinds = {};
  for (const { kind, name } of entries) (kinds[kind] ??= []).push(name);
  return { kinds };
}

// A brief search often includes a filename or description of the delivery. Keep
// exact names first (including custom ones), and try the simpler forms in order.
const DELIVERY = new Set('a an the of gif png apng animated animation animations cycle loop looping icon icons atlas json spritesheet transparent'.split(' '));
const VERBS = new Map([
  ['wave', 'waving'], ['swing', 'swinging'], ['fall', 'falling'], ['bounce', 'bouncing'],
  ['walk', 'walking'], ['run', 'running'], ['trot', 'trotting'], ['jump', 'jumping'], ['spin', 'spinning'],
  ['idle', 'idling'], ['stand', 'standing'], ['fly', 'flying'], ['glow', 'glowing'], ['sparkle', 'sparkling'],
  ['smile', 'smiling'], ['float', 'floating'], ['aim', 'aiming'], ['cast', 'casting'], ['attack', 'attacking']
].flatMap(([verb, ing]) => [[ing, verb], [verb === 'fly' ? 'flies' : verb + 's', verb]]));
const MODIFIERS = new Set([...VERBS.values(), 'left', 'right']);
function keepWord(word, i, words) {
  if (word === 'pixel' && words[i + 1] === 'art' || word === 'art' && words[i - 1] === 'pixel') return false;
  if (word === 'sprite' && words[i + 1] === 'sheet' || word === 'sheet' && words[i - 1] === 'sprite') return false;
  if (word === 'on' && words[i + 1] === 'transparent' || word === 'background' && words[i - 1] === 'transparent') return false;
  return !DELIVERY.has(word);
}

const CLIP_WORDS = new Map([
  ['spell', 'spells'], ['isometric', 'iso'],
  ['northwest', 'nw'], ['northeast', 'ne'], ['southwest', 'sw'], ['southeast', 'se']
]);
const ATTACHMENTS = new Set(['with', 'wearing', 'holding', 'beside', 'under', 'on']);

// A search may include the requested export settings. Remove units together
// with their numbers. A bare angle such as 45 still selects an animation.
function withoutSpecs(query) {
  const text = wordsOf(query.replace(/(\d)×(?=\d)/g, '$1x')).join(' ');
  return wordsOf(text
    .replace(/\b(?:at )?\d+ ?x ?\d+(?: ?(?:px|pixels?))?\b/g, ' ')
    .replace(/\b(?:at )?\d+ ?(?:frames?|fps|ms|px|pixels?|x(?: scale)?)\b/g, ' ')
    .replace(/\b(?:frames|fps) \d+\b/g, ' ')
    .replace(/\b(\d+) ?(?:deg|degrees?)\b/g, '$1')
    .replace(/\b(?:in place|native resolution|to the (?=left\b|right\b))\b/g, ' ')
    .replace(/^(?:please )?(?:i (?:want|need)|draw|make|create) (?:me )?/, '')
    .replace(/\bfor (?:a |my )?game$/, ''));
}
function briefQuery(entries, words, query) {
  const names = new Set(entries.map(entry => wordsOf(entry.name).join('-')));
  const pairs = [];
  if (names.has(words.join('-'))) return { subject: words, pairs };
  pairs.push(clipQueries(entries, words));
  // A resolution may be part of a real name or animation, even in a filename.
  let core = words;
  for (const candidate of [words.filter(keepWord), withoutSpecs(query).filter(keepWord)]) {
    if (!candidate.length || candidate.join('-') === core.join('-')) continue;
    if (names.has(candidate.join('-'))) return { subject: candidate, pairs };
    pairs.push(clipQueries(entries, candidate));
    core = candidate;
  }
  const simple = core.map(word => VERBS.get(word) ?? word);
  if (simple.some((word, i) => word !== core[i])) pairs.push(clipQueries(entries, simple));
  // A standalone "sprite" can also be the start of a name such as sprite-walk.
  const plain = simple.filter(word => word !== 'sprite');
  if (plain.length !== simple.length) pairs.push(clipQueries(entries, plain));
  const normalized = plain.map(word => CLIP_WORDS.get(word) ?? word);
  if (normalized.some((word, i) => word !== plain[i])) pairs.push(clipQueries(entries, normalized));
  // Omit a style word only when a full animation still matches one owner.
  pairs.push(clipQueries(entries, normalized, true));
  const aimed = projectiles(entries, normalized);
  if (aimed.length) pairs.push(aimed);
  // Keep both terms in "idle slime" because slime-idle is itself a preset.
  if (core.length === 2 && names.has(core[1] + '-' + core[0])) return { subject: [core[1], core[0]], pairs };
  // "Frog walk" cannot be answered by a different character's walk. A search
  // for the movement alone still finds motion examples.
  const nouns = core.filter((word, i) => !MODIFIERS.has(simple[i]) && word !== 'sprite');
  // A sword is a useful lead for "a bat with a sword", but the subject is a bat.
  const stop = nouns.findIndex(word => ATTACHMENTS.has(word));
  const head = stop < 0 ? nouns : nouns.slice(0, stop);
  const action = nouns.length < core.length || core.length > 1 && core.some(word => word.length > 5 && word.endsWith('ing'));
  const focus = (action || stop >= 0) && head.some(word => !STOP.has(word)
    && (names.has(word) || meanings(word) || themeOf(word) === undefined)) ? head : undefined;
  return { subject: focus ? nouns : core, pairs, focus };
}

// The fireball and the spell projectiles begin facing right. Their FX turns
// go clockwise. Resolve a direction only after the literal names. An alias
// can propose an owner but only clipReply can confirm its animation.
const HEADINGS = new Map([
  'right east e', 'down-right southeast se', 'down south s', 'down-left southwest sw',
  'left west w', 'up-left northwest nw', 'up north n', 'up-right northeast ne'
].flatMap((row, i) => row.split(' ').map(word => [word, i * 45])));

// A launcher can take a short heading in the clip position. Require both the
// alias and the measured answer for that exact preset. In particular, a
// one-clip preset is never a reason to ignore an unknown animation.
export async function aimedAnimation(name, clip, find = drawSearch) {
  const spell = name.endsWith('-spells') && clip.startsWith('projectile-');
  if (!spell && name !== 'fireball') return clip;
  const angle = HEADINGS.get(spell ? clip.slice('projectile-'.length) : clip);
  if (angle === undefined) return clip;
  const key = (spell ? 'projectile-' : 'fireball-') + angle;
  const answer = await find(name + ' ' + clip);
  return answer[name]?.[key] ? key : clip;
}

function projectiles(entries, words) {
  const matches = [];
  if (!HEADINGS.has(words.at(-1)) && !HEADINGS.has(words[0])) return matches;
  const query = words.filter(word => word !== 'fly' && word !== 'facing').join('-');
  for (const entry of entries) {
    if (entry.kind !== 'fx') continue;
    const name = wordsOf(entry.name).join('-');
    const spell = name.endsWith('-spells');
    if (!spell && name !== 'fireball') continue;
    for (const owner of spell ? [name, name.slice(0, -7)] : [name]) {
      const base = spell ? 'projectile' : name;
      const prefix = spell ? owner + '-projectile' : owner;
      const rest = query.startsWith(prefix + '-') ? query.slice(prefix.length + 1)
        : query.endsWith('-' + prefix) ? query.slice(0, -prefix.length - 1) : undefined;
      if (HEADINGS.has(rest)) matches.push([entry, [base + '-' + HEADINGS.get(rest)]]);
    }
  }
  return matches;
}

// Match the whole preset and the whole clip in either order, treating a space,
// underscore or hyphen as a separator. Retain the exact spelling from the source.
function clipQueries(entries, words, short = false) {
  if (words.length < 2) return [];
  const query = words.join('-'), queries = [];
  for (const entry of entries) {
    let name = wordsOf(entry.name).join('-');
    if (!name || entry.kind === 'autotile') continue;
    if (short) {
      if (entry.kind === 'poses' && name.startsWith('four-way-')) name = name.slice(9);
      else if ((entry.kind === 'stack' || entry.kind === 'recipe') && name.startsWith('iso-')) name = name.slice(4);
      else if (entry.kind === 'fx' && name.endsWith('-spells')) name = name.slice(0, -7);
      else if (query.startsWith(name + '-') && /^\d+$/.test(query.slice(name.length + 1))) {
        queries.push([entry, [query]]);
        continue;
      } else continue;
    }
    if (query === name) return [];
    const rest = [];
    if (query.startsWith(name + '-')) rest.push(query.slice(name.length + 1));
    if (query.endsWith('-' + name)) rest.push(query.slice(0, -name.length - 1));
    if (rest.length) queries.push([entry, rest]);
  }
  return queries;
}

function clipReply(listing, candidates) {
  let match;
  for (const [owner, wanted] of candidates) {
    const entry = listing.presets.find(preset => preset.name === owner.name);
    // At the measurement deadline another possible owner can be unknown.
    // Do not promote a shorter match in place of a missing or ambiguous one.
    if (!entry || entry.unmeasured) return null;
    if (entry.error || !entry.durations) continue;
    for (const [animation, description] of Object.entries(entry.animations)) {
      if (!wanted.includes(wordsOf(animation).join('-'))) continue;
      const ms = entry.durations[animation];
      // Leave ambiguous names to ordinary search.
      if (match || !Number.isSafeInteger(ms) || ms <= 0) return null;
      match = { presets: { [entry.name]: `${entry.kind}, ${entry.size}, ${description}, ${ms} ms` }, animation };
    }
  }
  return match;
}

// Keep the first few matches, including their measurements and any failure. Do not offer a colour match
// as a subject match (an orange bat found fire). Recipes can still use the full search for related parts.
function shortMatches(found, lines, words, hint, missedSubject, pieces, where, related, focus) {
  const first = words.join('-');
  const exact = found.find(entry => entry.name.toLowerCase() === first);
  const matches = (exact ? [exact, ...found.filter(e => e !== exact)] : found).slice(0, 4);
  const more = found.length - matches.length;
  const tinted = hint ? matches.filter(entry => hint.entries.some(e => e.name === entry.name)) : [];
  // With a separate action, a mention in the description or part of a
  // compound is only a lead. Searching for a smiling face once found a faceted crane.
  const indirect = focus && !matches.some(entry => focus.some(word =>
    !STOP.has(word) && (meanings(word) || holds(wordsOf(entry.name), word))));
  if (matches.length && !missedSubject && !indirect) return {
    presets: Object.fromEntries(matches.map(entry => [entry.name, lines[entry.name]])),
    ...(tinted.length && { recolor: Object.fromEntries(tinted.map(entry => [entry.name, hint.word])) }),
    ...(more && { more })
  };
  const help = where === '--find' ? 'pixelbolt help draw sheet (or gif or png)'
    : 'pixel_help with topic "draw" and name "sheet", "gif" or "png"';
  return {
    guide: hint && !matches.length ? 'Search by subject and pass this theme as recolor for an effect.'
      : 'No matching preset for that subject. Try ' + help + '.',
    ...(matches.length && { [missedSubject ? 'relatedByColour' : 'relatedByKeyword']: matches.map(entry => entry.name) }),
    ...(hint && !matches.length && { theme: hint.word }),
    ...(related.length && { relatedKinds: Object.fromEntries(related.map(([kind, names]) => [kind, names.slice(0, 4)])) }),
    ...(pieces.length && { parts: Object.fromEntries(pieces.map(part => [part.shows, part.from])) }),
    ...(more && { more })
  };
}

// `all` is every preset by name and kind, where the listing holds only those measured for this search.
export function findListing(listing, query, where = 'find', all = listing.presets, { brief } = {}) {
  const raw = presetWords(query, where);
  const { subject: words, pairs, focus } = brief ? briefQuery(all, raw, query) : { subject: raw };
  if (brief) {
    for (const candidates of pairs) {
      const clip = clipReply(listing, candidates);
      if (clip) return clip;
      if (clip === null) break;
    }
  }
  const lines = briefListing(listing).presets, pieces = findParts(words);
  // A liquid's line says it is not a character, which is no reason to list it for "character"; an animation is found
  // by its name as a preset is by its line.
  const texts = new Map(listing.presets.map(entry => [entry.name, `${lines[entry.name].replace(NOT_A_CHARACTER, '')} ${Object.keys(entry.animations ?? {}).join(' ')}`]));
  const { found: hits, hint, sought, missedSubject } = search(all, words, texts), found = hits.map(entry => listing.presets.find(each => each.name === entry.name)).filter(Boolean);
  // Names come first, and a kind of preset the words also stand for is named with its presets: "sand" is three
  // liquids by name, and falling sand is a kind of its own with five; "chain" is in no name, and bodies hang on ropes.
  const kinds = new Set(found.map(entry => entry.kind));
  const related = Object.entries(KIND_WORDS).filter(([kind, text]) => !kinds.has(kind) && words.some(word => text.split(' ').includes(word)))
    .map(([kind]) => [kind, all.filter(entry => entry.kind === kind).map(entry => entry.name)]).filter(([, names]) => names.length);
  if (brief) return shortMatches(found, lines, words, hint, missedSubject, pieces, where, related, focus);
  const picture = pictureNote(words), parts = pieces.length || picture ? { ...picture, ...(pieces.length && { parts: Object.fromEntries(pieces.map(part => [part.shows, `${part.from}: ${part.take}`])), partsNote: PARTS_NOTE }) } : undefined;
  const one = hint?.entries.length === 1 ? hint.entries[0].name : '<name>';
  const recolor = !hint ? undefined
    : `${!hint.entries.length ? `Any effect preset compiles in ${hint.word} colours` : `In ${hint.word} colours${hint.entries.length < found.length ? ` (${hint.entries.map(entry => entry.name).join(', ')}: a theme recolours effects)` : ''}`}: pixel_compile {"preset": "${one}", "recolor": "${hint.word}"} (pixelbolt compile --preset ${one} --recolor ${hint.word} --out <new.json>), the same effect pixel for pixel in that theme.`;
  // The animations the words name inside a found preset that holds others too.
  const inside = new Map();
  for (const entry of found) {
    const each = Object.keys(entry.animations ?? {}), hit = each.filter(name => sought.some(word => holds(wordsOf(name), word)));
    if (!hit.length || hit.length === each.length) continue;
    const key = hit.length > 3 ? `${hit[0]} to ${hit.at(-1)}` : hit.join(', ');
    inside.set(key, [...(inside.get(key) ?? []), entry.name]);
  }
  const animations = inside.size ? `Animations by that name: ${[...inside].map(([key, names]) => `${key} in ${names.join(', ')}`).join('; ')}. "animation": "<name>" on the compile (--animation <name>) keeps one alone.` : undefined;
  const also = related.map(([kind, names]) => `${kind}: ${names.join(', ')}`).join('; ');
  if (!found.length && also) return { guide: `No preset is named or described by "${query}". Kinds of preset those words name: ${also}. pixel_help {"topic": "presets", "find": "<a name>"} (pixelbolt presets --find <a name>) says what one is.`, ...(recolor && { recolor }), ...parts };
  // A colour alone, which no preset is named for or described by: any effect is compiled in it.
  if (!found.length && recolor) return { guide: `No preset is named or described by "${query}", a colour to compile an effect in. Find the effect by what it shows (pixel_help {"topic": "presets", "find": "explosion"}, pixelbolt presets --find explosion), or list them all (pixel_help {"topic": "presets"}, pixelbolt presets).`, recolor, ...parts };
  // No preset, but pieces of shipped effects draw it: those are what to build it from.
  if (!found.length && parts) return { guide: `No preset is named or described by "${query}"${pieces.length ? ', but parts of shipped effects draw it' : ''}.`, ...parts };
  if (!found.length) {
    // Nothing ships for most characters, and the way to one is a rig redrawn, so the reply names the rigs.
    const rigs = listing.presets.filter(entry => entry.kind === 'poses' && /rig whose/.test(entry.for ?? '')).map(entry => entry.name);
    // The reply was every preset by name, which the agents who got it called noise and searched on by other words of
    // their request. It is now what the shipped pieces draw, for the next search, and the look every draft is held
    // to: agents who drew by hand or from a script never compiled, so never saw the compile's hint of that look.
    return { guide: `No preset matches "${query}". Presets are effects, simulations, tile sets and character rigs (pixel_help {"topic": "presets"}, pixelbolt presets, lists them). A picture (a character standing, a portrait, an icon, a prop, a building, a backdrop) or a new effect is best drawn in a script of your own, where you can run one, its frames packed with pixelbolt pack: pixel_help {"topic": "craft", "name": "Drawing freely"} (pixelbolt help craft "Drawing freely"). As a recipe it is typed as grids: read pixel_help {"topic": "craft", "name": "Drawing by hand"} (pixelbolt help craft "Drawing by hand") first, then examples/${Object.entries(STILLS).map(([name, what]) => `${name}.json (${what})`).join(', ')}, each also a preset name to ask for.${rigs.length ? ` For a character or creature in motion as a recipe, start from a rig and redraw it (${rigs.join(', ')}: pixel_help {"topic": "craft", "name": "Characters"}, pixelbolt help craft "Characters").` : ''} As a recipe, anything animated that no preset covers, an effect or not (a pickup, an icon or a piece of UI that moves, a prop), is built from pieces of the shipped effects: pixel_help {"topic": "craft", "name": "New effects"} (pixelbolt help craft "New effects") has the steps. It is drawn large in its canvas, however small the request calls the thing: its fullest frame fills a fifth of the canvas, and render and inspect call one that fills little of it weak. Every draft of it, however it is made (a source compiled, or a recipe written by hand or by a script), is looked at beside shipped effects, eight drafts or more before one is delivered: pixel_inspect with "beside": ["shipped"] (pixelbolt inspect <recipe.json> --beside shipped --out <look.png>). What the pieces draw, each with the preset it is in; pixel_help {"topic": "presets", "find": "<one, as written>"} (pixelbolt presets --find "<one, as written>") says what to copy from it:`, pieces: partsMenu() };
  }
  return { guide: FIND_NOTE, presets: Object.fromEntries(found.map(entry => [entry.name, lines[entry.name]])), ...(recolor && { recolor }), ...(animations && { animations }), ...parts, ...(also && { also: `Kinds of preset those words also name: ${also}.` }), ...(listing.note && { note: listing.note }) };
}

async function parallelSummaries(entries, store, deadline, concurrency, onCatalog, shipped) {
  const results = new Array(entries.length), jobs = [];
  const summary = (entry, facts) => ({ name: entry.name, kind: entry.kind, file: `examples/${entry.file}`, ...facts });
  for (const [index, entry] of entries.entries()) {
    results[index] = { summary: null };
    try {
      const { source, id, known, included } = await prepare(entry, store, shipped);
      if (known !== undefined) results[index] = { summary: summary(entry, known), id, facts: known, fresh: false };
      else jobs.push({ index, entry, source, id, included });
    } catch (error) {
      // Defer read/resolve errors to their turn too: past the budget they are unmeasured, as in the serial path.
      jobs.push({ index, entry, error: error.message });
    }
  }
  onCatalog?.(presetListing(entries.map((entry, index) => results[index].summary ?? unmeasuredPreset(entry))));
  // The pool checks supplied facts and records source errors without calling the
  // serial renderer. Load the fallback only when at least one job needs compilation.
  const measurePreset = jobs.some(job => job.error === undefined && !job.included)
    ? (await import('./presets.js')).measurePreset : undefined;
  const measured = await measurePresets(jobs, { concurrency, deadline, supervised: Boolean(onCatalog) }, measurePreset);
  for (const [at, result] of measured.entries()) {
    const { index, entry, id } = jobs[at];
    if (result?.facts) results[index] = { summary: summary(entry, result.facts), id, facts: result.facts, fresh: true };
    else if (result?.error !== undefined) results[index] = result;
  }
  return results;
}
