// Node-only adoption reader. Nothing untrusted is evaluated. Decode both sides to straight
// RGBA, including animation timing and disposal, before accepting an unrecorded file.
// A malformed image, unsupported encoding or changed playback stays unowned.
import { decodePNG } from './import.js';
import { chunk, crc32 } from './png.js';
import { blend, parseColor } from './core.js';

function requireImage(ok) {
  if (!ok) throw new Error('invalid or unsupported image');
}
function canvas(width, height, count = 1) {
  requireImage(width > 0 && height > 0 && width * height <= 16777216 && count * width * height <= 134217728);
  return new Uint8ClampedArray(width * height * 4);
}

// Pixelbolt writes full frames. Also accept an encoder that saved only a changing rectangle.
// Rewrap the compressed scanlines for the PNG importer, keeping palette and transparency chunks.
function* pngFrames(bytes) {
  // Look only at chunk types. Text and compressed data can themselves contain "acTL".
  let control = 8;
  while (control + 12 <= bytes.length && bytes.toString('latin1', control + 4, control + 8) !== 'acTL') {
    control += 12 + bytes.readUInt32BE(control);
  }
  if (control + 12 > bytes.length) { yield decodePNG(bytes); return; }
  let width, height, header, count, loops, data, sequence = 0, frame, n = 0;
  const common = [], signature = bytes.subarray(0, 8);
  function finish() {
    const { w, h, x, y, dispose, over, delay, parts } = frame;
    requireImage(parts.length && w && h && x + w <= width && y + h <= height && dispose <= 2 && over <= 1);
    const ihdr = Buffer.from(header);
    ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
    const img = decodePNG(Buffer.concat([signature, chunk('IHDR', ihdr), ...common,
      ...parts.map(part => chunk('IDAT', part)), chunk('IEND')]));
    const pixels = dispose === 2 ? data.slice() : data;
    for (let row = 0; row < h; row++) {
      const start = ((y + row) * width + x) * 4;
      const line = img.data.subarray(row * w * 4, (row + 1) * w * 4);
      if (over) for (let i = 0; i < line.length; i += 4) blend(pixels, start + i, line.subarray(i, i + 4));
      else pixels.set(line, start);
    }
    if (dispose === 1) {
      data = pixels.slice();
      for (let j = 0; j < h; j++) data.fill(0, ((y + j) * width + x) * 4, ((y + j) * width + x + w) * 4);
    }
    return { width, height, data: pixels, delay, loops };
  }
  for (let at = 8; at < bytes.length;) {
    const length = bytes.readUInt32BE(at), end = at + length + 12;
    const type = bytes.toString('latin1', at + 4, at + 8), body = bytes.subarray(at + 8, end - 4);
    requireImage(end <= bytes.length && crc32(bytes.subarray(at + 4, end - 4)) === bytes.readUInt32BE(end - 4));
    if (type === 'IHDR') {
      requireImage(at === 8 && length === 13);
      header = body; width = body.readUInt32BE(); height = body.readUInt32BE(4);
    } else if (type === 'PLTE' || type === 'tRNS') common.push(bytes.subarray(at, end));
    else if (type === 'acTL') {
      requireImage(!count && length === 8);
      count = body.readUInt32BE(); loops = body.readUInt32BE(4);
      requireImage(count > 0 && count <= 18000);
      data = canvas(width, height, count);
    } else if (type === 'fcTL') {
      requireImage(length === 26 && ++n <= count && body.readUInt32BE() === sequence++);
      if (frame) yield finish();
      frame = { w: body.readUInt32BE(4), h: body.readUInt32BE(8), x: body.readUInt32BE(12), y: body.readUInt32BE(16),
        delay: body.readUInt16BE(20) * 1000 / (body.readUInt16BE(22) || 100), dispose: body[24], over: body[25], parts: [] };
    } else if (type === 'IDAT') { requireImage(n === 1); frame.parts.push(body); }
    else if (type === 'fdAT') { requireImage(n > 1 && body.readUInt32BE() === sequence++); frame.parts.push(body.subarray(4)); }
    else if (type === 'IEND') {
      requireImage(end === bytes.length && n === count && frame);
      yield finish(); return;
    }
    at = end;
  }
  requireImage(false);
}

