// Measure an ordered chain of named points at actual exposure starts. A reference
// removes translation only. Missing data breaks a trail. Findings are invitations
// to look at a pair of frames, never a quality score. Compare both sides of
// each joint at the same occurrence. No file or player state.
import { fail } from './core.js';
import { cosDeg } from './craft.js';
import { angleDelta } from './pose-geometry.js';

const round = (x) => Math.round(x * 100) / 100;
const length = (x, y) => Math.sqrt(x * x + y * y);
const subtract = (a, b) => (a && b ? [a[0] - b[0], a[1] - b[1]] : null);
function bend(a, b, c) {
  if (!a || !b || !c) return null;
  const [x, y] = subtract(b, a),
    [u, v] = subtract(c, b),
    scale = length(x, y) * length(u, v);
  if (!scale) return null;
  const dot = (x * u + y * v) / scale;
  let lo = 0,
    hi = 180;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (cosDeg(mid) > dot) lo = mid;
    else hi = mid;
  }
  return (x * v - y * u < 0 ? -1 : 1) * (dot > cosDeg(lo + 0.5) ? lo : hi);
}

function extent(samples, get) {
  let min = Infinity,
    max = -Infinity,
    minAt,
    maxAt;
  for (const sample of samples) {
    const v = get(sample);
    if (v == null) continue;
    if (v < min) {
      min = v;
      minAt = sample.ms;
    }
    if (v > max) {
      max = v;
      maxAt = sample.ms;
    }
  }
  return min === Infinity ? null : { range: max - min, min, minAt, max, maxAt };
}

// First frame at the extremum, even when it is held for several exposures.
// Compare like turns only. Do not join across gaps or the ends of a one-shot.
function turns(samples, key, loop) {
  const result = [],
    n = samples.length;
  for (let i = 0; i < n; i++) {
    const y = samples[i].points[key]?.[1];
    if (y == null || (!loop && !i)) continue;
    const prev = samples[(i + n - 1) % n].points[key]?.[1];
    if (prev == null || prev === y) continue;
    for (let j = i + 1; j < (loop ? i + n : n); j++) {
      const next = samples[j % n].points[key]?.[1];
      if (next == null) break;
      if (next === y) continue;
      if ((prev - y) * (next - y) > 0) result.push({ at: samples[i].ms, sign: prev < y ? 1 : -1 });
      break;
    }
  }
  return result;
}

// Turns arrive in time order. Scan the preceding trace once per sign, with
// one neighbour from each side of the wrap. Equal distances favour a lead.
function turnLags(previous, current, duration, loop) {
  const result = [];
  for (const sign of [-1, 1]) {
    const times = previous.filter((p) => p.sign === sign).map((p) => p.at);
    if (!times.length) continue;
    if (loop) {
      times.push(times[0] + duration);
      times.unshift(times.at(-2) - duration);
    }
    let i = 0;
    for (const t of current)
      if (t.sign === sign) {
        while (i + 1 < times.length && Math.abs(t.at - times[i + 1]) <= Math.abs(t.at - times[i])) i++;
        result.push(t.at - times[i]);
      }
  }
  return result;
}

function maskStats(frame, width, height) {
  let area = 0,
    edge = false;
  for (let i = 0; i < width * height; i++)
    if (frame.data[4 * i + 3]) {
      area++;
      if (i < width || i >= width * (height - 1) || i % width === 0 || i % width === width - 1) edge = true;
    }
  return { area, edge };
}

