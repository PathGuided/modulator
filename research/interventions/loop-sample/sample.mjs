import { parentPort } from 'node:worker_threads';
import { Session } from 'node:inspector/promises';
import { writeSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { relative } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

function dominant(profile, ids) {
  if (ids.length < 40) return [];
  const hits = new Map();
  for (const id of ids) hits.set(id, (hits.get(id) ?? 0) + 1);
  const top = profile.nodes.find(n => hits.get(n.id) >= ids.length * 0.7);
  if (!top) return [];
  const frames = [];
  for (let n = top; n && frames.length < 2; n = profile.nodes.find(p => p.children?.includes(n.id))) {
    const frame = location(n.callFrame);
    if (frame && !frames.some(f => f.file === frame.file)) frames.push(frame);
  }
  return frames;
}

function location(frame) {
  if (!frame?.url.startsWith('file:') || frame.lineNumber < 0) return null;
  const file = relative(process.cwd(), fileURLToPath(frame.url));
  if (!/^(?:[\w-]+\/)*[\w.-]+\.[cm]?js$/.test(file) || file.split('/').includes('node_modules')) return null;
  return { file, line: frame.lineNumber + 1 };
}

// A pending inspector promise alone does not keep the worker's event loop alive.
const keepAlive = setInterval(() => {}, 1000);
const session = new Session();
try {
  session.connectToMainThread();
  await session.post('Profiler.enable');
  await session.post('Profiler.setSamplingInterval', { interval: 2000 });
  await session.post('Profiler.start');
  parentPort.postMessage(true);
  await sleep(650);
  const { profile } = await session.post('Profiler.stop');
  const ids = profile.samples;
  const record = { full: dominant(profile, ids), tail: dominant(profile, ids.slice(-80)) };
  writeSync(3, JSON.stringify(record));
} finally {
  session.disconnect();
  clearInterval(keepAlive);
}
