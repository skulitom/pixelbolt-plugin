// Inspect one compiled animation in the editor. All toggles are local to this dialog.
// Rule previews go through the real renderer. Only an explicit download saves a separate copy.
import { renderProject, previewDepth, depthPixel } from '/core.js';
import { $, download, screenZoom, alignScreen } from '/page.js';

const el = key => $('depth-' + key);
const put = (key, value) => { el(key).textContent = value; };
function node(tag, text, cls) {
  const element = document.createElement(tag);
  element.textContent = text;
  if (cls) element.className = cls;
  return element;
}

export function openLayerReview(recipe, animation, start) {
  const dialog = $('layers-dialog'), canvas = el('image'), loupe = el('loupe');
  const hidden = new Set(), events = new AbortController();
  const listen = (element, name, handler) => element.addEventListener(name, handler, { signal: events.signal });
  const on = (id, name, handler) => listen(el(id), name, handler);
  const review = spec => renderProject(spec, { depth: true, jitter: true });
  const initial = review(recipe);
  el('stabilize').checked = !!recipe.stableMotion;
  el('stabilize').disabled = !!recipe.stableMotion || initial.stills;
  const sequence = initial.animations[animation].frames;
  const keys = new Set(), named = new Set(), ambiguous = new Set();
  for (const [index, f] of initial.frames.entries()) {
    const seen = new Set();
    for (const l of f.depth.layers) {
      if (seen.has(l.name)) ambiguous.add(l.name);
      seen.add(l.name);
      if (recipe.frames[index].layers[l.index].name) named.add(l.name);
    }
  }
  const key = l => ambiguous.has(l.name) ? `${l.name} [${l.index}]` : l.name;
  for (const i of sequence) for (const l of initial.frames[i].depth.layers) keys.add(key(l));
  for (const name of ambiguous) named.delete(name);
  const choices = [...keys];
  function options(id, values, selected, first) {
    el(id).replaceChildren(...(first ? [new Option(first, '')] : []), ...values.map(v => new Option(v,v)));
    if (values.includes(selected)) el(id).value = selected;
  }
  const watch = Object.keys(recipe.depth ?? {}).find(k => recipe.depth[k].requireVisible && keys.has(k));
  const pick = watch ?? keyOfCovered() ?? choices[0] ?? '';
  function keyOfCovered() {
    const layer = initial.frames[sequence[start]].depth.layers.slice().reverse().find(l => l.covered);
    return layer && key(layer);
  }
  options('target', choices, pick, !choices.length && 'Base only');
  el('target').disabled = !choices.length;
  el('time').max = sequence.length;
  canvas.width = recipe.width; canvas.height = recipe.height;
  el('tint').checked = false;
  el('play').disabled = sequence.length === 1 || initial.stills || initial.stillTiles;
  let position = start, timer, solo, pin, current, frames, stats, draft;
  const target = () => el('target').value;
  const jump = index => { stop(); position = (index + sequence.length) % sequence.length; paint(); };
  function stop() { clearTimeout(timer); timer = null; put('play','Play'); }
  function play() {
    put('play','Pause');
    timer = setTimeout(() => {
      if (position === sequence.length - 1 && !initial.animations[animation].loop) { stop(); return; }
      position = (position + 1) % sequence.length;
      paint(); play();
    }, frames[position].duration / Number(el('speed').value));
  }
  function fit() {
    const max = Math.min((el('board').clientWidth - 12) / recipe.width, Math.max(240,innerHeight*.45) / recipe.height, 20);
    const scale = max < 1 ? max : Math.floor(max);
    canvas.style.width = recipe.width * scale + 'px';
    canvas.style.height = recipe.height * scale + 'px';
    alignScreen(el('wrap'), scale, screenZoom(scale, true));
  }
  function choose() {
    stop(); pin = null; solo = undefined; hidden.clear();
    const name = target(), others = choices.filter(k => k !== name), refs = others.filter(k => named.has(k));
    const allowed = recipe.depth?.[name]?.allowCoverBy ?? [];
    const common = new Map();
    for (const i of sequence) {
      const l = initial.frames[i].depth.layers.find(l => key(l) === name);
      for (const b of l?.blockers ?? []) if (!allowed.includes(b.name)) common.set(b.name, (common.get(b.name) ?? 0) + b.pixels);
    }
    const likely = [...common].sort((a,b) => b[1] - a[1])[0]?.[0];
    options('by', [...others, 'frame.pixels'], '', allowed.length ? 'Unexpected only' : 'All layers');
    options('other', refs, likely);
    el('action').value = '';
    el('action').disabled = el('other').disabled = !named.has(name) || !refs.length;
    el('watch').disabled = !named.has(name);
    el('watch').checked = !!recipe.depth?.[name]?.requireVisible;
    preview();
  }
  function preview() {
    stop();
    const name = target(), action = el('action').value, other = el('other').value;
    const rule = { ...recipe.depth?.[name] };
    if (action) rule[action] = [...new Set([...(rule[action] ?? []), other])];
    if (el('watch').checked) rule.requireVisible = true;
    else { delete rule.requireVisible; delete rule.allowCoverBy; }
    const changed = action || !!recipe.depth?.[name]?.requireVisible !== el('watch').checked;
    const depth = changed ? { ...recipe.depth, [name]: rule } : recipe.depth;
    const stable = el('stabilize').checked && !recipe.stableMotion;
    draft = stable || changed ? { ...recipe, ...(changed && { depth }), ...(stable && { stableMotion:true }) } : recipe;
    try {
      const result = draft === recipe ? initial : review(draft);
      frames = sequence.map(i => result.frames[i]);
      el('download').disabled = false;
      put('note', (draft !== recipe ? 'Preview only. Save a copy to keep these settings. ' : 'Click a pixel to see all paint beneath it. ') +
        'Hide and Solo affect only the preview. Counts and the pixel stack describe the full composite.' +
        (rule.allowCoverBy?.length ? ' Allowed overlaps with ' + rule.allowCoverBy.join(', ') + '.' : ''));
      put('code', JSON.stringify({ depth: draft.depth ?? {}, ...(draft.stableMotion && { stableMotion:true }) }, null, 2) + '\n\npixelbolt validate ' + draft.name + '.pixel.json');
      refresh();
    } catch (error) {
      el('download').disabled = true;
      put('note', error.message + ' Showing the last valid preview.');
    }
  }
  function refresh() {
    const filter = el('by').value, allowed = draft.depth?.[target()]?.allowCoverBy ?? [];
    stats = frames.map((f,position) => {
      const l = f.depth.layers.find(l => key(l) === target());
      const blocks = (l?.blockers ?? []).filter(b => filter ?
        filter === (b.order === 255 ? 'frame.pixels' : key(f.depth.layers[b.order-1])) : !allowed.includes(b.name));
      const cover = blocks.reduce((sum,b) => sum + b.pixels, 0), clip = l?.clipped ?? 0;
      const empty = !!target() && (!l || !l.enabled || (!l.visible && !l.covered && !clip && !l.masked));
      const source = initial.frames[sequence[position]].depth;
      const old = source.layers.find(l => key(l) === target());
      const original = old?.blockers.find(b => filter ?
        filter === (b.order === 255 ? 'frame.pixels' : key(source.layers[b.order-1])) : !allowed.includes(b.name));
      const focus = blocks[0]?.at ?? original?.at ?? l?.sample;
      const jitter = l?.jitter ?? 0;
      return { l, blocks, cover, clip, jitter, focus, empty, issue: !!(cover || clip || jitter || empty || l?.masked) };
    });
    el('next-issue').disabled = !stats.some(row => row.issue);
    for (const kind of ['cover','clip','jitter']) {
      const max = Math.max(...stats.map(s => s[kind]), 1);
      el(kind).replaceChildren(...stats.map((s, i) => {
        const bar = node('button',''), mark = node('span','');
        bar.title = `${i+1} · ${frames[i].name} · ${s[kind]} ${kind === 'cover' ? 'covered' : kind === 'clip' ? 'clipped' : 'one-pixel reversals'}`;
        if (kind === 'cover' && (s.empty || s.l?.masked)) {
          bar.className = 'depth-flag'; bar.title += s.empty ? ' · absent or empty' : ' · masked';
        }
        bar.setAttribute('aria-label',bar.title);
        if (s[kind]) { mark.style.height = Math.max(18, s[kind] * 100 / max) + '%'; mark.className = 'hit'; }
        bar.append(mark); bar.onclick = () => jump(i);
        return bar;
      }));
    }
    paint();
  }
  function inspect(f, focus) {
    const { width:w, height:h } = f.depth;
    const [x,y] = pin ?? focus ?? [Math.floor(w/2), Math.floor(h/2)];
    put('xy', `x ${x}  y ${y}`);
    const marker = el('pin');
    marker.style.left = (x+.5)*100/w+'%'; marker.style.top = (y+.5)*100/h+'%';
    const ctx = loupe.getContext('2d');
    ctx.clearRect(0,0,19,15);
    ctx.drawImage(canvas,9-x,7-y);
    ctx.fillStyle = '#fff';
    for (const [u,v] of [[7,7],[11,7],[9,5],[9,9]]) ctx.fillRect(u,v,1,1);
    const hits = depthPixel(f.depth,x,y);
    el('stack').replaceChildren(...hits.map(hit => {
      const row = node('div',''), color = node('i','');
      color.style.background = 'rgb(' + hit.rgba.slice(0,3).join(' ') + ')';
      const state = hit.state === 'translucent' ? Math.round(hit.alpha*100) + '%' : hit.state;
      row.append(color, node('span', (hit.order ? hit.order + ' · ' : '') + hit.name), node('small',state));
      if (hit.protectedBy) row.title = 'Protected by ' + hit.protectedBy;
      return row;
    }));
    if (!hits.length) put('stack','Transparent');
    el('follow').setAttribute('aria-pressed',String(!pin));
  }
  function paint() {
    const f = frames[position], d = f.depth, s = stats[position], l = s.l;
    current = f;
    const rows = [...d.layers].reverse();
    if (d.under.some((c,i) => i%4 === 3 && c)) rows.push({ name:d.base, order:0, enabled:true, base:true });
    if (d.corrections.size) rows.unshift({ name:'frame.pixels', order:'frame.pixels', enabled:true, base:true });
    const id = l => l.base ? '#' + l.order : key(l);
    const suppressed = rows.filter(r => hidden.has(id(r))).map(r => r.order);
    const only = solo == null ? undefined : rows.find(r => id(r) === solo)?.order ?? -1;
    const data = suppressed.length || solo != null || el('tint').checked ?
      previewDepth(d, { hidden: suppressed, solo: only, highlight: el('tint').checked ? l?.order : undefined, blocker: s.blocks.map(b => b.order) }) : f.data;
    canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(data), d.width, d.height),0,0);
    inspect(f,s.focus);
    const list = el('list'), scroll = list.scrollTop;
    list.replaceChildren(...rows.map(r => {
      const row = node('div','', !r.base && key(r) === target() ? 'chosen' : '');
      const visible = node('input',''); visible.type = 'checkbox';
      visible.checked = r.enabled && !hidden.has(id(r)); visible.disabled = !r.enabled || solo != null;
      visible.setAttribute('aria-label','Show ' + r.name);
      visible.onchange = () => { stop(); if (visible.checked) hidden.delete(id(r)); else hidden.add(id(r)); paint(); };
      const title = node('button',r.name);
      title.disabled = !!r.base;
      title.title = r.base ? 'Flattened paint' : `Source layers[${r.index}] · ${r.visible} visible · ${r.covered} covered · ${r.clipped} clipped · ${r.masked} masked`;
      title.onclick = () => { el('target').value = key(r); choose(); };
      const button = node('button',solo === id(r) ? 'Exit' : 'Solo');
      button.disabled = !!r.base || !r.enabled;
      button.setAttribute('aria-label','Solo ' + r.name);
      button.setAttribute('aria-pressed',String(solo === id(r)));
      button.onclick = () => { stop(); solo = solo === id(r) ? undefined : id(r); paint(); };
      row.append(visible, node('small',r.base ? '·' : String(r.order).padStart(2,'0')),title,button);
      return row;
    }));
    list.scrollTop = scroll;
    put('frame',`${position+1} / ${sequence.length}`);
    el('time').value = position + 1;
    for (const kind of ['cover','clip','jitter']) {
      put(kind+'-count',`${s[kind]} now · ${stats.filter(v => v[kind]).length} frames`);
      Array.from(el(kind).children).forEach((b,i) => b.classList.toggle('here', i === position));
    }
    const notes = [f.name];
    if (!choices.length) notes.push('No separate layers. The base holds the frame drawing.');
    else if (s.empty) notes.push(!l ? 'Layer absent' : !l.enabled ? 'Disabled in source' : 'Empty layer');
    if (s.cover) notes.push(...s.blocks.map(b => `${b.name} covers ${b.pixels} px`));
    if (l?.masked) notes.push(`${l.masked} px masked`);
    if (s.clip) notes.push(`${l.localClip} samples clipped before translation, ${l.canvasClip} px after`);
    if (s.jitter) notes.push('One-pixel reversals can be intentional. Step through the neighbouring frames to check.');
    if (notes.length === 1) notes.push('No overlap, clipping or detected reversals');
    put('status',notes.join(' · '));
  }
  on('target','change',choose);
  on('by','change',() => { stop(); pin = null; refresh(); });
  for (const id of ['action','other','watch','stabilize']) on(id,'change',preview);
  on('tint','change',paint);
  on('follow','click',() => { pin = null; paint(); });
  on('image','click',event => {
    stop();
    const box = canvas.getBoundingClientRect();
    pin = [Math.floor((event.clientX-box.left)*canvas.width/box.width),Math.floor((event.clientY-box.top)*canvas.height/box.height)];
    inspect(current);
  });
  on('reset','click',() => { solo = undefined; hidden.clear(); paint(); });
  on('next-issue','click',() => {
    for (let i=1; i<=stats.length; i++) if (stats[(position+i)%stats.length].issue) { jump(position+i); break; }
  });
  on('prev','click',() => jump(position-1));
  on('next','click',() => jump(position+1));
  on('time','input',() => jump(Number(el('time').value)-1));
  on('play','click',() => timer ? stop() : play());
  on('download','click',() => download(JSON.stringify(draft,null,2)+'\n',draft.name+'-depth.pixel.json','application/json'));
  listen(window,'resize',fit);
  listen(document,'visibilitychange',() => { if (document.hidden) stop(); });
  $('layers-close').onclick = () => dialog.close();
  listen(dialog,'close',() => {
    stop(); events.abort();
    for (const id of ['cover','clip','jitter','list','stack']) el(id).replaceChildren();
  });
  dialog.showModal();
  choose(); fit();
}
