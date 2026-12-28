// Optional event ledger for numbered frames. The held image and the
// advancing event clock have independent cursors. All ticks are integers.
// A frame reads the clip at frameTime, as the plan does, so a cue goes out
// on the frame that first shows its pose. One due a fraction of a millisecond
// after its frame starts is on time: its lateness is zero, never negative.
import { createHash } from 'node:crypto';
import { fail } from './core.js';
import { frameTime, frameAt, endsOnFrame } from './frame-rate.js';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const gcd = (a,b) => { while (b) [a,b] = [b,a%b]; return a; };
const path = 'sequence.events';
const limit = 65536;

// Caller supplies the exact plan used to encode the pictures. Occurrence
// numbers are unwrapped, even when two occurrences name the same drawing.
export function bakeEvents(plan, durations, { fps, loop = true, loops = 1, seconds, step = 1 }, cues = [], names) {
  const { numerator:n, denominator:d } = fps, unit = 1000*d, { count, pass, poses } = plan;
  const span = pass*n, target = span*loops, output = count*unit;
  const end = seconds === undefined ? pass*loops : Math.min(loop ? Infinity : pass*loops, Math.ceil(seconds*1000));
  const laps = Math.ceil(end/pass), starts = [];
  if (laps*durations.length > limit || laps*cues.length > limit) fail(path,'over 65,536 occurrences or events, shorten the delivery');
  let time = 0;
  for (const hold of durations) { starts.push(time); time += hold; }
  if (time !== pass || poses.length !== count || ![span,target,output,end*n].every(Number.isSafeInteger))
    fail(path,'inconsistent plan or unsafe integer clock');
  const reached = (laps-1)*durations.length + starts.filter(t => t < end - (laps-1)*pass).length;
  const selected = poses.map((position,k) => {
    const at = frameTime(Math.floor(k/step)*step, fps);
    return Math.min(laps-1, Math.floor(at/pass))*durations.length + position;
  });
  const shown = new Set(selected), omitted = [];
  for (let i=0;i<reached;i++) if (!shown.has(i)) omitted.push(i);
  const events = [], terminal = [];
  const ordered = cues.map((c,index) => {
    if (!Number.isSafeInteger(c.ms) || c.ms < 0 || c.ms >= pass) fail(path, 'cue outside source pass');
    return { ...c, index };
  }).sort((a,b) => a.ms-b.ms || (a.source < b.source ? -1 : a.source > b.source ? 1 : 0) ||
    (a.position ?? 0)-(b.position ?? 0) || a.index-b.index);
  for (let lap=0;lap<laps;lap++) for (const { ms, index, ...cue } of ordered) {
    const at = lap*pass + ms;
    if (at >= end) continue;
    const sample = frameAt(at, fps), visual = Math.ceil(sample/step)*step;
    const occurrence = lap*durations.length + (cue.position ?? findStart(starts, ms));
    const pulse = { ...cue, id: lap + '/' + index, at, occurrence };
    if (sample >= count) terminal.push(pulse);
    else {
      const next = visual < count ? visual : null, late = Math.max(0, sample*unit-at*n);
      events.push({ ...pulse, sample, late, lateMs: late/n,
        visual: next, visible: next !== null && (cue.end === undefined ? selected[next] === occurrence : frameTime(visual, fps) < lap*pass+cue.end) });
    }
  }
  const fit = endsOnFrame(pass, fps) && frameAt(pass, fps)%step === 0 ? 1 : unit*step/gcd(span,unit*step);
  return { version:1, rate:[n,d], step, count, passMs:pass, spanMs:end,
    exact: target%unit === 0, closes: frameTime(count, fps)%pass === 0 && count%step === 0,
    requestedCycles: frameTime(count, fps) === pass*loops, loopsThatFit: fit <= 1000 && fit*span/unit <= 18000 ? fit : null,
    ...(names && { names }), durations, occurrences:selected, omitted, events, terminal };
}

function findStart(starts, ms) {
  let a = 0, b = starts.length;
  while (a+1 < b) {
    const mid = (a+b) >> 1;
    if (starts[mid] <= ms) a = mid;
    else b = mid;
  }
  return a;
}

