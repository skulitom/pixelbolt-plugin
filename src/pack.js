// Finished frames, drawn by anything at all, into game files: `pixelbolt pack`. The files are those of any export. Frames an editable
// recipe can hold (256 colours, 4,194,304 pixels in all) go through the ordinary import; others go to the bundle as they are.
// Node side. What must stay true: a frame's visible pixels come out exactly as they went in; nothing is overwritten.
import path from 'node:path';
import { readdirSync, readFileSync } from 'node:fs';
import { PixelError, renderProject, frameFits, frameTotalProblem, largestScale } from './core.js';
import { PNG_PIXELS } from './recipe.js';
import { decodePNG, importPNG } from './import.js';
import { encodePNG } from './png.js';
import { createBundle, writeBundle } from './export.js';
import { animationGIF } from './gif.js';
import { parseFrameRate } from './frame-rate.js';

const GIF_PIXELS = 67108864, FRAMES = 256;
const fail = (where, why) => { throw new PixelError(where, why); };

// animations: { idle: { frames: [{ width, height, data }], ms: 100 or [ms, …], loop: true } }; one frame is a still.
function listed(name, animations) {
  const list = Object.entries(animations).flatMap(([key, a]) => a.frames.map((image, i) => ({ key, i, image, called: `${key}-${i}`, ms: Array.isArray(a.ms) ? a.ms[i] : a.ms ?? 100 })));
  if (!list.length) fail('pack', 'no frames');
  const { width, height } = list[0].image, shown = n => n.toLocaleString('en-US'), apart = Object.keys(animations).length > 1 ? 'pack some animations into a folder of their own' : 'use fewer frames or a smaller picture';
  for (const { key, i, image } of list) if (image.width !== width || image.height !== height) fail('pack', `${image.file ?? `${key} frame ${i}`} is ${image.width}×${image.height}, but the first frame is ${width}×${height}; every frame has one size, so the figure stays in place`);
  for (const { key, i, ms } of list) if (!Number.isInteger(ms) || ms < 1 || ms > 60000) fail('pack', `${key} frame ${i} has no time in whole milliseconds; ms is one number, or one for each of its ${animations[key].frames.length} frames`);
  if (list.length > FRAMES) fail('pack', `${list.length} frames; one sheet holds at most ${FRAMES}, so ${apart}`);
  const columns = Math.max(1, Math.min(list.length, Math.floor(16384 / width), Math.ceil(Math.sqrt(list.length * height / width)))), rows = Math.ceil(list.length / columns);
  if (columns * width * rows * height > PNG_PIXELS) fail('pack', `${list.length} frames of ${width}×${height} make a sheet of ${shown(columns * width * rows * height)} pixels; one holds at most ${shown(PNG_PIXELS)}, so ${apart}`);
  const played = {};
  for (const { key, called } of list) (played[key] ??= []).push(called);
  const moving = Object.fromEntries(Object.entries(played).filter(([key, f]) => f.length > 1 || animations[key].loop !== undefined).map(([key, f]) => [key, { frames: f, loop: animations[key].loop ?? true }]));
  return { name, list, width, height, columns, rows, moving };
}

const copyVisible = ({ data }) => { const out = new Uint8ClampedArray(data.length); for (let i = 0; i < data.length; i += 4) if (data[i + 3]) out.set(data.subarray(i, i + 4), i); return out; };
// An editable recipe needs a palette and room for its frames; other pictures are packed as they are.
function editable({ list, width, height }) {
  if (!frameFits(width, height) && list.length > 1 || frameTotalProblem(list.length, width, height)) return false;
  const colors = new Set();
  for (const { image: { data } } of list) for (let i = 0; i < data.length; i += 4) if (data[i + 3]) { colors.add(((data[i] << 24 | data[i + 1] << 16 | data[i + 2] << 8 | data[i + 3]) >>> 0)); if (colors.size > 256) return false; }
  return true;
}

