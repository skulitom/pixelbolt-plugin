// A child process supervises one memory-limited tool thread. The protocol lives in its parent.
// Report worker errors over IPC and let an idle thread close its own port before the child exits.
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';

if (isMainThread) {
  // If the actual server disappears, this private child and any nested tool threads must exit too.
  const parentGone = () => process.exit(0);
  process.once('disconnect', parentGone);
  process.once('message', ({ directory, root, version, memoryLimit }) => {
    const thread = new Worker(new URL(import.meta.url), { workerData: { directory, root, version }, resourceLimits: { maxOldGenerationSizeMb: memoryLimit } });
    thread.on('message', reply => { if (process.connected) process.send(reply); });
    thread.on('error', cause => { if (process.connected) process.send({ error: { code: cause.code, message: cause.message } }); });
    thread.once('exit', code => {
      process.exitCode = code;
      process.off('disconnect', parentGone);
      if (process.connected) process.disconnect();
    });
    process.on('message', message => thread.postMessage(message));
  });
} else {
  const { createToolRunner } = await import('./mcp.js');
  let cancelledCopies = false, allowCopies;
  const gate = phase => new Promise(resolve => { allowCopies = resolve; parentPort.postMessage({ copyPhase: phase }); });
  const checkCancelled = () => { if (cancelledCopies) throw new Error('the copy was cancelled'); };
  // Wait for the supervisor before touching a destination and again before publishing staged copies.
  // If it cancels while a disk operation is in progress, let writeSaves restore and clean its files.
  const protectCopies = async (work, made) => {
    cancelledCopies = false;
    let path = 'saveAs', detail = 'The requested copies completed';
    try {
      await gate('stage'); checkCancelled();
      return await work(async () => { checkCancelled(); await gate('publish'); checkCancelled(); }, checkCancelled);
    } catch (cause) {
      path = cause.path ?? path; detail = cause.message;
      throw cause;
    } finally {
      allowCopies = undefined;
      parentPort.postMessage({ copyPhase: 'done', copyResult: { ...made, path, detail } });
    }
  };
  let waitingForFolder;
  const openExport = name => new Promise((resolve, reject) => {
    waitingForFolder = { resolve, reject };
    parentPort.postMessage({ openExport: name });
  });
  const onCatalog = catalogAtDeadline => parentPort.postMessage({ catalogAtDeadline });
  const runTool = createToolRunner({ ...workerData, openExport, protectCopies, onCatalog });
  parentPort.on('message', async message => {
    if (message === 'stage-copies' || message === 'publish-copies' || message === 'cancel-copies') {
      if (message === 'cancel-copies') cancelledCopies = true;
      const allow = allowCopies; allowCopies = undefined; allow?.();
      return;
    }
    if (message.exportFolder) {
      const { folder, error } = message.exportFolder, waiting = waitingForFolder;
      waitingForFolder = undefined;
      if (error) waiting.reject(Object.assign(new Error(error.message), { code: error.code }));
      else waiting.resolve(folder);
      return;
    }
    if (message === 'close') { parentPort.close(); return; }
    const { name, args, ui } = message;
    parentPort.postMessage({ result: await runTool(name, args, ui) });
  });
  parentPort.postMessage('ready');
}
