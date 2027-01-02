// Native drawing sheets and the common frame plan for pack. Preserve names, order, durations,
// visible RGBA, preset anchors and points, and the layout of a full bundle.
// Finish every encoding before writing the group.
// The compact export never writes a recipe, engine files or a partial set without its requested GIFs.
import path from 'node:path';
import { fail, frameFits, frameTotalProblem, sheetColumns, PNG_PIXELS } from './raster.js';
import { buildAtlas, atlasForExport } from './atlas.js';
import { pixelId } from './craft.js';
import { compactPNG } from './png.js';
import { writeFileGroup } from './write-group.js';
import { checkClipNames, packedGIF } from './pack-clip.js';

const FRAMES = 256;

// Frame numbers are as wide as the last one, so a folder lists the frames in order.
// animations: { idle: { frames: [{ width, height, data }], ms: 100 or [ms, …], loop: true } }; one frame is a still.
export function listed(name, animations) {
  checkClipNames(animations);
  const list = Object.entries(animations).flatMap(([key, a]) => a.frames.map((image, i) => ({ key, i, image, called: `${key}-${String(i).padStart(String(a.frames.length - 1).length, '0')}`, ms: Array.isArray(a.ms) ? a.ms[i] : a.ms ?? 100 })));
  if (!list.length) fail('pack', 'no frames');
  const { width, height } = list[0].image, shown = n => n.toLocaleString('en-US'), apart = Object.keys(animations).length > 1 ? 'pack some animations into a folder of their own' : 'use fewer frames or a smaller picture';
  for (const { key, i, image } of list) if (image.width !== width || image.height !== height) fail('pack', `${image.file ?? `${key} frame ${i}`} is ${image.width}×${image.height}, but the first frame is ${width}×${height}; every frame has one size, so the figure stays in place`);
  for (const { key, i, ms } of list) if (!Number.isInteger(ms) || ms < 1 || ms > 60000) fail('pack', `${key} frame ${i} has no time in whole milliseconds; ms is one number, or one for each of its ${animations[key].frames.length} frames`);
  if (list.length > FRAMES) fail('pack', `${list.length} frames; one sheet holds at most ${FRAMES}, so ${apart}`);
  const columns = Math.max(1, Math.min(list.length, Math.floor(16384 / width), Math.ceil(Math.sqrt(list.length * height / width)))), rows = Math.ceil(list.length / columns);
  if (columns * width * rows * height > PNG_PIXELS) fail('pack', `${list.length} frames of ${width}×${height} make a sheet of ${shown(columns * width * rows * height)} pixels; one holds at most ${shown(PNG_PIXELS)}, so ${apart}`);
  const played = Object.create(null);
  for (const { key, called } of list) (played[key] ??= []).push(called);
  const moving = Object.fromEntries(Object.entries(played).filter(([key, f]) => f.length > 1 || animations[key].loop !== undefined).map(([key, f]) => [key, { frames: f, loop: animations[key].loop ?? true }]));
  return { name, list, width, height, columns, rows, moving };
}

// Copy the frame once. Ignore any colour under zero alpha without allocating a view per pixel.
export function copyVisible({ data }) {
  const out = new Uint8ClampedArray(data), pixels = new Uint32Array(out.buffer);
  for (let i = 0; i < pixels.length; i++) if (!out[i * 4 + 3]) pixels[i] = 0;
  return out;
}

// An editable recipe needs a palette and room for its frames. Reuse this count to avoid a
// second palette pass on a GIF that is known to fit even with a background or transparent slot.
export function editableColors({ list, width, height }) {
  if (!frameFits(width, height) && list.length > 1 || frameTotalProblem(list.length, width, height)) return null;
  const colors = new Set();
  for (const { image: { data } } of list) for (let i = 0; i < data.length; i += 4) if (data[i + 3]) {
    colors.add(pixelId(data, i));
    if (colors.size > 256) return null;
  }
  return colors.size;
}

// Use the native atlas layout a full export would have used. An editable project gets
// the default grid, otherwise pack keeps its own columns. No recipe or player is needed.
function directProject(plan, editable) {
  const { name, list, width, height, moving } = plan;
  const columns = editable ? sheetColumns(list.length, width) : plan.columns;
  const frames = list.map(({ called, image, ms }) => ({
    name: called, duration: ms, data: copyVisible(image),
    ...(image.anchor && { anchor: image.anchor }), ...(image.points && { points: image.points })
  }));
  const indexes = new Map(frames.map((frame, i) => [frame.name, i]));
  const animations = Object.fromEntries(Object.entries(moving).map(([key, clip]) => {
    const order = clip.frames.map(name => indexes.get(name));
    return [key, { frames: order, loop: clip.loop, duration: order.reduce((n, i) => n + frames[i].duration, 0) }];
  }));
  return { name, width, height, frames, animations, stills: !Object.keys(moving).length, sheet: { columns, padding: 0, scale: 1 } };
}

export async function saveSheet(directory, name, clips, options) {
  const plan = listed(name, clips), colors = editableColors(plan);
  const project = directProject(plan, colors !== null), { width, height, frames, animations } = project;
  const atlas = buildAtlas(project), entries = [], notes = [];
  const put = (file, data) => entries.push({ file: path.resolve(directory, file), data });
  put(`${name}.png`, compactPNG(atlas.data, atlas.width, atlas.height));
  put(`${name}.atlas.json`, Buffer.from(JSON.stringify(atlasForExport(atlas.metadata, project.stills)) + '\n'));
  for (const frame of frames) put(`frames/${frame.name}.png`, compactPNG(frame.data, width, height));
  for (const key of Object.keys(animations)) {
    const gif = packedGIF(project, key, { ...options, bundled: true, exact: colors !== null && colors < 256 });
    put(`gifs/${key}.gif`, gif.data);
    notes.push(...gif.notes);
  }
  await writeFileGroup(entries, false);
  const summary = Object.fromEntries(Object.entries(animations).map(([key, a]) =>
    [key, { frames: a.frames.length, duration: a.duration, loop: a.loop }]));
  return { name, width, height, frames: frames.length, animations: summary, files: entries.map(f => f.file), notes };
}
