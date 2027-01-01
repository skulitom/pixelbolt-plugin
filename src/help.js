// Node-side help topics, shared by MCP pixel_help and `pixelbolt help <topic> [section]`: the quick start, the three
// guides, the recipe schema, a complete example, then the schema of each source format. The presets topics are built
// from examples/ when asked (presets.js), so they are listed here but served by the caller.
// The draw topic and local launchers use the same runnable examples from the craft notes.
// The launcher has short examples for individual icons and for drawing over an existing clip.
// Suggest rotation of existing canvas points on the short animation cards.
// Copy the complete stamp array and its playback hint from the guide.
// Keep clean runs silent. A shifted crop or a rounded delay must still reach the caller.
import { readFile } from 'node:fs/promises';
import { PixelError } from './raster.js';
import { formatJSON } from './format-json.js';

export const QUICK_START = '../docs/agent-quick-start.md';
export const HELP_TOPICS = {
  guide: '../docs/agent-guide.md', workflow: '../docs/art-workflow.md', craft: '../docs/agent-craft.md', draw: '../docs/agent-craft.md', schema: '../schema.json', example: '../examples/forest-spirit.json',
  stack: '../stack.schema.json', poses: '../poses.schema.json', scenes: '../scene.schema.json', autotile: '../autotile.schema.json', fx: '../fx.schema.json', fluid: '../fluid.schema.json', wave: '../wave.schema.json', crystal: '../crystal.schema.json', powder: '../powder.schema.json', bodies: '../bodies.schema.json', normals: '../normals.schema.json'
};
export const TOPICS = [...Object.keys(HELP_TOPICS), 'presets', 'preset'];
// A topic that is none, with the topics. A shell's command name (`help inspect`) also says where the command's options
// are, which a cold run looked for in the topics and found only a call later in `inspect --help`.
export const unknownTopic = (topic, commands = []) => `Unknown help topic "${topic}"; topics: quickstart, ${TOPICS.join(', ')}${commands.includes(topic) ? `; for a command's options run pixelbolt ${topic} --help` : `; to look for a word in the craft notes run pixelbolt help craft "${topic}"`}`;
// Words an agent reaches for that are a topic under another name, or one part of a topic: [topic, its part]. They
// are taken wherever a topic is and are not listed among the topics, so the listing stays short. (Agents drawing
// ground tiles from another project read terrain.js for the fills, where `help terrain` answered "unknown topic".)
export const TOPIC_ALIASES = { terrain: ['autotile', 'terrain'], tiles: ['autotile'], tileset: ['autotile'], tilesets: ['autotile'] };
// The topic and part a request means: an alias gives its topic and its part, and a name given with it is a path inside
// that part (`help terrain fill` is the terrain's `fill`), unless the name starts at the part already or is "all". A
// word that is neither, in the other number of one (scene, body, tile, examples), is that one: `help scene` cost a
// call. `preset` without a name is `presets`, the listing that names them.
const isTopic = topic => TOPICS.includes(topic) || Object.hasOwn(TOPIC_ALIASES, topic);
const otherNumber = topic => [topic.endsWith('ies') && `${topic.slice(0, -3)}y`, topic.endsWith('y') && `${topic.slice(0, -1)}ies`, topic.endsWith('s') ? topic.slice(0, -1) : `${topic}s`].find(form => form && isTopic(form));
export const resolveTopic = (topic, name) => {
  if (typeof topic === 'string' && !isTopic(topic)) topic = otherNumber(topic) ?? topic;
  if (topic === 'preset' && name === undefined) return ['presets', undefined];
  const to = Object.hasOwn(TOPIC_ALIASES, topic ?? '') ? TOPIC_ALIASES[topic] : null;
  if (!to) return [topic, name];
  const [target, part] = to, within = typeof name === 'string' && part !== undefined && name.trim().toLowerCase() !== 'all' && name.trim() !== part && !name.trim().startsWith(`${part}.`);
  return [target, within ? `${part}.${name.trim()}` : name ?? part];
};
// Topics whose file is JSON (the schemas and the example), which MCP returns parsed.
export const jsonTopic = topic => HELP_TOPICS[topic]?.endsWith('.json') ?? false;
// The guide and the workflow are long (the workflow passes 200 KB, and its fluid section 60), so a reply is never a
// whole document unless it is asked for:
// - without a `name`, the document's opening and the list of its `## ` sections with their sizes;
// - a `name` that starts a section's heading, that section under the document's title, or, for a section over
//   PART_BYTES that has `### ` parts, its opening and the list of those parts;
// - a `name` that starts a part's heading, that part;
// - any other `name`, the paragraphs that mention it: what a reader would otherwise search the file for;
// - "all" the whole document, and "<section> all" a whole section.
// The craft notes are the pixel art skill's checklists, read a section at a time.
export const SECTIONED = new Set(['guide', 'workflow', 'craft']);

