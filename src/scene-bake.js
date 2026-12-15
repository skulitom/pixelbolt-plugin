// Lossless, finite scene-to-recipe compilation. Union the source exposure
// boundaries, never round them onto a video grid. Keep editable placement
// layers and share cropped stamps. Verify every result before returning it.
import { fail, FRAME_AREA, renderProject } from './core.js';
import { renderScene } from './scene.js';
import { planScene } from './scene-plan.js';

function timeline(scene) {
  const { duration } = scene,
    starts = new Set([0]);
  let loop = true,
    operations = 0,
    pixels = 0,
    visits = 0;
  const add = (t, path) => {
    if (++visits > 1000000) fail(path, 'more than a million exposure visits');
    if (t > 0 && t < duration) starts.add(t);
    if (starts.size > 256 || starts.size * scene.width * scene.height > FRAME_AREA)
      fail(path, `${starts.size} exposures exceed 256 frames or 4,194,304 frame pixels. Shorten scene.duration.`);
  };
  for (const [i, p] of scene.instances.entries()) {
    const path = `scene.instances[${i}] (${p.name ?? p.asset})`;
    if (p.tilemap || p.trajectory || p.shade || p.haze || p.shadow || Array.isArray(p.lift) || p.repeat.some((n) => n !== 1))
      fail(path, 'baking needs individual sprites on fixed placements, with optional point attachments, cues and constant lift');
    const asset = scene.assets[p.asset].recipe;
    const cues = [{ ...p, time: 0 }, ...(p.sequence ?? [])];
    if (p.sequence?.length) loop = false;
    for (const [j, cue] of cues.entries()) {
      const end = cues[j + 1]?.time ?? duration;
      add(cue.time, path);
      if (!cue.animation || cue.time === end || (!j && p.hidden)) continue;
      const clip = asset.animations[cue.animation];
      if (!clip.loop || duration % clip.duration) loop = false;
      let t = cue.time - (clip.loop ? (p.phase ?? 0) % clip.duration : (p.phase ?? 0));
      do {
        for (const f of clip.frames) {
          if (t >= end) break;
          if (t > cue.time) add(t, path);
          t += asset.frames[f].duration;
        }
      } while (clip.loop && t < end);
    }
    // A full stamp plus the corresponding layer composite. Transparent
    // margins and overlaps can lower this cost once the stamps are cropped.
    pixels += 2 * asset.width * asset.height * p.scale * p.scale;
    operations++;
    if (operations > 64) fail(path, 'over 64 placement layers, split this assembly');
    if (operations * starts.size > 20000 || pixels * starts.size > 67108864)
      fail(
        path,
        `${starts.size} exposures of ${operations} layers need up to ${pixels * starts.size} drawing pixels. Crop or split the assembly.`
      );
  }
  return {
    times: [...starts].sort((a, b) => a - b),
    loop,
    framePixels: starts.size * scene.width * scene.height,
    operations: operations * starts.size,
    pixels: pixels * starts.size
  };
}

