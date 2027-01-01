// Exact video frame rates and recipe timing on a video grid. Keep numerator and denominator as
// integers until a value is rounded for display. Validation, sequence export, event files, cue grids and scenes all
// read a clip at frameTime, so they give one account of which pose a video frame shows.
import { fail } from './raster.js';

const NTSC = { '23.976': [24000, 1001], '23.98': [24000, 1001], '29.97': [30000, 1001], '59.94': [60000, 1001], '119.88': [120000, 1001] };
const gcd = (a, b) => { while (b) [a, b] = [b, a % b]; return a; };

// A frame rate as { numerator, denominator, label }. Accepts 30, "25", "29.97" (the NTSC rates mean n000/1001),
// decimals such as 12.5, and fractions such as "30000/1001".
export function parseFrameRate(value, path = 'sequence.fps') {
  const text = String(value).trim(), fraction = /^(\d{1,7})\/(\d{1,7})$/.exec(text), decimal = /^\d{1,3}(\.\d{1,3})?$/.exec(text);
  let numerator, denominator;
  if (NTSC[text]) [numerator, denominator] = NTSC[text];
  else if (fraction) [numerator, denominator] = [Number(fraction[1]), Number(fraction[2])];
  else if (decimal) { denominator = [1, 10, 100, 1000][decimal[1]?.length - 1 || 0]; numerator = Math.round(Number(text) * denominator); }
  else fail(path, 'expected a frame rate such as 24, 25, 29.97, 30, 60 or 30000/1001');
  if (!numerator || !denominator || numerator > 240 * denominator) fail(path, 'expected a frame rate above 0 and up to 240 frames per second');
  const shared = gcd(numerator, denominator);
  numerator /= shared; denominator /= shared;
  return { numerator, denominator, label: denominator === 1 ? String(numerator) : NTSC[text] ? text : `${numerator}/${denominator}` };
}

// The moment of a clip that video frame `frame` shows, in whole milliseconds: its start, frame × 1000 × denominator /
// numerator ms, rounded up. A recipe's times are whole milliseconds, so a pose meant for the video frame at 66.67 ms is
// written as 67 and has to count as there. Rounded up, any whole-millisecond rounding of a clip with one pose a video
// frame (33, 34, 33 at 30 fps) shows every pose once. A rate whose frames are whole milliseconds rounds nothing.
export const frameTime = (frame, { numerator, denominator }) => Math.floor((frame * 1000 * denominator + numerator - 1) / numerator);
// The first video frame that shows the clip at `ms` (a whole number) or later; also how many frames start before `ms`.
export const frameAt = (ms, { numerator, denominator }) => ms < 1 ? 0 : Math.floor((ms - 1) * numerator / (1000 * denominator)) + 1;

// Whether a clip of `ms` ends where a video frame starts, by the same reading: repeated from there, its first pose is
// due on that frame, so the loop closes with no pose cut or held.
export const endsOnFrame = (ms, rate) => frameTime(frameAt(ms, rate), rate) === ms;

// How a project's timing sits on the frame grid of a video at `fps`, without making the sequence: the frames whose
// durations are not whole video frames, and for each animation which positions a sequence would lengthen, shorten or
// never show, and whether one pass ends on the grid. Video frame j shows the pose active at frameTime(j), as in
// planSequence; counts are exact integer arithmetic. Stills have no animation, so only their frames are measured.
export function frameGrid(project, fps, path = 'validate.fps') {
  const rate = parseFrameRate(fps, path), { numerator, denominator } = rate, unit = 1000 * denominator, frameMs = unit / numerator;
  const round = value => Math.round(value * 1000) / 1000, round6 = value => Math.round(value * 1e6) / 1e6;
  const offGrid = project.frames.filter(frame => frame.duration * numerator % unit).map(frame => ({ frame: frame.name, duration: frame.duration, videoFrames: round6(frame.duration * numerator / unit) }));
  const animations = {}, notes = [];
  for (const [name, animation] of Object.entries(project.stills ? {} : project.animations)) {
    const changed = [], neverShown = [];
    let start = 0;
    for (const [position, index] of animation.frames.entries()) {
      const { name: frame, duration } = project.frames[index], shown = frameAt(start + duration, rate) - frameAt(start, rate);
      if (!shown) neverShown.push({ position, frame, duration });
      else if (shown * unit !== duration * numerator) changed.push({ position, frame, wanted: duration, got: round(shown * frameMs), videoFrames: shown });
      start += duration;
    }
    const closes = endsOnFrame(animation.duration, rate);
    let loopsThatFit = null;
    for (let n = 2; n <= 240 && !closes && loopsThatFit === null; n++) if (n * animation.duration * numerator % unit === 0) loopsThatFit = n;
    animations[name] = { duration: animation.duration, loop: animation.loop, videoFrames: round6(animation.duration * numerator / unit), closes, ...(loopsThatFit && { loopsThatFit }), ...(changed.length && { changed }), ...(neverShown.length && { neverShown }) };
    const problems = [changed.length && `${changed.length} position${changed.length === 1 ? ' changes' : 's change'} length`, neverShown.length && `${neverShown.length} ${neverShown.length === 1 ? 'is' : 'are'} never shown`, animation.loop && !closes && `the loop does not close on the grid${loopsThatFit ? ` (${loopsThatFit} loops do)` : ''}`].filter(Boolean);
    if (problems.length) notes.push(`${name}: ${problems.join(', ')}.`);
  }
  if (offGrid.length) notes.unshift(`${offGrid.length} of ${project.frames.length} frame durations are not whole video frames of ${round(frameMs)} ms; at integer milliseconds, whole frames at ${rate.label} fps are multiples of ${unit / gcd(unit, numerator)} ms.`);
  return { fps: rate.label, numerator, denominator, frameMs: round(frameMs), offGrid, ...(!project.stills && { animations }), notes };
}
