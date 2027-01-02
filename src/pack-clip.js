// Timing and GIF preparation for both packed bundles and single animations. Keep the direct path
// independent of atlas import, recipe rendering and multi-file game exports.
import { fail, largestScale } from './raster.js';
import { boolean } from './source-fields.js';
import { animationGIF, gifBackground } from './gif.js';
import { packGIFColors } from './pack-colors.js';
import { parseFrameRate } from './frame-rate.js';

const GIF_PIXELS = 67108864;

// Import repairs duplicate names. Packing must preserve them to match each clip to its source.
export function checkClipNames(animations) {
  const seen = new Map();
  for (const key of Object.keys(animations)) {
    const lower = key.toLowerCase();
    if (seen.has(lower)) fail('pack', 'animation names must be unique ignoring case: ' + seen.get(lower) + ' and ' + key);
    seen.set(lower, key);
  }
}

export function checkDither({ dither = false, background }) {
  boolean(dither, 'dither');
  if (dither && background !== undefined && background !== 'transparent') fail('dither', 'choose GIF dithering or an opaque background, not both');
}

// The packed paths have one occurrence of each native frame. A single-file caller must
// report any failure, while a bundle can keep its sheet and say which GIF was omitted.
export function packedGIF(project, key, { scale, autoScale, background, dither = false, exact = false, bundled = false }) {
  const { width, height } = project, { frames } = project.animations[key], notes = [];
  const label = bundled ? `gifs/${key}.gif` : 'GIF';
  const fits = scale ?? Math.max(1, largestScale(frames.length * width * height, GIF_PIXELS, autoScale + 1));
  // A recipe with fewer than 256 colours has room for transparency or a background in every frame.
  const prepared = dither || !exact
    ? packGIFColors(project, project.animations[key], gifBackground(background, project.palette), dither) : null;
  const gif = animationGIF(prepared?.project ?? project, key, { scale: fits, background: prepared ? undefined : background });
  if (prepared?.dithered) notes.push(`${label} uses ordered dithering for ${prepared.dithered} partly transparent pixel${prepared.dithered === 1 ? '' : 's'} at native resolution.`);
  if (prepared?.reduced) notes.push(`${label} shows close colours, at most 255, in ${prepared.reduced} of ${frames.length} frames.${bundled ? ' The sheet and frames keep every colour.' : ''}`);
  for (const note of gif.notes) notes.push(`${label}: ${note}`);
  return { ...gif, notes };
}

// How long frames stay: `timing` is { walk: 90, attack: [80, 40, 120], jump: { ms: 80, loop: false } }, `fps` one rate for
// the rest, 10 a second when neither says.
export function timed(animations, { timing = {}, fps } = {}) {
  checkClipNames(animations);
  if (!timing || typeof timing !== 'object' || Array.isArray(timing)) fail('timing', 'expected { "walk": 90, "attack": [80, 40, 120], "jump": { "ms": 80, "loop": false } }, times in milliseconds');
  for (const key of Object.keys(timing)) if (!Object.hasOwn(animations, key)) fail(`timing.${key}`, `the folder has no animation of that name; it has ${Object.keys(animations).join(', ')}`);
  const rate = fps === undefined ? { numerator: 10, denominator: 1 } : parseFrameRate(fps, 'fps');
  return Object.fromEntries(Object.entries(animations).map(([key, a]) => {
    const own = timing[key], given = own && typeof own === 'object' && !Array.isArray(own) ? own : { ms: own };
    for (const field of Object.keys(given)) if (field !== 'ms' && field !== 'loop') fail(`timing.${key}.${field}`, 'expected ms and loop only');
    if (given.loop !== undefined && typeof given.loop !== 'boolean') fail(`timing.${key}.loop`, 'expected true or false');
    if (Array.isArray(given.ms) && given.ms.length !== a.frames.length) fail(`timing.${key}`, `${given.ms.length} times for ${a.frames.length} frames; give one time for each, or one number for all`);
    const start = i => Math.floor((2 * i * 1000 * rate.denominator + rate.numerator) / (2 * rate.numerator));
    return [key, { ...a, ms: given.ms ?? a.frames.map((_, i) => start(i + 1) - start(i)), ...(given.loop !== undefined && { loop: given.loop }) }];
  }));
}
