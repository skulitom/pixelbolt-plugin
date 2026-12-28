// What stands above a waterline mirrored in the water below it (the `reflect` operation), for a lake, a river, a wet
// street or ice. Browser-compatible and pure: it reads one picture and says which colour each water pixel becomes.
//
// Water is not a mirror. The image leans to the water's own colour, swings from side to side on ripples and breaks into
// dashes that show the water between them; all three grow from the waterline towards the viewer, where the ripples are
// also taller. Every colour is one of the candidates given, so a palette is kept. What must stay true: only craft's
// hashing and trigonometry, and a `phase` that goes from 0 to 1 returns to the same picture, so a loop has no seam.
import { random, sinDeg, nearestColor } from './craft.js';

// The rows of the water as ripples: which one each row is part of. One row tall at the waterline, up to three at the end.
export function rippleRows(h) {
  const rows = new Uint16Array(h);
  for (let j = 0, ripple = 0; j < h; ripple++) for (let tall = 1 + Math.floor(j / h * Math.min(3, 1 + h / 32)); tall > 0 && j < h; tall--) rows[j++] = ripple;
  return rows;
}

// Calls paint(i, j, [r, g, b, a]) for each pixel of a w by h water that shows something, j rows under the waterline.
// `read(i, up)` is the picture `up` rows above the waterline at column i, or null; `reach` is how many of those rows the
// water shows. Where the waterline slants (a hull seen from above) the caller counts both from each column's own row.
export function reflection({ w, h, reach, water, strength, wave, gap, phase, seed, smear, candidates, read, spend }, paint) {
  const ripples = rippleRows(h), mixed = new Map(), row = new Array(w), key = c => (c ? c[0] * 65536 + c[1] * 256 + c[2] : -1);
  const bright = c => c[0] * 3 + c[1] * 6 + c[2];
  // What is bright keeps more of its colour: a lamp's yellow half mixed with blue water is olive.
  const toned = c => {
    let tone = mixed.get(key(c));
    if (!tone) {
      spend(candidates.length);
      const share = strength * (1.25 - bright(c) / 2550);
      mixed.set(key(c), tone = nearestColor([0, 1, 2].map(k => c[k] + (water[k] - c[k]) * share), candidates));
    }
    return tone;
  };
  // On a rough wet ground a light is drawn out up and down: the colours within `smear` rows and a pixel to each side,
  // the bright ones counting most, so a sign with white letters glows in the sign's colour.
  const glow = (i, up) => {
    spend(candidates.length);
    let r = 0, g = 0, b = 0, all = 0;
    for (let k = Math.max(0, up - smear); k <= Math.min(reach - 1, up + smear); k++) for (let across = -1; across <= 1; across++) {
      const c = read(i + across, k);
      if (!c) continue;
      const weight = bright(c) * bright(c) + 1;
      r += c[0] * weight; g += c[1] * weight; b += c[2] * weight; all += weight;
    }
    return all ? nearestColor([r / all, g / all, b / all], candidates) : null;
  };
  for (let top = 0, end; top < h; top = end) {
    const ripple = ripples[top];
    for (end = top + 1; end < h && ripples[end] === ripple;) end++;
    // A ripple shows one row of the picture, so its own rows are alike and it reads as one stroke.
    const near = (top + end) / 2 / h, up = Math.min(reach - 1, Math.floor(near * reach));
    const shift = Math.round(wave * (.2 + .8 * near) * sinDeg(360 * (ripple * .29 + phase)));
    const dash = 4 + Math.floor(near * 8), from = Math.floor(random(seed, ripple, 1) * dash), open = gap * (.2 + 1.6 * near), stir = Math.min(.18, open * .6);
    for (let i = 0; i < w; i++) row[i] = smear ? glow(i + shift, up) : read(i + shift, up);
    // One or two pixels of a colour take the one on their left: a window up there is a crumb down here.
    for (let i = 1, run; i < w; i += run) {
      for (run = 1; i + run < w && key(row[i + run]) === key(row[i]);) run++;
      if (run < 3 && row[i] && row[i - 1]) row.fill(row[i - 1], i, i + run);
    }
    const shows = i => {
      const piece = Math.floor((i + from) / dash);
      return i >= 0 && i < w && row[i] && random(seed, ripple, piece, 2) + stir * sinDeg(360 * (phase + random(seed, ripple, piece, 3))) >= open;
    };
    for (let i = 0; i < w; i++) if (shows(i)) {
      const tone = toned(row[i]), tip = (i > 0 && !shows(i - 1)) || (i < w - 1 && !shows(i + 1));
      // Under a stroke's first row its ends draw in by a pixel, so it is a lens and not a block.
      for (let j = top; j < end; j++) if (j === top || !tip) paint(i, j, tone);
    }
  }
}