// A seek restores state without firing past pulses, including after a flush.
export function eventCursor(report) {
  const { events, terminal, count } = report;
  if (report.version !== 1 || !Number.isInteger(count) || count < 1 || count > 18000 ||
    !Array.isArray(events) || !Array.isArray(terminal) || events.length + terminal.length > limit ||
    events.some((c,i) => !Number.isInteger(c.sample) || c.sample < 0 || c.sample >= count || (i && events[i-1].sample > c.sample)))
    fail(path,'invalid event report');
  let previous = -1;
  function advance(to, seek) {
    if (!Number.isInteger(to) || to < 0 || to > count || (!seek && to < previous)) fail(path,'seek before reversing');
    const out = seek ? [] : events.filter(c => c.sample > previous && c.sample <= to);
    if (!seek && to === count && previous < count) out.push(...terminal);
    previous = to;
    return out;
  }
  return { advance: k => advance(k,false), seek: k => advance(k,true), flush: () => advance(count,false) };
}

export function readEvents(bytes, info) {
  if (!info.events || sha(bytes) !== info.events.sha256) fail(path,'stale event file');
  const report = JSON.parse(bytes);
  if (report.count !== info.frames || report.source !== info.events.source) fail(path,'wrong sequence');
  eventCursor(report);
  return report;
}

export function attachEvents(built, plan, holds, settings, data, cues, names) {
  const { info, files } = built;
  // Streamed simulations need the last skipped steps before terminal cues
  // are known. The writer requests members in insertion order.
  const add = () => {
    const list = typeof cues === 'function' ? cues() : cues;
    const report = bakeEvents(plan,holds,settings,list,names);
    const source = sha(JSON.stringify([1,data,settings,info.placement,list], (_,v) =>
      ArrayBuffer.isView(v) ? { type:v.constructor.name, hash:sha(new Uint8Array(v.buffer,v.byteOffset,v.byteLength)) } : v));
    const bytes = Buffer.from(JSON.stringify({ ...report, clip:info.name, source }) + '\n');
    if (bytes.length > 16777216) fail(path,'over 16 MiB of events');
    info.events = { file:'events.json', source, sha256:sha(bytes), omitted:report.omitted.length,
      dispatched:report.events.length, terminal:report.terminal.length, closes:report.closes, loopsThatFit:report.loopsThatFit };
    return bytes;
  };
  files.set('events.json', built.counted ? add : add());
}

// Scene exposures are the union of authored changes. Keep the original
// solver frame number separate from the index in this merged timeline.
export function sceneTimeline(scene, plan) {
  const times = new Set([0]), cues = [];
  let visits = 0;
  for (const p of scene.instances) {
    if (p.tilemap) continue;
    const asset = scene.assets[p.asset].recipe;
    const changes = [{ ...p, time:0 }, ...(p.sequence ?? [])];
    for (const [i,c] of changes.entries()) {
      const end = changes[i+1]?.time ?? scene.duration;
      if (c.time < scene.duration) times.add(c.time);
      if (!c.animation || (!i && p.hidden)) continue;
      const clip = asset.animations[c.animation];
      let t = c.time - (clip.loop ? (p.phase ?? 0)%clip.duration : (p.phase ?? 0));
      do {
        for (const f of clip.frames) {
          if (++visits > 1000000) fail(path,'over a million scene exposures');
          if (t >= end) break;
          if (t > c.time) times.add(t);
          t += asset.frames[f].duration;
        }
      } while (clip.loop && t < end);
    }
  }
  for (const e of plan?.reactions?.events ?? []) cues.push({ ...e, ms:e.time, name:e.binding });
  for (const r of plan?.fields?.routes ?? []) for (const e of r.requests)
    if (e.status === 'sent' && e.time < scene.duration) cues.push({ ...e, ms:e.time, source:r.from, kind:'puff', name:r.id });
  const starts = [...times].sort((a,b)=>a-b);
  return { holds: starts.map((t,i)=>(starts[i+1] ?? scene.duration)-t), cues };
}
