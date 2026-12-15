// Resolve named layer constraints and review flattened layer buffers before they are reused.
// Keep source indices for errors. Capture only dirty rectangles, never a canvas per layer.
// All counts describe the original composite. Studio temporarily hides paint without editing it.
export function layerOrder(layers, rules, path, fail) {
  const indices = layers.map((_, i) => i);
  if (!rules) return indices;
  const named = new Map(), before = indices.map(() => new Set());
  for (const i of indices) {
    const key = layers[i]?.name;
    if (!rules.names.has(key)) continue;
    if (named.has(key)) fail(`${path}[${i}].name`, `ambiguous depth reference "${key}" in this frame`);
    named.set(key, i);
  }
  for (const [key, i] of named) {
    const rule = rules.byName.get(key);
    for (const back of rule?.inFrontOf ?? []) if (named.has(back)) before[i].add(named.get(back));
    for (const front of rule?.behind ?? []) if (named.has(front)) before[named.get(front)].add(i);
  }
  // Pull prerequisites just before their first dependent, preserving the order of unconstrained layers.
  const order = [], state = new Uint8Array(indices.length);
  function visit(i) {
    if (state[i] === 2) return;
    if (state[i]) fail(path, `depth cycle involving "${layers[i].name}"`);
    state[i] = 1;
    for (const j of before[i]) visit(j);
    order.push(i); state[i] = 2;
  }
  indices.forEach(visit);
  return order;
}

export function depthFrame(width, height, frame, data, detailed) {
  const base = frame.ops?.length ? 'frame.ops' : frame.from ? `from ${frame.from}` : 'background';
  return { width, height, base, layers: [], corrections: new Map(), ...(detailed && { under: data.slice() }) };
}

function local(layer, x, y) {
  x -= layer.x; y -= layer.y;
  return x < 0 || y < 0 || x >= layer.w || y >= layer.h ? -1 : y * layer.w + x;
}

// Each protectFrom pair cuts a hole only where the protected layer already painted opaque pixels.
// Mask the scratch alpha before the renderer updates pixels, owner, cell size and blend provenance.
export function captureLayer(frame, source, index, pixels, bounds, dx, dy, clipped, rules) {
  const { width, height, layers } = frame, [left, top, right, bottom] = bounds;
  const key = source.name ?? `layers[${index}]`, opacity = source.opacity ?? 1;
  const enabled = source.visible !== false && opacity > 0;
  const w = enabled ? Math.max(0, right - left + 1) : 0, h = enabled ? Math.max(0, bottom - top + 1) : 0;
  const data = new Uint8ClampedArray(w * h * 4);
  const layer = { name: key, index, order: layers.length + 1, enabled, opacity, x: left + dx, y: top + dy,
    w, h, data, localClip: enabled ? clipped : 0, canvasClip: 0, covered: 0, visible: 0, masked: 0, blockers: [] };
  const protectors = rules?.protectedBy.get(key);
  // Only the nearest opaque surface can protect this position. A hidden tail must not
  // punch a hole in a cloud over an intervening flipper.
  if (rules?.protectedBy.size && !frame.surface) frame.surface = new Uint8Array(width * height);
  for (let y = 0; y < h; y++) {
    const start = ((y + top) * width + left) * 4;
    data.set(pixels.subarray(start, start + w * 4), y * w * 4);
    for (let x = 0; x < w; x++) {
      const i = y * w + x, tx = x + layer.x, ty = y + layer.y;
      if (!data[i * 4 + 3]) continue;
      if (tx < 0 || tx >= width || ty < 0 || ty >= height) { layer.canvasClip++; continue; }
      if (!frame.surface) continue;
      const k = ty * width + tx, back = frame.surface[k];
      if (back && protectors?.has(layers[back - 1].name)) {
        (layer.mask ??= new Uint8Array(w * h))[i] = back;
        layer.masked++;
        pixels[start + x * 4 + 3] = 0;
      } else if (opacity === 1 && data[i * 4 + 3] === 255) frame.surface[k] = layer.order;
    }
  }
  layer.clipped = layer.localClip + layer.canvasClip;
  layers.push(layer);
}

function eachPixel(frame, layer, visit) {
  const x0 = Math.max(0, -layer.x), x1 = Math.min(layer.w, frame.width - layer.x);
  const y0 = Math.max(0, -layer.y), y1 = Math.min(layer.h, frame.height - layer.y);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const i = y * layer.w + x;
    if (layer.data[i * 4 + 3]) visit(i, (layer.y + y) * frame.width + layer.x + x);
  }
}

