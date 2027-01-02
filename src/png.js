// Lossless RGBA or indexed PNG and full-frame APNG exports. Row filtering and compression must preserve every channel.
// Index each distinct RGBA value on first use. A later palette reorder must skip the row filter bytes.
import { deflate, deflateSync } from 'node:zlib';

const table = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
export function crc32(data) {
  let crc = 0xffffffff;
  for (const byte of data) crc = table[(crc ^ byte) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
export function chunk(type, data = Buffer.alloc(0)) {
  const bytes = Buffer.alloc(data.length + 12);
  bytes.writeUInt32BE(data.length, 0); bytes.write(type, 4, 4, 'ascii'); bytes.set(data, 8);
  bytes.writeUInt32BE(crc32(bytes.subarray(4, bytes.length - 4)), bytes.length - 4);
  return bytes;
}
// PNGs of one sequence share their dimensions. These private chunks are copied into every returned file.
const endChunk = chunk('IEND');
let previousHeader;
function header(width, height, type = 6) {
  if (type === 6 && previousHeader && previousHeader.width === width && previousHeader.height === height) return previousHeader.bytes;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width * height > 16777216) throw new Error('Invalid PNG dimensions');
  const data = Buffer.alloc(13);
  data.writeUInt32BE(width, 0); data.writeUInt32BE(height, 4); data[8] = 8; data[9] = type;
  const bytes = chunk('IHDR', data);
  if (type === 6) previousHeader = { width, height, bytes };
  return bytes;
}
function frameRows(data, width, height, reuse) {
  if (data.length !== width * height * 4) throw new Error('RGBA buffer does not match PNG dimensions');
  const scanlines = reuse ?? Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) scanlines.set(data.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
  return scanlines;
}
function compress(data, width, height) {
  return compressScanlines(frameRows(data, width, height), width * 4 + 1);
}
function compressScanlines(scanlines, stride, encode = deflateSync) {
  // zlib's level 6, its default. Level 9 searched 32 times as far back for each match and spent most of an export in
  // deflate: over the shipped examples level 6 deflates 4.3 times faster for 8% more PNG bytes, and a full frame total
  // of noise (16 frames of 1024 × 256) 5 times faster for 15% more. Levels 5 and below grow the examples' PNGs by a
  // fifth or more. The level changes the bytes, never the pixels.
  const equalRows = at => scanlines.compare(scanlines, at - stride + 1, at, at + 1, at + stride) === 0;
  // The icon exports that grew at level 6 have runs of at least five identical rows (5x to 16x
  // magnification). A shorter run keeps the released encoding used by ordinary sprite sheets.
  let run = 1;
  for (let at = stride; at < scanlines.length; at += stride) {
    if (equalRows(at)) run++;
    else {
      if (run < 5) return encode(scanlines, { level: 6 });
      run = 1;
    }
  }
  if (run < 5) return encode(scanlines, { level: 6 });

  // A small image can cost more in filter bytes than Up saves. Compare both encodings for up to one zlib
  // history window. A larger scaled image goes through deflate once, with exact repetitions encoded as zeros.
  const plain = scanlines.length <= 32768 ? deflateSync(scanlines, { level: 6 }) : null;
  const zero = Buffer.alloc(stride - 1);
  for (let at = scanlines.length - stride; at > 0; at -= stride) {
    if (!equalRows(at) || scanlines.compare(zero, 0, zero.length, at + 1, at + stride) === 0) continue;
    scanlines[at] = 2;
    scanlines.fill(0, at + 1, at + stride);
  }
  if (!plain) return encode(scanlines, { level: 6 });
  const filtered = deflateSync(scanlines, { level: 6 });
  return plain.length <= filtered.length ? plain : filtered;
}
function png(ihdr, compressed) {
  return Buffer.concat([signature, ihdr, chunk('IDAT', compressed), endChunk]);
}
export function encodePNG(data, width, height) {
  return png(header(width, height), compress(data, width, height));
}

// A standalone sprite image can use an exact 8-bit palette when it saves space.
// Never approximate colours. Transparent pixels still have RGB and a repeated RGB
// at a different alpha needs its own entry. Keep the ordinary RGBA stream on a tie.
export function compactPNG(data, width, height) {
  const rgba = encodePNG(data, width, height);
  const pixels = Buffer.from(data.buffer, data.byteOffset, data.byteLength), palette = new Map();
  // Index runs while collecting colours. Keep the first index for each colour so we
  // never have to look up a full RGBA word twice for one pixel.
  const stride = width + 1, rows = Buffer.alloc(stride * height);
  let last = -1, index;
  for (let y = 0, at = 0; y < height; y++) {
    const start = y * stride + 1;
    for (let x = 0; x < width; x++, at += 4) {
      const color = pixels.readUInt32BE(at);
      if (color !== last) {
        index = palette.get(color);
        if (index === undefined) {
          if (palette.size === 256) return rgba;
          index = palette.size;
          palette.set(color, index);
        }
        last = color;
      }
      rows[start + x] = index;
    }
  }
  // PNG omits trailing opaque alpha values. Sort only the palette, then translate
  // the rows through a byte table if any indices moved.
  const colors = [...palette.keys()].sort((a, b) => (a & 255) - (b & 255));
  const order = new Uint8Array(palette.size);
  const table = Buffer.alloc(3 * colors.length), alpha = Buffer.alloc(colors.length);
  let count = 0, remap = false;
  colors.forEach((color, i) => {
    const from = palette.get(color);
    order[from] = i;
    if (from !== i) remap = true;
    table.writeUIntBE(color >>> 8, 3 * i, 3);
    alpha[i] = color & 255;
    if (alpha[i] < 255) count = i + 1;
  });
  if (remap) for (let y = 0; y < height; y++) {
    const end = (y + 1) * stride;
    for (let i = y * stride + 1; i < end; i++) rows[i] = order[rows[i]];
  }
  const chunks = [signature, header(width, height, 3), chunk('PLTE', table)];
  if (count) chunks.push(chunk('tRNS', alpha.subarray(0, count)));
  chunks.push(chunk('IDAT', compressScanlines(rows, stride)), endChunk);
  const indexed = Buffer.concat(chunks);
  return indexed.length < rgba.length ? indexed : rgba;
}

// Each bundle owns its scanlines. Compression can apply Up in place, so the next
// frame rewrites every filter byte and pixel before its PNG stream is produced.
export function pngFrameEncoder(width, height) {
  const ihdr = header(width, height), stride = width * 4 + 1;
  let rows;
  return data => {
    if (rows) for (let at = 0; at < rows.length; at += stride) rows[at] = 0;
    rows = frameRows(data, width, height, rows);
    return frameFile(ihdr, compressScanlines(rows, stride));
  };
}
function frameFile(ihdr, compressed) {
  // The IDAT payload follows the signature, IHDR, then its four-byte length and four-byte type.
  const bytes = png(ihdr, compressed), start = signature.length + ihdr.length + 8;
  return { bytes, compressed: bytes.subarray(start, start + compressed.length) };
}
// A video frame can place its pixels directly after each row's zero filter byte.
export function canvasPNGEncoder(width, height) {
  const ihdr = header(width, height), stride = width * 4 + 1, lines = Buffer.alloc(stride * height);
  // One sequence owns these rows. Compression may apply Up in place, so each frame starts cleared.
  return draw => {
    lines.fill(0);
    draw(lines, stride);
    return png(ihdr, compressScanlines(lines, stride));
  };
}
// Beyond one deflate window, bands of at least five identical rows always select Up for repeated
// nonzero rows. The transparent canvas starts clear, so repeated rows need only a filter byte.
export function enlargedRowPNGEncoder(width, height) {
  const stride = width * 4 + 1, lines = Buffer.alloc(stride * height), empty = Buffer.alloc(width * 4), ihdr = header(width, height);
  return draw => {
    lines.fill(0);
    let previous = -1;
    draw(lines, stride, (row, first, rows) => {
      if (empty.compare(row, 0, row.length, 0, row.length) === 0) { previous = -1; return; }
      const top = Math.floor(first / stride), end = top + rows;
      let y = top;
      if (previous < 0 || lines.compare(row, 0, row.length, previous, previous + row.length) !== 0) {
        lines.set(row, first);
        previous = first;
        y++;
      }
      for (; y < end; y++) lines[y * stride] = 2;
    });
    return png(ihdr, deflateSync(lines, { level: 6 }));
  };
}
// Place a fine body frame directly into the PNG scanlines. The body renderer leaves transparent pixels black.
function placedScanlines(data, sourceWidth, sourceHeight, place, spare) {
  const { width, height, x, y } = place;
  const ihdr = header(width, height);
  if (data.length !== sourceWidth * sourceHeight * 4) throw new Error('RGBA buffer does not match PNG dimensions');
  const stride = width * 4 + 1, lines = spare ?? Buffer.alloc(stride * height);
  // Each placement overwrites the entire visible rectangle. Its margins stay zero. The Up filter
  // can change a row's filter byte, which must start at zero again before the next image.
  if (spare) for (let row = 0; row < lines.length; row += stride) lines[row] = 0;
  const left = Math.max(0, x), right = Math.min(width, x + sourceWidth);
  const top = Math.max(0, y), bottom = Math.min(height, y + sourceHeight);
  for (let row = top; row < bottom; row++) {
    const from = ((row - y) * sourceWidth + left - x) * 4;
    lines.set(data.subarray(from, from + (right - left) * 4), row * stride + 1 + left * 4);
  }
  return { ihdr, lines, stride };
}

export function encodePlacedPNG(data, sourceWidth, sourceHeight, place) {
  const { ihdr, lines, stride } = placedScanlines(data, sourceWidth, sourceHeight, place);
  return png(ihdr, compressScanlines(lines, stride));
}
// Each placement owns its scanlines. zlib can read those bytes while the next frame is drawn.
const deflateAsync = (lines, options) => new Promise((resolve, reject) => {
  deflate(lines, options, (error, bytes) => error ? reject(error) : resolve(bytes));
});
export function asyncPlacedPNGEncoder(sourceWidth, sourceHeight, { width, height, x, y }) {
  const place = { width, height, x, y }, spares = [];
  return async data => {
    const { ihdr, lines, stride } = placedScanlines(data, sourceWidth, sourceHeight, place, spares.pop());
    try {
      const compressed = await compressScanlines(lines, stride, deflateAsync);
      return png(ihdr, compressed);
    } finally { spares.push(lines); }
  };
}
export function encodeAPNG(frames, width, height, loop = true) {
  const recent = [];
  return animation(frames, width, height, loop, frame => {
    const stride = width * 4 + 1;
    if (stride * height > 65536) return compress(frame.data, width, height);
    const rows = frameRows(frame.data, width, height);
    for (const entry of recent) if (entry.rows.equals(rows)) return entry.compressed;
    const compressed = compressScanlines(rows, stride);
    // A returning frame can reuse an identical deflate stream. Only an unfiltered row set
    // can match fresh rows: the Up filter changes a filter byte from zero to two.
    if (recent.length === 4) recent.shift();
    recent.push({ rows, compressed });
    return compressed;
  });
}
export function animationFromPNGFrames(frames, width, height, loop) {
  return animation(frames, width, height, loop, frame => frame.compressed);
}
function animation(frames, width, height, loop, frameData) {
  if (!frames.length) throw new Error('APNG requires at least one frame');
  const control = Buffer.alloc(8);
  control.writeUInt32BE(frames.length, 0); control.writeUInt32BE(loop ? 0 : 1, 4);
  const chunks = [signature, header(width, height), chunk('acTL', control)];
  // chunk copies the control payload before the next frame changes its sequence and duration.
  // The offsets and the full-frame source replacement flags stay zero throughout the animation.
  const fctl = Buffer.alloc(26);
  fctl.writeUInt32BE(width, 4); fctl.writeUInt32BE(height, 8); fctl.writeUInt16BE(1000, 22);
  let sequence = 0;
  for (const [i, frame] of frames.entries()) {
    if (!Number.isInteger(frame.duration) || frame.duration < 1 || frame.duration > 60000) throw new Error('APNG duration must be 1–60000ms');
    fctl.writeUInt32BE(sequence++, 0); fctl.writeUInt16BE(frame.duration, 20);
    chunks.push(chunk('fcTL', fctl));
    const compressed = frameData(frame);
    if (i === 0) chunks.push(chunk('IDAT', compressed));
    else {
      const fdat = Buffer.alloc(compressed.length + 4);
      fdat.writeUInt32BE(sequence++, 0); fdat.set(compressed, 4); chunks.push(chunk('fdAT', fdat));
    }
  }
  chunks.push(endChunk);
  return Buffer.concat(chunks);
}
