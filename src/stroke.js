// A stroke is a pose template. One pressure curve drives all branches, with a
// delay and signed gain per station. Solve in occurrence order, resolve parents
// before children, then paint back to front. Lower to cropped ordinary grid parts
// so markers, mirrors, palette edits, exports and scene attachments stay shared.
import { fail, FRAME_AREA, POSE_SIDE, sourceVersion, isObject } from './core.js';
import { fields, integer, number, boolean, point, pair, identifier } from './source-fields.js';
import { sinDeg, paintLine } from './craft.js';
import { TAIL } from './motions.js';
import { restPath } from './spine.js';

const clamp = (x) => Math.min(1, Math.max(0, x));
const ease = (x) => x * x * (3 - 2 * x);
const modulo = (t, n) => ((t % n) + n) % n;
const snap = ([x, y]) => [Math.round(x), Math.round(y)];
function array(a, path, min, max) {
  if (!Array.isArray(a) || a.length < min || a.length > max) fail(path, `expected ${min}–${max} entries`);
  return a;
}

// Monotone cubic segments. A plateau has zero speed at both ends, including
// across a wrap. A held key is a pair of equal values at different occurrences.
function driveOf(keys, count, loop) {
  const K = array(keys, 'poses.stroke.drive', 1, count).map((key, i) => {
    const path = `poses.stroke.drive[${i}]`;
    array(key, path, 2, 2);
    const at = integer(key[0], path + '[0]', 0, count - 1);
    if (i && at <= keys[i - 1][0]) fail(path, 'drive positions must increase');
    return { at, value: number(key[1], path + '[1]', -1, 1) };
  });
  if (K.length === 1) return () => K[0].value;
  if (loop) {
    const before = { ...K.at(-1), at: K.at(-1).at - count },
      after = { ...K[0], at: K[0].at + count };
    K.unshift(before);
    K.push(after);
  }
  const slope = (a, b) => (b.value - a.value) / (b.at - a.at);
  for (let i = 1; i < K.length - 1; i++) {
    const a = slope(K[i - 1], K[i]),
      b = slope(K[i], K[i + 1]);
    K[i].m = a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  }
  K[0].m = loop ? K.at(-2).m : 0;
  K.at(-1).m = loop ? K[1].m : 0;
  return (t) => {
    if (loop) t = modulo(t, count);
    if (t <= K[0].at) return K[0].value;
    if (t >= K.at(-1).at) return K.at(-1).value;
    let lo = 0,
      hi = K.length - 1;
    while (hi > lo + 1) {
      const mid = (lo + hi) >> 1;
      if (K[mid].at <= t) lo = mid;
      else hi = mid;
    }
    const a = K[lo],
      b = K[hi],
      span = b.at - a.at,
      x = (t - a.at) / span;
    return a.value + (b.value - a.value) * ease(x) + span * x * (1 - x) * ((1 - x) * a.m - x * b.m);
  };
}

function readPins(pins, path, count, loop, n) {
  const result = Array.from({ length: n }, () => []);
  array(pins, path, 0, 32).forEach((p, i) => {
    const at = path + '[' + i + ']';
    fields(p, ['joint', 'at', 'angle', 'hold', 'blend'], at);
    const joint = integer(p.joint, at + '.joint', 0, n - 1),
      start = integer(p.at, at + '.at', 0, count - 1);
    const hold = integer(p.hold ?? 1, at + '.hold', 1, count),
      blend = integer(p.blend, at + '.blend', 1, count);
    if (loop ? hold - 1 + blend * 2 > count : start + hold > count)
      fail(at, 'override extends beyond the clip or overlaps its own blend');
    result[joint].push({ start, end: start + hold - 1, blend, angle: number(p.angle, at + '.angle', -180, 180) });
  });
  return result;
}
function direct(value, t, pins, count, loop) {
  for (const { start, end, angle, blend } of pins) {
    const age = loop ? modulo(t - start + blend, count) - blend : t - start;
    const w = clamp(1 - Math.max(-age, age - (end - start)) / blend);
    value += (angle - value) * ease(w);
  }
  return value;
}

