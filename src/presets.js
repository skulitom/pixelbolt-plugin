// Node-side: the shipped examples an agent can start from instead of drawing an effect or a character from scratch.
// They are read from examples/ whenever they are asked for, so the listing always matches the folder. A preset is a
// top-level examples/*.fluid.json, *.fx.json, *.wave.json, *.crystal.json, *.powder.json, *.bodies.json or *.poses.json source, or a
// plain recipe whose animations all loop (a coin spin, a flickering ember) and that no source there compiles to. Titles
// and notes come from the Fluid, Effects and Powder labs' lists where those have one; anything else is described from its own
// name and animations. A listing reuses shipped measurements only for the same engine and resolved source.
// A shipped scene's stills and normal maps also resolve by exact filename.
import { SUBJECTS, isSubject } from './help.js';
import { readdir, readFile, writeFile, mkdir, rename, rm, stat } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { availableParallelism } from 'node:os';
import { measurePresets } from './preset-pool.js';
import { PixelError, isObject, renderProject } from './core.js';
import { parseColor } from './recipe.js';
import { resolveReferences, SCENE_RULES } from './resolve.js';
import { lowerScene } from './scene-plan.js';
import { RECOLOR_FORMATS, themeOf, namesColour } from './recolor.js';
import { PARTS } from './preset-parts.js';
import { compilePoses, compileAutotile, compileNormals } from './authoring.js';
import { compileEffects } from './fx.js';
import { compileFluid } from './fluid.js';
import { compileStack } from './stack.js';
import { compileWaves } from './wave.js';
import { compileCrystals } from './crystal.js';
import { compilePowder } from './powder.js';
import { compileBodies } from './bodies.js';
import { EFFECT_PRESETS } from '../studio/effects-controls.js';
import { FLUID_PRESETS } from '../studio/fluid-controls.js';
import { POWDER_PRESETS } from '../studio/powder-controls.js';

export const PRESET_FOLDER = fileURLToPath(new URL('../examples/', import.meta.url));
const SOURCE = /^(.+)\.(fluid|fx|wave|crystal|powder|bodies|poses|autotile|stack)\.json$/;
// A shipped scene is no preset (nothing compiles it to a recipe), but it is the example to start a scene from, so its
// name finds its source too.
const SCENE = /^(.+)\.scene\.json$/;
// What compiles each source format: the one table, which the CLI and the MCP server use too.
export const COMPILERS = { [SCENE_RULES]: lowerScene, 'pixelforge-stack': compileStack, 'pixelforge-poses': compilePoses, 'pixelforge-autotile': compileAutotile, 'pixelforge-fx': compileEffects, 'pixelforge-fluid': compileFluid, 'pixelforge-wave': compileWaves, 'pixelforge-crystal': compileCrystals, 'pixelforge-powder': compilePowder, 'pixelforge-bodies': compileBodies, 'pixelforge-normals': compileNormals };
const TITLES = new Map([...FLUID_PRESETS.map(entry => [`fluid:${entry.file}`, entry]), ...EFFECT_PRESETS.map(entry => [`fx:${entry.file}`, entry]), ...POWDER_PRESETS.map(entry => [`powder:${entry.file}`, entry])]);