function recipeOf({ name, list, width, height, columns, rows, moving }) {
  const sheet = new Uint8ClampedArray(columns * width * rows * height * 4), frames = {};
  list.forEach(({ image, called, ms }, n) => {
    const x = n % columns * width, y = Math.floor(n / columns) * height, data = copyVisible(image);
    for (let v = 0; v < height; v++) sheet.set(data.subarray(v * width * 4, (v + 1) * width * 4), ((y + v) * columns * width + x) * 4);
    frames[called] = { frame: { x, y, w: width, h: height }, duration: ms };
  });
  const { recipe } = importPNG(encodePNG(sheet, columns * width, rows * height), { name, atlas: { frames, animations: moving } });
  if (!Object.keys(moving).length) recipe.animations = {};
  return recipe;
}
// One set of at most 255 colours for a GIF of frames with more, the same in every frame so nothing flickers: the colours
// are split at the middle of their widest channel until there are enough groups, each group is its average, or the one colour that is most of
// it, and every pixel shows the nearest.
function fewerColors(project, sequence) {
  const counts = new Map(), pictures = sequence.frames.map(index => project.frames[index]);
  for (const { data } of pictures) for (let i = 0; i < data.length; i += 4) if (data[i + 3] >= 128) { const color = data[i] << 16 | data[i + 1] << 8 | data[i + 2]; counts.set(color, (counts.get(color) ?? 0) + 1); }
  const group = colors => {
    let widest = 0, shift = 0, pixels = 0;
    for (const s of [8, 16, 0]) { let low = 255, high = 0; for (const color of colors) { const v = color >> s & 255; if (v < low) low = v; if (v > high) high = v; } if (high - low > widest) { widest = high - low; shift = s; } }
    for (const color of colors) pixels += counts.get(color);
    return { colors, shift, weight: widest * Math.sqrt(pixels) };
  };
  const groups = [group([...counts.keys()].sort((a, b) => a - b))];
  while (groups.length < 255) {
    let at = 0;
    for (let i = 1; i < groups.length; i++) if (groups[i].weight > groups[at].weight) at = i;
    const { colors, shift, weight } = groups[at];
    if (!weight) break;
    colors.sort((a, b) => (a >> shift & 255) - (b >> shift & 255) || a - b);
    const total = colors.reduce((sum, color) => sum + counts.get(color), 0);
    let cut = 0, seen = 0;
    while (cut < colors.length - 1 && (seen < total / 2 || !cut)) seen += counts.get(colors[cut++]);
    groups.splice(at, 1, group(colors.slice(0, cut)), group(colors.slice(cut)));
  }
  const table = groups.map(({ colors }) => {
    let pixels = 0, r = 0, g = 0, b = 0, most = colors[0];
    for (const color of colors) { const n = counts.get(color); pixels += n; r += (color >> 16) * n; g += (color >> 8 & 255) * n; b += (color & 255) * n; if (n > counts.get(most)) most = color; }
    return counts.get(most) * 2 >= pixels ? most : Math.round(r / pixels) << 16 | Math.round(g / pixels) << 8 | Math.round(b / pixels);
  });
  const shown = new Map();
  for (const color of counts.keys()) {
    let best = Infinity, near = 0;
    for (const entry of table) { const r = (entry >> 16) - (color >> 16), g = (entry >> 8 & 255) - (color >> 8 & 255), b = (entry & 255) - (color & 255), off = r * r + g * g + b * b; if (off < best) { best = off; near = entry; } }
    shown.set(color, near);
  }
  const frames = [...project.frames];
  for (const index of sequence.frames) {
    const data = Uint8ClampedArray.from(frames[index].data);
    for (let i = 0; i < data.length; i += 4) if (data[i + 3] >= 128) { const color = shown.get(data[i] << 16 | data[i + 1] << 8 | data[i + 2]); data[i] = color >> 16; data[i + 1] = color >> 8 & 255; data[i + 2] = color & 255; }
    frames[index] = { ...frames[index], data };
  }
  return { ...project, frames };
}
export const packRecipe = (name, animations) => recipeOf(listed(name, animations));

