// Compile selected simulation assets once, then place finite one-shot clips
// at observed events. No listener can run inside the solver. Positions are
// snapshots in scene space. Suppression is per rule, never per timestamp.
import { fail, isObject, renderProject, FRAME_AREA, errorAt } from './core.js';
import { fields, integer, number, point, boolean, identifier } from './source-fields.js';
import { compileBodies, bodyEventInfo } from './bodies.js';
import { compileFluid, fluidRouteInfo } from './fluid.js';

function readSource(scene, name, path) {
  const matches = scene.instances.filter(p => p?.name === name);
  if (matches.length !== 1) fail(path, 'expected one uniquely named source placement');
  const p = matches[0];
  if (!Object.hasOwn(scene.assets, p.asset)) fail(path, 'missing source asset');
  if (['on','attach','trajectory','sequence','tilemap','repeat','frame','sort','phase'].some(k => p[k] !== undefined) ||
      p.anchor === 'frame' || Array.isArray(p.lift) || p.hidden)
    fail(path, 'place a visible one-shot at a fixed position with a fixed anchor');
  return {
    placement: p,
    at: point(p.at, path + '.at'),
    anchor: point(p.anchor ?? [0, 0], path + '.anchor'),
    scale: integer(p.scale ?? 1, path + '.scale', 1, 16),
    lift: integer(p.lift ?? 0, path + '.lift', 0, 256)
  };
}

function readBindings(scene, bindings) {
  if (!Array.isArray(bindings) || !bindings.length || bindings.length > 32)
    fail('scene.reactions', 'expected 1–32 event bindings');
  const ids = new Set(), parents = new Map(), children = new Map(), sources = new Map();
  let area = 0;
  const rules = bindings.map((rule, i) => {
    const path = `scene.reactions[${i}]`;
    fields(rule, ['id','source','on','body','except','asset','animation','anchor','behind','offset','minSpeed','cooldown'], path);
    const id = identifier(rule.id, path + '.id');
    if (ids.has(id)) fail(path + '.id', 'duplicate binding');
    ids.add(id);
    const source = identifier(rule.source, path + '.source');
    if (!parents.has(source)) parents.set(source, readSource(scene, source, path + '.source'));
    const parent = parents.get(source), key = parent.placement.asset;
    if (!['break','hit','spray'].includes(rule.on)) fail(path + '.on', 'expected break, hit or spray');
    const water = rule.on === 'spray';
    if (water && (rule.body !== undefined || rule.except !== undefined)) fail(path, 'spray has no body filter');
    const input = scene.assets[key];
    if (input?.format !== (water ? 'pixelforge-fluid' : 'pixelforge-bodies'))
      fail(path + '.source', `use the ${water ? 'fluid' : 'bodies'} source as a direct scene asset`);
    if (!sources.has(key)) {
      let info;
      try { info = water ? fluidRouteInfo(input) : bodyEventInfo(input); } catch (e) { throw errorAt('scene.assets.' + key, e); }
      if (water && (!info.liquid || !info.spray)) fail(path + '.source', 'choose liquid with surface spray');
      sources.set(key, { input, info, key, kinds: new Set(), rules: [] });
      area += input.width * input.height * info.subpixels ** 2 * input.effects[info.animation].frames;
      if (area > FRAME_AREA) fail(path, 'simulation assets exceed the scene pixel budget');
    }
    const record = sources.get(key);
    if (parent.placement.animation !== record.info.animation) fail(path + '.source', `choose animation "${record.info.animation}"`);
    record.kinds.add(rule.on);
    const body = (value, where) => {
      if (typeof value !== 'string' || !record.info.names.includes(value)) fail(where, 'unknown resolved body name');
      return value;
    };
    if (rule.body !== undefined) body(rule.body, path + '.body');
    if (rule.except !== undefined) {
      if (rule.body !== undefined || !Array.isArray(rule.except) || !rule.except.length || rule.except.length > 256)
        fail(path + '.except', 'supply 1–256 excluded names instead of body');
      rule.except.forEach((v, j) => body(v, `${path}.except[${j}]`));
    }
    const hit = rule.on === 'hit';
    if (!hit && (rule.minSpeed !== undefined || rule.cooldown !== undefined)) fail(path, 'only hits accept minSpeed and cooldown');
    const min = hit ? Math.round(number(rule.minSpeed, path + '.minSpeed', 0, 4096) * 256) : 0;
    const cooldown = integer(rule.cooldown ?? 2, path + '.cooldown', 0, 255);
    const asset = identifier(rule.asset, path + '.asset');
    if (!children.has(asset)) {
      const value = Object.hasOwn(scene.assets, asset) && scene.assets[asset];
      const child = value?.recipe ?? value;
      if (!isObject(child) || child.format) fail(path + '.asset', 'choose a compiled child recipe');
      area += child.width * child.height * child.frames?.length;
      if (area > FRAME_AREA) fail(path, 'reaction assets exceed the scene pixel budget');
      try { children.set(asset, renderProject(child)); } catch (e) { throw errorAt('scene.assets.' + asset, e); }
    }
    const animation = identifier(rule.animation, path + '.animation');
    const child = children.get(asset);
    if (!Object.hasOwn(child.animations, animation) || child.animations[animation].loop)
      fail(path + '.animation', 'choose a one-shot child animation');
    const clip = child.animations[animation];
    const result = {
      rule, id, path, parent, min, cooldown, last: new Map(), child, clip,
      offset: point(rule.offset ?? [0, 0], path + '.offset'),
      anchor: point(rule.anchor, path + '.anchor'),
      behind: boolean(rule.behind ?? false, path + '.behind'),
      counts: { id, accepted: 0, filtered: 0, slow: 0, cooling: 0, outside: 0, clipped: 0 }
    };
    record.rules.push(result);
    return result;
  });
  return { sources, rules };
}

