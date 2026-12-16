// Image sequences for video editors: one numbered PNG per video frame at a constant frame rate, on a canvas of the
// video's size. Editors read these directly and keep the alpha; nothing here encodes video. Timing is exact integer
// arithmetic on the frame rate as a fraction, so 29.97 means 30000/1001 and a sequence is the same on every machine.
// Separate powder poses own their encoded bytes, including when consecutive poses draw the same pixels.
import { optionColor, fillColor, fail, stillsHaveNoAnimation, hasDrawing, displayPixels } from './core.js';
import { renderScene, SCENE_SIDE, SCENE_AREA } from './scene.js';
import { bodiesFrames } from './bodies.js';
import { powderFrames } from './powder.js';
import { asyncPlacedPNGEncoder, canvasPNGEncoder, enlargedRowPNGEncoder, encodePlacedPNG } from './png.js';
import { parseFrameRate } from './frame-rate.js';
import { attachEvents, sceneTimeline } from './bake-events.js';
export { parseFrameRate, frameGrid } from './frame-rate.js';

// Two concurrent PNGs own their uncompressed scanlines until zlib finishes. Larger
// placements use the synchronous encoder so the second canvas cannot raise the process peak.
const PAIRED_SCANLINE_BYTES = 18 * 1024 * 1024;
export const MAX_SEQUENCE_FRAMES = 18000;
const MAX_UNIQUE_PIXELS = 4294967296;
// The most grid pixels of different frames a repeated falling-sand clip shows: sixteen times what a recipe holds.
const REPEATED_PIXELS = 67108864;
// A sequence canvas is at most SEQUENCE_SIDE a side and SEQUENCE_CANVAS_PIXELS in all (placeSprite); mcp.js's
// SEQUENCE_PIXELS is another thing, a whole clip's budget. The studio's Frames dialog keeps a copy of both in studio.js
// sequenceScale, since the studio cannot load this module, and test/interfaces.test.js holds the copy equal.
export const SEQUENCE_SIDE = 4096, SEQUENCE_CANVAS_PIXELS = 16777216;
export const VIDEO_SIZES = { '720p': [1280, 720], '1080p': [1920, 1080], '1440p': [2560, 1440], '4k': [3840, 2160], vertical: [1080, 1920], square: [1080, 1080] };
const ALIGN = { 'top-left': [0, 0], top: [1, 0], 'top-right': [2, 0], left: [0, 1], center: [1, 1], right: [2, 1], 'bottom-left': [0, 2], bottom: [1, 2], 'bottom-right': [2, 2] };
const integerOption = (value, path, min, max) => { if (!Number.isInteger(value) || value < min || value > max) fail(path, `expected a whole number from ${min} to ${max}`); return value; };

// Which pose each video frame shows. `durations` are the poses of one pass in milliseconds. A video frame shows the
// pose that is active at the moment the frame starts; `step` holds every sampled frame for that many video frames
// ("on twos" is step 2). Returns the pose index per frame and what the frame grid did to each pose's length.
export function planSequence(durations, { fps, loop = true, loops = 1, seconds, step = 1 } = {}, path = 'sequence') {
  const { numerator, denominator } = fps ?? {};
  if (![numerator, denominator].every(x => Number.isInteger(x) && x >= 1 && x <= 9999999) || numerator > 240 * denominator)
    fail(path + '.fps', 'expected an exact rate up to 240 fps');
  if (!Array.isArray(durations) || !durations.length || durations.length > 65536 || durations.some(t => !Number.isSafeInteger(t) || t < 1))
    fail(path, 'expected 1–65,536 positive whole millisecond holds');
  const pass = durations.reduce((sum, ms) => sum + ms, 0);
  integerOption(loops, `${path}.loops`, 1, 1000); integerOption(step, `${path}.step`, 1, 60);
  if (seconds !== undefined && (typeof seconds !== 'number' || !(seconds > 0) || seconds > 3600)) fail(`${path}.seconds`, 'expected a length in seconds above 0 and up to 3600');
  // Lengths are compared as integers scaled by the frame rate: frame k starts at k * 1000 * denominator / numerator ms.
  const unit = 1000 * denominator, passUnits = pass * numerator, wanted = loops * passUnits;
  if (!Number.isSafeInteger(wanted)) fail(path, 'timing product exceeds safe integer range');
  const count = seconds === undefined ? Math.ceil(wanted / unit) : Math.max(1, Math.round(seconds * numerator / denominator));
  if (count > MAX_SEQUENCE_FRAMES) fail(path, `${count} frames exceed the limit of ${MAX_SEQUENCE_FRAMES}; lower the frame rate, the loops or the seconds`);
  const starts = []; let elapsed = 0;
  for (const ms of durations) { starts.push(elapsed * numerator); elapsed += ms; }
  const poses = [], shown = durations.map(() => 0);
  for (let frame = 0; frame < count; frame++) {
    const at = Math.floor(frame / step) * step * unit;
    // A looping animation keeps cycling for as long as frames are asked for; one that plays once holds its last pose.
    let pose = durations.length - 1;
    if (loop || at < wanted) {
      const within = at % passUnits;
      let end = starts.length;
      pose = 0;
      while (pose + 1 < end) {
        const mid = (pose + end) >> 1;
        if (starts[mid] <= within) pose = mid;
        else end = mid;
      }
    }
    poses.push(pose);
    if (at < passUnits) shown[pose]++;
  }
  const frameMs = unit / numerator, exact = wanted / unit;
  let fits = null;
  if (!Number.isInteger(exact)) for (let n = 1; n <= 240 && fits === null; n++) if (Number.isInteger(n * passUnits / unit)) fits = n;
  return {
    poses, count, pass, frameMs,
    // How one pass maps onto the frame grid: frames per pose, and the time that is and was asked for.
    timing: durations.map((ms, pose) => ({ pose, frames: shown[pose], wanted: ms, got: Math.round(shown[pose] * frameMs * 1000) / 1000 })),
    exactFrames: exact, seamless: Number.isInteger(exact), loopsThatFit: fits
  };
}