// Writes the bundle to `directory`, as `render` does, with a GIF of each animation at `scale`. An existing file stops it
// unless `force`. `normals` adds normal maps guessed from the drawing; `inputs` are files it must never write over.
export async function savePack(directory, name, animations, { scale, background, normals = false, force = false, inputs = [] } = {}) {
  const plan = listed(name, animations), { list, width, height, columns, moving } = plan, whole = editable(plan);
  if (normals && !whole) fail('normals', 'normal maps need frames an editable recipe holds: at most 256 colours and 4,194,304 pixels in all');
  let recipe, rendered;
  if (whole) recipe = recipeOf(plan);
  else {
    // A recipe of the same names and times on one empty pixel, drawn, then given the real pictures.
    recipe = { version: 1, name, width: 1, height: 1, palette: {}, frames: list.map(({ called, ms }) => ({ name: called, duration: ms, ops: [] })), animations: moving };
    rendered = renderProject(recipe, { normals: false });
    Object.assign(rendered, { width, height, sheet: { ...rendered.sheet, columns } });
    rendered.frames.forEach((frame, i) => { frame.data = copyVisible(list[i].image); });
  }
  const bundle = await createBundle(recipe, { plain: !normals, rendered }), { project } = bundle, colors = Object.keys(recipe.palette ?? {}).length;
  // The source of finished frames is whatever drew them; the recipe is a copy to edit.
  if (whole) bundle.files.set('README.txt', Buffer.from(bundle.files.get('README.txt').toString('utf8').replace(`${name}.pixel.json: editable source`, `${name}.pixel.json: these frames as an editable recipe; their source is what drew them`)));
  // What is written is what came in: the sheet's own bytes, decoded, against every frame.
  const sheet = decodePNG(bundle.files.get(`${name}.png`)), cells = bundle.atlas.metadata.frames;
  let changed = 0;
  for (const { image, called } of list) {
    const { x, y } = cells[called].frame;
    for (let v = 0; v < height; v++) for (let u = 0; u < width; u++) {
      const a = (v * width + u) * 4, b = ((y + v) * sheet.width + x + u) * 4;
      if ((image.data[a + 3] || sheet.data[b + 3]) && (image.data[a] !== sheet.data[b] || image.data[a + 1] !== sheet.data[b + 1] || image.data[a + 2] !== sheet.data[b + 2] || image.data[a + 3] !== sheet.data[b + 3])) changed++;
    }
  }
  if (changed) fail('pack', `${changed} pixels came out differently; this is a fault in pack, not in the frames`);
  // A GIF frame holds 256 colours, so a richer picture's GIF is drawn in fewer. One too large for a GIF still has its
  // sheet, frames and player.
  const notes = [];
  for (const [key, { frames }] of Object.entries(moving)) try {
    const fits = scale ?? Math.max(1, largestScale(frames.length * width * height, GIF_PIXELS, 4));
    let gif;
    try { gif = animationGIF(project, key, { scale: fits, background }); } catch (error) {
      if (!(error instanceof PixelError) || !/a GIF frame holds 256/.test(error.message)) throw error;
      gif = animationGIF(fewerColors(project, project.animations[key]), key, { scale: fits, background });
      notes.push(`gifs/${key}.gif shows close colours, at most 255, since a GIF holds no more; the sheet and frames keep every colour`);
    }
    bundle.files.set(`gifs/${key}.gif`, Buffer.from(gif.data));
  } catch (error) { if (!(error instanceof PixelError) || /scale|background/.test(error.path)) throw error; notes.push(`no GIF of ${key}: ${error.message.replace(/^gif: /, '')}`); }
  if (!whole) notes.push(`no ${name}.pixel.json: an editable recipe holds at most 256 colours and 4,194,304 pixels of frames`);
  const files = await writeBundle(bundle, directory, { force, inputs });
  return { name, width, height, frames: list.length, animations: Object.fromEntries(Object.entries(project.stills ? {} : project.animations).map(([key, a]) => [key, { frames: a.frames.length, duration: a.frames.reduce((n, k) => n + project.frames[k].duration, 0), loop: a.loop }])), ...(whole && { colors }), files, ...(notes.length && { notes }) };
}

