// One-way field authoring. Sample the donor once at raw solver steps.
// Publish to gas at the first strictly later frame, before it solves.
// No sampling of preview frames, no solver feedback or transfer of mass.
import { fail, errorAt, FRAME_AREA } from './core.js';
import { fields, integer, number, identifier, point } from './source-fields.js';
import { compileFluid, fluidRouteInfo } from './fluid.js';
import { LIMITS } from './fluid-grid.js';
import { compilePowder, powderRouteInfo } from './powder.js';

function readRoute(value, i) {
  const path = `scene.fieldRoutes[${i}]`;
  fields(value, ['id','from','to','signal','bin','threshold','cooldown','limit','puff','offset'], path);
  const { signal, puff } = value;
  if (!['burn-enter','ignite'].includes(signal)) fail(path + '.signal', 'expected burn-enter or ignite');
  fields(puff, ['radius','density','temperature'], path + '.puff');
  return {
    path, signal, id: identifier(value.id, path + '.id'),
    from: identifier(value.from, path + '.from'), to: identifier(value.to, path + '.to'),
    bin: integer(value.bin ?? 8, path + '.bin', 1, 256),
    threshold: integer(value.threshold ?? 2, path + '.threshold', 1, 65536),
    cooldown: integer(value.cooldown ?? 6, path + '.cooldown', 0, 20000),
    limit: integer(value.limit ?? 3, path + '.limit', 1, 256),
    offset: point(value.offset ?? [0, 0], path + '.offset'),
    puff: { radius: number(puff.radius, path + '.puff.radius', 0.5, 32),
      density: number(puff.density, path + '.puff.density', 0, 16),
      temperature: number(puff.temperature, path + '.puff.temperature', -16, 16) }
  };
}

// Input ordered by tick. Reduce positions with integer sums. Only admitted
// bins start cooldown. Retain late or misplaced requests for inspection.
export function reduceBurn(events, src, dst, rule) {
  const { clip, width, height } = src, { bin, threshold, cooldown, limit, offset } = rule;
  const columns = Math.ceil(width / bin), last = new Map(), requests = [];
  const counts = { observed: events.length, preroll: 0, bins: 0, small: 0, cooling: 0, limited: 0, late: 0, outside: 0, sent: 0 };
  let next = 0, boundary = 0;
  for (let i = 0; i < events.length;) {
    const { tick } = events[i], groups = new Map();
    while (i < events.length && events[i].tick === tick) {
      const { x, y } = events[i++];
      if (tick < clip.start) { counts.preroll++; continue; }
      const bucket = Math.floor(y / bin) * columns + Math.floor(x / bin);
      let group = groups.get(bucket);
      if (!group) groups.set(bucket, group = { bucket, n: 0, sx: 0, sy: 0 });
      group.n++;
      group.sx += x;
      group.sy += y;
    }
    counts.bins += groups.size;
    const candidates = [];
    for (const group of groups.values()) {
      if (group.n < threshold) counts.small++;
      else if (tick - (last.get(group.bucket) ?? -Infinity) < cooldown) counts.cooling++;
      else candidates.push(group);
    }
    candidates.sort((a, b) => b.n - a.n || a.bucket - b.bucket);
    counts.limited += Math.max(0, candidates.length - limit);
    while (next < dst.durations.length && boundary * clip.every <= (tick - clip.start) * clip.duration)
      boundary += dst.durations[next++];
    for (const group of candidates.slice(0, limit)) {
      if (requests.length === 4096) fail(rule.path, `${rule.id} exceeds 4096 requests at step ${tick}`);
      const { bucket, n, sx, sy } = group;
      const x = (sx / n + 0.5) * (dst.width / width) + offset[0];
      const y = (sy / n + 0.5) * (dst.height / height) + offset[1];
      const status = next >= dst.durations.length ? 'late' :
        x < 0 || y < 0 || x > dst.width || y > dst.height ? 'outside' : 'sent';
      counts[status]++;
      if (status === 'sent') last.set(bucket, tick);
      requests.push({ tick, ...group, x, y, status, ...(status === 'sent' && { frame: next, time: boundary }) });
    }
  }
  return { counts, requests };
}

