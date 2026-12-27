import { isMainThread, Worker } from 'node:worker_threads';

if (isMainThread) {
  const worker = new Worker(new URL('sample.mjs', import.meta.url), { execArgv: [] });
  worker.on('error', () => {});
  worker.unref();
}
