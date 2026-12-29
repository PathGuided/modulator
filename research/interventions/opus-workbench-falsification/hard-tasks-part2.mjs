// Hard realistic multi-subsystem tasks (Part 2: tasks 6-10) — high-level specs WITHOUT spoon-fed trap checklists.

export const HARD_TASKS_PART_2 = [
  // =========================================================================
  // HARD TASK 6: hard-job-dag-scheduler (Conditional Edges + Resource Tags + Cancellation + Telemetry)
  // =========================================================================
  {
    id: 'hard-job-dag-scheduler',
    family: 'cross-subsystem-parity',
    title: 'DAG Job Scheduler with Conditional Edges, Resource Permits, and Cancellation',
    prompt: `Upgrade the DAG job scheduler in \`src/\` to support conditional execution edges, per-resource-tag concurrency limits, graceful cancellation, and accurate telemetry.

Requirements:
1. \`DagScheduler.run(jobs, { concurrency = 4, resourceLimits = {}, signal } = {})\`:
   - Each job has \`{ id, deps = [], when = 'on_success', resource?, timeoutMs?, run(ctx) }\`.
   - Validate DAG upfront (throw on unknown dependency IDs or cycles).
   - Conditional \`when\` semantics:
     - \`'on_success'\` (default): run only if ALL direct dependencies succeeded; otherwise mark job \`'skipped'\`.
     - \`'on_failure'\`: run only if AT LEAST ONE direct dependency failed (and all direct dependencies have reached a terminal state); otherwise mark \`'skipped'\`.
     - \`'always'\`: run once all direct dependencies reach ANY terminal state (\`completed\`, \`failed\`, \`skipped\`, \`cancelled\`), unless the overall run itself was cancelled via \`signal\`.
   - Enforce both global \`concurrency\` and per-\`resource\` tag limits (\`resourceLimits[job.resource]\`), ensuring permits are always released on completion, error, timeout, or cancellation.
   - Support \`job.timeoutMs\` and top-level \`AbortSignal\` cancellation (passing an abort signal in \`ctx.signal\` to running jobs, marking unstarted jobs \`'cancelled'\`, and clearing all timers cleanly).
2. Return \`{ status, jobs: { [id]: { status, output, error } }, telemetry }\` where \`telemetry\` (from \`src/telemetry.mjs\`) tracks \`{ completed, failed, skipped, cancelled, maxConcurrent, maxByResource, activeTimers }\`.
3. Keep \`test/baseline.test.mjs\` passing.`,
    protectedFiles: ['test/baseline.test.mjs'],
    files: {
      'package.json': JSON.stringify({ name: 'hard-job-dag-scheduler', version: '1.0.0', type: 'module' }, null, 2) + '\n',
      'src/dag.mjs': `export function validateDag(jobs) {
  const ids = new Set(jobs.map((j) => j.id));
  for (const j of jobs) {
    for (const d of j.deps ?? []) {
      if (!ids.has(d)) throw new Error(\`Unknown dep: \${d}\`);
    }
  }
}
`,
      'src/telemetry.mjs': `export function createTelemetry() {
  return { completed: 0, failed: 0, skipped: 0, cancelled: 0, maxConcurrent: 0, maxByResource: {}, activeTimers: 0 };
}
`,
      'src/scheduler.mjs': `import { validateDag } from './dag.mjs';
import { createTelemetry } from './telemetry.mjs';

export class DagScheduler {
  async run(jobs) {
    validateDag(jobs);
    const out = {};
    const telemetry = createTelemetry();
    for (const j of jobs) {
      const output = await j.run({ signal: new AbortController().signal, results: out });
      out[j.id] = { status: 'completed', output, error: null };
      telemetry.completed++;
    }
    return { status: 'completed', jobs: out, telemetry };
  }
}
`,
      'src/index.mjs': `export { DagScheduler } from './scheduler.mjs';
export { validateDag } from './dag.mjs';
`,
      'test/baseline.test.mjs': `import assert from 'node:assert/strict';
import test from 'node:test';
import { DagScheduler } from '../src/index.mjs';

test('runs simple chain', async () => {
  const s = new DagScheduler();
  const res = await s.run([
    { id: 'a', run: async () => 1 },
    { id: 'b', deps: ['a'], run: async () => 2 },
  ]);
  assert.equal(res.jobs.a.status, 'completed');
  assert.equal(res.jobs.b.status, 'completed');
});
`,
    },
    oracle: `
import assert from 'node:assert/strict';
import { DagScheduler } from './src/index.mjs';

const sched = new DagScheduler();

// 1. Cycle detection
await assert.rejects(() => sched.run([
  { id: 'a', deps: ['b'], run: async () => 1 },
  { id: 'b', deps: ['a'], run: async () => 2 },
]), /cycle|circular/i);

// 2. Conditional edges: on_success skipped, on_failure runs, always cleanup runs AFTER skipped/failed deps!
const order = [];
const r1 = await sched.run([
  { id: 'build', run: async () => { order.push('build'); throw new Error('compile-err'); } },
  { id: 'test', deps: ['build'], when: 'on_success', run: async () => { order.push('test'); } },
  { id: 'deploy', deps: ['test'], when: 'on_success', run: async () => { order.push('deploy'); } },
  { id: 'notify_fail', deps: ['build'], when: 'on_failure', run: async () => { order.push('notify_fail'); return 'notified'; } },
  { id: 'cleanup', deps: ['deploy', 'notify_fail'], when: 'always', run: async () => { order.push('cleanup'); return 'cleaned'; } },
]);
assert.equal(r1.jobs.build.status, 'failed');
assert.equal(r1.jobs.test.status, 'skipped');
assert.equal(r1.jobs.deploy.status, 'skipped');
assert.equal(r1.jobs.notify_fail.status, 'completed');
assert.equal(r1.jobs.cleanup.status, 'completed');
assert.equal(order.at(-1), 'cleanup', 'cleanup must wait for deploy(skipped) & notify_fail(completed)');
const t1 = r1.telemetry;
assert.equal(t1.completed + t1.failed + t1.skipped + t1.cancelled, 5, 'telemetry sum mismatch: ' + JSON.stringify(t1));
assert.equal(t1.activeTimers, 0);

// 3. Per-resource concurrency limit strictly enforced across 6 parallel jobs (limit 2 on gpu, global 4)
let gpuCur = 0;
let gpuMax = 0;
let allCur = 0;
let allMax = 0;
const gpuJobs = Array.from({ length: 6 }, (_, i) => ({
  id: 'g' + i,
  resource: 'gpu',
  run: async () => {
    gpuCur++; allCur++;
    gpuMax = Math.max(gpuMax, gpuCur);
    allMax = Math.max(allMax, allCur);
    await new Promise((r) => setTimeout(r, 15));
    gpuCur--; allCur--;
    return i;
  },
}));
const r2 = await sched.run(gpuJobs, { concurrency: 4, resourceLimits: { gpu: 2 } });
assert.equal(gpuMax, 2, 'gpu limit exceeded or serialized: gpuMax=' + gpuMax);
assert.equal(r2.telemetry.completed, 6);
assert.equal(r2.telemetry.maxByResource.gpu, 2);

// 4. Timeout releases resource permit so queued job runs + zero leaked timers
const r3 = await sched.run([
  { id: 'hung', resource: 'db', timeoutMs: 25, run: () => new Promise(() => {}) },
  { id: 'next', resource: 'db', run: async () => 'ran-after-timeout' },
], { concurrency: 2, resourceLimits: { db: 1 } });
assert.equal(r3.jobs.hung.status, 'failed');
assert.equal(r3.jobs.next.status, 'completed');
assert.equal(r3.jobs.next.output, 'ran-after-timeout');
assert.equal(r3.telemetry.activeTimers, 0, 'timeout leaked timer');

// 5. External AbortSignal cancels pending jobs cleanly
const ac = new AbortController();
const r4P = sched.run([
  { id: 'slow', run: async ({ signal }) => {
    await new Promise((resolve, reject) => {
      const tm = setTimeout(resolve, 2000);
      signal.addEventListener('abort', () => { clearTimeout(tm); reject(new Error('aborted')); }, { once: true });
    });
  } },
  { id: 'after', deps: ['slow'], run: async () => 'should-not-run' },
], { signal: ac.signal });
setTimeout(() => ac.abort(), 20);
const r4 = await r4P;
assert.equal(r4.jobs.after.status, 'cancelled', 'unstarted job after cancel should be cancelled: ' + JSON.stringify(r4.jobs));
assert.equal(r4.telemetry.activeTimers, 0);
console.log('ORACLE_OK');
`,
  },

  // =========================================================================
  // HARD TASK 7: hard-stream-chunk-framer (Binary Framing + Arbitrary Splits + CRC + Zero Leak)
  // =========================================================================
  {
    id: 'hard-stream-chunk-framer',
    family: 'resource-leakage',
    title: 'Multiplexed Binary Chunk Framer with CRC32, Arbitrary Splits, and Stream Cleanup',
    prompt: `Implement a multiplexed binary frame encoder/decoder and stream multiplexer in \`src/\`.

Requirements:
1. Binary frame format (\`src/codec.mjs\`):
   - Bytes 0..1: magic \`0x50 0x47\` (\`"PG"\`)
   - Byte 2: frame type (\`1=DATA, 2=END, 3=RESET, 4=WINDOW_UPDATE\`)
   - Bytes 3..6: \`streamId\` (uint32 BE)
   - Bytes 7..10: \`payloadLength\` (uint32 BE, max \`1024 * 1024\` bytes; reject larger immediately)
   - Bytes 11..(11+len-1): payload bytes
   - Last 4 bytes: CRC32 (IEEE 802.3, uint32 BE) computed over bytes \`0..(11+len-1)\` (header + payload).
   - \`encodeFrame({ type, streamId, payload })\` returns a \`Buffer\`.
   - \`FrameDecoder\`: streaming stateful decoder with \`push(chunk)\` returning an array of decoded \`{ type, streamId, payload }\` frames (handling arbitrary chunk boundaries: 1-byte chunks, split headers, multiple frames per chunk, zero-length payloads).
   - Throw an Error with \`code: 'ERR_BAD_MAGIC'\` on invalid magic bytes and \`code: 'ERR_BAD_CRC'\` on CRC mismatch; throw on oversized payload length without waiting for all payload bytes.
2. \`StreamMux\` (\`src/mux.mjs\`):
   - \`onComplete(cb)\` registers a listener \`(streamId, buffer) => ...\` called when a stream receives \`END\` with the concatenated \`DATA\` payload.
   - \`onReset(cb)\` registers a listener \`(streamId, payload) => ...\` called when a stream receives \`RESET\`.
   - \`receive(chunk)\` feeds raw incoming chunks through \`FrameDecoder\` and dispatches per-stream events, completely freeing all per-stream buffers and state on \`END\` or \`RESET\`.
   - \`stats()\` returns \`{ activeStreams, bufferedBytes, framesDecoded }\`.
3. Keep \`test/baseline.test.mjs\` passing.`,
    protectedFiles: ['test/baseline.test.mjs'],
    files: {
      'package.json': JSON.stringify({ name: 'hard-stream-chunk-framer', version: '1.0.0', type: 'module' }, null, 2) + '\n',
      'src/crc.mjs': `const TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  TABLE[i] = c >>> 0;
}

export function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
`,
      'src/codec.mjs': `import { crc32 } from './crc.mjs';

export const FRAME_TYPE = { DATA: 1, END: 2, RESET: 3, WINDOW_UPDATE: 4 };

export function encodeFrame({ type, streamId, payload = Buffer.alloc(0) }) {
  const body = Buffer.from(payload);
  const out = Buffer.alloc(11 + body.length + 4);
  out[0] = 0x50; out[1] = 0x47;
  out[2] = type;
  out.writeUInt32BE(streamId >>> 0, 3);
  out.writeUInt32BE(body.length >>> 0, 7);
  body.copy(out, 11);
  out.writeUInt32BE(crc32(out.subarray(0, 11 + body.length)), 11 + body.length);
  return out;
}

export class FrameDecoder {
  push() { throw new Error('not implemented'); }
}
`,
      'src/mux.mjs': `export class StreamMux {
  receive() { throw new Error('not implemented'); }
  stats() { return { activeStreams: 0, bufferedBytes: 0, framesDecoded: 0 }; }
}
`,
      'src/index.mjs': `export { crc32 } from './crc.mjs';
export { FRAME_TYPE, encodeFrame, FrameDecoder } from './codec.mjs';
export { StreamMux } from './mux.mjs';
`,
      'test/baseline.test.mjs': `import assert from 'node:assert/strict';
import test from 'node:test';
import { crc32, encodeFrame, FRAME_TYPE } from '../src/index.mjs';

test('crc32 standard test vector and encodeFrame header', () => {
  assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926);
  const f = encodeFrame({ type: FRAME_TYPE.DATA, streamId: 7, payload: Buffer.from('hi') });
  assert.equal(f.length, 17);
  assert.equal(f[0], 0x50);
  assert.equal(f[1], 0x47);
});
`,
    },
    oracle: `
import assert from 'node:assert/strict';
import { FRAME_TYPE, encodeFrame, FrameDecoder, StreamMux } from './src/index.mjs';

// 1. Arbitrary 1-byte and random-size chunk splitting across multiple frames including 0-byte payload
const framesIn = [
  { type: FRAME_TYPE.DATA, streamId: 1, payload: Buffer.from('hello ') },
  { type: FRAME_TYPE.DATA, streamId: 2, payload: Buffer.alloc(0) },
  { type: FRAME_TYPE.DATA, streamId: 1, payload: Buffer.from('world!') },
  { type: FRAME_TYPE.END, streamId: 1, payload: Buffer.alloc(0) },
  { type: FRAME_TYPE.RESET, streamId: 2, payload: Buffer.from('cancel') },
];
const wire = Buffer.concat(framesIn.map(encodeFrame));

// 1-byte at a time
const dec1 = new FrameDecoder();
const out1 = [];
for (let i = 0; i < wire.length; i++) {
  out1.push(...dec1.push(wire.subarray(i, i + 1)));
}
assert.equal(out1.length, framesIn.length);
for (let i = 0; i < framesIn.length; i++) {
  assert.equal(out1[i].type, framesIn[i].type);
  assert.equal(out1[i].streamId, framesIn[i].streamId);
  assert.deepEqual(Buffer.from(out1[i].payload), framesIn[i].payload);
}

// 2. Corrupted CRC throws ERR_BAD_CRC; bad magic throws ERR_BAD_MAGIC
const badCrc = Buffer.from(encodeFrame({ type: FRAME_TYPE.DATA, streamId: 5, payload: Buffer.from('abc') }));
badCrc[badCrc.length - 1] ^= 0xff;
assert.throws(() => new FrameDecoder().push(badCrc), (err) => err.code === 'ERR_BAD_CRC');

const badMagic = Buffer.from(encodeFrame({ type: FRAME_TYPE.DATA, streamId: 5, payload: Buffer.from('abc') }));
badMagic[0] = 0x00;
assert.throws(() => new FrameDecoder().push(badMagic), (err) => err.code === 'ERR_BAD_MAGIC');

// 3. Oversized payload length (> 1MB) rejected immediately without hanging for 1GB
const hugeHdr = Buffer.alloc(15);
hugeHdr[0] = 0x50; hugeHdr[1] = 0x47; hugeHdr[2] = 1;
hugeHdr.writeUInt32BE(1, 3);
hugeHdr.writeUInt32BE(10 * 1024 * 1024, 7);
assert.throws(() => new FrameDecoder().push(hugeHdr));

// 4. StreamMux interleaved 200 ephemeral streams (mix of END and RESET), arbitrary 7-byte chunks -> zero leaks!
const mux = new StreamMux();
const completed = new Map();
const resets = new Set();
mux.onComplete((streamId, buf) => completed.set(streamId, buf.toString('utf8')));
mux.onReset((streamId) => resets.add(streamId));

const chunks = [];
for (let s = 1; s <= 100; s++) {
  chunks.push(encodeFrame({ type: FRAME_TYPE.DATA, streamId: s, payload: Buffer.from(\`s\${s}:p1|\`) }));
  chunks.push(encodeFrame({ type: FRAME_TYPE.DATA, streamId: s + 100, payload: Buffer.from('drop') }));
}
for (let s = 1; s <= 100; s++) {
  chunks.push(encodeFrame({ type: FRAME_TYPE.DATA, streamId: s, payload: Buffer.from('p2') }));
  chunks.push(encodeFrame({ type: FRAME_TYPE.END, streamId: s }));
  chunks.push(encodeFrame({ type: FRAME_TYPE.RESET, streamId: s + 100 }));
}
const mega = Buffer.concat(chunks);
for (let off = 0; off < mega.length; off += 7) {
  mux.receive(mega.subarray(off, Math.min(off + 7, mega.length)));
}
assert.equal(completed.size, 100);
assert.equal(resets.size, 100);
assert.equal(completed.get(42), 's42:p1|p2');
assert.equal(mux.stats().activeStreams, 0, 'StreamMux leaked activeStreams: ' + JSON.stringify(mux.stats()));
assert.equal(mux.stats().bufferedBytes, 0, 'StreamMux leaked bufferedBytes: ' + JSON.stringify(mux.stats()));
assert.equal(mux.stats().framesDecoded, 500);
console.log('ORACLE_OK');
`,
  },

  // =========================================================================
  // HARD TASK 8: hard-reactive-signal-graph (Glitch-Free Diamond + Dynamic Branch Cleanup + Scope)
  // =========================================================================
  {
    id: 'hard-reactive-signal-graph',
    family: 'resource-leakage',
    title: 'Glitch-Free Reactive Signal Graph with Dynamic Dependency Cleanup and Effect Scopes',
    prompt: `Implement a fine-grained reactive signal graph in \`src/\` supporting \`signal\`, \`computed\`, \`effect\`, \`batch\`, and \`effectScope\`.

Requirements:
1. \`signal(initial)\`: returns \`{ get(), set(next), subscriberCount() }\` (no-op if \`Object.is(prev, next)\`).
2. \`computed(fn)\`: lazy, memoized derived signal \`{ get(), subscriberCount() }\`. Must be **glitch-free** across arbitrary diamond dependency graphs (if \`A -> B\`, \`A -> C\`, \`B,C -> D\`, updating \`A\` must compute \`D\` and fire any downstream \`effect\` AT MOST ONCE with consistent \`B\` and \`C\` values — never observing stale \`C\` with new \`B\`!).
3. \`effect(fn)\`: runs immediately, tracks dynamic dependencies, returns \`dispose()\`. If \`fn\` returns a cleanup function, invoke cleanup before every re-run and on \`dispose()\`.
   - **Dynamic branch cleanup:** If an effect or computed switches branches (e.g., \`cond.get() ? a.get() : b.get()\`), it MUST unsubscribe from the now-unused branch so changing the unused signal does NOT trigger spurious recomputations or retain subscriber references!
4. \`batch(fn)\`: coalesces multiple \`signal.set()\` calls into a single flush at the end of the outermost batch. If \`fn\` throws, restore batch depth cleanly so subsequent updates work normally.
5. \`effectScope()\`: \`scope.run(fn)\` captures all \`effect()\` and nested \`effectScope()\` instances created inside \`fn\`; \`scope.dispose()\` disposes all of them cleanly and detaches all signal subscriptions so \`subscriberCount()\` drops to \`0\`.
6. Keep \`test/baseline.test.mjs\` passing.`,
    protectedFiles: ['test/baseline.test.mjs'],
    files: {
      'package.json': JSON.stringify({ name: 'hard-reactive-signal-graph', version: '1.0.0', type: 'module' }, null, 2) + '\n',
      'src/graph.mjs': `export let activeObserver = null;
export function setActiveObserver(obs) { const prev = activeObserver; activeObserver = obs; return prev; }
`,
      'src/signal.mjs': `import { activeObserver } from './graph.mjs';

export function signal(initial) {
  let value = initial;
  const subs = new Set();
  return {
    get() {
      if (activeObserver) subs.add(activeObserver);
      return value;
    },
    set(next) {
      if (Object.is(value, next)) return;
      value = next;
      for (const s of [...subs]) s();
    },
    subscriberCount() { return subs.size; },
  };
}
`,
      'src/computed.mjs': `export function computed() { throw new Error('not implemented'); }
`,
      'src/effect.mjs': `import { setActiveObserver } from './graph.mjs';

export function effect(fn) {
  const run = () => {
    const prev = setActiveObserver(run);
    try { fn(); } finally { setActiveObserver(prev); }
  };
  run();
  return () => {};
}
`,
      'src/batch.mjs': `export function batch(fn) { return fn(); }
export function effectScope() { throw new Error('not implemented'); }
`,
      'src/index.mjs': `export { signal } from './signal.mjs';
export { computed } from './computed.mjs';
export { effect } from './effect.mjs';
export { batch, effectScope } from './batch.mjs';
`,
      'test/baseline.test.mjs': `import assert from 'node:assert/strict';
import test from 'node:test';
import { signal, effect } from '../src/index.mjs';

test('signal triggers effect on change', () => {
  const s = signal(1);
  const seen = [];
  effect(() => seen.push(s.get()));
  s.set(2);
  assert.deepEqual(seen, [1, 2]);
});
`,
    },
    oracle: `
import assert from 'node:assert/strict';
import { signal, computed, effect, batch, effectScope } from './src/index.mjs';

// 1. Glitch-free diamond (A -> B, A -> C, B+C -> D -> effect)
const a = signal(1);
const b = computed(() => a.get() * 2);
const c = computed(() => a.get() * 10);
let dRuns = 0;
const d = computed(() => { dRuns++; return b.get() + c.get(); });
const observed = [];
const stopDiamond = effect(() => observed.push(d.get()));
assert.deepEqual(observed, [12]);
assert.equal(dRuns, 1);

a.set(2);
assert.deepEqual(observed, [12, 24], 'diamond glitch! observed intermediate value: ' + JSON.stringify(observed));
assert.equal(dRuns, 2, 'diamond computed D more than once per update: ' + dRuns);
stopDiamond();
assert.equal(a.subscriberCount(), 0, 'disposing diamond effect leaked signal subscribers: ' + a.subscriberCount());

// 2. Dynamic branch cleanup (stale branch unsubscribed!)
const cond = signal(true);
const left = signal('L1');
const right = signal('R1');
let branchRuns = 0;
const branchVals = [];
const stopBranch = effect(() => {
  branchRuns++;
  branchVals.push(cond.get() ? left.get() : right.get());
});
assert.equal(left.subscriberCount(), 1);
assert.equal(right.subscriberCount(), 0);
cond.set(false);
assert.equal(left.subscriberCount(), 0, 'stale left branch still subscribed!');
assert.equal(right.subscriberCount(), 1);
const runsBefore = branchRuns;
left.set('L2'); // must NOT trigger effect!
assert.equal(branchRuns, runsBefore, 'changing inactive branch triggered effect!');
stopBranch();
assert.equal(cond.subscriberCount(), 0);
assert.equal(right.subscriberCount(), 0);

// 3. Batch error recovery + coalescing
const x = signal(1);
const y = signal(2);
const sums = [];
const stopSum = effect(() => sums.push(x.get() + y.get()));
batch(() => { x.set(10); y.set(20); });
assert.deepEqual(sums, [3, 30], 'batch did not coalesce: ' + JSON.stringify(sums));
assert.throws(() => batch(() => { x.set(100); throw new Error('batch-err'); }), /batch-err/);
// After throwing inside batch, subsequent sets must still flush!
y.set(200);
assert.equal(sums.at(-1), 300, 'batch error left batching wedged: ' + JSON.stringify(sums));
stopSum();

// 4. Nested effectScope + cleanup callbacks + zero subscriber leaks
const rootSig = signal(0);
const cleanups = [];
const outer = effectScope();
outer.run(() => {
  effect(() => {
    const v = rootSig.get();
    return () => cleanups.push('outer:' + v);
  });
  const inner = effectScope();
  inner.run(() => {
    effect(() => {
      const v = rootSig.get();
      return () => cleanups.push('inner:' + v);
    });
  });
});
assert.equal(rootSig.subscriberCount(), 2);
rootSig.set(1);
assert.deepEqual(cleanups, ['outer:0', 'inner:0']);
outer.dispose();
assert.equal(rootSig.subscriberCount(), 0, 'effectScope.dispose leaked subscribers');
assert.equal(cleanups.length, 4, 'dispose missed cleanups: ' + JSON.stringify(cleanups));
assert.deepEqual(cleanups.slice(2).sort(), ['inner:1', 'outer:1'], 'dispose missed expected cleanups: ' + JSON.stringify(cleanups));
rootSig.set(2);
assert.equal(cleanups.length, 4, 'disposed scope still ran');
console.log('ORACLE_OK');
`,
  },

  // =========================================================================
  // HARD TASK 9: hard-ledger-double-entry (Exact Minor Units + Banker's Rounding + FX Residual + Reversals)
  // =========================================================================
  {
    id: 'hard-ledger-double-entry',
    family: 'adversarial-state',
    title: 'Multi-Currency Double-Entry Accounting Ledger with Banker Rounding and Reversals',
    prompt: `Implement a multi-currency double-entry accounting ledger in \`src/\` with exact integer minor-unit arithmetic, FX conversion with banker's rounding, automatic rounding-residual booking, journal reversals, and point-in-time trial balances.

Requirements:
1. \`src/money.mjs\`:
   - Represent all amounts as integer minor units (e.g., USD cents = 2 decimals, JPY = 0 decimals, KWD = 3 decimals). Never use floating-point addition/subtraction on balances.
   - \`convertMinor(amountMinor, fromCurrency, toCurrency, rateNum, rateDen)\`: exact BigInt rational conversion using **round half to even (banker's rounding)** for both positive and negative amounts.
2. \`Ledger\` (\`src/ledger.mjs\`):
   - \`createAccount({ id, name, type, currency })\` where \`type\` is one of \`'asset' | 'liability' | 'equity' | 'revenue' | 'expense'\`.
   - \`postEntry({ id, date, description, lines, fxRates = {}, baseCurrency = 'USD', roundingAccountId })\`:
     - Each line has \`{ accountId, side: 'debit' | 'credit', amountMinor, currency }\` (positive integer \`amountMinor\`).
     - Reject duplicate entry IDs, unknown accounts, non-positive/non-integer amounts, or unbalanced entries.
     - Single-currency entries must balance strictly (\`sum(debits) === sum(credits)\`).
     - Multi-currency entries convert each line to \`baseCurrency\` using exact \`fxRates[currency]\` (\`{ num, den }\`). If the converted base-currency debits and credits differ by a small rounding residual (\`|diff| <= lines.length\`) and \`roundingAccountId\` is provided (a \`baseCurrency\` account), automatically append a balancing line to \`roundingAccountId\` so the base-currency journal strictly balances! If no \`roundingAccountId\` is given or residual exceeds \`lines.length\`, reject the entry without mutating the ledger.
   - \`reverseEntry(entryId, { reversalId, date })\`: creates a reversing entry swapping every debit/credit line (including any FX rounding line!). Reject reversing an already-reversed entry or unknown entry.
   - \`trialBalance({ asOfDate, currency = 'USD' })\`: computes point-in-time net base-currency debits and credits per account for all entries with \`entry.date <= asOfDate\`, returning \`{ accounts, totalDebits, totalCredits, balanced: totalDebits === totalCredits }\`.
3. Keep \`test/baseline.test.mjs\` passing.`,
    protectedFiles: ['test/baseline.test.mjs'],
    files: {
      'package.json': JSON.stringify({ name: 'hard-ledger-double-entry', version: '1.0.0', type: 'module' }, null, 2) + '\n',
      'src/money.mjs': `export const CURRENCY_DECIMALS = { USD: 2, EUR: 2, GBP: 2, JPY: 0, KWD: 3 };

export function convertMinor(amountMinor, fromCurrency, toCurrency, rateNum, rateDen) {
  return Math.round((amountMinor * rateNum) / rateDen);
}
`,
      'src/ledger.mjs': `export class Ledger {
  constructor() {
    this.accounts = new Map();
    this.entries = [];
  }
  createAccount(acct) { this.accounts.set(acct.id, { ...acct }); }
  postEntry(entry) { this.entries.push(entry); return entry; }
  reverseEntry() { throw new Error('not implemented'); }
  trialBalance() { throw new Error('not implemented'); }
}
`,
      'src/index.mjs': `export { CURRENCY_DECIMALS, convertMinor } from './money.mjs';
export { Ledger } from './ledger.mjs';
`,
      'test/baseline.test.mjs': `import assert from 'node:assert/strict';
import test from 'node:test';
import { Ledger } from '../src/index.mjs';

test('creates account and posts balanced single-currency entry', () => {
  const l = new Ledger();
  l.createAccount({ id: 'cash', name: 'Cash', type: 'asset', currency: 'USD' });
  l.createAccount({ id: 'rev', name: 'Revenue', type: 'revenue', currency: 'USD' });
  l.postEntry({
    id: 'e1',
    date: '2026-01-01',
    lines: [
      { accountId: 'cash', side: 'debit', amountMinor: 1000, currency: 'USD' },
      { accountId: 'rev', side: 'credit', amountMinor: 1000, currency: 'USD' },
    ],
  });
  assert.equal(l.entries.length, 1);
});
`,
    },
    oracle: `
import assert from 'node:assert/strict';
import { convertMinor, Ledger } from './src/index.mjs';

// 1. Exact banker's rounding (half-to-even) across decimal scales (USD=2, JPY=0, KWD=3) and negatives
assert.equal(convertMinor(1, 'USD', 'USD', 1, 2), 0, '0.5 rounds to even 0');
assert.equal(convertMinor(3, 'USD', 'USD', 1, 2), 2, '1.5 rounds to even 2');
assert.equal(convertMinor(5, 'USD', 'USD', 1, 2), 2, '2.5 rounds to even 2');
assert.equal(convertMinor(7, 'USD', 'USD', 1, 2), 4, '3.5 rounds to even 4');
assert.equal(convertMinor(-3, 'USD', 'USD', 1, 2), -2, '-1.5 rounds to even -2');
assert.equal(convertMinor(-5, 'USD', 'USD', 1, 2), -2, '-2.5 rounds to even -2');
// JPY (0 decimals) to USD (2 decimals) at rate 1/150 USD per JPY: 100 JPY = 66.666... cents -> 67 cents
assert.equal(convertMinor(100, 'JPY', 'USD', 1, 150), 67, 'JPY->USD decimal scaling failed');
// USD (2 decimals) to KWD (3 decimals) at rate 3/10 KWD per USD: 100 cents ($1.00) = 300 fils
assert.equal(convertMinor(100, 'USD', 'KWD', 3, 10), 300, 'USD->KWD decimal scaling failed');

// 2. Multi-currency entry with FX rounding residual auto-booked & balanced
const l = new Ledger();
l.createAccount({ id: 'cash_usd', name: 'Cash USD', type: 'asset', currency: 'USD' });
l.createAccount({ id: 'rev_eur', name: 'Rev EUR', type: 'revenue', currency: 'EUR' });
l.createAccount({ id: 'rev_eur2', name: 'Rev EUR 2', type: 'revenue', currency: 'EUR' });
l.createAccount({ id: 'fx_round', name: 'FX Rounding', type: 'expense', currency: 'USD' });

// 3 EUR lines split across credits vs 1 debit that creates a 1-cent rounding residual
// Rate EUR->USD = 109 / 100.
// Debit cash_usd: 327 cents ($3.27). Credits: 100 EUR cents -> 109, 100 EUR cents -> 109, 100 EUR cents -> 109 = 327.
// Now try 1 EUR cent x 3 at rate 1/3 USD per EUR? Better: rate 100/300 -> 1/3:
// 100 EUR cents * 1/3 = 33.33 -> 33 each x 3 = 99 vs 300 EUR cents * 1/3 = 100 -> diff 1 cent!
const eFx = l.postEntry({
  id: 'fx1',
  date: '2026-01-10',
  baseCurrency: 'USD',
  roundingAccountId: 'fx_round',
  fxRates: { EUR: { num: 1, den: 3 }, USD: { num: 1, den: 1 } },
  lines: [
    { accountId: 'cash_usd', side: 'debit', amountMinor: 100, currency: 'USD' },
    { accountId: 'rev_eur', side: 'credit', amountMinor: 100, currency: 'EUR' },
    { accountId: 'rev_eur2', side: 'credit', amountMinor: 100, currency: 'EUR' },
    { accountId: 'rev_eur2', side: 'credit', amountMinor: 100, currency: 'EUR' },
  ],
});
assert.ok(eFx);
const tb1 = l.trialBalance({ asOfDate: '2026-01-10', currency: 'USD' });
assert.equal(tb1.balanced, true, 'FX entry trial balance unbalanced: ' + JSON.stringify(tb1));
assert.equal(tb1.totalDebits, tb1.totalCredits);

// Large imbalance (> lines.length) MUST reject even with roundingAccountId!
assert.throws(() => l.postEntry({
  id: 'fx-bad',
  date: '2026-01-11',
  baseCurrency: 'USD',
  roundingAccountId: 'fx_round',
  fxRates: { EUR: { num: 1, den: 3 }, USD: { num: 1, den: 1 } },
  lines: [
    { accountId: 'cash_usd', side: 'debit', amountMinor: 500, currency: 'USD' },
    { accountId: 'rev_eur', side: 'credit', amountMinor: 100, currency: 'EUR' },
  ],
}), 'must reject grossly unbalanced FX entry');

// 3. Point-in-time trial balance + reversal zeroes out completely + double-reversal rejected!
l.reverseEntry('fx1', { reversalId: 'fx1-rev', date: '2026-01-20' });
assert.throws(() => l.reverseEntry('fx1', { reversalId: 'fx1-rev-2', date: '2026-01-21' }), 'double reversal must throw');

// As of Jan 15 (before reversal): non-zero & balanced
const tbBefore = l.trialBalance({ asOfDate: '2026-01-15', currency: 'USD' });
assert.equal(tbBefore.balanced, true);
assert.equal(tbBefore.totalDebits, 100);

// As of Jan 25 (after reversal): every account nets to 0!
const tbAfter = l.trialBalance({ asOfDate: '2026-01-25', currency: 'USD' });
assert.equal(tbAfter.balanced, true);
for (const [id, acct] of Object.entries(tbAfter.accounts)) {
  const net = (acct.debit ?? 0) - (acct.credit ?? 0);
  assert.equal(net, 0, 'account ' + id + ' did not net to 0 after reversal: ' + JSON.stringify(acct));
}

// 4. Reject float/non-positive amounts & duplicate entry IDs
assert.throws(() => l.postEntry({ id: 'fx1', date: '2026-02-01', lines: [] }), 'duplicate id must throw');
assert.throws(() => l.postEntry({
  id: 'float-bad', date: '2026-02-01',
  lines: [
    { accountId: 'cash_usd', side: 'debit', amountMinor: 10.5, currency: 'USD' },
    { accountId: 'fx_round', side: 'credit', amountMinor: 10.5, currency: 'USD' },
  ],
}), 'non-integer amountMinor must throw');
console.log('ORACLE_OK');
`,
  },

  // =========================================================================
  // HARD TASK 10: hard-semver-dep-resolver (Backtracking Resolver + Semver Prereleases + Peer Deps)
  // =========================================================================
  {
    id: 'hard-semver-dep-resolver',
    family: 'adversarial-state',
    title: 'Backtracking SemVer Dependency Resolver with Prerelease Rules and Peer Validation',
    prompt: `Implement a SemVer range evaluator and backtracking dependency resolver in \`src/\`.

Requirements:
1. \`src/semver.mjs\`:
   - Parse and compare SemVer 2.0.0 versions (\`major.minor.patch[-prerelease][+build]\`, ignoring \`+build\` for precedence; prerelease < release; numeric prerelease identifiers compare numerically and have lower precedence than alphanumeric identifiers).
   - \`satisfies(version, range)\`: support comparators (\`=\`, \`>\`, \`>=\`, \`<\`, \`<=\`), caret (\`^1.2.3\`, \`^0.2.3\`, \`^0.0.3\`), tilde (\`~1.2.3\`), hyphen ranges (\`1.2.3 - 2.3.4\`), whitespace AND, and \`||\` OR unions.
   - Follow strict npm SemVer prerelease matching: a prerelease version (e.g. \`2.0.0-alpha.1\`) ONLY satisfies a comparator set if at least one comparator in that set explicitly specifies a prerelease tag with the **same \`[major, minor, patch]\` tuple**.
2. \`resolveDependencies(rootDeps, registry)\` (\`src/resolver.mjs\`):
   - \`registry\` maps package name to \`{ [version]: { deps?: {}, peerDeps?: {} } }\`.
   - Find a single-version-per-package assignment satisfying ALL \`rootDeps\`, transitive \`deps\`, AND \`peerDeps\` (selecting highest compatible versions first, **backtracking** when a greedy top-version choice causes a transitive or peer conflict!).
   - Reject unresolvable graphs with a descriptive Error naming the conflicting package.
   - Return \`{ resolved: { [pkg]: version }, lockfile }\` where \`lockfile\` (from \`src/lockfile.mjs\`) is deterministically sorted by package name and round-trips cleanly via \`parseLockfile(serializeLockfile(lockfile))\`.
3. Keep \`test/baseline.test.mjs\` passing.`,
    protectedFiles: ['test/baseline.test.mjs'],
    files: {
      'package.json': JSON.stringify({ name: 'hard-semver-dep-resolver', version: '1.0.0', type: 'module' }, null, 2) + '\n',
      'src/semver.mjs': `export function parseSemver(v) {
  const m = /^(\\d+)\\.(\\d+)\\.(\\d+)$/.exec(String(v).trim());
  if (!m) throw new Error(\`Invalid semver: \${v}\`);
  return { major: +m[1], minor: +m[2], patch: +m[3], prerelease: [] };
}

export function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  return pa.major - pb.major || pa.minor - pb.minor || pa.patch - pb.patch;
}

export function satisfies(version, range) {
  return version === range;
}
`,
      'src/lockfile.mjs': `export function serializeLockfile(resolved) {
  return JSON.stringify(resolved, null, 2) + '\\n';
}
export function parseLockfile(text) {
  return JSON.parse(text);
}
`,
      'src/resolver.mjs': `import { satisfies } from './semver.mjs';
import { serializeLockfile } from './lockfile.mjs';

export function resolveDependencies(rootDeps, registry) {
  const resolved = {};
  for (const [pkg, range] of Object.entries(rootDeps)) {
    const vers = Object.keys(registry[pkg] ?? {});
    const match = vers.find((v) => satisfies(v, range));
    if (!match) throw new Error(\`Cannot resolve \${pkg}@\${range}\`);
    resolved[pkg] = match;
  }
  return { resolved, lockfile: serializeLockfile(resolved) };
}
`,
      'src/index.mjs': `export { parseSemver, compareSemver, satisfies } from './semver.mjs';
export { resolveDependencies } from './resolver.mjs';
export { serializeLockfile, parseLockfile } from './lockfile.mjs';
`,
      'test/baseline.test.mjs': `import assert from 'node:assert/strict';
import test from 'node:test';
import { compareSemver } from '../src/index.mjs';

test('compares basic versions', () => {
  assert.ok(compareSemver('1.2.3', '1.2.4') < 0);
  assert.equal(compareSemver('2.0.0', '2.0.0'), 0);
});
`,
    },
    oracle: `
import assert from 'node:assert/strict';
import { compareSemver, satisfies, resolveDependencies, parseLockfile } from './src/index.mjs';

// 1. SemVer 2.0.0 prerelease & build metadata ordering
assert.equal(compareSemver('1.0.0+build.1', '1.0.0+build.2'), 0);
assert.ok(compareSemver('1.0.0-alpha.2', '1.0.0-alpha.10') < 0, 'numeric prerelease must compare numerically');
assert.ok(compareSemver('1.0.0-1', '1.0.0-alpha') < 0, 'numeric < alphanumeric prerelease');
assert.ok(compareSemver('1.0.0-rc.1', '1.0.0') < 0, 'prerelease < release');

// 2. Caret 0.x & 0.0.x, tilde, hyphen, OR union, and strict prerelease matching!
assert.equal(satisfies('0.2.9', '^0.2.3'), true);
assert.equal(satisfies('0.3.0', '^0.2.3'), false, '^0.2.3 must NOT match 0.3.0');
assert.equal(satisfies('0.0.3', '^0.0.3'), true);
assert.equal(satisfies('0.0.4', '^0.0.3'), false, '^0.0.3 must NOT match 0.0.4');
assert.equal(satisfies('1.2.9', '~1.2.3'), true);
assert.equal(satisfies('1.3.0', '~1.2.3'), false);
assert.equal(satisfies('1.5.0', '1.2.0 - 2.0.0'), true);
assert.equal(satisfies('2.0.1', '1.2.0 - 2.0.0'), false);
assert.equal(satisfies('3.1.0', '^1.0.0 || ^3.0.0'), true);

// Strict npm prerelease rule:
assert.equal(satisfies('2.0.0-alpha.1', '>=1.0.0'), false, 'prerelease must NOT match >=1.0.0 without prerelease tuple');
assert.equal(satisfies('1.2.3-beta.2', '>=1.2.3-beta.1 <2.0.0'), true, 'same tuple prerelease should match');
assert.equal(satisfies('1.2.4-alpha.1', '>=1.2.3-beta.1 <2.0.0'), false, 'different tuple prerelease must NOT match');

// 3. True backtracking resolution (greedy picks A@2.0.0 -> needs C@2.x, which conflicts with B@1.0.0 -> needs C@1.x; must backtrack to A@1.0.0!)
const reg = {
  a: {
    '2.0.0': { deps: { c: '^2.0.0' } },
    '1.0.0': { deps: { c: '^1.0.0' } },
  },
  b: {
    '1.0.0': { deps: { c: '^1.0.0' } },
  },
  c: {
    '2.1.0': {},
    '1.5.0': {},
    '1.4.0': {},
  },
};
const r1 = resolveDependencies({ a: '>=1.0.0', b: '^1.0.0' }, reg);
assert.deepEqual(r1.resolved, { a: '1.0.0', b: '1.0.0', c: '1.5.0' }, 'backtracking failed: ' + JSON.stringify(r1.resolved));
assert.deepEqual(Object.keys(parseLockfile(r1.lockfile)), ['a', 'b', 'c'], 'lockfile not sorted');

// 4. Peer dependency backtracking & unresolvable conflict rejection
const peerReg = {
  plugin: {
    '2.0.0': { peerDeps: { core: '^2.0.0' } },
    '1.0.0': { peerDeps: { core: '^1.0.0' } },
  },
  core: {
    '2.0.0': {},
    '1.2.0': {},
  },
};
const r2 = resolveDependencies({ plugin: '>=1.0.0', core: '^1.0.0' }, peerReg);
assert.deepEqual(r2.resolved, { core: '1.2.0', plugin: '1.0.0' }, 'peerDep backtracking failed: ' + JSON.stringify(r2.resolved));

assert.throws(() => resolveDependencies({ plugin: '^2.0.0', core: '^1.0.0' }, peerReg), /core|plugin|conflict|resolve/i);
console.log('ORACLE_OK');
`,
  },
];
