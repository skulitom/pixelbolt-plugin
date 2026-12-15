// Manifest views are inputs to the ordinary renderer. Select ink by palette key before drawing,
// so two equal colours can be separated and a hidden mark cannot cover the one underneath.
// Order and flattening operate on completed frames. Neither edits the source or a sibling view.
import { buildAtlas, exportAtlas, fail, renderProject, displayPixels } from './core.js';
import { readSheet } from './recipe.js';
import { asGIFShows, gifBackground } from './gif.js';
import { spriteFrames } from './godot.js';
import { encodePNG } from './png.js';
import { selectors } from './build-options.js';

export function nameList(value, where) {
  if (!Array.isArray(value) || !value.length || value.some(key => typeof key !== 'string' || !key.trim()) ||
      new Set(value).size !== value.length) fail(where, 'expected a non-empty list of distinct names');
  return value;
}

export function requireNames(names, available, where) {
  for (const name of names) if (!available.has(name))
    fail(where, `unknown ${JSON.stringify(name)}; choose from ${[...available].slice(0, 24).join(', ') || '(none)'}`);
}

export function layerMap(recipe, declared, where) {
  const names = new Set(), groups = new Map();
  for (const frame of recipe.frames) for (const layer of frame.layers ?? []) {
    if (!layer.name) continue;
    names.add(layer.name);
    if (layer.group) {
      if (!groups.has(layer.group)) groups.set(layer.group, new Set());
      groups.get(layer.group).add(layer.name);
    }
  }
  for (const [key, members] of Object.entries(declared ?? {})) {
    requireNames(members, names, where + '.' + key);
    groups.set(key, new Set(members));
  }
  return { names, groups };
}

export function selectRecipe(recipe, options, where, map) {
  const { keepColors, omitColors, layers } = options;
  if (!keepColors && !omitColors && !layers) return recipe;
  let selected, hidden;
  if (layers) {
    const { names, groups } = map ?? layerMap(recipe);
    requireNames(layers, new Set([...names, ...groups.keys()]), where + '.layers');
    selected = new Set(layers.flatMap(name => groups.has(name) ? [...groups.get(name)] : [name]));
  }
  if (keepColors || omitColors) {
    const keys = Object.keys(recipe.palette ?? {});
    requireNames(keepColors ?? omitColors, new Set(keys), where + (keepColors ? '.keepColors' : '.omitColors'));
    hidden = new Set(omitColors ?? keys.filter(k => !keepColors.includes(k)));
  }
  const mask = target => hidden && target.palette ? { ...target, palette: Object.fromEntries(
    Object.entries(target.palette).map(([k, v]) => [k, hidden.has(k) ? '#00000000' : v])) } : target;
  return { ...mask(recipe), frames: recipe.frames.map(frame => ({
    ...mask(frame), ...(frame.layers && { layers: frame.layers.map(layer =>
      selected && !selected.has(layer.name) && !layers.includes(layer.group) ? { ...layer, visible: false } : mask(layer)) })
  })) };
}

// Expand in playback order after inheriting, copying and editing source frames. Repeated holds
// still need distinct atlas keys, even if the original name already ends in a numeric suffix.
function ordered(project, order, where) {
  if (!order) return project;
  if (project.stills) fail(where, 'expected animations; this recipe contains only still frames');
  requireNames(order, new Set(Object.keys(project.animations)), where);
  const frames = [], animations = Object.create(null), used = new Set();
  for (const name of order) {
    const animation = project.animations[name];
    const indices = animation.frames.map(index => {
      if (frames.length === 256) fail(where, 'choose animations with at most 256 played frames in total');
      const frame = project.frames[index];
      let key = frame.name;
      for (let suffix = 2; used.has(key.toLowerCase()); suffix++) key = frame.name.slice(0, 60) + '_' + suffix;
      used.add(key.toLowerCase());
      return frames.push(key === frame.name ? frame : { ...frame, name: key }) - 1;
    });
    animations[name] = { ...animation, frames: indices };
  }
  return { ...project, frames, animations, headings: undefined };
}