// How each interface asks for one section, for the line that lists them.
const ASK = {
  mcp: topic => `call pixel_help with topic "${topic}" and name set to its heading`,
  cli: topic => `run pixelbolt help ${topic} "<heading>" (the start of a heading is enough)`
};
// What people ask to have drawn, by the words they ask with: the part of the craft notes that says how, the presets to
// start from and, where a shipped still is the nearest finished picture, that still (presets.js names it in a search).
// A search of the guides opens with it. Agents searched the guide for "icon", "portrait", "bird" and "boss" and got an
// error or a paragraph on something else, where the advice was in the craft notes under a name they did not know.
export const SUBJECTS = [
  { words: 'portrait, face, bust, expression, emotion, mood, visual novel, dialogue portrait', section: 'Drawing by hand' },
  { words: 'isometric building, isometric house, isometric, city builder', section: 'Isometric', presets: ['iso-cottage', 'iso-tower'] },
  { words: 'building, house, shop, cottage, hut, tower, workshop, castle', section: 'Drawing by hand', presets: ['iso-cottage', 'iso-tower'] },
  { words: 'icon, item, inventory, food, ingredient, weapon, prop, tool, spell icon, skill icon, ability icon', section: 'Drawing by hand', still: 'tiny-dungeon' },
  { words: 'logo, title, title screen, lettering', section: 'Drawing by hand' },
  { words: 'sea, ocean, wave, sky, cloud, landscape, backdrop, background, scenery, skyline, city, sunset, lake, water reflection', section: 'Drawing by hand' },
  { words: 'overworld, village, town, cliff, top-down map, top-down house, top-down building, interior, room, furniture, kitchen, bedroom, shop interior', section: 'Tiles and scenes', still: 'tiny-dungeon' },
  { words: 'effect on a character, blow up, blows up, blowing up, cast a spell, spell in a scene, staged, crumble, crumbling, disintegrate, turn to dust, vanish', section: 'Effects' },
  { words: 'crop, crops, farm, growth, sprout', section: 'Drawing by hand' },
  { words: 'tree, plant, bush, foliage', section: 'Drawing by hand', presets: ['iso-pine'] },
  { words: 'vehicle, car, truck, ship, boat, train, racing car, race car, spaceship', section: 'Drawing by hand', presets: ['copper-rally'] },
  { words: 'character, person, people, villager, enemy, enemies, npc, walk cycle', section: 'Characters', presets: ['hero', 'knight'] },
  { words: 'boss, bosses, monster, creature, dragon, serpent, dinosaur, golem, spider, crab, beetle, scorpion, ant', section: 'Characters' },
  { words: 'rider, riding, mounted, horseback, cavalry, mount, archer, bow, bowman, crossbow, aiming', section: 'Characters', presets: ['hero'] },
  { words: 'animal, quadruped, horse, dog, cat, wolf, bear', section: 'Characters', presets: ['fox'] },
  { words: 'bird, bat, insect, butterfly, butterflies, wing, wings, feather, feathers', section: 'Characters' },
  { words: 'cutscene, close-up, turning head, fish, shark, eel, whale, dolphin, swim, swimming, sea creature', section: 'Organic motion' },
  { words: 'top-down, four-way, four direction, four-direction', section: 'Drawing by hand', presets: ['four-way-knight', 'iso-villager'] },
  { words: 'ui, interface, button, menu, hud, panel, health bar, dialogue box, inventory panel', section: 'Drawing by hand', still: 'rpg-interface' },
  { words: 'four-colour, four-color, 4-colour, 4-color, four colours, four colors, limited palette, handheld, game boy, gameboy, monster battle, battle, battle scene', section: 'Drawing by hand', still: 'rpg-interface' },
  { words: '1-bit, one-bit, 1bit, monochrome, black and white, two colours, two colors, 16x16, 16×16, 8x8, small sprite, tiny, chibi, roguelike, dungeon, dungeon crawler', section: 'Drawing by hand', still: 'tiny-dungeon' }
].map(({ words, section, still, presets = [] }) => ({ words: words.split(', '), section, still, presets: still ? [still, ...presets] : presets }));
// Whether a word is one of a subject's, in either number.
export const isSubject = (subject, word) => subject.words.some(each => word === each || word === `${each}s`);
const subjectOf = name => SUBJECTS.find(subject => isSubject(subject, name.trim().toLowerCase()));
const subjectLine = ({ section, presets }, name, via) => {
  const list = presets.map(preset => `"${preset}"`).join(', ').replace(/, ([^,]*)$/, ' or $1');
  // Drawings made in an agent's own code were preferred in blind comparisons to ones drawn as recipes, so that comes first.
  return `> To draw this (${name.trim()}) where you can run a script, draw it in your own code and pack the frames: ${via === 'mcp' ? 'call pixel_help with topic "craft" and name "Drawing freely"' : 'run pixelbolt help craft "Drawing freely"'}. As a recipe, ${via === 'mcp' ? `call pixel_help with topic "craft" and name "${section}"` : `run pixelbolt help craft "${section}"`}${list ? `, and start from the preset ${list} where one is near` : ''}.`;
};
// The size past which a section with parts lists them, what a search returns at most, and the length past which a
// line gives only its sentences that mention the word.
const PART_BYTES = 12288, FOUND_BYTES = 6144, LONG_LINE = 900;
const kilobytes = lines => `${Math.ceil(Buffer.byteLength(lines.join('\n')) / 1024)} KB`;

