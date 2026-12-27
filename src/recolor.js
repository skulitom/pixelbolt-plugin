// A compiled effect in another element's colours: a fire as frost, a frost nova as poison. Only palette colours change,
// so the recoloured recipe has every pixel, frame and light the effect had. Each colour moves to the theme's colour of
// its own brightness, which keeps a ramp in order and a glow as bright as it was. A colour with next to no hue (smoke,
// stone, steel) stays as it is, and so do the colours only something drawn uses (a torch's bracket, a portal's arch, a
// hero), unless the request says otherwise. Whole-number arithmetic throughout, so every engine gives the same colours.
// Browser-compatible.
import { fail, isObject, meant, parseColor } from './core.js';
import { toHex } from './recipe.js';
import { litColour } from './light.js';

// The source formats whose effects a theme recolours: the ones that draw from a palette by rule.
export const RECOLOR_FORMATS = ['pixelforge-fx', 'pixelforge-fluid', 'pixelforge-wave', 'pixelforge-crystal'];

// Each theme is a ramp from dark to light. A stop is used at its own brightness, so the stops need no even spacing;
// below the darkest a colour fades to black and above the lightest to white.
export const RECOLOR_THEMES = {
  fire: ['#4a101c', '#8f2a2e', '#d6402b', '#ff8a2b', '#ffd34d', '#fffbe6'],
  frost: ['#14365c', '#236c9e', '#3fb0dc', '#8fe2f8', '#daf8ff'],
  water: ['#0c2452', '#153f8a', '#2166c8', '#4a9ae8', '#9accf8', '#e2f2ff'],
  lightning: ['#2a1c6e', '#3b2a8c', '#4f7cff', '#8fe9ff', '#f0fdff'],
  earth: ['#33241a', '#6b4e32', '#a37f52', '#d6b888', '#f5e9cc'],
  wind: ['#34505c', '#5f8898', '#98c0cc', '#cfe8ee', '#f4fbfc'],
  poison: ['#16301f', '#2f6b3a', '#5aa83a', '#a8e05a', '#e8ff9a'],
  nature: ['#14432f', '#2a8a4f', '#5fd37a', '#b6f5a0', '#f4ffe8'],
  holy: ['#704a0c', '#a88418', '#dcb428', '#ffe04a', '#fff3a0', '#fffde8'],
  arcane: ['#2a0c4a', '#5a1a8c', '#9a3ad0', '#d070f0', '#f0b0ff', '#fdeaff'],
  shadow: ['#0c0818', '#1e1240', '#3a2480', '#5a48c0', '#9a90e8', '#d8d4fa'],
  blood: ['#2e0812', '#5e0f1c', '#9c1626', '#d92b30', '#ff5a52', '#ffa898', '#ffe6de'],
  spirit: ['#123c40', '#2a7f86', '#4fb3b5', '#9fe3e0', '#e8fffb'],
  rose: ['#4a1030', '#8f1f52', '#d6407f', '#ff86b0', '#ffc4d8', '#fff0f5'],
  ash: ['#1c1c22', '#4a4a54', '#84848f', '#bebec8', '#f2f2f6']
};
// Other words for a theme: the colour it is, and the element under another name.
const COLOUR_NAMES = {
  orange: 'fire', blue: 'water', brown: 'earth', lime: 'poison', green: 'nature', gold: 'holy', golden: 'holy', yellow: 'holy', purple: 'arcane', violet: 'arcane',
  indigo: 'shadow', crimson: 'blood', red: 'blood', teal: 'spirit', cyan: 'spirit', pink: 'rose', grey: 'ash', gray: 'ash', silver: 'ash'
};
const ALIASES = {
  ...COLOUR_NAMES, flame: 'fire', lava: 'fire', ember: 'fire', ice: 'frost', snow: 'frost', ocean: 'water', aqua: 'water', sea: 'water',
  electric: 'lightning', storm: 'lightning', thunder: 'lightning', sand: 'earth', mud: 'earth', dust: 'earth', rock: 'earth', air: 'wind', gust: 'wind',
  toxic: 'poison', acid: 'poison', venom: 'poison', heal: 'nature', healing: 'nature', life: 'nature', leaf: 'nature', light: 'holy', divine: 'holy', magic: 'arcane',
  dark: 'shadow', void: 'shadow', curse: 'shadow', necrotic: 'shadow', ghost: 'spirit', soul: 'spirit', charm: 'rose', love: 'rose', smoke: 'ash', stone: 'ash'
};
const THEME_NAMES = Object.keys(RECOLOR_THEMES);
const CHOICES = `a theme (${THEME_NAMES.join(', ')}), one colour such as "#7a3fd6", or colours from dark to light such as "#24123d,#7a3fd6,#f0d8ff"`;

