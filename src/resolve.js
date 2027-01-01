// Node-side reference resolution. The renderer only sees inline data; this module inlines shared palette files
// (`palette: { "$ref": "palette.json", ...local entries }`) and scene asset files or saved revisions. Relative
// paths resolve from `baseDir`; when `root` is set (the MCP server), every referenced file must stay inside it and be
// no larger than a request may be. The CLI sets no root and reads a referenced file of any size, as it reads its input.
import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
// Self-contained sources need no renderer. Load the recipe helpers for linked
// files or nested scene errors without changing the root and size checks.
import { parseColor, fail, isObject } from './raster.js';

// Like source compilers, the optional lowering pass belongs to the caller.
// Resolving a share link needs only inline data, never a drawing engine.
export const SCENE_RULES = Symbol('scene rules');

const within = (parent, child) => { const relative = path.relative(parent, child); return relative !== '' && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative); };
/**
 * Throws a PixelError at `where` unless `file` is inside `root`, both as written and once links are followed, so a
 * symbolic link or junction under the root can't lead out of it. A file that doesn't exist is left for its read to
 * report.
 */
export async function assertInside(file, root, where, message = `must stay inside ${path.resolve(root)}`) {
  if (!within(path.resolve(root), path.resolve(file))) fail(where, message);
  const real = await realpath(file).catch(() => null);
  if (real !== null && !within(await realpath(root), real)) fail(where, `${message}; ${path.resolve(file)} is a link that leads out of it`);
}
async function readJSON(file, where, root) {
  let text;
  try {
    const info = await stat(file);
    if (!info.isFile()) fail(where, `${file} is not a regular file`);
    if (root !== undefined) {
      const { MAX_REQUEST_BYTES } = await import('./core.js');
      if (info.size > MAX_REQUEST_BYTES) fail(where, `${file} exceeds ${MAX_REQUEST_BYTES} bytes`);
    }
    text = await readFile(file, 'utf8');
  } catch (error) {
    if (error.path === where) throw error;
    fail(where, `could not read ${file} (${error.code ?? error.message}). Check the reference and give an existing JSON file that can be read.`);
  }
  try { return JSON.parse(text.replace(/^﻿/, '')); } catch { fail(where, `${file} is not valid JSON`); }
}
async function locate(reference, baseDir, root, where) {
  if (typeof reference !== 'string' || !reference.trim()) fail(where, 'expected a relative file path');
  const file = path.resolve(baseDir, reference);
  if (root !== undefined) await assertInside(file, root, where, `references must stay inside ${path.resolve(root)}`);
  return file;
}
// A shared palette file is either a flat map of names to colours or any JSON document with a `palette` map, which may
// also list `ramps` (palette keys from dark to light) for the recipes and pose sources that link it.
async function sharedPalette(reference, baseDir, context, where, overrides = []) {
  const file = await locate(reference, baseDir, context.root, where), loaded = await readJSON(file, where, context.root);
  const palette = isObject(loaded?.palette) ? loaded.palette : loaded;
  if (!isObject(palette) || Object.values(palette).some(value => typeof value !== 'string')) fail(where, `${reference} must contain a palette object of colour strings`);
  if (Object.hasOwn(palette, '$ref')) fail(where, 'nested palette references are not supported');
  // File values become effective only after local and scene overrides. Identify a bad swatch without copying
  // its contents into the reply; a flat JSON document need not actually be a palette.
  for (const [key, value] of Object.entries(palette)) {
    if (overrides.some(map => isObject(map) && Object.hasOwn(map, key))) continue;
    try { parseColor(value); }
    catch { fail(where, `${reference}: give swatch ${JSON.stringify(key)} a hex color or transparent`); }
  }
  context.files.add(file);
  return { palette, ramps: isObject(loaded?.palette) && loaded.ramps !== undefined ? loaded.ramps : null };
}
async function resolvePalette(document, baseDir, context, where, themes = []) {
  if (!isObject(document) || !isObject(document.palette) || !Object.hasOwn(document.palette, '$ref')) return document;
  const reference = document.palette.$ref, file = await sharedPalette(reference, baseDir, context, `${where}.palette.$ref`, [document.palette, ...themes]);
  // A recipe or pose source without ramps of its own takes the shared file's; the other sidecar sources compile to
  // recipes without them.
  const { inlineSharedPalette } = await import('./core.js');
  const resolved = inlineSharedPalette(document, file), inherited = resolved.ramps !== document.ramps;
  // `ramps` are set when the document took the file's; `sharedRamps` are the file's own, for the studio, which draws the
  // recipe as written with the file and so inlines it again after every edit.
  context.palettes.push({ where, reference, shared: file.palette, ...(inherited && { ramps: file.ramps }), ...(file.ramps && { sharedRamps: file.ramps }) });
  return resolved;
}
// A pixelforge-normals source names the colour recipe it derives from: a file, a saved revision or an inline recipe.
async function loadRecipe(entry, baseDir, context, where) {
  if (typeof entry === 'string') {
    const file = await locate(entry, baseDir, context.root, where);
    context.files.add(file);
    return resolvePalette(await readJSON(file, where, context.root), path.dirname(file), context, where);
  }
  if (isObject(entry) && Object.keys(entry).length === 1 && typeof entry.revision === 'string') {
    if (!context.revisions) fail(where, 'revision references are only available through the MCP server');
    return resolvePalette(await context.revisions(entry.revision), baseDir, context, where);
  }
  return resolvePalette(entry, baseDir, context, where);
}
// A pixelforge-fx symbol may be a frame or animation of a recipe or pose source ({ recipe, frame | animation }), and a
// trail layer may follow a point of one ({ follow: { recipe, animation, point } }): a file or saved revision named there
// is inlined, and the compiler reads the frames and points.
async function resolveEffects(document, baseDir, context) {
  document = await resolvePalette(document, baseDir, context, 'fx');
  const load = (entry, where) => loadRecipe(entry, baseDir, context, where);
  if (isObject(document?.symbols)) {
    let symbols = null;
    for (const [name, value] of Object.entries(document.symbols)) {
      if (!isObject(value) || value.recipe === undefined) continue;
      symbols ??= { ...document.symbols };
      symbols[name] = { ...value, recipe: await load(value.recipe, `fx.symbols.${name}.recipe`) };
    }
    if (symbols) document = { ...document, symbols };
  }
  if (isObject(document?.effects)) {
    let effects = null;
    for (const [name, effect] of Object.entries(document.effects)) {
      if (!isObject(effect) || !Array.isArray(effect.layers) || !effect.layers.some(layer => isObject(layer?.follow) && layer.follow.recipe !== undefined)) continue;
      effects ??= { ...document.effects };
      const layers = [];
      for (const [i, layer] of effect.layers.entries()) layers.push(isObject(layer?.follow) && layer.follow.recipe !== undefined ? { ...layer, follow: { ...layer.follow, recipe: await load(layer.follow.recipe, `fx.effects.${name}.layers[${i}].follow.recipe`) } } : layer);
      effects[name] = { ...effect, layers };
    }
    if (effects) document = { ...document, effects };
  }
  return document;
}
// A scene asset (or its `recipe` pass) may name an ordinary recipe, a stack, or (when `compilers` is passed by the
// CLI/MCP) any source format: source formats resolve their own references relative to where they live and compile to
// ordinary recipes on the Node side, keeping resolve.js free of compiler imports and scene exports free of bloat.
async function loadSceneAsset(entry, baseDir, context, where, themes = [], defer = false) {
  let doc = entry, dir = baseDir;
  if (typeof entry === 'string') {
    const file = await locate(entry, baseDir, context.root, where);
    context.files.add(file);
    doc = await readJSON(file, where, context.root);
    dir = path.dirname(file);
  } else if (isObject(entry) && Object.keys(entry).length === 1 && typeof entry.revision === 'string') {
    if (!context.revisions) fail(where, 'revision references are only available through the MCP server');
    doc = await context.revisions(entry.revision);
  }
  const format = isObject(doc) ? doc.format : undefined;
  if (defer && ['pixelforge-bodies','pixelforge-powder','pixelforge-fluid'].includes(format)) return resolvePalette(doc, dir, context, where);
  if (format && format !== 'pixelforge-stack' && format !== 'pixelforge-normals' && context.compilers && Object.hasOwn(context.compilers, format)) {
    const resolved = format === 'pixelforge-fx' ? await resolveEffects(doc, dir, context) : await resolvePalette(doc, dir, context, context.sidecars[format] ?? where);
    const compiled = context.compilers[format](resolved);
    for (const warning of compiled.warnings ?? []) context.warnings.push(`${where}: ${warning}`);
    return compiled.recipe;
  }
  return resolvePalette(doc, dir, context, format === 'pixelforge-stack' ? 'stack' : where, format === undefined ? themes : []);
}
// A scene asset's normal pass may be a normal recipe or a pixelforge-normals source (file or inline); a normals source
// resolves its own recipe reference relative to where it lives.
async function loadNormal(entry, baseDir, context, where) {
  let source = entry, dir = baseDir;
  if (typeof entry === 'string') {
    const file = await locate(entry, baseDir, context.root, where);
    context.files.add(file);
    source = await readJSON(file, where, context.root);
    dir = path.dirname(file);
  }
  if (isObject(source) && source.format === 'pixelforge-normals') {
    return source.recipe !== undefined ? { ...source, recipe: await loadSceneAsset(source.recipe, dir, context, `${where}.recipe`) } : source;
  }
  return typeof entry === 'string' ? resolvePalette(source, dir, context, where) : loadRecipe(entry, baseDir, context, where);
}
async function resolveScene(scene, baseDir, context) {
  if (!isObject(scene.assets)) return scene;
  // Resolve paths through the same root guard as ordinary assets. Keep
  // event sources editable until their collector can be attached.
  const deferred = new Set();
  if (Array.isArray(scene.fieldRoutes)) for (const r of scene.fieldRoutes) {
    deferred.add(r?.from);
    deferred.add(r?.to);
  }
  if (Array.isArray(scene.reactions) && Array.isArray(scene.instances)) {
    const names = new Set(scene.reactions.map(rule => rule?.source));
    for (const p of scene.instances) if (names.has(p?.name)) deferred.add(p?.asset);
  }
  // A theme: a palette file for the whole scene or for one asset overrides the keys the recipes share.
  const theme = async (value, where) => typeof value === 'string' ? (await sharedPalette(value, baseDir, context, where)).palette : value;
  if (scene.palette !== undefined) scene = { ...scene, palette: await theme(scene.palette, 'scene.palette') };
  const assets = {};
  for (const [id, value] of Object.entries(scene.assets)) {
    const where = `scene.assets.${id}`;
    const wrapped = isObject(value) && (value.recipe !== undefined || value.normal !== undefined || value.emissive !== undefined) && value.version === undefined;
    const assetPalette = wrapped && value.palette !== undefined ? await theme(value.palette, `${where}.palette`) : undefined;
    const load = async (entry, key) => {
      const field = key ? `${where}.${key}` : where;
      const read = key === 'normal' ? loadNormal : key === 'emissive' ? loadRecipe : loadSceneAsset;
      try { return await read(entry, baseDir, context, field, [scene.palette, assetPalette], !key && deferred.has(id)); }
      catch (error) { throw (await import('./core.js')).errorAt(field, error); }
    };
    if (wrapped) {
      assets[id] = {};
      for (const key of ['recipe', 'normal', 'emissive']) if (value[key] !== undefined) assets[id][key] = await load(value[key], key);
      for (const key of Object.keys(value)) if (!['recipe', 'normal', 'emissive'].includes(key)) assets[id][key] = key === 'palette' ? assetPalette : value[key];
    } else assets[id] = await load(value);
  }
  const inline = { ...scene, assets };
  if (scene.reactions === undefined && scene.scatter === undefined && scene.fieldRoutes === undefined) return inline;
  const lowerScene = context.compilers?.[SCENE_RULES];
  if (!lowerScene) return inline;
  const { document, plan, warnings } = lowerScene(inline);
  context.plan = plan;
  context.warnings.push(...warnings);
  return document;
}
// Sidecar source formats whose top-level palette references are resolved by resolveReferences.
export const SIDECARS = { 'pixelforge-stack': 'stack', 'pixelforge-poses': 'poses', 'pixelforge-autotile': 'autotile', 'pixelforge-fx': 'fx', 'pixelforge-fluid': 'fluid', 'pixelforge-wave': 'wave', 'pixelforge-crystal': 'crystal', 'pixelforge-powder': 'powder', 'pixelforge-bodies': 'bodies' };
/**
 * Returns the document with references inlined, plus the files it read. Works for recipes, pose sources,
 * autotile templates, effect, fluid, crystal and body sources, normal sources and scenes. `revisions(id)` supplies saved recipes for
 * `{ "revision": id }` scene assets, normal sources and effect symbols taken from a recipe's frame; `compilers` compiles
 * source-format scene assets to ordinary recipes on the Node side.
 */
