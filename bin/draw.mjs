// Export one clip, draw shapes or run a trusted local script. Never look up a default file.
import { runDrawing } from '../src/draw-script.js';

await runDrawing('node bin/draw.mjs draw.mjs', () => import('../src/draw.js'),
  async () => (await import('../src/help.js')).drawingScripts());
