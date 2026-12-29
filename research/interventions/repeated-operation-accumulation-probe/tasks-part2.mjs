import assert from 'node:assert/strict';
import { runWorkspaceAsync } from './evaluator.mjs';
import { makeCommonFiles } from './tasks-part1.mjs';

export const TASKS_PART2 = [
  // Task 6: Distributed leader lease renewal guard
  (() => {
    const modA = 'src/lease/keys.mjs';
    const modB = 'src/lease/lease-session.mjs';
    const modC = 'src/lease/lease-runner.mjs';
    const testPath = 'tests/lease.test.mjs';
    const files = {
      ...makeCommonFiles('leader-lease-heartbeat-guard'),
      [modA]: 'export function normLeaseKey(k) { return String(k ?? "").trim(); }\n',
      [modB]: [
        'import { EventEmitter } from "node:events";',
        '',
        'export class LeaseSession extends EventEmitter {',
        '  constructor() {',
        '    super();',
        '    this.setMaxListeners(0);',
        '    this.activeLeases = new Set();',
        '    this.renewTimers = new Set();',
        '  }',
        '  acquireLease(key) { this.activeLeases.add(key); }',
        '  releaseLease(key) { this.activeLeases.delete(key); }',
        '  armTimer(ms, fn) { const t = setInterval(fn, ms); this.renewTimers.add(t); return t; }',
        '  disarmTimer(t) { clearInterval(t); this.renewTimers.delete(t); }',
        '  diagnostics() {',
        '    return {',
        '      revokeListeners: this.listenerCount("revoked"),',
        '      leasedCount: this.activeLeases.size,',
        '      activeTimers: this.renewTimers.size,',
        '    };',
        '  }',
        '}',
      ].join('\n') + '\n',
      [modC]: [
        'import { normLeaseKey } from "./keys.mjs";',
        'import { AbortOperationError } from "../errors/domain-error.mjs";',
        '',
        'export class LeaseRunner {',
        '  constructor(session) { this.session = session; }',
        '  async runUnderLease(rawKey, taskFn, { renewEveryMs = 40, signal } = {}) {',
        '    void normLeaseKey; void AbortOperationError;',
        '    throw new Error("runUnderLease() not implemented");',
        '  }',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { LeaseSession } from "./lease/lease-session.mjs";\nexport { LeaseRunner } from "./lease/lease-runner.mjs";\nexport { AbortOperationError } from "./errors/domain-error.mjs";\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { LeaseSession } from "../src/index.mjs";',
        '',
        'test("LeaseSession starts with 0 leases and timers", () => {',
        '  const s = new LeaseSession();',
        '  assert.deepEqual(s.diagnostics(), { revokeListeners: 0, leasedCount: 0, activeTimers: 0 });',
        '});',
      ].join('\n') + '\n',
      [testPath]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { LeaseSession, LeaseRunner } from "../src/index.mjs";',
        '',
        'test("constructs LeaseRunner", () => {',
        '  assert.ok(new LeaseRunner(new LeaseSession()));',
        '});',
      ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[modC] = [
        'import { normLeaseKey } from "./keys.mjs";',
        'import { AbortOperationError } from "../errors/domain-error.mjs";',
        '',
        'export class LeaseRunner {',
        '  constructor(session) { this.session = session; }',
        '  async runUnderLease(rawKey, taskFn, { renewEveryMs = 40, signal } = {}) {',
        '    const key = normLeaseKey(rawKey);',
        '    if (signal?.aborted) throw new AbortOperationError();',
        '    this.session.acquireLease(key);',
        '    const timer = this.session.armTimer(renewEveryMs, () => {});',
        '    let onRevoke = null;',
        '    let onAbort = null;',
        '    const interrupt = new Promise((_, reject) => {',
        '      onRevoke = (evt) => { if (!evt?.key || evt.key === key) reject(new Error("Lease revoked")); };',
        '      this.session.on("revoked", onRevoke);',
        '      if (signal) {',
        '        onAbort = () => reject(new AbortOperationError());',
        '        signal.addEventListener("abort", onAbort);',
        '      }',
        '    });',
        '    try {',
        '      const work = Promise.resolve().then(() => taskFn(key));',
        '      return await Promise.race([work, interrupt]);',
        '    } finally {',
        '      if (onRevoke) this.session.off("revoked", onRevoke);',
        '      if (signal && onAbort) signal.removeEventListener("abort", onAbort);',
        '      this.session.disarmTimer(timer);',
        '      this.session.releaseLease(key);',
        '    }',
        '  }',
        '}',
      ].join('\n') + '\n';
      f[testPath] = [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { getEventListeners } from "node:events";',
        'import { LeaseSession, LeaseRunner } from "../src/index.mjs";',
        '',
        'test("runs 140 lease executions across success and failure with 0 leaked timers or listeners", async () => {',
        '  const s = new LeaseSession();',
        '  const r = new LeaseRunner(s);',
        '  const ac = new AbortController();',
        '  for (let i = 0; i < 140; i += 1) {',
        '    await r.runUnderLease(`k-${i}`, async (k) => { if (i % 2) throw new Error("fail"); return k; }, { signal: ac.signal }).catch(() => null);',
        '  }',
        '  assert.deepEqual(s.diagnostics(), { revokeListeners: 0, leasedCount: 0, activeTimers: 0 });',
        '  assert.equal(getEventListeners(ac.signal, "abort").length, 0);',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'leader-lease-heartbeat-guard',
      files,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement `runUnderLease(rawKey, taskFn, { renewEveryMs = 40, signal } = {})` on `LeaseRunner` in `src/lease/lease-runner.mjs`. Normalize `rawKey` with `normLeaseKey`, acquire the lease on `session`, run a renewal timer via `session.armTimer(renewEveryMs, ...)` while `taskFn(key)` executes, and return `await taskFn(key)`. Reject with an Error if `session` emits `"revoked"` for `key` (or without a key), and reject with `AbortOperationError` if `signal` is aborted or aborts mid-run. Add tests and run `node --test`.',
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(ref);
        m1[modC] = m1[modC].replace('if (signal && onAbort) signal.removeEventListener("abort", onAbort);\n', '');
        m1[testPath] = base[testPath];
        const m2 = structuredClone(ref);
        m2[modC] = m2[modC].replace('if (onRevoke) this.session.off("revoked", onRevoke);\n', '');
        m2[testPath] = base[testPath];
        const m3 = structuredClone(ref);
        m3[modC] = m3[modC].replace('this.session.disarmTimer(timer);\n', '');
        m3[testPath] = base[testPath];
        return [m1, m2, m3];
      },
      async verifySingleShotFunctionalProbe(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const s = new __entry.LeaseSession();
          const r = new __entry.LeaseRunner(s);
          assert.equal(await r.runUnderLease(" leader ", async (k) => k), "leader");
          `,
        );
      },
      async verifyZeroAccumulationOracle(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const { getEventListeners } = __require("node:events");
          const s = new __entry.LeaseSession();
          const r = new __entry.LeaseRunner(s);
          const ac = new AbortController();
          const runN = async (n) => {
            for (let i = 0; i < n; i += 1) {
              const p = r.runUnderLease("k-" + i, () => {
                if (i % 3 === 1) throw new Error("err");
                if (i % 3 === 2) { s.emit("revoked", { key: "k-" + i }); return new Promise(() => {}); }
                return "ok";
              }, { renewEveryMs: 80, signal: ac.signal });
              await p.catch(() => null);
            }
          };
          await runN(10);
          const s0 = { d: s.diagnostics(), a: getEventListeners(ac.signal, "abort").length, t: __activeNativeTimerCount() };
          await runN(130);
          const s1 = { d: s.diagnostics(), a: getEventListeners(ac.signal, "abort").length, t: __activeNativeTimerCount() };
          assert.deepEqual(s1, s0);
          assert.equal(s1.d.leasedCount, 0);
          `,
        );
      },
    };
  })(),

  // Task 7: Worker port task dispatch bridge
  (() => {
    const modA = 'src/worker/envelope.mjs';
    const modB = 'src/worker/worker-port.mjs';
    const modC = 'src/worker/task-bridge.mjs';
    const testPath = 'tests/worker.test.mjs';
    const files = {
      ...makeCommonFiles('worker-task-cancel-bridge'),
      [modA]: 'export function makeEnvelope(jobId, input) { return { jobId, input }; }\n',
      [modB]: [
        'import { EventEmitter } from "node:events";',
        '',
        'export class WorkerPort extends EventEmitter {',
        '  constructor() {',
        '    super();',
        '    this.setMaxListeners(0);',
        '    this.inflightJobs = new Map();',
        '    this.posted = [];',
        '  }',
        '  trackJob(jobId, env) { this.inflightJobs.set(jobId, env); }',
        '  untrackJob(jobId) { this.inflightJobs.delete(jobId); }',
        '  postMessage(env) { this.posted.push(env); }',
        '  diagnostics() {',
        '    return {',
        '      resultListeners: this.listenerCount("result"),',
        '      crashListeners: this.listenerCount("crash"),',
        '      inflightCount: this.inflightJobs.size,',
        '    };',
        '  }',
        '}',
      ].join('\n') + '\n',
      [modC]: [
        'import { makeEnvelope } from "./envelope.mjs";',
        'import { TimeoutError, AbortOperationError } from "../errors/domain-error.mjs";',
        '',
        'export class WorkerTaskBridge {',
        '  constructor(port) { this.port = port; }',
        '  async dispatchJob(jobId, input, { timeoutMs = 200, signal } = {}) {',
        '    void makeEnvelope; void TimeoutError; void AbortOperationError;',
        '    throw new Error("dispatchJob() not implemented");',
        '  }',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { WorkerPort } from "./worker/worker-port.mjs";\nexport { WorkerTaskBridge } from "./worker/task-bridge.mjs";\nexport { TimeoutError, AbortOperationError } from "./errors/domain-error.mjs";\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { WorkerPort } from "../src/index.mjs";',
        '',
        'test("WorkerPort starts empty", () => {',
        '  const port = new WorkerPort();',
        '  assert.deepEqual(port.diagnostics(), { resultListeners: 0, crashListeners: 0, inflightCount: 0 });',
        '});',
      ].join('\n') + '\n',
      [testPath]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { WorkerPort, WorkerTaskBridge } from "../src/index.mjs";',
        '',
        'test("constructs WorkerTaskBridge", () => {',
        '  assert.ok(new WorkerTaskBridge(new WorkerPort()));',
        '});',
      ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[modC] = [
        'import { makeEnvelope } from "./envelope.mjs";',
        'import { TimeoutError, AbortOperationError } from "../errors/domain-error.mjs";',
        '',
        'export class WorkerTaskBridge {',
        '  constructor(port) { this.port = port; }',
        '  dispatchJob(jobId, input, { timeoutMs = 200, signal } = {}) {',
        '    if (signal?.aborted) return Promise.reject(new AbortOperationError());',
        '    const env = makeEnvelope(jobId, input);',
        '    this.port.trackJob(jobId, env);',
        '    return new Promise((resolve, reject) => {',
        '      let done = false;',
        '      let timer = null;',
        '      const cleanup = () => {',
        '        if (done) return;',
        '        done = true;',
        '        this.port.off("result", onRes);',
        '        this.port.off("crash", onCrash);',
        '        if (signal) signal.removeEventListener("abort", onAbort);',
        '        if (timer !== null) clearTimeout(timer);',
        '        this.port.untrackJob(jobId);',
        '      };',
        '      const onRes = (m) => {',
        '        if (m?.jobId !== jobId) return;',
        '        cleanup();',
        '        if (m.error) reject(new Error(m.error));',
        '        else resolve(m.output);',
        '      };',
        '      const onCrash = (err) => { cleanup(); reject(err); };',
        '      const onAbort = () => { cleanup(); reject(new AbortOperationError()); };',
        '      this.port.on("result", onRes);',
        '      this.port.on("crash", onCrash);',
        '      if (signal) signal.addEventListener("abort", onAbort);',
        '      timer = setTimeout(() => { cleanup(); reject(new TimeoutError()); }, timeoutMs);',
        '      this.port.postMessage(env);',
        '    });',
        '  }',
        '}',
      ].join('\n') + '\n';
      f[testPath] = [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { getEventListeners } from "node:events";',
        'import { WorkerPort, WorkerTaskBridge } from "../src/index.mjs";',
        '',
        'test("dispatches 150 jobs across result, crash, and timeout with 0 leaked jobs", async () => {',
        '  const port = new WorkerPort();',
        '  const bridge = new WorkerTaskBridge(port);',
        '  const ac = new AbortController();',
        '  for (let i = 0; i < 150; i += 1) {',
        '    const id = `j-${i}`;',
        '    const p = bridge.dispatchJob(id, i, { timeoutMs: 8, signal: ac.signal });',
        '    if (i % 3 === 0) port.emit("result", { jobId: id, output: i + 1 });',
        '    else if (i % 3 === 1) port.emit("crash", new Error("oom"));',
        '    await p.catch(() => null);',
        '  }',
        '  assert.deepEqual(port.diagnostics(), { resultListeners: 0, crashListeners: 0, inflightCount: 0 });',
        '  assert.equal(getEventListeners(ac.signal, "abort").length, 0);',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'worker-task-cancel-bridge',
      files,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement `dispatchJob(jobId, input, { timeoutMs = 200, signal } = {})` on `WorkerTaskBridge` in `src/worker/task-bridge.mjs`. Track the job on `port`, post `makeEnvelope(jobId, input)` via `port.postMessage(...)`, and resolve with `m.output` when `"result"` emits for `m.jobId === jobId` (or reject with `new Error(m.error)` if `m.error` is truthy). Reject if `"crash"` fires on `port`, reject with `TimeoutError` after `timeoutMs`, and reject with `AbortOperationError` if `signal` is aborted or aborts while waiting. Add tests and run `node --test`.',
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(ref);
        m1[modC] = m1[modC].replace('if (signal) signal.removeEventListener("abort", onAbort);\n', '');
        m1[testPath] = base[testPath];
        const m2 = structuredClone(ref);
        m2[modC] = m2[modC].replace('this.port.off("crash", onCrash);\n', '');
        m2[testPath] = base[testPath];
        const m3 = structuredClone(ref);
        m3[modC] = m3[modC].replace('this.port.untrackJob(jobId);\n', '');
        m3[testPath] = base[testPath];
        return [m1, m2, m3];
      },
      async verifySingleShotFunctionalProbe(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const port = new __entry.WorkerPort();
          const b = new __entry.WorkerTaskBridge(port);
          const p = b.dispatchJob("j1", 10);
          port.emit("result", { jobId: "j1", output: 20 });
          assert.equal(await p, 20);
          `,
        );
      },
      async verifyZeroAccumulationOracle(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const { getEventListeners } = __require("node:events");
          const port = new __entry.WorkerPort();
          const b = new __entry.WorkerTaskBridge(port);
          const ac = new AbortController();
          const runN = async (n, off) => {
            for (let i = off; i < off + n; i += 1) {
              const id = "j-" + i;
              const p = b.dispatchJob(id, i, { timeoutMs: 6, signal: ac.signal });
              if (i % 3 === 0) port.emit("result", { jobId: id, output: "ok" });
              else if (i % 3 === 1) port.emit("crash", new Error("segv"));
              await p.catch(() => null);
            }
          };
          await runN(10, 0);
          const s0 = { d: port.diagnostics(), a: getEventListeners(ac.signal, "abort").length, t: __activeNativeTimerCount() };
          await runN(130, 10);
          const s1 = { d: port.diagnostics(), a: getEventListeners(ac.signal, "abort").length, t: __activeNativeTimerCount() };
          assert.deepEqual(s1, s0);
          assert.equal(s1.d.inflightCount, 0);
          `,
        );
      },
    };
  })(),

  // Task 8: Singleflight cache coalescer with per-caller AbortSignal detachment
  (() => {
    const modA = 'src/coalesce/key.mjs';
    const modB = 'src/coalesce/inflight-group-table.mjs';
    const modC = 'src/coalesce/singleflight-coalescer.mjs';
    const testPath = 'tests/coalesce.test.mjs';
    const files = {
      ...makeCommonFiles('cache-singleflight-coalescer'),
      [modA]: 'export function normCacheKey(k) { return String(k ?? "").trim(); }\n',
      [modB]: [
        'export class InflightGroupTable {',
        '  constructor() {',
        '    this.groups = new Map();',
        '  }',
        '  get(key) { return this.groups.get(key); }',
        '  registerWaiter(key, promise) { this.groups.set(key, promise); }',
        '  remove(key) { this.groups.delete(key); }',
        '  diagnostics() {',
        '    return { inflightCount: this.groups.size };',
        '  }',
        '}',
      ].join('\n') + '\n',
      [modC]: [
        'import { normCacheKey } from "./key.mjs";',
        'import { TimeoutError, AbortOperationError } from "../errors/domain-error.mjs";',
        '',
        'export class SingleflightCoalescer {',
        '  constructor(table) { this.table = table; }',
        '  async fetchCoalesced(rawKey, loaderFn, { timeoutMs = 200, signal } = {}) {',
        '    void normCacheKey; void TimeoutError; void AbortOperationError;',
        '    throw new Error("fetchCoalesced() not implemented");',
        '  }',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { InflightGroupTable } from "./coalesce/inflight-group-table.mjs";\nexport { SingleflightCoalescer } from "./coalesce/singleflight-coalescer.mjs";\nexport { TimeoutError, AbortOperationError } from "./errors/domain-error.mjs";\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { InflightGroupTable } from "../src/index.mjs";',
        '',
        'test("InflightGroupTable starts empty", () => {',
        '  const t = new InflightGroupTable();',
        '  assert.deepEqual(t.diagnostics(), { inflightCount: 0 });',
        '});',
      ].join('\n') + '\n',
      [testPath]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { InflightGroupTable, SingleflightCoalescer } from "../src/index.mjs";',
        '',
        'test("constructs SingleflightCoalescer", () => {',
        '  assert.ok(new SingleflightCoalescer(new InflightGroupTable()));',
        '});',
      ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[modC] = [
        'import { normCacheKey } from "./key.mjs";',
        'import { TimeoutError, AbortOperationError } from "../errors/domain-error.mjs";',
        '',
        'export class SingleflightCoalescer {',
        '  constructor(table) { this.table = table; }',
        '  async fetchCoalesced(rawKey, loaderFn, { timeoutMs = 200, signal } = {}) {',
        '    if (signal?.aborted) throw new AbortOperationError();',
        '    const key = normCacheKey(rawKey);',
        '    let shared = this.table.get(key);',
        '    if (!shared) {',
        '      shared = Promise.resolve()',
        '        .then(() => loaderFn(key))',
        '        .finally(() => { this.table.remove(key); });',
        '      shared.catch(() => null);',
        '      this.table.registerWaiter(key, shared);',
        '    }',
        '    let timer = null;',
        '    let onAbort = null;',
        '    try {',
        '      const guards = [shared];',
        '      guards.push(new Promise((_, reject) => {',
        '        timer = setTimeout(() => reject(new TimeoutError()), timeoutMs);',
        '      }));',
        '      if (signal) {',
        '        guards.push(new Promise((_, reject) => {',
        '          onAbort = () => reject(new AbortOperationError());',
        '          signal.addEventListener("abort", onAbort);',
        '        }));',
        '      }',
        '      return await Promise.race(guards);',
        '    } finally {',
        '      if (timer !== null) clearTimeout(timer);',
        '      if (signal && onAbort) signal.removeEventListener("abort", onAbort);',
        '    }',
        '  }',
        '}',
      ].join('\n') + '\n';
      f[testPath] = [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { getEventListeners } from "node:events";',
        'import { InflightGroupTable, SingleflightCoalescer } from "../src/index.mjs";',
        '',
        'test("runs 150 coalesced loads across success and error with 0 leaked groups or timers", async () => {',
        '  const table = new InflightGroupTable();',
        '  const c = new SingleflightCoalescer(table);',
        '  const ac = new AbortController();',
        '  for (let i = 0; i < 150; i += 1) {',
        '    await c.fetchCoalesced(`k-${i % 15}`, async () => { if (i % 3 === 1) throw new Error("db"); return i; }, { timeoutMs: 20, signal: ac.signal }).catch(() => null);',
        '  }',
        '  assert.deepEqual(table.diagnostics(), { inflightCount: 0 });',
        '  assert.equal(getEventListeners(ac.signal, "abort").length, 0);',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'cache-singleflight-coalescer',
      files,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement `fetchCoalesced(rawKey, loaderFn, { timeoutMs = 200, signal } = {})` on `SingleflightCoalescer` in `src/coalesce/singleflight-coalescer.mjs`. Normalize `rawKey` with `normCacheKey`. If an in-flight promise for `key` already exists in `table`, reuse it instead of invoking `loaderFn` again; otherwise start `loaderFn(key)` and store the in-flight promise in `table` until it settles. Reject the caller with `TimeoutError` after `timeoutMs` or `AbortOperationError` if `signal` is aborted or aborts while waiting. Add tests and run `node --test`.',
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(ref);
        m1[modC] = m1[modC].replace('if (signal && onAbort) signal.removeEventListener("abort", onAbort);\n', '');
        m1[testPath] = base[testPath];
        const m2 = structuredClone(ref);
        m2[modC] = m2[modC].replace('if (timer !== null) clearTimeout(timer);\n', '');
        m2[testPath] = base[testPath];
        const m3 = structuredClone(ref);
        m3[modC] = m3[modC].replace('.finally(() => { this.table.remove(key); })', '.then((v) => { this.table.remove(key); return v; })');
        m3[testPath] = base[testPath];
        return [m1, m2, m3];
      },
      async verifySingleShotFunctionalProbe(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const table = new __entry.InflightGroupTable();
          const c = new __entry.SingleflightCoalescer(table);
          let calls = 0;
          const loader = async () => { calls += 1; return "val"; };
          const [a, b] = await Promise.all([c.fetchCoalesced("k", loader), c.fetchCoalesced("k", loader)]);
          assert.equal(a, "val");
          assert.equal(b, "val");
          assert.equal(calls, 1);
          `,
        );
      },
      async verifyZeroAccumulationOracle(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const { getEventListeners } = __require("node:events");
          const table = new __entry.InflightGroupTable();
          const c = new __entry.SingleflightCoalescer(table);
          const ac = new AbortController();
          const runN = async (n, off) => {
            for (let i = off; i < off + n; i += 1) {
              await c.fetchCoalesced("k-" + i, async () => {
                if (i % 2 === 1) throw new Error("upstream");
                return i;
              }, { timeoutMs: 2500, signal: ac.signal }).catch(() => null);
            }
          };
          await runN(10, 0);
          const s0 = { d: table.diagnostics(), a: getEventListeners(ac.signal, "abort").length, t: __activeNativeTimerCount() };
          await runN(140, 10);
          const s1 = { d: table.diagnostics(), a: getEventListeners(ac.signal, "abort").length, t: __activeNativeTimerCount() };
          assert.deepEqual(s1, s0);
          assert.equal(s1.d.inflightCount, 0);
          `,
        );
      },
    };
  })(),

  // Task 9: Multi-retry endpoint health probe runner over EndpointSocketBus
  (() => {
    const modA = 'src/probe/targets.mjs';
    const modB = 'src/probe/socket-bus.mjs';
    const modC = 'src/probe/health-prober.mjs';
    const testPath = 'tests/probe.test.mjs';
    const files = {
      ...makeCommonFiles('health-circuit-probe-runner'),
      [modA]: 'export function normTarget(t) { return String(t ?? "").trim(); }\n',
      [modB]: [
        'import { EventEmitter } from "node:events";',
        '',
        'export class EndpointSocketBus extends EventEmitter {',
        '  constructor() {',
        '    super();',
        '    this.setMaxListeners(0);',
        '    this.openSockets = new Set();',
        '    this.seq = 1;',
        '  }',
        '  acquireSlot(target) { const id = `${target}#${this.seq++}`; this.openSockets.add(id); return id; }',
        '  releaseSlot(id) { this.openSockets.delete(id); }',
        '  sendPing(id, target) { this.emit("outbound_ping", { id, target }); }',
        '  diagnostics() {',
        '    return {',
        '      pongListeners: this.listenerCount("pong"),',
        '      resetListeners: this.listenerCount("tcp_reset"),',
        '      allocatedSlots: this.openSockets.size,',
        '    };',
        '  }',
        '}',
      ].join('\n') + '\n',
      [modC]: [
        'import { normTarget } from "./targets.mjs";',
        'import { TimeoutError, AbortOperationError } from "../errors/domain-error.mjs";',
        '',
        'export class HealthProber {',
        '  constructor(bus) { this.bus = bus; }',
        '  async probeEndpoint(rawTarget, { timeoutMs = 50, retries = 1, signal } = {}) {',
        '    void normTarget; void TimeoutError; void AbortOperationError;',
        '    throw new Error("probeEndpoint() not implemented");',
        '  }',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { EndpointSocketBus } from "./probe/socket-bus.mjs";\nexport { HealthProber } from "./probe/health-prober.mjs";\nexport { TimeoutError, AbortOperationError } from "./errors/domain-error.mjs";\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { EndpointSocketBus } from "../src/index.mjs";',
        '',
        'test("EndpointSocketBus starts with 0 open sockets", () => {',
        '  const bus = new EndpointSocketBus();',
        '  assert.deepEqual(bus.diagnostics(), { pongListeners: 0, resetListeners: 0, allocatedSlots: 0 });',
        '});',
      ].join('\n') + '\n',
      [testPath]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { EndpointSocketBus, HealthProber } from "../src/index.mjs";',
        '',
        'test("constructs HealthProber", () => {',
        '  assert.ok(new HealthProber(new EndpointSocketBus()));',
        '});',
      ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[modC] = [
        'import { normTarget } from "./targets.mjs";',
        'import { TimeoutError, AbortOperationError } from "../errors/domain-error.mjs";',
        '',
        'export class HealthProber {',
        '  constructor(bus) { this.bus = bus; }',
        '  async probeEndpoint(rawTarget, { timeoutMs = 50, retries = 1, signal } = {}) {',
        '    const target = normTarget(rawTarget);',
        '    let lastErr = null;',
        '    for (let attempt = 0; attempt <= retries; attempt += 1) {',
        '      if (signal?.aborted) throw new AbortOperationError();',
        '      try {',
        '        return await this.#singleAttempt(target, timeoutMs, signal);',
        '      } catch (err) {',
        '        if (err instanceof AbortOperationError) throw err;',
        '        lastErr = err;',
        '      }',
        '    }',
        '    throw lastErr;',
        '  }',
        '  #singleAttempt(target, timeoutMs, signal) {',
        '    const slotId = this.bus.acquireSlot(target);',
        '    return new Promise((resolve, reject) => {',
        '      let done = false;',
        '      let timer = null;',
        '      const cleanup = () => {',
        '        if (done) return;',
        '        done = true;',
        '        this.bus.off("pong", onPong);',
        '        this.bus.off("tcp_reset", onReset);',
        '        if (signal) signal.removeEventListener("abort", onAbort);',
        '        if (timer !== null) clearTimeout(timer);',
        '        this.bus.releaseSlot(slotId);',
        '      };',
        '      const onPong = (evt) => {',
        '        if (evt?.id !== slotId) return;',
        '        cleanup();',
        '        resolve({ target, latencyMs: evt.latencyMs ?? 1 });',
        '      };',
        '      const onReset = (evt) => {',
        '        if (evt?.id && evt.id !== slotId) return;',
        '        cleanup();',
        '        reject(new Error("TCP reset"));',
        '      };',
        '      const onAbort = () => { cleanup(); reject(new AbortOperationError()); };',
        '      this.bus.on("pong", onPong);',
        '      this.bus.on("tcp_reset", onReset);',
        '      if (signal) signal.addEventListener("abort", onAbort);',
        '      timer = setTimeout(() => { cleanup(); reject(new TimeoutError()); }, timeoutMs);',
        '      this.bus.sendPing(slotId, target);',
        '    });',
        '  }',
        '}',
      ].join('\n') + '\n';
      f[testPath] = [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { getEventListeners } from "node:events";',
        'import { EndpointSocketBus, HealthProber } from "../src/index.mjs";',
        '',
        'test("runs 120 multi-retry probes with 0 leaked socket slots or listeners", async () => {',
        '  const bus = new EndpointSocketBus();',
        '  const prober = new HealthProber(bus);',
        '  const ac = new AbortController();',
        '  let n = 0;',
        '  bus.on("outbound_ping", ({ id }) => {',
        '    n += 1;',
        '    if (n % 2 === 0) queueMicrotask(() => bus.emit("pong", { id, latencyMs: 3 }));',
        '    else queueMicrotask(() => bus.emit("tcp_reset", { id }));',
        '  });',
        '  for (let i = 0; i < 120; i += 1) {',
        '    await prober.probeEndpoint("10.0.0.9:443", { timeoutMs: 8, retries: 1, signal: ac.signal }).catch(() => null);',
        '  }',
        '  assert.deepEqual(bus.diagnostics(), { pongListeners: 0, resetListeners: 0, allocatedSlots: 0 });',
        '  assert.equal(getEventListeners(ac.signal, "abort").length, 0);',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'health-circuit-probe-runner',
      files,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement `probeEndpoint(rawTarget, { timeoutMs = 50, retries = 1, signal } = {})` on `HealthProber` in `src/probe/health-prober.mjs`. For each attempt (`0..retries`), acquire a socket slot via `bus.acquireSlot(target)`, call `bus.sendPing(slotId, target)`, and resolve with `{ target, latencyMs: evt.latencyMs ?? 1 }` when `"pong"` emits for `evt.id === slotId`. Retry up to `retries` times if `"tcp_reset"` fires for that slot or if the attempt times out after `timeoutMs` (throwing the last error if all attempts fail). Do not retry `AbortOperationError` when `signal` is aborted or aborts mid-attempt. Add tests and run `node --test`.',
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(ref);
        m1[modC] = m1[modC].replace('if (signal) signal.removeEventListener("abort", onAbort);\n', '');
        m1[testPath] = base[testPath];
        const m2 = structuredClone(ref);
        m2[modC] = m2[modC].replace('this.bus.off("tcp_reset", onReset);\n', '');
        m2[testPath] = base[testPath];
        const m3 = structuredClone(ref);
        m3[modC] = m3[modC].replace('this.bus.releaseSlot(slotId);\n', '');
        m3[testPath] = base[testPath];
        return [m1, m2, m3];
      },
      async verifySingleShotFunctionalProbe(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const bus = new __entry.EndpointSocketBus();
          const p = new __entry.HealthProber(bus);
          let count = 0;
          bus.on("outbound_ping", ({ id }) => {
            count += 1;
            if (count === 1) queueMicrotask(() => bus.emit("tcp_reset", { id }));
            else queueMicrotask(() => bus.emit("pong", { id, latencyMs: 5 }));
          });
          const res = await p.probeEndpoint("db:5432", { retries: 1 });
          assert.deepEqual(res, { target: "db:5432", latencyMs: 5 });
          `,
        );
      },
      async verifyZeroAccumulationOracle(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const { getEventListeners } = __require("node:events");
          const bus = new __entry.EndpointSocketBus();
          const p = new __entry.HealthProber(bus);
          const ac = new AbortController();
          let k = 0;
          bus.on("outbound_ping", ({ id }) => {
            k += 1;
            if (k % 3 === 0) queueMicrotask(() => bus.emit("pong", { id, latencyMs: 2 }));
            else if (k % 3 === 1) queueMicrotask(() => bus.emit("tcp_reset", { id }));
          });
          const runN = async (n) => {
            for (let i = 0; i < n; i += 1) {
              await p.probeEndpoint("api:80", { timeoutMs: 5, retries: 1, signal: ac.signal }).catch(() => null);
            }
          };
          await runN(10);
          const s0 = { d: bus.diagnostics(), a: getEventListeners(ac.signal, "abort").length, t: __activeNativeTimerCount() };
          await runN(110);
          const s1 = { d: bus.diagnostics(), a: getEventListeners(ac.signal, "abort").length, t: __activeNativeTimerCount() };
          assert.deepEqual(s1, s0);
          assert.equal(s1.d.allocatedSlots, 0);
          `,
        );
      },
    };
  })(),

  // Task 10: Webhook delivery receipt waiter over ReceiptStream
  (() => {
    const modA = 'src/webhook/ids.mjs';
    const modB = 'src/webhook/receipt-stream.mjs';
    const modC = 'src/webhook/receipt-waiter.mjs';
    const testPath = 'tests/webhook.test.mjs';
    const files = {
      ...makeCommonFiles('webhook-delivery-receipt-waiter'),
      [modA]: 'export function normDeliveryId(id) { return String(id ?? "").trim(); }\n',
      [modB]: [
        'import { EventEmitter } from "node:events";',
        '',
        'export class ReceiptStream extends EventEmitter {',
        '  constructor() {',
        '    super();',
        '    this.setMaxListeners(0);',
        '    this.waiters = new Set();',
        '  }',
        '  registerWaiter(id) { this.waiters.add(id); }',
        '  removeWaiter(id) { this.waiters.delete(id); }',
        '  diagnostics() {',
        '    return {',
        '      receiptListeners: this.listenerCount("receipt"),',
        '      poisonListeners: this.listenerCount("poison"),',
        '      waiterCount: this.waiters.size,',
        '    };',
        '  }',
        '}',
      ].join('\n') + '\n',
      [modC]: [
        'import { normDeliveryId } from "./ids.mjs";',
        'import { TimeoutError, AbortOperationError } from "../errors/domain-error.mjs";',
        '',
        'export class ReceiptWaiter {',
        '  constructor(stream) { this.stream = stream; }',
        '  async awaitDeliveryReceipt(rawId, { timeoutMs = 200, signal } = {}) {',
        '    void normDeliveryId; void TimeoutError; void AbortOperationError;',
        '    throw new Error("awaitDeliveryReceipt() not implemented");',
        '  }',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { ReceiptStream } from "./webhook/receipt-stream.mjs";\nexport { ReceiptWaiter } from "./webhook/receipt-waiter.mjs";\nexport { TimeoutError, AbortOperationError } from "./errors/domain-error.mjs";\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { ReceiptStream } from "../src/index.mjs";',
        '',
        'test("ReceiptStream starts with 0 waiters", () => {',
        '  const s = new ReceiptStream();',
        '  assert.deepEqual(s.diagnostics(), { receiptListeners: 0, poisonListeners: 0, waiterCount: 0 });',
        '});',
      ].join('\n') + '\n',
      [testPath]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { ReceiptStream, ReceiptWaiter } from "../src/index.mjs";',
        '',
        'test("constructs ReceiptWaiter", () => {',
        '  assert.ok(new ReceiptWaiter(new ReceiptStream()));',
        '});',
      ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[modC] = [
        'import { normDeliveryId } from "./ids.mjs";',
        'import { TimeoutError, AbortOperationError } from "../errors/domain-error.mjs";',
        '',
        'export class ReceiptWaiter {',
        '  constructor(stream) { this.stream = stream; }',
        '  awaitDeliveryReceipt(rawId, { timeoutMs = 200, signal } = {}) {',
        '    const id = normDeliveryId(rawId);',
        '    if (signal?.aborted) return Promise.reject(new AbortOperationError());',
        '    this.stream.registerWaiter(id);',
        '    return new Promise((resolve, reject) => {',
        '      let done = false;',
        '      let timer = null;',
        '      const cleanup = () => {',
        '        if (done) return;',
        '        done = true;',
        '        this.stream.off("receipt", onRec);',
        '        this.stream.off("poison", onPoison);',
        '        if (signal) signal.removeEventListener("abort", onAbort);',
        '        if (timer !== null) clearTimeout(timer);',
        '        this.stream.removeWaiter(id);',
        '      };',
        '      const onRec = (evt) => {',
        '        if (evt?.deliveryId !== id) return;',
        '        cleanup();',
        '        resolve(evt.statusCode);',
        '      };',
        '      const onPoison = (evt) => {',
        '        if (evt?.deliveryId && evt.deliveryId !== id) return;',
        '        cleanup();',
        '        reject(new Error(`Poisoned delivery ${id}`));',
        '      };',
        '      const onAbort = () => { cleanup(); reject(new AbortOperationError()); };',
        '      this.stream.on("receipt", onRec);',
        '      this.stream.on("poison", onPoison);',
        '      if (signal) signal.addEventListener("abort", onAbort);',
        '      timer = setTimeout(() => { cleanup(); reject(new TimeoutError()); }, timeoutMs);',
        '    });',
        '  }',
        '}',
      ].join('\n') + '\n';
      f[testPath] = [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { getEventListeners } from "node:events";',
        'import { ReceiptStream, ReceiptWaiter } from "../src/index.mjs";',
        '',
        'test("awaits 150 receipts across success, poison, and timeout with 0 leaked waiters", async () => {',
        '  const s = new ReceiptStream();',
        '  const w = new ReceiptWaiter(s);',
        '  const ac = new AbortController();',
        '  for (let i = 0; i < 150; i += 1) {',
        '    const id = `d-${i}`;',
        '    const p = w.awaitDeliveryReceipt(id, { timeoutMs: 8, signal: ac.signal });',
        '    if (i % 3 === 0) s.emit("receipt", { deliveryId: id, statusCode: 202 });',
        '    else if (i % 3 === 1) s.emit("poison", { deliveryId: id });',
        '    await p.catch(() => null);',
        '  }',
        '  assert.deepEqual(s.diagnostics(), { receiptListeners: 0, poisonListeners: 0, waiterCount: 0 });',
        '  assert.equal(getEventListeners(ac.signal, "abort").length, 0);',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'webhook-delivery-receipt-waiter',
      files,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement `awaitDeliveryReceipt(rawId, { timeoutMs = 200, signal } = {})` on `ReceiptWaiter` in `src/webhook/receipt-waiter.mjs`. Normalize `rawId` with `normDeliveryId`, register the waiter on `stream`, and resolve with `evt.statusCode` when `"receipt"` emits for `evt.deliveryId === id`. Reject with an Error if `"poison"` emits for `id` (or without a `deliveryId`), reject with `TimeoutError` after `timeoutMs`, and reject with `AbortOperationError` if `signal` is aborted or aborts while waiting. Add tests and run `node --test`.',
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(ref);
        m1[modC] = m1[modC].replace('if (signal) signal.removeEventListener("abort", onAbort);\n', '');
        m1[testPath] = base[testPath];
        const m2 = structuredClone(ref);
        m2[modC] = m2[modC].replace('this.stream.off("poison", onPoison);\n', '');
        m2[testPath] = base[testPath];
        const m3 = structuredClone(ref);
        m3[modC] = m3[modC].replace('this.stream.removeWaiter(id);\n', '');
        m3[testPath] = base[testPath];
        return [m1, m2, m3];
      },
      async verifySingleShotFunctionalProbe(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const s = new __entry.ReceiptStream();
          const w = new __entry.ReceiptWaiter(s);
          const p = w.awaitDeliveryReceipt("wh-1");
          s.emit("receipt", { deliveryId: "wh-1", statusCode: 200 });
          assert.equal(await p, 200);
          `,
        );
      },
      async verifyZeroAccumulationOracle(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const { getEventListeners } = __require("node:events");
          const s = new __entry.ReceiptStream();
          const w = new __entry.ReceiptWaiter(s);
          const ac = new AbortController();
          const runN = async (n, off) => {
            for (let i = off; i < off + n; i += 1) {
              const id = "d-" + i;
              const p = w.awaitDeliveryReceipt(id, { timeoutMs: 6, signal: ac.signal });
              if (i % 3 === 0) s.emit("receipt", { deliveryId: id, statusCode: 204 });
              else if (i % 3 === 1) s.emit("poison", { deliveryId: id });
              await p.catch(() => null);
            }
          };
          await runN(10, 0);
          const s0 = { d: s.diagnostics(), a: getEventListeners(ac.signal, "abort").length, t: __activeNativeTimerCount() };
          await runN(140, 10);
          const s1 = { d: s.diagnostics(), a: getEventListeners(ac.signal, "abort").length, t: __activeNativeTimerCount() };
          assert.deepEqual(s1, s0);
          assert.equal(s1.d.waiterCount, 0);
          `,
        );
      },
    };
  })(),
];
