// Node-side, one listing's bounded pool. Each lane has at most one job in flight; no worker-side queue can start
// work after the budget. A failure after ready costs only its assigned preset; failure to start retires the pool.
import { Worker, resourceLimits } from 'node:worker_threads';

function spawn() {
  // Nested MCP workers must inherit the calling tool thread's limits, not Node's unrestricted defaults.
  // --input-type describes a caller's eval/stdin script and is invalid for this file entry point. Keep other
  // inherited flags (including preloads), and handle both --input-type=module and --input-type module.
  const hasInputType = process.execArgv.some(arg => arg === '--input-type' || arg.startsWith('--input-type='));
  const execArgv = hasInputType ? process.execArgv.filter((arg, index, args) => arg !== '--input-type' && !arg.startsWith('--input-type=') && args[index - 1] !== '--input-type') : undefined;
  // Each lane discards its rendered frames after measuring one preset. Collect those short-lived objects early.
  const young = resourceLimits.maxYoungGenerationSizeMb;
  const limits = { ...resourceLimits, maxYoungGenerationSizeMb: young > 0 ? Math.min(young, 8) : 8 };
  const thread = new Worker(new URL('./presets-worker.js', import.meta.url), { resourceLimits: limits, execArgv });
  let pending, failure, resolveReady, started = false, closing;
  const ready = new Promise(resolve => { resolveReady = resolve; });
  const fail = error => { failure = error; resolveReady(); pending?.reject(error); pending = undefined; };
  thread.on('error', fail).on('exit', code => fail(failure ?? new Error(`the preset worker exited with code ${code}`)));
  thread.on('message', message => {
    if (message === 'ready') { started = true; resolveReady(); return; }
    pending?.resolve(message); pending = undefined;
  });
  // An idle worker ends its own thread: terminate() on workers that had just compiled sometimes crashed the whole
  // process natively (an access violation on Windows under load). terminate() stays for a worker still starting,
  // holding a job or already gone, and for one that has not ended 5 s after it was asked.
  const leave = () => new Promise(resolve => {
    const fallback = setTimeout(() => thread.terminate(), 5000);
    thread.once('exit', () => { clearTimeout(fallback); resolve(); });
    thread.postMessage('close');
  });
  return {
    close: () => closing ??= started && !pending && !failure ? leave() : thread.terminate(),
    async ready() {
      await ready;
      if (!started) throw failure;
    },
    async measure(entry, source, deadline, indexed) {
      await ready;
      if (failure) throw failure;
      if (Date.now() > deadline) return null;
      return new Promise((resolve, reject) => {
        pending = { resolve, reject };
        try { thread.postMessage({ entry, source, deadline, indexed }); } catch (error) { fail(error); }
      });
    }
  };
}

// The first preset handed out is measured even past the deadline, as the serial listing admits its first: workers that
// start slowly on a busy machine would otherwise measure nothing, cache nothing, and every listing would start over.
export async function measurePresets(jobs, { concurrency, deadline, supervised = false }, measure) {
  const results = new Array(jobs.length).fill(null), workers = new Set();
  const pending = jobs.filter(job => job.error === undefined);
  const compiles = pending.filter(job => !job.included).length;
  // On a supervised listing, the worker checks indexed sources too. The deadline can interrupt that
  // verification after the initial catalog. One worker handles a listing with only indexed sources.
  const laneCount = Math.min(concurrency, Math.max(compiles, supervised ? 1 : 0));
  let next = 0, serial = concurrency === 1 || (supervised ? pending.length : compiles) < 2, first = true;
  const open = () => first || Date.now() <= deadline;
  const create = () => { const worker = spawn(); workers.add(worker); return worker; };
  const retire = async worker => { await worker.close(); workers.delete(worker); };
  const close = () => Promise.all([...workers].map(retire));
  async function lane(worker) {
    while (!serial && next < jobs.length && open()) {
      const index = next++, { entry, source, error, included, id } = jobs[index];
      if (error !== undefined) { results[index] = { error }; continue; }
      const until = first ? Infinity : deadline;
      first = false;
      if (included && !supervised) { results[index] = { facts: included }; continue; }
      if (!worker) {
        try { worker = create(); await worker.ready(); }
        catch { serial = true; await close(); return; }
      }
      if (serial) return;
      try {
        results[index] = await worker.measure(entry, source, until, included && { id, facts: included });
      } catch (error) {
        // Pool retirement can interrupt other lanes. Leave those jobs for the in-thread retry.
        if (!serial) results[index] = { error: error.message };
        await retire(worker); worker = null;
      }
    }
  }
  try {
    if (!jobs.length) return results;
    const lanes = [];
    if (!serial) {
      try {
        for (let i = 0; i < laneCount; i++) lanes.push(create());
        await Promise.all(lanes.map(worker => worker.ready()));
      } catch { serial = true; await close(); } // Missing modules and restricted runtimes both fall back.
    }
    if (!serial) await Promise.all(lanes.map(lane));
    if (serial) for (let index = 0; index < jobs.length && open(); index++) {
      if (results[index] !== null) continue;
      const { entry, source, error, included } = jobs[index];
      if (error === undefined) first = false;
      try { results[index] = error === undefined ? { facts: included ?? measure(entry, source) } : { error }; }
      catch (error) { results[index] = { error: error.message }; }
    }
    return results;
  } finally { await close(); }
}
