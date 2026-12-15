// Native, uncomposited silhouettes. Learn the rim colour and exposed sides
// across the entire clip before recolouring. The mask, alpha, holes, accents
// and draw order are authoritative. Measurements never change the drawing.
const light = (rgb) => (rgb >>> 16) * 3 + ((rgb >> 8) & 255) * 6 + (rgb & 255);
const rgbAt = (d, i) => (d[4 * i] << 16) | (d[4 * i + 1] << 8) | d[4 * i + 2];

// Learn independently for unrelated animations (e.g. static facings).
// Clips sharing a frame must agree, since each frame is rasterized once.
export function rimGroups(count, animations) {
  const group = Array.from({ length: count }, (_, i) => i);
  for (const { frames } of Object.values(animations)) {
    const first = group[frames[0]];
    for (const frame of frames) {
      const other = group[frame];
      if (other === first) continue;
      for (let i = 0; i < count; i++) if (group[i] === other) group[i] = first;
    }
  }
  return group;
}

// Walk only opaque boundary cells connected to actual ink. A detached
// sparkle or an unlined cutout on the same layer has its own contour.
function traceRim(mask, edge, stride, isInk) {
  const queue = new Uint32Array(edge.length);
  let end = 0;
  for (const i of edge) {
    mask[i] = 2;
    if (isInk(i)) {
      mask[i] = 3;
      queue[end++] = i;
    }
  }
  const around = [-1, 1, -stride, stride, -stride - 1, -stride + 1, stride - 1, stride + 1];
  for (let j = 0; j < end; j++) {
    for (const offset of around) {
      const i = queue[j] + offset;
      if (mask[i] !== 2) continue;
      mask[i] = 3;
      queue[end++] = i;
    }
  }
}

