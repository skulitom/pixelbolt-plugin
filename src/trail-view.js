// A trajectory and up to five moments on one clock. The review PNG, playback
// and text all use the same occurrence table. No extra cues fire while seeking.
import { fail, renderProject, optionColor, fillColor, scalePixels } from './core.js';
import { blend } from './recipe.js';
import { traceLine } from './craft.js';
import { measureTrail } from './trace.js';
import { parseFrameRate, frameAt, endsOnFrame } from './frame-rate.js';

function checkTrack(track, width, height) {
  for (const k of Object.keys(track))
    if (!['chain', 'relative', 'layers', 'region', 'clock', 'referenceAnimation', 'fps'].includes(k))
      fail('track.' + k, 'unknown point tracking option');
  const box = track.region ?? [0, 0, width, height];
  if (
    !Array.isArray(box) ||
    box.length !== 4 ||
    !box.every(Number.isInteger) ||
    box.some((q) => q < 0) ||
    !box[2] ||
    !box[3] ||
    box[0] + box[2] > width ||
    box[1] + box[3] > height
  )
    fail('track.region', 'expected [left,top,width,height] inside the drawing');
  if (track.clock !== undefined && !['elapsed', 'phase'].includes(track.clock)) fail('track.clock', 'expected elapsed or phase');
  return box;
}

// The first candidate sample at or after each onset. Keep cues beyond the
// final picture separate so a short event never migrates to an earlier sample.
export function cueGrid(samples, duration, value, cues) {
  const rate = parseFrameRate(value, 'track.fps'),
    { numerator: n, denominator: d, label } = rate;
  const starts = (t) => frameAt(t, rate),
    count = starts(duration);
  const omitted = [],
    terminal = [];
  for (const s of samples) {
    if (starts(s.ms) === starts(s.ms + s.hold)) omitted.push(s.position);
    if (starts(s.ms) >= count) terminal.push(s.position);
  }
  const dispatch = cues?.map(({ position, name, ms }) => {
    const index = starts(ms);
    return {
      position,
      name,
      sample: index >= count ? null : index,
      ...(index < count && { lateMs: Math.max(0, Math.round(((index * 1000 * d) / n - ms) * 1000) / 1000) })
    };
  });
  return {
    rate: label,
    count,
    ...(dispatch && { dispatch }),
    omitted: omitted.slice(0, 16),
    omittedCount: omitted.length,
    terminal: terminal.slice(0, 16),
    terminalCount: terminal.length,
    closes: endsOnFrame(duration, rate)
  };
}

// Choose occurrences on the original clock, or explicitly normalize one pass.
export function positionAt(track, t) {
  if (track.loop) t %= track.duration;
  let i = 0,
    j = track.entries.length;
  while (i + 1 < j) {
    const mid = (i + j) >> 1;
    if (track.entries[mid].ms <= t) i = mid;
    else j = mid;
  }
  return i;
}
function isolate(project, recipe, track, animation, box, bg) {
  const mask = track.layers === undefined ? undefined : renderProject(recipe, { layers: track.layers });
  const view = mask ?? project;
  if (project.stills) fail('track', 'select an animation');
  const { samples, report } = measureTrail(project, animation, track.chain, track.relative, mask);
  if (track.fps !== undefined) report.grid = cueGrid(samples, report.duration, track.fps);
  const [x, y, w, h] = box,
    cells = [],
    lookup = new Map();
  const entries = samples.map(({ index, ms, hold }) => {
    if (!lookup.has(index)) {
      const raw = view.frames[index].data,
        data = new Uint8ClampedArray(w * h * 4);
      fillColor(data, bg);
      for (let j = 0; j < h; j++)
        for (let i = 0; i < w; i++) {
          const u = ((j + y) * view.width + x + i) * 4,
            at = 4 * (j * w + i);
          if (raw[u + 3] === 255) {
            for (let k = 0; k < 4; k++) data[at + k] = raw[u + k];
          } else if (raw[u + 3]) blend(data, at, raw.subarray(u, u + 4));
        }
      lookup.set(index, cells.length);
      cells.push(data);
    }
    return { ms, hold, cell: lookup.get(index) };
  });
  return {
    samples,
    report,
    take: { name: project.name, animation, entries, cells, duration: report.duration, loop: report.loop }
  };
}

