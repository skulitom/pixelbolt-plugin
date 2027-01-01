// Compilation of shipped examples. The CLI, workers and MCP use one compiler table.
// The catalog is usable on its own for name searches and verified listings. It loads this
// module to measure missing facts or deliberately refresh the whole index.
// A preloaded drawing skill measures its own compiled frames with the same rules.
// Mark a clip opaque only when every pixel of every displayed pose is solid.
import { PixelError, isObject, renderProject } from './core.js';
import { SCENE_RULES } from './resolve.js';
import { lowerScene } from './scene-plan.js';
import { compilePoses, compileAutotile, compileNormals } from './authoring.js';
import { compileEffects } from './fx.js';
import { compileFluid } from './fluid.js';
import { compileStack } from './stack.js';
import { compileWaves } from './wave.js';
import { compileCrystals } from './crystal.js';
import { compilePowder } from './powder.js';
import { compileBodies } from './bodies.js';
import { EFFECT_PRESETS } from '../studio/effects-controls.js';
import { FLUID_PRESETS } from '../studio/fluid-controls.js';
import { POWDER_PRESETS } from '../studio/powder-controls.js';
import { factsKey, isFacts } from './preset-catalog.js';
export * from './preset-catalog.js';

// What compiles each source format: the one table, which the CLI and the MCP server use too.
export const COMPILERS = { [SCENE_RULES]: lowerScene, 'pixelforge-stack': compileStack, 'pixelforge-poses': compilePoses, 'pixelforge-autotile': compileAutotile, 'pixelforge-fx': compileEffects, 'pixelforge-fluid': compileFluid, 'pixelforge-wave': compileWaves, 'pixelforge-crystal': compileCrystals, 'pixelforge-powder': compilePowder, 'pixelforge-bodies': compileBodies, 'pixelforge-normals': compileNormals };
const TITLES = new Map([...FLUID_PRESETS.map(entry => [`fluid:${entry.file}`, entry]), ...EFFECT_PRESETS.map(entry => [`fx:${entry.file}`, entry]), ...POWDER_PRESETS.map(entry => [`powder:${entry.file}`, entry])]);

const strings = (value, found = new Set()) => {
  if (typeof value === 'string') found.add(value);
  else if (value && typeof value === 'object') for (const each of Object.values(value)) strings(each, found);
  return found;
};
// A source cut down to one of its effects, with only the symbols that effect names and the colours it and they use,
// so it is small enough to read and to change. What the cut would break (a symbol or colour named some other way)
// keeps the whole symbols and palette instead.
export function effectSource(entry, source, effect, where = 'name') {
  if (!isObject(source.effects) || !COMPILERS[source.format]) throw new PixelError(where, `${entry.name} is ${entry.kind === 'recipe' ? 'a plain recipe' : `a ${entry.kind} preset`}, which holds no effects to pick from; name it alone ("${entry.name}")`);
  if (!Object.hasOwn(source.effects, effect)) throw new PixelError(where, `${entry.name} has no effect "${effect}"; it holds ${Object.keys(source.effects).join(', ')}`);
  const one = { ...source, effects: { [effect]: source.effects[effect] } }, named = strings(source.effects[effect]);
  if (!isObject(source.symbols) || !isObject(source.palette)) return one;
  const symbols = Object.fromEntries(Object.entries(source.symbols).filter(([key]) => named.has(key)));
  const drawn = new Set([...strings(symbols)].flatMap(row => [...row]));
  const cut = { ...one, palette: Object.fromEntries(Object.entries(source.palette).filter(([key]) => named.has(key) || drawn.has(key))), symbols };
  try { COMPILERS[source.format](cut); return cut; } catch { return one; }
}

// A plain recipe compiles to itself. frames: how many frames of each animation the compile keeps (compile --frames,
// pixel_compile frames), and animation the animations it keeps (named at animationPath), which an effect source's
// budgets count instead of all it makes (compileEffects).
export function compilePreset(source, { frames, animation, animationPath } = {}) {
  const compile = COMPILERS[source?.format];
  return !compile ? { recipe: source, warnings: [] } : compile === compileEffects ? compileEffects(source, { frames, animation, animationPath }) : compile(source);
}

