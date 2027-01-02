// Loopback Studio and preview routes. Keep browser modules on the explicit allowlist.
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolveReferences } from './resolve.js';
import { createBundle, createZip } from './export.js';
import { renderProject, MAX_REQUEST_BYTES, PixelError } from './core.js';
import { createSequence } from './sequence.js';
import { prepareScene } from './scene.js';
import { compilePoses } from './authoring.js';
import { compileStack } from './stack.js';
import { compileWaves } from './wave.js';
import { EFFECT_PRESETS } from '../studio/effects-controls.js';
import { POWDER_PRESETS } from '../studio/powder-controls.js';

const routes = new Map([
  ['/', ['../studio/index.html', 'text/html; charset=utf-8']],
  ['/studio.css', ['../studio/studio.css', 'text/css; charset=utf-8']],
  ['/studio.js', ['../studio/studio.js', 'text/javascript; charset=utf-8']],
  ['/core.js', ['./core.js', 'text/javascript; charset=utf-8']],
  ['/temporal.js', ['./temporal.js', 'text/javascript; charset=utf-8']],
  ['/finishes.js', ['./finishes.js', 'text/javascript; charset=utf-8']],
  ['/material-physics.js', ['./material-physics.js', 'text/javascript; charset=utf-8']],
  ['/material-support.js', ['./material-support.js', 'text/javascript; charset=utf-8']],
  ['/material-motion.js', ['./material-motion.js', 'text/javascript; charset=utf-8']],
  ['/materials.js', ['./materials.js', 'text/javascript; charset=utf-8']],
  ['/detail.js', ['./detail.js', 'text/javascript; charset=utf-8']],
  ['/depth.js', ['./depth.js', 'text/javascript; charset=utf-8']],
  ['/layer-review.js', ['../studio/layer-review.js', 'text/javascript; charset=utf-8']],
  ['/atlas.js', ['./atlas.js', 'text/javascript; charset=utf-8']],
  ['/raster.js', ['./raster.js', 'text/javascript; charset=utf-8']],
  ['/recipe.js', ['./recipe.js', 'text/javascript; charset=utf-8']],
  ['/inspect.js', ['./inspect.js', 'text/javascript; charset=utf-8']],
  ['/craft.js', ['./craft.js', 'text/javascript; charset=utf-8']],
  ['/ink.js', ['./ink.js', 'text/javascript; charset=utf-8']],
  ['/reflect.js', ['./reflect.js', 'text/javascript; charset=utf-8']],
  ['/font.js', ['./font.js', 'text/javascript; charset=utf-8']],
  ['/gif.js', ['./gif.js', 'text/javascript; charset=utf-8']],
  ['/draft.js', ['../studio/draft.js', 'text/javascript; charset=utf-8']],
  ['/authoring.js', ['./authoring.js', 'text/javascript; charset=utf-8']],
  ['/stroke.js', ['./stroke.js', 'text/javascript; charset=utf-8']],
  ['/source-fields.js', ['./source-fields.js', 'text/javascript; charset=utf-8']],
  ['/spine.js', ['./spine.js', 'text/javascript; charset=utf-8']],
  ['/trace.js', ['./trace.js', 'text/javascript; charset=utf-8']],
  ['/contact-track.js', ['./contact-track.js', 'text/javascript; charset=utf-8']],
  ['/trail-view.js', ['./trail-view.js', 'text/javascript; charset=utf-8']],
  ['/frame-rate.js', ['./frame-rate.js', 'text/javascript; charset=utf-8']],
  ['/review-player.js', ['./review-player.js', 'text/javascript; charset=utf-8']],
  ['/pose-geometry.js', ['./pose-geometry.js', 'text/javascript; charset=utf-8']],
  ['/motions.js', ['./motions.js', 'text/javascript; charset=utf-8']],
  ['/cutout-review.js', ['./cutout-review.js', 'text/javascript; charset=utf-8']],
  ['/cutout-track.js', ['./cutout-track.js', 'text/javascript; charset=utf-8']],
  ['/motion.js', ['./motion.js', 'text/javascript; charset=utf-8']],
  ['/autotile.js', ['./autotile.js', 'text/javascript; charset=utf-8']],
  ['/terrain.js', ['./terrain.js', 'text/javascript; charset=utf-8']],
  ['/slopes.js', ['./slopes.js', 'text/javascript; charset=utf-8']],
  ['/scene.js', ['./scene.js', 'text/javascript; charset=utf-8']],
  ['/scene-player.js', ['../studio/scene-player.js', 'text/javascript; charset=utf-8']],
  ['/scene.css', ['../studio/scene.css', 'text/css; charset=utf-8']],
  ['/scene.html', ['../studio/scene.html', 'text/html; charset=utf-8']],
  ['/fluid.html', ['../studio/fluid.html', 'text/html; charset=utf-8']],
  ['/fluid.css', ['../studio/fluid.css', 'text/css; charset=utf-8']],
  ['/fluid-lab.js', ['../studio/fluid-lab.js', 'text/javascript; charset=utf-8']],
  ['/fluid-controls.js', ['../studio/fluid-controls.js', 'text/javascript; charset=utf-8']],
  ['/fluid.js', ['./fluid.js', 'text/javascript; charset=utf-8']],
  ['/fluid-grid.js', ['./fluid-grid.js', 'text/javascript; charset=utf-8']],
  ['/fluid-source.js', ['./fluid-source.js', 'text/javascript; charset=utf-8']],
  ['/fluid-bodies.js', ['./fluid-bodies.js', 'text/javascript; charset=utf-8']],
  ['/fluid-render.js', ['./fluid-render.js', 'text/javascript; charset=utf-8']],
  ['/fluid-solvers.js', ['./fluid-solvers.js', 'text/javascript; charset=utf-8']],
  ['/fluid-heat.js', ['./fluid-heat.js', 'text/javascript; charset=utf-8']],
  ['/electric.js', ['./electric.js', 'text/javascript; charset=utf-8']],
  ['/light.js', ['./light.js', 'text/javascript; charset=utf-8']],
  ['/bodies.js', ['./bodies.js', 'text/javascript; charset=utf-8']],
  ['/constraints.js', ['./constraints.js', 'text/javascript; charset=utf-8']],
  ['/cloth.js', ['./cloth.js', 'text/javascript; charset=utf-8']],
  ['/territory.js', ['./territory.js', 'text/javascript; charset=utf-8']],
  ['/stack-paths.js', ['./stack-paths.js', 'text/javascript; charset=utf-8']],
  ['/stack-facets.js', ['./stack-facets.js', 'text/javascript; charset=utf-8']],
  ['/headings.js', ['./headings.js', 'text/javascript; charset=utf-8']],
  ['/stack.js', ['./stack.js', 'text/javascript; charset=utf-8']],
  ['/stack-editor.js', ['../studio/stack-editor.js', 'text/javascript; charset=utf-8']],
  ['/wave.js', ['./wave.js', 'text/javascript; charset=utf-8']],
  ['/page.js', ['../studio/page.js', 'text/javascript; charset=utf-8']],
  ['/effects.html', ['../studio/effects.html', 'text/html; charset=utf-8']],
  ['/effects-lab.js', ['../studio/effects-lab.js', 'text/javascript; charset=utf-8']],
  ['/effects-controls.js', ['../studio/effects-controls.js', 'text/javascript; charset=utf-8']],
  ['/fx.js', ['./fx.js', 'text/javascript; charset=utf-8']],
  ['/shapes.js', ['./shapes.js', 'text/javascript; charset=utf-8']],
  ['/powder.html', ['../studio/powder.html', 'text/html; charset=utf-8']],
  ['/powder.css', ['../studio/powder.css', 'text/css; charset=utf-8']],
  ['/powder-lab.js', ['../studio/powder-lab.js', 'text/javascript; charset=utf-8']],
  ['/powder-controls.js', ['../studio/powder-controls.js', 'text/javascript; charset=utf-8']],
  ['/powder.js', ['./powder.js', 'text/javascript; charset=utf-8']],
  // The powder lab runs these sources live in the browser.
  ...POWDER_PRESETS.map(({ file }) => [`/examples/${file}.powder.json`, [`../examples/${file}.powder.json`, 'application/json']]),
  // The effects lab compiles these sources in the browser.
  ...EFFECT_PRESETS.map(({ file }) => [`/examples/${file}.fx.json`, [`../examples/${file}.fx.json`, 'application/json']]),
  ...['copper-rally', 'lodekeeper-faceted'].map(name => [`/examples/${name}.stack.json`, [`../examples/${name}.stack.json`, 'application/json']]),
  ...['interference', 'portal'].map(name => [`/examples/${name}.wave.json`, [`../examples/${name}.wave.json`, 'application/json']]),
  ['/schema.json', ['../schema.json', 'application/json']],
  ...['forest-spirit', 'ember', 'coin', 'shrine', 'caption', 'swing', 'effects'].map(name => [`/examples/${name}.json`, [`../examples/${name}.json`, 'application/json']]),
  // The fluid lab compiles these sources in the browser.
  ...['campfire', 'explosion', 'smoke-puff', 'steam-vent', 'magic-swirl', 'torch', 'wall-torch', 'chimney-smoke', 'fireball-explosion', 'cannon-smoke', 'campfire-stones', 'splash', 'waterfall', 'drip', 'potion', 'honey', 'slime', 'roof-snow', 'dam-break', 'dust-wave', 'slime-burst', 'honey-drop', 'aquarium', 'honey-dipper', 'glug', 'jacobs-ladder', 'lightning', 'plasma-globe', 'ice-melt', 'pond-freeze', 'boiling-pot', 'frost-window', 'dry-ice', 'lightning-pond', 'hourglass', 'sand-gate', 'sand-plough', 'crate-splash', 'sand-slide', 'water-wheel', 'hot-stone', 'plank-tip'].map(name => [`/examples/${name}.fluid.json`, [`../examples/${name}.fluid.json`, 'application/json']])
]);
// Every path the studio answers with GET, for checks that walk the whole allowlist.
export const STUDIO_PATHS = [...routes.keys(), '/scene.json', '/scene-source.json', '/project.json', '/shared-palette.json'];
export const STUDIO_PORT = 4747;
// The ports from 1024 up that browsers refuse to open (the Fetch standard's bad ports).
export const REFUSED_PORTS = new Set([1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080]);
// The most the studio sends back as one ZIP of frames; longer or larger clips belong on the command line.
const SEQUENCE_ZIP_BYTES = 512 * 1048576;
// The program and arguments that hand an address to the system's default browser, without a shell to quote for.
export function browserCommand(url, platform = process.platform, env = process.env) {
  if (platform === 'win32') return [path.win32.join(env.SystemRoot ?? 'C:\\Windows', 'System32', 'rundll32.exe'), ['url.dll,FileProtocolHandler', url]];
  return [platform === 'darwin' ? 'open' : 'xdg-open', [url]];
}
// Resolves to false when no opener could be started; the caller then asks the user to open the address.
export function openBrowser(url) {
  return new Promise(resolve => {
    const [command, args] = browserCommand(url), child = spawn(command, args, { detached: true, stdio: 'ignore', windowsHide: true });
    child.once('error', () => resolve(false)); child.once('spawn', () => { child.unref(); resolve(true); });
  });
}
// `fallback` takes any free port when `port` is in use, so a second studio still starts. The studio's unsaved-draft
// recovery lives in browser storage, which browsers keep per address: a draft is only found again on the same port.
// `project` has its file references resolved and `source` is the document as written. The scene page saves a scene's
// light settings into its source; the studio's editor shows a recipe's source, which Save JSON writes, so a palette
// that links a shared file keeps `{ "$ref": … }`. The page draws that recipe with `sharedPalette`, the one file it links
// as read here (`{ $ref, palette, ramps }`).
export async function startStudio({ port = STUDIO_PORT, fallback = false, project, source = project, sharedPalette = null, quiet = false } = {}) {
  const format = project?.format, scene = format === 'pixelforge-scene';
  if (project !== undefined) {
    if (scene) prepareScene(project);
    else renderProject(format === 'pixelforge-stack' ? compileStack(project).recipe : format === 'pixelforge-poses' ? compilePoses(project).recipe : format === 'pixelforge-wave' ? compileWaves(project).recipe : project);
  }
  const server = http.createServer(async (req, res) => {
    const address = server.address();
    if (!address) { res.destroy(); return; }
    const hosts = [`127.0.0.1:${address.port}`, `localhost:${address.port}`];
    const reply = (status, type, body) => { res.writeHead(status, { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'" }); res.end(body); };
    if (!hosts.includes(req.headers.host) || (req.headers.origin && !hosts.some(h => req.headers.origin === `http://${h}`))) { reply(403, 'text/plain', 'Only same-origin local requests are accepted.'); return; }
    try {
      const url = new URL(req.url, `http://${req.headers.host}`);
      if (req.method === 'POST' && (url.pathname === '/api/export' || url.pathname === '/api/sequence')) {
        if (!req.headers['content-type']?.startsWith('application/json')) { reply(415, 'text/plain', 'Send application/json'); return; }
        let size = 0; const chunks = [];
        for await (const data of req) {
          size += data.length;
          if (size > MAX_REQUEST_BYTES) { reply(413, 'text/plain', `Project exceeds ${MAX_REQUEST_BYTES} bytes`); return; }
          chunks.push(data);
        }
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (url.pathname === '/api/export') {
          const bundle = await createBundle(body, { plain: req.headers['x-pixelbolt-plain'] === 'true' });
          res.setHeader('Content-Disposition', `attachment; filename="${bundle.project.name}.zip"`);
          reply(200, 'application/zip', createZip(bundle.files)); return;
        }
        // Frames for a video editor, built exactly as `pixelbolt sequence` builds them, sent back as one ZIP.
        if (body === null || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => key !== 'project' && key !== 'sequence')) throw new PixelError('request', 'expected { "project": recipe, "sequence": options }');
        const { info, files } = createSequence(renderProject(body.project), body.sequence ?? {}), total = [...files.values()].reduce((sum, bytes) => sum + bytes.length, 0);
        if (total > SEQUENCE_ZIP_BYTES) { reply(413, 'application/json', JSON.stringify({ error: `These frames come to ${Math.ceil(total / 1048576)} MB, more than the studio sends at once (${SEQUENCE_ZIP_BYTES / 1048576} MB). Use pixelbolt sequence, which writes them to a folder.` })); return; }
        res.setHeader('Content-Disposition', `attachment; filename="${info.name}-frames.zip"`);
        res.setHeader('X-PixelForge-Sequence', JSON.stringify({ frames: info.frames, width: info.width, height: info.height, fps: info.fps.label, notes: info.notes.length }));
        reply(200, 'application/zip', createZip(new Map([...files].map(([name, bytes]) => [`${info.name}/${name}`, bytes])))); return;
      }
      if (req.method !== 'GET') { reply(405, 'text/plain', 'Method not allowed'); return; }
      if (scene && url.pathname === '/') { reply(200, 'text/html; charset=utf-8', await readFile(new URL('../studio/scene.html', import.meta.url))); return; }
      // The scene page draws the scene with its files resolved (/scene.json) and saves its light settings into the scene
      // as written (/scene-source.json), so a saved scene keeps the file references it had. Without a scene of its own the
      // page shows the lit forest spirit. Both are only read.
      if (url.pathname === '/scene.json' || url.pathname === '/scene-source.json') {
        const drawn = url.pathname === '/scene.json';
        let body = drawn ? project : source;
        if (!scene) {
          const file = fileURLToPath(new URL('../examples/forest-spirit-lit.scene.json', import.meta.url)), written = JSON.parse(await readFile(file, 'utf8'));
          body = drawn ? (await resolveReferences(written, { baseDir: path.dirname(file) })).document : written;
        }
        // An exported scene's folder has only its resolved scene.json; this header tells the page that a source is here too.
        if (drawn) res.setHeader('X-Pixelbolt-Scene-Source', 'scene-source.json');
        reply(200, 'application/json', JSON.stringify(body)); return;
      }
      // The recipe as written, and the shared palette file it links (null for none). Both are only read, and the page
      // asks for no other file: a recipe that links another is not drawn.
      if (url.pathname === '/project.json') { reply(200, 'application/json', JSON.stringify(source ?? null)); return; }
      if (url.pathname === '/shared-palette.json') { reply(200, 'application/json', JSON.stringify(sharedPalette)); return; }
      if (!routes.has(url.pathname)) { reply(404, 'text/plain', 'Not found'); return; }
      const [file, type] = routes.get(url.pathname);
      reply(200, type, await readFile(new URL(file, import.meta.url)));
    } catch (error) { reply(400, 'application/json', JSON.stringify({ error: error.message })); }
  });
  const listen = number => new Promise((resolve, reject) => { server.once('error', reject); server.listen(number, '127.0.0.1', () => { server.off('error', reject); resolve(); }); });
  // Any free port, but not one a browser (and fetch) refuses to open: the system hands those out too where its range
  // of free ports starts low, as on Windows with WSL or Hyper-V (from 1024), and it hands them out in order, so the
  // next try is the next port.
  const anyPort = async () => {
    for (let tries = 0; ; tries++) {
      await listen(0);
      if (!REFUSED_PORTS.has(server.address().port)) return;
      await new Promise(resolve => server.close(resolve));
      if (tries === 8) throw new Error('The available ports were all reserved by browsers. Choose an unused port with --port, for example --port 4748.');
    }
  };
  await (port === 0 ? anyPort() : listen(port).catch(error => { if (!fallback || error.code !== 'EADDRINUSE') throw error; return anyPort(); }));
  // One write, so anything reading the output sees the whole message at once.
  if (!quiet) console.log(`Pixelbolt studio: http://127.0.0.1:${server.address().port}\n${port && server.address().port !== port ? `Port ${port} is in use, so this studio has another address. A draft kept at the usual address is not shown here.\n` : ''}Press Ctrl+C to stop.`);
  return server;
}
