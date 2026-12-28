// Build deterministic sprite bundles and write their members together. Every animation reuses its frames' PNG streams.
import { renderProject, buildAtlas, scalePixels, displayPixels, displayScale, PixelError, isObject, animationFps, namesAnimations, exportsStill, exportAtlas, stillTileSet, largestScale } from './core.js';
import { normalProject } from './materials.js';
import { encodePNG, pngFrameEncoder, animationFromPNGFrames, crc32 } from './png.js';
import { readFile, readdir, mkdir, access, rmdir, stat, realpath } from 'node:fs/promises';
import path from 'node:path';
import { writeFailure, writeFileGroup } from './write-group.js';
import { embedRecipe, recipeKind } from './share.js';
import { spriteFrames, tileSets, canvasTexture, normalsYUp } from './godot.js';
import { tiledTileset } from './tiled.js';
import { autotileFrames } from './autotile.js';
import { createHash } from 'node:crypto';
import { clipTrack } from './clip-track.js';
import { pixelWidth } from './review-player.js';

const json = value => JSON.stringify(value, null, 2) + '\n';
// Compact, deterministic JSON for generated recipes: any object or array that fits within `width` columns stays on one
// line and larger ones open one entry per line, so frames and operations read as single lines. Pixel grids (symbol
// rows, grid and rule rows, templates, masks) always keep one row per line, so the art stays visible as text. Parses
// back to the same value as JSON.stringify.
const GRID_KEYS = new Set(['rows', 'template', 'match', 'replace', 'mask', 'directions']);
export function formatJSON(value, width = 120) {
  const entries = object => Object.entries(object).filter(([, v]) => v !== undefined);
  const inline = v => Array.isArray(v) ? `[${v.map(inline).join(', ')}]`
    : v !== null && typeof v === 'object' ? (entries(v).length ? `{ ${entries(v).map(([k, x]) => `${JSON.stringify(k)}: ${inline(x)}`).join(', ')} }` : '{}')
    : JSON.stringify(v);
  // A grid is an array of several strings under a grid key, or any value of a `symbols` map. `key` is the value's own
  // key and `parent` its container's key.
  const hasGrid = (v, key, parent) => {
    if (v === null || typeof v !== 'object') return false;
    if (Array.isArray(v)) return ((GRID_KEYS.has(key) || parent === 'symbols') && v.length > 1 && v.every(row => typeof row === 'string')) || v.some(x => hasGrid(x, null, key));
    return entries(v).some(([k, x]) => hasGrid(x, k, key));
  };
  const format = (v, indent, lead, key, parent) => {
    if (v === null || typeof v !== 'object') return JSON.stringify(v);
    const flat = inline(v);
    if (!hasGrid(v, key, parent) && indent.length + lead + flat.length <= width) return flat;
    const inner = `${indent}  `;
    if (Array.isArray(v)) return v.length ? `[\n${v.map(x => inner + format(x, inner, 0, null, key)).join(',\n')}\n${indent}]` : '[]';
    return `{\n${entries(v).map(([k, x]) => { const label = `${JSON.stringify(k)}: `; return inner + label + format(x, inner, label.length, k, key); }).join(',\n')}\n${indent}}`;
  };
  return format(value, '', 0, null, null) + '\n';
}
export function generateCSS(project, atlas) {
  // A trimmed atlas cannot back a fixed-size element without showing neighbouring frames, so trimmed recipes
  // switch between the full-canvas frame PNGs instead of sliding a background position.
  const trimmed = Boolean(project.sheet.trim), size = `width: ${project.width * project.sheet.scale}px; height: ${project.height * project.sheet.scale}px;`;
  const image = frame => `background-image: url("frames/${frame.name}.png");`;
  const place = frame => { const rect = atlas.metadata.frames[frame.name].frame; return `background-position: -${rect.x}px -${rect.y}px;`; };
  const show = trimmed ? image : place;
  const lines = [`/* Pixelbolt: ${trimmed ? 'frames switch between the full-canvas images in frames/.' : 'atlas coordinates are pixels at the exported scale.'} */`, `.pf-${project.name} {`, `  display: inline-block;`, `  ${size}`, trimmed ? `  ${image(project.frames[0])}` : `  background-image: url("${project.name}.png");`, `  background-repeat: no-repeat; image-rendering: pixelated;`, `}`];
  for (const [key, anim] of Object.entries(project.animations)) {
    const id = `pf-${project.name}-${key}`;
    lines.push(`.${id} { ${show(project.frames[anim.frames[0]])} animation: ${id} ${anim.duration}ms steps(1, end) ${anim.loop ? 'infinite' : '1 forwards'}; }`, `@keyframes ${id} {`);
    let elapsed = 0;
    for (const index of anim.frames) {
      const f = project.frames[index];
      lines.push(`  ${Number((elapsed / anim.duration * 100).toFixed(8))}% { ${show(f)} }`);
      elapsed += f.duration;
    }
    lines.push(`  100% { ${show(project.frames[anim.loop ? anim.frames[0] : anim.frames.at(-1)])} }`, `}`);
  }
  lines.push('@media (prefers-reduced-motion: reduce) {', ...Object.keys(project.animations).map(key => `  .pf-${project.name}-${key} { animation: none; }`), '}');
  return lines.join('\n') + '\n';
}
// `normal`: a normal recipe aligned with `spec` (the same size and frame names in the same order, as compileNormals
// makes one). Its sheet is written beside the colour sheet on the same grid, as authored (+Y down) and with green
// flipped as Godot and Unity read a normal map, with a Godot CanvasTexture pairing the two that the SpriteFrames then
// draws through, so an AnimatedSprite2D with it takes light from Light2D nodes.
export async function createBundle(spec, { normal, plain = false, origins, motionTrack, paper2d = false, emissive, rendered } = {}) {
  if (typeof plain !== 'boolean') throw new PixelError('plain','expected true or false');
  if (plain && normal !== undefined) throw new PixelError('plain','choose plain export or a normal pass');
  if (typeof paper2d !== 'boolean') throw new PixelError('paper2d','expected true or false');
  if (emissive !== undefined && (!paper2d || plain))
    throw new PixelError('emissive','supply paper2d and a normal map before emission in slot 1');
  // `rendered` is the project already drawn (pack's finished frames); `spec` then only names its frames and animations.
  const project = rendered ?? renderProject(spec, { normals: !plain && normal === undefined }, origins);
  const { width, height, sheet, frames, name } = project;
  const atlas = buildAtlas(project);
  const tiles = godotTiles(spec, project, atlas);
  // Stills (a recipe whose animations are {}: icons, UI states, a 9-slice panel) and a tile set with no animations of
  // its own have only the flipbook of every frame, which is no animation: they get no SpriteFrames, animated PNGs, CSS
  // or player, their atlas lists no animations or frame tags (core's exportAtlas), and their preview shows the sheet.
  const still = exportsStill(spec, project);
  atlas.metadata = exportAtlas(spec, project, atlas.metadata);
  const animationPixels = still ? 0 : Object.values(project.animations).reduce((sum, a) => sum + a.frames.length * width * height * sheet.scale ** 2, 0);
  if (animationPixels > 67108864) {
    // The fix is at sheet.scale when a smaller one fits, and in the animations when not even scale 1 does.
    const s = sheet.scale, fits = largestScale(animationPixels / (s * s), 67108864, s), played = animationPixels / (width * height * s * s);
    throw new PixelError(fits ? 'project.sheet.scale' : 'project.animations', `the animations play ${played} frames of ${width * s}×${height * s}, past the 67,108,864 animation pixels an export holds; ${fits ? `scale ${fits} is the largest that fits, or shorten them` : 'shorten them'}`);
  }
  // Every frame is also written whole to frames/ at the sheet's scale. A trimmed sheet packs only what is drawn, so its
  // atlas can be small where those are not, and stills and frames no animation plays are in no animation's count: 40
  // stills of 128×128 at scale 16 made 167,772,160 pixels of them with nothing said.
  const framePixels = frames.length * width * height * sheet.scale ** 2;
  if (framePixels > 67108864) {
    const s = sheet.scale, fits = largestScale(framePixels / (s * s), 67108864, s);
    throw new PixelError('project.sheet.scale', `the ${frames.length} frames of ${width * s}×${height * s} written to frames/ are past the 67,108,864 pixels an export's frames hold; scale ${fits} is the largest that fits`);
  }
  const files = new Map();
  files.set(`${name}.png`, encodePNG(atlas.data, atlas.width, atlas.height));
  files.set(`${name}.atlas.json`, Buffer.from(json(atlas.metadata)));
  if (motionTrack !== undefined) {
    const track = clipTrack(project, motionTrack);
    if (track.fallback) project.warnings.push('motionTrack uses time: ' + track.fallback.join(', '));
    track.binding = { source: digest(JSON.stringify([1, spec, motionTrack])) };
    writeTrack(files, name, track);
    files.set('clip-player.js', await readFile(new URL('./clip-player.js', import.meta.url)));
  }
  if (tiles) files.set(`${name}.tileset.tres`, Buffer.from(tiles.text));
  if (tiles?.tiled) files.set(`${name}.tsx`, Buffer.from(tiles.tiled));
  // Preserve the two-file PNG + SpriteFrames path. A generated pass
  // gets its own lit resource. Authored passes keep their existing binding.
  const litName = normal === undefined ? name+'.lit.tres' : name+'.tres';
  const godot = still ? null : spriteFrames(atlas.metadata, normal !== undefined ? { image: `${name}.canvas.tres` } : {});
  if (godot) files.set(`${name}.tres`, Buffer.from(godot.text));
  if (!plain) {
    // Rendered for its frames only: the sheet it would pack by itself is never written (a normal pass with a flat
    // background fills every frame, and its own trimmed atlas was refused at a scale the colour sheet holds).
    const pass = normal === undefined ? normalProject(project) : renderProject({ ...normal, sheet: { ...(isObject(spec.sheet) ? spec.sheet : {}), trim: false, scale: 1 } });
    const differs = pass.width !== width || pass.height !== height ? `it is ${pass.width}×${pass.height} and the colour recipe ${width}×${height}` : pass.frames.length !== frames.length ? `it has ${pass.frames.length} frames and the colour recipe ${frames.length}` : pass.frames.find((frame, i) => frame.name !== frames[i].name);
    if (differs) throw new PixelError('normal', `a normal pass shares the colour recipe's size and frames: ${typeof differs === 'string' ? differs : `its frame "${differs.name}" is "${frames[pass.frames.indexOf(differs)].name}" in the colour recipe`}. Derive it from this recipe with a pixelforge-normals source`);
    // The normal sheet is drawn on the colour sheet's own cells, so the atlas and the SpriteFrames read both sheets at
    // the same place. A trimmed colour sheet packs each frame by what it draws and gives frames with the same picture
    // one cell, so those frames need the same normals there.
    if (project.sheet.trim) {
      const owners = new Map();
      pass.frames.forEach((frame, i) => {
        const cell = project.sheet.layout[i], at = `${cell.x},${cell.y}`, first = owners.get(at);
        if (cell.empty) return;
        if (first === undefined) { owners.set(at, i); return; }
        const other = project.sheet.layout[first], row = (data, box, y) => data.subarray(((box.sy + y) * width + box.sx) * 4, ((box.sy + y) * width + box.sx + box.w) * 4);
        for (let y = 0; y < cell.h; y++) {
          const mine = row(frame.data, cell, y), theirs = row(pass.frames[first].data, other, y);
          if (mine.some((value, k) => value !== theirs[k])) throw new PixelError('normal', `the trimmed colour sheet draws frames "${frames[first].name}" and "${frames[i].name}" from one cell, as their pictures are the same, but their normals differ there: give them the same normals, or set sheet.trim to false`);
        }
      });
    }
    const lit = buildAtlas({ ...pass, sheet: project.sheet });
    files.set(`${name}.normal.png`, encodePNG(lit.data, lit.width, lit.height));
    files.set(`${name}.normal_y_up.png`, encodePNG(normalsYUp(lit.data), lit.width, lit.height));
    files.set(`${name}.canvas.tres`, Buffer.from(canvasTexture({ diffuse: `${name}.png`, normal: `${name}.normal_y_up.png` })));
  }
  if (paper2d) {
    if (still) throw new PixelError('paper2d','choose an animated sprite sheet');
    if (emissive !== undefined) {
      if (sheet.trim) throw new PixelError('emissive','set sheet.trim to false so every pass has a full, independent frame');
      const glow = renderProject({ ...emissive, sheet: { scale:1, trim:false } });
      if (glow.width !== width || glow.height !== height || glow.frames.length !== frames.length ||
          glow.frames.some((f,i) => f.name !== frames[i].name))
        throw new PixelError('emissive','match the colour canvas and ordered frame names');
      const aligned = buildAtlas({ ...glow, sheet });
      files.set(name + '.emissive.png', encodePNG(aligned.data, aligned.width, aligned.height));
    }
    files.set('pixelbolt_paper2d.py', await readFile(new URL('./pixelbolt_paper2d.py', import.meta.url)));
    writePaper(files,name);
  }
  if (godot && !plain && normal === undefined) {
    files.set(litName, Buffer.from(spriteFrames(atlas.metadata, { image:name+'.canvas.tres' }).text));
  }
  // Frame times Godot holds as fractions play within a ten-millionth of their length: a fact for whoever opens the
  // .tres, written in README.txt and kept in `notes`, not a warning for every reply to carry.
  const notes = [];
  if (godot?.approximate.length) notes.push(`${name}.tres: the frame times of ${godot.approximate.length === 1 ? 'animation' : 'animations'} ${godot.approximate.slice(0, 8).join(', ')}${godot.approximate.length > 8 ? ', …' : ''} share no step of 9 ms or more, so Godot gets fractional frame durations, kept as 32-bit floats: each frame plays within a ten-millionth of its length. Frame times in multiples of 10 ms are exact.`);
  if (!rendered) files.set(`${name}.pixel.json`, Buffer.from(json(spec)));
  if (!still) files.set(`${name}.css`, Buffer.from(generateCSS(project, atlas)));
  const frameWidth = width * sheet.scale, frameHeight = height * sheet.scale;
  const encodeFrame = pngFrameEncoder(frameWidth, frameHeight);
  const encoded = frames.map(frame => {
    const data = sheet.scale === 1 ? frame.data : scalePixels(frame.data, width, height, sheet.scale);
    const { bytes, compressed } = encodeFrame(data);
    files.set(`frames/${frame.name}.png`, bytes);
    return { name: frame.name, duration: frame.duration, compressed };
  });
  // Browsers play an animation frame of 10 ms or less at 100 ms, ten times too slow, so the APNGs give such frames
  // 11 ms, the shortest that plays as written. The atlas, CSS and Canvas player keep the exact durations.
  const raised = new Set();
  if (!still) for (const [key, anim] of Object.entries(project.animations)) files.set(`animations/${key}.png`, animationFromPNGFrames(anim.frames.map(i => {
    const frame = encoded[i];
    if (frame.duration > 10) return frame;
    raised.add(frame.name);
    return { ...frame, duration: 11 };
  }), frameWidth, frameHeight, anim.loop));
  if (raised.size) project.warnings.push(`${raised.size} frame${raised.size === 1 ? '' : 's'} of 10 ms or less (${[...raised].slice(0, 8).join(', ')}${raised.size > 8 ? ', …' : ''}) last 11 ms in the animated PNGs: browsers play such short frames at 100 ms. The atlas, CSS and player keep the exact durations.`);
  if (!still) files.set('player.js', await readFile(new URL('./runtime.js', import.meta.url)));
  // Game assets always use the requested sheet grid, including trimmed or
  // paired material passes. Embed a separate screen render for playback.
  const views = new Map();
  const pitch = still ? 1 : displayScale(project, animationPixels / (frameWidth * frameHeight));
  if (pitch > 1) {
    const screen = pngFrameEncoder(width * pitch, height * pitch);
    const seen = new Map();
    for (const [key, anim] of Object.entries(project.animations)) {
      const played = anim.frames.map(i => {
        if (!seen.has(i)) {
          const { data, duration } = frames[i];
          const { compressed } = screen(displayPixels(data, width, height, pitch));
          seen.set(i, { duration: Math.max(11, duration), compressed });
        }
        return seen.get(i);
      });
      views.set(key, 'data:image/png;base64,' + animationFromPNGFrames(played, width * pitch, height * pitch, anim.loop).toString('base64'));
    }
  }
  // Without the editable recipe, neither the page nor the README points to one.
  const written = text => (rendered ? text.replace(` · <a href="${name}.pixel.json">Editable source</a>`, '').replace(`${name}.pixel.json: editable source\n`, '') : text);
  files.set('preview.html', Buffer.from(written(still ? sheetHTML(project, Boolean(tiles)) : previewHTML(project, views, pitch))));
  const lit = plain ? '' : `\n${name}.normal.png: the normal pass on the same grid, +Y down as Pixelbolt draws it\n${name}.normal_y_up.png: the same with green flipped, as Godot and Unity read a normal map\n${name}.canvas.tres: a Godot 4 CanvasTexture of ${name}.png and ${name}.normal_y_up.png; ${still ? `a Sprite2D takes ${name}.canvas.tres as its texture and is shaded by PointLight2D and DirectionalLight2D nodes. Keep the three files together` : `${litName} draws through it, so an AnimatedSprite2D with ${litName} is shaded by PointLight2D and DirectionalLight2D nodes, and a Sprite2D takes ${name}.canvas.tres as its texture. Keep the four files together`}\n`;
  // The sheet is called transparent only when it holds a pixel that is not fully opaque.
  let kind = 'opaque RGBA';
  for (let i = 3; i < atlas.data.length; i += 4) if (atlas.data[i] !== 255) { kind = 'transparent RGBA'; break; }
  const phaser = `\nPhaser: in preload(), this.load.atlas('${name}', '${name}.png', '${name}.atlas.json');\nIn create(), this.add.sprite(0, 0, '${name}', '${project.frames[0].name}');\n`;
  files.set('README.txt', Buffer.from(written(tiles ? tilesetReadme(project, tiles, still, kind) : still ? stillsReadme(project, kind) : spriteReadme(project, kind)) + phaser + lit + (still ? '' : timingText(project)) + notes.map(note => `\nGodot: ${note}\n`).join('')));
  // A forced export over an earlier export of this recipe removes the frame and animation PNGs that export's atlas
  // lists and this one no longer has. Another recipe's export in the same folder keeps its PNGs, and so does a PNG
  // put in frames/ by hand.
  return { project, atlas, files, notes, still, owns: { marker: `${name}.atlas.json`, folders: ['frames', 'animations'], match: /^(?:frames|animations)\/[^/]+\.png$/, listed: atlasFiles, peers: /\.atlas\.json$/, resources: bundleResources(name) } };
}
// The top-level files an export writes only sometimes (a tile set's TileSet and Tiled tileset; an animated recipe's
// SpriteFrames, CSS and player), each with how to tell that an export of this recipe wrote it: the text Pixelbolt writes
// there, naming this recipe's sheet (a lit SpriteFrames names its CanvasTexture instead), which an editor that saves
// the file over changes. A forced export over an earlier one removes those it no longer writes. player.js is every
// sprite's in the folder, so it goes only when no other export is there. A normal pass's CanvasTexture and normal maps
// are never removed: a TileSet, SpriteFrames or scene an editor saved, which stays, may draw through them, and left
// behind they are files nothing this export writes names.
const digest = data => createHash('sha256').update(data).digest('hex');
function writePaper(files,name) {
  const layers = ['.atlas.json','.png','.normal.png','.emissive.png'].map(ext=>name+ext).filter(f=>files.has(f));
  const hashes = Object.fromEntries(layers.map(f=>[f,digest(files.get(f))]));
  files.set(name+'.paper2d.json',Buffer.from(json({ version:1, atlas:layers[0], hashes, slots:layers.slice(2),
    normal:'RGB +X right, +Y down, +Z toward camera', emission:'sRGB, straight alpha', geometry:'colour' })));
}
function writeTrack(files, name, track) {
  track.binding.atlas = digest(files.get(name + '.atlas.json'));
  track.binding.sheet = digest(files.get(name + '.png'));
  const bytes = Buffer.from(json(track));
  if (bytes.length > 8388608) throw new PixelError('motionTrack', 'over 8 MiB of occurrences and markers');
  files.set(name + '.motion.json', bytes);
  files.set(name + '.motion.sha256', Buffer.from(digest(bytes) + '\n'));
}