// Where a w × h sprite goes on the canvas. Without `size` the canvas is the sprite at `scale`. With `size`, `fit`
// chooses the default scale: "contain" (the default) is the largest whole number at which the whole sprite fits;
// "cover" is the smallest at which it covers the canvas, and what overhangs is cropped.
export function placeSprite(width, height, { size, scale, fit = 'contain', align = 'center', offset = [0, 0] } = {}, path = 'sequence') {
  if (fit !== 'contain' && fit !== 'cover') fail(`${path}.fit`, 'expected contain or cover');
  const cover = fit === 'cover';
  let canvas = null;
  if (size !== undefined) {
    canvas = typeof size === 'string' ? VIDEO_SIZES[size.toLowerCase()] ?? (/^(\d{1,4})x(\d{1,4})$/i.exec(size)?.slice(1).map(Number)) : size;
    if (!Array.isArray(canvas) || canvas.length !== 2 || !canvas.every(n => Number.isInteger(n) && n >= 1 && n <= SEQUENCE_SIDE) || canvas[0] * canvas[1] > SEQUENCE_CANVAS_PIXELS) fail(`${path}.size`, `expected ${Object.keys(VIDEO_SIZES).join(', ')} or WIDTHxHEIGHT up to ${SEQUENCE_SIDE} on a side`);
  } else if (cover) fail(`${path}.fit`, 'cover needs a size to cover');
  if (canvas && !cover && (width > canvas[0] || height > canvas[1])) fail(`${path}.size`, `the ${width}×${height} sprite is larger than the ${canvas[0]}×${canvas[1]} canvas; use fit cover to crop it`);
  const inside = canvas ? Math.min(256, Math.floor(Math.min(canvas[0] / width, canvas[1] / height))) : 1, over = canvas ? Math.ceil(Math.max(canvas[0] / width, canvas[1] / height)) : 1;
  if (cover && over > 256) fail(`${path}.fit`, `covering ${canvas[0]}×${canvas[1]} would need a scale of ${over}, above the limit of 256`);
  const factor = integerOption(scale ?? (cover ? over : inside), `${path}.scale`, 1, 256), w = width * factor, h = height * factor;
  canvas ??= [w, h];
  if (canvas[0] > SEQUENCE_SIDE || canvas[1] > SEQUENCE_SIDE || canvas[0] * canvas[1] > SEQUENCE_CANVAS_PIXELS) fail(`${path}.scale`, `${w}×${h} is above the ${SEQUENCE_SIDE}-pixel limit; lower the scale`);
  if (!cover && (w > canvas[0] || h > canvas[1])) fail(`${path}.scale`, `at scale ${factor} the ${width}×${height} sprite is ${w}×${h} and does not fit the ${canvas[0]}×${canvas[1]} canvas; the largest scale that fits is ${inside}, or use fit cover to crop`);
  if (!Object.hasOwn(ALIGN, align)) fail(`${path}.align`, `expected one of ${Object.keys(ALIGN).join(', ')}`);
  if (!Array.isArray(offset) || offset.length !== 2 || !offset.every(n => Number.isInteger(n) && Math.abs(n) <= 4096)) fail(`${path}.offset`, 'expected [x, y] in whole canvas pixels');
  const [column, row] = ALIGN[align], x = Math.floor((canvas[0] - w) * column / 2) + offset[0], y = Math.floor((canvas[1] - h) * row / 2) + offset[1];
  if (!cover && (x < 0 || y < 0 || x + w > canvas[0] || y + h > canvas[1])) fail(`${path}.offset`, `the sprite would sit at ${x},${y} and leave the ${canvas[0]}×${canvas[1]} canvas; it is ${w}×${h}`);
  if (cover && (x >= canvas[0] || y >= canvas[1] || x + w <= 0 || y + h <= 0)) fail(`${path}.offset`, `at ${x},${y} none of the sprite is on the ${canvas[0]}×${canvas[1]} canvas`);
  // With cover the sprite may hang over the canvas; those are the parts that are cropped away.
  const cropped = x < 0 || y < 0 || x + w > canvas[0] || y + h > canvas[1], covers = x <= 0 && y <= 0 && x + w >= canvas[0] && y + h >= canvas[1];
  return { width: canvas[0], height: canvas[1], scale: factor, x, y, spriteWidth: w, spriteHeight: h, ...(cover && { fit: 'cover', cropped, covers }) };
}
// Enlarge the sprite into the PNG scanlines, preserving the filter byte before each row.
// Parts of the sprite that fall outside the canvas are left out.
function drawCanvas(pixels, width, place, background, out, stride, fine, writeRows) {
  const s = place.scale;
  if (background) {
    // Repeat the complete first row, including the filter byte in front of its pixels.
    fillColor(out.subarray(1, stride), background);
    for (let filled = stride; filled < out.length; filled *= 2) out.copyWithin(filled, 0, Math.min(filled, out.length - filled));
  }
  // The canvas columns and rows the sprite touches.
  const left = Math.max(0, place.x), right = Math.min(place.width, place.x + place.spriteWidth), top = Math.max(0, place.y), bottom = Math.min(place.height, place.y + place.spriteHeight);
  // A body drawn at video resolution already has one source pixel per canvas pixel.
  // The matte supplies alpha for every pixel and its colour shows through empty pixels.
  if (fine > 1 && s === 1 && background) {
    for (let y = top; y < bottom; y++) {
      let at = ((y - place.y) * width + left - place.x) * 4;
      let to = y * stride + 1 + left * 4;
      for (let x = left; x < right; x++, at += 4, to += 4) {
        const alpha = pixels[at + 3];
        if (!alpha) continue;
        if (alpha === 255) {
          out[to] = pixels[at]; out[to + 1] = pixels[at + 1]; out[to + 2] = pixels[at + 2];
        } else {
          for (let k = 0; k < 3; k++) out[to + k] = (pixels[at + k] * alpha + background[k] * (255 - alpha) + 127) / 255 | 0;
        }
      }
    }
    return;
  }
  const row = new Uint8Array((right - left) * 4);
  for (let y = top; y < bottom;) {
    const sourceY = Math.floor((y - place.y) / s), rows = Math.min(bottom, place.y + (sourceY + 1) * s) - y, first = y * stride + 1 + left * 4;
    if (background) row.set(out.subarray(first, first + row.length)); else row.fill(0);
    for (let x = left; x < right;) {
      const sourceX = Math.floor((x - place.x) / s), columns = Math.min(right, place.x + (sourceX + 1) * s) - x, at = (sourceY * width + sourceX) * 4, alpha = pixels[at + 3];
      if (alpha) {
        let r = pixels[at], g = pixels[at + 1], b = pixels[at + 2], a = alpha;
        // Onto an opaque background the result is opaque: integer source-over, rounded to nearest.
        if (background) { r = (r * alpha + background[0] * (255 - alpha) + 127) / 255 | 0; g = (g * alpha + background[1] * (255 - alpha) + 127) / 255 | 0; b = (b * alpha + background[2] * (255 - alpha) + 127) / 255 | 0; a = 255; }
        for (let i = 0; i < columns; i++) { const to = (x - left + i) * 4; row[to] = r; row[to + 1] = g; row[to + 2] = b; row[to + 3] = a; }
      }
      x += columns;
    }
    if (writeRows) writeRows(row, first, rows);
    else for (let i = 0; i < rows; i++) out.set(row, first + i * stride);
    y += rows;
  }
}