// Use only the dirty rectangle. A run contributes its thickness along
// the shorter axis, a native-pixel measure independent of translation.
export function sampleInk(data, width, bounds, learn, rule, report) {
  const [left, top, right, bottom] = bounds,
    w = right - left + 1,
    h = bottom - top + 1;
  if (w <= 0 || h <= 0) return;
  const stride = w + 2,
    cells = stride * (h + 2),
    mask = new Uint8Array(cells);
  const runs = report ? new Uint16Array(cells) : null;
  const steps = [-1, 1, -stride, stride];
  let x0 = w, x1 = -1, y0 = h, y1 = -1;
  let area = 0,
    sumSpan = 0,
    max = 0;
  for (let y = 0; y < h; y++) {
    let start = 0;
    for (let x = 0; x <= w; x++) {
      const i = (y + 1) * stride + x + 1;
      if (x < w && data[((y + top) * width + x + left) * 4 + 3]) {
        mask[i] = 1;
        if (learn || rule) max = Math.max(max, light(rgbAt(data, (y + top) * width + x + left)));
        area++;
      } else {
        if (runs && start < x) {
          runs.fill(x - start, i - x + start, i);
          x0 = Math.min(x0, start);
          x1 = Math.max(x1, x - 1);
          y0 = Math.min(y0, y);
          y1 = y;
        }
        start = x + 1;
      }
    }
  }
  if (!area) return;
  // Bounded profiles relative to the occupied box. Using canvas
  // coordinates here would report a translated copy as a width change.
  const horizontal = x1 - x0 >= y1 - y0;
  const length = (horizontal ? x1 - x0 : y1 - y0) + 1;
  const bands = report && length >= 8 ? Array.from({ length: Math.min(8, Math.floor(length / 4)) },
    () => ({ area: 0, span: 0, edge: 0, rim: 0 })) : null;
  const band = (x, y) => bands[Math.floor((horizontal ? x - x0 : y - y0) * bands.length / length)];
  if (runs)
    for (let x = 1; x <= w; x++) {
      let n = 0;
      for (let y = 1; y <= h + 1; y++) {
        const i = y * stride + x;
        if (mask[i]) n++;
        else {
          for (let j = 1; j <= n; j++) {
            const span = Math.min(n, runs[i - stride * j]);
            sumSpan += span;
            if (bands) {
              const b = band(x - 1, y - j - 1);
              b.area++;
              b.span += span;
            }
          }
          n = 0;
        }
      }
    }
  const pixel = (i) => (top + Math.floor(i / stride) - 1) * width + left + (i % stride) - 1;
  const counts = new Map(),
    interior = learn && new Map(),
    sides = [0, 0, 0, 0],
    boundary = new Uint32Array(area);
  let count = 0;
  for (let y = 1; y <= h; y++)
    for (let x = 1; x <= w; x++) {
      const i = y * stride + x;
      if (!mask[i]) continue;
      const at = pixel(i);
      if (data[at * 4 + 3] !== 255) continue;
      if (mask[i - 1] && mask[i + 1] && mask[i - stride] && mask[i + stride]) {
        if (interior) {
          const rgb = rgbAt(data, at);
          if (interior.size < 256 || interior.has(rgb)) interior.set(rgb, (interior.get(rgb) ?? 0) + 1);
        }
        continue;
      }
      const rgb = rgbAt(data, at);
      if (!counts.has(rgb) && counts.size < 256) counts.set(rgb, { count: 0, sides: [0, 0, 0, 0] });
      const row = counts.get(rgb);
      if (row) row.count++;
      for (let j = 0; j < 4; j++)
        if (!mask[i + steps[j]]) {
          sides[j]++;
          if (row) row.sides[j]++;
        }
      boundary[count++] = i;
    }
  const edge = boundary.subarray(0, count);
  let dominant = null;
  for (const [rgb, row] of counts) {
    if (
      dominant === null ||
      row.count > counts.get(dominant).count ||
      (row.count === counts.get(dominant).count && light(rgb) < light(dominant))
    )
      dominant = rgb;
  }
  if (learn && dominant !== null && max - light(dominant) >= 180 && edge.length >= 12) {
    const candidate = counts.get(dominant);
    if (candidate.count * 5 >= edge.length) {
      if (!learn.votes.has(dominant))
        learn.votes.set(dominant, { rgb: dominant, total: [0, 0, 0, 0], hits: [0, 0, 0, 0],
          frames: 0, peak: 0, area: 0, edge: 0, ink: 0, fill: new Map() });
      const vote = learn.votes.get(dominant);
      vote.peak = Math.max(vote.peak, max);
      vote.frames++;
      vote.area += area;
      vote.edge += edge.length;
      vote.ink += candidate.count;
      // A pale body colour can be as bright as a glint. Learn which shades
      // normally live inside the rim, even when a later pose is foreshortened.
      for (const [rgb, n] of interior) {
        if (vote.fill.size < 256 || vote.fill.has(rgb)) vote.fill.set(rgb, (vote.fill.get(rgb) ?? 0) + n);
      }
      for (let j = 0; j < 4; j++) {
        vote.total[j] += sides[j];
        vote.hits[j] += candidate.sides[j];
      }
    }
  }
  // Decide from the original mask. A closed contour can follow even a
  // tapered tip. A partly lit one needs evidence along each inward normal.
  let changed = 0;
  if (rule) rule = rule.variants.get(dominant) ?? rule.primary;
  if (rule && counts.has(rule.rgb) && (rule.closed || light(rule.rgb) + 180 <= max)) {
    const ink = rule.rgb,
      writes = new Map();
    const isInk = (i) => rgbAt(data, pixel(i)) === ink;
    if (rule.closed) traceRim(mask, edge, stride, isInk);
    for (const i of edge) {
      const dark = isInk(i);
      if (rule.closed && !dark) {
        if (mask[i] !== 3) continue;
        const color = rgbAt(data, pixel(i));
        if (light(color) >= rule.highlight && !rule.fill.has(color)) continue;
        writes.set(i, ink);
      }
      for (let j = 0; j < 4; j++) {
        const step = steps[j],
          inside = i - step;
        if (mask[i + step] || !rule.sides[j] || !mask[inside] || !mask[inside - step]) continue;
        const under = inside - step;
        if (isInk(under) || data[pixel(inside) * 4 + 3] !== 255 || data[pixel(under) * 4 + 3] !== 255) continue;
        if (!rule.closed && !dark) {
          const color = rgbAt(data, pixel(i));
          // The riser of a lit staircase also exposes its side. One
          // dark-facing neighbour must not punch holes in a lit run.
          if (steps.some((s, k) => !mask[i + s] && !rule.sides[k])) continue;
          if (
            light(color) < rule.highlight ||
            (counts.size <= 2 && color === rgbAt(data, pixel(inside)) && color === rgbAt(data, pixel(under)))
          )
            writes.set(i, ink);
        } else if (
          isInk(inside) &&
          mask[inside - 1] &&
          mask[inside + 1] &&
          mask[inside - stride] &&
          mask[inside + stride]
        ) {
          writes.set(inside, rgbAt(data, pixel(under)));
        }
      }
    }
    for (const [i, rgb] of writes) {
      const a = 4 * pixel(i);
      data[a] = rgb >> 16;
      data[a + 1] = (rgb >> 8) & 255;
      data[a + 2] = rgb & 255;
    }
    changed = writes.size;
  }
  if (!report) return;
  let rim = 0,
    doubled = 0;
  const ink = rule?.rgb ?? dominant;
  let reversals = 0;
  for (const i of edge) {
    const dark = rgbAt(data, pixel(i)) === ink;
    if (bands) {
      const b = band(i % stride - 1, Math.floor(i / stride) - 1);
      b.edge++;
      if (dark) b.rim++;
    }
    // A one-cell tooth or notch returns immediately to the same line.
    // Ordinary diagonal stairs keep going in the same direction.
    for (const s of steps) {
      if (mask[i + s] || !mask[i - s]) continue;
      const t = Math.abs(s) === 1 ? stride : 1;
      if ((!mask[i - t] && !mask[i + t] && mask[i - s - t] && mask[i - s + t]) ||
          (mask[i - t] && mask[i + t] && mask[i + s - t] && mask[i + s + t])) {
        reversals++;
        break;
      }
    }
    if (dark) {
      rim++;
      if (
        steps.some(
          (s) => !mask[i + s] && mask[i - s] && rgbAt(data, pixel(i - s)) === ink && steps.every((t) => mask[i - s + t])
        )
      )
        doubled++;
    }
  }
  return { area, mean: Math.round((100 * sumSpan) / area) / 100, edge: edge.length, rim, doubled, ink, changed,
    reversals, bands, horizontal, length };
}

