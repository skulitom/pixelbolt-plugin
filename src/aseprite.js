// Node-only Aseprite RGBA writer. The project's frame order and durations stay intact.
// Store full-canvas compressed cels, including hidden reference drawings. A clip that has
// no contiguous range gets linked cels after the original timeline, never a false tag.
// File specification: https://github.com/aseprite/aseprite/blob/main/docs/ase-file-specs.md
import { deflateSync } from 'node:zlib';
import { fail, frameTag, parseColor, renderProject } from './core.js';
import { frameOf, selectRecipe } from './build-views.js';

function word(n) {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(n);
  return b;
}
function text(name) {
  const value = Buffer.from(name);
  return Buffer.concat([word(value.length), value]);
}
function chunk(type, ...parts) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(type, 4);
  const bytes = Buffer.concat([header, ...parts]);
  bytes.writeUInt32LE(bytes.length);
  return bytes;
}
function paletteChunk(entries) {
  const head = Buffer.alloc(20);
  head.writeUInt32LE(entries.length);
  head.writeUInt32LE(entries.length - 1, 8);
  return chunk(0x2019, head, ...entries.map(([name, color]) => {
    const entry = Buffer.from([name ? 1 : 0, 0, ...parseColor(color)]);
    return name ? Buffer.concat([entry, text(name)]) : entry;
  }));
}

function timeline(project, where) {
  const links = [], tags = [], original = project.frames.length;
  for (const [name, clip] of Object.entries(project.stills ? {} : project.animations)) {
    let tag = frameTag(name, clip.frames);
    if (!tag) {
      const from = original + links.length;
      links.push(...clip.frames);
      if (original + links.length > 65535) fail(where, 'choose clips with at most 65535 frames including linked holds');
      tag = { from, to: original + links.length - 1, direction: 'forward' };
    }
    const fields = Buffer.alloc(17), direction = ['forward', 'reverse', 'pingpong'].indexOf(tag.direction);
    fields.writeUInt16LE(tag.from);
    fields.writeUInt16LE(tag.to, 2);
    fields[4] = direction;
    // Repeat counts directions in a ping-pong, so one complete trip takes two.
    fields.writeUInt16LE(clip.loop ? 0 : direction === 2 ? 2 : 1, 5);
    tags.push(Buffer.concat([fields, text(name)]));
  }
  return { links, tags: tags.length ? chunk(0x2018, word(tags.length), Buffer.alloc(8), ...tags) : null };
}

function cel(index, width, height, data, link) {
  const fields = Buffer.alloc(16);
  fields.writeUInt16LE(index);
  fields[6] = 255;
  fields.writeUInt16LE(link === undefined ? 2 : 1, 7);
  if (link !== undefined) return chunk(0x2005, fields, word(link));
  return chunk(0x2005, fields, word(width), word(height), deflateSync(data));
}

function nativeLayers(recipe) {
  const names = new Map();
  let base = Boolean(recipe.background && recipe.background !== 'transparent');
  for (const frame of recipe.frames) {
    if (frame.ops?.length || frame.pixels) base = true;
    for (const [i, layer] of (frame.layers ?? []).entries()) {
      const name = layer.name ?? 'Layer ' + (i + 1);
      names.set(name, names.get(name) || layer.visible !== false);
    }
  }
  if (!names.size) return [{ name: recipe.name }];
  const list = [...names].map(([name, visible]) => ({ name, native: true, visible }));
  if (base) {
    let name = 'Base';
    while (names.has(name)) name += ' layer';
    list.unshift({ name, base: true });
  }
  // The renderer applies a frame's pixels after every layer, replacing the exact RGBA, which no stack of these cels
  // shows where a correction lies on a layer's ink: a top layer holds the render's pixel wherever they would differ.
  if (recipe.frames.some(frame => frame.pixels?.length)) {
    let name = 'Pixels';
    while (names.has(name)) name += ' layer';
    list.push({ name, corrections: true });
  }
  return list;
}
function nativeRecipe(recipe, part) {
  return { ...recipe, ...(!part.base && { background: 'transparent' }), frames: recipe.frames.map(frame => {
    if (part.base) return { ...frame, layers: [] };
    const single = { ...frame, layers: (frame.layers ?? []).flatMap((layer, i) =>
      (layer.name ?? 'Layer ' + (i + 1)) === part.name ? [part.visible ? layer : { ...layer, visible: true }] : []) };
    delete single.ops;
    delete single.pixels;
    return single;
  }) };
}