// A colour's brightness, 0 to 255,000: the weights of its channels to the eye, in thousandths.
const WHITE = 255000;
const light = ([r, g, b]) => 299 * r + 587 * g + 114 * b;
// a to b by `part` of `whole`, rounded to the nearest whole number; none of the values is negative.
const between = (a, b, part, whole) => Math.floor(((a * (whole - part) + b * part) * 2 + whole) / (2 * whole));

// Colours as a ramp: [r, g, b, brightness], darkest first, each brighter than the one before it (a colour no brighter
// than its neighbour has no place of its own, so the first of such a pair stays).
function ramp(colours) {
  const stops = colours.map(([r, g, b]) => [r, g, b, light([r, g, b])]).sort((a, b) => a[3] - b[3]);
  return stops.filter((stop, i) => !i || stop[3] > stops[i - 1][3]);
}
// One colour as a ramp: its shades cooled toward indigo, its tints warmed toward cream, as a hand-picked ramp turns.
const SHADE = [28, 14, 64], TINT = [255, 250, 226];
function rampOf([r, g, b]) {
  const base = [r, g, b], scaled = percent => base.map(value => between(0, value, percent, 100));
  const mix = (colour, other, percent) => colour.map((value, i) => between(value, other[i], percent, 100));
  return ramp([mix(scaled(28), SHADE, 30), mix(scaled(58), SHADE, 12), base, mix(base, TINT, 48), mix(base, TINT, 82)]);
}
const RAMPS = Object.fromEntries(Object.entries(RECOLOR_THEMES).map(([name, colours]) => [name, ramp(colours.map(colour => parseColor(colour)))]));
// The theme a lower-case word names, by its own name or another; and whether the word is a theme's or a colour's name,
// not a thing an element is made of (ice, smoke).
export const themeOf = word => (Object.hasOwn(RAMPS, word) ? word : Object.hasOwn(ALIASES, word) ? ALIASES[word] : undefined);
export const namesColour = word => Object.hasOwn(RAMPS, word) || Object.hasOwn(COLOUR_NAMES, word);

// The ramp's colour at a brightness.
function along(stops, at) {
  const first = stops[0], last = stops[stops.length - 1];
  if (at <= first[3]) return [0, 1, 2].map(c => (first[3] ? between(0, first[c], at, first[3]) : 0));
  if (at >= last[3]) return [0, 1, 2].map(c => (last[3] < WHITE ? between(last[c], 255, at - last[3], WHITE - last[3]) : 255));
  let i = 1;
  while (stops[i][3] < at) i++;
  const from = stops[i - 1], to = stops[i];
  return [0, 1, 2].map(c => between(from[c], to[c], at - from[3], to[3] - from[3]));
}

// How much of a colour goes to the theme, 0 to 256, by its saturation in thousandths: none of a colour under a tenth
// (a grey with a cast keeps its cast), all of one from a quarter up, and a share in between, so no threshold shows.
const GREY = 100, COLOURED = 250;
function pull([r, g, b]) {
  const high = Math.max(r, g, b), low = Math.min(r, g, b), sum = high + low;
  if (high === low) return 0;
  const saturation = Math.floor(1000 * (high - low) / (sum <= 255 ? sum : 510 - sum));
  return Math.max(0, Math.min(256, Math.floor((saturation - GREY) * 256 / (COLOURED - GREY))));
}

// One colour in a theme's ramp (as readRecolor gives it): the ramp's colour of the same brightness, as far as the
// colour has a hue to change. With `tint` a grey goes half way too, so smoke takes the element's cast and is smoke
// still. Alpha is kept, so a light's tint stays as faint as it was.
export function recolorColor(rgba, stops, tint = false) {
  const share = Math.max(pull(rgba), tint ? 128 : 0);
  if (!share) return rgba;
  const to = along(stops, light(rgba));
  return [...[0, 1, 2].map(c => between(rgba[c], to[c], share, 256)), rgba[3]];
}