// The animations in a folder of PNGs. walk_00.png, walk_01.png … are the frames of "walk" in number order, and so are
// the numbered files in a folder called walk; a PNG with no number is a still under its own name.
export function readFrames(directory) {
  const groups = new Map(), files = [], notes = [];
  const list = where => { try { return readdirSync(where, { withFileTypes: true }); } catch (error) { return fail('pack', error.code === 'ENOENT' ? `no folder at ${path.resolve(where)}` : error.code === 'ENOTDIR' ? `${where} is a file; give the folder that holds the frames` : `cannot read ${where}: ${error.message}`); } };
  const add = (where, folder) => {
    for (const entry of list(where)) {
      if (!entry.isFile() || !/\.png$/i.test(entry.name)) continue;
      const m = /^(.*?)[-_. ]*(\d{1,15})\.png$/i.exec(entry.name), key = (folder && (!m || !m[1] || m[1].toLowerCase() === folder.toLowerCase()) && m ? folder : m ? m[1] || 'frames' : entry.name.replace(/\.png$/i, '')), called = key.replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^[^A-Za-z]+/, '').slice(0, 56) || 'frames';
      if (!groups.has(called)) groups.set(called, []);
      groups.get(called).push({ number: m ? Number(m[2]) : 0, file: path.join(where, entry.name) });
    }
  };
  add(directory);
  // Finished sheets on top and the frames in folders below: the frames are what is meant.
  if (![...groups.values()].some(group => group.length > 1)) {
    const top = [...groups.values()].flat().map(({ file }) => path.basename(file)); groups.clear();
    for (const entry of list(directory)) if (entry.isDirectory()) add(path.join(directory, entry.name), entry.name);
    if (![...groups.values()].some(group => group.length > 1)) { groups.clear(); add(directory); }
    else if (top.length) notes.push(`${top.slice(0, 4).join(', ')}${top.length > 4 ? ', …' : ''} left out: the frames are in the folders below`);
  }
  if (!groups.size) fail('pack', `no PNG frames in ${path.resolve(directory)}; name them walk_00.png, walk_01.png and so on, or put each animation's in a folder of its own`);
  const animations = {};
  for (const [key, group] of groups) {
    group.sort((a, b) => a.number - b.number || (a.file < b.file ? -1 : 1));
    for (let i = 1; i < group.length; i++) {
      const [a, b] = [group[i - 1], group[i]];
      if (a.number === b.number) fail('pack', `${[a, b].map(({ file }) => path.relative(directory, file).split(path.sep).join('/')).join(' and ')} are both frame ${a.number} of "${key}"; give a folder with one set of frames`);
      if (b.number > a.number + 1) notes.push(`"${key}" goes from ${path.basename(a.file)} to ${path.basename(b.file)}; the frames that exist are packed in order`);
    }
    animations[key] = { frames: group.map(({ file }) => { files.push(file); try { return { ...decodePNG(readFileSync(file)), file: path.basename(file) }; } catch (error) { return fail(`pack.${path.basename(file)}`, error instanceof PixelError ? error.message.replace(/^import: /, '') : error.message); } }) };
  }
  // A finished sheet left beside its frames is no frame: a still of another size, named after what is packed.
  const sizes = new Map();
  for (const a of Object.values(animations)) for (const f of a.frames) sizes.set(`${f.width}x${f.height}`, (sizes.get(`${f.width}x${f.height}`) ?? 0) + 1);
  const usual = [...sizes].sort((a, b) => b[1] - a[1])[0][0];
  for (const [key, a] of Object.entries(animations)) if (a.frames.length === 1 && `${a.frames[0].width}x${a.frames[0].height}` !== usual) { notes.push(`${a.frames[0].file} was left out: it is ${a.frames[0].width}×${a.frames[0].height}, not ${usual.replace('x', '×')} like the frames`); delete animations[key]; }
  return { animations, files, notes };
}

// How long frames stay: `timing` is { walk: 90, attack: [80, 40, 120], jump: { ms: 80, loop: false } }, `fps` one rate for
// the rest, 10 a second when neither says.
export function timed(animations, { timing = {}, fps } = {}) {
  if (!timing || typeof timing !== 'object' || Array.isArray(timing)) fail('timing', 'expected { "walk": 90, "attack": [80, 40, 120], "jump": { "ms": 80, "loop": false } }, times in milliseconds');
  for (const key of Object.keys(timing)) if (!Object.hasOwn(animations, key)) fail(`timing.${key}`, `the folder has no animation of that name; it has ${Object.keys(animations).join(', ')}`);
  const rate = fps === undefined ? { numerator: 10, denominator: 1 } : parseFrameRate(fps, 'fps');
  return Object.fromEntries(Object.entries(animations).map(([key, a]) => {
    const own = timing[key], given = own && typeof own === 'object' && !Array.isArray(own) ? own : { ms: own };
    for (const field of Object.keys(given)) if (field !== 'ms' && field !== 'loop') fail(`timing.${key}.${field}`, 'expected ms and loop only');
    if (given.loop !== undefined && typeof given.loop !== 'boolean') fail(`timing.${key}.loop`, 'expected true or false');
    if (Array.isArray(given.ms) && given.ms.length !== a.frames.length) fail(`timing.${key}`, `${given.ms.length} times for ${a.frames.length} frames; give one time for each, or one number for all`);
    const start = i => Math.floor((2 * i * 1000 * rate.denominator + rate.numerator) / (2 * rate.numerator));
    return [key, { ...a, ms: given.ms ?? a.frames.map((_, i) => start(i + 1) - start(i)), ...(given.loop !== undefined && { loop: given.loop }) }];
  }));
}