// Rebuild from the known inputs. Identical frame pixels alone cannot
// authorize a contact list, animation reorder or changed travel settings.
export function verifyMotionTrack(files, spec, settings) {
  const name = spec.name, project = renderProject(spec), desired = clipTrack(project, settings);
  const copy = new Map(files);
  writeTrack(copy, name, { ...desired, binding: { source: digest(JSON.stringify([1, spec, settings])) } });
  for (const ext of ['.motion.json', '.motion.sha256']) {
    if (!files.has(name + ext) || !copy.get(name + ext).equals(files.get(name + ext)))
      throw new PixelError('motionTrack', 'stale or altered motion delivery');
  }
  return JSON.parse(copy.get(name + '.motion.json'));
}

const bundleResources = name => {
  const sheet = image => `\n[ext_resource type="Texture2D" path="${image}" id="1_sheet"]\n`, tileset = /^<\?xml version="1\.0" encoding="UTF-8"\?>\n<tileset version="[\d.]+" name="([^"]*)" /;
  return [
    { file: `${name}.tileset.tres`, wrote: text => text.startsWith('[gd_resource type="TileSet" format=3]\n') && text.includes(sheet(`${name}.png`)) },
    { file: `${name}.tsx`, wrote: text => tileset.exec(text)?.[1] === name && text.includes(`\n <image source="${name}.png" `) && !text.includes('tiledversion=') },
    { file: `${name}.tres`, wrote: text => text.startsWith('[gd_resource type="SpriteFrames" format=3]\n') && (text.includes(sheet(`${name}.png`)) || text.includes(sheet(`${name}.canvas.tres`))) },
    { file: `${name}.lit.tres`, wrote: text => text.startsWith('[gd_resource type="SpriteFrames" format=3]\n') && text.includes(sheet(`${name}.canvas.tres`)) },
    { file: `${name}.css`, wrote: text => text.startsWith('/* Pixelbolt: ') && text.includes(`\n.pf-${name} {\n`) },
    { file: 'player.js', shared: true, wrote: async text => text === await readFile(new URL('./runtime.js', import.meta.url), 'utf8') }
  ];
};
// A recipe's frames as one sheet of a Godot TileSet (see tileSets in godot.js), or null when it is no tile set. It is
// one when its autotile frames hold at least two masks, or when a frame has a tile field; then every other frame that
// draws something, or has a tile field, is a plain tile. Each terrain's editor colour is the commonest opaque colour of
// its fullest tile. A recipe without animations of its own (the field left out, or stills) has only the flipbook of
// every frame, so no tile animates.
export function tileSource(spec, project, atlas, { name = project.name, terrain = name, image } = {}) {
  const tiles = autotileFrames(spec), layered = project.frames.filter(frame => frame.tile?.corners).map(frame => ({ frame: frame.name, corners: frame.tile.corners }));
  const tiled = new Set([...tiles, ...layered].map(tile => tile.frame));
  if (new Set(tiles.map(tile => tile.mask)).size < 2 && !project.frames.some(frame => frame.tile)) return null;
  const drawn = frame => { for (let i = 3; i < frame.data.length; i += 4) if (frame.data[i]) return true; return false; };
  const plain = project.frames.filter(frame => !tiled.has(frame.name) && (frame.tile || drawn(frame))).map(frame => frame.name);
  const fullest = new Map(), colors = {};
  for (const tile of tiles) {
    const key = tile.terrain ?? terrain, best = fullest.get(key);
    if (!best || popcount(tile.mask) > popcount(best.mask)) fullest.set(key, tile);
  }
  // A layered terrain's tile is the first with it at every corner: its plain tile, before its variants.
  const plainTiles = new Set();
  for (const tile of layered) if (new Set(tile.corners).size === 1 && !plainTiles.has(tile.corners[0])) { plainTiles.add(tile.corners[0]); fullest.set(tile.corners[0], tile); }
  for (const [key, tile] of fullest) {
    const data = project.frames.find(frame => frame.name === tile.frame).data, counts = new Map();
    for (let i = 0; i < data.length; i += 4) if (data[i + 3] === 255) { const id = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2]; counts.set(id, (counts.get(id) ?? 0) + 1); }
    const top = [...counts].reduce((best, entry) => (entry[1] > best[1] ? entry : best), [0xffffff, 0])[0];
    colors[key] = [top >> 16, (top >> 8) & 255, top & 255];
  }
  const { sheet } = project;
  return { atlas: namesAnimations(spec) ? atlas.metadata : { ...atlas.metadata, animations: {} }, tiles, layered, plain, colors, name, terrain, margin: sheet.padding * sheet.scale, separation: sheet.padding * 2 * sheet.scale, ...(image && { image }) };
}
// The bundle's TileSet ({ text, tiled, terrains, collision }, tiled the Tiled tileset or null), or null. Their
// warnings join the project's.
function godotTiles(spec, project, atlas) {
  const source = tileSource(spec, project, atlas), { name, sheet } = project;
  if (!source) return null;
  if (sheet.trim) {
    project.warnings.push(`${name}.tileset.tres and ${name}.tsx: not written: a Godot TileSet and a Tiled tileset need the sheet's grid, and sheet.trim packs frames without one. Remove sheet.trim to get them`);
    return null;
  }
  const result = tileSets([source]);
  project.warnings.push(...result.warnings.map(warning => `${name}.tileset.tres: ${warning}`));
  if (result.text === null) return null;
  const tiled = tiledTileset(source);
  project.warnings.push(...tiled.warnings.map(warning => `${name}.tsx: ${warning}`));
  const terrains = [...new Set(source.tiles.map(tile => tile.terrain ?? name))], layers = [];
  for (const tile of source.layered) for (const corner of tile.corners) if (!layers.includes(corner)) layers.push(corner);
  return { text: result.text, tiled: tiled.text, terrains, layers, corner: source.tiles.some(tile => tile.mode === 'corner'), sides: source.tiles.some(tile => tile.mode !== 'corner'), oneWay: project.frames.some(frame => frame.tile?.oneWay), collision: project.frames.some(frame => frame.tile?.collision), facts: project.frames.some(frame => frame.tile), plain: source.plain.length };
}
// `kind`: the sheet as "transparent RGBA" or "opaque RGBA".
function spriteReadme(project, kind) {
  const { name } = project, first = Object.keys(project.animations)[0];
  return `${name} — Pixelbolt export\n\n${name}.png: ${kind} sprite sheet\n${name}.atlas.json: TexturePacker-style frames, named animation sequences and Aseprite-style frame tags\n${name}.tres: Godot 4 SpriteFrames; it finds ${name}.png in its own folder, so keep the two together\n${name}.css: CSS classes with per-frame timing\nframes/: individual PNGs\nanimations/: animated PNGs (APNG)\n${name}.pixel.json: editable source\nplayer.js: dependency-free Canvas player\npreview.html: open directly in a browser, or serve this folder\n\nCanvas: import { SpritePlayer } from './player.js';\nconst player = await SpritePlayer.load(canvas, './${name}.atlas.json');\nplayer.play('${first}');\n\nGodot 4: copy ${name}.png and ${name}.tres into one folder of your project, give an AnimatedSprite2D the Sprite Frames ${name}.tres and play("${first}"). Set the node's Texture Filter to Nearest for crisp pixels.\n\nCSS: <link rel="stylesheet" href="${name}.css">\n<span class="pf-${name} pf-${name}-${first}"></span>\n`;
}
// Stills play nothing: the README names each file and how Godot shows one still.
function stillsReadme(project, kind) {
  const { name } = project, count = project.frames.length;
  return `${name} — Pixelbolt stills\n\n${name}.png: ${kind} sheet of ${count} still${count === 1 ? '' : 's'}\n${name}.atlas.json: TexturePacker-style frames: each still's rectangle on the sheet, by name\nframes/: one PNG per still, named by frame (frames/${project.frames[0].name}.png)\n${name}.pixel.json: editable source\npreview.html: the sheet; open it directly in a browser\n\nGodot 4: copy ${name}.png into your project. For a still, give a Sprite2D the texture ${name}.png with Region Enabled and the frame's rectangle from ${name}.atlas.json as its Region Rect (or an AtlasTexture of ${name}.png with that region), or the still's own PNG from frames/. Set the node's Texture Filter to Nearest for crisp pixels.\n`;
}
function tilesetReadme(project, tiles, still, kind) {
  const { name } = project, first = Object.keys(project.animations)[0], list = items => items.length === 1 ? items[0] : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
  const terrains = tiles.terrains.length ? `the terrain${tiles.terrains.length === 1 ? '' : 's'} ${list(tiles.terrains)}` : '';
  const layered = tiles.layers.length ? `the layered terrains ${list(tiles.layers)} and their transitions` : '';
  const holds = [terrains, layered, tiles.plain ? `${tiles.plain} plain tile${tiles.plain === 1 ? '' : 's'}` : ''].filter(Boolean).join(' and ');
  const lines = [`${name} — Pixelbolt tile set`, '',
    `${name}.png: ${kind} tile sheet`,
    `${name}.tileset.tres: Godot 4 TileSet with ${holds}${tiles.collision ? ', and collision shapes on physics layer 0' : ''}; it finds ${name}.png in its own folder, so keep the two together`,
    ...(tiles.tiled ? [`${name}.tsx: Tiled tileset with ${holds}${tiles.collision ? ', and collision shapes in each tile\'s collision group' : ''}; it finds ${name}.png in its own folder`] : []),
    `${name}.atlas.json: TexturePacker-style frames${tiles.facts ? ', with each tile\'s terrain, weight and collision polygons (in exported pixels) where the recipe gives them' : ''}`,
    ...(still ? [] : [`${name}.tres: Godot 4 SpriteFrames of the animations`, `${name}.css: CSS classes with per-frame timing`, 'animations/: animated PNGs (APNG)', 'player.js: dependency-free Canvas player']),
    'frames/: one PNG per tile', `${name}.pixel.json: editable source`, `preview.html: ${still ? 'the tile sheet' : 'the animations'}; open it directly in a browser`, '',
    `Godot 4: copy ${name}.png and ${name}.tileset.tres into one folder of your project. Add a TileMapLayer and set its Tile Set to ${name}.tileset.tres.${tiles.terrains.length ? ` In the TileMap panel's Terrains tab, pick ${tiles.terrains[0]} and paint: Godot picks each cell's tile from its neighbours, as Pixelbolt's tilemaps do.${tiles.corner ? ' A corner terrain is drawn where four painted cells meet, so its ground ends half a cell inside what you paint: 3×3 painted cells draw 2×2 cells of ground, centred.' : ''}` : ''}${tiles.layers.length ? ` For the layered terrains, paint bottom-up, each terrain over its own cells and those of every terrain above it: ${tiles.layers[0]} over the whole area, ${tiles.layers.slice(1).map((layer, i) => `then ${layer} over the ${list(tiles.layers.slice(i + 1))}`).join(', ')}. Godot puts a terrain where four cells painted with it meet, so each ends half a cell inside what you paint, and the transitions between terrains appear on their own.` : ''} Set the layer's Texture Filter to Nearest for crisp pixels.${tiles.collision ? ' Bodies collide with the tiles on the physics layer\'s collision layer 1.' : ''}`];
  if (tiles.tiled) lines.push('', `Tiled: in a map of ${project.width * project.sheet.scale}×${project.height * project.sheet.scale} tiles, Map > Add External Tileset and pick ${name}.tsx.${tiles.terrains.length || tiles.layers.length ? ' In the Terrain Sets view pick a terrain set and paint with the Terrain Brush.' : ''}${tiles.sides ? ' A blob or cardinal terrain is painted on the sides and corners between cells, so a lone cell, with its terrain on no side, has no terrain tile: place it by hand.' : ''}${tiles.corner ? ' A corner terrain is painted on the points where four cells meet: a point of Tiled\'s map is a cell of Pixelbolt\'s.' : ''}${tiles.layers.length ? ` The layered terrains ${list(tiles.layers)} are painted on the points where four cells meet, a point of Tiled's map being a cell of Pixelbolt's, and every mix of them has its tile: paint each terrain where its cells are.` : ''}${tiles.collision ? ` Collision shapes are in each tile's collision group (the Tile Collision Editor)${tiles.oneWay ? ', with the bool property oneWay on one-way platforms' : ''}.` : ''}`);
  if (!still) lines.push('', `Animations: give an AnimatedSprite2D the Sprite Frames ${name}.tres and play("${first}").`);
  return lines.join('\n') + '\n';
}
// README.txt's timing: each animation of two or more frames with its frame count and durations, and its frame rate
// when every frame lasts the same, since engines and editors ask for frames per second.
function timingText(project) {
  const lines = Object.entries(project.animations).filter(([, animation]) => animation.frames.length > 1).map(([key, animation]) => {
    const durations = animation.frames.map(i => project.frames[i].duration), fps = animationFps(project, key), once = animation.loop ? '' : ', plays once';
    return fps !== undefined ? `${key}: ${durations.length} frames of ${durations[0]} ms (${fps} fps)${once}`
      : `${key}: ${durations.length} frames of ${Math.min(...durations)} to ${Math.max(...durations)} ms, ${animation.duration} ms in all${once}`;
  });
  return lines.length ? `\nTiming:\n${lines.join('\n')}\n` : '';
}
// What a reply says about a project's animations, the same from every command and tool: by name, how many frames each
// plays, how long that takes, whether it loops and, where its frames all last the same (and it is not a still tile
// set), its frame rate, which Godot, Unity, Aseprite and video editors ask for. Four or more animations that differ
// only in the last number of their names and are alike in every fact (an animated tile set's, one for each mask) are
// one entry, named with {n} for the number and counted: forty-six lines said one thing. Past 16 entries the rest are
// named in `moreAnimations`. `spec` is the recipe the project was rendered from.
export function describeAnimations(project, spec) {
  const names = Object.keys(project.animations), still = stillTileSet(spec, project);
  // Stills, and a still tile set, have only the flipbook of every frame, which no export animates: nothing to describe.
  if (project.stills || (still && names.length === 1)) return {};
  const facts = key => { const { frames, duration, loop } = project.animations[key], fps = still ? undefined : animationFps(project, key); return { frames: frames.length, duration, loop, ...(fps !== undefined && { fps }) }; };
  const alike = new Map();
  const summaries = names.map(name => {
    const label = name.replace(/\d+(?!.*\d)/, '{n}'), summary = facts(name);
    const id = label + ' ' + JSON.stringify(summary);
    const group = alike.get(id) ?? { label, count: 0 };
    group.count++;
    alike.set(id, group);
    return { name, summary, group };
  });
  const entries = [], grouped = new Map();
  for (const { name, summary, group } of summaries) {
    const previous = grouped.get(group.label);
    if (previous === group) continue;
    if (group.count >= 4 && !previous) {
      grouped.set(group.label, group);
      entries.push([group.label, { count: group.count, ...summary }]);
    } else entries.push([name, summary]);
  }
  return { animations: Object.fromEntries(entries.slice(0, 16)), ...(entries.length > 16 && { moreAnimations: entries.slice(16).map(([key]) => key) }) };
}
const popcount = mask => { let bits = 0; for (let m = mask; m; m &= m - 1) bits++; return bits; };
// The frame and animation PNGs an export wrote, as its atlas metadata names them. Anything else lists nothing.
const keysOf = value => (value !== null && typeof value === 'object' && !Array.isArray(value) ? Object.keys(value) : []);
const atlasFiles = metadata => [...keysOf(metadata?.frames).map(frame => `frames/${frame}.png`), ...keysOf(metadata?.animations).map(key => `animations/${key}.png`)];
// Keep the PNG's native grid when a preview opens directly from disk.
function previewFit(width, zoom) {
  return `<script>
${pixelWidth.toString()}
function fit() {
  for (const img of document.images) {
    const native = ${width} || img.naturalWidth;
    if (!native) continue;
    const room = document.body.clientWidth - 48;
    img.style.width = pixelWidth(native, ${zoom}, room, window.devicePixelRatio || 1) + 'px';
  }
}
window.addEventListener('resize', fit);
window.addEventListener('load', fit);
fit();
</script>`;
}
// The preview of stills or a still tile set (`tiles`): the sheet, enlarged.
function sheetHTML(project, tiles) {
  const { name, width, sheet } = project, zoom = Math.max(1, Math.min(4, Math.floor(1024 / (sheet.columns * (width + sheet.padding * 2) * sheet.scale))));
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark"><title>${name} · Pixelbolt</title><style>body{font:16px system-ui;background:#17191d;color:#e6e7eb;margin:48px}figure{margin:0;padding:24px;background:#252930;border-radius:12px;display:inline-block;max-width:100%;box-sizing:border-box;overflow:auto}img{image-rendering:pixelated}a{color:#c4b9f3}</style><h1>${name}</h1><p>${tiles ? 'Tile sheet with' : 'Sheet of'} ${project.frames.length} ${tiles ? 'tiles' : 'stills'}.</p><figure><img src="${name}.png" alt="${name} ${tiles ? 'tile ' : ''}sheet"></figure><p>${tiles ? `<a href="${name}.tileset.tres">Godot TileSet</a> · ` : ''}<a href="${name}.atlas.json">Atlas metadata</a> · <a href="${name}.pixel.json">Editable source</a></p>${previewFit(0, zoom)}</html>`;
}
function previewHTML(project, views, pitch) {
  const { name, animations } = project, zoom = views.size ? pitch : Math.min(8, Math.max(1, Math.floor(256 / project.width)));
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark"><title>${name} · Pixelbolt</title><link rel="stylesheet" href="${name}.css"><style>body{font:16px system-ui;background:#17191d;color:#e6e7eb;margin:48px}main{display:flex;gap:32px;flex-wrap:wrap}figure{margin:0;padding:24px;background:#252930;border-radius:12px;max-width:100%;box-sizing:border-box;overflow:auto}img{width:${project.width * zoom}px;image-rendering:pixelated}figcaption{margin-top:20px}a{color:#c4b9f3}</style><h1>${name}</h1><p>Animated PNGs. Original frame timing and transparency are preserved.</p><main>${Object.keys(animations).map(key => `<figure><img src="${views.get(key) ?? `animations/${key}.png`}" alt="${key} animation"><figcaption>${key}</figcaption></figure>`).join('')}</main><p><a href="${name}.png">Sprite sheet</a> · <a href="${name}.atlas.json">Atlas metadata</a> · <a href="${name}.pixel.json">Editable source</a></p>${previewFit(project.width, zoom)}</html>`;
}

// Store-mode ZIP keeps the already-compressed PNGs intact and needs no dependency.
export function createZip(files) {
  if (!(files instanceof Map)) throw new PixelError('zip', 'expected a Map of filenames to byte buffers');
  if (files.size > 65535) throw new PixelError('zip', 'ZIP32 supports at most 65,535 entries; split the bundle into smaller archives');
  // Reject before checksumming or allocating any archive buffers.
  let localSize = 0, directorySize = 0;
  for (const [filename, data] of files) {
    if (typeof filename !== 'string' || !(data instanceof Uint8Array)) throw new PixelError('zip', 'entries require string filenames and byte buffers');
    const length = Buffer.byteLength(filename);
    if (!length || length > 65535) throw new PixelError('zip', 'filenames must contain 1–65,535 UTF-8 bytes');
    localSize += 30 + length + data.length; directorySize += 46 + length;
    if (localSize + directorySize + 22 > 0xffffffff) throw new PixelError('zip', 'archive exceeds the ZIP32 byte budget; split the bundle');
  }
  const local = [], central = [];
  let offset = 0;
  for (const [filename, data] of files) {
    const name = Buffer.from(filename), crc = crc32(data);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0); header.writeUInt16LE(20, 4); header.writeUInt16LE(0x800, 6);
    header.writeUInt16LE(33, 12); header.writeUInt32LE(crc, 14); header.writeUInt32LE(data.length, 18); header.writeUInt32LE(data.length, 22); header.writeUInt16LE(name.length, 26);
    local.push(header, name, data);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(20, 4); entry.writeUInt16LE(20, 6); entry.writeUInt16LE(0x800, 8);
    entry.writeUInt16LE(33, 14); entry.writeUInt32LE(crc, 16); entry.writeUInt32LE(data.length, 20); entry.writeUInt32LE(data.length, 24); entry.writeUInt16LE(name.length, 28); entry.writeUInt32LE(offset, 42);
    central.push(entry, name); offset += header.length + name.length + data.length;
  }
  const directory = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.size, 8); end.writeUInt16LE(files.size, 10); end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, directory, end]);
}
// Opt-in post-pass: keep all existing chunks, and leave a scene's asset passes alone. A video sequence shares one buffer
// between the frames a pose is held for, so each distinct buffer is embedded once and stays shared.
export async function embedBundleRecipe(bundle, recipe, version) {
  const scene = recipeKind(recipe) === 'scene', embedded = new Map();
  for (const [name, bytes] of bundle.files) {
    if (!(scene ? name === 'scene.png' || name === 'unlit.png' : name.endsWith('.png'))) continue;
    if (!embedded.has(bytes)) embedded.set(bytes, await embedRecipe(bytes, recipe, version));
    bundle.files.set(name, embedded.get(bytes));
  }
  const key = bundle.project?.name;
  if (key && bundle.files.has(key + '.motion.json'))
    writeTrack(bundle.files, key, JSON.parse(bundle.files.get(key + '.motion.json')));
  if (key && bundle.files.has(key + '.paper2d.json')) writePaper(bundle.files,key);
}
// Windows and macOS file systems ignore case by default, so `Hero.pixel.json` and `hero.pixel.json` are one file there.
const folded = process.platform === 'win32' || process.platform === 'darwin';
const fileKey = name => (folded ? name.toLowerCase() : name);
// The bundle files that would land on one of `inputs` (the recipe and the files it references). Even --force never
// writes over them: `render hero.json --out .` would otherwise replace hero.json with its own inlined copy.
function inputCollisions(bundle, root, inputs) {
  const names = new Map([...bundle.files.keys()].map(name => [fileKey(name), name]));
  return inputs.flatMap(input => {
    const relative = path.relative(root, path.resolve(input));
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return [];
    const name = names.get(fileKey(relative.split(path.sep).join('/')));
    return name === undefined ? [] : [name];
  });
}
// The `targets` (absolute paths) that are one of `inputs` on disk, however they are spelled: the same file under a
// short 8.3 name, through a symbolic link or junction, in other letter case, or as another hard link. A target that
// doesn't exist can't be an input. File identity decides where the file system reports one; real paths elsewhere.
export async function sameFiles(targets, inputs) {
  const identityOf = info => (info.ino ? `${info.dev}:${info.ino}` : null), realOf = async file => fileKey(await realpath(file).catch(() => path.resolve(file)));
  const sources = (await Promise.all(inputs.map(async file => {
    const info = await stat(file, { bigint: true }).catch(() => null);
    return info && { id: identityOf(info), real: await realOf(file) };
  }))).filter(Boolean);
  if (!sources.length) return [];
  const ids = new Set(sources.map(source => source.id)), reals = new Set(sources.map(source => source.real)), found = [];
  const same = async target => {
    const info = await stat(target, { bigint: true }).catch(() => null);
    if (!info) return false;
    const id = identityOf(info);
    return id !== null && !ids.has(null) ? ids.has(id) : reals.has(await realOf(target));
  };
  // A few hundred at a time: a long sequence has thousands of frames to check.
  for (let start = 0; start < targets.length; start += 256) {
    const batch = targets.slice(start, start + 256), results = await Promise.all(batch.map(same));
    found.push(...batch.filter((_, index) => results[index]));
  }
  return found;
}
// What an earlier export of the same thing left in this folder that this one does not write: a longer sequence's
// later frames, or a renamed frame's or animation's PNG. Only a bundle that declares `owns` has any, and only when the
// folder holds that bundle's own index file (`owns.marker`), which shows the earlier export was this kind. Nothing
// outside `owns.folders` that fails `owns.match` is ever listed, except an `owns.resources` file whose text shows the
// earlier export wrote it (a tile set's .tsx after the recipe stops being one). Where `owns.listed` reads the files an export wrote
// from its marker, only files the earlier marker lists are leftovers, and none that another export's marker in the
// folder (`owns.peers`) lists: a sprite's frames are not another sprite's to remove. `owns.folders` may be a function
// of that listing, for a bundle whose folders are named by what it holds (a scene's assets/<n>/haze-<amount>/). When
// the marker or a peer can't be read, what it lists is unknown, so nothing goes.
async function leftovers(bundle, root) {
  const { owns } = bundle;
  if (!owns) return [];
  try { await access(path.join(root, owns.marker)); } catch { return []; }
  let earlier = null, others = [], peers = [];
  if (owns.listed) {
    const listing = async file => { try { return owns.listed(JSON.parse(await readFile(path.join(root, file), 'utf8'))); } catch { return null; } };
    earlier = await listing(owns.marker);
    if (!earlier?.length) return [];
    // The marker under another spelling, where the folder ignores case, is the earlier export's own, not a peer's.
    for (const file of await readdir(root).catch(() => [])) if (owns.peers?.test(file) && file !== owns.marker && !await oneFile(root, file, owns.marker)) peers.push(file);
    const listings = await Promise.all(peers.map(listing));
    if (listings.includes(null)) return [];
    others = listings.flat();
  }
  // Pixelbolt writes these extensions exactly, so a photo.PNG of someone else's beside them is never taken for one.
  const extensions = new Set([...bundle.files.keys()].map(name => path.posix.extname(name))), found = [];
  // Top-level files the earlier export wrote and this one doesn't, each known by the text Pixelbolt writes there.
  const writes = new Set([...bundle.files.keys()].map(fileKey));
  for (const { file, wrote, shared } of owns.resources ?? []) {
    if (writes.has(fileKey(file)) || (shared && peers.length)) continue;
    const text = await stat(path.join(root, file)).then(info => (info.isFile() && info.size <= 16777216 ? readFile(path.join(root, file), 'utf8') : null), () => null);
    if (text !== null && await wrote(text)) found.push(file);
  }
  for (const folder of typeof owns.folders === 'function' ? owns.folders(earlier ?? []) : owns.folders) {
    let entries;
    try { entries = (await readdir(path.join(root, folder), { withFileTypes: true })).filter(entry => entry.isFile()); } catch { continue; }
    // Where this folder ignores letter case, an earlier export's frames/Run.png is this export's frames/run.png, not a
    // leftover, and an earlier Coin-Spin sequence's frames are this coin-spin's to remove.
    const sample = entries.find(entry => entry.name !== swapCase(entry.name));
    const caseless = folded && sample !== undefined && await oneFile(path.join(root, folder), sample.name, swapCase(sample.name));
    const key = caseless ? name => name.toLowerCase() : name => name, keys = new Set([...bundle.files.keys()].map(key));
    const match = caseless && !owns.match.flags.includes('i') ? new RegExp(owns.match.source, `${owns.match.flags}i`) : owns.match;
    const wrote = earlier && new Set(earlier.map(key)), kept = new Set(others.map(key));
    for (const entry of entries) {
      const name = folder === '.' ? entry.name : `${folder}/${entry.name}`;
      if (extensions.has(path.posix.extname(name)) && match.test(name) && !keys.has(key(name)) && (!wrote || wrote.has(key(name))) && !kept.has(key(name))) found.push(name);
    }
  }
  return found.sort();
}
const swapCase = name => [...name].map(char => (char === char.toLowerCase() ? char.toUpperCase() : char.toLowerCase())).join('');
// Whether two names in `folder` are one file, as they are where the folder ignores letter case. Windows and macOS
// ignore it by default, but a folder can be case-sensitive (Windows' per-folder setting, a case-sensitive APFS
// volume), and there Run.png and run.png are two files. File identity decides; where a file system reports none,
// the name the real path ends in.
async function oneFile(folder, name, other) {
  const [a, b] = await Promise.all([name, other].map(entry => stat(path.join(folder, entry), { bigint: true }).catch(() => null)));
  if (!a || !b) return false;
  if (a.ino && b.ino) return a.dev === b.dev && a.ino === b.ino;
  return path.basename(await realpath(path.join(folder, other)).catch(() => other)) === name;
}
// Existing files that are this export's under another letter case. Writing to one would keep the old spelling, so a
// frame renamed from Run to run would stay frames/Run.png: these are removed first. Only where the two names are one
// file: in a case-sensitive folder Hero.png is someone else's.
async function respelled(bundle, root) {
  if (!folded) return [];
  const listings = new Map(), found = [];
  for (const name of bundle.files.keys()) {
    const folder = path.posix.dirname(name), base = path.posix.basename(name), directory = path.join(root, folder);
    if (!listings.has(folder)) listings.set(folder, new Map((await readdir(directory).catch(() => [])).map(entry => [entry.toLowerCase(), entry])));
    const existing = listings.get(folder).get(base.toLowerCase());
    if (existing !== undefined && existing !== base && await oneFile(directory, existing, base)) found.push(folder === '.' ? existing : `${folder}/${existing}`);
  }
  return found;
}
// What a written bundle holds, for a reply: its files relative to `out`, without each frame (and each animation when
// there are more than 16) unless `listFiles`; one entry, `frames/<frame name>.png`, stands where those were, since
// agents found the frames only by listing the folder (how many there are the reply says as `frames`). Paths an export
// removed are relative too.
export function outputSummary(out, files, listFiles) {
  const relative = files.map(file => path.relative(out, file).split(path.sep).join('/'));
  const animations = relative.filter(file => file.startsWith('animations/')).length;
  const folded = file => (file.startsWith('frames/') ? 'frames/<frame name>.png' : file.startsWith('animations/') && animations > 16 ? 'animations/<animation name>.png' : null);
  // What the preview page runs on (its player, a scene's player/ folder of the modules it draws with) and the README
  // are in the folder for the page, not to deliver: a reply lists what a game, a site or a post takes.
  const support = file => file.startsWith('player/') || (!file.includes('/') && (file.endsWith('.js') || file === 'README.txt'));
  // The two files a game takes first, by what they are: among a dozen names an agent asked which one was the sheet.
  const atlas = relative.find(file => !file.includes('/') && file.endsWith('.atlas.json')), sheet = atlas && `${atlas.slice(0, -'.atlas.json'.length)}.png`;
  return {
    ...(atlas && relative.includes(sheet) && { sheet, atlas }),
    files: listFiles ? relative : [...new Set(relative.filter(file => !support(file)).map(file => folded(file) ?? file))],
    ...(files.removed && { removed: files.removed.map(file => path.relative(out, file).split(path.sep).join('/')) })
  };
}

