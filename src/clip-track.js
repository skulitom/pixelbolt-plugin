// Native, untrimmed occurrences for optional motion delivery. Metadata supplies
// contact state. The rendered frame owns its final pivot and marker positions.
import { fail } from './core.js';
import { fields, integer, number, boolean, identifier } from './source-fields.js';
import { contactTrack } from './contact-track.js';

function score(entries, loop, direction, increments) {
  // Start a wrapping plant just after the last lift. An always planted
  // marker also tests the first sample of the following cycle.
  const prefix = [0];
  for (const v of increments) prefix.push(prefix.at(-1) + v);
  const length = entries.length, cycle = prefix.at(-1);
  let x = 0, y = 0, canvasY = 0, rounded = 0, longestHold = 0, spans = 0;
  for (const name of new Set(entries.flatMap(e => e.contacts))) {
    const active = entries.map(e => e.contacts.includes(name));
    const off = active.indexOf(false), first = loop && off >= 0 ? off + 1 : 0;
    let min, max;
    for (let j = first; j < length + first + Number(loop && off < 0); j++) {
      const k = j % length, { frame } = entries[k];
      if (!active[k]) { min = null; continue; }
      const [px, py] = frame.points[name], [ax, ay] = frame.anchor ?? [0,0];
      const world = direction * (prefix[k] + (j >= length ? cycle : 0)) + px - ax;
      const values = [world, py - ay, py, Math.round(world)];
      longestHold = Math.max(longestHold, increments[k]);
      if (!min) { min = values.slice(); max = values.slice(); spans++; }
      for (let a = 0; a < values.length; a++) {
        min[a] = Math.min(min[a], values[a]);
        max[a] = Math.max(max[a], values[a]);
      }
      x = Math.max(x, max[0] - min[0]);
      y = Math.max(y, max[1] - min[1]);
      canvasY = Math.max(canvasY, max[2] - min[2]);
      rounded = Math.max(rounded, max[3] - min[3]);
    }
  }
  return { cycle, spans, x, y, canvasY, rounded, longestHold };
}

function travelFor(entries, clip, speed, settings, track) {
  const { steps, direction } = settings;
  if (steps !== undefined) {
    if (settings.travel !== undefined || !Array.isArray(steps) || steps.length !== entries.length || ![1,-1].includes(direction))
      fail('motionTrack.steps', 'give one positive Q8 step per occurrence and direction 1 or -1, omit travel');
    let total = 0;
    for (const [i, step] of steps.entries()) total += integer(step, `motionTrack.steps[${i}]`, 1, 67108864);
    return { steps: steps.slice(), direction, unitsPerPixel: 256, total, authored: true };
  }
  if (direction !== undefined) fail('motionTrack.direction', 'only for explicit steps');
  if (!boolean(settings.travel ?? false, 'motionTrack.travel')) return;
  const reasons = [];
  if (!clip.loop || !speed) reasons.push('needs a loop with signed horizontal speed');
  if (entries.some(e => !e.frame.anchor)) reasons.push('missing pivot');
  if (entries.some(e => Math.abs(speed) * e.frame.duration * 256 / 1000 < 1)) reasons.push('below Q8 precision');
  if (reasons.length) { track.fallback = reasons; return; }
  const { travel } = contactTrack(entries, true, clip.duration, speed, { travel: true });
  const nominal = entries.map(e => Math.abs(speed) * e.frame.duration / 1000);
  const baseline = score(entries, true, travel.direction, nominal);
  const fitted = score(entries, true, travel.direction, travel.steps.map(s => s / 256));
  track.fit = { baseline, fitted, air: travel.air, conflicts: travel.conflicts, clamps: travel.clamps };
  if (travel.air === entries.length || !track.cues.length) reasons.push('no measured stride');
  if (travel.conflicts) reasons.push('contradictory planted markers');
  if (fitted.x > baseline.x + 1e-9) reasons.push('worse horizontal drift');
  if (reasons.length) { track.fallback = reasons; return; }
  return travel;
}