// What a recolour request asks for: "frost", "frost sprites", "arcane greys", "poison +k -W", "#7a3fd6" or
// "#24123d,#7a3fd6,#f0d8ff".
// A shell reads # as a comment, so a colour may come without it.
const COLOUR = /^(?:#?[\da-f]{6}|#[\da-f]{3})$/i;
export function readRecolor(value, path = 'recolor') {
  const words = typeof value === 'string' ? value.trim().split(/\s+/).filter(Boolean) : [];
  if (!words.length) fail(path, `expected ${CHOICES}; then, to choose what follows it, sprites, greys, +<name> or -<name>`);
  const [first, ...rest] = words, lower = first.toLowerCase(), name = themeOf(lower);
  let theme = name, stops = name === undefined ? undefined : RAMPS[name];
  if (name === undefined) {
    const colours = first.split(',');
    if (!colours.every(colour => COLOUR.test(colour))) {
      const guess = /^[a-z]/i.test(first) ? meant(lower, [...THEME_NAMES, ...Object.keys(ALIASES)]) : undefined;
      fail(path, `no theme named ${JSON.stringify(first)}${guess ? `; did you mean "${guess}"?` : '.'} Give ${CHOICES}`);
    }
    const parsed = colours.map(colour => parseColor(colour.startsWith('#') ? colour : `#${colour}`));
    theme = parsed.map(colour => toHex(colour)).join(',');
    stops = parsed.length === 1 ? rampOf(parsed[0]) : ramp(parsed);
  }
  const plan = { theme, stops, sprites: false, greys: false, add: [], keep: [] };
  for (const word of rest) {
    if (word.toLowerCase() === 'sprites') plan.sprites = true;
    else if (/^gr[ae]ys$/i.test(word)) plan.greys = true;
    else if (/^[+-]./.test(word)) (word[0] === '+' ? plan.add : plan.keep).push(word.slice(1));
    else fail(path, `${JSON.stringify(word)} is not something a recolour takes after its theme: sprites recolours what is drawn as well, greys tints the greys (smoke, stone, an outline) too, +<name> one more drawn sprite or palette key, -<name> one fewer`);
  }
  return plan;
}

// What a source draws as it is, by name, with the palette keys each uses; and `named`, every key its generators are
// given (a look's colours, a particle's shapes, a light's tints). A key something drawn shares with a generator is the
// effect's colour, and follows the theme wherever it is drawn.
function readDrawn(source) {
  const palette = isObject(source.palette) ? source.palette : {}, symbols = isObject(source.symbols) ? source.symbols : {};
  const isKey = value => typeof value === 'string' && value.length === 1 && Object.hasOwn(palette, value);
  const named = new Set(), drawn = new Map();
  const colours = value => {
    if (isKey(value)) named.add(value);
    else if (Array.isArray(value)) value.forEach(colours);
    else if (isObject(value)) Object.values(value).forEach(colours);
  };
  const keysOf = (rows, into) => { for (const row of Array.isArray(rows) ? rows : []) if (typeof row === 'string') for (const char of row) if (Object.hasOwn(palette, char)) into.add(char); return into; };
  const entry = name => drawn.get(name) ?? drawn.set(name, { keys: new Set(), foreign: false, effect: false }).get(name);
  const sprite = name => {
    if (typeof name !== 'string' || !Object.hasOwn(symbols, name)) return;
    const symbol = symbols[name], item = entry(name);
    if (Array.isArray(symbol)) keysOf(symbol, item.keys);
    // A sprite taken from another document brings its colours under keys the compiler gives them. Another effect's
    // frames are this effect's material; a character or a prop is drawn.
    else if (isObject(symbol)) { item.foreign = true; item.effect = RECOLOR_FORMATS.includes(symbol.recipe?.format); }
  };
  const shapes = value => {
    if (typeof value === 'string') { if (Array.isArray(symbols[value])) keysOf(symbols[value], named); } else if (Array.isArray(value)) value.forEach(shapes);
  };
  if (source.format === 'pixelforge-crystal') colours(source.looks);
  for (const effect of Object.values(isObject(source.effects) ? source.effects : {})) {
    if (!isObject(effect)) continue;
    for (const [field, value] of Object.entries(effect)) {
      if (field === 'emitters' && Array.isArray(value)) {
        for (const emitter of value) {
          if (!isObject(emitter)) continue;
          // An effect's particles are its shapes; the sprite an emitter draws, or sheds as particles, is drawn.
          shapes(emitter.shapes);
          sprite(emitter.sprite?.symbol);
          for (const [key, item] of Object.entries(emitter)) if (key !== 'shapes' && key !== 'sprite') colours(item);
        }
      } else if ((field === 'obstacles' || field === 'bodies') && Array.isArray(value)) {
        // What a simulation flows round: a stamped symbol, or a body's own fill and outline.
        for (const item of value) {
          if (!isObject(item)) continue;
          if (typeof item.symbol === 'string') sprite(item.symbol);
          for (const [key, colour] of Object.entries(item)) if (key !== 'symbol' && isKey(colour)) entry(typeof item.name === 'string' ? item.name : field).keys.add(colour);
        }
      } else if (field === 'underlay' || field === 'overlay') keysOf(value, entry(field).keys);
      else if (field === 'shine' && isObject(value)) {
        // The keys that shine are the effect's light wherever they are drawn; `solid` names sprites, not colours.
        for (const key of Object.keys(isObject(value.keys) ? value.keys : {})) if (isKey(key)) named.add(key);
        for (const [key, item] of Object.entries(value)) if (key !== 'keys' && key !== 'solid') colours(item);
      } else colours(value);
    }
  }
  return { named, drawn };
}

// The colours a particle effect's `shine.light` made (litColour), each with the key of the colour that is lit, the key of
// the light and how far it is lit. They follow those two, so a lit fold of a kept cape is that cape under the new light.
function litKeys(source, palette, own) {
  const made = new Map(), hex = value => parseColor(value, palette);
  if (source.format !== 'pixelforge-fx' || !isObject(source.effects)) return made;
  const extra = new Map(Object.keys(palette).filter(key => !Object.hasOwn(own, key)).map(key => [hex(key).join(), key]));
  for (const effect of Object.values(source.effects)) {
    const light = effect?.shine?.light, bands = effect?.shine?.thresholds?.length ?? 2;
    if (typeof light !== 'string' || !Object.hasOwn(palette, light)) continue;
    for (const key of Object.keys(palette)) for (let band = 1; band <= bands; band++) {
      const rgba = hex(key), lit = rgba[3] === 255 ? litColour(rgba, hex(light), band / bands) : null, at = lit && extra.get([...lit, 255].join());
      if (at && at !== key && !made.has(at) && !made.has(key)) made.set(at, { key, light, share: band / bands });
    }
  }
  return made;
}

// The ops of a frame and of its layers, for the colours they give by value.
const HEX = /^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i;
const VALUE_FIELDS = new Set(['op', 'symbol', 'rows', 'text', 'name']);
function recolorOps(ops, colour) {
  let changed = false;
  const next = ops.map(op => {
    if (!isObject(op)) return op;
    let made = op;
    for (const [key, value] of Object.entries(op)) {
      if (VALUE_FIELDS.has(key)) continue;
      if (typeof value === 'string' && HEX.test(value)) {
        const to = colour(value);
        if (to !== value) made = { ...made, [key]: to };
      } else if (key === 'remap' && isObject(value)) {
        const remap = Object.fromEntries(Object.entries(value).map(([from, to]) => [from, typeof to === 'string' && HEX.test(to) ? colour(to) : to]));
        if (Object.keys(remap).some(from => remap[from] !== value[from])) made = { ...made, remap };
      }
    }
    if (made !== op) changed = true;
    return made;
  });
  return changed ? next : ops;
}

// { recipe, recolored, warning }: the compiled `recipe` of `source` in the colours `request` asks for. `recolored`
// says what changed: the theme, the keys whose colour is new, the keys kept for the drawn things that alone use them,
// and how to ask for those too. `warning` is there when no colour changed.
export function recolorRecipe(recipe, source, request, path = 'recolor') {
  const plan = readRecolor(request, path);
  if (!RECOLOR_FORMATS.includes(source?.format)) {
    fail(path, 'a recolour themes an effect: a pixelforge-fx, pixelforge-fluid, pixelforge-wave or pixelforge-crystal source, or a preset of one. Other art changes colour by its palette: inspect with palette says which keys colour what, and a patch sets them');
  }
  const palette = isObject(recipe.palette) ? recipe.palette : {}, own = isObject(source.palette) ? source.palette : {};
  const { named, drawn } = readDrawn(source);
  // kept: each key left as it is, with the drawn things that use it.
  const kept = new Map(), keep = (key, name) => { if (!kept.has(key)) kept.set(key, []); if (name !== undefined && !kept.get(key).includes(name)) kept.get(key).push(name); };
  const usedBy = name => (drawn.get(name).foreign ? Object.keys(palette).filter(key => !Object.hasOwn(own, key)) : [...drawn.get(name).keys]);
  if (!plan.sprites) {
    for (const [name, item] of drawn) {
      if (item.foreign && item.effect) continue;
      for (const key of usedBy(name)) if (!named.has(key) && Object.hasOwn(palette, key)) keep(key, name);
    }
  }
  const choices = () => `this effect's palette keys are ${Object.keys(palette).join(' ')}${drawn.size ? `, and it draws ${[...drawn.keys()].join(', ')}` : ''}`;
  for (const name of plan.add) {
    if (Object.hasOwn(palette, name)) kept.delete(name);
    else if (drawn.has(name)) for (const key of usedBy(name)) kept.delete(key);
    else fail(path, `+${name} names no palette key and nothing drawn: ${choices()}`);
  }
  for (const name of plan.keep) {
    if (Object.hasOwn(palette, name)) keep(name);
    else if (drawn.has(name)) for (const key of usedBy(name)) keep(key, name);
    else fail(path, `-${name} names no palette key and nothing drawn: ${choices()}`);
  }
  // A grey has no hue to change and stays (smoke is smoke in any element), unless the request says greys, or names
  // its key with +: then it is tinted, half way to the theme's colour of its own brightness. `grey` lists the keys
  // that word would tint: white, black and a colour with no alpha have no cast to take, in any theme. `same` counts
  // the colours that are the theme's as they stand.
  const changed = [], grey = [], next = {};
  const lit = litKeys(source, palette, own);
  let same = 0;
  for (const [key, value] of Object.entries(palette)) {
    next[key] = value;
    if (lit.has(key) || kept.has(key) || typeof value !== 'string' || value === 'transparent') continue;
    const from = parseColor(value, {}, `palette.${key}`), tint = plan.greys || plan.add.includes(key);
    const moved = to => to.some((channel, i) => channel !== from[i]), to = recolorColor(from, plan.stops, tint);
    if (moved(to)) { next[key] = toHex(to); changed.push(key); }
    else if (!tint && from[3] && moved(recolorColor(from, plan.stops, true))) grey.push(key);
    else if (pull(from)) same++;
  }
  for (const [key, { key: under, light, share }] of lit) {
    const colour = parseColor(under, next);
    next[key] = toHex([...(litColour(colour, parseColor(light, next), share) ?? colour.slice(0, 3)), 255]);
  }
  // A colour given by value has no key to keep it by, so it follows the theme.
  let values = 0;
  const colour = value => { const from = parseColor(value), to = recolorColor(from, plan.stops, plan.greys); if (to.every((channel, i) => channel === from[i])) return value; values++; return toHex(to); };
  const themed = item => { const ops = Array.isArray(item.ops) ? recolorOps(item.ops, colour) : item.ops; return ops === item.ops ? item : { ...item, ops }; };
  const frames = (Array.isArray(recipe.frames) ? recipe.frames : []).map(frame => {
    if (!isObject(frame)) return frame;
    const made = themed(frame), layers = Array.isArray(frame.layers) ? frame.layers.map(layer => (isObject(layer) ? themed(layer) : layer)) : undefined;
    return layers && layers.some((layer, i) => layer !== frame.layers[i]) ? { ...made, layers } : made;
  });
  // What is drawn, with the keys left to it, in the order the source draws them.
  const left = [...drawn.keys()].map(name => [name, [...kept].filter(([, names]) => names.includes(name)).map(([key]) => key).join(' ')]).filter(([, keys]) => keys);
  const asked = request.trim().split(/\s+/)[0];
  const hints = [
    left.length && `Kept as drawn: the colours only ${left.map(([name]) => name).join(', ')} ${left.length === 1 ? 'uses' : 'use'}. "${asked} sprites" recolours what is drawn too, and "${asked} +${left[0][0]}" that one alone.`,
    grey.length && `Left grey: ${grey.join(' ')}. "${asked} greys" tints them too, and "${asked} +${grey[0]}" one alone.`
  ].filter(Boolean);
  const recolored = {
    theme: plan.theme,
    changed: changed.join(' '),
    ...(values && { values }),
    ...(left.length && { kept: Object.fromEntries(left) }),
    ...(grey.length && { grey: grey.join(' ') }),
    ...(hints.length && { hint: hints.join(' ') })
  };
  // Asked for and nothing to show for it: say so, with why and the way on.
  const why = same ? 'Its colours are the theme\'s already.' : hints.length ? undefined : 'It has only the white and black every theme keeps.';
  const unchanged = changed.length || values ? undefined : [`${path}: no colour changed.`, why, ...hints].filter(Boolean).join(' ');
  return { recipe: { ...recipe, palette: next, ...(values && { frames }) }, recolored, ...(unchanged && { warning: unchanged }) };
}