export function rimRules(pools) {
  const rules = new Map();
  for (const [name, pool] of pools) {
    if (!pool.painted || !pool.votes.size) continue;
    const variants = new Map();
    let primary;
    for (const p of [...pool.votes.values()].sort((a, b) => b.frames - a.frames || a.rgb - b.rgb)) {
      const sides = p.hits.map((n, j) => n > 0 && n * 3 >= p.total[j]);
      // Decide on the entire run. A rotating cel can cross an area threshold
      // from one frame to the next without changing its style of outline.
      const closed = p.frames > 1 && p.ink * 3 >= p.edge * 2 && p.area >= p.edge * 2 &&
        p.hits.every((n, j) => n > 0 && n * 2 >= p.total[j]);
      if (!sides.some(Boolean) || (pool.cel && !closed && p.area < p.edge * 4)) continue;
      const highlight = light(p.rgb) + (p.peak - light(p.rgb)) * 0.75;
      const fill = new Set();
      for (const [rgb, count] of p.fill) if (count >= p.frames * 2) fill.add(rgb);
      const profile = { rgb: p.rgb, sides, closed, highlight, fill };
      primary ??= profile;
      if (closed) variants.set(p.rgb, profile);
    }
    if (primary) rules.set(name, { primary, variants });
  }
  return rules;
}

// Follow a named layer through displayed occurrences. Compare only the
// same edge colour and keep absent layers as gaps. Report the largest
// changes with frame names so a deliberate squash is easy to distinguish.
export function widthReview(project) {
  const { inkSamples, frames, animations } = project;
  if (!inkSamples || project.stills) return [];
  const results = [];
  for (const [animation, clip] of Object.entries(animations)) {
    const widths = new Map();
    for (let k = 1; k < clip.frames.length + Number(clip.loop); k++) {
      const a = clip.frames[k - 1],
        b = clip.frames[k % clip.frames.length];
      if (a === b) continue;
      for (const [part, old] of inkSamples[a]) {
        const next = inkSamples[b].get(part);
        if (!next || Math.min(old.area, next.area) < 4) continue;
        const delta = Math.abs(old.mean - next.mean);
        const same = old.ink === next.ink && Math.min(old.edge, next.edge) > 0;
        const rim = same ? Math.abs(old.rim / old.edge - next.rim / next.edge) : 0;
        let score = Math.max(delta / Math.min(old.mean, next.mean), rim);
        let local;
        if (old.bands && next.bands && old.horizontal === next.horizontal && old.length === next.length) {
          for (let j = 0; j < old.bands.length; j++) {
            const u = old.bands[j], v = next.bands[j];
            if (Math.min(u.area, v.area) < 4) continue;
            const x = u.span / u.area, y = v.span / v.area;
            const edge = same && Math.min(u.edge, v.edge) >= 4 ? Math.abs(u.rim / u.edge - v.rim / v.edge) : 0;
            const change = Math.max(Math.abs(x - y) / Math.min(x, y), edge);
            if (change <= score) continue;
            score = change;
            local = { axis: old.horizontal ? 'x' : 'y', band: j + 1, of: old.bands.length,
              meanSpan: [x, y].map(n => Math.round(n * 100) / 100), edgeInk: [u.rim, v.rim], edge: [u.edge, v.edge] };
          }
        }
        const jagged = old.reversals !== next.reversals;
        if (jagged) score = Math.max(score, 0.15);
        if (score < 0.15 || score <= (widths.get(part)?.score ?? 0)) continue;
        widths.set(part, {
          part,
          from: frames[a].name,
          to: frames[b].name,
          position: k % clip.frames.length,
          meanSpan: [old.mean, next.mean],
          area: [old.area, next.area],
          score,
          ...(local && { local }),
          ...(jagged && { reversals: [old.reversals, next.reversals] }),
          ...(same && { edgeInk: [old.rim, next.rim], edge: [old.edge, next.edge], double: [old.doubled, next.doubled] })
        });
      }
    }
    for (const row of widths.values()) results.push({ animation, ...row });
  }
  return results
    .sort((a, b) => b.score - a.score)
    .slice(0, 12)
    .map(({ score, ...row }) => row);
}