export async function resolveReferences(document, { baseDir = process.cwd(), root, revisions, compilers } = {}) {
  const context = { root, revisions, compilers, sidecars: SIDECARS, files: new Set(), palettes: [], warnings: [] };
  const resolved = document?.format === 'pixelforge-scene' ? await resolveScene(document, baseDir, context)
    : document?.format === 'pixelforge-normals' && document.recipe !== undefined ? { ...document, recipe: await loadSceneAsset(document.recipe, baseDir, context, 'normals.recipe') }
      : document?.format === 'pixelforge-fx' ? await resolveEffects(document, baseDir, context)
        : await resolvePalette(document, baseDir, context, SIDECARS[document?.format] ?? 'project');
  return { document: resolved, files: [...context.files], palettes: context.palettes, ...(context.warnings.length && { warnings: context.warnings }),
    ...(context.plan && { plan: context.plan }) };
}
/**
 * After editing a resolved recipe, restore its palette reference: entries identical to the shared file are dropped
 * again and anything added or changed stays local. Keeps edited recipes linked to their shared palette.
 */
export function restorePaletteReference(original, edited, resolution) {
  const link = resolution.palettes.find(entry => entry.where === 'project');
  if (!link || !isObject(original?.palette) || !Object.hasOwn(original.palette, '$ref') || !isObject(edited?.palette)) return edited;
  const local = Object.fromEntries(Object.entries(edited.palette).filter(([key, value]) => !(Object.hasOwn(link.shared, key) && link.shared[key] === value)));
  const removed = Object.keys(link.shared).filter(key => !Object.hasOwn(edited.palette, key));
  if (removed.length) fail('project.palette', `the edit removed shared palette entries (${removed.join(', ')}); edit ${link.reference} instead`);
  const restored = { ...edited, palette: { $ref: original.palette.$ref, ...local } };
  // Ramps taken from the shared file stay there unless the edit changed them.
  if (link.ramps && JSON.stringify(edited.ramps) === JSON.stringify(link.ramps)) delete restored.ramps;
  return restored;
}
// The documents whose shared-palette link carries over to the recipe they are or compile to (a normal source's recipe
// and a scene's assets do not): every kind src/resolve.js resolves a palette for but powder, whose source has no
// palette to link (its colours are its materials', and the compiler refuses a `palette` field).
export const LINKED_SOURCES = ['stack', 'poses', 'autotile', 'fx', 'fluid', 'wave', 'crystal', 'bodies', 'project'];
// Compiled output keeps a shared-palette link, rewritten relative to where the output is written.
export function linkPalette(recipe, input, outFile) {
  const link = input.resolution.palettes.find(entry => LINKED_SOURCES.includes(entry.where));
  if (!link) return recipe;
  const shared = path.resolve(input.baseDir, link.reference), reference = path.relative(path.dirname(path.resolve(outFile)), shared).split(path.sep).join('/');
  return restorePaletteReference({ palette: { $ref: reference } }, recipe, { palettes: [{ ...link, where: 'project' }] });
}
