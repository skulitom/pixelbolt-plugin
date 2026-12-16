// Node-only icon writer. Every directory entry points at an ordinary, lossless PNG.
// One drawn cell is always a whole square. A smaller design can supply a size of its own.
import { fail, scalePixels } from './core.js';
import { encodePNG } from './png.js';
import { frameOf } from './build-views.js';

export async function icon(project, { sizes, frame }, where, reference) {
  const list = sizes ?? [project.width];
  const header = Buffer.alloc(6 + 16 * list.length), images = [];
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(list.length, 4);
  let offset = header.length;
  for (const [i, item] of list.entries()) {
    const field = where + '.sizes[' + i + ']';
    const source = item.entry ? await reference(item.entry) : project;
    const size = item.size ?? item, factor = size / source.width;
    if (size < 1 || size > 256 || source.width !== source.height || !Number.isInteger(factor) || factor > 16)
      fail(field, 'choose a square frame and a whole multiple of its width (' + source.width + ') up to 256 pixels at scale 1 to 16');
    const chosen = frameOf(source, item.frame ?? frame, item.frame ? field + '.frame' : where + '.frame');
    const rgba = factor === 1 ? chosen.data : scalePixels(chosen.data, source.width, source.height, factor);
    const bytes = encodePNG(rgba, size, size);
    const at = 6 + 16 * i;
    header[at] = header[at + 1] = size === 256 ? 0 : size;
    header.writeUInt16LE(1, at + 4);
    header.writeUInt16LE(32, at + 6);
    header.writeUInt32LE(bytes.length, at + 8);
    header.writeUInt32LE(offset, at + 12);
    images.push(bytes);
    offset += bytes.length;
  }
  return Buffer.concat([header, ...images]);
}
