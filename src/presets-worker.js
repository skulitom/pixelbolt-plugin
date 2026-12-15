// A pool worker checks or measures a resolved preset and returns the same facts/error as the serial listing.
// 'close' asks an idle worker to end its own thread (see preset-pool.js).
import { parentPort } from 'node:worker_threads';
import { measurePreset } from './presets.js';

parentPort.on('message', message => {
  if (message === 'close') { parentPort.close(); return; }
  const { entry, source, deadline } = message;
  if (Date.now() > deadline) { parentPort.postMessage(null); return; }
  try { parentPort.postMessage({ facts: measurePreset(entry, source, message.indexed) }); }
  catch (error) { parentPort.postMessage({ error: error.message }); }
});
parentPort.postMessage('ready');