// Front to back. Translucent paint mixes with what is below, so it never counts as a solid blocker.
// A final canvas replacement (including an erase) supersedes every underlying sample.
export function measureDepth(frame, rules, frameName, issues) {
  const { width, height, layers, corrections } = frame;
  const top = frame.surface?.fill(0) ?? new Uint8Array(width * height);
  delete frame.surface;
  for (const k of corrections.keys()) top[k] = 255;
  for (let l = layers.length - 1; l >= 0; l--) {
    const layer = layers[l], by = new Map();
    let nearest = Infinity;
    eachPixel(frame, layer, (i, k) => {
      if (layer.mask?.[i]) return;
      if (top[k]) {
        const id = top[k], blocker = id === 255 ? 'frame.pixels' : layers[id - 1].name;
        if (!by.has(id)) by.set(id, { name: blocker, order: id, pixels: 0, at: [k % width, Math.floor(k / width)] });
        by.get(id).pixels++; layer.covered++;
      } else {
        layer.visible++;
        if (frame.under) {
          const x = k % width, y = Math.floor(k / width);
          const distance = Math.abs(2 * (x - layer.x) - layer.w + 1) + Math.abs(2 * (y - layer.y) - layer.h + 1);
          if (distance < nearest) { nearest = distance; layer.sample = [x,y]; }
        }
        if (layer.opacity === 1 && layer.data[i * 4 + 3] === 255) top[k] = layer.order;
      }
    });
    layer.blockers = [...by.values()].sort((a,b) => b.pixels - a.pixels);
  }
  if (frame.under) frame.top = top;
  if (!rules) return;
  for (const [name, rule] of rules.byName) {
    if (!rule.requireVisible) continue;
    const layer = layers.find(l => l.name === name), issue = { frame: frameName, layer: name };
    if (!layer) issue.missing = true;
    else if (!layer.enabled) issue.disabled = true;
    else {
      if (layer.clipped) issue.clipped = { local: layer.localClip, canvas: layer.canvasClip };
      if (layer.masked) issue.masked = layer.masked;
      const blockers = layer.blockers.filter(b => !rule.allowCoverBy?.includes(b.name));
      if (blockers.length) issue.covered = blockers.map(({ name, pixels, at }) => ({ by: name, pixels, at }));
      if (!layer.visible && !layer.covered && !layer.clipped && !layer.masked) issue.empty = true;
    }
    if (Object.keys(issue).length > 2) issues.push(issue);
  }
}

export function visibilityWarning(issues) {
  const first = issues.find(item => item.covered) ?? issues[0], reasons = [];
  for (const key of ['missing', 'disabled', 'empty']) if (first[key]) reasons.push(key);
  if (first.covered) {
    const { by, pixels, at } = first.covered[0];
    reasons.push(`"${by}" covers ${pixels} px at [${at}]`);
  }
  if (first.clipped?.local) reasons.push(`${first.clipped.local} samples clipped before translation`);
  if (first.clipped?.canvas) reasons.push(`${first.clipped.canvas} px clipped after translation`);
  if (first.masked) reasons.push(`${first.masked} px masked`);
  return `Visibility of "${first.layer}" in "${first.frame}" — ${reasons.join(', ')}${issues.length > 1 ? ` and ${issues.length - 1} more layer/frame warnings` : ''}.`;
}

// A complete hit list for the original render, even under a fully opaque top layer.
export function depthPixel(frame, x, y) {
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= frame.width || y >= frame.height) return [];
  const k = y * frame.width + x, stack = [];
  let blocked = false;
  if (frame.corrections.has(k)) {
    const rgba = frame.corrections.get(k);
    stack.push({ name: 'frame.pixels', rgba, state: rgba[3] ? 'replacement' : 'erase' });
    blocked = true;
  }
  function add(layer, rgba, guard) {
    const alpha = rgba[3] / 255 * layer.opacity;
    const state = guard ? 'masked' : blocked ? 'covered' : alpha === 1 ? 'visible' : 'translucent';
    stack.push({ name: layer.name, order: layer.order, rgba, alpha, state, ...(guard && { protectedBy: frame.layers[guard - 1].name }) });
    if (!guard && alpha === 1) blocked = true;
  }
  for (let n = frame.layers.length - 1; n >= 0; n--) {
    const layer = frame.layers[n], i = local(layer, x, y);
    if (i >= 0 && layer.data[i * 4 + 3]) add(layer, Array.from(layer.data.subarray(i*4, i*4+4)), layer.mask?.[i]);
  }
  if (frame.under[k*4+3]) add({ name: frame.base, order: 0, opacity: 1 }, Array.from(frame.under.subarray(k*4,k*4+4)));
  return stack;
}

// Visibility switches are post-mask. Solo shows the source paint before masking or final corrections.
export function showDepth(frame, { hidden = [], solo, highlight, blocker } = {}, blend) {
  const { width, height, layers } = frame, muted = new Set(hidden);
  const data = solo === undefined && !muted.has(0) ? frame.under.slice() : new Uint8ClampedArray(width * height * 4);
  for (const layer of layers) {
    if (solo === undefined ? muted.has(layer.order) : layer.order !== solo) continue;
    eachPixel(frame, layer, (i, k) => {
      if (solo === undefined && layer.mask?.[i]) return;
      blend(data, k * 4, layer.data.subarray(i*4, i*4+4), layer.opacity);
    });
  }
  if (solo === undefined && !muted.has('frame.pixels')) for (const [k, rgba] of frame.corrections) data.set(rgba, k*4);
  const target = layers[highlight - 1];
  if (target) eachPixel(frame, target, (i, k) => {
    const id = frame.top[k];
    if (id > highlight && !target.mask?.[i] && (!blocker || (Array.isArray(blocker) ? blocker.includes(id) : id === blocker))) data.set([255,106,66,255], k*4);
  });
  return data;
}
