// Standalone companion to player.js. Use drawFrame with the returned frame
// and root. World coordinates and marker offsets here are native pixels.
// A player's progress belongs to this instance alone.
function check(ok, reason) {
  if (!ok) throw new Error('Motion track: ' + reason);
}

const tick = n => Number.isSafeInteger(n) && n >= 0;
const pair = v => Array.isArray(v) && v.length === 2 && v.every(Number.isFinite);

// Verify the actual file bytes before parsing. Get id from a trusted build.
// A changed cue invalidates the digest even when the art looks identical.
export async function readClipTrack(bytes, atlas, sheet, id) {
  async function sha(buffer) {
    const digest = await globalThis.crypto.subtle.digest('SHA-256', buffer);
    return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2,'0')).join('');
  }
  check(await sha(bytes) === id, 'source or settings changed');
  const value = JSON.parse(new TextDecoder().decode(bytes));
  check(value.binding?.atlas === await sha(atlas) && value.binding?.sheet === await sha(sheet), 'stale atlas or sheet');
  createClipPlayer(value);
  return value;
}

export function createClipPlayer(input, { mode = 'time', root, flipX = false, holdRoot = false } = {}) {
  const track = structuredClone(input);
  const { version, loop, duration, cues, intervals, entries, travel } = track;
  check(version === 1 && typeof loop === 'boolean' && Array.isArray(entries) && entries.length && entries.length <= 4096,
    'expected version 1 and 1–4096 occurrences');
  check(mode === 'time' || mode === 'distance' && travel, 'expected time, or distance with a travel table');
  check(Array.isArray(cues) && Array.isArray(intervals) && cues.length + intervals.length <= 256, 'invalid cues');
  const distance = mode === 'distance', starts = [];
  let time = 0, total = 0, plants = 0;
  if (travel) check(travel.unitsPerPixel === 256 && [1,-1].includes(travel.direction) &&
    Array.isArray(travel.steps) && travel.steps.length === entries.length, 'invalid travel');
  for (const [i, e] of entries.entries()) {
    check(e.ms === time && tick(e.hold) && e.hold && typeof e.frame === 'string' && pair(e.anchor) &&
      Array.isArray(e.contacts) && e.contacts.length <= 64, 'invalid occurrence ' + i);
    starts.push(distance ? total : time);
    time += e.hold;
    if (travel) {
      const step = travel.steps[i];
      check(tick(step) && step, 'expected a positive Q8 step');
      total += step;
    }
    const prev = i ? entries[i-1] : loop ? entries.at(-1) : null;
    for (const [j,name] of e.contacts.entries()) {
      check(typeof name === 'string' && (!j || e.contacts[j-1] < name) && pair(e.points?.[name]), 'invalid contact');
      if (prev && !prev.contacts.includes(name)) {
        check(cues.some(c => c.kind === 'plant' && c.position === i && c.name === name), 'missing plant');
        plants++;
      }
    }
  }
  check(tick(time) && time === duration && tick(total) && (!travel || travel.total === total), 'invalid totals');
  check(plants === cues.filter(c => c.kind === 'plant').length, 'extra plant');
  for (const [i, c] of [...cues,...intervals].entries()) {
    const e = entries[c.position], marker = c.kind === 'plant' ? c.name : c.marker;
    check(tick(c.position) && e && e.ms === c.ms && e.frame === c.frame && typeof c.name === 'string', 'bad cue association');
    check(marker ? pair(c.at) && c.at.every((n,j) => n === e.points?.[marker]?.[j]) : c.at === undefined, 'stale point');
    if (i < cues.length) check(['plant','cue'].includes(c.kind) && (!i || cues[i-1].ms <= c.ms), 'unordered cues');
    else check(tick(c.until) && c.until > c.position && c.until <= entries.length, 'invalid interval');
  }
  const period = distance ? total : duration, sign = flipX ? -1 : 1;
  const origin = value => {
    const r = root ? root(value) : [sign * (distance ? travel.direction * value / 256 : (track.speed ?? 0) * value / 1000), 0];
    check(pair(r), 'expected root [x,y]');
    return r.slice();
  };
  const point = (e, at, [x,y]) => [x + sign * (at[0] - e.anchor[0]), y + at[1] - e.anchor[1]];
  function sample(value) {
    check(tick(value), 'expected a nonnegative integer');
    const lap = loop ? Math.floor(value / period) : 0, offset = value - lap * period;
    let i = 0;
    while (i + 1 < starts.length && starts[i+1] <= offset) i++;
    const e = entries[i], actor = origin(value);
    const drawn = holdRoot && e.contacts.length ? origin(lap * period + starts[i]) : actor;
    const points = Object.fromEntries(Object.entries(e.points).map(([k,v]) => [k, point(e,v,drawn)]));
    const active = intervals.filter(c => i >= c.position && i < c.until && (!c.marker || Object.hasOwn(points,c.marker)));
    return { lap, position: i, frame: e.frame, actor, drawn, points, contacts: e.contacts.slice(), active: active.map(c => c.name) };
  }
  function batch(from, to) {
    check(tick(to) && to >= from, 'advance forward or use seek');
    if (!cues.length || from === to) return [];
    const first = loop && from >= 0 ? Math.floor(from / period) : 0, last = loop ? Math.floor(to / period) : 0;
    check((last - first - 1) * cues.length <= 256, 'over 256 cues');
    const found = [];
    for (let lap = first; lap <= last; lap++) for (const [index,c] of cues.entries()) {
      const absolute = lap * period + starts[c.position];
      if (absolute > from && absolute <= to) {
        check(found.length < 256, 'over 256 cues');
        found.push({ ...c, lap, absolute, id: lap + '/' + index, occurrence: lap + '/' + c.position });
      }
    }
    return found.map(c => {
      const snapshot = origin(c.absolute);
      return { ...structuredClone(c), root: snapshot, ...(c.at && { world: point(entries[c.position], c.at, snapshot) }) };
    });
  }
  let cursor = 0, fresh = true;
  function move(to, events) {
    const state = sample(to);
    cursor = to;
    fresh = false;
    return { ...state, events };
  }
  return {
    sample,
    start: () => move(cursor, fresh ? batch(-1, 0) : []),
    seek: to => move(to, []),
    advance: to => move(to, batch(cursor,to))
  };
}