// Active strokes have explicit local targets. Unlike passive rig tails there
// is no implied gravity or obstacle. Use the same fixed substep and pass limits.
// Pins operate on the solved angles, so a release blends back to the ongoing
// free solution. Attached branches inherit the resulting parent tip frame.
function animate(b, clock, work) {
  const { count, duration, loop, drive } = clock,
    { swing, delay, pins, follow, path } = b;
  const out = Array.from({ length: count }, () => []);
  for (let j = 0; j < swing.length; j++) {
    const aim = (t) => b.bias[j] + swing[j] * drive(t - delay[j]);
    const write = (i, v) => {
      out[i][j] = direct(v, i, pins[j], count, loop);
    };
    if (!follow || !j || !swing[j]) {
      for (let i = 0; i < count; i++) write(i, aim(i));
      continue;
    }
    const substeps = Math.ceil(duration / TAIL.step),
      dt = duration / (1000 * substeps);
    const reach = j / (swing.length - 1);
    const k = follow.stiffness / (follow.inertia * (1 + follow.falloff * reach));
    const friction = 2 * follow.damping * Math.sqrt(k);
    let angle = aim(0),
      speed = 0,
      settled = false;
    for (let pass = 0; pass < (loop ? TAIL.passes : 1); pass++) {
      work.substeps += count * substeps;
      if (work.substeps > 4000000)
        fail(path + '.follow', 'over four million spring steps, shorten the stroke or use keyed delays');
      const a = angle,
        v = speed;
      for (let i = 0; i < count; i++) {
        write(i, angle);
        for (let s = 0; s < substeps; s++) {
          const target = aim(i + (s + 0.5) / substeps);
          speed += dt * (k * (target - angle) - friction * speed);
          angle += dt * speed;
        }
      }
      if (!loop || (Math.abs(a - angle) < 0.0001 && Math.abs(v - speed) < 0.001)) {
        settled = true;
        break;
      }
    }
    if (!settled)
      fail(
        path + '.follow',
        `${b.name} station ${j} did not settle in ${TAIL.passes} cycles, raise damping or lengthen the clip`
      );
  }
  return out;
}

