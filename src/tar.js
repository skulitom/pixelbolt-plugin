// Read regular files in a tar archive without copying their contents. The offline viewer uses its stored source
// names. Portable Studio also needs the permission bits, ustar prefixes, GNU long names and pax path records.
export function readTar(tar) {
  const entries = new Map();
  function field(at, length) {
    const end = tar.indexOf(0, at);
    return tar.toString('utf8', at, end < 0 ? at + length : Math.min(end, at + length));
  }
  let longName = null;
  for (let at = 0; at + 512 <= tar.length && tar[at] !== 0;) {
    const size = parseInt(field(at + 124, 12).trim() || '0', 8);
    const type = String.fromCharCode(tar[at + 156] || 48), start = at + 512;
    if (!Number.isFinite(size) || size < 0 || start + size > tar.length) throw new Error('Damaged tar archive');
    if (type === 'L') {
      longName = field(start, size);
    } else if (type === 'x') {
      const record = /(?:^|\n)\d+ path=([^\n]*)\n/.exec(tar.toString('utf8', start, start + size));
      if (record) longName = record[1];
    } else {
      if (type === '0' || type === '7') {
        const prefix = field(at + 257, 5) === 'ustar' && tar[at + 345] ? field(at + 345, 155) + '/' : '';
        const name = longName ?? prefix + field(at, 100);
        const mode = parseInt(field(at + 100, 8).trim(), 8) & 0o777;
        entries.set(name, { size, mode, read: () => tar.subarray(start, start + size) });
      }
      longName = null;
    }
    at = start + Math.ceil(size / 512) * 512;
  }
  return entries;
}