// How to use the listing. Fewer frames come from compiling with `frames`: a source's own `frames` is its simulation
// or timeline length, so lowering it cuts the effect off before it ends instead of sampling it.
export const PRESET_GUIDE = 'Start fire, smoke, explosions, splashes, spells and other effects from one of these rather than drawing them: pixel_compile {"preset": "<name>"} compiles one as it ships (pixelbolt compile --preset <name> --out <new.json> from a shell), with "size": "32x32", "frames": 8 and, for an effect, "recolor": "frost" (--size, --frames, --recolor) for the canvas, frame count and colours asked for, and pixel_help {"topic": "preset", "name": "<name>"} returns its source to edit and compile (a recipe preset is already a recipe: edit it and send it as project). Fluid presets are simulations: a liquid preset (honey, slime, water) is liquid falling, pouring or splashing, not a character; for a character that squashes, stretches or breathes, compile a pixelforge-poses source with one mass body and motions.idle (example: slime-idle).';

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
const strings = (value, found = new Set()) => {
  if (typeof value === 'string') found.add(value);
  else if (value && typeof value === 'object') for (const each of Object.values(value)) strings(each, found);
  return found;
};
// A source cut down to one of its effects, with only the symbols that effect names and the colours it and they use,
// so it is small enough to read and to change. What the cut would break (a symbol or colour named some other way)
// keeps the whole symbols and palette instead.
export function effectSource(entry, source, effect, where = 'name') {
  if (!isObject(source.effects) || !COMPILERS[source.format]) throw new PixelError(where, `${entry.name} is ${entry.kind === 'recipe' ? 'a plain recipe' : `a ${entry.kind} preset`}, which holds no effects to pick from; name it alone ("${entry.name}")`);
  if (!Object.hasOwn(source.effects, effect)) throw new PixelError(where, `${entry.name} has no effect "${effect}"; it holds ${Object.keys(source.effects).join(', ')}`);
  const one = { ...source, effects: { [effect]: source.effects[effect] } }, named = strings(source.effects[effect]);
  if (!isObject(source.symbols) || !isObject(source.palette)) return one;
  const symbols = Object.fromEntries(Object.entries(source.symbols).filter(([key]) => named.has(key)));
  const drawn = new Set([...strings(symbols)].flatMap(row => [...row]));
  const cut = { ...one, palette: Object.fromEntries(Object.entries(source.palette).filter(([key]) => named.has(key) || drawn.has(key))), symbols };
  try { COMPILERS[source.format](cut); return cut; } catch { return one; }
}

// A plain recipe compiles to itself. frames: how many frames of each animation the compile keeps (compile --frames,
// pixel_compile frames), and animation the animations it keeps (named at animationPath), which an effect source's
// budgets count instead of all it makes (compileEffects).
export function compilePreset(source, { frames, animation, animationPath } = {}) {
  const compile = COMPILERS[source?.format];
  return !compile ? { recipe: source, warnings: [] } : compile === compileEffects ? compileEffects(source, { frames, animation, animationPath }) : compile(source);
}

