// Colour reduction for a packed GIF only. Never paint on the game frames. Count what GIF can display, keeping
// frames that already fit and protecting colours repeated across frames. Leave an index for transparent clears
// when choosing a new palette. The ordinary GIF exporters remain exact.
import { colorDistanceSquared, ditherThreshold, nearestColor, pixelId } from './craft.js';
import { asGIFShows } from './gif.js';

const LIMIT = 255, MAX_COLORS = 65536;
const rgb = key => [key >> 16, key >> 8 & 255, key & 255];
const mean = ({ r, g, b, n }) => [Math.round(r / n), Math.round(g / n), Math.round(b / n)];
function add(group, [r, g, b], n) {
  group.r += r * n; group.g += g * n; group.b += b * n; group.n += n;
}

// Start with the most frequent colour or those held fixed. Fill the remaining slots with the worst represented
// colour, weighted by the square root of its frequency so a small bright highlight can still earn its own slot.
// Sort first so all ties (even with a reversed animation) have the same answer.
function palette(counts, fixed = [], bins) {
  const points = [...counts].map(([key, n]) => ({
    key, n, color: bins ? mean(bins.get(key)) : rgb(key), distance: Infinity, weight: Math.sqrt(n)
  })).sort((a, b) => b.n - a.n || a.key - b.key);
  const groups = [];
  let next = points[0].color;
  while (groups.length < Math.min(LIMIT, points.length)) {
    const color = groups.length < fixed.length ? rgb(fixed[groups.length]) : next;
    const group = { color, r: 0, g: 0, b: 0, n: 0 };
    groups.push(group);
    let worst = 0;
    for (const p of points) {
      const distance = colorDistanceSquared(p.color, color);
      if (distance < p.distance) { p.distance = distance; p.near = group; }
      const error = p.distance * p.weight;
      if (error > worst) { worst = error; next = p.color; }
    }
  }
  // One refinement. Keep a flat patch its own colour when it accounts for at least half of the group.
  for (const p of points) {
    add(p.near, p.color, p.n);
    p.near.most ??= p;
  }
  const table = groups.map((g, i) => i < fixed.length ? g.color : g.most.n * 2 >= g.n ? g.most.color : mean(g));
  return new Map(points.map(p => [p.key, nearestColor(p.color, table)]));
}

// A single palette is also the fallback for long clips. Count their rich frames together, grouping by the
// top five bits of each channel only if even that exceeds the budget. Use each bin's actual average.
function pooled(rich, mask = 0xffffff) {
  const counts = new Map(), bins = mask === 0xffffff ? null : new Map();
  for (const { data } of rich) for (let i = 0; i < data.length; i += 4) if (data[i + 3] >= 128) {
    const key = pixelId(data, i) >>> 8, bin = key & mask;
    counts.set(bin, (counts.get(bin) ?? 0) + 1);
    if (counts.size > MAX_COLORS) return pooled(rich, 0xf8f8f8);
    if (bins) {
      if (!bins.has(bin)) bins.set(bin, { r: 0, g: 0, b: 0, n: 0 });
      add(bins.get(bin), rgb(key), 1);
    }
  }
  return { table: palette(counts, [], bins), mask };
}

function error(rich, common) {
  let sum = 0;
  for (const { counts, table } of rich) for (const [key, n] of counts) {
    sum += n * colorDistanceSquared(rgb(key), (common ?? table).get(key));
  }
  return sum;
}

// If holding repeated colours would crowd out new ones, also try a single palette for the rich frames.
// Keep it only when the total error falls. Both ways a given colour always looks the same between rich frames.
function choose(rich, shared) {
  let tight = false;
  for (const frame of rich) {
    const fixed = [...frame.counts.keys()].filter(key => shared.has(key)).sort((a, b) => a - b);
    if (fixed.length >= LIMIT) return pooled(rich);
    if (fixed.length && LIMIT - fixed.length < frame.counts.size - LIMIT) tight = true;
    frame.table = palette(frame.counts, fixed);
  }
  if (tight) {
    const common = pooled(rich);
    if (error(rich, common.table) < error(rich)) return common;
  }
  return {};
}

// Packed frames occur once each. Without a background or dither, keep partial alpha for the encoder's report.
// The dither stays on the native grid, fixed in space so a stationary patch never sparkles between frames.
export function packGIFColors(project, sequence, background, dither = false) {
  const frames = [...project.frames], rich = [], seen = new Set(), shared = new Set();
  const threshold = dither && ditherThreshold('bayer4');
  let entries = 0, dithered = 0;
  for (const index of sequence.frames) {
    const frame = frames[index];
    let data = background ? asGIFShows(frame.data, background) : frame.data;
    if (threshold) for (let i = 3, p = 0; i < data.length; i += 4, p++) {
      const alpha = data[i];
      if (!alpha || alpha === 255) continue;
      if (data === frame.data) data = Uint8ClampedArray.from(data);
      data[i] = alpha / 255 > threshold(p % project.width, Math.floor(p / project.width)) ? 255 : 0;
      dithered++;
    }
    const counts = new Map();
    let transparent = false;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 128) { transparent = true; continue; }
      const key = pixelId(data, i) >>> 8;
      counts.set(key, (counts.get(key) ?? 0) + 1);
      if (counts.size > 256 && entries + counts.size > MAX_COLORS) break;
    }
    entries += counts.size;
    if (entries <= MAX_COLORS) for (const key of counts.keys()) {
      if (seen.has(key)) shared.add(key);
      seen.add(key);
    }
    if (counts.size + Number(transparent) > 256) {
      if (data === frame.data) data = Uint8ClampedArray.from(data);
      rich.push({ data, counts });
    }
    if (data !== frame.data) frames[index] = { ...frame, data };
  }
  const { table, mask = 0xffffff } = entries > MAX_COLORS ? pooled(rich) : choose(rich, shared);
  for (const { data, table: local } of rich) {
    const colors = table ?? local;
    for (let i = 0; i < data.length; i += 4) if (data[i + 3] >= 128) data.set(colors.get(pixelId(data, i) >>> 8 & mask), i);
  }
  return { project: { ...project, frames }, reduced: rich.length, dithered };
}