const plays = animations => {
  const loops = animations.filter(([, item]) => item.loop).length;
  return loops === animations.length ? 'loop' : loops ? 'loops and one-shots' : 'one-shot';
};
// What a shipped recipe is, where its name and animations do not say it.
const RECIPE_SHOW = { lakeside: 'A cabin by a lake at dusk: the landscape to start from' };
// What each shipped sprite stack is, found by these words as a rigid-body preset is by its line. A test holds that
// every stack preset has one.
const STACK_SHOW = {
  'iso-crate': 'A wooden crate for an isometric map',
  'iso-barrel': 'A barrel with iron hoops for an isometric map',
  'iso-pine': 'A pine tree for an isometric map',
  'iso-cottage': 'A cottage for an isometric map: the building to start a house, shop or hut from',
  'iso-tower': 'A round stone watchtower with battlements for an isometric map',
  'iso-wall': 'A length of battlement wall one tile long, whose pieces join along an isometric map',
  'iso-windmill': 'A windmill whose sails turn, for an isometric map',
  'iso-chest': 'A treasure chest whose lid opens, for an isometric map',
  'iso-villager': 'A villager who walks and idles in eight directions: the isometric character to start from',
  'iso-cannon': 'A cannon that swivels and fires: the turret to start a gun from',
  'copper-rally': 'A rally car: the vehicle to start a car, truck or tank from',
  'lodekeeper-faceted': 'A crane with a turning reel and a glass grab: sockets, facets and moving parts'
};
// What each shipped rigid-body preset shows: a count of its shapes says what it is made of, not what to start from it,
// and "a sign that swings" is found by these words. A test holds that every bodies preset has its line.
const BODIES_SHOW = {
  'ring-escape': 'A ball knocks its way out of a ring of blocks',
  'bouncing-pixel': 'A pixel bounces round a room with a ledge and steps and comes to rest',
  'spinning-hoop': 'Three balls bounce in a turning hoop until each falls out through its gap',
  'crate-topple': 'A heavy ball thrown into a pyramid of crates, which topples',
  territory: 'Two teams of balls claim each other\'s ground, with pickups and a score',
  'blade-bloom': 'A turning sword cuts the balls dropped on it into pieces that fill a ring',
  'crate-smash': 'An iron ball thrown through a pane of glass into crates that break apart',
  'rope-bridge': 'Planks hung on ropes between two posts sag under a dropped crate',
  'wrecking-ball': 'A heavy ball on a rope swings into a pyramid of crates',
  lantern: 'A lantern on a chain swings and settles: what hangs from a beam, such as a sign or a pendulum',
  ragdoll: 'A figure of six hinged blocks falls into a heap',
  flag: 'A flag waves on its pole',
  banner: 'A tattered banner with a stripe sways on its rod',
  cape: 'A cape trails behind a walking figure'
};
const listNames = names => names.length <= 6 ? names.join(', ') : `${names.slice(0, 6).join(', ')} and ${names.length - 6} more`;
// A lab's title and note ("Campfire", "gas · loop"), without the loop or one-shot the listing already gives.
const titleLine = ({ title, note }) => {
  const kept = note.split('·').map(part => part.trim()).filter(part => part && !/^(loop|one-shot)$/i.test(part)).join(' · ');
  return kept ? `${title}: ${kept.toLowerCase()}.` : `${title}.`;
};
function about(entry, source, animations) {
  const titled = TITLES.get(`${entry.kind}:${entry.base}`), names = animations.map(([name]) => name);
  if (entry.kind === 'fluid') {
    const liquid = Object.values(source.effects ?? {}).some(effect => effect?.kind === 'liquid');
    const kind = liquid ? 'A simulated liquid, not a character.' : 'A simulated gas.';
    return titled ? `${titleLine(titled)}${liquid ? ' A liquid, not a character.' : ''}` : kind;
  }
  if (titled && entry.kind !== 'powder') return titleLine(titled);
  if (entry.kind === 'poses') {
    const templates = [...new Set(Object.values(source.motions ?? {}).map(motion => motion?.template).filter(Boolean))];
    // A grid part attached at the end of the last bone of a rig arm in the rest pose is held: a figure with a sword
    // lists as one. A part named as a hand is the hand itself, not something in it, and a drawing hung along the bone
    // from its start (a forearm cut from an imported sprite) is the arm.
    const hands = new Set((Array.isArray(source.rig?.arms) ? source.rig.arms : []).filter(Array.isArray).map(chain => chain.at(-1)).filter(name => typeof name === 'string'));
    const rest = Array.isArray(source.poses) ? source.poses.find(pose => pose?.name === source.rig?.rest) : undefined;
    const atEnd = attach => attach.point === 'end' || source.parts?.[rest.parts.find(other => other?.name === attach.part)?.part]?.points?.[attach.point] === 'end';
    const held = (Array.isArray(rest?.parts) ? rest.parts : []).filter(part => hands.has(part?.attach?.part) && atEnd(part.attach) && source.parts?.[part.part]?.rows
      && !/hand/i.test(`${part.name} ${part.part}`)).map(part => part.name);
    return templates.length ? `A ${source.rig?.fore ? 'four-legged animal' : 'character'} rig whose motion templates make ${listNames(templates)}${held.length ? `, with ${listNames(held)} in hand` : ''}.` : `Posed parts: ${listNames(names)}.`;
  }
  if (entry.kind === 'autotile') {
    // A tile set: its terrains, how its tiles are chosen, and what else it carries.
    const layers = Array.isArray(source.layers) ? source.layers.map(layer => layer?.name).filter(Boolean) : [], extras = [source.animation !== undefined && 'animated', source.slopes !== undefined && 'with slopes', (source.collision !== undefined || source.layers?.some?.(layer => layer?.collision)) && 'with collision'].filter(Boolean);
    return `A tile set for a terrain brush (Godot TileSet, Tiled tileset): ${layers.length ? `${listNames(layers)} and the tiles where they meet` : `one terrain, ${source.mode ?? 'blob'} tiles`}${extras.length ? `, ${extras.join(', ')}` : ''}.`;
  }
  if (entry.kind === 'fx') return `Particles and effect shapes: ${listNames(names)}.`;
  if (entry.kind === 'stack') {
    // What it shows, then what it is made of: the solid, the parts that move on it and the animations that move them.
    const parts = isObject(source.parts) ? Object.keys(source.parts).length : 0, moving = isObject(source.animations) ? Object.keys(source.animations) : [];
    const drawn = source.slices.some(rows => Array.isArray(rows) && rows.some(row => /[^. ]/.test(row))), count = `${parts} moving part${parts === 1 ? '' : 's'}`;
    const made = !parts ? `A solid of ${source.slices.length} slices seen from every heading` : drawn ? `A solid with ${count}` : `${count}`;
    return `${Object.hasOwn(STACK_SHOW, entry.base) ? `${STACK_SHOW[entry.base]}. ` : ''}${made}${moving.length ? `; ${listNames(moving)} at every heading` : source.ramps ? ', shaded by its ramps' : ''}.`;
  }
  if (entry.kind === 'wave') return `A looping wave pattern: ${listNames(names)}.`;
  if (entry.kind === 'crystal') {
    // What grows: each habit counted with the crystals of its clusters.
    const counts = new Map();
    for (const effect of Object.values(source.effects ?? {})) for (const crystal of effect?.crystals ?? []) counts.set(crystal?.habit, (counts.get(crystal?.habit) ?? 0) + (Number.isInteger(crystal?.count) ? crystal.count : 1));
    const parts = [...counts].filter(([habit]) => typeof habit === 'string').map(([habit, n]) => `${n} ${habit === 'octahedron' ? (n === 1 ? 'octahedron' : 'octahedra') : `${habit}${n === 1 ? '' : 's'}`}`);
    return `Crystals that grow and come to rest: ${parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0] ?? 'none'}.`;
  }
  if (entry.kind === 'powder') {
    // What happens (the Powder lab's title and note), then what the sandbox holds, from its scene.
    const named = [...new Set((source.scene ?? []).flatMap(fill => (fill?.legend ? Object.values(fill.legend) : [fill?.material])).filter(name => typeof name === 'string' && name !== 'empty'))];
    const of = named.length ? ` of ${listNames(named)}` : '';
    return titled ? `${titleLine({ ...titled, note: titled.note.replace(/:\s*/g, ', ') })} Falling sand${of}.` : `A falling-sand sandbox${of}.`;
  }
  if (entry.kind === 'bodies') {
    // What falls, bounces and topples: each shape counted with its copies on a ring or a grid, then its joints, ropes and cloth.
    const counts = new Map(), effects = Object.values(source.effects ?? {});
    for (const effect of effects) for (const body of effect?.bodies ?? []) {
      const copies = body?.ring?.count ?? (Array.isArray(body?.grid?.count) ? body.grid.count[0] * body.grid.count[1] : 1);
      counts.set(body?.shape, (counts.get(body?.shape) ?? 0) + copies);
    }
    const parts = [...counts].filter(([shape]) => typeof shape === 'string').map(([shape, n]) => `${n} ${shape}${n === 1 ? '' : shape === 'box' ? 'es' : 's'}`);
    const joints = effects.reduce((n, effect) => n + (effect?.joints?.length ?? 0), 0);
    const ropes = effects.reduce((n, effect) => n + (effect?.ropes?.length ?? 0), 0);
    const cloths = effects.reduce((n, effect) => n + (effect?.cloths?.length ?? 0), 0);
    const extras = [joints && `${joints} joint${joints === 1 ? '' : 's'}`, ropes && `${ropes} rope${ropes === 1 ? '' : 's'}`, cloths && `${cloths} cloth${cloths === 1 ? '' : 's'}`].filter(Boolean);
    const shows = Object.hasOwn(BODIES_SHOW, entry.base) ? `${BODIES_SHOW[entry.base]}. ` : '';
    if (!parts.length && cloths) {
      const others = extras.filter(extra => !/ cloth/.test(extra));
      return `${shows}Cloth${cloths === 1 ? '' : ` (${cloths})`}${others.length ? ` with ${others.join(' and ')}` : ''}.`;
    }
    const bodies = `${shows}Simulated rigid bodies: ${parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0] ?? 'none'}.`;
    return extras.length ? `${bodies.slice(0, -1)}, with ${extras.join(' and ')}.` : bodies;
  }
  // Frames no animation plays are pictures of their own: the tiles of a set beside its one animated tile.
  const played = new Set(Object.values(source.animations ?? {}).flatMap(item => (Array.isArray(item?.frames) ? item.frames : []).map(frame => frame?.frame ?? frame)));
  const stills = (Array.isArray(source.frames) ? source.frames : []).map(frame => frame?.name).filter(name => typeof name === 'string' && !played.has(name));
  return `${Object.hasOwn(RECIPE_SHOW, entry.base) ? `${RECIPE_SHOW[entry.base]}. ` : ''}A hand-drawn recipe: ${listNames(names)}${stills.length ? `; stills ${listNames(stills)}` : ''}.`;
}