export function clipTrack(project, settings) {
  fields(settings, ['animation','metadata','contacts','speed','travel','direction','steps','cues'], 'motionTrack');
  const key = identifier(settings.animation, 'motionTrack.animation'), clip = project.animations[key];
  if (!Object.hasOwn(project.animations, key) || clip.frames.length > 4096 || project.stills)
    fail('motionTrack.animation', 'choose a named clip of up to 4096 occurrences');
  const { contacts, metadata } = settings;
  if (contacts !== undefined && (metadata !== undefined || !Array.isArray(contacts) || contacts.length !== clip.frames.length))
    fail('motionTrack.contacts', 'supply one array per occurrence or use pose metadata');
  const anim = metadata?.animations?.[key];
  if (metadata !== undefined && (metadata?.format !== 'pixelforge-pose-metadata' || metadata.version !== 1 ||
      !Array.isArray(anim?.entries) || anim.entries.length !== clip.frames.length || anim.loop !== clip.loop))
    fail('motionTrack.metadata', `need matching pose metadata for ${key}`);
  let start = 0, points = 0;
  const roles = new Set();
  const entries = clip.frames.map((index, position) => {
    const frame = project.frames[index], record = anim?.entries[position], path = `motionTrack.${key}[${position}]`;
    if (anim && (record?.frame !== frame.name || record.position !== position || record.start !== start || record.duration !== frame.duration))
      fail(path, 'stale metadata, recompile the selected clip');
    if ((points += Object.keys(frame.points ?? {}).length) > 65536) fail(path, 'over 65,536 marker occurrences');
    const down = contacts ? contacts[position] : anim ? record.contacts : [];
    if (!Array.isArray(down) || down.length > 64 || new Set(down).size !== down.length)
      fail(path, 'expected distinct contacts, including [] when airborne');
    for (const name of down) {
      if (roles.add(name).size > 64) fail(path, 'over 64 distinct planted markers in the clip');
      if (typeof name !== 'string' || !Object.hasOwn(frame.points ?? {}, name)) fail(path, `missing point ${name} on ${frame.name}`);
      if (record) {
        const at = Array.isArray(record.markers) && record.markers.find(m => m?.name === name)?.at;
        if (!Array.isArray(at) || frame.points[name].some((v,d) => v !== at[d] - (metadata.resized?.offset?.[d] ?? 0)))
          fail(path, `stale marker ${name}`);
      }
    }
    const e = { frame, position, start, contacts: down.slice().sort(), markers: down.map(name => ({ name, at: frame.points[name] })) };
    start += frame.duration;
    return e;
  });
  const speed = number(settings.speed ?? anim?.speed ?? 0, 'motionTrack.speed', -4096, 4096);
  const track = { version: 1, animation: key, ...contactTrack(entries, clip.loop, clip.duration, speed, {}), speed };
  const travel = travelFor(entries, clip, speed, settings, track);
  if (travel) track.travel = travel;
  const cues = settings.cues ?? [];
  if (!Array.isArray(cues) || cues.length + track.cues.length > 256) fail('motionTrack.cues', 'up to 256 cues including plants');
  track.cues = track.cues.map(c => ({ ...c, kind: 'plant' }));
  track.intervals = [];
  for (const [i, cue] of cues.entries()) {
    const path = `motionTrack.cues[${i}]`;
    fields(cue, ['name','position','marker','until'], path);
    const name = identifier(cue.name, path + '.name'), position = integer(cue.position, path + '.position', 0, entries.length - 1);
    const { frame, start: ms } = entries[position];
    const marker = cue.marker === undefined ? undefined : identifier(cue.marker, path + '.marker');
    if (marker && !Object.hasOwn(frame.points ?? {}, marker)) fail(path, `unknown point on ${frame.name}`);
    const record = { name, position, ms, frame: frame.name, ...(marker && { marker, at: frame.points[marker] }) };
    if (cue.until === undefined) track.cues.push({ ...record, kind: 'cue' });
    else track.intervals.push({ ...record, until: integer(cue.until, path + '.until', position + 1, entries.length) });
  }
  track.cues.sort((a,b) => a.ms - b.ms);
  track.entries = entries.map(({ frame, start, contacts }) => ({
    frame: frame.name, ms: start, hold: frame.duration, anchor: frame.anchor ?? [0,0], points: frame.points ?? {}, contacts
  }));
  return track;
}