const plays = animations => {
  const loops = animations.filter(([, item]) => item.loop).length;
  return loops === animations.length ? 'loop' : loops ? 'loops and one-shots' : 'one-shot';
};
// What each shipped rigid-body preset shows: a count of its shapes says what it is made of, not what to start from it,
// and "a sign that swings" is found by these words. A test holds that every bodies preset has its line.
const BODIES_SHOW = {
  'ring-escape': 'A ball knocks its way out of a ring of blocks',
  'bouncing-pixel': 'A pixel bounces round a room with a ledge and steps and comes to rest',
  'spinning-hoop': 'Three balls bounce in a turning hoop until each falls out through its gap',
  'crate-topple': 'A heavy ball thrown into a pyramid of crates, which topples',
  territory: 'Two teams of balls claim each other\'s ground, with pickups and a score',
  'blade-bloom': 'A turning sword cuts the balls dropped on it into pieces that fill a ring',
  'crate-smash': 'An iron ball thrown through a pane of glass into crates that break apart',
  'rope-bridge': 'Planks hung on ropes between two posts sag under a dropped crate',
  'wrecking-ball': 'A heavy ball on a rope swings into a pyramid of crates',
  lantern: 'A lantern on a chain swings and settles: what hangs from a beam, such as a sign or a pendulum',
  ragdoll: 'A figure of six hinged blocks falls into a heap',
  flag: 'A flag waves on its pole',
  banner: 'A tattered banner with a stripe sways on its rod',
  cape: 'A cape trails behind a walking figure'
};
const listNames = names => names.length <= 6 ? names.join(', ') : `${names.slice(0, 6).join(', ')} and ${names.length - 6} more`;
// A lab's title and note ("Campfire", "gas · loop"), without the loop or one-shot the listing already gives.
const titleLine = ({ title, note }) => {
  const kept = note.split('·').map(part => part.trim()).filter(part => part && !/^(loop|one-shot)$/i.test(part)).join(' · ');
  return kept ? `${title}: ${kept.toLowerCase()}.` : `${title}.`;
};
function about(entry, source, animations) {
  const titled = TITLES.get(`${entry.kind}:${entry.base}`), names = animations.map(([name]) => name);
  if (entry.kind === 'fluid') {
    const liquid = Object.values(source.effects ?? {}).some(effect => effect?.kind === 'liquid');
    const kind = liquid ? 'A simulated liquid, not a character.' : 'A simulated gas.';
    return titled ? `${titleLine(titled)}${liquid ? ' A liquid, not a character.' : ''}` : kind;
  }
  if (titled && entry.kind !== 'powder') return titleLine(titled);
  if (entry.kind === 'poses') {
    const templates = [...new Set(Object.values(source.motions ?? {}).map(motion => motion?.template).filter(Boolean))];
    // A grid part attached at the end of the last bone of a rig arm in the rest pose is held: a figure with a sword
    // lists as one. A part named as a hand is the hand itself, not something in it, and a drawing hung along the bone
    // from its start (a forearm cut from an imported sprite) is the arm.
    const hands = new Set((Array.isArray(source.rig?.arms) ? source.rig.arms : []).filter(Array.isArray).map(chain => chain.at(-1)).filter(name => typeof name === 'string'));
    const rest = Array.isArray(source.poses) ? source.poses.find(pose => pose?.name === source.rig?.rest) : undefined;
    const atEnd = attach => attach.point === 'end' || source.parts?.[rest.parts.find(other => other?.name === attach.part)?.part]?.points?.[attach.point] === 'end';
    const held = (Array.isArray(rest?.parts) ? rest.parts : []).filter(part => hands.has(part?.attach?.part) && atEnd(part.attach) && source.parts?.[part.part]?.rows
      && !/hand/i.test(`${part.name} ${part.part}`)).map(part => part.name);
    return templates.length ? `A ${source.rig?.fore ? 'four-legged animal' : 'character'} rig whose motion templates make ${listNames(templates)}${held.length ? `, with ${listNames(held)} in hand` : ''}.` : `Posed parts: ${listNames(names)}.`;
  }
  if (entry.kind === 'autotile') {
    // A tile set: its terrains, how its tiles are chosen, and what else it carries.
    const layers = Array.isArray(source.layers) ? source.layers.map(layer => layer?.name).filter(Boolean) : [], extras = [source.animation !== undefined && 'animated', source.slopes !== undefined && 'with slopes', (source.collision !== undefined || source.layers?.some?.(layer => layer?.collision)) && 'with collision'].filter(Boolean);
    return `A tile set for a terrain brush (Godot TileSet, Tiled tileset): ${layers.length ? `${listNames(layers)} and the tiles where they meet` : `one terrain, ${source.mode ?? 'blob'} tiles`}${extras.length ? `, ${extras.join(', ')}` : ''}.`;
  }
  if (entry.kind === 'fx') return `Particles and effect shapes: ${listNames(names)}.`;
  if (entry.kind === 'stack') {
    // What it shows, then what it is made of: the solid, the parts that move on it and the animations that move them.
    const parts = isObject(source.parts) ? Object.keys(source.parts).length : 0, moving = isObject(source.animations) ? Object.keys(source.animations) : [];
    const drawn = source.slices.some(rows => Array.isArray(rows) && rows.some(row => /[^. ]/.test(row))), count = `${parts} moving part${parts === 1 ? '' : 's'}`;
    const made = !parts ? `A solid of ${source.slices.length} slices seen from every heading` : drawn ? `A solid with ${count}` : `${count}`;
    return `${Object.hasOwn(STACK_SHOW, entry.base) ? `${STACK_SHOW[entry.base]}. ` : ''}${made}${moving.length ? `; ${listNames(moving)} at every heading` : source.ramps ? ', shaded by its ramps' : ''}.`;
  }
  if (entry.kind === 'wave') return `A looping wave pattern: ${listNames(names)}.`;
  if (entry.kind === 'crystal') {
    // What grows: each habit counted with the crystals of its clusters.
    const counts = new Map();
    for (const effect of Object.values(source.effects ?? {})) for (const crystal of effect?.crystals ?? []) counts.set(crystal?.habit, (counts.get(crystal?.habit) ?? 0) + (Number.isInteger(crystal?.count) ? crystal.count : 1));
    const parts = [...counts].filter(([habit]) => typeof habit === 'string').map(([habit, n]) => `${n} ${habit === 'octahedron' ? (n === 1 ? 'octahedron' : 'octahedra') : `${habit}${n === 1 ? '' : 's'}`}`);
    return `Crystals that grow and come to rest: ${parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0] ?? 'none'}.`;
  }
  if (entry.kind === 'powder') {
    // What happens (the Powder lab's title and note), then what the sandbox holds, from its scene.
    const named = [...new Set((source.scene ?? []).flatMap(fill => (fill?.legend ? Object.values(fill.legend) : [fill?.material])).filter(name => typeof name === 'string' && name !== 'empty'))];
    const of = named.length ? ` of ${listNames(named)}` : '';
    return titled ? `${titleLine({ ...titled, note: titled.note.replace(/:\s*/g, ', ') })} Falling sand${of}.` : `A falling-sand sandbox${of}.`;
  }
  if (entry.kind === 'bodies') {
    // What falls, bounces and topples: each shape counted with its copies on a ring or a grid, then its joints, ropes and cloth.
    const counts = new Map(), effects = Object.values(source.effects ?? {});
    for (const effect of effects) for (const body of effect?.bodies ?? []) {
      const copies = body?.ring?.count ?? (Array.isArray(body?.grid?.count) ? body.grid.count[0] * body.grid.count[1] : 1);
      counts.set(body?.shape, (counts.get(body?.shape) ?? 0) + copies);
    }
    const parts = [...counts].filter(([shape]) => typeof shape === 'string').map(([shape, n]) => `${n} ${shape}${n === 1 ? '' : shape === 'box' ? 'es' : 's'}`);
    const joints = effects.reduce((n, effect) => n + (effect?.joints?.length ?? 0), 0);
    const ropes = effects.reduce((n, effect) => n + (effect?.ropes?.length ?? 0), 0);
    const cloths = effects.reduce((n, effect) => n + (effect?.cloths?.length ?? 0), 0);
    const extras = [joints && `${joints} joint${joints === 1 ? '' : 's'}`, ropes && `${ropes} rope${ropes === 1 ? '' : 's'}`, cloths && `${cloths} cloth${cloths === 1 ? '' : 's'}`].filter(Boolean);
    const shows = Object.hasOwn(BODIES_SHOW, entry.base) ? `${BODIES_SHOW[entry.base]}. ` : '';
    if (!parts.length && cloths) {
      const others = extras.filter(extra => !/ cloth/.test(extra));
      return `${shows}Cloth${cloths === 1 ? '' : ` (${cloths})`}${others.length ? ` with ${others.join(' and ')}` : ''}.`;
    }
    const bodies = `${shows}Simulated rigid bodies: ${parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0] ?? 'none'}.`;
    return extras.length ? `${bodies.slice(0, -1)}, with ${extras.join(' and ')}.` : bodies;
  }
  // Frames no animation plays are pictures of their own: the tiles of a set beside its one animated tile.
  const played = new Set(Object.values(source.animations ?? {}).flatMap(item => (Array.isArray(item?.frames) ? item.frames : []).map(frame => frame?.frame ?? frame)));
  const stills = (Array.isArray(source.frames) ? source.frames : []).map(frame => frame?.name).filter(name => typeof name === 'string' && !played.has(name));
  return `${Object.hasOwn(RECIPE_SHOW, entry.base) ? `${RECIPE_SHOW[entry.base]}. ` : ''}A hand-drawn recipe: ${listNames(names)}${stills.length ? `; stills ${listNames(stills)}` : ''}.`;
}