// Builds the files of a sequence from `count` frames. `imageAt(frame)` returns { key, pixels } for a video frame;
// frames with the same key share one encoded PNG. Every different frame's PNG is kept, up to MAX_UNIQUE_PIXELS of them.
// With `stream`, for frames whose key never comes back once it changes (a match's), each frame's file is instead made
// when it is written (writeBundle calls it, in order) and only the last is kept, for the video frames that hold it, so a
// sequence holds one frame at a time however long it runs; `info.differentFrames` is counted as they are made.
function build(name, sourceWidth, sourceHeight, count, imageAt, options, describe, stream = false, fine = 1, overlap = false) {
  const fps = options.rate, place = placeSprite(sourceWidth, sourceHeight, options);
  let background = options.background === undefined ? options.matte ?? null : null;
  if (options.background !== undefined && options.background !== 'transparent') {
    background = optionColor(options.background, options.palette ?? {}, 'sequence.background');
    if (background[3] !== 255) fail('sequence.background', 'must be an opaque colour; omit it to keep the alpha');
  }
  const digits = Math.max(4, String(count).length), pattern = `${name}_%0${digits}d.png`, files = new Map(), encoded = new Map();
  const fileOf = frame => `${name}_${String(frame + 1).padStart(digits, '0')}.png`, made = { different: 0, last: null };
  const drawn = fine > 1 ? { ...place, scale: place.scale / fine } : place;
  const bottom = place.height - place.y - place.spriteHeight;
  // With bands this tall the PNG filter sees runs of at least five identical rows, including the clear margins.
  const enlarged = describe.source === 'powder' && !background && place.scale >= 5 &&
    (place.y === 0 || place.y >= 5) && (bottom === 0 || bottom >= 5) && (place.width * 4 + 1) * place.height > 32768;
  let canvas;
  let png = fine > 1 && drawn.scale === 1 && !background
    ? source => encodePlacedPNG(source, sourceWidth * fine, sourceHeight * fine, drawn)
    : source => {
      canvas ??= enlarged ? enlargedRowPNGEncoder(place.width, place.height) : canvasPNGEncoder(place.width, place.height);
      return canvas((lines, stride, writeRows) => drawCanvas(source, sourceWidth * fine, drawn, background, lines, stride, fine, writeRows));
    };
  if (overlap) png = asyncPlacedPNGEncoder(sourceWidth * fine, sourceHeight * fine, drawn);
  let encode = pixels => png(pixels());
  if (describe.source === 'powder') {
    // Advance the grid for every scheduled pose. Consecutive poses can draw identical RGBA
    // bytes, but the returned PNG for each distinct pose must still be independently writable.
    let previous, previousPNG;
    encode = pixels => {
      const source = pixels(), bytes = Buffer.from(source.buffer, source.byteOffset, source.byteLength);
      if (previous?.equals(bytes)) return Buffer.from(previousPNG);
      const encoded = png(source);
      previous = bytes;
      previousPNG = stream ? Buffer.from(encoded) : encoded;
      return encoded;
    };
  }
  for (let frame = 0; frame < count; frame++) {
    if (stream) {
      files.set(fileOf(frame), () => {
        const { key, pixels } = imageAt(frame);
        if (!made.last || made.last.key !== key) { made.last = { key, bytes: encode(pixels) }; made.different++; }
        return made.last.bytes;
      });
      continue;
    }
    const { key, pixels } = imageAt(frame);
    if (!encoded.has(key)) {
      if ((encoded.size + 1) * place.width * place.height > MAX_UNIQUE_PIXELS) fail('sequence', `more than ${Math.floor(MAX_UNIQUE_PIXELS / (place.width * place.height))} different ${place.width}×${place.height} frames; lower the size, the frame rate or the length`);
      encoded.set(key, encode(pixels));
    }
    files.set(fileOf(frame), encoded.get(key));
  }
  const rate = `${fps.numerator}${fps.denominator === 1 ? '' : `/${fps.denominator}`}`, input = `-framerate ${rate} -start_number 1 -i "${pattern}"`, even = place.width % 2 === 0 && place.height % 2 === 0;
  // With cover, the part of the sprite that stays on the canvas, in the sprite's own pixels: [x, y, width, height].
  // A column or row at the edge may be cut part of the way through.
  const s = place.scale, fromX = Math.floor(Math.max(0, -place.x) / s), fromY = Math.floor(Math.max(0, -place.y) / s);
  const visible = [fromX, fromY, Math.ceil(Math.min(place.spriteWidth, place.width - place.x) / s) - fromX, Math.ceil(Math.min(place.spriteHeight, place.height - place.y) / s) - fromY];
  const info = {
    format: 'pixelforge-sequence', version: 1, name, ...describe,
    fps: { label: fps.label, numerator: fps.numerator, denominator: fps.denominator }, frames: count, seconds: Math.round(count * fps.denominator / fps.numerator * 1e6) / 1e6,
    width: place.width, height: place.height, alpha: background ? 'none: opaque background' : 'straight (unpremultiplied)',
    pattern, first: 1, digits, differentFrames: stream ? 0 : encoded.size,
    placement: { scale: place.scale, x: place.x, y: place.y, width: place.spriteWidth, height: place.spriteHeight, source: [sourceWidth, sourceHeight], ...(place.fit && { fit: place.fit, cropped: place.cropped, visible }) },
    // Run these in the sequence folder. Nothing in Pixelbolt runs them; ffmpeg is a separate program. H.264 usually
    // stores colour once for each 2 × 2 pixels (4:2:0), which smears every sprite pixel's colour into its neighbours at
    // any scale and placement once a player interpolates it, so `h264` is lossless 4:4:4: every colour stays within a
    // level of YUV rounding, in a file no larger for pixel art. QuickTime, Safari and Windows' own players may not play
    // 4:4:4; `h264Compatible` is 4:2:0 for them, which needs an even canvas.
    commands: {
      prores4444: `ffmpeg ${input} -c:v prores_ks -profile:v 4444 -pix_fmt yuva444p10le -vf "scale=out_color_matrix=bt709:flags=neighbor" -colorspace bt709 -color_primaries bt709 -color_trc bt709 "${name}.mov"`,
      ...(background && { h264: `ffmpeg ${input} -c:v libx264 -preset slow -qp 0 -pix_fmt yuv444p -vf "scale=out_color_matrix=bt709:flags=neighbor" -colorspace bt709 -color_primaries bt709 -color_trc bt709 "${name}.mp4"` }),
      ...(background && even && { h264Compatible: `ffmpeg ${input} -c:v libx264 -preset slow -crf 14 -pix_fmt yuv420p -vf "scale=out_color_matrix=bt709:flags=neighbor" -colorspace bt709 -color_primaries bt709 -color_trc bt709 "${name}-yuv420.mp4"` })
    }
  };
  return { info, files, place, ...(stream && { counted: () => { info.differentFrames = made.different; } }) };
}
// What cover cut away, for the notes.
const cropNote = (what, { placement, width, height }) => `The ${what} is enlarged ${placement.scale} times to ${placement.width}×${placement.height} and cropped to the ${width}×${height} canvas: columns ${placement.visible[0]} to ${placement.visible[0] + placement.visible[2] - 1} and rows ${placement.visible[1]} to ${placement.visible[1] + placement.visible[3] - 1} of the ${what} stay in view.`;
const readme = info => `${info.name}: Pixelbolt image sequence

${info.frames} PNG files, ${info.pattern.replace(/%0(\d)d/, (_, n) => '#'.repeat(Number(n)))}, numbered from ${String(info.first).padStart(info.digits, '0')}.
${info.width} x ${info.height} pixels, ${info.fps.label} frames per second, ${info.seconds} seconds.
Alpha: ${info.alpha}.

In a video editor, import these files as an image sequence: most editors offer that when you pick the first
file. The files carry no frame rate, so set the clip's frame rate to ${info.fps.label}${info.fps.denominator === 1 ? '' : ` (${info.fps.numerator}/${info.fps.denominator})`} where the editor asks for it.
Keep the clip at 100% scale: the pixels are already enlarged by whole numbers, and scaling in the editor
would blur them.

To make one video file with ffmpeg (a separate program), run this in this folder:

  ${info.commands.prores4444}
${info.commands.h264 ? `\nor, without alpha, an H.264 .mp4 that keeps every colour (lossless 4:4:4; players built on ffmpeg, such as VLC
and mpv, play it, but QuickTime, Safari and Windows' own players may not):\n\n  ${info.commands.h264}\n` : ''}${info.commands.h264Compatible ? `\nor an H.264 .mp4 in 4:2:0 for any player, which shares colour between each 2 x 2 pixels and so softens
every pixel's edge:\n\n  ${info.commands.h264Compatible}\n` : ''}
In a Windows batch file, write %% for each % in the file pattern.
${info.notes.length ? `\nNotes\n${info.notes.map(note => `- ${note}`).join('\n')}\n` : ''}
sequence.json holds the same facts for programs${info.timing ? ', with the timing of every pose' : info.matchFrames ? ', with the match frame each video frame shows (matchFrames)' : info.clipFrames ? ', with the clip frame each video frame shows (clipFrames)' : ''}.
`;
// How many times finer than its own pixels a match is drawn for a placement: the whole enlargement where a frame that
// size is within a still's limits, else the largest part of it that is (the rest enlarges the drawn frame).
function fineness(width, height, scale, max = scale) {
  for (let k = Math.min(scale, max); k > 1; k--) if (scale % k === 0 && width * k <= 4096 && height * k <= 4096 && width * k * height * k <= 16777216) return k;
  return 1;
}
// `late` adds what is only known once every frame is made (a match's figures). A streamed sequence writes sequence.json
// and the README after its frames, so they are made then.
function finish(sequence, notes, late = () => {}) {
  const index = () => { sequence.counted?.(); late(); sequence.info.notes = notes; return Buffer.from(JSON.stringify(sequence.info, null, 2) + '\n'); }, about = () => Buffer.from(readme(sequence.info));
  sequence.files.set('sequence.json', sequence.counted ? index : index());
  sequence.files.set('README.txt', sequence.counted ? about : about());
  // A forced export over an earlier sequence of the same name removes the frames this one no longer has.
  const name = sequence.info.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return { info: sequence.info, files: sequence.files, owns: { marker: 'sequence.json', folders: ['.'], match: new RegExp(`^${name}_\\d{4,}\\.png$`) } };
}
const KEYS = ['fps', 'animation', 'size', 'scale', 'fit', 'align', 'offset', 'background', 'loops', 'seconds', 'step', 'events'];
function common(options, allowed) {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) fail('sequence', 'expected an object of options');
  if (options.events !== undefined && typeof options.events !== 'boolean') fail('sequence.events','expected true or false');
  for (const key of Object.keys(options)) if (!allowed.includes(key)) fail(`sequence.${key}`, `unknown option; use ${allowed.join(', ')}`);
  if (options.fps === undefined) fail('sequence.fps', 'a frame rate is required, for example 24, 25, 29.97, 30 or 60');
  return parseFrameRate(options.fps);
}

// One animation of a rendered project as a sequence: { info, files }, where files maps names to bytes.
export function createSequence(project, options = {}, pitchNote, track) {
  const rate = common(options, KEYS), names = Object.keys(project.animations), animation = options.animation ?? names[0];
  if (project.stills || project.stillTiles) fail('sequence', stillsHaveNoAnimation('make video frames of', project.stillTiles));
  if (!Object.hasOwn(project.animations, animation)) fail('sequence.animation', `no animation named "${animation}"; choose one of: ${names.join(', ')}`);
  const sequence = project.animations[animation], frames = sequence.frames.map(index => project.frames[index]);
  const plan = planSequence(frames.map(frame => frame.duration), { fps: rate, loop: sequence.loop, loops: options.loops ?? 1, seconds: options.seconds, step: options.step ?? 1 });
  const fine = frames.some(frame => hasDrawing(frame.data))
    ? fineness(project.width, project.height, placeSprite(project.width, project.height, options).scale, 16) : 1;
  const imageAt = frame => {
    const pose = plan.poses[frame], data = frames[pose].data;
    return { key: sequence.frames[pose], pixels: () => fine === 1 ? data : displayPixels(data, project.width, project.height, fine) };
  };
  const built = build(`${project.name}-${animation}`, project.width, project.height, plan.count, imageAt,
    { ...options, rate, palette: project.palette }, { source: 'recipe', recipe: project.name, animation }, false, fine);
  const timing = plan.timing.map(entry => ({ pose: frames[entry.pose].name, frames: entry.frames, wanted: entry.wanted, got: entry.got })), notes = [];
  const pitch = pitchNote?.([...new Set(plan.poses)].map(i => frames[i]));
  if (pitch) notes.push(pitch);
  const missing = timing.filter(entry => entry.frames === 0), moved = timing.filter(entry => entry.frames > 0 && entry.got !== entry.wanted);
  if (missing.length) notes.push(`${missing.length} pose${missing.length === 1 ? ' is' : 's are'} shorter than one video frame (${Math.round(plan.frameMs * 100) / 100} ms) and never shown: ${missing.slice(0, 8).map(entry => `${entry.pose} (${entry.wanted} ms)`).join(', ')}${missing.length > 8 ? ', …' : ''}.`);
  if (moved.length) notes.push(`${moved.length} of ${timing.length} poses changed length to fit whole video frames: ${moved.slice(0, 8).map(entry => `${entry.pose} ${entry.wanted}→${entry.got} ms`).join(', ')}${moved.length > 8 ? ', …' : ''}.`);
  if (sequence.loop && options.seconds === undefined && !plan.seamless) notes.push(`One pass is ${Math.round(plan.exactFrames / (options.loops ?? 1) * 1000) / 1000} video frames, so this clip does not end exactly where the loop does and will hitch if the editor loops it.${plan.loopsThatFit ? ` ${plan.loopsThatFit} loops fit the frame grid exactly (--loops ${plan.loopsThatFit}).` : ''}`);
  if ((options.step ?? 1) > 1) notes.push(`Animated on ${options.step}s: each sampled frame is held for ${options.step} video frames.`);
  if (built.place.cropped) notes.push(cropNote('sprite', built.info));
  Object.assign(built.info, { loop: { loops: options.loops ?? 1, plays: sequence.loop ? 'loops' : 'once', passFrames: Math.round(plan.exactFrames / (options.loops ?? 1) * 1e6) / 1e6, seamless: sequence.loop && plan.seamless && options.seconds === undefined }, timing });
  if (options.events) {
    if (track && track.animation !== animation) fail('sequence.animation','choose the motion track animation');
    const cues = track?.cues ?? plan.timing.map((_,position) => ({ position, name: frames[position].name, kind:'exposure' }));
    let ms = 0;
    if (!track) for (const c of cues) { c.ms = ms; ms += frames[c.position].duration; }
    attachEvents(built,plan,frames.map(f=>f.duration),{...options,fps:rate,loop:sequence.loop},[project,track],cues,frames.map(f=>f.name));
  }
  return finish(built, notes);
}

// A simulation only steps forward, while the poses of a clip that repeats come back. This draws a pose when a video
// frame first shows it (build asks for a key's pixels once) and keeps each frame it passes on the way that a later
// video frame shows first, so the simulation runs once however the passes fall.
function firstShown(poses, image) {
  const wanted = [...new Set(poses)].sort((a, b) => a - b), kept = new Map();
  let next = 0;
  return pose => {
    for (; next < wanted.length && wanted[next] <= pose; next++) kept.set(wanted[next], image(wanted[next]));
    const data = kept.get(pose);
    kept.delete(pose);
    return data;
  };
}
// The most frames `firstShown` holds at one time: 1 when every pass shows its frames in order.
function mostHeld(poses) {
  const wanted = [...new Set(poses)].sort((a, b) => a - b), seen = new Set();
  let next = 0, held = 0, most = 0;
  for (const pose of poses) {
    if (seen.has(pose)) continue;
    seen.add(pose);
    for (; next < wanted.length && wanted[next] <= pose; next++) held++;
    most = Math.max(most, held--);
  }
  return most;
}

// A pixelforge-bodies match as a sequence: one effect (`animation` names it; the first by default) stepped frame after
// frame and drawn straight to video frames, never kept as a recipe, so it may run past a recipe's 256 frames (up to
// MATCH_FRAMES). It plays once and holds its last frame, unless the effect has `loop` (cloth in a wind that repeats),
// which cycles for as long as `loops` or `seconds` asks, as its compiled recipe does. info.figures carries the match's
// metadata (hits, the score).
// `budget`, for a caller with a time limit (MCP), is the most pixels of different frames it may write; past it the call
// Where the frames are enlarged, the bodies and ropes are drawn at the video's own pixels (bodiesFrames' scale),
// so a turned picture keeps every pixel; `info.placement.drawn` says how many times finer than the match's pixels.
// is refused before simulating, naming the command line, which has no limit: `command`, the CLI as the caller runs it
// (MCP names its own version, so the line runs the same release). With `stream` (the command line), each
// frame is simulated, drawn and encoded as writeBundle writes it, and only one is held at a time, so a match is bounded
// by its frames alone; without it, every frame's PNG is kept until the call returns, up to MAX_UNIQUE_PIXELS.
export function createBodiesSequence(source, options = {}, limits) {
  return bodiesSequence(source, options, limits, false);
}

// The MCP request has already decoded its JSON. Simulate in frame order and keep at most two
// complete scanline buffers in zlib. The caller receives each finished PNG before writing any files.
export async function createBodiesSequenceForCall(source, options = {}, limits) {
  const result = bodiesSequence(source, options, limits, true);
  if (typeof result.files.get('sequence.json') !== 'function') return result;
  const entries = result.files.entries();
  for (;;) {
    const batch = [];
    for (let i = 0; i < 2; i++) {
      const frame = entries.next();
      if (frame.done) break;
      batch.push(frame.value);
    }
    if (!batch.length) break;
    const bytes = await Promise.all(batch.map(async ([, make]) => make()));
    for (let i = 0; i < batch.length; i++) result.files.set(batch[i][0], bytes[i]);
  }
  return result;
}

function bodiesSequence(source, options, { budget = Infinity, stream = false, command = 'npx -y pixelbolt' } = {}, batch) {
  const rate = common(options, KEYS.filter(key => key !== 'step')), { loops = 1 } = options;
  let sized = null;
  const effects = Object.values(source?.effects ?? {});
  const recordBreaks = Boolean(options.events && effects.length === 1 && !effects[0]?.loop);
  const match = bodiesFrames(source, options.animation, { recordBreaks, scale: (width, height) => { sized = [width, height]; return fineness(width, height, placeSprite(width, height, options).scale); } }), fine = match.scale;
  // A match plays once, so one loop is what it does anyway (the help lists --loops for every sequence).
  if (!match.loop && loops !== 1) fail('sequence.loops', 'a match plays once and does not repeat; leave loops out, and end it early with seconds');
  const plan = planSequence(new Array(match.frames).fill(match.duration), { fps: rate, loop: match.loop, loops, seconds: options.seconds });
  // Every frame of a match differs, and a sequence made in memory keeps each different frame's PNG: say so before
  // simulating, not a minute in.
  const place = placeSprite(sized[0], sized[1], options), different = new Set(plan.poses).size, fits = Math.floor(MAX_UNIQUE_PIXELS / (place.width * place.height));
  // A loop shown past one pass comes back to frames already made, so its PNGs are kept and it can't be streamed.
  const repeats = plan.poses.some((pose, at) => at > 0 && pose < plan.poses[at - 1]), streamed = stream && !repeats;
  if (!streamed && different > fits) fail('sequence', `the match shows ${different} different frames at ${place.width}×${place.height}; a sequence made in one call${stream ? ', or one that repeats,' : ''} holds at most ${fits} at that size (about ${Math.floor(fits * rate.denominator / rate.numerator)} seconds at ${rate.label} frames a second). ${repeats ? `A clip that repeats is not written a frame at a time: keep it to one pass (${Math.round(plan.pass) / 1000} seconds), or use a smaller size, a lower frame rate or fewer frames` : `Run it on the command line, which writes each frame as it is made: ${command} sequence <source.json> --out <new folder> --fps ${rate.label}${options.size ? ` --size ${options.size}` : ''}; or use a smaller size, a lower frame rate or fewer frames`}`);
  const most = Math.floor(budget / (place.width * place.height));
  if (different > most) fail('sequence', `the match shows ${different} different frames at ${place.width}×${place.height}, more than one call draws in its time (about ${most} at that size). Run it on the command line, which has no time limit: ${command} sequence <source.json> --out <new folder> --fps ${rate.label}${options.size ? ` --size ${options.size}` : ''}; or use a smaller size, a lower frame rate or fewer frames`);
  // Frames a later pass shows first wait as whole pictures, so what they may hold is bounded as a repeated clip's is.
  const held = repeats ? mostHeld(plan.poses) : 1;
  if (held > 1 && held * match.width * match.height > REPEATED_PIXELS) fail('sequence.loops', `at ${rate.label} frames a second a later pass shows frames the first one skips, and ${held} frames of ${match.width}×${match.height} would wait for it, more than ${REPEATED_PIXELS.toLocaleString('en')} pixels. Use a frame rate that shows every frame in order, a smaller size or fewer frames`);
  const deferred = batch && !stream && !repeats && different >= 4 && fine > 1 && fine === place.scale &&
    place.width * place.height >= 65536 && 2 * (place.width * 4 + 1) * place.height <= PAIRED_SCANLINE_BYTES &&
    (options.background === undefined || options.background === 'transparent');
  const picture = firstShown(plan.poses, match.image);
  const built = build(`${match.name}-${match.effect}`, sized[0], sized[1], plan.count, frame => { const pose = plan.poses[frame]; return { key: pose, pixels: () => picture(pose) }; }, { ...options, rate, palette: match.palette }, { source: 'bodies', bodies: match.name, effect: match.effect }, streamed || deferred, fine, deferred);
  if (fine > 1) built.info.placement.drawn = fine;
  const notes = [];
  if (fine > 1) notes.push(`mixed-size: bodies and ropes are drawn at ${fine}× the match grid before the final enlargement.`);
  if (match.loop && options.seconds === undefined && !plan.seamless) notes.push(`One pass is ${Math.round(plan.exactFrames / loops * 1000) / 1000} video frames, so this clip does not end exactly where the loop does and will hitch if the editor loops it.${plan.loopsThatFit ? ` ${plan.loopsThatFit} loops fit the frame grid exactly (--loops ${plan.loopsThatFit}).` : ''}`);
  if (built.place.cropped) notes.push(cropNote('match', built.info));
  // A clip that `seconds` ends before the match does (fewer video frames than the match fills) cuts the frames after
  // the last one it shows: those are not skipped, so the skipped ones are counted up to it. Any other clip, held past
  // the match's end or not, is counted over the whole match.
  const reach = plan.count < Math.ceil(plan.exactFrames / loops) ? plan.poses[plan.poses.length - 1] + 1 : match.frames, missed = reach - different;
  if (missed > 0) notes.push(`${missed} of the match's ${reach < match.frames ? `first ${reach}` : match.frames} frames (${match.duration} ms each) ${missed === 1 ? 'falls' : 'fall'} between video frames at ${rate.label} frames per second and ${missed === 1 ? 'is' : 'are'} not shown; give the effect a duration of at least one video frame (${Math.ceil(1000 * rate.denominator / rate.numerator)} ms at this rate).`);
  built.info.loop = { loops, plays: match.loop ? 'loops' : 'once', passFrames: Math.round(plan.exactFrames / loops * 1e6) / 1e6, seamless: match.loop && plan.seamless && options.seconds === undefined };
  // Which match frame (from 0) each video frame shows, so a sound or caption timed to a match frame finds its video
  // frame: a frame rate that doesn't divide the match's frame length skips some (the notes count them) or repeats some.
  built.info.matchFrames = plan.poses;
  if (options.events) attachEvents(built,plan,Array(match.frames).fill(match.duration),{...options,fps:rate,loop:match.loop},source,()=>{
    if (!recordBreaks) return [];
    const end = options.seconds === undefined ? plan.pass : Math.min(plan.pass,Math.ceil(options.seconds*1000));
    match.image(Math.ceil(end/match.duration)-1);
    return match.recordedBreaks().map(e=>({...e,kind:'break',name:e.body,ms:e.frame*match.duration,position:e.frame}));
  });
  return finish(built, notes, () => { built.info.figures = match.figures(); });
}