function prepareBranch(b, i, source, clock, work, names) {
  const path = `poses.stroke.branches[${i}]`;
  fields(b, [
    'name', 'parent', 'spine', 'widths', 'fill', 'paint', 'points',
    'bias', 'swing', 'headings', 'edgeOn', 'delay', 'pins', 'follow'
  ], path);
  const name = identifier(b.name, path + '.name');
  if (b.parent !== undefined) identifier(b.parent, path + '.parent');
  const spine = array(b.spine, path + '.spine', 2, 24).map((p, j) => {
    const v = point(p, `${path}.spine[${j}]`, 512);
    if (j && v.every((x, d) => x === b.spine[j - 1][d])) fail(`${path}.spine[${j}]`, 'coincident consecutive stations');
    return v;
  });
  const n = spine.length,
    rest = restPath(spine);
  work.stations += n;
  if (work.stations > 128) fail(path + '.spine', 'over 128 stations in one stroke');
  function track(key, min, max) {
    return array(b[key], path + '.' + key, n, n).map((v, j) => number(v, `${path}.${key}[${j}]`, min, max));
  }
  const directed = b.headings !== undefined;
  let bias, swing, edgeOn;
  if (directed) {
    if (b.swing !== undefined || b.bias !== undefined) fail(path + '.headings', 'choose headings or bias and swing');
    const aims = array(b.headings, path + '.headings', n, n).map((v, j) => pair(v, `${path}.headings[${j}]`, -360, 360));
    bias = aims.map(([a, z]) => (a + z) / 2);
    swing = aims.map(([a, z]) => (z - a) / 2);
  } else {
    swing = b.swing === undefined ? Array(n).fill(0) : track('swing', -180, 180);
    bias = b.bias === undefined ? Array(n).fill(0) : track('bias', -180, 180);
  }
  if (b.edgeOn !== undefined) {
    if (!directed || b.parent === undefined) fail(path + '.edgeOn', 'expected a child with headings');
    edgeOn = number(b.edgeOn, path + '.edgeOn', -180, 180);
  }
  const delay = b.delay === undefined ? Array(n).fill(0) : track('delay', 0, 256);
  const pins = readPins(b.pins ?? [], path + '.pins', clock.count, clock.loop, n);
  let follow;
  if (b.follow !== undefined) {
    const p = path + '.follow',
      f = b.follow;
    fields(f, ['stiffness', 'damping', 'inertia', 'falloff'], p);
    follow = {
      stiffness: number(f.stiffness ?? 240, p + '.stiffness', 4, 2500),
      damping: number(f.damping ?? 0.75, p + '.damping', 0.05, 2),
      inertia: number(f.inertia ?? 1, p + '.inertia', 0.25, 4),
      falloff: number(f.falloff ?? 1, p + '.falloff', 0, 4)
    };
  }
  function ink(c, p) {
    if (typeof c !== 'string' || c.length !== 1 || c === '.' || c === ' ' || !Object.hasOwn(source.palette, c))
      fail(p, 'expected a one-character palette key');
    return c;
  }
  const widths = b.widths === undefined ? null : track('widths', 1, 128);
  if (widths || b.fill !== undefined) {
    if (!widths) fail(path + '.widths', 'give a width at each station for a filled ribbon');
    ink(b.fill, path + '.fill');
  }
  function bind(p, where) {
    if (++work.vertices > 4096) fail(where, 'over 4096 paint and marker vertices');
    return rest.bind(point(p, where, 512));
  }
  const paint = array(b.paint ?? [], path + '.paint', widths ? 0 : 1, 256).map((item, j) => {
    const p = `${path}.paint[${j}]`;
    fields(item, ['op', 'color', 'points'], p);
    const { op } = item;
    if (!['polygon', 'line', 'pixel'].includes(op)) fail(p + '.op', 'expected polygon, line or pixel');
    const points = array(item.points, p + '.points', op === 'polygon' ? 3 : op === 'line' ? 2 : 1, 128);
    return { op, color: ink(item.color, p + '.color'), points: points.map((q, k) => bind(q, `${p}.points[${k}]`)) };
  });
  // Decide which details belong to the skin once, in rest space. An
  // independent shape outside it must remain able to extend the outline.
  if (source.stableRims && !widths && paint[0].op === 'polygon' && paint.length > 1) {
    const shell = b.paint[0].points;
    const base = paint[0];
    for (let j = 1; j < paint.length; j++)
      paint[j].nested = b.paint[j].points.every(p => enclosed(p, shell));
    base.shell = paint.some(p => p.nested && p.op === 'polygon');
  }
  if (b.points !== undefined && !isObject(b.points)) fail(path + '.points', 'expected named points');
  const markers = Object.entries(b.points ?? {}).map(([key, p]) => {
    const where = path + '.points.' + key;
    identifier(key, where);
    if (names.has(key) || names.size >= 64) fail(where, 'expected up to 64 distinct marker names across all branches');
    names.add(key);
    return [key, bind(p, where)];
  });
  return { name, parent: b.parent, path, spine, swing, bias, directed, edgeOn, delay, pins, follow, widths, fill: b.fill, paint, markers, rest };
}

function orderOf(branches) {
  const order = [],
    seen = new Set();
  function visit(b, stack) {
    if (seen.has(b)) return;
    if (stack.includes(b)) fail(b.path + '.parent', 'branch cycle: ' + [...stack, b].map((s) => s.name).join(' -> '));
    if (b.parent !== undefined) {
      const parent = branches.find((x) => x.name === b.parent);
      if (!parent) fail(b.path + '.parent', `no branch "${b.parent}"`);
      visit(parent, [...stack, b]);
      if (b.spine[0].some((v, d) => v !== parent.spine.at(-1)[d]))
        fail(b.path + '.spine[0]', 'child must start at its parent tip in the rest drawing');
    }
    seen.add(b);
    order.push(b);
  }
  for (const b of branches) visit(b, []);
  return order;
}

// Rest coordinates name pixel centres. Include a point whose pixel
// touches the boundary, even on an oblique edge.
function enclosed([x, y], shell) {
  let inside = false;
  for (let i = 0; i < shell.length; i++) {
    const [a, b] = shell[i], [u, v] = shell[(i + 1) % shell.length];
    const dx = u - a, dy = v - b;
    const t = Math.max(0, Math.min(1, ((x - a) * dx + (y - b) * dy) / (dx * dx + dy * dy || 1)));
    if ((x - a - t * dx) ** 2 + (y - b - t * dy) ** 2 <= 0.5) return true;
    if ((b > y) !== (v > y) && x < a + dx * (y - b) / dy) inside = !inside;
  }
  return inside;
}

