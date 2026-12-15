// Run the Studio editor and its previews. Recover unsaved text from this browser and keep each tab’s draft separate.
import { renderProject, buildAtlas, displayPixels, hasDrawing, portableName, parseColor, reviewPixels, onionPixels, partColors, animationPosition, animationNeighbors, inlineSharedPalette, MAX_REQUEST_BYTES } from '/core.js';
import { normalProject, relight } from '/materials.js';
import { animationGIF } from '/gif.js';
import { createDraftStore, claimTab, openTabs } from '/draft.js';
import { compilePoses } from '/authoring.js';
import { compileStack, prepareStack } from '/stack.js';
import { stackEditor } from '/stack-editor.js';
import { compileWaves } from '/wave.js';
import { inspectMotion } from '/motion.js';
import { positionAt } from '/trail-view.js';
import { openLayerReview } from '/layer-review.js';
import { mountReview } from '/review-player.js';
import { $, toast, download, playButton, screenZoom, alignScreen } from '/page.js';

const source = $('source'), canvas = $('canvas'), context = canvas.getContext('2d');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
let project, spec, atlas, frameImages = [], selected = 0, playing = !reducedMotion, mode = 'animation';
let position = 0;
let poseMetadata = null, motionReview = null;
// The Parts view: the recipe rendered again with what drew each pixel, only once Parts is picked, and its colours for
// the current animation, as pixelbolt inspect --view parts --animation gives them.
let ownedProject = null, partsView = null;
let mapped, normalSheet, light = [-.8,-.65];
// The editor holds the recipe as written, and Save JSON writes it, so a palette that links a shared file keeps its
// `$ref`. Only the drawing puts the file's colours in. The page reads no file: `pixelbolt preview` sends the one file
// the recipe it opened links, and a recipe that names another file, or any file when there is none, is not drawn.
let sharedPalette = null;
const isLinked = value => value?.palette !== null && typeof value?.palette === 'object' && Object.hasOwn(value.palette, '$ref');
function withSharedPalette(value) {
  if (!isLinked(value)) return value;
  const where = `${value.format === 'pixelforge-stack' ? 'stack' : value.format === 'pixelforge-poses' ? 'poses' : value.format === 'pixelforge-wave' ? 'wave' : 'project'}.palette.$ref`, reference = JSON.stringify(value.palette.$ref);
  if (!sharedPalette) throw new Error(`${where}: the studio reads a shared palette file only for the recipe pixelbolt preview opened, so it cannot draw ${reference}. Open this recipe with pixelbolt preview <file>, or put its colours in the palette.`);
  if (sharedPalette.$ref !== value.palette.$ref) throw new Error(`${where}: the studio has only ${JSON.stringify(sharedPalette.$ref)}, the palette file of the recipe pixelbolt preview opened, so it cannot draw ${reference}. Open this recipe with pixelbolt preview <file>.`);
  return inlineSharedPalette(value, sharedPalette);
}
const stackTools = stackEditor(index => document.querySelectorAll('.frame')[index]?.click(), resumeStackBake);
let stackOpen = false, pendingStack = null;
const compileSource = value => { const drawn = withSharedPalette(value); return drawn?.format === 'pixelforge-stack' ? compileStack(drawn) : drawn?.format === 'pixelforge-poses' ? compilePoses(drawn) : drawn?.format === 'pixelforge-wave' ? compileWaves(drawn) : { recipe: drawn, metadata: null }; };
let elapsed = 0, lastTime = 0, zoom = 12, dirty = false, valid = false, compileTimer, loadVersion = 0;
// Whether an Export assets request is on its way: the one thing the button's packing label and its being off while it
// packs are drawn from. Otherwise the button is on exactly when the recipe is valid. Whatever compiles meanwhile
// (typing, a sample, GIF, Frames) calls showExport, so it can neither turn the button on nor lose its label mid-export.
let exporting = false;
const exportLabel = [...$('export').childNodes];
// What GIF, Frames and Motion say when the frames play: stills replace it with why each is off.
const buttonTitles = Object.fromEntries(['gif', 'frames', 'motion-view'].map(id => [id, $(id).title]));
function showExport() {
  const button = $('export');
  button.disabled = exporting || !valid;
  button.replaceChildren(...(exporting ? ['Packing assets…'] : exportLabel));
}
// Zoom is a whole number, or "fit": the whole picture in the artboard, at the largest whole number that fits or, for a
// picture larger than the artboard, scaled down smoothly so a dither reads as the tone it makes rather than as noise.
// A picture larger than 256 px a side, a still or an animation frame (320 × 180, 640 × 360: up to 1024 a side), opens
// fitted; the zoom chosen for sprites comes back when a sprite is shown again.
const ZOOMS = [1, 2, 3, 4, 6, 8, 12, 16, 24, 32];
let spriteZoom = zoom, shownScale = 1;
const SPRITE_SIDE = 256;
const isLarge = p => p.width > SPRITE_SIDE || p.height > SPRITE_SIDE;
// The zoom as the GIF and frame exports take it: a whole number, at most `max`; a view fitted below 1× exports at 1×.
const exportScale = max => Math.min(max, zoom === 'fit' ? Math.max(1, Math.floor(shownScale)) : zoom);
// The largest scale whose frames pixelbolt sequence can make without a size: at most 4096 a side and 16,777,216 pixels.
// A 256 px sprite keeps 16 and a 640 × 360 frame stops at 6, so the Frames dialog's "current zoom" never asks for more.
// A copy of sequence.js SEQUENCE_SIDE and SEQUENCE_CANVAS_PIXELS (placeSprite's canvas limits): the studio cannot load that
// module, which encodes PNGs with node:zlib, so whoever changes one changes the other (test/interfaces.test.js holds them equal).
const SEQUENCE_SIDE = 4096, SEQUENCE_CANVAS_PIXELS = 16777216;
function sequenceScale(width, height) {
  let scale = 256;
  while (scale > 1 && (width * scale > SEQUENCE_SIDE || height * scale > SEQUENCE_SIDE || width * scale * height * scale > SEQUENCE_CANVAS_PIXELS)) scale--;
  return scale;
}
function fitZoom(next, isStack) {
  const wasLarge = stackOpen || Boolean(project && isLarge(project)), large = isStack || isLarge(next);
  if (large === wasLarge) return;
  if (large) { spriteZoom = zoom; zoom = 'fit'; } else zoom = spriteZoom;
  $('zoom').value = String(zoom);
}
// The recipe text last sent to Save JSON. The page cannot tell whether the browser kept that file or the save was
// cancelled, so it stays `dirty`: the draft is kept and leaving or replacing the recipe still asks.
let sent = null;
// An unsaved recipe is kept as a draft in this browser, under this tab's own id, which is known once the tab has
// claimed it (`drafts` is null until then). `offer` is a draft found at start-up that the user has not yet restored or
// discarded: this tab's own from before a reload, whose place new edits do not take until the user chooses, or one a
// closed tab left. `offers` are the closed tabs' drafts still to show after it.
const browserStorage = name => { try { return globalThis[name]; } catch { return null; } };
const locks = navigator.locks ?? null, claimed = claimTab(browserStorage('sessionStorage'), locks);
// Start-up reads the claim later and reports a failed one then; until it does, a failure is not an unhandled one.
claimed.catch(() => {});
let drafts = null, offer = null, offers = [], draftTimer, draftWarned = false;
const ownOffer = () => offer !== null && offer.id === drafts.id;
// Each example's frame count is added from its render when the list is built, so a changed example can't leave it stale.
const examples = [{ file: 'forest-spirit', title: 'Forest spirit', type: 'Character' }, { file: 'ember', title: 'Campfire', type: 'Effect' }, { file: 'coin', title: 'Golden coin', type: 'Collectible' }, { file: 'shrine', title: 'Moonlit shrine', type: 'Dither, rewrite, rim light' }, { file: 'caption', title: 'Caption', type: 'Text, for video' }, { file: 'swing', title: 'Sword swing', type: 'Rotated, tweened poses' }, { file: 'effects', title: 'Particle effects', type: 'Compiled fx' }, { file: 'interference.wave', title: 'Interference', type: 'Paired ripples' }, { file: 'portal.wave', title: 'Portal', type: 'Moving waves, steady rim' }, { file:'copper-rally.stack', title:'Copper Rally', type:'Paintable sprite stack' }, { file:'lodekeeper-faceted.stack', title:'Lodekeeper', type:'Glass and moving attachments' }];
const title = name => name.replace(/[-_]/g, ' ').replace(/^./, c => c.toUpperCase());
function imageCanvas(data, width, height) {
  const c = document.createElement('canvas'); c.width = width; c.height = height;
  c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0); return c;
}
function thumbnail(c) {
  const image = document.createElement('img'); image.src = c.toDataURL('image/png'); image.alt = ''; return image;
}
const playState = () => playButton(playing);
function reviewMotion() {
  if (motionReview) return motionReview;
  const speed = $('motion-speed').value, ground = $('motion-ground').value;
  const isCutout = poseMetadata?.animations?.[$('animation').value]?.cutout;
  if (isCutout) ownedProject ??= renderProject(spec, { owners: true });
  motionReview = inspectMotion(isCutout ? ownedProject : project, { animation: $('animation').value, metadata: poseMetadata, scale: 1,
    ...(speed !== '' && { speed: Number(speed) }), ...(ground !== '' && { ground: Number(ground) }) }, spec);
  const cutout = motionReview.motion.cutout;
  if (cutout) {
    const slide = Math.max(...cutout.slide.map(foot => foot.pixels));
    $('motion-summary').textContent = [`Foot slide ${slide} px`, `${cutout.separated.length} frames with separated pixels`, `${cutout.clipped.length} clipped frames`, ...cutout.fixes].join(' · ');
    return motionReview;
  }
  const names = { slide: 'Foot slide', ground: 'Ground contact', poseSpread: 'Pose changes', loopSeam: 'Loop join', armSwing: 'Arm swing', contactLegs: 'Knees at contact', kneeLift: 'Knee lift' };
  const report = motionReview.motion, details = {
    slide: `${Math.max(0, ...report.slide.map(p => p.pixels ?? 0))} px`,
    ground: `${Math.max(0, ...report.groundErrors.map(p => Math.abs(p.pixels)))} px from ground`,
    poseSpread: `${Math.round(Math.min(1, ...report.poseSpread.map(p => p.share)) * 100)}% minimum`,
    loopSeam: `${report.loopSeam.maximum}° maximum`,
    armSwing: `${report.gait.arms.degreesFromOpposite}° from opposite`,
    contactLegs: `${report.gait.contact.largest?.degrees}° more bent than at rest`,
    kneeLift: `${report.gait.lift.largest?.degrees}° from rest`
  };
  $('motion-summary').textContent = Object.entries(report.checks).map(([key, pass]) => `${names[key] ?? key}: ${pass === null ? 'unavailable' : `${pass ? 'pass' : 'check'} (${details[key]})`}`).join(' · ');
  return motionReview;
}
function reviewParts() {
  ownedProject ??= renderProject(spec, { owners: true });
  if (partsView) return partsView;
  const name = $('animation').value, animation = ownedProject.animations[name];
  partsView = partColors(ownedProject, [...new Set(animation.frames)]);
  $('parts-list').replaceChildren(...partsView.legend.map(part => {
    const item = document.createElement('li'), swatch = document.createElement('span');
    swatch.className = 'swatch'; swatch.style.background = `rgb(${part.color.slice(0, 3).join(' ')})`;
    item.title = `${part.pixels} pixels in ${title(name)}`; item.append(swatch, part.name);
    return item;
  }));
  $('parts-call').textContent = `pixelbolt inspect ${savedName()} --view parts --animation ${name}
pixel_inspect { "revision": "…", "view": "parts", "animation": ${JSON.stringify(name)} }`;
  return partsView;
}
// The scale "fit" shows: the largest whole number that fits the artboard, or below 1× when even 1× does not fit.
function fittedScale(width, height) {
  const board = $('artboard'), whole = Math.max(1 / 64, Math.min((board.clientWidth - 72) / width, (board.clientHeight - 72) / height));
  return whole >= 1 ? Math.floor(whole) : whole;
}
function render() {
  if (!project) return;
  const isSheet = mode === 'sheet', isMotion = mode === 'motion';
  let review;
  try { if (isMotion) review = reviewMotion(); }
  catch (error) { $('motion-summary').textContent = error.message; return; }
  const motionSheet = review?.nativeSheet ?? review?.sheet;
  const width = isMotion ? motionSheet.width : isSheet ? atlas.width : project.width, height = isMotion ? motionSheet.height : isSheet ? atlas.height : project.height;
  const animation = project.animations[$('animation').value], view = $('review-view').value;
  // Parts colours one frame at a time, onion skin or not; the sheet and the motion review stay in colour.
  // Scrubbing during a paint bake gives that heading priority too.
  if (pendingStack && !isSheet && !pendingStack.shown.has(selected)) {
    const single = pendingStack.model.recipe(selected), fresh = renderProject(single).frames[0];
    spec.frames[selected] = single.frames[0];
    project.frames[selected] = fresh;
    frameImages[selected] = imageCanvas(fresh.data, width, height);
    pendingStack.shown.add(selected);
    ownedProject = null; partsView = null; mapped = normalSheet = null;
  }
  const parts = view === 'parts' && !isSheet && !isMotion;
  $('parts-legend').hidden = !parts;
  let pixels = parts ? reviewParts().pixels.get(selected) ?? project.frames[selected].data : isMotion ? motionSheet.data : isSheet ? atlas.data : $('onion').getAttribute('aria-pressed') === 'true' ? onionPixels(project, animation, position) : project.frames[selected].data;
  const materialView = view === 'normals' || view === 'relight';
  if (materialView && !isMotion) {
    mapped ??= normalProject(renderProject(spec, { normals:true }));
    const normals = isSheet ? (normalSheet ??= buildAtlas(mapped).data) : mapped.frames[selected].data;
    pixels = view === 'normals' ? normals : relight(isSheet ? atlas.data : project.frames[selected].data, normals, ...light);
  }
  const fit = Math.max(1, Math.floor(($('artboard').clientWidth - 48) / width));
  const requested = zoom === 'fit' ? fittedScale(width, height) : isSheet || isMotion ? Math.min(zoom, fit) : zoom;
  const displayScale = screenZoom(requested, zoom === 'fit');
  const device = Math.round(displayScale * (window.devicePixelRatio || 1));
  const pitch = requested > 1 && hasDrawing(pixels) && view === 'color' && $('grid').getAttribute('aria-pressed') !== 'true'
    ? Math.max(1, Math.min(device, 16, Math.floor(Math.sqrt(16777216 / (width * height))))) : 1;
  const image = pitch > 1 ? displayPixels(pixels, width, height, pitch)
    : new Uint8ClampedArray(view === 'parts' || materialView ? pixels : reviewPixels(pixels, view));
  canvas.width = width * pitch; canvas.height = height * pitch;
  canvas.dataset.pitch = pitch;
  context.imageSmoothingEnabled = false;
  context.setTransform(pitch, 0, 0, pitch, 0, 0);
  context.putImageData(new ImageData(image, canvas.width, canvas.height), 0, 0);
  if (!isSheet && !isMotion && poseMetadata && $('contacts').getAttribute('aria-pressed') === 'true') {
    const pose = poseMetadata.poses[project.frames[selected].name], ground = $('motion-ground').value;
    context.fillStyle = '#506473';
    if (ground !== '') context.fillRect(0, Number(ground) + 1, width, 1);
    context.fillStyle = '#ffce53';
    for (const marker of pose.markers) if (pose.contacts?.includes(marker.name)) context.fillRect(marker.at[0] - 1, marker.at[1] + 1, 3, 1);
  }
  // The native-size preview shows a sprite at 1× beside the zoomed view. A large picture, a still or a big animation
  // frame, would not fit the playback bar: zoom 1 shows it at 1×.
  const native = $('native-canvas');
  native.parentElement.hidden = isLarge(project) || project.height > 38; // 59 px bar minus padding and border.
  if (!native.parentElement.hidden) { native.width = project.width; native.height = project.height; native.getContext('2d').drawImage(frameImages[selected], 0, 0); }
  shownScale = requested;
  canvas.style.width = `${width * requested}px`; canvas.style.height = `${height * requested}px`;
  canvas.classList.toggle('smooth', requested < 1 && !stackOpen);
  alignScreen($('canvas-wrap'), requested, displayScale);
  if (stackOpen) stackTools.heading(selected, !isSheet && !isMotion ? context : null);
  const board = $('artboard');
  board.classList.toggle('pannable', board.scrollWidth > board.clientWidth || board.scrollHeight > board.clientHeight);
  $('canvas-wrap').style.setProperty('--pixel-size', `${requested}px`);
  $('canvas-wrap').classList.toggle('grid', $('grid').getAttribute('aria-pressed') === 'true' && displayScale >= 1);
  $('frame-counter').textContent = `${String(position + 1).padStart(2, '0')} / ${String(animation.frames.length).padStart(2, '0')}`;
  const neighbors = animationNeighbors(animation, position);
  $('onion').title = `Previous (pink): ${neighbors.previous === null ? 'none' : project.frames[animation.frames[neighbors.previous]].name}; next (cyan): ${neighbors.next === null ? 'none' : project.frames[animation.frames[neighbors.next]].name}`;
  $('canvas').setAttribute('aria-label', isMotion ? `${project.name} motion review` : isSheet ? `${project.name} sprite sheet` : `${project.name}, frame ${project.frames[selected].name}`);
  document.querySelectorAll('.frame').forEach((button, i) => { button.classList.toggle('active', i === position); button.setAttribute('aria-pressed', String(i === position)); });
}
function animationChanged() {
  elapsed = 0;
  motionReview = null; partsView = null;
  $('motion-speed').value = poseMetadata?.animations[$('animation').value]?.speed ?? '';
  const animation = project.animations[$('animation').value];
  position = 0;
  selected = animation.frames[0];
  $('frame-count').textContent = `${animation.frames.length} playback entries · ${project.frames.length} source ${poseMetadata ? 'poses' : 'frames'}`;
  $('timeline').replaceChildren(...animation.frames.map((index, sequencePosition) => {
    const frame = project.frames[index];
    const button = document.createElement('button'); button.className = 'frame'; button.title = `${frame.name} · ${frame.duration}ms`; button.setAttribute('aria-label', `Select position ${sequencePosition + 1}: ${frame.name}`);
    const block = document.createElement('div'); block.className = 'frame-image';
    const number = document.createElement('span'); number.className = 'number'; number.textContent = String(sequencePosition + 1).padStart(2, '0');
    const image = thumbnail(frameImages[index]); image.classList.toggle('smooth', isLarge(project) && !stackOpen);
    block.append(image, number);
    const caption = document.createElement('small');
    const label = document.createElement('span'); label.textContent = frame.name;
    const time = document.createElement('span'); time.textContent = `${frame.duration}ms`; caption.append(label, time);
    button.append(block, caption);
    button.addEventListener('click', () => {
      selected = index; position = sequencePosition; playing = false;
      elapsed = animation.frames.slice(0, position).reduce((sum, i) => sum + project.frames[i].duration, 0);
      playState(); setMode('animation'); render();
    });
    return button;
  }));
  $('timing').textContent = `${(animation.duration / 1000).toFixed(2)}s ${animation.loop ? 'loop' : 'once'}`;
  render();
}
function compile() {
  clearTimeout(compileTimer);
  try {
    const nextSpec = JSON.parse(source.value.replace(/^\uFEFF/, ''));
    const isStack = nextSpec.format === 'pixelforge-stack';
    const resolved = isStack ? withSharedPalette(nextSpec) : null;
    const model = isStack ? pendingStack?.model ?? prepareStack(resolved) : null;
    pendingStack = null;
    const compiled = model ? { recipe: model.recipe() } : compileSource(nextSpec);
    const nextProject = renderProject(compiled.recipe), nextAtlas = buildAtlas(nextProject);
    const keepHeading = isStack && stackOpen && !playing ? project?.frames[selected]?.name : null;
    fitZoom(nextProject, isStack);
    stackOpen = isStack;
    stackTools.update(isStack ? nextSpec : null, model, resolved?.palette);
    spec = compiled.recipe; poseMetadata = compiled.metadata?.format === 'pixelforge-pose-metadata' ? compiled.metadata : null; project = nextProject; atlas = nextAtlas;
    motionReview = null; ownedProject = null; partsView = null; mapped = normalSheet = null;
    // Individual stills and tiles keep their timeline for manual stepping.
    const stills = project.stills === true || project.stillTiles === true, reviewable = Boolean(poseMetadata) && !stills;
    $('play').disabled = stills;
    if (stills) { playing = false; playState(); }
    const kind = project.stillTiles ? 'tiles with no named animation' : 'stills ("animations": {})';
    $('animation').hidden = stills; $('animation-label').hidden = stills;
    for (const [id, what] of [['gif', 'make a GIF of'], ['frames', 'export as frames'], ['motion-view', 'review for motion']]) {
      $(id).title = stills ? `The frames are ${kind}, so there is no animation to ${what}.` : buttonTitles[id];
      if (id !== 'motion-view') $(id).disabled = stills;
    }
    $('motion-view').disabled = !reviewable; $('contacts').disabled = !poseMetadata;
    $('motion-tools').hidden = !poseMetadata;
    const markers = [...new Set(project.frames.flatMap(f => Object.keys(f.points ?? {})))];
    $('trail-tools').hidden = stills || !markers.length;
    $('trail-names').textContent = markers.join(', ');
    $('motion-ground').value = poseMetadata?.rig?.ground ?? '';
    if (!reviewable && mode === 'motion') mode = 'animation';
    frameImages = project.frames.map(f => imageCanvas(f.data, project.width, project.height));
    $('project-name').textContent = title(project.name);
    $('dimensions').textContent = `${project.width} × ${project.height} px`;
    $('source-filename').textContent = sourceFilename(project.name, nextSpec.format);
    const oldAnimation = $('animation').value;
    $('animation').replaceChildren(...Object.keys(project.animations).map(key => { const option = document.createElement('option'); option.value = key; option.textContent = title(key); return option; }));
    if (project.animations[oldAnimation]) $('animation').value = oldAnimation;
    // A linked palette names its file here; the swatches show its colours, which the editor only links.
    const linked = isLinked(nextSpec) ? nextSpec.palette.$ref : null;
    $('color-count').textContent = `${Object.keys(project.palette).length} colors${linked ? ` · ${linked.split(/[\\/]/).pop()}` : ''}`;
    $('color-count').title = linked ? `The palette links ${linked}, drawn with that file as pixelbolt preview read it; entries in the recipe win.` : '';
    $('palette').replaceChildren(...Object.entries(project.palette).map(([key, value]) => {
      const button = document.createElement('button'); button.className = 'swatch'; button.style.background = value;
      button.title = `${key}: ${value}`; button.setAttribute('aria-label', `Color ${key}: ${value}`);
      const [r, g, b] = parseColor(value); button.style.color = r * .299 + g * .587 + b * .114 > 150 ? '#263b42' : '#fff';
      button.textContent = key.length === 1 ? key : '';
      button.addEventListener('click', () => { $('color-info').textContent = `${key}  ${value}`; });
      return button;
    }));
    $('error').hidden = true;
    const warnings = [...(compiled.warnings ?? []), ...project.warnings];
    $('compile-status').textContent = warnings.length ? warnings.join(' ') : '● All pixels accounted for';
    $('layers-open').textContent = nextProject.visibility?.length ? `Layers · ${nextProject.visibility.length} warnings` : 'Layers';
    $('layers-open').classList.toggle('has-issues', Boolean(nextProject.visibility?.length));
    valid = true; showExport(); animationChanged(); setMode(mode);
    if (keepHeading) {
      const index=nextProject.frames.findIndex(f=>f.name===keepHeading);
      if(index>=0) document.querySelectorAll('.frame')[index]?.click();
    }
    source.dispatchEvent(new CustomEvent('pixelbolt:rendered'));
  } catch (error) {
    compileError(error);
  }
}
function compileError(error) {
  pendingStack = null; stackTools.reset();
  valid = false; $('error').textContent = error.message; $('error').hidden = false;
  $('compile-status').textContent = 'Fix the recipe to update the preview'; showExport();
}
// Yield between headings. A new edit supersedes queued work. A held pointer resumes the
// same job on release or cancel, without rebuilding the drawing canvas under the brush.
function resumeStackBake() {
  const job = pendingStack;
  if (!job || job.scheduled || stackTools.busy) return;
  job.scheduled = true;
  const step = deadline => {
    job.scheduled = false;
    if (pendingStack !== job || stackTools.busy) return;
    try {
      const count = job.model.count;
      do { job.model.frame(job.index++); }
      while (job.index < count && deadline && deadline.timeRemaining() > 8);
      if (job.index === count) compile(); else resumeStackBake();
    } catch (error) { compileError(error); }
  };
  if (window.requestIdleCallback) window.requestIdleCallback(step, { timeout: 200 });
  else setTimeout(step, 16);
}
// Keeps the edited recipe as this tab's draft. When it cannot, the user is told once: the browser refused it, or
// start-up ended without a draft store (while the studio starts there is none yet, and nothing can be typed).
function keepDraft() {
  clearTimeout(draftTimer);
  if (!dirty || source.readOnly || (drafts && ownOffer())) return;
  // Leaving the tab can flush the editor before its queued preview has read the new name.
  let filename = $('source-filename').textContent;
  if (!valid) {
    try {
      const current = JSON.parse(source.value.replace(/^\uFEFF/, ''));
      filename = sourceFilename(portableName(current.name, 'project.name'), current.format);
    } catch { /* A broken edit keeps its previous usable filename and its complete text. */ }
  }
  if (drafts?.save(source.value, filename) || draftWarned) return;
  draftWarned = true;
  toast(drafts ? 'This browser is not keeping drafts (storage is off or full). Use Save JSON.' : 'The studio did not finish starting, so it is not keeping drafts. Use Save JSON.');
}
// The recipe on screen was replaced on purpose, so this tab's draft is no longer needed. Other tabs' drafts are never
// touched here.
function settle() { dirty = false; sent = null; clearTimeout(draftTimer); if (drafts && !ownOffer()) drafts.clear(); }
// Whether the recipe on screen may be replaced: always when it has no edits; otherwise the user is asked.
const mayReplace = (question = 'Replace your edited recipe? Save JSON first if you want to keep it.') => !dirty
  || confirm(source.value === sent ? 'Replace this recipe? Save JSON sent it to your browser; if that save was cancelled, choose Cancel and save again.' : question);