export function compileScene(source) {
  if (source.duration === undefined) fail('scene.duration', 'choose an explicit bake duration in milliseconds');
  const { scene, plan: authoring } = planScene(source),
    { width, height, duration } = scene;
  for (const k of ['lighting', 'haze', 'camera'])
    if (source[k] !== undefined) fail('scene.' + k, 'an editable sprite bake cannot preserve this pass');
  for (const [id, asset] of Object.entries(scene.assets))
    if (asset.normal || asset.emissive) fail('scene.assets.' + id, 'remove normal and emissive passes for an unlit sprite bake');
  const plan = timeline(scene),
    symbols = {},
    palette = {},
    assets = new Map(),
    colors = new Map(),
    interned = new Map();
  const keys = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let cells = 0;
  function color(data, k, where) {
    const rgba = data.slice(k, k + 4);
    if (!rgba[3]) return '.';
    const hex = '#' + Array.from(rgba, (v) => v.toString(16).padStart(2, '0')).join('');
    if (!colors.has(hex)) {
      if (colors.size === 256) fail(where, 'baking needs more than 256 visible colors');
      const key = keys[colors.size] ?? String.fromCharCode(0x100 + colors.size);
      colors.set(hex, key);
      palette[key] = hex;
    }
    return colors.get(hex);
  }
  function sprite(draw, project) {
    let cache = assets.get(draw.asset);
    if (!cache) {
      cache = new Map();
      assets.set(draw.asset, cache);
    }
    if (cache.has(draw.frame)) return cache.get(draw.frame);
    const data = project.frames[draw.frame].data,
      where = 'scene.assets.' + draw.asset;
    let left = project.width,
      top = project.height,
      right = -1,
      bottom = -1;
    for (let i = 0; i < data.length; i += 4)
      if (data[i + 3]) {
        const x = (i / 4) % project.width,
          y = Math.floor(i / (4 * project.width));
        left = Math.min(x, left);
        top = Math.min(y, top);
        right = Math.max(x, right);
        bottom = Math.max(y, bottom);
      }
    let result = null;
    if (right >= 0) {
      const rows = [];
      for (let y = top; y <= bottom; y++) {
        let row = '';
        for (let x = left; x <= right; x++) row += color(data, 4 * (y * project.width + x), where);
        rows.push(row);
      }
      const grid = rows.join('\n');
      if (!interned.has(grid)) {
        const label = 'cel' + interned.size;
        interned.set(grid, label);
        symbols[label] = rows;
        cells += rows.length * rows[0].length;
      }
      result = { symbol: interned.get(grid), left, top };
    }
    cache.set(draw.frame, result);
    return result;
  }
  const labels = new Set();
  const names = scene.instances.map((p, i) => {
    const name = p.name ?? 'part' + i;
    if (!/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(name) || labels.has(name))
      fail(`scene.instances[${i}].name`, 'choose a unique layer identifier for baking');
    labels.add(name);
    return name;
  });
  const references = [];
  const frames = plan.times.map((time, k) => {
    const view = renderScene(scene, { time, draws: true }),
      points = {},
      layers = [];
    references.push(view.data);
    for (const draw of view.draws) {
      const name = names[draw.instance],
        project = scene.assets[draw.asset].recipe;
      const s = sprite(draw, project),
        { scale, x, y } = draw;
      const ops = s
        ? [{ op: 'stamp', symbol: s.symbol, x: x + s.left * scale, y: y + s.top * scale, ...(scale !== 1 && { scale }) }]
        : [];
      layers.push({ name, ops });
      for (const [label, [u, v]] of Object.entries(project.frames[draw.frame].points ?? {})) {
        const key = name + '-' + label;
        if (key.length > 64 || Object.hasOwn(points, key) || Object.keys(points).length >= 64)
          fail('scene.instances.' + name, `too many, long or ambiguous baked points at ${key}`);
        points[key] = [x + u * scale, y + v * scale];
      }
    }
    return {
      name: 'time' + time,
      duration: (plan.times[k + 1] ?? duration) - time,
      layers,
      ...(Object.keys(points).length && { points })
    };
  });
  const recipe = {
    version: 1,
    name: source.name,
    width,
    height,
    background: source.background ?? '#10121e',
    palette,
    symbols,
    frames,
    animations: { play: { frames: frames.map((f) => f.name), loop: plan.loop } }
  };
  const rendered = renderProject(recipe, { stats: true });
  for (const [i, frame] of rendered.frames.entries())
    if (frame.data.some((v, k) => v !== references[i][k]))
      fail('scene', `layer compositing differs at ${plan.times[i]} ms, keep the original scene`);
  return {
    recipe,
    metadata: { duration, plan, symbols: interned.size, symbolCells: cells, work: rendered.work, ...(authoring && { authoring }) },
    warnings: scene.warnings
  };
}
