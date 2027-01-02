// Serve the Pixelbolt protocol over stdio. Only ping and cancellation bypass the queue.
// The child loads the drawing tools. The coordinator owns the deadline and cleans its export folders.
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import childProcess from 'node:child_process';
import path from 'node:path';
import { PixelError, MAX_REQUEST_BYTES, CANVAS_SIDE, isObject, meant } from './core.js';
import { ensureOutputFolder, removeEmptyOutputFolders, writeFailure } from './write-group.js';
import { TOPICS, resolveTopic } from './help.js';
import { skillCommand } from './skill.js';
import { discoverRequest, discoverResult, completeResult } from './mcp-discover.js';
import { loadSkill } from './mcp-skills.js';

const versions = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
// The server's instructions, sent by initialize and by server/discover (the 2026-07-28 handshake).
const fullInstructions = 'Use Pixelbolt when the user wants pixel art: sprites and sprite sheets, tiles and tilesets, icons, pixel effects (fire, smoke, explosions, water, sparks) or short frame animations for a game or a video, saved as PNG, GIF, APNG or numbered frames. Do not use it for photos, vector logos or full-resolution illustrations. It runs locally, with no account and no API key. For an existing editable PNG use pixel_render directly with fromPng, changes, embedRecipe and saveAs. One call recovers the recipe, applies changes, exports and checks the sheet. Give paths in saveAs, for example {"sheet":"art/hero.png","gif":"art/hero.gif"}. The optional base is a revision guard only. Call pixel_help for the JSON format. Use small grids and reusable symbols. Tools that take project return a recipe revision. Send that id as revision on later recipe calls. Call pixel_inspect to see every frame (grid: true reads exact pixels), pixel_patch to make targeted edits and check what changed, and pixel_render to export game-ready files: pass it expect (what the user asked for) and fix what its check reports. For a matching effect use pixel_help topic presets with find and brief:true, then pixel_render directly, e.g. {"preset":"campfire","frames":8,"gif":{"scale":4}}. Add size or recolor as needed. Use pixel_compile for sources or to edit a preset before rendering. pixel_scene takes a scene manifest on each call. Its assets can reference recipes with {"revision": id}. It draws a still or, with gif, one looping GIF. Before you deliver, look and refine: compare the contact sheet from pixel_compile, pixel_inspect or pixel_render with what the request names (the subject and where it is, how it moves, its size and colours), fix the worst difference, and look again, at least twice for a preset you changed; an animation you built is looked at with pixel_inspect and beside ["shipped"] after every draft, eight drafts or more (its reply says how); a preset the user named, as it ships, needs one look. A preset or first draft that passes expect has the right files, not yet the right picture.';
const briefInstructions = 'Use Pixelbolt for local pixel art. For a matching preset call pixel_render directly, e.g. {"preset":"campfire","frames":8,"gif":{"scale":4},"brief":true}. Search with pixel_help {"topic":"presets","brief":true,"find":"flame"}. For an editable PNG use fromPng, changes, embedRecipe and saveAs. For a recipe ask pixel_help {"brief":true}, send project once, then use revision. This listing gives option types. Ask pixel_help {"tool":"pixel_render","name":"gif"} for one option or omit name for all. Check the sheet against the brief. Review a named preset once and a tuned preset at least twice. For a new recipe animation compare with pixel_inspect beside ["shipped"] after each of at least eight drafts.';
const UI_URI = 'ui://pixelbolt/viewer', UI_MIME = 'text/html;profile=mcp-app';
export const pictureTools = new Set(['pixel_inspect', 'pixel_patch', 'pixel_compile', 'pixel_render', 'pixel_scene', 'pixel_import']);
export const textContent = value => ({ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) });
// JSON-RPC clients normally send "id" before "params", so an oversized request's id is usually in its first bytes.
function leadingId(prefix) {
  const head = prefix.split('"params"')[0], match = /"id"\s*:\s*("(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?)/.exec(head);
  try { return match ? JSON.parse(match[1]) : null; } catch { return null; }
}
// Tool arguments nest a few levels deep (a scene holding recipes, a patch value holding a recipe). Handing a value to
// the worker copies it recursively, so a request of a few kilobytes nested thousands deep would overflow the stack.
export const MAX_ARGUMENT_DEPTH = 128;
function deeperThan(value, limit) {
  const stack = [[value, 1]];
  while (stack.length) {
    const [item, depth] = stack.pop();
    if (depth > limit) return true;
    for (const child of Object.values(item)) if (child !== null && typeof child === 'object') stack.push([child, depth + 1]);
  }
  return false;
}
// Some clients send an object or list argument as JSON text: agents that call a tool without loading its schema often
// pass the recipe as a string (P-041). Text that parses to the type the tool's schema declares is used as that value,
// and `parsed` names it so the reply can say so; other text in such an argument is an error that says what to send.
export function parseTextArguments(args, properties) {
  const parsed = [];
  for (const [key, value] of Object.entries(args)) {
    const type = properties[key]?.type;
    if (typeof value !== 'string' || (type !== 'object' && type !== 'array')) continue;
    const kind = type === 'array' ? 'a list' : 'an object';
    let json;
    try { json = JSON.parse(value); } catch (cause) { throw new PixelError(key, `expected ${kind}, got text that is not JSON (${cause.message}). Send ${key} as ${kind} itself, not inside a string${key === 'project' && /^\s*[a-f0-9]{12}\s*$/.test(value) ? '; to reuse a saved recipe, send its id as revision' : ''}`); }
    if (type === 'array' ? !Array.isArray(json) : json === null || typeof json !== 'object' || Array.isArray(json)) throw new PixelError(key, `expected ${kind}, got text holding ${Array.isArray(json) ? 'a list' : json === null ? 'null' : typeof json === 'object' ? 'an object' : `a ${typeof json}`}. Send ${key} as ${kind} itself, not inside a string`);
    args = { ...args, [key]: json };
    parsed.push(`${key} arrived as JSON text and was read as ${kind}`);
  }
  return { args, parsed };
}

// A single call owns one unique export folder. In a stdio session the protocol process allocates
// it so it can discard unfinished files after the tool process exits. Existing directories survive.
export function exportFolder(directory) {
  const parents = new Set();
  let pending;
  return {
    async open(name) {
      await ensureOutputFolder(directory, parents);
      pending = await mkdtemp(path.join(directory, name + '-'));
      return pending;
    },
    async discard() {
      let problem;
      if (pending) {
        try { await rm(pending, { recursive: true, force: true }); }
        catch (cause) { problem = `Could not remove the incomplete export at ${pending}: ${writeFailure(cause)}.`; }
      }
      await removeEmptyOutputFolders(parents);
      return problem;
    }
  };
}

// Limits on one tool call, in milliseconds and megabytes. A call past either is stopped and answered with an isError
// result that names the limit; the server keeps serving. The memory limit bounds JavaScript objects (a runaway particle
// or tile expansion), not pixel buffers.
export const TOOL_TIME_LIMIT = 50_000, TOOL_MEMORY_LIMIT = 2048;
// Requests that may wait behind a running call before the server stops reading (see startMCP).
const MAX_WAITING = 256;
function stopped(name, why, args, version) {
  let advice = 'Make the work smaller (canvas or video size, frames, scale, particles, simulation steps) or split it across calls.';
  if (name === 'pixel_help') {
    advice = typeof args?.topic === 'string' && resolveTopic(args.topic, args.name)[0] === 'presets'
      ? 'Run pixelbolt presets in the shell for the full listing, or request a known preset directly with pixel_help {"topic":"preset","name":"campfire"}.'
      : 'Read the help in the shell with pixelbolt help, followed by the topic and section you need.';
  } else if (name === 'pixel_compile' && args?.sequence !== undefined) {
    advice = `A long match runs on the command line, which has no time limit: ${skillCommand(version)} sequence <source.json> --out <new folder> --fps 30; or use a smaller size or fewer frames.`;
  }
  return { isError: true, content: [textContent({ error: `${name} ${why} and was stopped. ${advice}` })] };
}

// Keep the protocol in this process and the memory-limited tool thread in a child. Cancelling or
// losing the child cannot end the protocol. The queue waits for its exit before starting a replacement.
function createToolHost({ directory, root, version, timeLimit, memoryLimit }) {
  let worker = null;
  const spawn = () => {
    const child = childProcess.fork(new URL('./mcp-worker.js', import.meta.url), [], {
      execArgv: [], stdio: ['ignore', 'pipe', 'inherit', 'ipc'], serialization: 'advanced', windowsHide: true
    });
    child.stdout.pipe(process.stderr, { end: false });
    const exited = new Promise(resolve => child.once('close', (code, signal) => {
      if (worker?.child === child) worker = null;
      resolve(signal ? `signal ${signal}` : `exit code ${code}`);
    }));
    const ready = new Promise(resolve => {
      child.once('message', message => resolve(message === 'ready' ? null : new Error(message.error?.message ?? 'The tool worker could not start.')));
      child.once('error', resolve);
      exited.then(why => resolve(new Error(`The tool worker ended during startup (${why}).`)));
      child.send({ directory, root, version, memoryLimit }, error => { if (error) resolve(error); });
    });
    return { child, ready, exited };
  };
  async function run(name, args, signal, ui = false) {
    const current = worker ??= spawn(), { child } = current;
    const failure = await current.ready;
    if (failure) {
      child.kill(); await current.exited;
      return { isError: true, content: [textContent({ error: failure.message })] };
    }
    const cancelled = { isError: true, content: [textContent({ error: `${name} was cancelled` })] };
    if (signal?.aborted) return cancelled;
    return new Promise(resolve => {
      const owned = exportFolder(directory);
      let finished = false, copying = false, keepExport = false, opening, pendingStop, catalogAtDeadline;
      const finish = async (value, retire = false) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer); signal?.removeEventListener('abort', cancel);
        child.off('message', message).off('error', failed).off('close', ended);
        if (retire) {
          child.kill('SIGKILL');
          await current.exited;
        }
        if (opening && value.isError && !keepExport) {
          await opening;
          const cleanup = await owned.discard();
          if (cleanup) {
            const detail = JSON.parse(value.content[0].text);
            value = { ...value, content: [textContent({ ...detail, error: detail.error + '. ' + cleanup })] };
          }
        }
        resolve(value);
      };
      const failed = error => finish(error.code === 'ERR_WORKER_OUT_OF_MEMORY' ? stopped(name, `ran out of memory (${memoryLimit} MB)`, args, version) :
        { isError: true, content: [textContent({ error: `${name}: ${error.message}. Retry the call in a fresh worker.` })] }, true);
      const ended = (code, signal) => finish(stopped(name, `ended unexpectedly (${signal ? 'signal ' + signal : 'exit code ' + code})`, args, version));
      // A forced exit inside saveAs could strand a backup or interrupt rollback. The thread asks
      // before staging and publishing, then confirms its finally block finished. Ping remains live.
      const sendWorker = command => {
        try { child.send(command, error => { if (error) failed(error); }); } catch (cause) { failed(cause); }
      };
      const stop = value => {
        if (!copying) { finish(value, true); return; }
        pendingStop = value;
        sendWorker('cancel-copies');
      };
      const message = reply => {
        if (reply.copyPhase === 'done') {
          copying = false;
          if (pendingStop) {
            const failure = JSON.parse(pendingStop.content[0].text);
            const { directory, revision, path, detail } = reply.copyResult;
            const text = `${failure.error} ${detail}. The export was written to ${directory}. Reuse revision "${revision}".`;
            finish({ isError: true, content: [textContent({ error: text, path, directory, revision })] }, true);
          }
        } else if (reply.copyPhase === 'stage' || reply.copyPhase === 'publish') {
          copying = true;
          keepExport = true;
          sendWorker(pendingStop ? 'cancel-copies' : reply.copyPhase + '-copies');
        } else if (typeof reply.openExport === 'string') {
          const answer = data => { if (!finished) sendWorker({ exportFolder: data }); };
          opening = owned.open(reply.openExport).then(folder => answer({ folder }),
            cause => answer({ error: { code: cause.code, message: cause.message } }));
        } else if (reply.catalogAtDeadline) catalogAtDeadline = reply.catalogAtDeadline;
        else if (reply.error) failed(reply.error);
        else finish(reply.result);
      };
      const cancel = () => stop(cancelled);
      const timer = setTimeout(() => stop(catalogAtDeadline ?? stopped(name, `took longer than ${timeLimit / 1000} s`, args, version)), timeLimit);
      child.on('message', message).on('error', failed).on('close', ended);
      signal?.addEventListener('abort', cancel, { once: true });
      try { child.send({ name, args, ...(ui && { ui }) }, error => { if (error) failed(error); }); }
      catch (cause) { failed(cause); }
    });
  }
  async function close() {
    const idle = worker;
    if (!idle) return;
    if (idle.child.connected) idle.child.send('close', error => { if (error) idle.child.kill(); });
    await idle.exited;
  }
  return { run, close };
}

