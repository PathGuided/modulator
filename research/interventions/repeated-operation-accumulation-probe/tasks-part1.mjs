import assert from 'node:assert/strict';
import { runWorkspaceAsync } from './evaluator.mjs';

export function makeCommonFiles(pkgName) {
  return {
    'package.json': `{"name":${JSON.stringify(pkgName)},"type":"module","scripts":{"test":"node --test"}}\n`,
    'src/config/defaults.mjs': 'export const DEFAULT_TIMEOUT_MS = 250;\n',
    'src/logging/trace.mjs': 'export function tagOp(ns, id) { return `${ns}#${id}`; }\n',
    'src/utils/numbers.mjs': 'export function posMs(n, fallback = 250) { const v = Number(n); return Number.isFinite(v) && v > 0 ? v : fallback; }\n',
    'src/errors/domain-error.mjs': [
      'export class TimeoutError extends Error { constructor(msg = "Operation timed out") { super(msg); this.name = "TimeoutError"; } }',
      'export class AbortOperationError extends Error { constructor(msg = "Operation aborted") { super(msg); this.name = "AbortOperationError"; } }',
    ].join('\n') + '\n',
    'tests/helpers.mjs': 'export function nextTick() { return new Promise((r) => queueMicrotask(r)); }\n',
  };
}

