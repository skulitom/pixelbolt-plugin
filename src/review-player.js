// Shared Studio and offline review. Only the clock changes between normal,
// quarter-speed and manual review. Each take keeps its actual exposure holds.
// The standalone page embeds these functions and positionAt. When native
// pixels cannot fit even at 1 device pixel per cell, allow scrolling.
export function pixelWidth(native, zoom, available, ratio) {
  const pitch = Math.min(Math.round(zoom * ratio), Math.floor(available * ratio / native));
  return native * Math.max(1, pitch) / ratio;
}

export function mountReview(root, review, positionAt) {
  const { width, height, takes, clock } = review;
  root.innerHTML = `<style>
    .pair{font:14px/1.45 system-ui,sans-serif;color:#e9edfa;background:#121522;padding:20px;border-radius:12px}
    .pair h2{font-size:20px;margin:0}.pair p{color:#a7b5cc;margin:4px 0 18px}
    .pair section{display:flex;align-items:center;gap:16px;flex-wrap:wrap}
    .pair figure{flex:1;min-width:0;margin:0;overflow:auto}.pair canvas{width:auto;display:block;max-width:none;height:auto;image-rendering:pixelated;margin:auto}
    .pair figcaption{margin:8px 0;font:13px/1.5 monospace;font-variant-numeric:tabular-nums}
    .pair input[type=range]{width:100%;accent-color:#6cdccc;margin:18px 0}
    .pair button,.pair select{border:1px solid #455265;border-radius:6px;background:#20283a;color:inherit;font:inherit;padding:6px 10px;cursor:pointer}
    .pair button:hover{border-color:#6cdccc}.pair output{margin-left:auto;font:14px monospace;color:#6cdccc}.pair label{white-space:nowrap}
    @media(max-width:560px){.pair figure{flex-basis:100%}.pair{padding:10px}.pair section{gap:6px}}
  </style><div class="pair"><h2>Motion review</h2><p></p><section class="screens"></section>
    <input type="range" min="0" step="1" value="0" aria-label="Elapsed milliseconds">
    <section><button type="button">Previous</button><button type="button">Play</button><button type="button">Next</button>
    <button type="button">Seam</button><select aria-label="Playback speed"><option value="1">1×</option><option value=".5">½×</option><option value=".25">¼×</option></select>
    <select aria-label="Pixel zoom"><option value="1">Native</option><option value="2">2×</option><option value="3">3×</option><option value="4">4×</option><option value="6">6×</option></select>
    <label><input type="checkbox"> Onion skin</label><output id="counter"></output></section></div>`;
  const get = (q) => root.querySelector(q),
    all = (q) => root.querySelectorAll(q);
  get('p').textContent =
    clock === 'phase'
      ? 'Normalized phase · each clip fits one pass of A'
      : 'Elapsed milliseconds · each clip uses its own timing';
  const [prev, play, next, seam] = all('button'),
    [rate, zoom] = all('select'),
    [seek, onion] = all('input');
  const reference = takes[0];
  const end = clock === 'phase' ? reference.duration : Math.max(...takes.map((t) => t.duration));
  const repeat = takes.every((t) => t.loop && (clock === 'phase' || end % t.duration === 0));
  if (!repeat && takes.length > 1) get('p').textContent += ' · stops after one comparison';
  seek.max = end - 1;
  function fit() {
    for (const canvas of all('canvas')) {
      const available = canvas.parentElement.getBoundingClientRect().width;
      canvas.style.width = pixelWidth(width, Number(zoom.value), available, window.devicePixelRatio || 1) + 'px';
    }
  }
  const screens = takes.map((track, k) => {
    const fig = document.createElement('figure'),
      label = document.createElement('figcaption'),
      canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const g = canvas.getContext('2d');
    fig.append(canvas, label);
    get('.screens').append(fig);
    const cells = track.cells.map((data) => {
      if (data instanceof HTMLImageElement) return data;
      const c = document.createElement('canvas');
      c.width = width;
      c.height = height;
      c.getContext('2d').putImageData(new ImageData(data, width, height), 0, 0);
      return c;
    });
    return (t) => {
      const ms = clock === 'phase' ? (t * track.duration) / end : t;
      const i = positionAt(track, ms);
      label.textContent =
        (k ? 'B' : 'A') +
        ' · ' +
        track.name +
        ' / ' +
        track.animation +
        ' · ' +
        (i + 1) +
        ' of ' +
        track.entries.length +
        ' · ' +
        track.entries[i].ms +
        ' ms';
      g.clearRect(0, 0, width, height);
      const draw = (j) => g.drawImage(cells[track.entries[j].cell], 0, 0);
      draw(i);
      if (onion.checked && (i || track.loop)) {
        g.globalAlpha = 0.35;
        draw((i + track.entries.length - 1) % track.entries.length);
        g.globalAlpha = 1;
      }
    };
  });
  let now = 0,
    previous = 0,
    request = 0,
    running = false;
  function show(t) {
    now = Math.min(end - 1, Math.max(0, t));
    seek.value = Math.floor(now);
    get('output').textContent = Math.floor(now) + ' / ' + end + ' ms';
    screens.forEach((draw) => draw(now));
  }
  function pause() {
    running = false;
    play.textContent = 'Play';
    cancelAnimationFrame(request);
  }
  function tick(t) {
    const at = now + Math.max(0, t - previous) * Number(rate.value);
    previous = t;
    if (!repeat && at >= end) {
      show(end - 1);
      pause();
      return;
    }
    show(at % end);
    request = requestAnimationFrame(tick);
  }
  play.onclick = () => {
    if (running) return pause();
    if (!repeat && now >= end - 1) show(0);
    running = true;
    play.textContent = 'Pause';
    previous = performance.now();
    request = requestAnimationFrame(tick);
  };
  function step(d) {
    pause();
    // Step to the next change of either drawing. Resolve on demand so a
    // short loop beside a long hold never expands into millions of entries.
    const changes = takes.map((track) => {
      const ratio = clock === 'phase' ? track.duration / end : 1;
      const t = (d > 0 ? Math.floor(now) : (Math.floor(now) || end) - 1) * ratio;
      const cycle = track.loop ? Math.floor(t / track.duration) * track.duration : 0;
      const i = positionAt(track, t);
      const at = (j) => Math.ceil((cycle + track.entries[j].ms) / ratio);
      if (d > 0) {
        if (i + 1 < track.entries.length) return at(i + 1);
        return track.loop ? Math.ceil((cycle + track.duration) / ratio) : end;
      }
      return at(i);
    });
    const change = d > 0 ? Math.min(...changes) : Math.max(...changes);
    show(change >= end ? 0 : change);
  }
  prev.onclick = () => step(-1);
  next.onclick = () => step(1);
  seam.onclick = () => {
    pause();
    show(reference.entries.at(-1).ms);
  };
  onion.onchange = () => show(now);
  zoom.onchange = fit;
  const observer = new ResizeObserver(fit);
  observer.observe(get('.screens'));
  window.addEventListener('resize', fit);
  fit();
  seek.oninput = () => {
    pause();
    show(Number(seek.value));
  };
  show(0);
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) play.click();
  return () => {
    pause();
    observer.disconnect();
    window.removeEventListener('resize', fit);
  };
}
