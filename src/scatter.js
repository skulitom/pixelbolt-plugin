// Select decorations in logical cells before camera, isometric projection,
// elevation or sorting. Test every eligible competitor, even a losing one.
// A crop reads its border from the original map and writes only its interior.
import { fail, isObject } from './core.js';
import { fields, integer, number, point, identifier } from './source-fields.js';
import { hash } from './craft.js';

const path = 'scene.scatter';
const blank = c => c === '.' || c === ' ';

function rectangle(value, where, w, h) {
  if (!Array.isArray(value) || value.length !== 4) fail(where, 'expected [x,y,width,height] in map cells');
  const x = integer(value[0], where + '[0]', 0, w - 1), y = integer(value[1], where + '[1]', 0, h - 1);
  return [x, y, integer(value[2], where + '[2]', 1, w - x), integer(value[3], where + '[3]', 1, h - y)];
}

function keys(value, where, maps) {
  if (typeof value !== 'string' || !value.length || value.length > 64) fail(where, 'expected 1–64 legend keys');
  for (const c of value) if (c.length !== 1 || blank(c) || maps.some(m => !Object.hasOwn(m.legend, c)))
    fail(where, `unknown map key "${c}"`);
  return value;
}

// Ties favor the top row, then the left cell. Exposed to exercise collisions
// without substituting a different random sequence in the placement pass.
export function outranks(rank, other, dx, dy) {
  return other > rank || (other === rank && (dy < 0 || (!dy && dx < 0)));
}

export function planScatter(scene, rule, report) {
  fields(rule, ['ground','layers','allow','variants','seed','radius','density','origin','region','protect','footprint'], path);
  const get = name => {
    identifier(name, path);
    const list = scene.instances.filter(p => p?.name === name);
    const m = list[0]?.tilemap;
    if (typeof name !== 'string' || !name || list.length !== 1 || !isObject(m) || !isObject(m.legend))
      fail(path, `expected a unique tilemap named "${name}"`);
    if (!Array.isArray(m.rows) || !m.rows.length || m.rows.length > 256 || typeof m.rows[0] !== 'string' ||
        !m.rows[0].length || m.rows[0].length > 256 || m.rows.some(row => typeof row !== 'string' || row.length !== m.rows[0].length))
      fail(path, `${name} needs 1–256 uniform rows of 1–256 cells`);
    return m;
  };
  const ground = get(rule.ground), { layers } = rule;
  if (!Array.isArray(layers) || !layers.length || layers.length > 8 || new Set(layers).size !== layers.length || layers.includes(rule.ground))
    fail(path + '.layers', 'choose 1–8 different decoration tilemaps, separate from the ground');
  const targets = layers.map(get), w = ground.rows[0].length, h = ground.rows.length;
  if (targets.some(m => m.rows.length !== h || m.rows[0].length !== w || (m.layout ?? 'square') !== (ground.layout ?? 'square')))
    fail(path + '.layers', 'decoration rows, columns and layout must match the ground');
  const allow = keys(rule.allow, path + '.allow', [ground]), variants = keys(rule.variants, path + '.variants', targets);
  const seed = integer(rule.seed, path + '.seed', 0, 2147483647);
  const radius = number(rule.radius, path + '.radius', 0, 32);
  const [ox, oy] = point(rule.origin ?? [0, 0], path + '.origin', 1000000000);
  const [left, top, width, height] = rectangle(rule.region ?? [0, 0, w, h], path + '.region', w, h);
  const [keep, total] = point(rule.density ?? [1, 1], path + '.density', 65536);
  if (total < 1 || keep < 0 || keep > total) fail(path + '.density', 'expected [kept, total] with 0 ≤ kept ≤ total and total positive');
  const footprint = rule.footprint ?? [0, 0, 0, 0];
  if (!Array.isArray(footprint) || footprint.length !== 4) fail(path + '.footprint', 'expected extra cells [left,top,right,bottom]');
  const [l, t, r, b] = footprint.map((n, i) => integer(n, `${path}.footprint[${i}]`, 0, 32));
  const rx = Math.max(Math.floor(radius), l + r), ry = Math.max(Math.floor(radius), t + b);
  const x0 = Math.max(0, left - rx), y0 = Math.max(0, top - ry);
  const x1 = Math.min(w, left + width + rx), y1 = Math.min(h, top + height + ry);
  const work = (x1 - x0) * (y1 - y0) * (1 + l + r) * (1 + t + b) * (targets.length + 1) +
    width * height * (2 * rx + 1) * (2 * ry + 1);
  if (work > 16777216) fail(path, 'over 16,777,216 cell checks, use a smaller region, radius or footprint');
  const protect = rule.protect ?? [];
  if (!Array.isArray(protect) || protect.length > 256) fail(path + '.protect', 'expected up to 256 protected rectangles');
  const blocked = new Uint8Array(w * h);
  for (const [i, rect] of protect.entries()) {
    const [x, y, a, d] = rectangle(rect, `${path}.protect[${i}]`, w, h);
    for (let j = y; j < y + d; j++) blocked.fill(1, j * w + x, j * w + x + a);
  }
  for (const p of scene.instances) if (p?.on === rule.ground && Array.isArray(p.cell) && p.cell.every(Number.isFinite)) {
    const [x, y] = p.cell.map(Math.floor);
    if (x >= 0 && y >= 0 && x < w && y < h) blocked[y * w + x] = 1;
  }
  function eligible(x, y) {
    if (x < l || y < t || x + r >= w || y + b >= h) return false;
    for (let j = y - t; j <= y + b; j++) for (let i = x - l; i <= x + r; i++)
      if (blocked[j * w + i] || !allow.includes(ground.rows[j][i]) || targets.some(m => !blank(m.rows[j][i]))) return false;
    return true;
  }
  const inside = (x, y) => x >= left && x < left + width && y >= top && y < top + height;
  const rank = new Map(), picks = [];
  let available = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (eligible(x, y)) {
    if (inside(x, y)) available++;
    // Independent salts for density, competition and appearance.
    if (hash(seed, x + ox, y + oy, 1) % total >= total - keep)
      rank.set(y * w + x, hash(seed, x + ox, y + oy, 2));
  }
  function wins(x, y, p) {
    for (let j = Math.max(y0, y - ry); j <= Math.min(y1 - 1, y + ry); j++)
      for (let i = Math.max(x0, x - rx); i <= Math.min(x1 - 1, x + rx); i++) {
        const dx = i - x, dy = j - y;
        if (dx * dx + dy * dy > radius * radius && (Math.abs(dx) > l + r || Math.abs(dy) > t + b)) continue;
        if (outranks(p, rank.get(j * w + i), dx, dy)) return false;
      }
    return true;
  }
  for (const [index, p] of rank) {
    const x = index % w, y = Math.floor(index / w);
    if (inside(x, y) && wins(x, y, p)) {
      if (picks.length === 4096) fail(path, 'more than 4096 generated cells');
      picks.push({ x, y, key: variants[hash(seed, x + ox, y + oy, 3) % variants.length] });
    }
  }
  const instances = scene.instances.map(instance => {
    if (!layers.includes(instance?.name)) return instance;
    const rows = instance.tilemap.rows.map(row => row.split(''));
    for (const { x, y, key } of picks) rows[y][x] = key;
    return { ...instance, tilemap: { ...instance.tilemap, rows: rows.map(row => row.join('')) } };
  });
  report.scatter = { available, work, picks };
  return { ...scene, instances };
}