function toolDefinitions() {
  // The recipe's full JSON Schema is about 30 KB; repeated in four tool listings it cost every client about 30,000
  // tokens before the first call. The server checks recipes itself and names the path of any mistake, so the tools
  // describe the recipe briefly and pixel_help's schema topic carries the full schema. Option descriptions stay short
  // for the same reason: pixel_help's guide topic explains every option, and the listing has a byte cap (see the test).
  const source = {
    project: { type: 'object', description: 'Recipe (pixel_help) {"version":1,"name","width","height","palette","symbols"?,"frames":[{"name","duration"?,"from"?,"ops"?,"layers"?}],"animations"?}.' },
    revision: { type: 'string', pattern: '^[a-f0-9]{12}$', description: 'Use instead of project.' }
  };
  const projectInput = { type: 'object', properties: source, additionalProperties: false };
  const renderInput = {
    ...projectInput, properties: {
      preset: { type: 'string', description: 'Preset e.g. campfire.' },
      size: { type: 'string', description: 'Preset canvas e.g. 32x32.' },
      frames: { type: 'integer', minimum: 1, maximum: 256, description: 'Thin each preset animation. Use a divisor for even loops.' },
      recolor: { type: 'string', description: 'Effect preset theme or hex, e.g. frost.' },
      fromPng: { type: 'string', description: 'Editable PNG under root. embedRecipe checks pixels and recovery.' },
      base: { type: 'string', pattern: '^[a-f0-9]{12}$', description: 'Optional 12-hex revision guard. Use saveAs for paths.' },
      changes: { type: 'array', items: { type: 'object' }, minItems: 1, maxItems: 1024, description: 'Apply pixel_patch edits, e.g. [{"set":"frames[blink].duration","value":80}] (ms).' },
      motionTrack: { type: 'object', description: 'Clip player. Give animation, metadata or contacts, travel and cues.' },
      paper2d: { type: 'boolean', description: 'Add the optional Unreal editor importer and pass hashes.' },
      stableRims: { type: 'boolean', description: 'Keep dark painted rims one pixel wide.' },
      emissive: { type: 'object', description: 'Aligned emission recipe for paper2d with normal.' },
      ...source, animation: { type: 'string', description: 'Preview one, export all.' },
      brief: { type: 'boolean', description: 'Short reply and smaller contact sheet. Keeps checks and warnings.' },
      listFiles: { type: 'boolean', default: false, description: 'List all paths.' },
      scale: { type: 'integer', minimum: 1, maximum: 16, description: 'Set sheet.scale in export and revision.' },
      columns: { type: 'integer', minimum: 1, maximum: 256, description: 'Frames per row, up to frame count.' },
      plain: { type: 'boolean', description: 'Omit automatic normals and CanvasTexture.' },
      normal: { type: 'object', description: 'Override with aligned recipe, {"revision":id} or pixelforge-normals.' },
      gif: { type: 'object', properties: {
        scale: { type: 'integer', minimum: 1, maximum: 16, default: 1, description: 'GIF magnification.' },
        background: { type: 'string', description: 'Opaque palette key or hex. Default binary alpha.' }
      }, additionalProperties: false, description: 'GIFs in gifs/ ({} for defaults). Up to 256 colours per frame.' }, sequence: {
        type: 'object', required: ['fps'], additionalProperties: false, description: 'Numbered PNGs and ffmpeg instructions in sequence/.', properties: {
          events: { type: 'boolean', description: 'Write events.json with omitted occurrences, cue delays and terminal cues.' },
          fps: { type: ['number', 'string'], description: '24, 25, 30, 60, "23.976", "29.97", "59.94" or a fraction such as "30000/1001".' },
          animation: { type: 'string', description: 'Default: the previewed animation, or the first.' }, step: { type: 'integer', minimum: 1, maximum: 60, default: 1, description: 'Video frames per sampled frame; 2 animates on twos.' },
          size: { type: 'string', description: '720p, 1080p, 1440p, 4k, vertical, square or WIDTHxHEIGHT. Default: the sprite at scale.' },
          scale: { type: 'integer', minimum: 1, maximum: 256, description: 'Integer sprite magnification.' }, fit: { enum: ['contain', 'cover'], default: 'contain', description: 'Fit the sprite inside the canvas or fill it.' },
          align: { enum: ['top-left', 'top', 'top-right', 'left', 'center', 'right', 'bottom-left', 'bottom', 'bottom-right'], default: 'center', description: 'Sprite placement on the video canvas.' },
          offset: { type: 'array', items: { type: 'integer' }, minItems: 2, maxItems: 2, default: [0, 0], description: '[x, y] added to the aligned position.' },
          background: { type: 'string', description: 'Palette name or opaque hex. Default: transparent.' },
          loops: { type: 'integer', minimum: 1, maximum: 1000, default: 1, description: 'Number of passes through the animation.' }, seconds: { type: 'number', exclusiveMinimum: 0, maximum: 3600, description: 'Clip length instead of loops.' }
        }
      }, share: { type: 'boolean', default: false, description: 'Also return a playground link that reopens this recipe in a browser.' }, embedRecipe: { type: 'boolean', default: false, description: 'Embed the recipe in the exported PNGs so they reopen in the playground.' }, expect: { type: 'object', properties: { width: { type: 'integer', minimum: 1, description: 'Frame width in pixels.' }, height: { type: 'integer', minimum: 1, description: 'Frame height in pixels.' }, frames: { type: ['integer', 'object'], minimum: 1, additionalProperties: { type: 'integer', minimum: 1 }, description: 'Frames each animation plays, or per animation: {"idle": 4, "walk": 8}.' }, colors: { type: 'integer', minimum: 1, description: 'Most colors.' }, transparent: { type: 'boolean', description: 'Whether frames have transparency.' }, loop: { type: ['boolean', 'object'], additionalProperties: { type: 'boolean' }, description: 'Or per animation.' }, gifScale: { type: 'integer', minimum: 1, maximum: 16, description: 'GIF magnification.' }, sheet: { type: 'object', properties: { width: { type: 'integer', minimum: 1, description: 'Sheet width in pixels.' }, height: { type: 'integer', minimum: 1, description: 'Sheet height in pixels.' }, columns: { type: 'integer', minimum: 1, description: 'Sheet columns.' }, rows: { type: 'integer', minimum: 1, description: 'Sheet rows.' } }, additionalProperties: false, description: 'Sheet size or grid.' } }, additionalProperties: false, description: 'Delivery targets. Fix misses in check.' }, saveAs: { type: 'object', additionalProperties: { type: 'string' }, description: 'Write relative paths, e.g. {"sheet":"art/hero.png","gif":"art/hero.gif"}. Also atlas, godot, tileset, tiled, recipe, apng or listed files. gif implies gif: {}.' }, overwrite: { type: 'boolean', default: false, description: 'Let saveAs replace existing files. Default: refuse.' }
    }
  };
  const validateInput = { ...projectInput, properties: { ...source, fps: { type: ['number', 'string'], description: 'Also check timing against a video frame rate (24, 25, "29.97", 30, 60 or a fraction): frameGrid lists durations off the grid.' } } };
  const coordinate = (minimum, maximum, description) => ({ type: 'integer', minimum, maximum, description });
  const guides = { type: 'object', description: 'Perspective guides: {horizon: row, vanish: [[x, y], …up to 3], iso: {tile: [32, 16], at: [x, y]}}.' };
  const inspectInput = {
    ...projectInput, properties: {
      guides,
      ...source,
      source: { type: 'object', description: 'Pose source for walks or motion, or stack for rotate or poseSheet. For walks, reuse sourceRevision as revision.' },
      poseSheet: {
        type: 'object', required: ['poses', 'headings'], additionalProperties: false, description: 'Named pose rows × camera headings; optional focus path, crop size and fixed socket phase. Reuse sourceRevision.',
        properties: {
          poses: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 16, uniqueItems: true, description: 'Named poses in row order.' }, headings: { type: 'array', items: { type: 'integer', minimum: 0, maximum: 359 }, minItems: 1, maxItems: 16, uniqueItems: true, description: 'Camera angles in column order, degrees.' },
          focus: { type: 'string', description: 'Path to center in each view.' }, size: { type: 'integer', minimum: 8, maximum: 256, default: 64, description: 'Focused crop side in pixels.' }, phase: { type: 'integer', minimum: 0, maximum: 359, default: 0, description: 'Fixed socket phase in degrees.' }
        }
      },
      rotate: {
        type: 'object', required: ['socket', 'heading', 'degrees'], additionalProperties: false,
        description: 'Lock the camera and turn one socket. Send source once, then reuse sourceRevision as revision.',
        properties: {
          socket: { type: 'string', description: 'Socket to rotate.' }, heading: { type: 'integer', minimum: 0, maximum: 359, description: 'Fixed camera angle in degrees.' }, degrees: {
            description: 'One or more angles from the authored socket pose.',
            oneOf: [
              { type: 'number', minimum: 0, maximum: 360 }, { type: 'array', minItems: 1, maxItems: 256, uniqueItems: true, items: { type: 'number', minimum: 0, maximum: 360 } }]
          }
        }
      },
      metadata: { type: 'object', description: 'Pose metadata from pixel_compile (metadata: true), for walks or motion review of a compiled revision.' },
      track: { type: 'object', description: '{chain,relative?,layers?,fps?}, {contacts:true,travel?} or cutout {part,rects,pivot?}.' },
      speed: { type: 'number', minimum: -4096, maximum: 4096, description: 'Motion view: pixels per second.' },
      ground: { type: 'integer', minimum: 0, maximum: CANVAS_SIDE - 1, description: 'Motion view: ground row.' },
      layers: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 64, description: 'Show only these named layers.' },
      reference: { type: 'string', description: 'Revision to compare against: adds a before/after image and the changed pixels.' }, beside: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 8, description: 'Revisions drawn under this one in the same view and image, to compare variants.' },
      frames: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 1024, description: 'Frame names to show, in order; * and ? match, as in "flash-*". Default: every frame.' },
      animation: { type: 'string', description: 'Show one animation in playback order instead of frames.' },
      stack: { type: 'array', items: { type: 'array', items: { type: 'string' } }, description: 'Cells of frames laid over one another, bottom first, instead of frames: [["body", "plate"]].' },
      region: { type: 'object', properties: { x: coordinate(0, 4095, 'Left pixel.'), y: coordinate(0, 4095, 'Top pixel.'), w: coordinate(1, 4096, 'Width in pixels.'), h: coordinate(1, 4096, 'Height in pixels.') }, required: ['x', 'y', 'w', 'h'], additionalProperties: false, description: 'Crop every frame to this canvas rectangle.' },
      grid: { type: 'boolean', default: false, description: 'Also return palette-key text grids with x/y rulers (at most 16,384 pixels).' },
      scale: { type: 'integer', minimum: 1, maximum: 16, description: 'Default: the largest that fits about 1024 px, at least 1.' },
      background: { type: 'string', default: 'checker', description: 'checker (default), transparent, a palette name or a hex color.' },
      view: { enum: ['color', 'silhouette', 'grayscale', 'onion', 'tile', 'parts', 'motion', 'walks'], default: 'color', description: 'walks reviews every rigid walk cycle in the pose source. onion and motion need animation; motion reports gait and loop joins. parts colours pixels by their owner. tile repeats each frame 3x3.' },
      native: { type: 'boolean', default: false, description: 'Also return a 1x contact sheet.' },
      palette: { type: 'boolean', default: false, description: 'Also list each palette key with its colour, pixels and the parts it colours.' },
      diagnostics: { type: 'boolean', default: false, description: 'Advisory frame, palette, timing and cleanup checks plus grid, stroke, ramp and dither faults.' },
      maxCells: { type: 'integer', minimum: 1, maximum: 256, description: 'At most this many evenly spaced cells; step and offset pick positions instead.' },
      columns: { type: 'integer', minimum: 1, maximum: 256, description: 'Cells to a row.' },
      step: { type: 'integer', minimum: 1, maximum: 1024, default: 1, description: 'Keep every step-th cell from offset; step 2 shows the A frames of an A/B strobe.' },
      offset: { type: 'integer', minimum: 0, maximum: 2047, default: 0, description: 'First position, from zero.' },
      every: { type: 'integer', minimum: 10, maximum: 60000, description: 'With animation: a cell per this many ms of playback, so holds and pacing show.' }
    }
  };
  const patchInput = {
    ...projectInput, properties: {
      ...source,
      changes: {
        type: 'array', minItems: 1, maxItems: 1024, description: 'Edits applied in order. Paths match error paths, such as frames[3].duration; lists also accept [name] and [-] to append.', items: {
          type: 'object', properties: {
            set: { type: 'string', description: 'Path to replace, or an object field to add.' },
            insert: { type: 'string', description: 'List position to insert before; [-] appends.' },
            remove: { type: 'string', description: 'Object field or list item to delete.' },
            paint: { type: 'string', description: 'Frame path such as frames[blink]; value: [{x, y, color}] canvas pixels after all layers (transparent erases).' },
            grid: { type: 'string', description: 'Frame path; value: {x, y, rows, erase?, mask?}, dots keep pixels.' },
            move: { type: 'string', description: 'Frame path; value: {x, y, w, h, dx, dy, mask?}.' },
            recolor: { type: 'string', description: 'Frame path; value: {x, y, w, h, from, to, mask?}.' },
            cleanup: { type: 'string', description: 'Frame path; value: {corners?, strays?, x?, y?, w?, h?, mask?, colors?}. Proposes fixes for doubled corners and stray pixels; check the report.' },
            scope: { enum: ['frame', 'inherited'], default: 'inherited', description: 'Canvas edits: inherited (default), or frame to leave frames that inherit it unchanged.' },
            value: { description: 'Replacement or edit data for the chosen operation.' }
          }, additionalProperties: false
        }
      },
      overlay: { type: 'object', description: 'A saved pixelforge-overlay to apply instead of changes.' }
    }
  };
  return [
    { name: 'pixel_help', description: `Quick start or topic: ${TOPICS.join(', ')}. Search with presets and find. For Node use draw and name png, gif, apng, sheet, walk or game.`, inputSchema: { type: 'object', properties: { tool: { type: 'string', description: 'Full tool definition, e.g. pixel_render. Add name for just one option.' }, topic: { enum: TOPICS, description: 'Help topic. Omit for the quick start.' }, name: { type: 'string', description: 'Preset name, draw format, guide/workflow/craft heading or word, or schema path (effects.bodies or all).' }, full: { type: 'boolean', default: false, description: 'With topic presets: each preset\'s file and animations too.' }, find: { type: 'string', description: 'With topic presets: search words.' }, brief: { type: 'boolean', default: false, description: 'Alone: a runnable recipe. With topic presets: names by kind, or up to four matches with find.' } }, additionalProperties: false }, annotations: { title: 'Pixelbolt guide and schema', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false } },
    { name: 'pixel_validate', description: 'Check a pixel art recipe for mistakes before inspecting or exporting it. Returns its revision id, size, frame timing, animations and clipping, without images or files.', inputSchema: validateInput, annotations: { title: 'Validate a pixel art recipe', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false } },
    { name: 'pixel_inspect', description: 'Review a PNG contact sheet with frame names and durations. Select frames or one animation in playback order. Use grid for exact pixels, region to zoom and view: walks for moving seams and crossings across facings. Call pixel_render to export.', inputSchema: inspectInput, annotations: { title: 'Inspect pixel art frames', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false } },
    { name: 'pixel_patch', description: 'Fix or tweak pixel art (one pixel, a colour, a frame or its timing) without redrawing it. Pass revision or project plus changes applied in order, such as {"set": "frames[blink].duration", "value": 120} or {"paint": "frames[blink]", "value": [{"x": 9, "y": 7, "color": "k"}]}; other paths look like palette.k or frames[blink].layers[body].ops[2].x2, and [*] is every item of a list (frames[*].layers[cape].palette recolours one layer in every frame). The patch is atomic and must validate. Returns the new revision, changed frames and a PNG when pixels can be compared. Timing edits appear in frames.durations.', inputSchema: patchInput, annotations: { title: 'Patch pixel art', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false } },
    { name: 'pixel_render', description: 'Export game files, contact sheet and checks from project, revision, preset or fromPng. Use saveAs for paths.', inputSchema: renderInput, annotations: { title: 'Export pixel art files', readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false } },
    { name: 'pixel_compile', description: 'Compile a source or preset into an editable recipe revision and contact sheet. Source formats cover sprite stacks, poses and strokes, unlit scenes, autotiles, particles and spells, fluids (smoke, fire, explosions and liquids), rigid bodies, ropes and cloth, crystals, falling sand, waves and normal maps.', inputSchema: { type: 'object', properties: { source: { type: 'object', description: 'A pixelforge-poses, -scene, -autotile, -fx, -fluid, -wave, -crystal, -powder, -bodies, -stack or -normals document (pixel_help topics). A normals source\'s recipe, or an fx symbol\'s {recipe, frame}, may be inline, a file under the server root or {"revision": id}.' }, preset: { type: 'string', description: 'Preset name e.g. smoke-puff instead of source.' }, size: { type: 'string', description: 'Canvas e.g. 32x32. Crop to most visible pixels or pad without scaling.' }, frames: { type: 'integer', minimum: 1, maximum: 256, description: 'Keep this many evenly spaced frames of each longer animation, playing as long as before; a count dividing a loop\'s frames keeps its step even. Lowering frames in a source cuts the effect short.' }, recolor: { type: 'string', description: 'Effects only: the same pixels in a theme\'s colours ("frost", "poison", "shadow"…) or one colour\'s ("#7a3fd6"). Drawn sprites keep theirs unless "frost sprites".' }, animation: { type: ['string', 'array'], items: { type: 'string' }, description: 'Keep only this animation (or these) of a source that makes several.' }, metadata: { type: 'boolean', default: false, description: 'Also return compiler metadata, and for poses with motions the poses they made (motionPoses).' }, slices: { type: 'boolean', default: false, description: 'Stacks only: the slices as a sheet to stack at run time, in place of baked headings.' }, draftViews: { type: 'object', additionalProperties: { type: 'array', items: { type: 'integer', minimum: 0, maximum: 359 }, maxItems: 16 }, description: 'Poses only, instead of compiling: draft grid parts turned to these angles, {"boot": [30, 330]}, as views to correct and paste into parts.<name>.views, with a comparison sheet.' }, sequence: { type: 'object', required: ['fps'], description: 'Bodies and falling sand only: write numbered PNG video frames (pixel_render\'s sequence options, animation naming the effect or clip) instead of a recipe; a match or clip may run past 256 frames.' } }, additionalProperties: false }, annotations: { title: 'Compile poses, tilesets, effects or fluids', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false } },
    { name: 'pixel_scene', description: 'Compose a pixelforge-scene and return its preview, placements, lights and warnings. Assets may be inline recipes, files under the server root or {"revision": id}. Export a replayable bundle, a looping GIF or numbered video frames. See pixel_help topic scenes.', inputSchema: { type: 'object', properties: { scene: { type: 'object', description: 'A pixelforge-scene manifest.' }, time: { type: 'integer', minimum: 0, default: 0, description: 'Elapsed whole milliseconds, including later loops.' }, lit: { type: 'boolean', default: true, description: 'Apply scene lighting.' }, density: { type: 'boolean', default: false, description: 'Outline placements: cyan at native size, red when enlarged.' }, view: { enum: ['color', 'grayscale', 'depth'], default: 'color', description: 'Preview colors, values or occlusion order.' }, guides, scale: { type: 'integer', minimum: 1, maximum: 16, description: 'Enlarge the scene preview.' }, export: { type: 'boolean', default: false, description: 'Write a replayable scene bundle.' }, gif: { type: 'object', properties: { scale: { type: 'integer', minimum: 1, maximum: 16, default: 1, description: 'Enlarge GIF frames.' }, fps: { type: ['number', 'string'], default: 25, description: 'Default 25.' }, background: { type: 'string', description: 'Opaque hex to blend onto. Default: 1-bit transparency.' } }, additionalProperties: false, description: 'Also write the whole scene as one looping GIF, through its duration once ({} for defaults).' }, sequence: { type: 'object', required: ['fps'], description: 'Also write numbered PNG frames for a video editor: pixel_render\'s sequence options, without animation and step.' } }, required: ['scene'], additionalProperties: false }, annotations: { title: 'Compose a pixel art scene', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } },
    { name: 'pixel_import', description: 'Import a native-resolution PNG or sprite sheet into an editable recipe revision. Supports RGB, RGBA, greyscale and indexed PNGs up to 8 bits per channel. A cutout also returns a pose sourceRevision for motion review.', inputSchema: { type: 'object', properties: { data: { type: 'string', description: 'Base64 PNG bytes.' }, path: { type: 'string', description: 'PNG file path relative to the server root.' }, name: { type: 'string', description: 'Name of the imported recipe.' }, atlas: { type: 'object', description: 'Unscaled Pixelbolt, Aseprite or TexturePacker atlas.' }, frame: { type: 'string', description: 'A sheet with no atlas: the size of one frame, such as "24x24".' }, padding: { type: 'integer', minimum: 0, maximum: 64, description: 'With frame: the empty border round each frame; found when left out.' }, frames: { type: 'integer', minimum: 1, maximum: 256, description: 'With frame: keep the first N cells, including empty frames. With pixelize: the number of sprites.' }, pixelize: { type: 'boolean', description: 'Enlarged or image-model pixel art: import its true pixels in a small palette, each sprite a frame. Lossy; read the notes.' }, colors: { type: ['integer', 'array'], items: { type: 'string' }, description: 'With pixelize: how many colours (16), or which, in hex.' }, names: { type: 'array', items: { type: 'string' }, description: 'Frame names, in order.' }, pitch: { type: 'number', minimum: 1, maximum: 64, description: 'With pixelize: source pixels to an art pixel; found if omitted.' }, align: { enum: ['sheet', 'center', 'ground'], description: 'With pixelize: where each sprite stands in its frame.' }, cutout: { type: 'object', description: 'Optional source-pixel pivot and margin, plus views keyed by direction. Each view selects two feet and optional arms as [x,y,w,h] rectangles. Name the frame on a sheet. Mirror a profile only with mirror: true. See pixel_help topic guide, name cutout.' } }, additionalProperties: false }, annotations: { title: 'Import a PNG as a recipe', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false } }
  ];
}
export const tools = toolDefinitions();
export const sequenceInput = tools.find(tool => tool.name === 'pixel_render').inputSchema.properties.sequence;