// The paragraphs of a document that mention a word, each cut to what mentions it: a table to its matching rows, a
// list to its matching items, a long line to its matching sentences (an item headed by the word stays whole). The one that explains it (a line, item or row that
// opens with it) comes first; then those with the word as a name (`text`, "text"), then the rest, as far as FOUND_BYTES go; `more` counts what was left out, by section.
function mentions(lines, sections, word) {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), has = new RegExp(`(?<![A-Za-z0-9])${escaped}(?![A-Za-z0-9])`, 'i'), named = new RegExp(`[\`"]${escaped}(?![A-Za-z0-9])|(?<![A-Za-z0-9])${escaped}[\`"]`, 'i'), opens = new RegExp(`^(?:- |\\| )?(?:\`${escaped}\`|\\*\\*${escaped}\\b)`, 'im');
  const cut = block => {
    if (block[0].startsWith('```')) return block.join('\n').length <= LONG_LINE * 2 ? block : block.filter((line, index) => index === 0 || index === block.length - 1 || has.test(line));
    const table = block.length > 2 && block.every(line => line.startsWith('|'));
    return block.filter((line, index) => (table && index < 2) || has.test(line)).map(line => (line.length <= LONG_LINE || has.test(/^- \*\*(.*?)\*\*/.exec(line)?.[1] ?? '') ? line : line.split(/(?<=[.)]) (?=[A-Z`])/).filter(sentence => has.test(sentence)).join(' … ')));
  };
  const found = [];
  [{ heading: '', index: 0, end: sections[0]?.index ?? lines.length }, ...sections].forEach(section => {
    let block = [], fenced = false;
    const flush = () => { if (block.length && has.test(block.join('\n'))) found.push({ heading: section.heading, text: cut(block).join('\n'), named: named.test(block.join('\n')), opens: opens.test(block.join('\n')) }); block = []; };
    for (const line of lines.slice(section.index + 1, section.end)) {
      if (line.startsWith('```')) { if (!fenced) flush(); fenced = !fenced; block.push(line); if (!fenced) flush(); }
      else if (!fenced && (line.trim() === '' || line.startsWith('#'))) flush();
      else block.push(line);
    }
    flush();
  });
  const order = [...found.filter(item => item.opens), ...found.filter(item => !item.opens && item.named), ...found.filter(item => !item.opens && !item.named)], kept = new Set();
  let bytes = 0;
  for (const item of order) { bytes += Buffer.byteLength(item.text); if (kept.size && bytes > FOUND_BYTES) break; kept.add(item); }
  const more = new Map();
  for (const item of found) if (!kept.has(item)) more.set(item.heading || 'the opening', (more.get(item.heading || 'the opening') ?? 0) + 1);
  const shown = found.filter(item => kept.has(item));
  return { found: [...shown.filter(item => item.opens), ...shown.filter(item => !item.opens)], more };
}

export function helpDocument(topic, text, name, via = 'mcp') {
  // Sections (`## `) and, inside each, its parts (`### `), with the line each starts on and the line after its last.
  const lines = text.split('\n'), sections = [];
  let fenced = false;
  lines.forEach((line, index) => {
    if (line.startsWith('```')) fenced = !fenced;
    else if (!fenced && line.startsWith('## ')) sections.push({ heading: line.slice(3).trim(), index, parts: [] });
    else if (!fenced && line.startsWith('### ') && sections.length) sections.at(-1).parts.push({ heading: line.slice(4).trim(), index });
  });
  sections.forEach((section, i) => {
    section.end = sections[i + 1]?.index ?? lines.length;
    section.parts.forEach((part, k) => { part.end = section.parts[k + 1]?.index ?? section.end; });
  });
  const start = sections[0]?.index ?? lines.length, sized = item => `${item.heading} (${kilobytes(lines.slice(item.index, item.end))})`;
  const page = body => [lines[0], '', ...body].join('\n').trimEnd() + '\n';
  if (name === undefined) return page([`> ${kilobytes(lines)} in all. To read one section, ${ASK[via](topic)}: ${sections.map(sized).join('; ')}. A word that starts no heading returns the paragraphs that mention it, and "all" the whole document.`, ...lines.slice(1, start)]);
  const asked = name.trim().toLowerCase(), whole = asked === 'all' || asked.endsWith(' all'), wanted = whole ? asked.slice(0, -3).trim() : asked;
  if (whole && !wanted) return text;
  // The heading that is the name, else the first that starts with it: a section's before a part's.
  const pick = items => items.find(item => item.heading.toLowerCase() === wanted) ?? items.find(item => item.heading.toLowerCase().startsWith(wanted));
  // A word that starts no heading and stands in just one is that section: "layers" is "Frames and layers".
  const inside = () => {
    const word = new RegExp(`(?<![a-z0-9])${wanted.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z0-9])`), holds = item => word.test(item.heading.toLowerCase());
    return sections.some(item => pick(item.parts)) || sections.filter(holds).length !== 1 ? undefined : sections.find(holds);
  };
  const section = wanted ? pick(sections) ?? inside() : undefined;
  if (section) {
    const first = section.parts[0]?.index;
    if (whole || first === undefined || Buffer.byteLength(lines.slice(section.index, section.end).join('\n')) <= PART_BYTES) return page(lines.slice(section.index, section.end));
    return page([lines[section.index], '', `> ${kilobytes(lines.slice(section.index, section.end))} in this section, so here is its opening. Its parts, each read by its heading as a section is: ${section.parts.map(sized).join('; ')}. "${section.heading} all" is the whole section.`, ...lines.slice(section.index + 1, first)]);
  }
  // A part by its heading, or by its section's heading and then its own ("Rigid bodies Shapes").
  for (const parent of wanted ? sections : []) {
    const own = parent.heading.toLowerCase(), within = wanted.startsWith(`${own} `) ? wanted.slice(own.length).trim() : null;
    const part = pick(parent.parts) ?? (within ? parent.parts.find(item => item.heading.toLowerCase().startsWith(within)) : undefined);
    if (part) return page([lines[parent.index], '', ...lines.slice(part.index, part.end)]);
  }
  const { found, more } = wanted ? mentions(lines, sections, name.trim()) : { found: [] };
  if (!found.length) throw new PixelError('name', `topic ${topic} has no section "${name}" and no paragraph that mentions it; its sections are ${sections.map(item => item.heading).join(', ')}`);
  const out = [`> No section of ${topic} starts with "${name.trim()}". ${found.length === 1 ? 'The one paragraph that mentions it' : `The ${found.length} paragraphs that mention it`}${more.size ? `, of ${found.length + [...more.values()].reduce((sum, count) => sum + count, 0)} (the rest: ${[...more].map(([heading, count]) => `${heading} ${count}`).join(', ')}; a section's heading or a longer phrase narrows it)` : ''}:`];
  found.forEach((item, index) => { if (item.heading && item.heading !== found[index - 1]?.heading) out.push('', `## ${item.heading}`); out.push('', item.text); });
  return page(out);
}

// The schemas run from 12 to 142 KB, so a schema topic is read as the guides are. Without a name it is an outline:
// each property with its type, what it holds, and for a large one its size and the properties inside it. `name` is a
// path of property names ("effects.bodies") and returns that part, as JSON when it is under PART_BYTES and as its own
// outline when it is not; "all" is the whole schema.
export const isSchema = topic => jsonTopic(topic) && topic !== 'example';
const SCHEMA_ASK = {
  mcp: (topic, path) => `call pixel_help with topic "${topic}" and name "${path}"`,
  cli: (topic, path) => `run pixelbolt help ${topic} ${path}`
};
export function helpSchema(topic, text, name, via = 'mcp', presets = []) {
  const schema = JSON.parse(text), asked = name?.trim();
  if (asked?.toLowerCase() === 'all') return text;
  const deref = node => { while (node && typeof node.$ref === 'string' && node.$ref.startsWith('#/$defs/')) node = schema.$defs?.[node.$ref.slice(8)]; return node; };
  // The properties a reader may write under a node: its own, its items' or its named entries'.
  const inside = node => {
    const at = deref(node), item = deref(at?.items);
    const properties = at?.properties ?? item?.properties ?? deref(at?.additionalProperties)?.properties;
    if (properties || !item?.oneOf) return properties;
    return Object.fromEntries(item.oneOf.map((variant, index) => [index, variant]));
  };
  const bytes = node => Buffer.byteLength(JSON.stringify(node)), size = node => `${Math.ceil(bytes(node) / 1024)} KB`;
  const kind = node => { const at = deref(node) ?? {}; return at.const !== undefined ? JSON.stringify(at.const) : at.enum ? at.enum.map(value => JSON.stringify(value)).join(' | ') : at.type === 'array' ? `list of ${deref(at.items)?.type ?? 'values'}` : Array.isArray(at.type) ? at.type.join(' or ') : at.type ?? (at.oneOf || at.anyOf ? 'one of several forms' : 'value'); };
  let node = schema, path = '';
  // A part printed as JSON names what its fields share as "$ref": "#/$defs/<name>", so that is a path as well, written
  // as the reference itself or as $defs.<name>.
  // A path's parts are parted by dots, or by spaces as a shell passes several words (`help fluid effects obstacles`).
  const segments = asked ? asked.replace(/^#\/\$defs\//, '$defs.').split(/[.\s]+/).filter(Boolean) : [];
  if (segments[0] === '$defs' && segments.length > 1 && Object.hasOwn(schema.$defs ?? {}, segments[1])) { node = schema.$defs[segments[1]]; path = `$defs.${segments[1]}`; segments.splice(0, 2); }
  for (const segment of segments) {
    const properties = inside(node);
    if (!properties || !Object.hasOwn(properties, segment)) {
      const missing = `the ${topic === 'schema' ? 'recipe' : topic} schema has no ${JSON.stringify(path ? `${path}.${segment}` : segment)}`;
      // A topic asked as a part (`help schema scenes`, where a source format's schema is its own topic) is sent there.
      // (An alias is named by its word to a shell; over MCP by the topic and part it stands for, which the tool's own
      // list of topics holds: a client that checks arguments against that list can't send the alias.)
      const [own, part] = path ? [] : resolveTopic(segment), word = Object.hasOwn(TOPIC_ALIASES, segment) ? segment : own;
      if (TOPICS.includes(own) && own !== topic) throw new PixelError('name', `${missing}: ${word} is a help topic of its own, so ${via === 'mcp' ? `call pixel_help with topic "${own}"${part === undefined ? '' : ` and name "${part}"`}` : `run pixelbolt help ${word}`}`);
      // A field asked by its name alone (`help fx sway`) lies deeper: the reply says where, so the next call is right.
      const found = [], walked = new Set();
      const walk = (at, trail, depth) => {
        for (const [key, child] of Object.entries(inside(at) ?? {})) {
          const here = trail ? `${trail}.${key}` : key, target = deref(child);
          if (key === segment) found.push(here);
          else if (target && depth < 6 && !walked.has(target)) { walked.add(target); walk(child, here, depth + 1); }
        }
      };
      walk(schema, '', 0);
      const deeper = found.length ? `. A field of that name is at ${found.slice(0, 6).join(', ')}${found.length > 6 ? ' and more' : ''}: ${SCHEMA_ASK[via](topic, found[0])}` : '';
      throw new PixelError('name', `${missing}; ${path || 'it'} holds ${properties ? Object.keys(properties).join(', ') : 'no named properties'}${deeper}`);
    }
    node = properties[segment]; path = path ? `${path}.${segment}` : segment;
  }
  const properties = inside(node);
  const fits = child => bytes(deref(child)) + 1 < PART_BYTES;
  if (path && (!properties || fits(node))) {
    const value = deref(node), formatted = formatJSON(value);
    // Keep an existing JSON part readable by scripts even when indentation alone would exceed the budget.
    return Buffer.byteLength(formatted) < PART_BYTES ? formatted : JSON.stringify(value) + '\n';
  }
  const required = new Set(deref(node)?.required ?? deref(deref(node)?.items)?.required ?? []), under = key => (path ? `${path}.${key}` : key);
  const line = ([key, child]) => {
    const kids = inside(child), large = kids && bytes(child) > 2048, text = deref(child)?.description ?? '';
    // For a numbered alternative, say what distinguishes it in the recipe (for example, a layer's kind).
    const tag = /^\d+$/.test(key) && child.required?.find(field => child.properties?.[field]?.const !== undefined || child.properties?.[field]?.enum);
    return `- \`${key}\`${required.has(key) ? ' (required)' : ''}: ${tag ? tag + ' ' + kind(child.properties[tag]) : kind(child)}${large ? `, ${size(child)}` : ''}${text ? `. ${text.length > 220 ? `${text.slice(0, 200).replace(/\s+\S*$/, '')} …` : text}` : '.'}${kids ? ` Holds ${Object.entries(kids).map(([name, each]) => (bytes(each) > 2048 ? `${name} (${size(each)})` : name)).join(', ')}.` : ''}`;
  };
  // The example path is the largest part: the one a reader most often needs.
  const [first, child] = Object.entries(properties).sort((a, b) => bytes(b[1]) - bytes(a[1]))[0];
  const form = inside(child) && !fits(child) ? 'an outline' : 'JSON';
  return [`# ${schema.title ?? topic}${path ? `: ${path}` : ''}`, '', `> A schema of ${size(node)}, outlined. To read one part as ${form}, ${SCHEMA_ASK[via](topic, under(first))} (a path of property names); "all" is the whole schema.`,
    ...(deref(node)?.description ? ['', deref(node).description] : []),
    ...(!path && presets.length ? ['', `Shipped sources in this format, to start from (${via === 'mcp' ? 'pixel_help with topic "preset" and name' : 'pixelbolt presets <name>'}): ${presets.join(', ')}.`] : []),
    '', ...Object.entries(properties).map(line)].join('\n') + '\n';
}

// The quick start has sections for one interface or the other, and a reader gets its own: an MCP client the tools, a
// shell the commands. A shell reader came by the pixel art skill, whose table already says where each kind of job
// starts, so the starting points (written as tool calls) are left to the MCP reader. The file itself holds all of it.
const NOT_FOR = { mcp: ['The commands'], cli: ['The tools', 'Starting points'] };
export function quickStart(text, via = 'mcp') {
  let lines = text.replace(/\r\n/g, '\n').split('\n');
  for (const heading of NOT_FOR[via]) {
    const from = lines.indexOf(`## ${heading}`), next = lines.findIndex((line, index) => index > from && line.startsWith('## '));
    if (from >= 0) lines = [...lines.slice(0, from), ...(next < 0 ? [] : lines.slice(next))];
  }
  return lines.join('\n');
}

// Save the entire reply as draw.mjs. Source and selectors come from the guide
// and the fixed menu. Never interpolate a caller's words into executable text.
function drawingExample(text, name, asArray = false) {
  const key = name === undefined ? 'sheet' : name.trim().toLowerCase();
  const examples = {
    png: '.png', still: '.png', icon: '.png', gif: '.gif', apng: '.apng', walk: 'Footsteps', game: 'Drawing in Node',
    sheet: '.atlas.json', sprite: '.atlas.json', 'sprite sheet': '.atlas.json', spritesheet: '.atlas.json'
  };
  if (!Object.hasOwn(examples, key)) throw new PixelError('name', 'choose png, gif, apng, sheet, walk or game for a Node drawing example');
  const icon = asArray && key === 'icon';
  const item = examples[key], file = item.startsWith('.');
  const match = icon ? 'gem.png' : item;
  const selected = helpDocument('craft', text, file ? 'Drawing by filename' : item);
  const ramps = /^Ramps `([^`]+)`/m.exec(helpDocument('craft', text, 'Brushes'))?.[1];
  const script = [...selected.matchAll(/^```js\n([\s\S]+?)\n```$/gm)].find(([, code]) => !file || code.includes(match + "'"))?.[1];
  if (!script || !ramps) throw new Error(`Missing drawing example or ramps in the craft notes for ${item}`);
  if (asArray) {
    const call = /^import draw from 'pixelbolt\/draw'\nawait draw\(([\s\S]+)\)$/.exec(script);
    if (!call) throw new Error(`Expected a draw call in the craft notes for ${item}`);
    const array = 'export default [' + call[1] + ']';
    if (icon) return [
      array,
      '// dot box oval poly eye star line/curve(c,w,...xy)',
      '// seal(c,fn) fills holes. cut(fn) last. rim(c,fn) mirror(x,fn)',
      `// ${ramps} +0–6`
    ].join('\n');
    return [
      array,
      ...(item === '.png'
        ? ['// dot poly eye orb box(c,x,y,w,h,r=0) rim(c,fn) 2px line/curve(c,w,...xy)']
        : ['// dot box poly eye orb line/curve(c,w,...xy)',
          '// once {ms,loop:false} star(c,x,y,r,tips) tween(a,b) rotate(cx,cy,deg)(...xy)']),
      `// ${ramps} +0–6. Tiles {fit:0}`
    ].join('\n');
  }
  const lines = ['// node draw.mjs'];
  if (file) {
    lines.push(script,
      '// dot box poly line/curve(c,w,...xy) eye/orb(c,x,y,rx,ry)',
      `// Ramps ${ramps} +0–6. Auto inset. {fit:0} off.`);
    if (item !== '.png') lines.push('// {ms,loop:false} once. star(c,x,y,r,tips) tween(from,to). Vary poses.');
  } else {
    // The longer walk and game examples use the named writers. Their results
    // need an explicit printNotes in a standalone script.
    const body = script.replace(/\nconsole\.log\(r\.notes\)$/, '');
    const call = /^import \{([^}]+)\} from 'pixelbolt\/draw'\n(?:const r=)?(await [\s\S]+)$/.exec(body);
    if (!call) throw new Error(`Missing drawing call in the craft notes for ${item}`);
    lines.push(`import {${call[1].trim()},printNotes} from 'pixelbolt/draw'`, `printNotes(${call[2]})`,
      '// dot(c,x,y) box(c,x,y,w,h) poly(c,...xy) line/curve(c,w,...xy) eye/orb(c,x,y,rx,ry) star(c,x,y,r,tips)',
      `// Ramps ${ramps}. Add 0–6.`,
      item === 'Footsteps' ? '// step(x,y,distance,lift,offset,stance) uses turns for offset and stance. Sample each lift.'
        : '// oval(c,x,y,rx,ry) mirror(x,leftFn) clip(fn) cut(fn)');
  }
  return lines.join('\n') + '\n';
}