// One clip of a pixelforge-powder source as a sequence (`animation` names it; the first by default): the grid is
// stepped as its frames are shown and drawn straight to video frames, never kept as a recipe, so a clip may run past a
// recipe's 256 frames and its grid past a recipe's canvas (powderFrames). It plays once and holds its last frame, and
// every frame is the one the compiled recipe shows. `budget`, `stream` and `command` are createBodiesSequence's; a clip
// repeated with `loops` is held as other sequences are, since its frames come back, and is kept small
// (REPEATED_PIXELS). info.ended says where the grid stood after the last frame made: its step, what is on it and
// whether it has settled.
export function createPowderSequence(source, options = {}, { budget = Infinity, stream = false, command = 'npx -y pixelbolt' } = {}) {
  const rate = common(options, KEYS), clip = powderFrames(source, options.animation), loops = options.loops ?? 1, step = options.step ?? 1;
  const plan = planSequence(new Array(clip.frames).fill(clip.duration), { fps: rate, loop: false, loops, seconds: options.seconds, step });
  // As for a match: say what will not fit before simulating it.
  const place = placeSprite(clip.width, clip.height, options), different = new Set(plan.poses).size, fits = Math.floor(MAX_UNIQUE_PIXELS / (place.width * place.height)), streamed = stream && loops === 1;
  const line = `${command} sequence <source.json> --out <new folder> --fps ${rate.label}${options.size ? ` --size ${options.size}` : ''}; or use a smaller size, a lower frame rate or fewer frames`;
  if (!streamed && different > fits) fail('sequence', `the clip shows ${different} different frames at ${place.width}×${place.height}; a sequence made in one call${stream ? ', or one that repeats,' : ''} holds at most ${fits} at that size (about ${Math.floor(fits * rate.denominator / rate.numerator)} seconds at ${rate.label} frames a second). ${stream ? 'Leave loops out, so each frame is written as it is made' : `Run it on the command line, which writes each frame as it is made: ${line}`}`);
  const most = Math.floor(budget / (place.width * place.height));
  if (different > most) fail('sequence', `the clip shows ${different} different frames at ${place.width}×${place.height}, more than one call draws in its time (about ${most} at that size). Run it on the command line, which has no time limit: ${line}`);
  // A repeated clip's later passes show frames its earlier ones skipped, and a grid only steps forward: each frame it
  // passes that a later video frame shows is kept until then, so the grid runs once however the passes fall.
  if (loops > 1 && different * clip.width * clip.height > REPEATED_PIXELS) fail('sequence.loops', `a repeated clip keeps the frames a later pass shows, at most ${REPEATED_PIXELS.toLocaleString('en')} grid pixels of different frames; this one shows ${different} of ${clip.width}×${clip.height}. Leave loops out (it then plays once, a frame at a time), or use fewer frames or a smaller grid`);
  const picture = streamed ? clip.image : firstShown(plan.poses, clip.image);
  const built = build(`${clip.name}-${clip.clip}`, clip.width, clip.height, plan.count, frame => { const pose = plan.poses[frame]; return { key: pose, pixels: () => picture(pose) }; }, { ...options, rate, palette: clip.palette }, { source: 'powder', powder: clip.name, clip: clip.clip }, streamed);
  const notes = [...clip.warnings];
  if (step > 1) notes.push(`Animated on ${step}s: each sampled frame is held for ${step} video frames.`);
  if (built.place.cropped) notes.push(cropNote('grid', built.info));
  // Counted as a match's are: over the clip, or up to the last frame shown when `seconds` ends it early.
  const reach = plan.count < Math.ceil(plan.exactFrames / loops) ? plan.poses[plan.poses.length - 1] + 1 : clip.frames, missed = reach - different;
  if (missed > 0) notes.push(`${missed} of the clip's ${reach < clip.frames ? `first ${reach}` : clip.frames} frames (${clip.duration} ms each) ${missed === 1 ? 'falls' : 'fall'} between video frames at ${rate.label} frames per second${step > 1 ? ` on ${step}s` : ''} and ${missed === 1 ? 'is' : 'are'} not shown; give the clip a duration of at least ${step > 1 ? `${step} video frames` : 'one video frame'} (${Math.ceil(step * 1000 * rate.denominator / rate.numerator)} ms at this rate).`);
  built.info.loop = { loops, plays: 'once', passFrames: Math.round(plan.exactFrames / loops * 1e6) / 1e6, seamless: false };
  // Which clip frame (from 0) each video frame shows, as a match's matchFrames.
  built.info.clipFrames = plan.poses;
  if (options.events) attachEvents(built,plan,Array(clip.frames).fill(clip.duration),{...options,fps:rate,loop:false},source,[]);
  return finish(built, notes, () => { built.info.ended = clip.ended(); });
}

