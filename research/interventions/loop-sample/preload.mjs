import { isMainThread, Worker } from 'node:worker_threads';
import { once } from 'node:events';

// Preload only on an explicitly profiled, direct script. Nothing to await at exit.
if (isMainThread) {
  const worker = new Worker(new URL('sample.mjs', import.meta.url), { execArgv: [] });
  worker.on('error', () => {}); // Profiling is optional.
  let timer;
  await Promise.race([once(worker, 'message').catch(() => {}),
    new Promise(resolve => { timer = setTimeout(resolve, 200); })]);
  clearTimeout(timer);
  worker.unref();
}