// The short listing is only a view. The supervisor and the worker still check against tools, and
// pixel_help reads those same definitions. Keep every option, annotation and top-level requirement.
// Nested objects are open here so a client never rejects a valid field just because its schema is deferred.
const briefDescriptions = {
  pixel_help: `Quick start or topic: ${TOPICS.join(', ')}. Use draw with png/gif/sheet, brief for a recipe or tool + name for one option.`,
  pixel_validate: 'Check a recipe and return a revision.',
  pixel_inspect: 'Review a contact sheet. Use grid to read exact pixels.',
  pixel_patch: 'Edit a recipe, e.g. changes:[{"set":"frames[blink].duration","value":120}]. Return a revision.',
  pixel_render: 'Export PNG, atlas, Godot and optional GIFs. Give a preset, project, revision or fromPng. Use expect for checks.',
  pixel_compile: 'Compile a source or preset to an editable revision.',
  pixel_scene: 'Preview or export a scene.',
  pixel_import: 'Turn a PNG or sheet into an editable revision.'
};
function briefTool({ name, annotations, inputSchema }) {
  function shape(field) {
    if (field.enum) return { enum: field.enum };
    return { type: field.type, ...(field.items && { items: shape(field.items) }) };
  }
  const properties = Object.fromEntries(Object.entries(inputSchema.properties).map(([key, field]) => [key, shape(field)]));
  return { name, description: briefDescriptions[name], inputSchema: { ...inputSchema, properties }, annotations };
}