// Add author-supplied game data after a compiler has named its frames. A reference to a
// missing frame is an error, even if the selected output would never show that frame.
export function withMetadata(recipe, entry) {
  if (!entry.metadata) return recipe;
  const { points, ...fields } = entry.metadata;
  if (!points) return { ...recipe, ...fields };
  requireNames(Object.keys(points), new Set(recipe.frames.map(f => f.name)), entry.where + '.metadata.points');
  return { ...recipe, ...fields, frames: recipe.frames.map(f => Object.hasOwn(points, f.name)
    ? { ...f, points: { ...f.points, ...points[f.name] } } : f) };
}

export function frameOf(project, frame, where) {
  if (frame === undefined) return project.frames[0];
  const found = project.frames.find(f => f.name === frame);
  if (!found) fail(where, `no frame named "${frame}"; choose from ${project.frames.slice(0, 12).map(f => f.name).join(', ')}`);
  return found;
}

export function buildView(recipe, out, map, cache, stats) {
  const { options, where } = out, { scale, columns, background, filename, godot, order } = options;
  const key = JSON.stringify(['view', ...selectors.map(k => options[k])]);
  if (!cache.has(key)) {
    const spec = selectRecipe(recipe, options, where, map);
    stats.rendered++;
    cache.set(key, renderProject(spec));
  }
  const project = ordered(cache.get(key), order, where + '.order');
  const { width, height, frames } = project;
  const bg = gifBackground(background, project.palette);
  const png = (data, w, h) => encodePNG(bg ? asGIFShows(data, bg) : data, w, h);
  if (out.kind === 'still') {
    const frame = frameOf(project, options.frame, where + '.frame'), s = scale ?? project.sheet.scale;
    if (width * height * s * s > 16777216) fail(where + '.scale', 'choose a scale that fits 16,777,216 pixels');
    return new Map([[out.dest, png(displayPixels(frame.data, width, height, s), width * s, height * s)]]);
  }
  if (columns > frames.length) fail(where + '.columns', `choose 1 to the frame count, ${frames.length}`);
  const split = selectors.some(k => options[k]);
  const sheet = readSheet({ sheet: { ...recipe.sheet, ...(scale && { scale }), ...(columns && { columns }),
    ...(split && { trim: false }) } }, frames, width, height);
  const view = { ...project, sheet };
  const atlas = buildAtlas(view), metadata = exportAtlas(recipe, view, atlas.metadata);
  const stem = filename ? filename.slice(0, -4) : project.name;
  metadata.meta.image = stem + '.png';
  if (background) metadata.meta.background = background;
  if (order) {
    const animations = Object.keys(cache.get(key).animations), durations = frames.map(f => f.duration);
    const durationMs = durations.reduce((a, b) => a + b, 0), count = frames.length, fps = count * 1000 / durationMs;
    metadata.meta.playback = { canvas: [width, height], animations, animationCount: animations.length,
      count, durations, durationMs, fps, fpsRounded: Math.round(fps * 1000) / 1000, seconds: count / fps };
  }
  for (const frame of Object.values(metadata.frames)) {
    const { anchorPx, points } = frame;
    if (points && anchorPx) frame.offsets = Object.fromEntries(Object.entries(points).map(([name, p]) =>
      [name, { x: p.x - anchorPx.x, y: p.y - anchorPx.y }]));
  }
  if (map?.groups.size) metadata.meta.layerGroups = Object.fromEntries([...map.groups].map(([name, members]) => [name, [...members]]));
  const at = file => out.dest === '.' ? file : out.dest + '/' + file;
  const files = new Map([[at(metadata.meta.image), png(atlas.data, atlas.width, atlas.height)],
    [at(stem + '.atlas.json'), new TextEncoder().encode(JSON.stringify(metadata, null, 2) + '\n')]]);
  if (godot) {
    if (!metadata.animations) fail(where + '.godot', 'SpriteFrames needs an animation; omit godot for a still sheet');
    files.set(at(stem + '.tres'), new TextEncoder().encode(spriteFrames(metadata).text));
  }
  return files;
}