// Shared with the pool's worker entry point; it returns facts only, never rendered frames.
export function measurePreset(entry, source, indexed) {
  // The supervised worker verifies its own resolved input before returning packaged measurements.
  if (indexed && indexed.id === factsKey(entry, source) && isFacts(indexed.facts)) return indexed.facts;
  return measured(entry, source).facts;
}
export function measured(entry, source) {
  const project = renderProject(compilePreset(source).recipe);
  return { project, facts: projectFacts(entry, source, project) };
}

export function projectFacts(entry, source, project) {
  const colors = new Set();
  const solid = project.frames.map(({ data }) => {
    let full = true;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] !== 255) full = false;
      if (data[i + 3]) colors.add(((data[i] << 24) | (data[i + 1] << 16) | (data[i + 2] << 8) | data[i + 3]) >>> 0);
    }
    return full;
  });
  const animations = Object.entries(project.animations), shown = animations.slice(0, 20);
  const opaque = entry.kind === 'autotile' ? [] : shown.filter(([, a]) => a.frames.every(i => solid[i])).map(([name]) => name);
  return {
    for: about(entry, source, animations),
    size: `${project.width}x${project.height}`, frames: project.frames.length, plays: plays(animations), colors: colors.size,
    animations: Object.fromEntries(shown.map(([name, item]) => [name, `${item.frames.length} frames, ${item.loop ? 'loop' : 'one-shot'}`])),
    ...(entry.kind !== 'autotile' && { durations: Object.fromEntries(shown.map(([name, item]) => [name, item.duration])) }),
    ...(opaque.length && { opaque }),
    ...(animations.length > shown.length && { moreAnimations: animations.length - shown.length })
  };
}