function bundleWriteError(error, target) {
  const result = error.recovery?.length ? error.recovery.join('. ') : 'No export files were changed.';
  return Object.assign(new Error(`Could not write ${target}: ${writeFailure(error)}. ${result} Choose a writable export folder.`), { path: target });
}

// Writes a bundle into `directory`. Without `force`, any existing file stops the export before anything is written.
// With `force`, existing files are replaced and the earlier export's leftovers are removed after the new files are in
// place; the returned list of written paths then carries `removed`, the paths it deleted. `inputs` are never written.
export async function writeBundle(bundle, directory, { force = false, inputs = [] } = {}) {
  const root = path.resolve(directory);
  const collisions = inputCollisions(bundle, root, inputs);
  if (collisions.length) throw new Error(`The export would replace its own input ${path.join(root, collisions[0])}. Choose another folder.`);
  const same = await sameFiles([...bundle.files.keys()].map(filename => path.join(root, filename)), inputs);
  if (same.length) throw new Error(`The export would replace its own input ${same[0]}. Choose another folder.`);
  // Preflight all output collisions before writing any artifact.
  if (!force) for (const filename of bundle.files.keys()) {
    const target = path.join(root, filename);
    try { await access(target); }
    catch (error) { if (error.code === 'ENOENT') continue; throw bundleWriteError(error, target); }
    throw new Error(`Output already exists: ${path.join(root, filename)}. Nothing was written, so that folder holds an earlier export, not this one. Choose a new folder or pass --force.`);
  }
  const stale = force ? await leftovers(bundle, root) : [];
  const previous = new Map((force ? await respelled(bundle, root) : []).map(name => [fileKey(name), path.join(root, name)]));
  const writes = [...bundle.files].map(([name, data]) => ({ file: path.join(root, name), previous: previous.get(fileKey(name)), data }));
  for (const name of stale) writes.push({ file: path.join(root, name), remove: true });
  if (!writes.length) await mkdir(root, { recursive: true });
  try {
    await writeFileGroup(writes, force);
  } catch (error) {
    if (!error.output) throw error;
    throw bundleWriteError(error, error.output);
  }
  // A folder that held only leftovers (an earlier scene's assets/2/haze-0.7/) goes with them, deepest first, and so do
  // the folders above it that it leaves empty; rmdir removes only an empty folder, so one holding anything else stays.
  const emptied = new Set();
  for (const filename of stale) for (let folder = path.posix.dirname(filename); folder !== '.'; folder = path.posix.dirname(folder)) emptied.add(folder);
  for (const folder of [...emptied].sort((a, b) => b.split('/').length - a.split('/').length)) await rmdir(path.join(root, folder)).catch(() => {});
  const written = [...bundle.files.keys()].map(filename => path.join(root, filename));
  return stale.length ? Object.assign(written, { removed: stale.map(filename => path.join(root, filename)) }) : written;
}