// Shows the next draft to offer, or hides the offer when there is none.
function offerDraft(next) {
  offer = next ?? null; $('draft').hidden = !offer;
  if (!offer) return;
  const when = new Date(offer.savedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }), more = offers.length;
  $('draft-text').textContent = ownOffer()
    ? `A draft of ${offer.name}, last edited ${when}, is kept in this browser. Until you choose, new edits are not kept as a draft.`
    : `A draft of ${offer.name} from another tab, last edited ${when}, is kept in this browser.${more ? ` ${more} more from other tabs ${more === 1 ? 'is' : 'are'} offered after it.` : ''}`;
}
// Startup may show its default while a file is being read. Only a newer user choice supersedes that file.
let activeExample, openSelection = 0;
function selectExample(file) {
  activeExample = file;
  document.querySelectorAll('.example').forEach(button => button.classList.toggle('active', button.dataset.file === file));
}
function setSource(value, exampleFile) {
  pendingStack = null; stackTools.reset(); loadVersion++;
  source.value = JSON.stringify(value, null, 2); settle();
  selectExample(exampleFile);
  compile(); playState();
}
async function loadExample(example, initial = false) {
  if (!mayReplace()) return;
  const selection = initial ? openSelection : ++openSelection;
  const version = ++loadVersion, asked = source.value;
  try {
    const response = await fetch(`/examples/${example.file}.json`);
    if (!response.ok) throw new Error(`Could not load example: HTTP ${response.status}`);
    const value = await response.json();
    // The answer above was for the recipe as it was then: what was typed while the example loaded is asked about too.
    if (selection === openSelection && version === loadVersion && (source.value === asked || mayReplace())) setSource(value, example.file);
  } catch (error) { if (selection === openSelection && version === loadVersion) toast(error.message); }
}
function setMode(next) {
  mode = next;
  for (const [id, value] of [['animation-view', 'animation'], ['sheet-view', 'sheet'], ['motion-view', 'motion']]) { $(id).classList.toggle('active', value === mode); $(id).setAttribute('aria-pressed', String(value === mode)); }
  $('motion-summary').hidden = mode !== 'motion';
  $('artboard-caption').textContent = mode === 'motion' ? 'Movement at left · poses at right · limb arcs below them · yellow marks planted feet' : mode === 'sheet' ? 'Export layout · transparent padding' : 'Transparent background';
  render();
}
source.addEventListener('input', event => {
  dirty = true; valid = false; showExport();
  clearTimeout(compileTimer); clearTimeout(draftTimer); draftTimer = setTimeout(keepDraft, 400);
  pendingStack = null;
  if (!event.detail?.stack) { compileTimer = setTimeout(compile, 20); return; }
  pendingStack = { model: event.detail.stack, index: 0, shown: new Set(), scheduled: false };
  playing = false; playState();
  $('compile-status').textContent = 'Updating headings…';
  try { setMode('animation'); resumeStackBake(); } catch (error) { compileError(error); }
});
// Tab indents, as in any code editor, but must not trap the keyboard: Shift+Tab always moves back, and Escape lets
// the next Tab move on.
let leavingEditor = false;
source.addEventListener('keydown', event => {
  // While the studio starts the editor is read-only, and Tab moves on as it does from any other control.
  if (source.readOnly) return;
  if (event.key === 'Escape') { leavingEditor = true; return; }
  if (event.key === 'Tab' && !event.shiftKey && !leavingEditor) { event.preventDefault(); const start = source.selectionStart; source.setRangeText('  ', start, source.selectionEnd, 'end'); source.dispatchEvent(new Event('input')); }
  if (!['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) leavingEditor = false;
});
source.addEventListener('blur', () => { leavingEditor = false; });
$('play').addEventListener('click', () => { if (!project) return; playing = !playing; if (playing) { if (elapsed >= project.animations[$('animation').value].duration) elapsed = 0; setMode('animation'); } playState(); });
$('animation').addEventListener('change', animationChanged);
$('zoom').addEventListener('change', () => zoomTo($('zoom').value === 'fit' ? 'fit' : Number($('zoom').value)));
// Zooming keeps the picture point under the pointer (or the artboard's centre) where it was.
function zoomTo(next, clientX, clientY) {
  if (!project) return;
  const board = $('artboard'), box = board.getBoundingClientRect();
  clientX ??= box.left + box.width / 2; clientY ??= box.top + box.height / 2;
  const before = canvas.getBoundingClientRect(), u = (clientX - before.left) / before.width, v = (clientY - before.top) / before.height;
  zoom = next; $('zoom').value = String(zoom); render();
  const after = canvas.getBoundingClientRect();
  board.scrollLeft += after.left + u * after.width - clientX; board.scrollTop += after.top + v * after.height - clientY;
}
// One step along the zoom list from the scale on screen; zooming out below 1× goes to fit when that is smaller.
// Steps stop where the enlarged picture would pass 32,768 px, which browsers draw unreliably.
function zoomStep(direction, clientX, clientY) {
  if (!project) return;
  const s = shownScale, width = canvas.width / canvas.dataset.pitch, height = canvas.height / canvas.dataset.pitch, fits = z => width * z <= 32768 && height * z <= 32768;
  let next = direction > 0 ? ZOOMS.find(z => z > s + 1e-9 && fits(z)) : [...ZOOMS].reverse().find(z => z < s - 1e-9);
  if (next === undefined && direction < 0 && fittedScale(width, height) < s - 1e-9) next = 'fit';
  if (next !== undefined) zoomTo(next, clientX, clientY);
}
$('zoom-in').addEventListener('click', () => zoomStep(1));
$('zoom-out').addEventListener('click', () => zoomStep(-1));
{
  const board = $('artboard');
  // The wheel zooms at the pointer; sideways scrolling (Shift, or a trackpad swipe) still pans. Small trackpad
  // deltas add up to one step, so a swipe does not race through every zoom.
  let wheel = 0, wheelAt = 0;
  board.addEventListener('wheel', event => {
    if (!project || event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
    event.preventDefault();
    if (event.timeStamp - wheelAt > 250) wheel = 0;
    wheelAt = event.timeStamp; wheel += event.deltaY * (event.deltaMode === 1 ? 33 : event.deltaMode === 2 ? 400 : 1);
    if (Math.abs(wheel) < (event.ctrlKey ? 12 : 50)) return;
    const direction = wheel < 0 ? 1 : -1; wheel = 0;
    zoomStep(direction, event.clientX, event.clientY);
  }, { passive: false });
  // Dragging pans a picture larger than the artboard (touch scrolls natively); the scrollbars keep working.
  let drag = null;
  board.addEventListener('pointerdown', event => {
    const box = board.getBoundingClientRect();
    if (event.pointerType === 'touch' || (event.button !== 0 && event.button !== 1) || !board.classList.contains('pannable')) return;
    if (event.clientX - box.left - board.clientLeft >= board.clientWidth || event.clientY - box.top - board.clientTop >= board.clientHeight) return;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, left: board.scrollLeft, top: board.scrollTop };
    board.setPointerCapture(event.pointerId); board.classList.add('panning'); event.preventDefault();
  });
  board.addEventListener('pointermove', event => {
    if (drag?.id !== event.pointerId) return;
    board.scrollLeft = drag.left - (event.clientX - drag.x); board.scrollTop = drag.top - (event.clientY - drag.y);
  });
  const release = event => { if (drag?.id === event.pointerId) { drag = null; board.classList.remove('panning'); } };
  board.addEventListener('pointerup', release); board.addEventListener('pointercancel', release);
  board.addEventListener('dblclick', () => zoomTo('fit'));
}
// Full screen shows the preview alone: it fills the window, fitted again when the zoom is fit, and the browser's own
// full screen hides its bars too where the browser allows it (an embedded browser may not; the window view still works).
const stage = document.querySelector('.artboard-section');
function setExpanded(on) {
  stage.classList.toggle('expanded', on); document.body.classList.toggle('stage-open', on);
  $('fullscreen').setAttribute('aria-pressed', String(on)); $('fullscreen').title = on ? 'Leave full screen (F or Esc)' : 'Full screen (F)';
  render();
}
function toggleFullscreen() {
  if (stage.classList.contains('expanded')) { setExpanded(false); if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); return; }
  setExpanded(true);
  if (document.fullscreenEnabled && !document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {});
}
$('fullscreen').addEventListener('click', toggleFullscreen);
// Esc in the browser's full screen leaves it; leave the window view with it.
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && stage.classList.contains('expanded')) setExpanded(false); else render(); });
let stopReview, comparisonRequest = 0;
async function compareMotion() {
  const request = ++comparisonRequest, file = $('trail-file').files[0];
  try {
    const track = JSON.parse($('trail-options').value);
    if (!Array.isArray(track?.chain)) throw Error('Give chain as a list of point names.');
    if (file && file.size > MAX_REQUEST_BYTES) throw Error('Reference exceeds the 16 MiB input limit.');
    const raw = file && JSON.parse((await file.text()).replace(/^\uFEFF/, ''));
    if (request !== comparisonRequest) return;
    const reference = raw?.format === 'pixelforge-poses' ? compilePoses(raw).recipe : raw;
    const result = inspectMotion(project, {animation: $('animation').value, track, scale:1}, spec, reference);
    const { sheet, motion } = result, image = $('trail-image');
    image.width = sheet.width; image.height = sheet.height;
    image.getContext('2d').putImageData(new ImageData(sheet.data,sheet.width,sheet.height),0,0);
    $('trail-report').textContent = JSON.stringify(motion,null,2);
    $('trail-message').textContent = motion.traces.map(t => t.name+' ΔY '+(t.y?.range ?? 'gap')+' px'+
      (t.fromPreviousY ? ' ('+t.fromPreviousY.min+' to '+t.fromPreviousY.max+' from preceding point)' : '')).join(' · ');
    stopReview?.(); stopReview = mountReview($('trail-review'),result.playback,positionAt);
  } catch(error) {
    if (request !== comparisonRequest) return;
    stopReview?.(); $('trail-review').replaceChildren();
    $('trail-image').width = 0; $('trail-report').textContent = '';
    $('trail-message').textContent = error.message;
  }
}
$('layers-open').onclick = () => {
  if (!valid || pendingStack) compile();
  if (!valid) return;
  playing = false; playState();
  try { openLayerReview(spec, $('animation').value, position); }
  catch (error) { toast(error.message); }
};
$('trail-open').onclick = () => {
  const clip = project.animations[$('animation').value];
  const names = [...new Set(clip.frames.flatMap(i => Object.keys(project.frames[i].points ?? {})))];
  $('trail-options').value = JSON.stringify({ chain: names.slice(0,16) });
  $('trail-dialog').showModal(); compareMotion();
};
$('trail-run').onclick = $('trail-file').onchange = compareMotion;
$('trail-clear').onclick = () => { $('trail-file').value = ''; compareMotion(); };
$('trail-close').onclick = () => $('trail-dialog').close();
$('trail-dialog').onclose = () => { comparisonRequest++; stopReview?.(); $('trail-review').replaceChildren(); $('trail-file').value = ''; };
// + and − zoom, 0 fits and F toggles full screen, except while typing in a field or with a dialog open; Esc leaves
// full screen.
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && stage.classList.contains('expanded') && !document.querySelector('dialog[open]')) { toggleFullscreen(); return; }
  if (event.ctrlKey || event.metaKey || event.altKey || event.target.closest?.('input, textarea, select, [contenteditable]') || document.querySelector('dialog[open]')) return;
  const action = { '+': () => zoomStep(1), '=': () => zoomStep(1), '-': () => zoomStep(-1), '_': () => zoomStep(-1), '0': () => zoomTo('fit'), f: toggleFullscreen, F: toggleFullscreen }[event.key];
  if (action) { event.preventDefault(); action(); }
});
$('review-view').addEventListener('change', render);
canvas.addEventListener('pointermove', event => {
  if ($('review-view').value !== 'relight' || event.buttons || mode === 'motion') return;
  const box = canvas.getBoundingClientRect();
  light = [(event.clientX-box.left)*2/box.width-1, (event.clientY-box.top)*2/box.height-1];
  render();
});
for (const id of ['grid', 'onion', 'contacts']) $(id).addEventListener('click', () => { $(id).setAttribute('aria-pressed', String($(id).getAttribute('aria-pressed') !== 'true')); render(); });
$('animation-view').addEventListener('click', () => setMode('animation'));
$('sheet-view').addEventListener('click', () => setMode('sheet'));
$('motion-view').addEventListener('click', () => setMode('motion'));
for (const id of ['motion-speed', 'motion-ground']) $(id).addEventListener('change', () => { motionReview = null; render(); });
$('guide-toggle').addEventListener('click', () => $('guide').showModal());
$('guide-close').addEventListener('click', () => $('guide').close());
$('open').addEventListener('click', () => $('file').click());
$('file').addEventListener('change', async () => {
  const file = $('file').files[0]; if (!file) return;
  const selection = ++openSelection;
  try {
    if (file.size > MAX_REQUEST_BYTES) throw new Error(`Choose a project no larger than ${MAX_REQUEST_BYTES / (1024 * 1024)} MiB.`);
    const text = await file.text();
    if (selection !== openSelection) return;
    const value = JSON.parse(text.replace(/^\uFEFF/, '')); renderProject(compileSource(value).recipe);
    if (!mayReplace()) return;
    setSource(value); toast(`Opened ${file.name}`);
  } catch (error) {
    if (selection === openSelection) toast(`Could not open ${file.name}: ${error.message.replace(/\.$/, '')}. Fix the file and open it again.`);
  } finally { if ($('file').files[0] === file) $('file').value = ''; }
});
$('new').addEventListener('click', () => {
  if (!mayReplace()) return;
  openSelection++;
  setSource({ version: 1, name: 'new-sprite', width: 16, height: 16, palette: { g: '#72b58d' }, frames: [{ name: 'idle', duration: 150, ops: [] }] });
  source.focus();
});
function sourceFilename(name, format, plainSuffix = '') {
  const suffix = format === 'pixelforge-poses' ? '.poses' : format === 'pixelforge-wave' ? '.wave' : format === 'pixelforge-stack' ? '.stack' : plainSuffix;
  return `${name}${suffix}.json`;
}
// The file Save JSON gives the editor's text, and the one the Frames dialog's command reads: a pose or wave source keeps
// its format word, as the name above the editor, the CLI and examples/ give it.
function savedName() {
  let format;
  try { format = JSON.parse(source.value.replace(/^﻿/, ''))?.format; } catch { /* Broken drafts can still be saved. */ }
  return sourceFilename(project?.name ?? 'sprite', format, '.pixel');
}
// The browser may ask where to save, and the page never learns whether the file was kept, so nothing is settled here:
// the draft stays until the user edits again (the draft then follows) or confirms replacing or leaving the recipe.
$('save').addEventListener('click', () => {
  const filename = savedName();
  download(source.value, filename, 'application/json'); sent = source.value;
  toast(`Sent ${filename} to your browser to save.${dirty ? ' Until you load another recipe, its draft is kept here too.' : ''}`); keepDraft();
});
$('gif').addEventListener('click', () => {
  compile(); if (!valid) { toast('Fix the recipe to export a GIF.'); return; }
  try {
    const gif = animationGIF(project, $('animation').value, { scale: exportScale(16) });
    download(gif.data, `${project.name}-${gif.animation}.gif`, 'image/gif');
    toast(`GIF saved: ${gif.width} × ${gif.height} px.${gif.partialAlpha ? ` ${gif.partialAlpha} partly transparent pixels became fully transparent or opaque; the gif command can blend them onto a background.` : ''}`);
  } catch (error) { toast(error.message); }
});
// Frames for a video editor: the server builds them exactly as `pixelbolt sequence` does. The dialog also shows that
// call, and the MCP one, because agents are who usually make these.
const framesSettings = () => ({ fps: $('frames-fps').value, animation: $('animation').value, ...($('frames-size').value ? { size: $('frames-size').value } : { scale: Math.min(exportScale(256), sequenceScale(project.width, project.height)) }) });
function showFramesCall() {
  const settings = framesSettings(), sizing = settings.size ? `--size ${settings.size}` : `--scale ${settings.scale}`;
  $('frames-call').textContent = `pixelbolt sequence ${savedName()} --fps ${settings.fps} ${sizing} --animation ${settings.animation} --out frames\n\npixel_render { "revision": "…", "sequence": ${JSON.stringify(settings)} }`;
}
$('frames').addEventListener('click', () => { compile(); if (!valid) { toast('Fix the recipe to export frames.'); return; } showFramesCall(); $('frames-dialog').showModal(); });
for (const id of ['frames-fps', 'frames-size']) $(id).addEventListener('change', showFramesCall);
$('frames-close').addEventListener('click', () => $('frames-dialog').close());
$('frames-export').addEventListener('click', async () => {
  // Nothing else writes this button, so its own off state is the whole of "frames are being made": a second request
  // cannot start, and no compile turns it back on. The ZIP is named for the recipe and animation that were sent.
  const button = $('frames-export'), filename = `${project.name}-${$('animation').value}-frames.zip`; button.disabled = true; button.textContent = 'Making frames…';
  try {
    const response = await fetch('/api/sequence', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ project: spec, sequence: framesSettings() }) });
    if (!response.ok) { const body = await response.text(); try { throw new Error(JSON.parse(body).error); } catch (error) { if (error instanceof SyntaxError) throw new Error(body); throw error; } }
    const summary = JSON.parse(response.headers.get('X-PixelForge-Sequence') ?? '{}');
    download(await response.blob(), filename);
    $('frames-dialog').close();
    toast(`Frames saved: ${summary.frames} PNGs, ${summary.width} × ${summary.height}, ${summary.fps} fps.${summary.notes ? ' The README in the ZIP explains how the timing was fitted.' : ''}`);
  } catch (error) { toast(error.message); }
  finally { button.disabled = false; button.textContent = 'Export frames'; }
});
$('draft-restore').addEventListener('click', () => {
  if (!mayReplace('Replace your edited recipe with the draft? Save JSON first if you want to keep it.')) return;
  pendingStack = null; stackTools.reset(); loadVersion++; openSelection++; source.value = offer.text; dirty = true;
  // A closed tab's draft becomes this tab's: it is kept under this tab's id before the closed tab's copy goes.
  if (!ownOffer() && drafts.save(offer.text, offer.name)) drafts.forget(offer.id);
  // Other closed tabs' drafts stay kept and are offered on the next visit.
  offers = []; offerDraft(null);
  selectExample(null);
  compile(); playState(); toast('Draft restored. Save JSON to keep it.');
});
$('draft-discard').addEventListener('click', () => {
  if (ownOffer()) drafts.clear(); else drafts.forget(offer.id);
  offerDraft(offers.shift()); keepDraft();
});
$('export').addEventListener('click', async () => {
  if (exporting) return;
  compile(); if (!valid) return;
  // The recipe and its name as they are now: the ZIP is named for what it holds, whatever is loaded while it is packed.
  const packed = JSON.stringify(spec), filename = `${project.name}.zip`;
  exporting = true; showExport();
  try {
    const response = await fetch('/api/export', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Pixelbolt-Plain': String(!$('normals').checked) }, body: packed });
    if (!response.ok) { const body = await response.text(); try { throw new Error(JSON.parse(body).error); } catch (error) { if (error instanceof SyntaxError) throw new Error(body); throw error; } }
    download(await response.blob(), filename); toast('Your sprite bundle is ready');
  } catch (error) { toast(error.message); }
  finally { exporting = false; showExport(); }
});
addEventListener('resize', render);
addEventListener('beforeunload', event => { if (dirty) { event.preventDefault(); event.returnValue = ''; } });
addEventListener('pagehide', keepDraft);
document.addEventListener('visibilitychange', () => { lastTime = 0; if (document.hidden) keepDraft(); });
function tick(time) {
  const delta = lastTime ? time - lastTime : 0; lastTime = time;
  if (project && playing && mode === 'animation' && !document.hidden) {
    const a = project.animations[$('animation').value]; elapsed += delta * Number($('speed').value);
    const nextPosition = animationPosition(project, a, elapsed), next = a.frames[nextPosition];
    if (!a.loop && elapsed >= a.duration) { playing = false; playState(); }
    if (position !== nextPosition) { selected = next; position = nextPosition; render(); }
  }
  requestAnimationFrame(tick);
}
// Start-up. Until it has put its recipe in the editor, the editor is read-only (index.html starts it so, marked busy),
// so nothing can be typed that start-up would then replace unasked, or that no draft store is there yet to keep. Each
// part runs whatever became of the one before, so a failure costs only its own part, and whatever fails, start-up ends
// with the editor open and the frames playing; the first failure is shown, and keepDraft says so if no store came up.
async function boot() {
  const asked = loadVersion;
  let failure = null;
  const part = async run => { try { return await run(); } catch (error) { failure ??= error; return null; } };
  // The recipe as written, and the palette file it links, before any draft is offered: a restored draft that links
  // the file is drawn with it.
  const initial = await part(async () => {
    const [recipe, linked] = await Promise.all([fetch('/project.json'), fetch('/shared-palette.json')].map(async response => (await response).json()));
    sharedPalette = linked; return recipe;
  });
  // This tab's own draft comes first (a reload); then those of tabs that are closed now, newest first. Drafts of
  // tabs that are still open stay theirs.
  await part(async () => {
    const id = await claimed, open = await openTabs(locks);
    drafts = createDraftStore(browserStorage('localStorage'), { id });
    const own = drafts.load();
    offers = [...(own ? [{ ...own, id }] : []), ...drafts.others(open)];
    offerDraft(offers.shift());
  });
  // A sample, a file or a blank canvas chosen while the studio started is what was asked for last, so it stays.
  await part(async () => { if (loadVersion !== asked) return; if (initial) setSource(initial); else await loadExample(examples[0], true); });
  source.readOnly = false; source.removeAttribute('aria-busy'); source.removeAttribute('placeholder');
  if (failure) { $('error').textContent = `The studio did not finish starting (${failure.message}). Reload the page to try again.`; $('error').hidden = false; }
  playState(); requestAnimationFrame(tick);
  // The first usable frame and its draft are ready before the gallery starts compiling other projects.
  const startupFailure = failure;
  for (const example of examples) await part(async () => {
    const response = await fetch(`/examples/${example.file}.json`); const value = await response.json(), preview = renderProject(compileSource(value.format === 'pixelforge-stack' ? { ...value, headings:[value.headings?.[0] ?? 0] } : value).recipe);
    const button = document.createElement('button'); button.className = 'example'; button.dataset.file = example.file;
    const label = document.createElement('span'), strong = document.createElement('strong'), small = document.createElement('small');
    const count = value.format === 'pixelforge-stack' ? value.headings?.length ?? 16 : preview.frames.length;
    strong.textContent = example.title; small.textContent = `${example.type} · ${count} frame${count === 1 ? '' : 's'}`; label.append(strong, small);
    button.classList.toggle('active', activeExample === example.file);
    button.append(thumbnail(imageCanvas(preview.frames[0].data, preview.width, preview.height)), label);
    button.addEventListener('click', () => loadExample(example)); $('examples').append(button);
  });
  $('example-count').textContent = String($('examples').children.length).padStart(2, '0');
  if (failure && !startupFailure) toast(`A project thumbnail could not be loaded (${failure.message}).`);
}
boot();