export async function startMCP({ directory = 'output', root = process.cwd(), input = process.stdin, output = process.stdout, timeLimit = TOOL_TIME_LIMIT, memoryLimit = TOOL_MEMORY_LIMIT, skill = true, skillFolder, brief = false } = {}) {
  const instructions = brief ? briefInstructions : fullInstructions, listing = brief ? tools.map(briefTool) : tools;
  const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  let skillLoad;
  const host = createToolHost({ directory: path.resolve(directory), root: path.resolve(root), version, timeLimit, memoryLimit });
  const send = value => output.write(JSON.stringify(value) + '\n');
  let initialized = false, ui = false, protocol = versions[0];
  // One request, already parsed and checked by receive(), answered in arrival order.
  async function handle(request, signal, respond = send) {
    const { id, method, params } = request;
    if (params !== undefined && !isObject(params)) {
      respond({ jsonrpc: '2.0', id, error: { code: -32602, message: 'Invalid params: send an object with named fields, or omit params.' } });
      return;
    }
    const context = discoverRequest(request, versions, UI_MIME);
    if (context?.error) { respond({ jsonrpc: '2.0', id, error: context.error }); return; }
    const error = (code, message) => respond({ jsonrpc: '2.0', id, error: { code: context && code === -32002 ? -32602 : code, message } });
    const result = value => respond({ jsonrpc: '2.0', id, result: context ? completeResult(method, value, version) : value });
    if (method === 'ping') { result({}); return; }
    if (method === 'initialize') {
      if (!params || typeof params.protocolVersion !== 'string') { error(-32602, 'protocolVersion is required'); return; }
      if (params.capabilities !== undefined && !isObject(params.capabilities)) { error(-32602, 'initialize capabilities must be an object. Send {} if the client declares none.'); return; }
      if (params.clientInfo !== undefined) {
        if (!isObject(params.clientInfo)) { error(-32602, 'initialize clientInfo must be an object with a client name and version.'); return; }
        for (const key of ['name', 'version']) if (typeof params.clientInfo[key] !== 'string') {
          error(-32602, `initialize clientInfo.${key} must be a string.`); return;
        }
      }
      // The first initialize settles the session. A repeat is answered as the first was, so what the client has been
      // told since (its tool list, whether the viewer is there) still holds.
      if (!initialized) {
        initialized = true;
        const mimeTypes = params.capabilities?.extensions?.['io.modelcontextprotocol/ui']?.mimeTypes;
        ui = Array.isArray(mimeTypes) && mimeTypes.includes(UI_MIME);
        if (versions.includes(params.protocolVersion)) protocol = params.protocolVersion;
      }
      result({ protocolVersion: protocol, capabilities: { tools: {}, ...(ui && { resources: {} }) }, serverInfo: { name: 'pixelbolt', version }, instructions }); return;
    }
    const served = context?.modern && skill && (method === 'server/discover' || method.startsWith('skills/') || method.startsWith('resources/'))
      && await (skillLoad ??= loadSkill(version, skillFolder));
    if (method === 'server/discover') { result(discoverResult(versions, context.ui, instructions, served)); return; }
    if (!initialized && !context) { error(-32000, 'Initialize the server first'); return; }
    const showUI = context ? context.ui : ui;
    if (method === 'tools/list') { result({ tools: showUI ? listing.map(tool => pictureTools.has(tool.name) ? { ...tool, _meta: { ui: { resourceUri: UI_URI }, 'ui/resourceUri': UI_URI } } : tool) : listing }); return; }
    if (served && served.answer(method, params?.uri, result, error)) return;
    if ((showUI || served) && method === 'resources/list') {
      const resources = showUI ? [{ uri: UI_URI, name: 'Pixelbolt viewer', description: 'Play and inspect pixel art frames and animations.', mimeType: UI_MIME }] : [];
      if (served) resources.push(served.resource);
      result({ resources }); return;
    }
    if ((showUI || served) && method === 'resources/templates/list') { result({ resourceTemplates: [] }); return; }
    if ((showUI || served) && method === 'resources/read') {
      if (!showUI || params?.uri !== UI_URI) { error(-32002, 'Resource not found'); return; }
      const { viewerHTML } = await import('./mcp-app.js');
      // A host border separates the player controls from chat; omitted CSP means no network access is needed.
      result({ contents: [{ uri: UI_URI, mimeType: UI_MIME, text: viewerHTML(version), _meta: { ui: { prefersBorder: true } } }] }); return;
    }
    if (method !== 'tools/call') { error(-32601, `Unknown method: ${method}`); return; }
    const tool = tools.find(t => t.name === params?.name);
    if (!tool) {
      const name = params?.name;
      const guess = typeof name === 'string' && meant(name, tools.map(entry => entry.name));
      const problem = typeof name === 'string' ? `Unknown tool ${JSON.stringify(name)}` : 'Expected a tool name in params.name';
      error(-32602, `${problem}. ${guess ? `Did you mean ${JSON.stringify(guess)}?` : 'Call tools/list for the available names.'}`);
      return;
    }
    let { arguments: args = {} } = params;
    let parsed;
    if (typeof args !== 'object' || args === null || Array.isArray(args)) { error(-32602, 'Invalid tool arguments: expected an object'); return; }
    // An option the tool lacks is named, with the ones it has: an agent that guessed one reads what to use instead.
    const unknown = Object.keys(args).filter(key => !Object.hasOwn(tool.inputSchema.properties, key));
    if (unknown.length) { error(-32602, `Invalid tool arguments: ${tool.name} has no option ${unknown.map(key => JSON.stringify(key)).join(', ')}; its options are ${Object.keys(tool.inputSchema.properties).join(', ')}`); return; }
    try { ({ args, parsed } = parseTextArguments(args, tool.inputSchema.properties)); } catch (cause) { result({ isError: true, content: [textContent({ error: cause.message, path: cause.path })] }); return; }
    if (deeperThan(args, MAX_ARGUMENT_DEPTH)) { error(-32602, `Invalid tool arguments: nested more than ${MAX_ARGUMENT_DEPTH} levels deep`); return; }
    let reply;
    try { reply = await host.run(params.name, args, signal, showUI); } catch (cause) { error(-32603, `Internal error: ${cause.message}`); return; }
    // A cancelled call gets no response: the client has stopped waiting for it (MCP cancellation).
    if (signal.aborted) return;
    result(parsed.length ? { ...reply, content: [...reply.content, textContent({ note: `${parsed.join('; ')}. Send JSON values as they are, not inside strings.` })] } : reply);
  }
  // Requests are answered one at a time in arrival order, so initialization comes first and two calls never share
  // memory. Only ping and cancellations skip the queue, so a client can check the server and stop a call while one
  // runs. `waiting` holds the requests queued or running, oldest first.
  const waiting = [];
  let queuedBytes = 0, last = Promise.resolve();
  function enqueue(id, method, bytes, work, respond = send) {
    const entry = { id, method, bytes, controller: new AbortController() }, { signal } = entry.controller;
    waiting.push(entry); queuedBytes += bytes;
    // No request may end the server: anything work() didn't answer is answered here, and the next one runs.
    entry.done = last = last.then(() => signal.aborted ? undefined : work(signal))
      .catch(cause => { if (!signal.aborted) respond({ jsonrpc: '2.0', id: id ?? null, error: { code: -32603, message: `Internal error: ${cause.message}` } }); })
      .finally(() => { waiting.splice(waiting.indexOf(entry), 1); queuedBytes -= bytes; });
    return entry.done;
  }
  const reply = (bytes, message, respond = send) => enqueue(undefined, undefined, bytes, () => respond(message), respond);
  const invalid = (id = null, message = 'Invalid request') => ({ jsonrpc: '2.0', id, error: { code: -32600, message } });
  function dispatch(request, bytes, respond) {
    if (!request || typeof request !== 'object' || Array.isArray(request) || request.jsonrpc !== '2.0' || typeof request.method !== 'string') {
      return reply(bytes, invalid(), respond);
    }
    if (Object.hasOwn(request, 'id') && typeof request.id !== 'string' && !Number.isInteger(request.id)) {
      return reply(bytes, invalid(null, 'Invalid request ID: send a string or an integer.'), respond);
    }
    if (!Object.hasOwn(request, 'id')) {
      // A cancelled request still waiting is skipped; a running one is stopped. initialize can't be cancelled.
      const target = request.method === 'notifications/cancelled' ? request.params?.requestId : undefined;
      if (typeof target === 'string' || typeof target === 'number') for (const entry of waiting) if (entry.id === target && entry.method !== 'initialize') entry.controller.abort();
      return;
    }
    if (request.method === 'ping') return handle(request, undefined, respond).catch(cause => respond({ jsonrpc: '2.0', id: request.id, error: { code: -32603, message: `Internal error: ${cause.message}` } }));
    return enqueue(request.id, request.method, bytes, signal => handle(request, signal, respond), respond);
  }
  async function receiveBatch(requests, bytes) {
    // An initialize in the preceding line can still be queued in the same input chunk.
    if (!initialized) await waiting.find(entry => entry.method === 'initialize')?.done;
    if (!initialized || protocol !== '2025-03-26' || !requests.length) { reply(bytes, invalid()); return; }
    if (requests.length > MAX_WAITING) { reply(bytes, invalid(null, `Split the batch into groups of at most ${MAX_WAITING} messages.`)); return; }
    const responses = [], collect = message => responses.push(message);
    const pending = requests.map(request => {
      if (request?.jsonrpc === '2.0' && Object.hasOwn(request, 'id') && request.method === 'initialize') {
        return reply(0, invalid(typeof request.id === 'string' || Number.isInteger(request.id) ? request.id : null, 'Send initialize separately from a batch.'), collect);
      }
      return dispatch(request, 0, collect);
    });
    // Each member is individually cancellable. A batch of pings can finish immediately. A batch
    // containing only notifications has no response. Count the whole line until its members finish.
    const complete = Promise.all(pending).then(() => { if (responses.length) send(responses); });
    enqueue(undefined, undefined, bytes, () => complete);
  }
  function receive(line, bytes) {
    let request;
    try { request = JSON.parse(line); } catch { reply(bytes, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); return; }
    if (Array.isArray(request)) return receiveBatch(request, bytes);
    dispatch(request, bytes, send);
  }
  const tooLarge = prefix => reply(0, { jsonrpc: '2.0', id: leadingId(prefix), error: { code: -32600, message: `Request exceeds ${MAX_REQUEST_BYTES} bytes. Send a recipe once and reuse its revision id, or split the work.` } });
  // A broken transport can interrupt the read loop while a worker is running or the queue is full.
  // Abort outstanding requests immediately, then wait for their cleanup and close the worker.
  const disconnected = () => { for (const entry of waiting) entry.controller.abort(); };
  input.on('error', disconnected);
  try {
    input.setEncoding('utf8');
    let pending = '', discarding = null;
    // An oversized line is answered with an error and skipped up to its newline; the server keeps serving.
    for await (const chunk of input) {
      pending += chunk;
      let newline;
      while ((newline = pending.indexOf('\n')) !== -1) {
        const line = pending.slice(0, newline).replace(/\r$/, ''), bytes = Buffer.byteLength(line); pending = pending.slice(newline + 1);
        if (discarding !== null) { tooLarge(discarding); discarding = null; }
        else if (bytes > MAX_REQUEST_BYTES) tooLarge(line.slice(0, 4096));
        else if (line.trim()) { const batch = receive(line, bytes); if (batch) await batch; }
        // Reading pauses while more than one request's worth waits, so a client can't queue without bound. ping and
        // cancellations sent meanwhile are read once the queue is short again.
        while (queuedBytes > MAX_REQUEST_BYTES || waiting.length > MAX_WAITING) await waiting[0].done;
      }
      if (Buffer.byteLength(pending) > MAX_REQUEST_BYTES) { if (discarding === null) discarding = pending.slice(0, 4096); pending = ''; }
    }
    if (discarding !== null) tooLarge(discarding);
    else if (pending.trim()) await receive(pending, Buffer.byteLength(pending));
  } catch (cause) {
    disconnected();
    throw cause;
  } finally {
    input.off('error', disconnected);
    try { await last; } finally { await host.close(); }
  }
}