export function measureTrail(project, animation, chain, relative, mask) {
  if (
    !Array.isArray(chain) ||
    !chain.length ||
    chain.length > 16 ||
    new Set(chain).size !== chain.length ||
    chain.some((key) => typeof key !== 'string' || !key)
  )
    fail('chain', 'expected 1–16 distinct point names in order');
  if (relative !== undefined && (typeof relative !== 'string' || !relative)) fail('relative', 'expected a reference point name');
  if (!Object.hasOwn(project.animations, animation)) fail('animation', 'expected an animation name');
  const { frames, loop } = project.animations[animation],
    { width, height } = project;
  const found = new Set(),
    masks = new Map();
  let duration = 0;
  const samples = frames.map((index, position) => {
    const frame = project.frames[index],
      points = Object.create(null);
    const read = (k) => {
      if (!frame.points || !Object.hasOwn(frame.points, k)) return null;
      found.add(k);
      return frame.points[k];
    };
    const origin = relative === undefined ? [0, 0] : read(relative);
    const row = { position, index, ms: duration, hold: frame.duration, origin, points };
    duration += frame.duration;
    if (mask && !masks.has(index)) masks.set(index, maskStats(mask.frames[index], width, height));
    if (mask) Object.assign(row, masks.get(index));
    for (const k of chain) points[k] = subtract(read(k), origin);
    return row;
  });
  for (const k of [...chain, ...(relative === undefined ? [] : [relative])])
    if (!found.has(k)) fail(k === relative ? 'relative' : 'chain', `no point "${k}" in animation "${animation}"`);
  const transitions = samples.slice(0, loop ? samples.length : -1).map((s, i) => [s, samples[(i + 1) % samples.length]]);
  const findings = [],
    joints = [];
  const note = (reason, point, a, b, details) =>
    findings.push({
      reason,
      point,
      from: a.position,
      to: b.position,
      ms: b.ms,
      ...(b.position === 0 && { seam: true }),
      ...details
    });
  let previous;
  const traces = chain.map((name, k) => {
    const axis = (d) => extent(samples, (s) => s.points[name]?.[d]);
    const x = axis(0),
      y = axis(1);
    const turnsHere = turns(samples, name, loop);
    const delays =
      previous && samples.every((s) => s.points[name] && s.points[chain[k - 1]])
        ? turnLags(previous, turnsHere, duration, loop)
        : [];
    previous = turnsHere;
    const speeds = [];
    for (const [a, b] of transitions) {
      const delta = subtract(b.points[name], a.points[name]);
      if (delta) speeds.push({ a, b, speed: (length(...delta) * 1000) / a.hold });
    }
    speeds.sort((a, b) => b.speed - a.speed || a.b.position - b.b.position);
    const fastest = speeds[0],
      typical = speeds[Math.floor(speeds.length / 2)]?.speed;
    for (const step of new Set([fastest, speeds.find((s) => s.b.position === 0)])) {
      if (step && step.speed > 3 * typical && step.speed * step.a.hold >= 3000)
        note(step.b.position === 0 ? 'seam jump' : 'fast step', name, step.a, step.b, { pxPerSecond: round(step.speed) });
    }
    if (k && k + 1 < chain.length) {
      let range = 0,
        base = null,
        angle = 0,
        valid = 0,
        pair;
      const at = (s) => bend(s.points[chain[k - 1]], s.points[name], s.points[chain[k + 1]]);
      const continuationY = { up: 0, down: 0 };
      for (const s of samples) {
        const q = at(s);
        if (q == null) continue;
        // Separate signed ranges can both cross zero on different beats.
        const y = s.points[name][1],
          before = s.points[chain[k - 1]][1],
          after = s.points[chain[k + 1]][1];
        if (before < y && y < after) continuationY.down++;
        if (before > y && y > after) continuationY.up++;
        if (base === null) base = q;
        valid++;
        range = Math.max(range, Math.abs(angleDelta(base, q)));
      }
      for (const [a, b] of transitions) {
        const u = at(a),
          v = at(b);
        if (u != null && v != null && Math.abs(angleDelta(u, v)) > angle) {
          angle = Math.abs(angleDelta(u, v));
          pair = [a, b];
        }
      }
      if (valid)
        joints.push({
          name,
          valid,
          continuationY,
          excursion: range,
          maxChange: angle,
          ...(pair && { from: pair[0].position, to: pair[1].position })
        });
    }
    // A long sweep can stay permanently on one side of its joint. Expose
    // signed offsets as well as total travel so that failure stays visible.
    const deltaY = k ? extent(samples, (s) => subtract(s.points[name], s.points[chain[k - 1]])?.[1]) : null;
    return {
      name,
      x,
      y,
      gaps: samples.filter((s) => !s.points[name]).length,
      ...(deltaY && {
        fromPreviousY: {
          min: deltaY.min,
          max: deltaY.max,
          minAt: deltaY.minAt,
          maxAt: deltaY.maxAt,
          crosses: deltaY.min < 0 && deltaY.max > 0
        }
      }),
      ...(fastest && { peak: { pxPerSecond: round(fastest.speed), from: fastest.a.position, to: fastest.b.position } }),
      ...(turnsHere.length && { turns: turnsHere.length, firstTurnMs: turnsHere[0].at }),
      ...(delays.length && { turnLagMs: delays.sort((a, b) => a - b)[Math.floor(delays.length / 2)] })
    };
  });
  const peak = joints.slice().sort((a, b) => b.excursion - a.excursion)[0];
  if (
    peak &&
    peak.maxChange &&
    peak.excursion >= 25 &&
    peak.excursion > 0.7 * joints.reduce((s, j) => s + j.excursion, 0) &&
    joints.length > 1
  )
    note('concentrated bend', peak.name, samples[peak.from], samples[peak.to], { degrees: peak.maxChange });
  if (peak && peak.excursion <= 8 && traces.some((p) => p.x?.range > 5 || p.y?.range > 5) && transitions.length) {
    const { from, to } = traces.at(-1).peak ?? { from: 0, to: 1 };
    if (samples[to]) note('little internal bend', peak.name, samples[from], samples[to], { degrees: peak.excursion });
  }
  if (mask) {
    const changed = transitions
      .filter(([a, b]) => Math.abs(b.area - a.area) > 0.25 * Math.max(a.area, b.area))
      .sort(([a, b], [c, d]) => Math.abs(d.area - c.area) - Math.abs(b.area - a.area))[0];
    if (changed) note('area change', 'mask', ...changed, { areas: changed.map((s) => s.area) });
    for (const name of chain) {
      const uncovered = samples.find((s) => {
        if (!s.points[name]) return false;
        const [x, y] = s.points[name].map((v, d) => v + s.origin[d]);
        return x < 0 || x >= width || y < 0 || y >= height || !mask.frames[s.index].data[4 * (y * width + x) + 3];
      });
      if (uncovered) note('point outside mask', name, samples[Math.max(0, uncovered.position - 1)], uncovered, {});
    }
  }
  return {
    samples,
    report: {
      animation,
      duration,
      loop,
      relative: relative ?? null,
      traces,
      joints,
      ...(mask && { area: extent(samples, (s) => s.area), touchesEdge: samples.some((s) => s.edge) }),
      findings
    }
  };
}