// GIF89a codes arrive low bit first. The dictionary stops growing at 4096 entries until
// a clear code. Limit every expansion by the image rectangle, even for damaged input.
function indices(bytes, depth, size) {
  requireImage(depth >= 2 && depth <= 8);
  const clear = 1 << depth, parent = new Uint16Array(4096), last = new Uint8Array(4096);
  const stack = new Uint8Array(4097), out = new Uint8Array(size);
  let offset = 0, at = 0, bits = depth + 1, next = clear + 2, prev = -1, first;
  while (offset + bits <= bytes.length * 8) {
    const i = offset >> 3;
    const code = (bytes[i] | bytes[i + 1] << 8 | bytes[i + 2] << 16) >> (offset & 7) & ((1 << bits) - 1);
    offset += bits;
    if (code === clear) { bits = depth + 1; next = clear + 2; prev = -1; continue; }
    if (code === clear + 1) { requireImage(at === size); return out; }
    requireImage(code < next || (code === next && prev >= 0));
    let top = 0, k = code;
    if (k === next) { stack[top++] = first; k = prev; }
    while (k >= clear) { requireImage(top < 4096); stack[top++] = last[k]; k = parent[k]; }
    stack[top++] = first = k;
    requireImage(at + top <= size);
    while (top) out[at++] = stack[--top];
    if (prev >= 0 && next < 4096) {
      parent[next] = prev; last[next++] = first;
      if (next === 1 << bits && bits < 12) bits++;
    }
    prev = code;
  }
  requireImage(false);
}

function* gifFrames(bytes) {
  requireImage(/^GIF8[79]a$/.test(bytes.toString('latin1', 0, 6)));
  const width = bytes.readUInt16LE(6), height = bytes.readUInt16LE(8);
  let data = canvas(width, height), at = 13, delay = 0, disposal = 0, alpha = -1, loops = null, count = 0;
  const take = n => { requireImage(at + n <= bytes.length); at += n; return bytes.subarray(at - n, at); };
  const table = flags => flags & 128 ? take(6 << (flags & 7)) : null;
  function blocks() {
    const parts = [];
    while (at < bytes.length && bytes[at]) parts.push(take(bytes[at++]));
    requireImage(bytes[at++] === 0);
    return Buffer.concat(parts);
  }
  const shared = table(bytes[10]);
  while (at < bytes.length) {
    const kind = bytes[at++];
    if (kind === 59) { requireImage(count && at === bytes.length); return; }
    if (kind === 33) {
      const label = bytes[at++], body = blocks();
      if (label === 249) {
        requireImage(body.length === 4);
        delay = body.readUInt16LE(1) * 10; alpha = body[0] & 1 ? body[3] : -1; disposal = body[0] >> 2 & 7;
      } else if (label === 255 && body.toString('latin1', 0, 11) === 'NETSCAPE2.0') loops = body.readUInt16LE(12);
      else requireImage(label === 254 || label === 255);
      continue;
    }
    requireImage(kind === 44 && ++count <= 18000 && count * width * height <= 134217728);
    const desc = take(9), x = desc.readUInt16LE(), y = desc.readUInt16LE(2), w = desc.readUInt16LE(4), h = desc.readUInt16LE(6);
    const colors = table(desc[8]) ?? shared;
    requireImage(colors && w && h && x + w <= width && y + h <= height && disposal <= 3);
    const depth = bytes[at++], image = indices(blocks(), depth, w * h);
    const previous = disposal === 3 ? data.slice() : undefined;
    let p = 0;
    for (const [start, step] of desc[8] & 64 ? [[0, 8], [4, 8], [2, 4], [1, 2]] : [[0, 1]]) {
      for (let j = start; j < h; j += step) for (let i = 0; i < w; i++) {
        const index = image[p++];
        if (index === alpha) continue;
        requireImage(index * 3 + 2 < colors.length);
        const dest = ((y + j) * width + x + i) * 4;
        data[dest] = colors[index * 3]; data[dest + 1] = colors[index * 3 + 1]; data[dest + 2] = colors[index * 3 + 2]; data[dest + 3] = 255;
      }
    }
    yield { width, height, data, delay, loops };
    if (previous) data = previous;
    if (disposal === 2) for (let j = 0; j < h; j++) data.fill(0, ((y + j) * width + x) * 4, ((y + j) * width + x + w) * 4);
    delay = disposal = 0; alpha = -1;
  }
  requireImage(false);
}

function* iconFrames(bytes) {
  const count = bytes.readUInt16LE(4);
  requireImage(bytes.readUInt32LE() === 65536 && count && count <= 256);
  const entries = new Map();
  for (let i = 0; i < count; i++) {
    const pos = 6 + i * 16, size = bytes[pos] || 256;
    const length = bytes.readUInt32LE(pos + 8), offset = bytes.readUInt32LE(pos + 12);
    requireImage(bytes[pos] === bytes[pos + 1] && !entries.has(size) && offset >= 6 + 16 * count && offset + length <= bytes.length);
    const png = bytes.subarray(offset, offset + length);
    requireImage(png.readUInt32BE(16) === size && png.readUInt32BE(20) === size);
    entries.set(size, png);
  }
  for (const size of [...entries.keys()].sort((a, b) => a - b)) yield decodePNG(entries.get(size));
}