export function trailView(project, options, recipe, reference) {
  const { animation, track } = options,
    box = checkTrack(track, project.width, project.height),
    [x, y, w, h] = box;
  const bg = optionColor(options.background ?? '#151827', project.palette, 'background');
  const main = isolate(project, recipe, track, animation, box, bg),
    rows = [main];
  if (reference !== undefined) {
    const other = renderProject(reference);
    if (other.width !== project.width || other.height !== project.height)
      fail('reference', 'match the canvas sizes before comparing motion');
    rows.push(isolate(other, reference, track, track.referenceAnimation ?? animation, box, bg));
  } else if (track.referenceAnimation !== undefined || track.clock === 'phase')
    fail('track', 'phase and referenceAnimation need a reference recipe');
  const { samples, report } = main,
    clock = track.clock ?? 'elapsed',
    last = report.traces.at(-1);
  const times = new Set(),
    max = Math.min(samples.length, 5, Math.floor(4096 / (w + 1)) - 1);
  function pick(k) {
    if (times.size < max) times.add(samples[(k + samples.length) % samples.length].ms);
  }
  const fault = report.findings.find((a) => a.reason !== 'point outside mask');
  const other = rows[1]?.report;
  const otherTime = other?.findings[0]?.ms;
  if (fault) {
    const pos = positionAt(main.take, fault.ms);
    pick(pos - 1);
    pick(pos);
  } else if (otherTime != null) {
    const pos = positionAt(main.take, clock === 'phase' ? (otherTime * report.duration) / other.duration : otherTime);
    pick(pos - 1);
    pick(pos);
  }
  const pivot = samples.findIndex((s) => s.ms === last.firstTurnMs);
  if (pivot >= 0) {
    pick(pivot - 1);
    pick(pivot);
    pick(pivot + 1);
  }
  pick(-1);
  pick(0);
  for (let i = 0; i < max; i++) pick(Math.floor((i * samples.length) / max));
  const instants = [...times].sort((a, b) => a - b);
  const width = (instants.length + 1) * (w + 1) - 1,
    height = (h + 1) * rows.length - 1;
  const scale = Math.min(
    options.scale ?? 2,
    Math.floor(4096 / width),
    Math.floor(4096 / height),
    Math.floor(Math.sqrt(4194304 / (width * height)))
  );
  if (scale < 1) fail('track.region', 'choose a smaller review crop');
  const data = new Uint8ClampedArray(width * height * 4);
  fillColor(data, [80, 87, 111, 255]);
  const colors = ['#ffd166', '#5ce1d7', '#f895b4', '#b1f27a', '#9badff', '#ff9148', '#ce9ffc', '#fffbdb'];
  let lineSteps = 0;
  rows.forEach(({ samples: points, take }, row) => {
    const at = (t) => positionAt(take, clock === 'phase' ? (t * take.duration) / report.duration : t);
    const base = at(instants[0]),
      top = row * (h + 1);
    for (const [i, t] of [instants[0], ...instants].entries()) {
      const rgba = take.cells[take.entries[at(t)].cell];
      for (let j = 0; j < h; j++) data.set(rgba.subarray(j * w * 4, (j + 1) * w * 4), ((j + top) * width + i * (w + 1)) * 4);
    }
    const [ox, oy] = points[base].origin ?? [0, 0];
    track.chain.forEach((key, i) => {
      const rgb = optionColor(colors[i % colors.length], {}, 'color');
      const put = (u, v) => {
        u += ox - x;
        v += oy - y;
        if (u >= 0 && u < w && v >= 0 && v < h) data.set(rgb, 4 * ((top + v) * width + u));
      };
      for (let j = 0; j < points.length; j++) {
        const a = points[j].points[key],
          b = (points[j + 1] ?? (take.loop ? points[0] : null))?.points[key];
        if (a && b) {
          lineSteps += 1 + Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]));
          if (lineSteps > 16777216) fail('track.chain', 'over 16 million line steps, select fewer points or a shorter clip');
          traceLine(...a, ...b, put);
        } else if (a) put(...a);
      }
    });
  });
  const motion = {
    ...report,
    clock,
    region: box,
    columnsMs: instants,
    colors: Object.fromEntries(track.chain.map((name, i) => [name, colors[i % colors.length]]))
  };
  if (rows[1]) {
    motion.reference = rows[1].report;
    motion.changeFromReference = report.traces.map((t, i) => {
      const b = motion.reference.traces[i];
      return {
        name: t.name,
        ...(t.y && b.y && { yRange: t.y.range - b.y.range }),
        ...(t.fromPreviousY && b.fromPreviousY && { maxFromPreviousY: t.fromPreviousY.max - b.fromPreviousY.max }),
        ...(t.turnLagMs != null && b.turnLagMs != null && { turnLagMs: t.turnLagMs - b.turnLagMs })
      };
    });
  }
  const playback = { width: w, height: h, clock, takes: rows.map((row) => row.take), trails: rows.map((row) => row.samples) };
  return {
    mode: 'motion',
    motion,
    sheet: { width: width * scale, height: height * scale, scale, data: scalePixels(data, width, height, scale) },
    cells: [],
    playback
  };
}