// Follow the actual transformed segment. Snapping both vertices first
// changes the slope and can move an entire run across the outline.
function strokeLine([x, y], [u, v], spend, paint) {
  const steep = Math.abs(v - y) > Math.abs(u - x);
  if (steep) { [x, y] = [y, x]; [u, v] = [v, u]; }
  if (x > u) { [x, y, u, v] = [u, v, x, y]; }
  // Endpoints are shared by adjacent segments. Sample every integer
  // station *between* them, so a long diagonal cannot skip a row at a join.
  const first = Math.floor(x) + 1, last = Math.ceil(u) - 1;
  spend(2 + Math.max(0, last - first + 1));
  const plot = (a, b) => {
    if (steep) paint(b, a);
    else paint(a, b);
  };
  plot(Math.round(x), Math.round(y));
  for (let a = first; a <= last; a++) {
    const b = Math.floor(y + (a - x) * (v - y) / (u - x) + 0.5 + 1e-9);
    plot(a, b);
  }
  plot(Math.round(u), Math.round(v));
}

// Resolve a one-cell reversal only on a broad, backed edge of a painted
// skin. Read the same mask for all decisions. Never round off an anchor,
// bridge two separate strips or smooth a line drawn across the surface.
function skinBoundary(mask, width, height, keep, spend) {
  const edits = new Map();
  const steps = [-1, 1, -width, width];
  spend(4 * mask.size);
  for (const i of mask.keys()) {
    const x = i % width, y = Math.floor(i / width);
    if (!x || !y || x === width - 1 || y === height - 1) continue;
    for (const step of steps) {
      if (mask.has(i + step) || !mask.has(i - step)) continue;
      const side = Math.abs(step) === 1 ? width : 1;
      if (!mask.has(i - step - side) || !mask.has(i - step + side)) continue;
      const a = mask.has(i - side), b = mask.has(i + side);
      const c = mask.has(i + step - side), d = mask.has(i + step + side);
      if (!a && !b && !c && !d && !keep.has(i)) edits.set(i, false);
      if (a && b && c && d && x > 1 && x < width - 2 && y > 1 && y < height - 2 &&
          !mask.has(i + 2 * step)) edits.set(i + step, mask.get(i));
    }
  }
  for (const [i, owner] of edits) {
    if (owner) {
      owner.add(i);
      mask.set(i, owner);
    }
    else mask.delete(i);
  }
}

// A profile describes the two physical edges of a strip. In contrast to
// painted polygon vertices those edges are not rows of ink themselves.
// Sample integer centres in [left,right) on the original subpixel curve.
function band(points, spend, paint) {
  const ys = points.map(p => p[1]);
  const first = Math.ceil(Math.min(...ys) - 1e-9), end = Math.ceil(Math.max(...ys) - 1e-9);
  spend((end - first) * points.length);
  for (let y = first; y < end; y++) {
    const cuts = [];
    for (let i = 0; i < points.length; i++) {
      const [x0,y0] = points[i], [x1,y1] = points[(i + 1) % points.length];
      if ((y0 > y + 1e-9) !== (y1 > y + 1e-9))
        cuts.push(x0 + (x1 - x0) * ((y - y0) / (y1 - y0)));
    }
    cuts.sort((a,b) => a - b);
    for (let j = 1; j < cuts.length; j += 2) {
      const lo = Math.ceil(cuts[j - 1] - 1e-9), hi = Math.ceil(cuts[j] - 1e-9);
      spend(hi - lo);
      for (let x = lo; x < hi; x++) paint(x,y);
    }
  }
}

function paintPath(points, closed, spend, draw) {
  if (closed) {
    band(points, spend, draw);
    strokeLine(points.at(-1), points[0], spend, draw);
  }
  for (let i = 1; i < points.length; i++) strokeLine(points[i - 1], points[i], spend, draw);
}

function crosses(points) {
  const side = ([x, y], [u, v], [p, q]) => (u - x) * (q - y) - (v - y) * (p - x);
  for (let i = 0; i < points.length; i++)
    for (let j = i + 2; j < points.length; j++) {
      const a = points[i],
        b = points[(i + 1) % points.length],
        c = points[j],
        d = points[(j + 1) % points.length];
      if (
        Math.max(a[0], b[0]) < Math.min(c[0], d[0]) ||
        Math.max(c[0], d[0]) < Math.min(a[0], b[0]) ||
        Math.max(a[1], b[1]) < Math.min(c[1], d[1]) ||
        Math.max(c[1], d[1]) < Math.min(a[1], b[1])
      )
        continue;
      if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) return true;
    }
  return false;
}