// A match's figures for a reply: the last frame's cells per team and the leader, totals, and the first powers taken.
// Every frame's figures stay in sequence.json; a reply that carried them grew with the match (90 KB at 9000 frames).
export function figuresSummary(figures) {
  if (!figures) return figures;
  const { territory, powers, escaped, paths, ...rest } = figures, named = Object.keys(paths ?? {}), total = value => (Array.isArray(value) ? value.reduce((sum, n) => sum + (Array.isArray(n) ? n.reduce((a, b) => a + b, 0) : Number(n) || 0), 0) : value);
  return {
    ...rest, ...(escaped?.length && { escaped: escaped.slice(0, 8), ...(escaped.length > 8 && { escapedInAll: escaped.length }) }),
    ...(territory && { territory: { teams: territory.teams, cells: territory.counts.at(-1), leader: territory.leader, changedHands: total(territory.flips) } }),
    ...(powers?.length && { powers: powers.slice(0, 8), ...(powers.length > 8 && { powersInAll: powers.length }) }),
    // Where each named body ended, [x, y, angle] (null once it has left); its place on every frame is its path.
    ...(named.length && { ended: Object.fromEntries(named.slice(0, 8).map(name => [name, paths[name].at(-1) ?? null])), ...(named.length > 8 && { namedBodies: named.length }) }),
    every: 'sequence.json has every frame\'s figures'
  };
}