export function planFields(scene, routes, report, warnings) {
  if (!Array.isArray(routes) || !routes.length || routes.length > 16)
    fail('scene.fieldRoutes', 'expected 1–16 powder to gas routes');
  const rules = routes.map(readRoute), assets = { ...scene.assets };
  const ids = new Set(), sources = new Map(), receivers = new Map();
  let pixels = 0, powder = 0, fluid = 0, scans = 0;
  for (const r of rules) {
    const other = rules.find(b => b.to === r.from);
    if (other) fail(r.path, `${r.id} cannot consume the output of ${other.id}, only one stage is allowed`);
    if (ids.has(r.id)) fail(r.path + '.id', 'duplicate field route');
    ids.add(r.id);
    for (const [name, donor, table] of [[r.from, true, sources], [r.to, false, receivers]]) {
      if (table.has(name)) continue;
      const value = assets[name], path = 'scene.assets.' + name;
      if (value?.format !== (donor ? 'pixelforge-powder' : 'pixelforge-fluid'))
        fail(r.path, `${r.id} needs a direct ${donor ? 'powder' : 'fluid'} source at ${path}`);
      let info;
      try { info = donor ? powderRouteInfo(value) : fluidRouteInfo(value); }
      catch (e) { throw errorAt(path, e); }
      if (donor) {
        powder += info.work;
        scans += info.scans;
        pixels += info.width * info.height * info.clip.frames;
      } else {
        if (!info.receiver || info.liquid) fail(path, 'use a non-looping gas receiver');
        fluid += info.work;
        pixels += info.width * info.height * info.subpixels ** 2 * info.durations.length;
      }
      if (pixels > FRAME_AREA || powder > 210e6 || fluid > LIMITS.work || scans > 64 * 1024 * 1024)
        fail(r.path, `${r.id} exceeds the total field budget (${pixels} pixels, ${scans} scans, ${powder} powder and ${fluid} fluid work)`);
      table.set(name, { info, puffs: [], perFrame: [] });
    }
  }
  const emit = (name, result) => {
    assets[name] = result.recipe;
    for (const note of result.warnings ?? []) warnings.push('scene.assets.' + name + ': ' + note);
  };
  const fields = report.fields = { pixels, scans, powder, fluid, sources: [], routes: [], receivers: [] };
  for (const [name, src] of sources) {
    const result = compilePowder(assets[name], { recordActivity: true });
    emit(name, result);
    const { entries, ignitions, clip } = src.activity = result.activity;
    fields.sources.push({ name, clip, entries: entries.length, ignitions: ignitions.length });
  }
  let count = 0, area = 0;
  for (const rule of rules) {
    const { id, from, to, signal, puff, path } = rule, src = sources.get(from), dst = receivers.get(to);
    const events = signal === 'ignite' ? src.activity.ignitions : src.activity.entries;
    const { counts, requests } = reduceBurn(events, src.info, dst.info, rule);
    fields.routes.push({ id, from, to, signal, counts, requests });
    count += requests.length;
    if (count > 4096) fail(path, `${id} exceeds 4096 total requests`);
    if (counts.late || counts.outside) warnings.push(`${id}: ${counts.late} puffs after the last sample, ${counts.outside} outside the gas grid.`);
    for (const { status, frame, x, y } of requests) if (status === 'sent') {
      area += (2 * Math.ceil(puff.radius) + 2) ** 2;
      dst.perFrame[frame] = (dst.perFrame[frame] ?? 0) + 1;
      if (area > FRAME_AREA || dst.perFrame[frame] > 256)
        fail(path, `${id} exceeds 256 puffs per frame or 4,194,304 injected cells at frame ${frame}`);
      dst.puffs.push({ frame, x, y, ...puff });
    }
  }
  for (const [name, dst] of receivers) {
    const { puffs } = dst;
    puffs.sort((a, b) => a.frame - b.frame);
    emit(name, compileFluid(assets[name], { puffs }));
    fields.receivers.push({ name, puffs });
  }
  return { ...scene, assets };
}