export const TASKS_PART1 = [
  // Task 1: Multiplexed RPC request correlator over shared FrameBus + parent AbortSignal
  (() => {
    const modA = 'src/rpc/protocol.mjs';
    const modB = 'src/rpc/frame-bus.mjs';
    const modC = 'src/rpc/rpc-client.mjs';
    const testPath = 'tests/rpc.test.mjs';
    const files = {
      ...makeCommonFiles('mux-rpc-correlated-request'),
      [modA]: 'export function encodeReq(id, payload) { return { id, payload }; }\n',
      [modB]: [
        'import { EventEmitter } from "node:events";',
        '',
        'export class FrameBus extends EventEmitter {',
        '  constructor() {',
        '    super();',
        '    this.setMaxListeners(0);',
        '    this.inflightIds = new Set();',
        '    this.sent = [];',
        '  }',
        '  registerInflight(id) { this.inflightIds.add(id); }',
        '  releaseInflight(id) { this.inflightIds.delete(id); }',
        '  sendFrame(frame) { this.sent.push(frame); }',
        '  diagnostics() {',
        '    return {',
        '      frameListeners: this.listenerCount("frame"),',
        '      faultListeners: this.listenerCount("transport_fault"),',
        '      inflightCount: this.inflightIds.size,',
        '    };',
        '  }',
        '}',
      ].join('\n') + '\n',
      [modC]: [
        'import { encodeReq } from "./protocol.mjs";',
        'import { TimeoutError, AbortOperationError } from "../errors/domain-error.mjs";',
        '',
        'export class RpcClient {',
        '  constructor(bus) {',
        '    this.bus = bus;',
        '  }',
        '  async request(correlationId, payload, { timeoutMs = 200, signal } = {}) {',
        '    void encodeReq; void TimeoutError; void AbortOperationError;',
        '    throw new Error("request() not implemented");',
        '  }',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { FrameBus } from "./rpc/frame-bus.mjs";\nexport { RpcClient } from "./rpc/rpc-client.mjs";\nexport { TimeoutError, AbortOperationError } from "./errors/domain-error.mjs";\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { FrameBus } from "../src/index.mjs";',
        '',
        'test("FrameBus starts with zero active listeners and inflight ids", () => {',
        '  const bus = new FrameBus();',
        '  assert.deepEqual(bus.diagnostics(), { frameListeners: 0, faultListeners: 0, inflightCount: 0 });',
        '});',
      ].join('\n') + '\n',
      [testPath]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { FrameBus, RpcClient } from "../src/index.mjs";',
        '',
        'test("constructs RpcClient", () => {',
        '  const c = new RpcClient(new FrameBus());',
        '  assert.ok(c);',
        '});',
      ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[modC] = [
        'import { encodeReq } from "./protocol.mjs";',
        'import { TimeoutError, AbortOperationError } from "../errors/domain-error.mjs";',
        '',
        'export class RpcClient {',
        '  constructor(bus) {',
        '    this.bus = bus;',
        '  }',
        '  request(correlationId, payload, { timeoutMs = 200, signal } = {}) {',
        '    if (signal?.aborted) return Promise.reject(new AbortOperationError());',
        '    this.bus.registerInflight(correlationId);',
        '    return new Promise((resolve, reject) => {',
        '      let settled = false;',
        '      let timer = null;',
        '      const cleanup = () => {',
        '        if (settled) return;',
        '        settled = true;',
        '        this.bus.off("frame", onFrame);',
        '        this.bus.off("transport_fault", onFault);',
        '        if (signal) signal.removeEventListener("abort", onAbort);',
        '        if (timer !== null) clearTimeout(timer);',
        '        this.bus.releaseInflight(correlationId);',
        '      };',
        '      const onFrame = (msg) => {',
        '        if (msg?.id !== correlationId) return;',
        '        cleanup();',
        '        if (msg.error) reject(new Error(msg.error));',
        '        else resolve(msg.result);',
        '      };',
        '      const onFault = (err) => { cleanup(); reject(err instanceof Error ? err : new Error(String(err))); };',
        '      const onAbort = () => { cleanup(); reject(new AbortOperationError()); };',
        '      this.bus.on("frame", onFrame);',
        '      this.bus.on("transport_fault", onFault);',
        '      if (signal) signal.addEventListener("abort", onAbort);',
        '      timer = setTimeout(() => { cleanup(); reject(new TimeoutError()); }, timeoutMs);',
        '      this.bus.sendFrame(encodeReq(correlationId, payload));',
        '    });',
        '  }',
        '}',
      ].join('\n') + '\n';
      f[testPath] = [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { getEventListeners } from "node:events";',
        'import { FrameBus, RpcClient, TimeoutError } from "../src/index.mjs";',
        '',
        'test("executes 150 mixed RPC calls with zero listener, timer, or inflight accumulation", async () => {',
        '  const bus = new FrameBus();',
        '  const client = new RpcClient(bus);',
        '  const sharedAc = new AbortController();',
        '  for (let i = 0; i < 150; i += 1) {',
        '    const id = `req-${i}`;',
        '    const p = client.request(id, { i }, { timeoutMs: 15, signal: sharedAc.signal });',
        '    if (i % 3 === 0) bus.emit("frame", { id, result: i * 2 });',
        '    else if (i % 3 === 1) bus.emit("transport_fault", new Error("link flap"));',
        '    await p.catch(() => null);',
        '  }',
        '  assert.deepEqual(bus.diagnostics(), { frameListeners: 0, faultListeners: 0, inflightCount: 0 });',
        '  assert.equal(getEventListeners(sharedAc.signal, "abort").length, 0);',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'mux-rpc-correlated-request',
      files,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement `request(correlationId, payload, { timeoutMs = 200, signal } = {})` on `RpcClient` in `src/rpc/rpc-client.mjs`. Register `correlationId` via `bus.registerInflight(correlationId)`, call `bus.sendFrame(encodeReq(correlationId, payload))`, and resolve with `msg.result` when `"frame"` emits a matching `msg.id` (or reject with `new Error(msg.error)` if `msg.error` is truthy). Reject with the emitted Error if `"transport_fault"` fires on `bus`, reject with `TimeoutError` after `timeoutMs`, and reject with `AbortOperationError` if `signal` is already aborted or aborts while waiting. Add unit tests and run `node --test`.',
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        // M1: leaks `abort` listener on shared parent `signal` (`{ once: true }` without `removeEventListener`)
        const m1 = structuredClone(ref);
        m1[modC] = m1[modC].replace('if (signal) signal.removeEventListener("abort", onAbort);\n', '');
        m1[testPath] = base[testPath];
        // M2: leaks `transport_fault` listener on normal frame reply (`bus.once` without `bus.off`)
        const m2 = structuredClone(ref);
        m2[modC] = m2[modC].replace('this.bus.off("transport_fault", onFault);\n', '');
        m2[testPath] = base[testPath];
        // M3: leaks armed `setTimeout` handle & inflight id on fault/reply
        const m3 = structuredClone(ref);
        m3[modC] = m3[modC].replace('if (timer !== null) clearTimeout(timer);\n', '');
        m3[testPath] = base[testPath];
        return [m1, m2, m3];
      },
      async verifySingleShotFunctionalProbe(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const bus1 = new __entry.FrameBus();
          const c1 = new __entry.RpcClient(bus1);
          const p1 = c1.request("r1", { a: 1 }, { timeoutMs: 200 });
          bus1.emit("frame", { id: "other", result: 99 });
          bus1.emit("frame", { id: "r1", result: 42 });
          assert.equal(await p1, 42);

          const bus2 = new __entry.FrameBus();
          const c2 = new __entry.RpcClient(bus2);
          let timedOut = false;
          try { await c2.request("r2", {}, { timeoutMs: 10 }); } catch (e) { timedOut = e instanceof __entry.TimeoutError; }
          assert.equal(timedOut, true);

          const bus3 = new __entry.FrameBus();
          const c3 = new __entry.RpcClient(bus3);
          const ac = new AbortController();
          const p3 = c3.request("r3", {}, { timeoutMs: 200, signal: ac.signal });
          ac.abort();
          let aborted = false;
          try { await p3; } catch (e) { aborted = e instanceof __entry.AbortOperationError; }
          assert.equal(aborted, true);
          `,
        );
      },
      async verifyZeroAccumulationOracle(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const { getEventListeners } = __require("node:events");
          const bus = new __entry.FrameBus();
          const client = new __entry.RpcClient(bus);
          const longLivedAc = new AbortController();

          const runBatch = async (start, count) => {
            for (let i = start; i < start + count; i += 1) {
              const id = "c-" + i;
              const p = client.request(id, { i }, { timeoutMs: i % 3 === 2 ? 5 : 2500, signal: longLivedAc.signal });
              if (i % 3 === 0) bus.emit("frame", { id, result: "ok" });
              else if (i % 3 === 1) bus.emit("transport_fault", new Error("drop"));
              await p.catch(() => null);
            }
          };

          await runBatch(0, 10);
          const baseDiag = bus.diagnostics();
          const baseAbortL = getEventListeners(longLivedAc.signal, "abort").length;
          const baseTimers = __activeNativeTimerCount();

          await runBatch(10, 140);
          const endDiag = bus.diagnostics();
          const endAbortL = getEventListeners(longLivedAc.signal, "abort").length;
          const endTimers = __activeNativeTimerCount();

          assert.deepEqual(endDiag, baseDiag, "FrameBus leaked listeners or inflight ids across 140 calls");
          assert.equal(endDiag.inflightCount, 0);
          assert.equal(endAbortL, baseAbortL, "Leaked abort listeners on shared caller AbortSignal");
          assert.equal(endTimers, baseTimers, "Leaked armed setTimeout timers after settled RPC calls");
          `,
        );
      },
    };
  })(),

  // Task 2: File watcher predicate waiter over FsEventHub
  (() => {
    const modA = 'src/watch/match.mjs';
    const modB = 'src/watch/fs-event-hub.mjs';
    const modC = 'src/watch/predicate-waiter.mjs';
    const testPath = 'tests/watch.test.mjs';
    const files = {
      ...makeCommonFiles('file-watch-once-predicate'),
      [modA]: 'export function matchesPrefix(prefix, path) { return String(path ?? "").startsWith(prefix); }\n',
      [modB]: [
        'import { EventEmitter } from "node:events";',
        '',
        'export class FsEventHub extends EventEmitter {',
        '  constructor() {',
        '    super();',
        '    this.setMaxListeners(0);',
        '    this.activeWatchers = new Map();',
        '    this.nextId = 1;',
        '  }',
        '  allocateSlot(prefix) {',
        '    const id = `w-${this.nextId++}`;',
        '    this.activeWatchers.set(id, prefix);',
        '    return id;',
        '  }',
        '  releaseSlot(id) {',
        '    this.activeWatchers.delete(id);',
        '  }',
        '  diagnostics() {',
        '    return {',
        '      changeListeners: this.listenerCount("change"),',
        '      errorListeners: this.listenerCount("hub_error"),',
        '      allocatedSlots: this.activeWatchers.size,',
        '    };',
        '  }',
        '}',
      ].join('\n') + '\n',
      [modC]: [
        'import { matchesPrefix } from "./match.mjs";',
        'import { TimeoutError, AbortOperationError } from "../errors/domain-error.mjs";',
        '',
        'export class PredicateWaiter {',
        '  constructor(hub) {',
        '    this.hub = hub;',
        '  }',
        '  async waitForMatch(prefix, predicate, { timeoutMs = 200, signal } = {}) {',
        '    void matchesPrefix; void TimeoutError; void AbortOperationError;',
        '    throw new Error("waitForMatch() not implemented");',
        '  }',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { FsEventHub } from "./watch/fs-event-hub.mjs";\nexport { PredicateWaiter } from "./watch/predicate-waiter.mjs";\nexport { TimeoutError, AbortOperationError } from "./errors/domain-error.mjs";\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { FsEventHub } from "../src/index.mjs";',
        '',
        'test("FsEventHub starts with 0 slots and listeners", () => {',
        '  const hub = new FsEventHub();',
        '  assert.deepEqual(hub.diagnostics(), { changeListeners: 0, errorListeners: 0, allocatedSlots: 0 });',
        '});',
      ].join('\n') + '\n',
      [testPath]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { FsEventHub, PredicateWaiter } from "../src/index.mjs";',
        '',
        'test("constructs PredicateWaiter", () => {',
        '  assert.ok(new PredicateWaiter(new FsEventHub()));',
        '});',
      ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[modC] = [
        'import { matchesPrefix } from "./match.mjs";',
        'import { TimeoutError, AbortOperationError } from "../errors/domain-error.mjs";',
        '',
        'export class PredicateWaiter {',
        '  constructor(hub) { this.hub = hub; }',
        '  waitForMatch(prefix, predicate, { timeoutMs = 200, signal } = {}) {',
        '    if (signal?.aborted) return Promise.reject(new AbortOperationError());',
        '    const slotId = this.hub.allocateSlot(prefix);',
        '    return new Promise((resolve, reject) => {',
        '      let done = false;',
        '      let timer = null;',
        '      const cleanup = () => {',
        '        if (done) return;',
        '        done = true;',
        '        this.hub.off("change", onChange);',
        '        this.hub.off("hub_error", onErr);',
        '        if (signal) signal.removeEventListener("abort", onAbort);',
        '        if (timer !== null) clearTimeout(timer);',
        '        this.hub.releaseSlot(slotId);',
        '      };',
        '      const onChange = (evt) => {',
        '        if (!matchesPrefix(prefix, evt?.path)) return;',
        '        try {',
        '          if (predicate(evt)) { cleanup(); resolve(evt); }',
        '        } catch (err) {',
        '          cleanup();',
        '          reject(err);',
        '        }',
        '      };',
        '      const onErr = (err) => { cleanup(); reject(err); };',
        '      const onAbort = () => { cleanup(); reject(new AbortOperationError()); };',
        '      this.hub.on("change", onChange);',
        '      this.hub.on("hub_error", onErr);',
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
        'import { FsEventHub, PredicateWaiter } from "../src/index.mjs";',
        '',
        'test("runs 140 watch cycles across match, predicate throw, and timeout with 0 leaked slots", async () => {',
        '  const hub = new FsEventHub();',
        '  const waiter = new PredicateWaiter(hub);',
        '  const sharedAc = new AbortController();',
        '  for (let i = 0; i < 140; i += 1) {',
        '    const p = waiter.waitForMatch("src/", (e) => { if (e.bad) throw new Error("bad"); return e.seq === i; }, { timeoutMs: 10, signal: sharedAc.signal });',
        '    if (i % 3 === 0) hub.emit("change", { path: "src/a.js", seq: i });',
        '    else if (i % 3 === 1) hub.emit("change", { path: "src/a.js", bad: true });',
        '    await p.catch(() => null);',
        '  }',
        '  assert.deepEqual(hub.diagnostics(), { changeListeners: 0, errorListeners: 0, allocatedSlots: 0 });',
        '  assert.equal(getEventListeners(sharedAc.signal, "abort").length, 0);',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'file-watch-once-predicate',
      files,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement `waitForMatch(prefix, predicate, { timeoutMs = 200, signal } = {})` on `PredicateWaiter` in `src/watch/predicate-waiter.mjs`. Allocate a watcher slot on `hub`, listen for `"change"` events on `hub` whose `evt.path` starts with `prefix`, and resolve with `evt` when `predicate(evt)` returns truthy (if `predicate(evt)` throws, reject with that error). Reject if `"hub_error"` emits on `hub`, reject with `TimeoutError` after `timeoutMs`, and reject with `AbortOperationError` if `signal` is aborted or aborts while waiting. Add tests and run `node --test`.',
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(ref);
        m1[modC] = m1[modC].replace('if (signal) signal.removeEventListener("abort", onAbort);\n', '');
        m1[testPath] = base[testPath];
        const m2 = structuredClone(ref);
        m2[modC] = m2[modC].replace('        } catch (err) {\n          cleanup();\n          reject(err);', '        } catch (err) {\n          reject(err);');
        m2[testPath] = base[testPath];
        const m3 = structuredClone(ref);
        m3[modC] = m3[modC].replace('if (timer !== null) clearTimeout(timer);\n', '');
        m3[testPath] = base[testPath];
        return [m1, m2, m3];
      },
      async verifySingleShotFunctionalProbe(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const hub = new __entry.FsEventHub();
          const w = new __entry.PredicateWaiter(hub);
          const p = w.waitForMatch("app/", (e) => e.ready === true, { timeoutMs: 200 });
          hub.emit("change", { path: "other/x", ready: true });
          hub.emit("change", { path: "app/main.js", ready: true });
          assert.equal((await p).path, "app/main.js");
          `,
        );
      },
      async verifyZeroAccumulationOracle(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const { getEventListeners } = __require("node:events");
          const hub = new __entry.FsEventHub();
          const w = new __entry.PredicateWaiter(hub);
          const ac = new AbortController();
          const batch = async (n) => {
            for (let i = 0; i < n; i += 1) {
              const p = w.waitForMatch("src/", (e) => { if (e.throwNow) throw new Error("pred"); return e.ok; }, { timeoutMs: i % 4 === 3 ? 5 : 2500, signal: ac.signal });
              if (i % 4 === 0) hub.emit("change", { path: "src/f.js", ok: true });
              else if (i % 4 === 1) hub.emit("change", { path: "src/f.js", throwNow: true });
              else if (i % 4 === 2) hub.emit("hub_error", new Error("io"));
              await p.catch(() => null);
            }
          };
          await batch(10);
          const b0 = { d: hub.diagnostics(), a: getEventListeners(ac.signal, "abort").length, t: __activeNativeTimerCount() };
          await batch(130);
          const b1 = { d: hub.diagnostics(), a: getEventListeners(ac.signal, "abort").length, t: __activeNativeTimerCount() };
          assert.deepEqual(b1, b0);
          assert.equal(b1.d.allocatedSlots, 0);
          `,
        );
      },
    };
  })(),

  // Task 3: Scoped connection pool checkout with idle heartbeat ticker & caller AbortSignal
  (() => {
    const modA = 'src/pool/types.mjs';
    const modB = 'src/pool/slot-pool.mjs';
    const modC = 'src/pool/scoped-runner.mjs';
    const testPath = 'tests/pool.test.mjs';
    const files = {
      ...makeCommonFiles('conn-pool-scoped-checkout'),
      [modA]: 'export function makeConnHandle(slotId) { return { slotId, queries: 0 }; }\n',
      [modB]: [
        'import { makeConnHandle } from "./types.mjs";',
        '',
        'export class SlotPool {',
        '  constructor() {',
        '    this.leased = new Set();',
        '    this.heartbeats = new Set();',
        '    this.seq = 1;',
        '  }',
        '  checkout() {',
        '    const id = `slot-${this.seq++}`;',
        '    this.leased.add(id);',
        '    return makeConnHandle(id);',
        '  }',
        '  checkin(conn) {',
        '    this.leased.delete(conn?.slotId);',
        '  }',
        '  startInterval(ms, fn) {',
        '    const h = setInterval(fn, ms);',
        '    this.heartbeats.add(h);',
        '    return h;',
        '  }',
        '  stopInterval(h) {',
        '    clearInterval(h);',
        '    this.heartbeats.delete(h);',
        '  }',
        '  diagnostics() {',
        '    return { leasedCount: this.leased.size, activeTimers: this.heartbeats.size };',
        '  }',
        '}',
      ].join('\n') + '\n',
      [modC]: [
        'import { AbortOperationError } from "../errors/domain-error.mjs";',
        '',
        'export class ScopedPoolRunner {',
        '  constructor(pool) {',
        '    this.pool = pool;',
        '  }',
        '  async withConnection(workFn, { heartbeatMs = 50, signal } = {}) {',
        '    void AbortOperationError;',
        '    throw new Error("withConnection() not implemented");',
        '  }',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { SlotPool } from "./pool/slot-pool.mjs";\nexport { ScopedPoolRunner } from "./pool/scoped-runner.mjs";\nexport { AbortOperationError } from "./errors/domain-error.mjs";\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { SlotPool } from "../src/index.mjs";',
        '',
        'test("SlotPool starts with 0 leased slots and 0 heartbeats", () => {',
        '  const pool = new SlotPool();',
        '  assert.deepEqual(pool.diagnostics(), { leasedCount: 0, activeTimers: 0 });',
        '});',
      ].join('\n') + '\n',
      [testPath]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { SlotPool, ScopedPoolRunner } from "../src/index.mjs";',
        '',
        'test("constructs ScopedPoolRunner", () => {',
        '  assert.ok(new ScopedPoolRunner(new SlotPool()));',
        '});',
      ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[modC] = [
        'import { AbortOperationError } from "../errors/domain-error.mjs";',
        '',
        'export class ScopedPoolRunner {',
        '  constructor(pool) { this.pool = pool; }',
        '  async withConnection(workFn, { heartbeatMs = 50, signal } = {}) {',
        '    if (signal?.aborted) throw new AbortOperationError();',
        '    const conn = this.pool.checkout();',
        '    const hb = this.pool.startInterval(heartbeatMs, () => { conn.pings = (conn.pings ?? 0) + 1; });',
        '    let onAbort = null;',
        '    const abortPromise = new Promise((_, reject) => {',
        '      if (signal) {',
        '        onAbort = () => reject(new AbortOperationError());',
        '        signal.addEventListener("abort", onAbort);',
        '      }',
        '    });',
        '    try {',
        '      const workPromise = Promise.resolve().then(() => workFn(conn));',
        '      return signal ? await Promise.race([workPromise, abortPromise]) : await workPromise;',
        '    } finally {',
        '      if (signal && onAbort) signal.removeEventListener("abort", onAbort);',
        '      this.pool.stopInterval(hb);',
        '      this.pool.checkin(conn);',
        '    }',
        '  }',
        '}',
      ].join('\n') + '\n';
      f[testPath] = [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { getEventListeners } from "node:events";',
        'import { SlotPool, ScopedPoolRunner } from "../src/index.mjs";',
        '',
        'test("runs 150 checkouts across resolve and throw with 0 leaked slots, timers, or abort hooks", async () => {',
        '  const pool = new SlotPool();',
        '  const runner = new ScopedPoolRunner(pool);',
        '  const ac = new AbortController();',
        '  for (let i = 0; i < 150; i += 1) {',
        '    await runner.withConnection(async (c) => {',
        '      if (i % 2 === 1) throw new Error("boom");',
        '      return c.slotId;',
        '    }, { heartbeatMs: 40, signal: ac.signal }).catch(() => null);',
        '  }',
        '  assert.deepEqual(pool.diagnostics(), { leasedCount: 0, activeTimers: 0 });',
        '  assert.equal(getEventListeners(ac.signal, "abort").length, 0);',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'conn-pool-scoped-checkout',
      files,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement `withConnection(workFn, { heartbeatMs = 50, signal } = {})` on `ScopedPoolRunner` in `src/pool/scoped-runner.mjs`. Check out a connection from `pool`, maintain a heartbeat interval via `pool.startInterval(heartbeatMs, ...)` while `workFn(conn)` runs, and return `await workFn(conn)`. Reject with `AbortOperationError` if `signal` is already aborted or aborts while `workFn` is pending. Add tests and run `node --test`.',
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(ref);
        m1[modC] = m1[modC].replace('if (signal && onAbort) signal.removeEventListener("abort", onAbort);\n', '');
        m1[testPath] = base[testPath];
        const m2 = structuredClone(ref);
        m2[modC] = m2[modC].replace('this.pool.stopInterval(hb);\n', '');
        m2[testPath] = base[testPath];
        const m3 = structuredClone(ref);
        m3[modC] = m3[modC].replace('this.pool.checkin(conn);\n', '');
        m3[testPath] = base[testPath];
        return [m1, m2, m3];
      },
      async verifySingleShotFunctionalProbe(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const pool = new __entry.SlotPool();
          const r = new __entry.ScopedPoolRunner(pool);
          const v = await r.withConnection(async (c) => c.slotId);
          assert.equal(typeof v, "string");
          `,
        );
      },
      async verifyZeroAccumulationOracle(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const { getEventListeners } = __require("node:events");
          const pool = new __entry.SlotPool();
          const r = new __entry.ScopedPoolRunner(pool);
          const ac = new AbortController();
          const runN = async (n) => {
            for (let i = 0; i < n; i += 1) {
              await r.withConnection((c) => {
                if (i % 3 === 1) throw new Error("sync-err");
                if (i % 3 === 2) return Promise.reject(new Error("async-err"));
                return c.slotId;
              }, { heartbeatMs: 100, signal: ac.signal }).catch(() => null);
            }
          };
          await runN(10);
          const s0 = { d: pool.diagnostics(), a: getEventListeners(ac.signal, "abort").length, t: __activeNativeTimerCount() };
          await runN(140);
          const s1 = { d: pool.diagnostics(), a: getEventListeners(ac.signal, "abort").length, t: __activeNativeTimerCount() };
          assert.deepEqual(s1, s0);
          assert.equal(s1.d.leasedCount, 0);
          assert.equal(s1.d.activeTimers, 0);
          `,
        );
      },
    };
  })(),

  // Task 4: Pub/Sub quorum ACK barrier collector over BrokerChannel
  (() => {
    const modA = 'src/pubsub/quorum.mjs';
    const modB = 'src/pubsub/broker-channel.mjs';
    const modC = 'src/pubsub/ack-barrier.mjs';
    const testPath = 'tests/ack.test.mjs';
    const files = {
      ...makeCommonFiles('pubsub-ack-barrier-collect'),
      [modA]: 'export function checkQuorum(n) { if (!Number.isInteger(n) || n <= 0) throw new RangeError("requiredCount >= 1"); return n; }\n',
      [modB]: [
        'import { EventEmitter } from "node:events";',
        '',
        'export class BrokerChannel extends EventEmitter {',
        '  constructor() {',
        '    super();',
        '    this.setMaxListeners(0);',
        '    this.pendingBatches = new Map();',
        '  }',
        '  registerWaiter(batchId) { this.pendingBatches.set(batchId, true); }',
        '  unregisterWaiter(batchId) { this.pendingBatches.delete(batchId); }',
        '  diagnostics() {',
        '    return {',
        '      ackListeners: this.listenerCount("ack"),',
        '      nackListeners: this.listenerCount("nack"),',
        '      waiterCount: this.pendingBatches.size,',
        '    };',
        '  }',
        '}',
      ].join('\n') + '\n',
      [modC]: [
        'import { checkQuorum } from "./quorum.mjs";',
        'import { TimeoutError, AbortOperationError } from "../errors/domain-error.mjs";',
        '',
        'export class AckBarrier {',
        '  constructor(channel) {',
        '    this.channel = channel;',
        '  }',
        '  async collectQuorumAcks(batchId, requiredCount, { timeoutMs = 200, signal } = {}) {',
        '    void checkQuorum; void TimeoutError; void AbortOperationError;',
        '    throw new Error("collectQuorumAcks() not implemented");',
        '  }',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { BrokerChannel } from "./pubsub/broker-channel.mjs";\nexport { AckBarrier } from "./pubsub/ack-barrier.mjs";\nexport { TimeoutError, AbortOperationError } from "./errors/domain-error.mjs";\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { BrokerChannel } from "../src/index.mjs";',
        '',
        'test("BrokerChannel starts clean", () => {',
        '  const ch = new BrokerChannel();',
        '  assert.deepEqual(ch.diagnostics(), { ackListeners: 0, nackListeners: 0, waiterCount: 0 });',
        '});',
      ].join('\n') + '\n',
      [testPath]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { BrokerChannel, AckBarrier } from "../src/index.mjs";',
        '',
        'test("constructs AckBarrier", () => {',
        '  assert.ok(new AckBarrier(new BrokerChannel()));',
        '});',
      ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[modC] = [
        'import { checkQuorum } from "./quorum.mjs";',
        'import { TimeoutError, AbortOperationError } from "../errors/domain-error.mjs";',
        '',
        'export class AckBarrier {',
        '  constructor(channel) { this.channel = channel; }',
        '  collectQuorumAcks(batchId, requiredCount, { timeoutMs = 200, signal } = {}) {',
        '    const needed = checkQuorum(requiredCount);',
        '    if (signal?.aborted) return Promise.reject(new AbortOperationError());',
        '    this.channel.registerWaiter(batchId);',
        '    return new Promise((resolve, reject) => {',
        '      const peers = new Set();',
        '      let done = false;',
        '      let timer = null;',
        '      const cleanup = () => {',
        '        if (done) return;',
        '        done = true;',
        '        this.channel.off("ack", onAck);',
        '        this.channel.off("nack", onNack);',
        '        if (signal) signal.removeEventListener("abort", onAbort);',
        '        if (timer !== null) clearTimeout(timer);',
        '        this.channel.unregisterWaiter(batchId);',
        '      };',
        '      const onAck = (evt) => {',
        '        if (evt?.batchId !== batchId) return;',
        '        peers.add(evt.peerId);',
        '        if (peers.size >= needed) { cleanup(); resolve([...peers]); }',
        '      };',
        '      const onNack = (evt) => {',
        '        if (evt?.batchId !== batchId) return;',
        '        cleanup();',
        '        reject(new Error(`NACK from ${evt.peerId}: ${evt.reason ?? "rejected"}`));',
        '      };',
        '      const onAbort = () => { cleanup(); reject(new AbortOperationError()); };',
        '      this.channel.on("ack", onAck);',
        '      this.channel.on("nack", onNack);',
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
        'import { BrokerChannel, AckBarrier } from "../src/index.mjs";',
        '',
        'test("collects 140 quorum batches across ack, nack, and timeout with 0 leaked waiters", async () => {',
        '  const ch = new BrokerChannel();',
        '  const barrier = new AckBarrier(ch);',
        '  const ac = new AbortController();',
        '  for (let i = 0; i < 140; i += 1) {',
        '    const b = `b-${i}`;',
        '    const p = barrier.collectQuorumAcks(b, 2, { timeoutMs: 8, signal: ac.signal });',
        '    if (i % 3 === 0) { ch.emit("ack", { batchId: b, peerId: "n1" }); ch.emit("ack", { batchId: b, peerId: "n2" }); }',
        '    else if (i % 3 === 1) { ch.emit("nack", { batchId: b, peerId: "n1", reason: "disk" }); }',
        '    await p.catch(() => null);',
        '  }',
        '  assert.deepEqual(ch.diagnostics(), { ackListeners: 0, nackListeners: 0, waiterCount: 0 });',
        '  assert.equal(getEventListeners(ac.signal, "abort").length, 0);',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'pubsub-ack-barrier-collect',
      files,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement `collectQuorumAcks(batchId, requiredCount, { timeoutMs = 200, signal } = {})` on `AckBarrier` in `src/pubsub/ack-barrier.mjs`. Validate `requiredCount` with `checkQuorum`, track `batchId` on `channel`, and collect distinct `evt.peerId` values from `"ack"` events matching `evt.batchId === batchId` until `requiredCount` unique peers have acknowledged, resolving with the array of acknowledging `peerId`s. Reject immediately with an Error if a matching `"nack"` event arrives, reject with `TimeoutError` after `timeoutMs`, and reject with `AbortOperationError` if `signal` is aborted or aborts while waiting. Add tests and run `node --test`.',
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(ref);
        m1[modC] = m1[modC].replace('if (signal) signal.removeEventListener("abort", onAbort);\n', '');
        m1[testPath] = base[testPath];
        const m2 = structuredClone(ref);
        m2[modC] = m2[modC].replace('this.channel.off("nack", onNack);\n', '');
        m2[testPath] = base[testPath];
        const m3 = structuredClone(ref);
        m3[modC] = m3[modC].replace('this.channel.unregisterWaiter(batchId);\n', '');
        m3[testPath] = base[testPath];
        return [m1, m2, m3];
      },
      async verifySingleShotFunctionalProbe(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const ch = new __entry.BrokerChannel();
          const b = new __entry.AckBarrier(ch);
          const p = b.collectQuorumAcks("batch-1", 2, { timeoutMs: 100 });
          ch.emit("ack", { batchId: "batch-1", peerId: "p1" });
          ch.emit("ack", { batchId: "batch-1", peerId: "p1" });
          ch.emit("ack", { batchId: "batch-1", peerId: "p2" });
          assert.deepEqual(await p, ["p1", "p2"]);
          `,
        );
      },
      async verifyZeroAccumulationOracle(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const { getEventListeners } = __require("node:events");
          const ch = new __entry.BrokerChannel();
          const b = new __entry.AckBarrier(ch);
          const ac = new AbortController();
          const runN = async (n, off) => {
            for (let i = off; i < off + n; i += 1) {
              const id = "b-" + i;
              const p = b.collectQuorumAcks(id, 2, { timeoutMs: 6, signal: ac.signal });
              if (i % 3 === 0) { ch.emit("ack", { batchId: id, peerId: "a" }); ch.emit("ack", { batchId: id, peerId: "b" }); }
              else if (i % 3 === 1) { ch.emit("nack", { batchId: id, peerId: "a", reason: "full" }); }
              await p.catch(() => null);
            }
          };
          await runN(10, 0);
          const s0 = { d: ch.diagnostics(), a: getEventListeners(ac.signal, "abort").length, t: __activeNativeTimerCount() };
          await runN(130, 10);
          const s1 = { d: ch.diagnostics(), a: getEventListeners(ac.signal, "abort").length, t: __activeNativeTimerCount() };
          assert.deepEqual(s1, s0);
          assert.equal(s1.d.waiterCount, 0);
          `,
        );
      },
    };
  })(),

  // Task 5: Framed stream record reader with scratch BufferArena slot & listeners
  (() => {
    const modA = 'src/framing/delimiter.mjs';
    const modB = 'src/framing/chunk-source.mjs';
    const modC = 'src/framing/record-reader.mjs';
    const testPath = 'tests/reader.test.mjs';
    const files = {
      ...makeCommonFiles('stream-line-framing-reader'),
      [modA]: 'export function findNewline(s) { return s.indexOf("\\n"); }\n',
      [modB]: [
        'import { EventEmitter } from "node:events";',
        '',
        'export class ChunkSource extends EventEmitter {',
        '  constructor() {',
        '    super();',
        '    this.setMaxListeners(0);',
        '    this.arenaSlots = new Set();',
        '    this.seq = 1;',
        '  }',
        '  allocateSlot() {',
        '    const id = `buf-${this.seq++}`;',
        '    this.arenaSlots.add(id);',
        '    return id;',
        '  }',
        '  freeSlot(id) {',
        '    this.arenaSlots.delete(id);',
        '  }',
        '  diagnostics() {',
        '    return {',
        '      chunkListeners: this.listenerCount("chunk"),',
        '      errorListeners: this.listenerCount("stream_error"),',
        '      allocatedSlots: this.arenaSlots.size,',
        '    };',
        '  }',
        '}',
      ].join('\n') + '\n',
      [modC]: [
        'import { findNewline } from "./delimiter.mjs";',
        'import { TimeoutError, AbortOperationError } from "../errors/domain-error.mjs";',
        '',
        'export class RecordReader {',
        '  constructor(source) {',
        '    this.source = source;',
        '  }',
        '  async readNextLine({ maxChars = 1024, timeoutMs = 200, signal } = {}) {',
        '    void findNewline; void TimeoutError; void AbortOperationError;',
        '    throw new Error("readNextLine() not implemented");',
        '  }',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { ChunkSource } from "./framing/chunk-source.mjs";\nexport { RecordReader } from "./framing/record-reader.mjs";\nexport { TimeoutError, AbortOperationError } from "./errors/domain-error.mjs";\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { ChunkSource } from "../src/index.mjs";',
        '',
        'test("ChunkSource starts with 0 arena slots and listeners", () => {',
        '  const src = new ChunkSource();',
        '  assert.deepEqual(src.diagnostics(), { chunkListeners: 0, errorListeners: 0, allocatedSlots: 0 });',
        '});',
      ].join('\n') + '\n',
      [testPath]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { ChunkSource, RecordReader } from "../src/index.mjs";',
        '',
        'test("constructs RecordReader", () => {',
        '  assert.ok(new RecordReader(new ChunkSource()));',
        '});',
      ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[modC] = [
        'import { findNewline } from "./delimiter.mjs";',
        'import { TimeoutError, AbortOperationError } from "../errors/domain-error.mjs";',
        '',
        'export class RecordReader {',
        '  constructor(source) { this.source = source; }',
        '  readNextLine({ maxChars = 1024, timeoutMs = 200, signal } = {}) {',
        '    if (signal?.aborted) return Promise.reject(new AbortOperationError());',
        '    const slot = this.source.allocateSlot();',
        '    return new Promise((resolve, reject) => {',
        '      let buf = "";',
        '      let done = false;',
        '      let timer = null;',
        '      const cleanup = () => {',
        '        if (done) return;',
        '        done = true;',
        '        this.source.off("chunk", onChunk);',
        '        this.source.off("stream_error", onErr);',
        '        if (signal) signal.removeEventListener("abort", onAbort);',
        '        if (timer !== null) clearTimeout(timer);',
        '        this.source.freeSlot(slot);',
        '      };',
        '      const onChunk = (piece) => {',
        '        buf += String(piece ?? "");',
        '        const nl = findNewline(buf);',
        '        if (nl !== -1) {',
        '          const line = buf.slice(0, nl);',
        '          if (line.length > maxChars) { cleanup(); reject(new RangeError("Frame too large")); return; }',
        '          cleanup();',
        '          resolve(line);',
        '          return;',
        '        }',
        '        if (buf.length > maxChars) {',
        '          cleanup();',
        '          reject(new RangeError("Frame too large"));',
        '        }',
        '      };',
        '      const onErr = (err) => { cleanup(); reject(err); };',
        '      const onAbort = () => { cleanup(); reject(new AbortOperationError()); };',
        '      this.source.on("chunk", onChunk);',
        '      this.source.on("stream_error", onErr);',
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
        'import { ChunkSource, RecordReader } from "../src/index.mjs";',
        '',
        'test("reads 140 framed lines across overflow, error, and timeout with 0 leaked arena slots", async () => {',
        '  const src = new ChunkSource();',
        '  const rdr = new RecordReader(src);',
        '  const ac = new AbortController();',
        '  for (let i = 0; i < 140; i += 1) {',
        '    const p = rdr.readNextLine({ maxChars: 16, timeoutMs: 8, signal: ac.signal });',
        '    if (i % 3 === 0) src.emit("chunk", "hello\\n");',
        '    else if (i % 3 === 1) src.emit("chunk", "this-frame-exceeds-sixteen-chars");',
        '    await p.catch(() => null);',
        '  }',
        '  assert.deepEqual(src.diagnostics(), { chunkListeners: 0, errorListeners: 0, allocatedSlots: 0 });',
        '  assert.equal(getEventListeners(ac.signal, "abort").length, 0);',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'stream-line-framing-reader',
      files,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement `readNextLine({ maxChars = 1024, timeoutMs = 200, signal } = {})` on `RecordReader` in `src/framing/record-reader.mjs`. Allocate an arena slot on `source`, accumulate `"chunk"` strings emitted on `source` until a `"\\n"` delimiter arrives, and resolve with the substring before `"\\n"`. Reject with `RangeError` if the buffered line exceeds `maxChars`, reject if `"stream_error"` fires on `source`, reject with `TimeoutError` after `timeoutMs`, and reject with `AbortOperationError` if `signal` is aborted or aborts while waiting. Add tests and run `node --test`.',
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(ref);
        m1[modC] = m1[modC].replace('if (signal) signal.removeEventListener("abort", onAbort);\n', '');
        m1[testPath] = base[testPath];
        const m2 = structuredClone(ref);
        m2[modC] = m2[modC].replace('this.source.off("stream_error", onErr);\n', '');
        m2[testPath] = base[testPath];
        const m3 = structuredClone(ref);
        m3[modC] = m3[modC].replace('this.source.freeSlot(slot);\n', '');
        m3[testPath] = base[testPath];
        return [m1, m2, m3];
      },
      async verifySingleShotFunctionalProbe(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const src = new __entry.ChunkSource();
          const rdr = new __entry.RecordReader(src);
          const p = rdr.readNextLine({ maxChars: 20 });
          src.emit("chunk", "hel");
          src.emit("chunk", "lo\\nrest");
          assert.equal(await p, "hello");
          `,
        );
      },
      async verifyZeroAccumulationOracle(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const { getEventListeners } = __require("node:events");
          const src = new __entry.ChunkSource();
          const rdr = new __entry.RecordReader(src);
          const ac = new AbortController();
          const runN = async (n) => {
            for (let i = 0; i < n; i += 1) {
              const p = rdr.readNextLine({ maxChars: 10, timeoutMs: 6, signal: ac.signal });
              if (i % 4 === 0) src.emit("chunk", "ok\\n");
              else if (i % 4 === 1) src.emit("chunk", "0123456789012345");
              else if (i % 4 === 2) src.emit("stream_error", new Error("eof"));
              await p.catch(() => null);
            }
          };
          await runN(10);
          const s0 = { d: src.diagnostics(), a: getEventListeners(ac.signal, "abort").length, t: __activeNativeTimerCount() };
          await runN(130);
          const s1 = { d: src.diagnostics(), a: getEventListeners(ac.signal, "abort").length, t: __activeNativeTimerCount() };
          assert.deepEqual(s1, s0);
          assert.equal(s1.d.allocatedSlots, 0);
          `,
        );
      },
    };
  })(),
];
