// The looks taken of an animation's drafts, as the CLI keeps them: in the look images themselves. A look beside
// others (inspect --beside --out) writes into its PNG what it showed, { name, drafts }: the animation's name and the
// drafts of it looked at so far, this one last, each by its key (draftKey in actions.js). It is a tEXt chunk right
// after the header, so the looks of a folder are read from the first HEAD bytes of each PNG there (looksIn) and
// nothing else is written to keep count; the next look, and the render, count drafts by them (`looks` in
// actions.js). An image written over an earlier one carries what that one said, since it was read first.
// What must stay true: the image stays a PNG any reader opens, with the pixels it had; and a PNG that carries no
// such chunk, or a file that is cut short, damaged or unreadable, says nothing. It is a count, never a reason to
// refuse an image or a look. The MCP server keeps the same count in its store (mcp.js), where it has no folder.
import { readdir, open } from 'node:fs/promises';
import path from 'node:path';
import { chunk, crc32 } from './png.js';

const KEYWORD = 'pixelbolt-look', SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), AFTER_HEADER = 33, HEAD = 4096, FILES = 4096;

// The PNG with what its look showed. One too long to be read back from the head of the file is left out.
export function embedLook(png, look) {
  const text = JSON.stringify({ name: look.name, drafts: look.drafts }).replace(/[^\x20-\x7e]/g, each => `\\u${each.charCodeAt(0).toString(16).padStart(4, '0')}`);
  const note = chunk('tEXt', Buffer.from(`${KEYWORD}\0${text}`, 'latin1'));
  return png.length < AFTER_HEADER || AFTER_HEADER + note.length > HEAD ? png : Buffer.concat([png.subarray(0, AFTER_HEADER), note, png.subarray(AFTER_HEADER)]);
}

// What the head of a PNG says its look showed, or null.
export function lookOf(head) {
  if (!Buffer.isBuffer(head) || head.length < AFTER_HEADER + 12 || !head.subarray(0, 8).equals(SIGNATURE)) return null;
  const length = head.readUInt32BE(AFTER_HEADER), end = AFTER_HEADER + 8 + length;
  if (head.toString('latin1', AFTER_HEADER + 4, AFTER_HEADER + 8) !== 'tEXt' || end + 4 > head.length) return null;
  if (head.toString('latin1', AFTER_HEADER + 8, AFTER_HEADER + 9 + KEYWORD.length) !== `${KEYWORD}\0` || crc32(head.subarray(AFTER_HEADER + 4, end)) !== head.readUInt32BE(end)) return null;
  try {
    const look = JSON.parse(head.toString('latin1', AFTER_HEADER + 9 + KEYWORD.length, end));
    return look !== null && typeof look === 'object' && typeof look.name === 'string' && Array.isArray(look.drafts) && look.drafts.every(key => typeof key === 'string' && /^[a-f0-9]{18}$/.test(key)) ? { name: look.name, drafts: look.drafts } : null;
  } catch { return null; }
}

// Every look the PNGs of these folders carry, 4,096 files a folder at most, in the order of their names.
export async function looksIn(folders) {
  const found = [], head = Buffer.alloc(HEAD);
  for (const folder of new Set(folders.map(each => path.resolve(each)))) {
    const names = (await readdir(folder).catch(() => [])).filter(name => /\.png$/i.test(name)).sort().slice(0, FILES);
    for (const name of names) {
      let handle;
      try {
        handle = await open(path.join(folder, name), 'r');
        const { bytesRead } = await handle.read(head, 0, HEAD, 0), look = lookOf(Buffer.from(head.subarray(0, bytesRead)));
        if (look) found.push(look);
      } catch { /* says nothing */ } finally { await handle?.close().catch(() => {}); }
    }
  }
  return found;
}