// Bake the examples during installation so the offline launcher never has to look
// for a checkout or resolve the package name. The checkout reads the same source on demand.
export async function drawingScripts() {
  const text = (await readFile(new URL(HELP_TOPICS.draw, import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
  const examples = Object.fromEntries(['png', 'icon', 'gif', 'apng', 'sheet'].map(key => [key, drawingExample(text, key, true)]));
  const section = helpDocument('craft', text, 'Drawing over a clip');
  const stamp = /^```js\n(export default \[[\s\S]+?)\n```$/m.exec(section)?.[1];
  if (!stamp) throw new Error('Missing stamp example in the craft notes');
  return { ...examples, stamp };
}

// A document topic as text: the quick start without a topic, a guide (its opening and sections, one section, or what
// mentions a word), a schema (its outline, or one part by its path) or the example as written.
export async function helpText(topic, name, via = 'mcp') {
  const file = topic === undefined ? QUICK_START : HELP_TOPICS[topic], text = await readFile(new URL(file, import.meta.url), 'utf8');
  if (topic === undefined) return quickStart(text, via);
  if (topic === 'draw') return drawingExample(text.replace(/\r\n/g, '\n'), name);
  if (SECTIONED.has(topic)) {
    const subject = typeof name === 'string' ? subjectOf(name) : undefined;
    try {
      const reply = helpDocument(topic, text.replace(/\r\n/g, '\n'), name, via);
      // A heading of that name is what was asked for; a search is opened by where the subject is.
      return subject && reply.includes(`\n> No section of ${topic} starts with `) ? reply.replace('\n> No section', () => `\n${subjectLine(subject, name, via)}\n>\n> No section`) : reply;
    } catch (error) {
      if (subject && error instanceof PixelError && error.message.includes('no paragraph that mentions it')) return `${text.split(/\r?\n/)[0]}\n\n${subjectLine(subject, name, via)}\n`;
      // A word one document never uses may be in another (the guide is about recipes, the workflow about sources and
      // their fields): the reply names the documents that have it, with the call that reads the first.
      if (!(error instanceof PixelError) || !error.message.includes('no paragraph that mentions it')) throw error;
      const word = name.trim(), elsewhere = [];
      for (const other of SECTIONED) {
        if (other === topic) continue;
        try { helpDocument(other, (await readFile(new URL(HELP_TOPICS[other], import.meta.url), 'utf8')).replace(/\r\n/g, '\n'), word, via); elsewhere.push(other); } catch { /* not there either */ }
      }
      if (!elsewhere.length) throw error;
      const ask = via === 'mcp' ? `call pixel_help with topic "${elsewhere[0]}" and name "${word}"` : `run pixelbolt help ${elsewhere[0]} ${/\s/.test(word) ? `"${word}"` : word}`;
      throw new PixelError('name', `${error.message.slice(error.path.length + 2)}. Topic ${elsewhere.join(' and topic ')} ${elsewhere.length > 1 ? 'have' : 'has'} it: ${ask}`);
    }
  }
  if (!isSchema(topic)) return text;
  // The presets written in this format are the examples of it, named without compiling any.
  const presets = name === undefined ? (await (await import('./presets.js')).presetEntries()).filter(entry => entry.kind === topic).map(entry => entry.name) : [];
  return helpSchema(topic, text, name, via, presets);
}