// A prepared scene as a sequence. Every video frame is the scene at that frame's start time; the scene repeats after
// its duration.
export function createSceneSequence(scene, name, options = {}, authoring) {
  const rate = common(options, KEYS.filter(key => key !== 'animation' && key !== 'step'));
  const plan = planSequence([scene.duration], { fps: rate, loop: true, loops: options.loops ?? 1, seconds: options.seconds });
  const timeline = options.events && sceneTimeline(scene,authoring);
  const unit = 1000 * rate.denominator, span = scene.duration * rate.numerator, warnings = new Set(), moments = new Map(), pictures = new Map();
  const built = build(name, scene.width, scene.height, plan.count, frame => {
    const units = frame * unit % span;
    if (!moments.has(units)) {
      const view = renderScene(scene, { time: units / rate.numerator });
      for (const warning of view.warnings) warnings.add(warning);
      // Moments that look the same share one PNG. A hash finds candidates; the pixels themselves decide.
      let hash = 2166136261;
      for (const byte of view.data) hash = Math.imul(hash ^ byte, 16777619) >>> 0;
      const alike = pictures.get(hash) ?? pictures.set(hash, []).get(hash);
      const same = alike.find(known => known.data.every((byte, at) => byte === view.data[at])) ?? alike[alike.push({ data: view.data, key: `${hash}:${alike.length}` }) - 1];
      moments.set(units, same);
    }
    const picture = moments.get(units);
    return { key: picture.key, pixels: () => picture.data };
  }, { ...options, rate, ...(scene.background[3] === 255 && { matte: scene.background }) }, { source: 'scene', scene: name });
  const notes = warnings.size > 3 ? [...[...warnings].slice(0, 3), `${warnings.size - 3} more warnings of the same kind at other moments.`] : [...warnings];
  if (options.seconds === undefined && !plan.seamless) notes.push(`The scene lasts ${Math.round(plan.exactFrames / (options.loops ?? 1) * 1000) / 1000} video frames, so this clip does not end exactly where the scene repeats.${plan.loopsThatFit ? ` ${plan.loopsThatFit} loops fit the frame grid exactly (--loops ${plan.loopsThatFit}).` : ''}`);
  // A shot usually wants to fill the frame; say what scene size would, at this enlargement.
  const { width, height, placement } = built.info;
  if (!placement.fit && (placement.width !== width || placement.height !== height)) notes.push(`The scene covers ${placement.width}×${placement.height} of the ${width}×${height} canvas${scene.background[3] === 255 && options.background === undefined ? '; the margins take the scene\'s background colour' : ''}. Use fit cover to fill the canvas and crop the overhang${width % placement.scale === 0 && height % placement.scale === 0 && width / placement.scale <= SCENE_SIDE && height / placement.scale <= SCENE_SIDE && width * height / (placement.scale * placement.scale) <= SCENE_AREA ? `, or author the scene at ${width / placement.scale}×${height / placement.scale} to fill it exactly at this scale` : ''}.`);
  if (placement.cropped) notes.push(cropNote('scene', built.info));
  Object.assign(built.info, { loop: { loops: options.loops ?? 1, plays: 'loops', passFrames: Math.round(plan.exactFrames / (options.loops ?? 1) * 1e6) / 1e6, seamless: plan.seamless && options.seconds === undefined }, sceneDuration: scene.duration });
  if (timeline) {
    const settings = {...options,fps:rate,loop:true};
    attachEvents(built,planSequence(timeline.holds,settings),timeline.holds,settings,[scene,authoring],timeline.cues);
  }
  return finish(built, notes);
}