// Aseprite's own normal blend of a cel's pixel s[j] over out[k] (rgba_blender_normal, in 8-bit integers), so the top
// layer is decided on what Aseprite will show, not on the renderer's rounding.
const mul = (a, b) => { const t = a * b + 0x80; return ((t >> 8) + t) >> 8; };
function aseBlend(out, k, s, j) {
  const Ba = out[k + 3], Sa = s[j + 3];
  if (!Ba) { out[k] = s[j]; out[k + 1] = s[j + 1]; out[k + 2] = s[j + 2]; out[k + 3] = Sa; return; }
  if (!Sa) return;
  const Ra = Sa + Ba - mul(Ba, Sa);
  for (let c = 0; c < 3; c++) out[k + c] = out[k + c] + Math.trunc((s[j + c] - out[k + c]) * Sa / Ra);
  out[k + 3] = Ra;
}
// The top layer of a native split whose recipe has corrections: the render's exact pixel wherever the visible cels
// below would show another, with those cels cleared there when it isn't opaque, so the file flattens to the render.
function corrections(project, layers, cels) {
  return project.frames.map(({ data: shown }, index) => {
    const below = new Uint8ClampedArray(shown.length), top = new Uint8ClampedArray(shown.length);
    const visible = cels.filter((_, i) => layers[i].visible ?? !layers[i].entry);
    for (const drawn of visible) for (let k = 0; k < shown.length; k += 4) aseBlend(below, k, drawn[index], k);
    let copied = false;
    for (let k = 0; k < shown.length; k += 4) {
      if (below[k] === shown[k] && below[k + 1] === shown[k + 1] && below[k + 2] === shown[k + 2] && below[k + 3] === shown[k + 3]) continue;
      top.set(shown.subarray(k, k + 4), k);
      if (shown[k + 3] === 255) continue;
      // Frames can share a drawing: clear copies.
      if (!copied) { for (const drawn of visible) drawn[index] = drawn[index].slice(); copied = true; }
      for (const drawn of visible) drawn[index].fill(0, k, k + 4);
    }
    return top;
  });
}

export async function aseprite(recipe, project, out, map, reference, stats) {
  const { width, height, frames } = project, { where, options } = out;
  const layers = options.layers ?? nativeLayers(recipe);
  const colors = options.swatches ? options.swatches.map(c => ['', c]) : Object.entries(recipe.palette ?? {});
  const { links, tags } = timeline(project, where);
  if (width * height * frames.length * layers.length > 134217728)
    fail(where + '.layers', 'choose fewer layers or frames to fit 134217728 cel pixels');
  const header = Buffer.alloc(128), first = [], records = frames.map(() => []), occupied = frames.map(() => []), cels = [];
  // Drawings are kept uncompressed only while a top layer of corrections still has to read them.
  const keep = layers.some(layer => layer.corrections);
  const emit = (i, layer, drawings) => drawings.forEach((data, index) => {
    // Preserve every explicitly referenced frame, including blank reference drawings.
    // A gap in a local drawing must stay empty in linked holds too.
    if (!layer.entry && !data.some((value, k) => k % 4 === 3 && value)) return;
    occupied[index].push(i);
    records[index].push(cel(i, width, height, data));
  });
  header.writeUInt16LE(0xa5e0, 4);
  header.writeUInt16LE(frames.length + links.length, 6);
  header.writeUInt16LE(width, 8);
  header.writeUInt16LE(height, 10);
  header.writeUInt16LE(32, 12);
  header.writeUInt32LE(1, 14);
  header.writeUInt16LE(frames[0].duration, 18);
  header.writeUInt16LE(colors.length, 32);
  header[34] = header[35] = 1;
  if (colors.length) first.push(paletteChunk(colors));
  if (tags) first.push(tags);
  for (const [i, layer] of layers.entries()) {
    const at = where + '.layers[' + i + ']';
    const info = Buffer.alloc(16), visible = layer.visible ?? !layer.entry;
    info.writeUInt16LE(visible ? 3 : 2);
    info[12] = 255;
    first.push(chunk(0x2004, info, text(layer.name)));
    let source = project;
    if (layer.corrections) { cels.push(corrections(project, layers, cels)); continue; }
    if (layer.entry) source = await reference(layer.entry);
    else if (layer.native || layer.base || layer.keepColors || layer.omitColors || layer.layers) {
      const selected = layer.native || layer.base ? nativeRecipe(recipe, layer) : selectRecipe(recipe, layer, at, map);
      source = renderProject(selected);
      stats.rendered++;
    }
    if (source.width !== width || source.height !== height)
      fail(at + '.entry', 'choose a reference with the same canvas, ' + width + 'x' + height);
    const drawn = layer.frames ? layer.frames.map((name, j) => frameOf(source, name, at + '.frames[' + j + ']')) : source.frames;
    if (drawn.length !== frames.length) fail(at + '.frames', 'choose one source frame for each of the ' + frames.length + ' frames');
    if (keep) cels.push(drawn.map(frame => frame.data));
    else emit(i, layer, drawn.map(frame => frame.data));
  }
  if (keep) layers.forEach((layer, i) => emit(i, layer, cels[i]));
  const parts = [header];
  function writeFrame(index, chunks) {
    const head = Buffer.alloc(16);
    head.writeUInt32LE(chunks.reduce((n, c) => n + c.length, 16));
    head.writeUInt16LE(0xf1fa, 4);
    head.writeUInt16LE(chunks.length, 6);
    head.writeUInt16LE(frames[index].duration, 8);
    head.writeUInt32LE(chunks.length, 12);
    parts.push(head, ...chunks);
  }
  records[0].unshift(...first);
  records.forEach((chunks, i) => writeFrame(i, chunks));
  for (const link of links) writeFrame(link, occupied[link].map(i => cel(i, width, height, null, link)));
  header.writeUInt32LE(parts.reduce((n, part) => n + part.length, 0));
  return Buffer.concat(parts);
}