// One line of facts per preset, from compiling it: what an agent compares with the request before picking one.
// Everything but the name, kind and file depends only on the engine and the preset's resolved source, so a cache
// (`store`, from openCache) keeps those facts under a key of both, and `fresh` marks facts to add to the local cache.
// With `measuring` false (past the listing's budget) only cached facts are used; `summary` is null without them.
const FACTS = ['for', 'size', 'frames', 'plays', 'colors', 'animations', 'moreAnimations'];
const isFacts = value => value !== null && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).every(key => FACTS.includes(key))
  && typeof value.for === 'string' && typeof value.size === 'string' && Number.isInteger(value.frames) && typeof value.plays === 'string'
  && Number.isInteger(value.colors) && value.animations !== null && typeof value.animations === 'object' && !Array.isArray(value.animations);
async function summarize(entry, store, measuring, shipped) {
  const { source, id, known, included } = await prepare(entry, store, shipped), hit = known !== undefined;
  if (!hit && !measuring) return { summary: null };
  const facts = known ?? included ?? measurePreset(entry, source);
  return { summary: { name: entry.name, kind: entry.kind, file: `examples/${entry.file}`, ...facts }, id, facts, fresh: !hit };
}
async function prepare(entry, store, shipped) {
  const { source } = await loadPreset(entry);
  const id = store || shipped ? factsKey(entry, source) : undefined;
  const known = store?.cached[id], included = shipped?.[id];
  return { source, id, known: isFacts(known) ? known : undefined, included: isFacts(included) ? included : undefined };
}
// Shared with the pool's worker entry point; it returns facts only, never rendered frames.
export function measurePreset(entry, source, indexed) {
  // The supervised worker verifies its own resolved input before returning packaged measurements.
  if (indexed && indexed.id === factsKey(entry, source) && isFacts(indexed.facts)) return indexed.facts;
  return measured(entry, source).facts;
}
function measured(entry, source) {
  const recipe = compilePreset(source).recipe, project = renderProject(recipe), colors = new Set();
  for (const frame of project.frames) for (let i = 0; i < frame.data.length; i += 4) if (frame.data[i + 3]) colors.add(((frame.data[i] << 24) | (frame.data[i + 1] << 16) | (frame.data[i + 2] << 8) | frame.data[i + 3]) >>> 0);
  const animations = Object.entries(project.animations), shown = animations.slice(0, 12);
  return { project, facts: {
    for: about(entry, source, animations),
    size: `${project.width}x${project.height}`, frames: project.frames.length, plays: plays(animations), colors: colors.size,
    animations: Object.fromEntries(shown.map(([name, item]) => [name, `${item.frames.length} frames, ${item.loop ? 'loop' : 'one-shot'}`])),
    ...(animations.length > shown.length && { moreAnimations: animations.length - shown.length })
  } };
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
const ENGINE_FILES = [new URL('../package.json', import.meta.url), new URL('../studio/effects-controls.js', import.meta.url), new URL('../studio/fluid-controls.js', import.meta.url), new URL('../studio/powder-controls.js', import.meta.url)];
async function engineFingerprint() {
  try {
    const src = fileURLToPath(new URL('./', import.meta.url)), files = (await readdir(src)).filter(name => name.endsWith('.js') && name !== 'server.js').sort().map(name => path.join(src, name));
    const hash = createHash('sha256');
    for (const file of [...ENGINE_FILES.map(url => fileURLToPath(url)), ...files]) {
      // MCP bundles store LF text even when the source checkout uses CRLF.
      const bytes = await readFile(file);
      const content = bytes.includes(13) ? bytes.toString('utf8').replace(/\r\n/g, '\n') : bytes;
      hash.update(`${path.basename(file)}\0`).update(content).update('\0');
    }
    return hash.digest('hex');
  } catch { return null; }
}
const LOADED_ENGINE = engineFingerprint();
const digest = text => createHash('sha256').update(text).digest('hex');
const factsKey = (entry, source) => digest(JSON.stringify([entry.kind, entry.base, source]));

// The generator always compiles and renders the actual files, even when a previous index is installed.
export async function buildPresetFacts() {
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
export async function listPresets({ budget = 20000, cache, only, onCatalog, concurrency = Math.max(1, Math.min(8, availableParallelism() - 1)) } = {}) {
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
  const entries = only ? (await presetEntries()).filter(only) : await presetEntries(), start = Date.now();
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
export const FIND_NOTE = 'Matched by name or meaning, else by description. Each reads: kind, size, frames, loop or one-shot, colours, what it is for. pixel_compile {"preset": "<name>"} (pixelbolt compile --preset <name> --out <new.json>) compiles one as it ships, with size, frames and recolor (--size, --frames, --recolor frost) for the canvas, frame count and, in an effect, the element\'s colours asked for; pixel_help {"topic": "preset", "name": "<name>"} (pixelbolt presets <name>) returns its source to edit. Other art changes colour by a palette patch: pixel_inspect with palette: true (inspect --palette) says which keys colour what.';
export function presetWords(query, where = 'find') {
  const words = typeof query === 'string' ? query.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean) : [];
  if (!words.length) throw new PixelError(where, 'expected words to look for, such as "fire" or "water splash"');
  return words;
}
// What a shipped recipe is, where its name and animations do not say it.
const RECIPE_SHOW = { lakeside: 'A cabin by a lake at dusk: the landscape to start from' };
// What each shipped sprite stack is, found by these words as a rigid-body preset is by its line. A test holds that
// every stack preset has one.
const STACK_SHOW = {
  'iso-crate': 'A wooden crate for an isometric map',
  'iso-barrel': 'A barrel with iron hoops for an isometric map',
  'iso-pine': 'A pine tree for an isometric map',
  'iso-cottage': 'A cottage for an isometric map: the building to start a house, shop or hut from',
  'iso-tower': 'A round stone watchtower with battlements for an isometric map',
  'iso-wall': 'A length of battlement wall one tile long, whose pieces join along an isometric map',
  'iso-windmill': 'A windmill whose sails turn, for an isometric map',
  'iso-chest': 'A treasure chest whose lid opens, for an isometric map',
  'iso-villager': 'A villager who walks and idles in eight directions: the isometric character to start from',
  'iso-cannon': 'A cannon that swivels and fires: the turret to start a gun from',
  'copper-rally': 'A rally car: the vehicle to start a car, truck or tank from',
  'lodekeeper-faceted': 'A crane with a turning reel and a glass grab: sockets, facets and moving parts'
};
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
  return { found, hint, sought, settled };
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

// `all` is every preset by name and kind, where the listing holds only those measured for this search.
export function findListing(listing, query, where = 'find', all = listing.presets) {
  const words = presetWords(query, where), lines = briefListing(listing).presets, pieces = findParts(words);
  const picture = pictureNote(words), parts = pieces.length || picture ? { ...picture, ...(pieces.length && { parts: Object.fromEntries(pieces.map(part => [part.shows, `${part.from}: ${part.take}`])), partsNote: PARTS_NOTE }) } : undefined;
  // A liquid's line says it is not a character, which is no reason to list it for "character"; an animation is found
  // by its name as a preset is by its line.
  const texts = new Map(listing.presets.map(entry => [entry.name, `${lines[entry.name].replace(NOT_A_CHARACTER, '')} ${Object.keys(entry.animations ?? {}).join(' ')}`]));
  const { found: hits, hint, sought } = search(all, words, texts), found = hits.map(entry => listing.presets.find(each => each.name === entry.name)).filter(Boolean);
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
  // Names come first, and a kind of preset the words also stand for is named with its presets: "sand" is three
  // liquids by name, and falling sand is a kind of its own with five; "chain" is in no name, and bodies hang on ropes.
  const kinds = new Set(found.map(entry => entry.kind));
  const also = Object.entries(KIND_WORDS).filter(([kind, text]) => !kinds.has(kind) && words.some(word => text.split(' ').includes(word)))
    .map(([kind]) => [kind, all.filter(entry => entry.kind === kind).map(entry => entry.name)]).filter(([, names]) => names.length).map(([kind, names]) => `${kind}: ${names.join(', ')}`).join('; ');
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
  const measured = await measurePresets(jobs, { concurrency, deadline, supervised: Boolean(onCatalog) }, measurePreset);
  for (const [at, result] of measured.entries()) {
    const { index, entry, id } = jobs[at];
    if (result?.facts) results[index] = { summary: summary(entry, result.facts), id, facts: result.facts, fresh: true };
    else if (result?.error !== undefined) results[index] = result;
  }
  return results;
}
