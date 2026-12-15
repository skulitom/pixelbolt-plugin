// A rest drawing binds once to a sampled 2D centreline. Integrate chord
// lengths with either turns from rest or explicitly directed tangents.
// Transport paint and markers by the very same rotations until final rounding.
import { atan2Deg, cosDeg, sinDeg } from './craft.js';

const sub = ([x, y], [u, v]) => [x - u, y - v];
const add = ([x, y], [u, v]) => [x + u, y + v];
const scale = ([x, y], k) => [x * k, y * k];
const dot = ([x, y], [u, v]) => x * u + y * v;
function rotate([x, y], a) {
  const c = cosDeg(a),
    s = sinDeg(a);
  return [x * c - y * s, x * s + y * c];
}

const steps = 8;
function smooth(a, b, c, d, t) {
  const m = (c - a) / 2,
    n = (d - b) / 2;
  return b + t * (m + t * (3 * (c - b) - 2 * m - n + t * (2 * (b - c) + m + n)));
}
function sample(values, s) {
  const i = Math.min(values.length - 2, Math.floor(s / steps)),
    t = s / steps - i;
  return smooth(values[Math.max(0, i - 1)], values[i], values[i + 1], values[Math.min(values.length - 1, i + 2)], t);
}

export function restPath(points) {
  const x = points.map((p) => p[0]),
    y = points.map((p) => p[1]);
  const curve = Array.from({ length: steps * (points.length - 1) + 1 }, (_, i) => [sample(x, i), sample(y, i)]);
  const chords = curve.slice(1).map((p, i) => sub(p, curve[i]));
  // On equal distances, keep the first segment. Keep the whole residual at
  // endpoints so overhanging paint also comes back exactly at rest.
  function bind(p) {
    let best = Infinity,
      result;
    for (let i = 0; i < chords.length; i++) {
      const v = sub(p, curve[i]),
        d = chords[i],
        dd = dot(d, d);
      const t = dd ? Math.min(1, Math.max(0, dot(v, d) / dd)) : 0;
      const offset = sub(v, scale(d, t)),
        dist = dot(offset, offset);
      if (dist < best) {
        best = dist;
        result = { i, t, offset };
      }
    }
    return result;
  }
  const [dx, dy] = sub(points.at(-1), points.at(-2)),
    restTip = atan2Deg(dy, dx);
  let directions;
  function pose(angles, root = points[0], parent = 0, directed = false) {
    // Subtract each rest chord's own direction *after* interpolating the
    // targets. Interpolating corrections would retain kinks from the drawing
    // and could spin through 360 degrees where the rest tangent wraps.
    if (directed) directions ??= chords.map(([x, y]) => atan2Deg(y, x));
    const centers = [root],
      turns = curve.map((_, i) => parent + sample(angles, i));
    const rotation = (i, t) => turns[i] + t * (turns[i + 1] - turns[i]) - (directed ? directions[i] : 0);
    for (let i = 0; i < chords.length; i++) {
      const angle = directed ? rotation(i, 0.5) : (turns[i] + turns[i + 1]) / 2;
      centers.push(add(centers[i], rotate(chords[i], angle)));
    }
    const move = ({ i, t, offset }) =>
      add(add(centers[i], scale(sub(centers[i + 1], centers[i]), t)), rotate(offset, rotation(i, t)));
    function outline(widths) {
      const left = [],
        right = [];
      for (let i = 0; i < centers.length; i++) {
        const d = sub(centers[Math.min(i + 1, chords.length)], centers[Math.max(i - 1, 0)]);
        const r = Math.max(1, sample(widths, i)) / 2,
          n = scale([-d[1], d[0]], r / (Math.sqrt(dot(d, d)) || 1));
        left.push(add(centers[i], n));
        right.push(sub(centers[i], n));
      }
      return left.concat(right.reverse());
    }
    // A child may use either convention regardless of its parent's choice.
    const angle = turns.at(-1) - (directed ? restTip : 0);
    return { centers, turns, move, outline, tip: centers.at(-1), angle, heading: directed ? turns.at(-1) : restTip + angle };
  }
  return { bind, pose };
}