// A wet street at night does not mirror: what shines above it comes down as a stack of level dashes, each light its own,
// with dark road between them and nothing of what does not shine. The picture is read as sources, columns side by side
// whose light is alike; each ripple draws a source once, a wide dim dash and a shorter bright one in it, in the colour
// the source has at the height that ripple shows. A dash is level even where the waterline slants (a wall seen at an
// angle), so each hangs from the waterline at its own middle, which paint() is told last.
export function streaks({ w, h, reach, water, strength, wave, gap, phase, seed, smear, candidates, read, spend }, paint) {
  const bright = c => (c[0] * 3 + c[1] * 6 + c[2]) / 2550, size = w * reach, shine = new Float64Array(size), cells = new Array(size);
  let sum = 0, count = 0;
  for (let up = 0; up < reach; up++) for (let i = 0; i < w; i++) { const c = cells[up * w + i] = read(i, up); if (c) { sum += shine[up * w + i] = bright(c); count++; } }
  if (!count) return;
  // What shines is what stands out from the rest of the picture, a colour sooner than a grey as light as it.
  const cut = sum / count + 0.14;
  for (let k = 0; k < size; k++) if (cells[k]) { const c = cells[k], vivid = (Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2])) / 255, over = Math.max(0, shine[k] + 0.15 * vivid - cut); shine[k] = over * over * (.15 + vivid); }
  // The light of some columns between two heights: its colour, and how strong it is a cell.
  const light = (x0, x1, low, high) => {
    let r = 0, g = 0, b = 0, all = 0;
    for (let up = Math.max(0, low); up <= Math.min(reach - 1, high); up++) for (let i = x0; i <= x1; i++) { const at = up * w + i, s = shine[at]; if (s) { const c = cells[at]; r += c[0] * s; g += c[1] * s; b += c[2] * s; all += s; } }
    return all ? { rgb: [r / all, g / all, b / all], all: all / (x1 - x0 + 1) } : null;
  };
  spend(size * 2);
  const columns = Array.from({ length: w }, (_, i) => light(Math.max(0, i - 2), Math.min(w - 1, i + 2), 0, reach - 1)), most = columns.reduce((top, c) => Math.max(top, c?.all ?? 0), 0), sources = [];
  const apart = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
  for (let i = 0; i < w; i++) {
    const c = columns[i], last = sources.at(-1);
    if (!c || c.all < most * 0.05) continue;
    if (last && last.to === i - 1 && i - last.from < 40 && apart(c.rgb, last.rgb) < 5000) { last.to = i; const n = last.to - last.from; last.rgb = last.rgb.map((v, k) => v + (c.rgb[k] - v) / (n + 1)); } else sources.push({ from: i, to: i, rgb: c.rgb });
  }
  // A sliver beside a broader light is part of it.
  for (let k = 0; k < sources.length; k++) {
    const each = sources[k], before = sources[k - 1], after = sources[k + 1];
    if (each.to - each.from >= 3) continue;
    if (before && before.to === each.from - 1) before.to = each.to; else if (after && after.from === each.to + 1) after.from = each.from; else continue;
    sources.splice(k--, 1);
  }
  // Dimmed sooner than mixed: half a cyan sign and half a dark blue road is grey, and light on a road is not.
  const mix = (rgb, share) => { spend(candidates.length); const keep = 1 - Math.min(1, share); return nearestColor([0, 1, 2].map(k => rgb[k] * keep + water[k] * (1 - keep) * .5), candidates); };
  const ripples = rippleRows(h), dashes = [[], []];
  for (let top = 0, end; top < h; top = end) {
    const ripple = ripples[top];
    for (end = top + 1; end < h && ripples[end] === ripple;) end++;
    const near = (top + end) / 2 / h, up = Math.min(reach - 1, Math.floor(near * reach)), open = gap * (.5 + near);
    sources.forEach((each, k) => {
      const chance = n => random(seed, ripple, k, n), swing = n => sinDeg(360 * (phase + chance(n)));
      if (chance(1) + .12 * swing(2) < open) return;
      const wide = each.to - each.from + 1, seen = light(each.from, each.to, up - smear, up + smear), rgb = seen?.rgb ?? each.rgb;
      // Where the source has little light at this height the dash is short and dim.
      const full = seen ? Math.min(1, Math.sqrt(seen.all / (columns[(each.from + each.to) >> 1]?.all || seen.all))) : 0, half = wide / 2 * (.5 + .5 * full);
      const middle = (each.from + each.to) / 2 + (chance(3) - .5) * wide * .35 + wave * near * swing(4);
      dashes[0].push([top, end, middle, half * (.8 + .7 * chance(5)) + 1 + swing(6), mix(rgb, strength + .35)]);
      if (full > .2 && chance(7) > .25) dashes[1].push([top, end, middle + (chance(8) - .5) * half * .4, half * (.3 + .6 * chance(9)), mix(rgb, strength * (1.2 - .6 * full))]);
    });
  }
  for (const layer of dashes) for (const [top, end, middle, half, tone] of layer) for (let j = top; j < end; j++) {
    // Under its first row a dash draws in, so it is a lens and not a block.
    const reachOut = half - (j - top) * 1.5;
    for (let i = Math.max(0, Math.ceil(middle - reachOut)); i <= Math.min(w - 1, Math.floor(middle + reachOut)); i++) paint(i, j, tone, Math.round(middle));
  }
}
