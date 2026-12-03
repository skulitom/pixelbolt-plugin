// Shared Studio controls and downloads. The labs expose source actions after loading, and playback and exports after rendering.
import { fail, isObject } from '/core.js';

export const $ = id => document.getElementById(id);

let toastTimer;
export function toast(message) { $('toast').textContent = message; $('toast').hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('toast').hidden = true; }, 4000); }

export function download(data, filename, type) {
  const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type }));
  const link = document.createElement('a'); link.href = url; link.download = filename; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// Lab settings need a named effect before they can read a source. Leave a working preset intact on a bad file.
export function firstLabEffect(source, file) {
  const name = isObject(source?.effects) ? Object.keys(source.effects)[0] : null;
  if (!name || !isObject(source.effects[name])) fail(`${file}.effects`, 'expected a named effect object. Correct the preset and open it again');
  return name;
}

// Preset controls start disabled in the HTML. A failed request may still leave a usable previous preset.
export function labControls(hasSource, hasRender) {
  for (const el of document.querySelectorAll('[data-lab-source], #sliders input')) el.disabled = !hasSource;
  for (const el of document.querySelectorAll('[data-lab-render]')) el.disabled = !hasRender;
}

export function labError(error, hasSource, hasRender) {
  $('error').textContent = error.message; $('error').hidden = false;
  if (!hasRender) {
    $('frame').textContent = '—';
    $('status').textContent = hasSource ? 'Adjust the settings or choose a preset to try again.' : 'Choose a preset to try again.';
  }
  labControls(hasSource, hasRender);
}

// The play button shows what a press does next, and says it for a screen reader.
export function playButton(playing, what = 'animation') { $('play').textContent = playing ? 'Ⅱ' : '▶'; $('play').setAttribute('aria-label', `${playing ? 'Pause' : 'Play'} ${what}`); }
