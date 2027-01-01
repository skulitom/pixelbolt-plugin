// Group equal-size native frames for render checks and drawing scripts. The first index
// requested for a picture identifies it within this pass. Ignore colours under zero alpha.
// Use the hash only as a filter. Two matching hashes never suffice to call frames equal.
export function frameKind(frames) {
  const kinds = new Map(), buckets = new Map();
  const equal = (a, b) => {
    for (let i = 0; i < a.length; i += 4) {
      if (!a[i + 3] && !b[i + 3]) continue;
      if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2] || a[i + 3] !== b[i + 3]) return false;
    }
    return true;
  };
  return index => {
    if (kinds.has(index)) return kinds.get(index);
    const { data } = frames[index];
    let hash = 0x811c9dc5;
    for (let i = 0; i < data.length; i += 4) hash = Math.imul(hash ^ (data[i + 3] && (data[i] | data[i + 1] << 8 | data[i + 2] << 16 | data[i + 3] << 24)), 16777619);
    const bucket = buckets.get(hash) ?? [], match = bucket.find(other => equal(frames[other].data, data)) ?? index;
    if (match === index) buckets.set(hash, [...bucket, index]);
    kinds.set(index, match);
    return match;
  };
}
