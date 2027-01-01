// Finished frames, drawn by anything at all, into game files: `pixelbolt pack`. The files are those of any export. Frames an editable
// recipe can hold (256 colours, 4,194,304 pixels in all) go through the ordinary import; others go to the bundle as they are.
// pack-sheet.js owns the shared layout plan. The same packed GIF encoder draws a file on its own or as part of a sheet delivery.
// Node side. What must stay true: a frame's visible pixels come out exactly as they went in; nothing is overwritten.
import path from 'node:path';
import { readdirSync, readFileSync } from 'node:fs';
import { PixelError, fail, renderProject } from './core.js';
import { listed, copyVisible, editableColors } from './pack-sheet.js';
import { integer } from './authoring.js';
import { decodePNG, importPNG } from './import.js';
import { encodePNG } from './png.js';
import { addLook, createBundle, writeBundle } from './export.js';
import { checkDither, packedGIF } from './pack-clip.js';
export { timed } from './pack-clip.js';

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

// Writes the bundle to `directory`, as `render` does, with a GIF at `scale` or up to `autoScale`. An existing file stops it
// unless `force`. `normals` adds normal maps guessed from the drawing; `inputs` are files it must never write over or delete.
export async function savePack(directory, name, animations, { scale, autoScale = 3, background, dither = false, look = false, normals = false, force = false, inputs = [] } = {}) {
  integer(autoScale, 'autoScale', 1, 16);
  checkDither({ dither, background });
  const plan = listed(name, animations), { list, width, height, columns, moving } = plan, whole = editableColors(plan) !== null;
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
  for (const key of Object.keys(moving)) try {
    const gif = packedGIF(project, key, { scale, autoScale, background, dither, exact: whole && colors < 256, bundled: true });
    notes.push(...gif.notes);
    bundle.files.set(`gifs/${key}.gif`, Buffer.from(gif.data));
  } catch (error) { if (!(error instanceof PixelError) || /scale|background/.test(error.path)) throw error; notes.push(`no GIF of ${key}: ${error.message.replace(/^gif: /, '')}`); }
  if (!whole) notes.push(`no ${name}.pixel.json: an editable recipe holds at most 256 colours and 4,194,304 pixels of frames`);
  const review = look ? addLook(bundle) : undefined;
  const files = await writeBundle(bundle, directory, { force, inputs });
  return { name, width, height, frames: list.length, animations: Object.fromEntries(Object.entries(project.stills ? {} : project.animations).map(([key, a]) => [key, { frames: a.frames.length, duration: a.frames.reduce((n, k) => n + project.frames[k].duration, 0), loop: a.loop }])), ...(whole && { colors }), files, ...(review && { review }), ...(notes.length && { notes }) };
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
    const beside = [...groups.values()].flat().map(({ file }) => file), top = beside.map(file => path.basename(file)); groups.clear();
    for (const entry of list(directory)) if (entry.isDirectory()) add(path.join(directory, entry.name), entry.name);
    if (![...groups.values()].some(group => group.length > 1)) { groups.clear(); add(directory); }
    else if (top.length) {
      // Left out, but given: a forced export must not write over or remove these either.
      files.push(...beside);
      notes.push(`${top.slice(0, 4).join(', ')}${top.length > 4 ? ', …' : ''} left out: the frames are in the folders below`);
    }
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