// Only our passive rectangle vocabulary and the writer's exact blink style can establish
// equivalence. Never evaluate XML entities, CSS, URLs or code in an unowned file.
function* svgFrames(bytes) {
  requireImage(bytes.length <= 64 * 1024 * 1024);
  const text = bytes.toString('utf8').replace(/<!--(?:(?!--)[\s\S])*-->/g, '').trim();
  const match = /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="(\d+)" height="(\d+)" viewBox="0 0 \1 \2" shape-rendering="crispEdges">([\s\S]*)<\/svg>$/.exec(text);
  requireImage(match);
  const width = Number(match[1]), height = Number(match[2]);
  function image(rectangles, delay) {
    const data = canvas(width, height);
    const run = /\s*<rect x="(\d+)" y="(\d+)" width="(\d+)" height="1" fill="(#[a-fA-F0-9]{6}(?:[a-fA-F0-9]{2})?)"\s*\/>/y;
    let at = 0, end = 0;
    rectangles = rectangles.trim();
    while (at < rectangles.length) {
      const r = run.exec(rectangles);
      requireImage(r);
      const x = Number(r[1]), y = Number(r[2]), w = Number(r[3]), start = y * width + x;
      requireImage(w && x + w <= width && y < height && start >= end);
      const color = parseColor(r[4]);
      end = start + w;
      for (let i = start; i < end; i++) data.set(color, i * 4);
      at = run.lastIndex;
    }
    return { data, width, height, delay };
  }
  const content = match[3].trim();
  if (!content.startsWith('<style>')) { yield image(content); return; }
  const groups = /^(<style>[^<]+<\/style>)\s*<g class="first">([\s\S]*?)<\/g>\s*<g class="second">([\s\S]*?)<\/g>$/.exec(content);
  requireImage(groups);
  yield image(groups[2], groups[1]);
  yield image(groups[3], groups[1]);
}

// The atlas uses scaled, zero-based rectangles. A mismatch in padding has no frame.
// Find the first *frame* in atlas order, not merely the first differing scanline.
function rects(file, files) {
  if (!/\.png$/i.test(file)) return;
  const bytes = files.get(file.replace(/\.png$/i, '.atlas.json'));
  return bytes && Object.entries(JSON.parse(bytes).frames).map(([name, { frame }]) => ({ name, ...frame }));
}

export function compareOutput(file, before, after, files) {
  const decode = { png: pngFrames, gif: gifFrames, ico: iconFrames, svg: svgFrames }[file.split('.').at(-1).toLowerCase()];
  if (!decode) return;
  try {
    const read = bytes => decode(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
    const a = read(before), b = read(after), atlas = rects(file, files);
    let differentPixels = 0, firstFrame, frameName, timing = false, frame = 0;
    for (;;) {
      const left = a.next(), right = b.next();
      if (left.done && right.done) break;
      const x = left.value, y = right.value;
      if (x?.delay !== y?.delay || x?.loops !== y?.loops) timing = true;
      if (!x || !y || x.width !== y.width || x.height !== y.height) {
        firstFrame ??= frame;
        const area = z => z ? z.width * z.height : 0;
        differentPixels += area(x) + area(y);
        if (!x || !y) { frame++; continue; }
        differentPixels -= 2 * Math.min(x.width, y.width) * Math.min(x.height, y.height);
      }
      const w = Math.min(x.width, y.width), h = Math.min(x.height, y.height);
      const old = new Uint32Array(x.data.buffer, x.data.byteOffset, x.data.length / 4);
      const current = new Uint32Array(y.data.buffer, y.data.byteOffset, y.data.length / 4);
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
        if (old[j * x.width + i] === current[j * y.width + i]) continue;
        differentPixels++;
        if (!atlas) firstFrame ??= frame;
      }
      if (atlas && differentPixels && firstFrame === undefined) {
        for (const [index, r] of atlas.entries()) {
          for (let j = r.y; j < r.y + r.h && firstFrame === undefined; j++) for (let i = r.x; i < r.x + r.w; i++) {
            const p = j * w + i;
            if (old[p] !== current[p]) { firstFrame = index; frameName = r.name; break; }
          }
          if (firstFrame !== undefined) break;
        }
      }
      frame++;
    }
    return { differentPixels, ...(firstFrame !== undefined && { firstFrame }), ...(frameName && { frameName }),
      ...(timing && { timingChanged: true }) };
  } catch { return { unreadable: true }; }
}