export function expandStroke(input) {
  fields(input, ['format', 'version', 'name', 'width', 'height', 'palette', 'ramps', 'sheet', 'stableRims', 'stableMotion', 'stroke'], 'poses');
  sourceVersion(input, 'poses');
  const { stroke, width, height, palette } = input,
    path = 'poses.stroke';
  integer(width, 'poses.width', 1, POSE_SIDE);
  integer(height, 'poses.height', 1, POSE_SIDE);
  if (!isObject(palette)) fail('poses.palette', 'expected a palette');
  fields(stroke, ['name', 'frames', 'duration', 'loop', 'origin', 'mirror', 'drive', 'branches', 'outline'], path);
  const name = identifier(stroke.name, path + '.name'),
    count = integer(stroke.frames, path + '.frames', 1, 256);
  const duration = integer(stroke.duration, path + '.duration', 1, 60000),
    loop = boolean(stroke.loop ?? true, path + '.loop');
  const origin = point(stroke.origin ?? [0, 0], path + '.origin', 512),
    mirror = boolean(stroke.mirror ?? false, path + '.mirror');
  const outline = stroke.outline;
  if (
    outline !== undefined &&
    (typeof outline !== 'string' || outline.length !== 1 || !Object.hasOwn(palette, outline) || ['.', ' '].includes(outline))
  )
    fail(path + '.outline', 'expected a one-character palette key');
  if (count * width * height > FRAME_AREA) fail(path + '.frames', 'pose frames exceed 4,194,304 pixels');
  const clock = { count, duration, loop, drive: driveOf(stroke.drive, count, loop) };
  const work = { stations: 0, vertices: 0, substeps: 0, pixels: 0, unique: 0, symbolCells: 0 },
    warnings = [],
    names = new Set();
  const branches = array(stroke.branches, path + '.branches', 1, 16).map((b, i) =>
    prepareBranch(b, i, input, clock, work, names)
  );
  if (new Set(branches.map((b) => b.name)).size !== branches.length) fail(path + '.branches', 'duplicate branch name');
  const order = orderOf(branches);
  for (const b of branches) b.keys = animate(b, clock, work);
  const { stroke: unused, ...source } = input;
  const parts = (source.parts = {}),
    poses = (source.poses = []),
    symbols = new Map();
  const warned = new Set();
  for (let f = 0; f < count; f++) {
    const grid = Array(width * height).fill('.'),
      points = {},
      posed = new Map();
    for (const b of order) {
      const parent = posed.get(b.parent);
      // A fan folds along its actual support, including spring lag and pins.
      // At edge-on all blades continue along that tangent. Signed spread
      // reopens them on the same screen sides after the reversal.
      const spread = b.edgeOn === undefined ? 1 : sinDeg(parent.heading - b.edgeOn);
      const keys = spread === 1 ? b.keys[f] : b.keys[f].map((a) => a * spread);
      posed.set(b.name, b.rest.pose(keys, parent?.tip, b.directed ? parent?.heading : parent?.angle, b.directed));
    }
    const skins = new Map(), unions = [], anchors = new Set();
    const pixel = (x, y) => y * width + (mirror ? width - 1 - x : x);
    function painter(b) {
      function warn(reason) {
        const key = b.name + reason;
        if (!warned.has(key)) {
          warned.add(key);
          warnings.push({ path: b.path, message: `${b.name} at frame ${f}: ${reason}` });
        }
      }
      function spend(amount) {
        work.pixels += amount;
        if (work.pixels > 67108864) fail(b.path, `stroke drawing work exceeds 67 million pixels at frame ${f}`);
      }
      function index(x, y) {
        if (x >= 0 && y >= 0 && x < width && y < height) return pixel(x, y);
        warn('drawing clipped to the pose canvas');
        return -1;
      }
      return { warn, spend, index };
    }
    // Joined branches with the same base ink share one contour. Form it
    // before any colour passes, without changing their back-to-front order.
    for (const b of order) {
      const pose = posed.get(b.name);
      for (const [key, v] of b.markers) {
        const [x, y] = snap(pose.move(v));
        points[key] = [mirror ? width - 1 - x : x, y];
        if (x >= 0 && x < width && y >= 0 && y < height) anchors.add(pixel(x, y));
      }
      const base = b.paint[0];
      if (!base?.shell) continue;
      const { spend, index } = painter(b), parent = skins.get(b.parent);
      const union = parent?.color === base.color ? parent.union : new Map();
      const mask = new Set();
      skins.set(b.name, { color: base.color, mask, union });
      if (parent?.union !== union) unions.push({ union, spend });
      paintPath(base.points.map(v => pose.move(v)), true, spend, (x, y) => {
        const i = index(x, y);
        if (i < 0) return;
        if (!union.has(i)) union.set(i, mask);
        mask.add(i);
      });
    }
    for (const { union, spend } of unions) skinBoundary(union, width, height, anchors, spend);
    for (const b of branches) {
      const pose = posed.get(b.name), skin = skins.get(b.name);
      const mask = b.widths ? new Set() : skin?.mask;
      const { warn, spend, index } = painter(b);
      function put(x, y, c, base = false) {
        const i = index(x, y);
        if (i < 0) return;
        if (base) mask.add(i);
        if (!b.widths || mask.has(i)) grid[i] = c;
      }
      if (b.widths) {
        const edge = pose.outline(b.widths);
        if (crosses(edge)) warn('ribbon crosses itself, check bend and width');
        band(edge, spend, (x,y) => put(x, y, b.fill, true));
        // Snap the spine itself too. Rounded cap endpoints can otherwise
        // straddle a different pixel from the marker between them.
        const spine = pose.centers.map(snap);
        for (let j = 1; j < spine.length; j++) {
          const [x, y] = spine[j - 1],
            [u, v] = spine[j];
          spend(1 + Math.max(Math.abs(u - x), Math.abs(v - y)));
          paintLine(x, y, u, v, (x, y) => put(x, y, b.fill, true));
        }
      }
      for (const { op, color, points: bound, shell, nested } of b.paint) {
        if (shell) {
          for (const i of mask) {
            if (!skin.union.has(i)) mask.delete(i);
            else if (skin.union.get(i)) {
              grid[i] = color;
              skin.union.set(i, null); // one ink pass per pixel, in drawing order
            }
          }
          continue;
        }
        const p = bound.map(v => pose.move(v));
        const draw = (x, y) => {
          if (!skin || !nested || mask.has(pixel(x, y))) put(x, y, color);
        };
        if (op === 'pixel') {
          spend(p.length);
          for (const q of p) draw(...snap(q));
        } else paintPath(p, op === 'polygon', spend, draw);
      }
    }
    const rows = grid.slice();
    let left = width,
      top = height,
      right = -1,
      bottom = -1;
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        if (grid[i] === '.') {
          // Outline the finished union on the outside, just like limbs.
          // Always read the original grid so the line never grows into itself.
          if (outline === undefined || !(x && grid[i-1] !== '.' || y && grid[i-width] !== '.' ||
              x+1 < width && grid[i+1] !== '.' || y+1 < height && grid[i+width] !== '.')) continue;
          rows[i] = outline;
        }
        left = Math.min(left, x);
        top = Math.min(top, y);
        right = Math.max(right, x);
        bottom = Math.max(bottom, y);
      }
    if (right < 0) fail(path, `no visible drawing at frame ${f}`);
    const bitmap = [];
    for (let y = top; y <= bottom; y++) bitmap.push(rows.slice(y * width + left, y * width + right + 1).join(''));
    const local = Object.fromEntries(Object.entries(points).map(([k, [x, y]]) => [k, [x - left, y - top]]));
    const id = JSON.stringify([bitmap, local]);
    if (!symbols.has(id)) {
      const key = 'cel' + work.unique++;
      work.symbolCells += bitmap.length * bitmap[0].length;
      parts[key] = { rows: bitmap, points: local };
      symbols.set(id, key);
    }
    const anchor = mirror ? [width - 1 - origin[0], origin[1]] : origin;
    poses.push({
      name: 'stroke' + f,
      duration,
      origin: anchor,
      parts: [{ name: 'skin', part: symbols.get(id), at: [left - anchor[0], top - anchor[1]] }],
      markers: [...names].map((name) => ({ name, part: 'skin', point: name }))
    });
  }
  source.animations = { [name]: { frames: poses.map((p) => p.name), loop } };
  return { source, work, warnings };
}