function accepts({ rule, min, cooldown, last, counts }, event, time, duration) {
  const names = [event.body, event.other];
  if ((rule.body !== undefined && !names.includes(rule.body)) || rule.except?.some(name => names.includes(name))) {
    counts.filtered++;
    return false;
  }
  if (time >= duration) { counts.outside++; return false; }
  if (rule.on === 'hit') {
    if (event.speed256 < min) { counts.slow++; return false; }
    const pair = event.first + '/' + event.second;
    if (event.frame - (last.get(pair) ?? -Infinity) <= cooldown) { counts.cooling++; return false; }
    last.set(pair, event.frame);
  }
  return true;
}

export function planReactions(scene, bindings, report, warnings) {
  const { sources, rules } = readBindings(scene, bindings);
  const duration = integer(scene.duration, 'scene.duration', 1, 60000);
  const assets = { ...scene.assets }, byPlacement = new Map();
  const names = new Set(scene.instances.map(p => p?.name));
  const events = [], summaries = [];
  let visits = 0;
  for (const { input, key, info, kinds, rules } of sources.values()) {
    const { recipe, breaks = [], hits, spray, warnings: notes } = kinds.has('spray')
      ? compileFluid(input, { recordSpray: true }) : compileBodies(input, {
      recordBreaks: kinds.has('break'), recordHits: kinds.has('hit')
    });
    assets[key] = recipe;
    for (const note of notes ?? []) warnings.push('scene.assets.' + key + ': ' + note);
    const log = spray ? spray.map(e => ({ ...e, kind: 'spray' })) :
      [...breaks.map(e => ({ ...e, kind: 'break' })), ...(hits?.events ?? []).map(e => ({ ...e, kind: 'hit' }))];
    log.sort((a, b) => a.frame - b.frame || (a.kind === b.kind ? a.sequence - b.sequence : a.kind === 'break' ? -1 : 1));
    summaries.push(spray ? { asset: key, spray: spray.length } :
      { asset: key, breaks: breaks.length, contactPoints: hits?.points ?? 0, pairFrames: hits?.events.length ?? 0 });
    const starts = [0];
    for (const frame of recipe.frames) starts.push(starts.at(-1) + frame.duration);
    for (const event of log) {
      const time = starts[event.frame];
      for (const binding of rules) {
        const { id, rule, parent, clip, path, behind, counts, child, anchor, offset } = binding;
        if (rule.on !== event.kind) continue;
        if (++visits > 1000000) fail(path, `over a million candidate visits at frame ${event.frame}`);
        if (!accepts(binding, event, time, duration)) continue;
        if (events.length + scene.instances.length >= 256)
          fail(path, `over 256 placements at frame ${event.frame}, including the original scene`);
        const end = time + clip.duration, scale = parent.scale;
        const at = event.at256.map((q, d) => parent.at[d] - (d ? parent.lift : 0) +
          (Math.round(q * info.subpixels / 256) - parent.anchor[d]) * scale + offset[d]);
        point(at, path + '.at');
        const name = `reaction-${events.length}`;
        if (names.has(name)) fail(path, `reserved placement "${name}" already exists`);
        const p = parent.placement;
        const placement = { name, asset: rule.asset, at, anchor, scale, hidden: true,
          ...(p.parallax !== undefined && { parallax: p.parallax }),
          sequence: [{ time, animation: rule.animation }, ...(end < duration ? [{ time: end, hide: true }] : [])] };
        if (!byPlacement.has(p)) byPlacement.set(p, { front: [], back: [] });
        byPlacement.get(p)[behind ? 'back' : 'front'].push(placement);
        const clipped = at.some((x, d) => x < anchor[d] * scale ||
          x + ((d ? child.height : child.width) - anchor[d]) * scale > (d ? scene.height : scene.width));
        if (clipped) counts.clipped++;
        counts.accepted++;
        events.push({ ...event, source: rule.source, binding: id, placement: name, time, end, at, ...(clipped && { clipped }) });
      }
    }
  }
  const instances = scene.instances.flatMap(p => {
    const group = byPlacement.get(p);
    return group ? [...group.back, p, ...group.front] : [p];
  });
  for (const { id, counts } of rules) if (counts.clipped)
    warnings.push(`${id}: ${counts.clipped} reaction canvases extend beyond the scene at camera origin. Check offset and anchor.`);
  report.reactions = { sources: summaries, bindings: rules.map(r => r.counts), visits, events };
  return { ...scene, assets, instances };
}
