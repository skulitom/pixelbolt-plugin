// Optional export for a player's forward clock. A contact is state. A plant is
// an edge, tied to an occurrence even when a frame is used twice. Distance is
// an independent horizontal estimate at exposure starts, never a retiming.
import { fail } from './core.js';
import { cueGrid } from './trail-view.js';

export function contactTrack(entries, loop, duration, speed, options) {
  for (const key of Object.keys(options))
    if (!['contacts', 'travel', 'fps'].includes(key)) fail('track.' + key, 'unknown contact option');
  if (options.travel !== undefined && typeof options.travel !== 'boolean') fail('track.travel', 'expected true or false');
  if (options.travel && (!loop || !speed)) fail('track.travel', 'choose a loop with nonzero signed speed');
  const cues = [],
    steps = [],
    direction = Math.sign(speed);
  const place = (e, name) => e.markers.find((m) => m.name === name).at;
  const dx = (e, name) => place(e, name)[0] - (e.frame.anchor?.[0] ?? 0);
  if (entries.some((e) => !e.contacts)) fail('track.contacts', 'every pose needs explicit contacts, including [] when airborne');
  let total = 0,
    air = 0,
    conflicts = 0, clamps = 0;
  for (const [i, e] of entries.entries()) {
    const prev = i ? entries[i - 1] : loop ? entries.at(-1) : null;
    if (prev)
      for (const name of e.contacts.slice().sort())
        if (!prev.contacts.includes(name)) {
          if (cues.length === 256) fail('track.contacts', 'more than 256 onsets, shorten the clip');
          cues.push({ ms: e.start, position: i, frame: e.frame.name, name, at: place(e, name) });
        }
    if (!options.travel) continue;
    const next = entries[(i + 1) % entries.length];
    const planted = e.contacts.filter((name) => next.contacts.includes(name));
    const observed = planted.map((name) => direction * (dx(e, name) - dx(next, name)));
    const nominal = (Math.abs(speed) * e.frame.duration) / 1000;
    const estimate = observed.length ? (Math.max(...observed) + Math.min(...observed)) / 2 : nominal;
    if (!observed.length) air++;
    else if (Math.max(...observed) !== Math.min(...observed)) conflicts++;
    if (estimate < nominal * 0.5 || estimate > nominal * 1.5) clamps++;
    const delta = Math.round(256 * Math.max(nominal * 0.5, Math.min(nominal * 1.5, estimate)));
    if (!delta) fail('track.travel', 'travel is below 1/256 pixel precision, increase speed or duration');
    steps.push(delta);
    total += delta;
  }
  const result = { loop, duration, cues };
  if (options.travel) result.travel = { direction, unitsPerPixel: 256, steps, total, air, conflicts, clamps };
  if (options.fps !== undefined)
    result.grid = cueGrid(
      entries.map((e) => ({ ms: e.start, position: e.position, hold: e.frame.duration })),
      duration,
      options.fps,
      cues
    );
  return result;
}

// Forward unwrapped time. Splitting an update into two never duplicates a cue.
// At startup, seeking and scrubbing, the player decides whether to dispatch.
export function crossedContacts({ cues, duration, loop }, from, to) {
  if (
    ![from, to, duration].every(Number.isSafeInteger) ||
    from < 0 ||
    to < from ||
    duration < 1 ||
    !Array.isArray(cues) ||
    cues.length > 256 ||
    cues.some((c, i) => !Number.isSafeInteger(c?.ms) || c.ms < 0 || c.ms >= duration || (i && c.ms < cues[i - 1].ms))
  )
    fail('contacts', 'expected ordered cues and a forward interval in whole milliseconds');
  if (!cues.length || from === to) return [];
  const first = loop ? Math.floor(from / duration) : 0,
    last = loop ? Math.floor(to / duration) : 0;
  if ((last - first - 1) * cues.length > 256) fail('contacts', 'over 256 events, split the update');
  const out = [];
  for (let lap = first; lap <= last; lap++)
    for (const cue of cues) {
      const absolute = lap * duration + cue.ms;
      if (absolute <= from || absolute > to) continue;
      if (out.length === 256) fail('contacts', 'over 256 events, split the update');
      out.push({ ...cue, lap, absolute });
    }
  return out;
}
