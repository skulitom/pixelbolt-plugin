// What a solid baked at several headings shares, a stack so far (stack.js): names for the
// headings, an animation's frames, times and headings, and the name each animation has at each heading. `path` is where
// the source starts ("stack"), so an error names the field as the author wrote it.
import { fail, isObject, portableName } from './core.js';
import { fields, integer, boolean } from './authoring.js';

export function readHeadingList(headings, path) {
  if (!Array.isArray(headings) || !headings.length || headings.length > 256 || new Set(headings).size !== headings.length) fail(path, 'expected 1–256 distinct angles in degrees');
  headings.forEach((heading, i) => integer(heading, `${path}[${i}]`, 0, 359));
  return headings;
}

// Names for headings, which an animation's frames and its animation at each heading take in place of the degrees.
export function readDirections(source, path) {
  const directions = new Map();
  if (source === undefined) return directions;
  if (!isObject(source) || Object.keys(source).length > 64) fail(path, 'expected up to 64 names, each with a heading in degrees');
  for (const [name, heading] of Object.entries(source)) {
    portableName(name, `${path}.${name}`);
    integer(heading, `${path}.${name}`, 0, 359);
    if (directions.has(heading)) fail(`${path}.${name}`, `heading ${heading} is already named ${directions.get(heading)}`);
    directions.set(heading, name);
  }
  return directions;
}

// One animation's length, times, loop and headings; `extra` names the fields its format keys the motion with.
export function readClip(name, clip, path, extra, { duration, headings }) {
  portableName(name, path);
  if (name === 'turn') fail(path, 'turn is the animation of the headings; choose another name');
  fields(clip, ['frames', 'duration', 'durations', 'loop', 'headings', ...extra], path);
  const count = integer(clip.frames, `${path}.frames`, 1, 256);
  if (clip.duration !== undefined && clip.durations !== undefined) fail(`${path}.durations`, 'give duration, for every frame, or durations, one for each frame; not both');
  const durations = clip.durations ?? Array(count).fill(integer(clip.duration ?? duration, `${path}.duration`, 1, 60000));
  if (!Array.isArray(durations) || durations.length !== count) fail(`${path}.durations`, `expected ${count} durations, one for each frame`);
  durations.forEach((ms, i) => integer(ms, `${path}.durations[${i}]`, 1, 60000));
  return { name, count, durations, headings: readHeadingList(clip.headings ?? headings, `${path}.headings`), loop: boolean(clip.loop ?? true, `${path}.loop`) };
}

// Every animation at every heading it is given, `<name>-<heading>` or `<name>-<direction>`. Generated frame names end in
// a numeric index, so distinct prefixes and a valid longest name cover every frame.
export function clipVariants(clips, directions, path) {
  const variants = [], names = new Set();
  for (const clip of clips) for (const heading of clip.headings) {
    const name = `${clip.name}-${directions.get(heading) ?? heading}`, last = `${name}-${clip.count - 1}`;
    if (last.length > 64) fail(`${path}.${clip.name}`, `its frame ${last} has a name longer than 64 characters; shorten the animation's name${directions.has(heading) ? " or the direction's" : ''}`);
    const key = name.toLowerCase();
    if (names.has(key)) fail(path, `two animations make the name ${name}-0 (names must be unique ignoring case); rename one of them or a direction`);
    names.add(key);
    variants.push({ clip, heading, name });
  }
  return variants;
}

// The way a subject's front (its +y side) points on screen at a camera angle, as the recipe's `headings.toward` has it.
export function facingOnScreen([c, s], squash) {
  const x = -s, y = c * squash, length = Math.sqrt(x * x + y * y);
  return length ? [Math.round(x / length * 10000) / 10000 + 0, Math.round(y / length * 10000) / 10000 + 0] : [0, 1];
}
