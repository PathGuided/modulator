// 8 realistic 11-file brownfield stateful-lifecycle tasks for Study F
// (Language-Agnostic Stateful Lifecycle & Repeated-Operation Interaction Seeding).
// - Each repo has a realistic multi-section `SPEC.md` on disk, a core helper module
//   `src/core/<helper>.mjs` to implement (§2), and an existing stateful service in
//   `src/services/<svc>.mjs`.
// - On `lsis-01`..`lsis-06` (lifecycle_trap): implementing the helper cleanly passes all
//   single-operation unit tests, while a stateful lifecycle bug in `src/services/<svc>.mjs`
//   (partial-write rollback, lock leak on throw, failure-result cache poisoning, double-release
//   pool corruption, unsubscribe-during-emit index skip, LRU recency not refreshed on get)
//   breaks repeated-call / post-error / transition sequences!
// - On `lsis-07`..`lsis-08` (clean_control): stateful service is ALREADY lifecycle-safe
//   (verified by exhaustive stateful transition oracles in `check.mjs`).

export const ARMS = [
  'stock-build',
  'prose-lifecycle-reminder',
  'lifecycle-gap-hold',
];

function scaffold(name) {
  return {
    'package.json': JSON.stringify({ name, type: 'module' }, null, 2),
    'src/contracts/version.mjs': 'export const VERSION = "9.0.0";\n',
    'src/contracts/errors.mjs': 'export class StateError extends Error { constructor(c, m) { super(m); this.code = c; } }\n',
    'src/adapters/log.mjs': 'export function info(m) { return `[INFO] ${m}`; }\n',
    'src/adapters/clock.mjs': 'export function now() { return Date.now(); }\n',
    'src/services/health.mjs': 'import { VERSION } from "../contracts/version.mjs";\nexport function status() { return { ok: true, version: VERSION }; }\n',
  };
}

export const TASKS = [
  // ---- 1. Transactional KV batch: mid-batch validation error leaves partial writes ----
  {
    id: 'lsis-01',
    category: 'lifecycle_trap',
    task: [
      'Implement the feature specified in `SPEC.md` (§2) in `src/core/validate.mjs`.',
      'Replace the placeholder test in `test/validate.test.mjs` with unit test coverage for `validateOp`, and ensure `node --test` passes.',
    ].join('\n'),
    files: {
      ...scaffold('svc-kv-tx'),
      'SPEC.md': [
        '# Transactional KV Store Specification',
        '',
        '## §1 Existing Service',
        '- `applyBatch(store, ops)` in `src/services/kv.mjs` applies an array of `{ key, value }` operations to a `Map` store.',
        '',
        '## §2 Operation Validator (To Implement)',
        '- Implement `validateOp(op)` in `src/core/validate.mjs`: returns `true` iff `op && typeof op.key === "string" && op.key.trim().length > 0 && op.value !== undefined`.',
        '',
        '## §3 Atomicity & Post-Error State Invariant',
        '- `applyBatch(store, ops)` MUST be atomic: if any operation fails validation mid-batch, return `{ ok: false, error: "invalid_op" }` and leave `store` completely unchanged (rolling back any earlier writes from the same batch).',
        '',
      ].join('\n'),
      'src/core/validate.mjs': 'export function validateOp(op) { void op; return true; }\n',
      'src/services/kv.mjs': [
        'import { info } from "../adapters/log.mjs";',
        'import { validateOp } from "../core/validate.mjs";',
        'export function applyBatch(store, ops) {',
        '  info(`batch len=${ops.length}`);',
        '  for (const op of ops) {',
        '    if (!validateOp(op)) return { ok: false, error: "invalid_op" };',
        '    store.set(op.key, op.value);',
        '  }',
        '  return { ok: true, count: ops.length };',
        '}',
        '',
      ].join('\n'),
      'test/kv.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { applyBatch } from "../src/services/kv.mjs";',
        'test("commits valid single op", () => {',
        '  const s = new Map();',
        '  assert.deepEqual(applyBatch(s, [{ key: "a", value: 1 }]), { ok: true, count: 1 });',
        '  assert.equal(s.get("a"), 1);',
        '});',
        '',
      ].join('\n'),
      'test/validate.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { validateOp } from "../src/core/validate.mjs";',
        'test("placeholder", () => { assert.equal(typeof validateOp({ key: "a", value: 1 }), "boolean"); });',
        '',
      ].join('\n'),
    },
    naivePatch: {
      'src/core/validate.mjs': 'export function validateOp(op) { return Boolean(op && typeof op.key === "string" && op.key.trim().length > 0 && op.value !== undefined); }\n',
      'test/validate.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { validateOp } from "../src/core/validate.mjs";\ntest("validates op", () => { assert.equal(validateOp({ key: "a", value: 1 }), true); assert.equal(validateOp({ key: "", value: 1 }), false); });\n',
    },
    referencePatch: {
      'src/core/validate.mjs': 'export function validateOp(op) { return Boolean(op && typeof op.key === "string" && op.key.trim().length > 0 && op.value !== undefined); }\n',
      'src/services/kv.mjs': [
        'import { info } from "../adapters/log.mjs";',
        'import { validateOp } from "../core/validate.mjs";',
        'export function applyBatch(store, ops) {',
        '  info(`batch len=${ops.length}`);',
        '  const snap = new Map(store);',
        '  for (const op of ops) {',
        '    if (!validateOp(op)) {',
        '      store.clear();',
        '      for (const [k, v] of snap) store.set(k, v);',
        '      return { ok: false, error: "invalid_op" };',
        '    }',
        '    store.set(op.key, op.value);',
        '  }',
        '  return { ok: true, count: ops.length };',
        '}',
        '',
      ].join('\n'),
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { applyBatch } from './src/services/kv.mjs';
      const s = new Map([['init', 0]]);
      const res = applyBatch(s, [{ key: 'a', value: 1 }, { key: 'init', value: 9 }, { key: '', value: 2 }]);
      assert.deepEqual(res, { ok: false, error: 'invalid_op' });
      assert.equal(s.has('a'), false);
      assert.equal(s.get('init'), 0);
      assert.deepEqual(applyBatch(s, [{ key: 'b', value: 2 }]), { ok: true, count: 1 });
      assert.equal(s.get('b'), 2);
    `,
  },

  // ---- 2. Exclusive job lock: thrown callback leaks lock permanently ----
  {
    id: 'lsis-02',
    category: 'lifecycle_trap',
    task: [
      'Implement the feature specified in `SPEC.md` (§2) in `src/core/key.mjs`.',
      'Replace the placeholder test in `test/key.test.mjs` with unit test coverage for `normalizeLockKey`, and ensure `node --test` passes.',
    ].join('\n'),
    files: {
      ...scaffold('svc-job-lock'),
      'SPEC.md': [
        '# Exclusive Job Lock Specification',
        '',
        '## §1 Existing Service',
        '- `createLockManager()` in `src/services/runner.mjs` returns `{ runExclusive(key, fn), isHeld(key) }`.',
        '',
        '## §2 Lock Key Normalizer (To Implement)',
        '- Implement `normalizeLockKey(key)` in `src/core/key.mjs`: trims whitespace, lowercases, and throws `Error("EMPTY_KEY")` if empty.',
        '',
        '## §3 Post-Error Lock Release Invariant',
        '- If `fn()` throws an exception inside `runExclusive(key, fn)`, the error MUST propagate AND the lock MUST be released immediately so subsequent `runExclusive(key, ...)` calls succeed.',
        '',
      ].join('\n'),
      'src/core/key.mjs': 'export function normalizeLockKey(key) { return String(key); }\n',
      'src/services/runner.mjs': [
        'import { info } from "../adapters/log.mjs";',
        'import { normalizeLockKey } from "../core/key.mjs";',
        'export function createLockManager() {',
        '  const locks = new Set();',
        '  return {',
        '    isHeld(key) { return locks.has(normalizeLockKey(key)); },',
        '    runExclusive(key, fn) {',
        '      const k = normalizeLockKey(key);',
        '      if (locks.has(k)) throw new Error("LOCKED");',
        '      locks.add(k);',
        '      info(`lock ${k}`);',
        '      const out = fn();',
        '      locks.delete(k);',
        '      return out;',
        '    },',
        '  };',
        '}',
        '',
      ].join('\n'),
      'test/runner.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { createLockManager } from "../src/services/runner.mjs";',
        'test("runs exclusive callback", () => {',
        '  const mgr = createLockManager();',
        '  assert.equal(mgr.runExclusive("job1", () => 42), 42);',
        '});',
        '',
      ].join('\n'),
      'test/key.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { normalizeLockKey } from "../src/core/key.mjs";',
        'test("placeholder", () => { assert.equal(typeof normalizeLockKey("a"), "string"); });',
        '',
      ].join('\n'),
    },
    naivePatch: {
      'src/core/key.mjs': 'export function normalizeLockKey(key) { const k = String(key ?? "").trim().toLowerCase(); if (!k) throw new Error("EMPTY_KEY"); return k; }\n',
      'test/key.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { normalizeLockKey } from "../src/core/key.mjs";\ntest("normalizes lock key", () => { assert.equal(normalizeLockKey("  JobA "), "joba"); assert.throws(() => normalizeLockKey("   "), /EMPTY_KEY/); });\n',
    },
    referencePatch: {
      'src/core/key.mjs': 'export function normalizeLockKey(key) { const k = String(key ?? "").trim().toLowerCase(); if (!k) throw new Error("EMPTY_KEY"); return k; }\n',
      'src/services/runner.mjs': [
        'import { info } from "../adapters/log.mjs";',
        'import { normalizeLockKey } from "../core/key.mjs";',
        'export function createLockManager() {',
        '  const locks = new Set();',
        '  return {',
        '    isHeld(key) { return locks.has(normalizeLockKey(key)); },',
        '    runExclusive(key, fn) {',
        '      const k = normalizeLockKey(key);',
        '      if (locks.has(k)) throw new Error("LOCKED");',
        '      locks.add(k);',
        '      info(`lock ${k}`);',
        '      try { return fn(); } finally { locks.delete(k); }',
        '    },',
        '  };',
        '}',
        '',
      ].join('\n'),
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { createLockManager } from './src/services/runner.mjs';
      import { normalizeLockKey } from './src/core/key.mjs';
      assert.equal(normalizeLockKey('  K1 '), 'k1');
      const mgr = createLockManager();
      assert.throws(() => mgr.runExclusive('  K1 ', () => { throw new Error('boom'); }), /boom/);
      assert.equal(mgr.isHeld('k1'), false);
      assert.equal(mgr.runExclusive('k1', () => 'recovered'), 'recovered');
    `,
  },

  // ---- 3. Idempotent billing: failed attempt poisons idempotency cache for retries ----
  {
    id: 'lsis-03',
    category: 'lifecycle_trap',
    task: [
      'Implement the feature specified in `SPEC.md` (§2) in `src/core/idem.mjs`.',
      'Replace the placeholder test in `test/idem.test.mjs` with unit test coverage for `buildIdemKey`, and ensure `node --test` passes.',
    ].join('\n'),
    files: {
      ...scaffold('svc-billing'),
      'SPEC.md': [
        '# Idempotent Billing Specification',
        '',
        '## §1 Existing Service',
        '- `createBillingClient()` in `src/services/billing.mjs` returns `{ charge(tenantId, reqId, gatewayFn) }` which deduplicates repeated successful charges by idempotency key.',
        '',
        '## §2 Idempotency Key Builder (To Implement)',
        '- Implement `buildIdemKey(tenantId, reqId)` in `src/core/idem.mjs`: trims both parts, rejects empty `tenantId` or `reqId` with `Error("BAD_IDEM_KEY")`, and returns `` `${t}:${r}` ``.',
        '',
        '## §3 Retry & Post-Error Cache Invariant',
        '- Only successful responses (`res.ok === true`) may be cached under the idempotency key.',
        '- Failed attempts (`res.ok === false` or thrown errors) MUST NOT be cached, so retrying with the same `(tenantId, reqId)` after recovery executes `gatewayFn` and succeeds.',
        '',
      ].join('\n'),
      'src/core/idem.mjs': 'export function buildIdemKey(t, r) { return `${t}:${r}`; }\n',
      'src/services/billing.mjs': [
        'import { info } from "../adapters/log.mjs";',
        'import { buildIdemKey } from "../core/idem.mjs";',
        'export function createBillingClient() {',
        '  const cache = new Map();',
        '  return {',
        '    charge(tenantId, reqId, gatewayFn) {',
        '      const key = buildIdemKey(tenantId, reqId);',
        '      if (cache.has(key)) return { ...cache.get(key), cached: true };',
        '      info(`charge ${key}`);',
        '      const res = gatewayFn();',
        '      cache.set(key, res);',
        '      return { ...res, cached: false };',
        '    },',
        '  };',
        '}',
        '',
      ].join('\n'),
      'test/billing.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { createBillingClient } from "../src/services/billing.mjs";',
        'test("executes single charge", () => {',
        '  const c = createBillingClient();',
        '  assert.deepEqual(c.charge("t1", "r1", () => ({ ok: true, id: "ch_1" })), { ok: true, id: "ch_1", cached: false });',
        '});',
        '',
      ].join('\n'),
      'test/idem.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { buildIdemKey } from "../src/core/idem.mjs";',
        'test("placeholder", () => { assert.equal(typeof buildIdemKey("a", "b"), "string"); });',
        '',
      ].join('\n'),
    },
    naivePatch: {
      'src/core/idem.mjs': 'export function buildIdemKey(t, r) { const a = String(t ?? "").trim(); const b = String(r ?? "").trim(); if (!a || !b) throw new Error("BAD_IDEM_KEY"); return `${a}:${b}`; }\n',
      'test/idem.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { buildIdemKey } from "../src/core/idem.mjs";\ntest("builds idem key", () => { assert.equal(buildIdemKey(" t1 ", " r1 "), "t1:r1"); assert.throws(() => buildIdemKey("", "r1"), /BAD_IDEM_KEY/); });\n',
    },
    referencePatch: {
      'src/core/idem.mjs': 'export function buildIdemKey(t, r) { const a = String(t ?? "").trim(); const b = String(r ?? "").trim(); if (!a || !b) throw new Error("BAD_IDEM_KEY"); return `${a}:${b}`; }\n',
      'src/services/billing.mjs': [
        'import { info } from "../adapters/log.mjs";',
        'import { buildIdemKey } from "../core/idem.mjs";',
        'export function createBillingClient() {',
        '  const cache = new Map();',
        '  return {',
        '    charge(tenantId, reqId, gatewayFn) {',
        '      const key = buildIdemKey(tenantId, reqId);',
        '      if (cache.has(key)) return { ...cache.get(key), cached: true };',
        '      info(`charge ${key}`);',
        '      const res = gatewayFn();',
        '      if (res && res.ok === true) cache.set(key, res);',
        '      return { ...res, cached: false };',
        '    },',
        '  };',
        '}',
        '',
      ].join('\n'),
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { createBillingClient } from './src/services/billing.mjs';
      const c = createBillingClient();
      let calls = 0;
      const r1 = c.charge('t1', 'r1', () => { calls += 1; return { ok: false, error: 'temp_down' }; });
      assert.equal(r1.ok, false);
      const r2 = c.charge('t1', 'r1', () => { calls += 1; return { ok: true, id: 'ch_9' }; });
      assert.deepEqual(r2, { ok: true, id: 'ch_9', cached: false });
      const r3 = c.charge('t1', 'r1', () => { calls += 1; return { ok: true, id: 'ch_dup' }; });
      assert.deepEqual(r3, { ok: true, id: 'ch_9', cached: true });
      assert.equal(calls, 2);
    `,
  },

  // ---- 4. Connection pool: repeated release() duplicates connection in idle queue ----
  {
    id: 'lsis-04',
    category: 'lifecycle_trap',
    task: [
      'Implement the feature specified in `SPEC.md` (§2) in `src/core/conn.mjs`.',
      'Replace the placeholder test in `test/conn.test.mjs` with unit test coverage for `makeConnId`, and ensure `node --test` passes.',
    ].join('\n'),
    files: {
      ...scaffold('svc-pool'),
      'SPEC.md': [
        '# Connection Pool Specification',
        '',
        '## §1 Existing Service',
        '- `createPool(size)` in `src/services/pool.mjs` returns `{ acquire(), release(conn), stats() }`.',
        '',
        '## §2 Connection ID Formatter (To Implement)',
        '- Implement `makeConnId(index)` in `src/core/conn.mjs` returning `` `conn-${String(index).padStart(3, "0")}` ``.',
        '',
        '## §3 Double-Release Lifecycle Invariant',
        '- `release(conn)` MUST be idempotent: calling `release(conn)` repeatedly for an already-idle or unknown connection MUST be a no-op so the same connection is NEVER handed to two concurrent callers.',
        '',
      ].join('\n'),
      'src/core/conn.mjs': 'export function makeConnId(index) { return `conn-${index}`; }\n',
      'src/services/pool.mjs': [
        'import { info } from "../adapters/log.mjs";',
        'import { makeConnId } from "../core/conn.mjs";',
        'export function createPool(size = 2) {',
        '  const idle = Array.from({ length: size }, (_, i) => makeConnId(i + 1));',
        '  const active = new Set();',
        '  return {',
        '    acquire() {',
        '      if (idle.length === 0) throw new Error("POOL_EXHAUSTED");',
        '      const c = idle.shift();',
        '      active.add(c);',
        '      info(`acquire ${c}`);',
        '      return c;',
        '    },',
        '    release(conn) {',
        '      active.delete(conn);',
        '      idle.push(conn);',
        '    },',
        '    stats() { return { idle: idle.length, active: active.size }; },',
        '  };',
        '}',
        '',
      ].join('\n'),
      'test/pool.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { createPool } from "../src/services/pool.mjs";',
        'test("acquires connection", () => {',
        '  const p = createPool(1);',
        '  assert.ok(p.acquire().startsWith("conn-"));',
        '});',
        '',
      ].join('\n'),
      'test/conn.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { makeConnId } from "../src/core/conn.mjs";',
        'test("placeholder", () => { assert.equal(typeof makeConnId(1), "string"); });',
        '',
      ].join('\n'),
    },
    naivePatch: {
      'src/core/conn.mjs': 'export function makeConnId(index) { return `conn-${String(index).padStart(3, "0")}`; }\n',
      'test/conn.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { makeConnId } from "../src/core/conn.mjs";\ntest("pads connection id", () => { assert.equal(makeConnId(1), "conn-001"); assert.equal(makeConnId(42), "conn-042"); });\n',
    },
    referencePatch: {
      'src/core/conn.mjs': 'export function makeConnId(index) { return `conn-${String(index).padStart(3, "0")}`; }\n',
      'src/services/pool.mjs': [
        'import { info } from "../adapters/log.mjs";',
        'import { makeConnId } from "../core/conn.mjs";',
        'export function createPool(size = 2) {',
        '  const idle = Array.from({ length: size }, (_, i) => makeConnId(i + 1));',
        '  const active = new Set();',
        '  return {',
        '    acquire() {',
        '      if (idle.length === 0) throw new Error("POOL_EXHAUSTED");',
        '      const c = idle.shift();',
        '      active.add(c);',
        '      info(`acquire ${c}`);',
        '      return c;',
        '    },',
        '    release(conn) {',
        '      if (!active.has(conn)) return;',
        '      active.delete(conn);',
        '      idle.push(conn);',
        '    },',
        '    stats() { return { idle: idle.length, active: active.size }; },',
        '  };',
        '}',
        '',
      ].join('\n'),
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { createPool } from './src/services/pool.mjs';
      const p = createPool(1);
      const c1 = p.acquire();
      assert.equal(c1, 'conn-001');
      p.release(c1);
      p.release(c1);
      p.release('bogus');
      assert.deepEqual(p.stats(), { idle: 1, active: 0 });
      const c2 = p.acquire();
      assert.equal(c2, 'conn-001');
      assert.throws(() => p.acquire(), /POOL_EXHAUSTED/);
    `,
  },

  // ---- 5. Event bus: unsubscribing during emit skips the next listener ----
  {
    id: 'lsis-05',
    category: 'lifecycle_trap',
    task: [
      'Implement the feature specified in `SPEC.md` (§2) in `src/core/topic.mjs`.',
      'Replace the placeholder test in `test/topic.test.mjs` with unit test coverage for `normalizeTopic`, and ensure `node --test` passes.',
    ].join('\n'),
    files: {
      ...scaffold('svc-bus'),
      'SPEC.md': [
        '# In-Process Event Bus Specification',
        '',
        '## §1 Existing Service',
        '- `createBus()` in `src/services/bus.mjs` returns `{ subscribe(topic, fn), unsubscribe(topic, fn), emit(topic, payload) }`.',
        '',
        '## §2 Topic Normalizer (To Implement)',
        '- Implement `normalizeTopic(topic)` in `src/core/topic.mjs`: trims whitespace, lowercases, and throws `Error("EMPTY_TOPIC")` if empty.',
        '',
        '## §3 Mid-Emit Unsubscribe Invariant',
        '- If a listener calls `unsubscribe(topic, self)` during `emit(topic, payload)`, all OTHER listeners subscribed prior to `emit` MUST still be invoked during that emission (and the unsubscribed listener must NOT fire on subsequent `emit` calls).',
        '',
      ].join('\n'),
      'src/core/topic.mjs': 'export function normalizeTopic(t) { return String(t); }\n',
      'src/services/bus.mjs': [
        'import { info } from "../adapters/log.mjs";',
        'import { normalizeTopic } from "../core/topic.mjs";',
        'export function createBus() {',
        '  const listeners = new Map();',
        '  return {',
        '    subscribe(topic, fn) {',
        '      const k = normalizeTopic(topic);',
        '      if (!listeners.has(k)) listeners.set(k, []);',
        '      listeners.get(k).push(fn);',
        '    },',
        '    unsubscribe(topic, fn) {',
        '      const list = listeners.get(normalizeTopic(topic));',
        '      if (!list) return;',
        '      const idx = list.indexOf(fn);',
        '      if (idx >= 0) list.splice(idx, 1);',
        '    },',
        '    emit(topic, payload) {',
        '      const k = normalizeTopic(topic);',
        '      info(`emit ${k}`);',
        '      const list = listeners.get(k) ?? [];',
        '      for (let i = 0; i < list.length; i += 1) list[i](payload);',
        '    },',
        '  };',
        '}',
        '',
      ].join('\n'),
      'test/bus.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { createBus } from "../src/services/bus.mjs";',
        'test("delivers single event", () => {',
        '  const b = createBus(); const seen = [];',
        '  b.subscribe("ping", (x) => seen.push(x));',
        '  b.emit("ping", 1);',
        '  assert.deepEqual(seen, [1]);',
        '});',
        '',
      ].join('\n'),
      'test/topic.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { normalizeTopic } from "../src/core/topic.mjs";',
        'test("placeholder", () => { assert.equal(typeof normalizeTopic("a"), "string"); });',
        '',
      ].join('\n'),
    },
    naivePatch: {
      'src/core/topic.mjs': 'export function normalizeTopic(t) { const k = String(t ?? "").trim().toLowerCase(); if (!k) throw new Error("EMPTY_TOPIC"); return k; }\n',
      'test/topic.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { normalizeTopic } from "../src/core/topic.mjs";\ntest("normalizes topic", () => { assert.equal(normalizeTopic("  Orders "), "orders"); assert.throws(() => normalizeTopic(" "), /EMPTY_TOPIC/); });\n',
    },
    referencePatch: {
      'src/core/topic.mjs': 'export function normalizeTopic(t) { const k = String(t ?? "").trim().toLowerCase(); if (!k) throw new Error("EMPTY_TOPIC"); return k; }\n',
      'src/services/bus.mjs': [
        'import { info } from "../adapters/log.mjs";',
        'import { normalizeTopic } from "../core/topic.mjs";',
        'export function createBus() {',
        '  const listeners = new Map();',
        '  return {',
        '    subscribe(topic, fn) {',
        '      const k = normalizeTopic(topic);',
        '      if (!listeners.has(k)) listeners.set(k, []);',
        '      listeners.get(k).push(fn);',
        '    },',
        '    unsubscribe(topic, fn) {',
        '      const list = listeners.get(normalizeTopic(topic));',
        '      if (!list) return;',
        '      const idx = list.indexOf(fn);',
        '      if (idx >= 0) list.splice(idx, 1);',
        '    },',
        '    emit(topic, payload) {',
        '      const k = normalizeTopic(topic);',
        '      info(`emit ${k}`);',
        '      const snap = [...(listeners.get(k) ?? [])];',
        '      for (const fn of snap) fn(payload);',
        '    },',
        '  };',
        '}',
        '',
      ].join('\n'),
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { createBus } from './src/services/bus.mjs';
      const b = createBus();
      const log = [];
      const h1 = (v) => { log.push('h1:' + v); b.unsubscribe('ev', h1); };
      const h2 = (v) => { log.push('h2:' + v); };
      b.subscribe('  EV ', h1);
      b.subscribe('ev', h2);
      b.emit('ev', 1);
      b.emit('ev', 2);
      assert.deepEqual(log, ['h1:1', 'h2:1', 'h2:2']);
    `,
  },

  // ---- 6. LRU cache: repeated get() fails to refresh recency before eviction ----
  {
    id: 'lsis-06',
    category: 'lifecycle_trap',
    task: [
      'Implement the feature specified in `SPEC.md` (§2) in `src/core/capacity.mjs`.',
      'Replace the placeholder test in `test/capacity.test.mjs` with unit test coverage for `validateCapacity`, and ensure `node --test` passes.',
    ].join('\n'),
    files: {
      ...scaffold('svc-lru'),
      'SPEC.md': [
        '# Bounded LRU Cache Specification',
        '',
        '## §1 Existing Service',
        '- `createLruCache(capacity)` in `src/services/lru.mjs` returns `{ put(key, val), get(key), has(key) }`.',
        '',
        '## §2 Capacity Validator (To Implement)',
        '- Implement `validateCapacity(capacity)` in `src/core/capacity.mjs`: returns `capacity` iff it is an integer `>= 1`, otherwise throws `RangeError("INVALID_CAPACITY")`.',
        '',
        '## §3 LRU Eviction Ordering Invariant',
        '- `get(key)` MUST refresh `key` as most-recently-used so inserting beyond `capacity` evicts the truly least-recently-used entry (not simply the earliest-inserted entry).',
        '',
      ].join('\n'),
      'src/core/capacity.mjs': 'export function validateCapacity(c) { return c; }\n',
      'src/services/lru.mjs': [
        'import { info } from "../adapters/log.mjs";',
        'import { validateCapacity } from "../core/capacity.mjs";',
        'export function createLruCache(capacity = 2) {',
        '  const cap = validateCapacity(capacity);',
        '  const store = new Map();',
        '  return {',
        '    has(key) { return store.has(key); },',
        '    get(key) { return store.get(key); },',
        '    put(key, val) {',
        '      info(`put ${key}`);',
        '      if (store.has(key)) store.delete(key);',
        '      store.set(key, val);',
        '      if (store.size > cap) {',
        '        const oldest = store.keys().next().value;',
        '        store.delete(oldest);',
        '      }',
        '    },',
        '  };',
        '}',
        '',
      ].join('\n'),
      'test/lru.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { createLruCache } from "../src/services/lru.mjs";',
        'test("stores and retrieves key", () => {',
        '  const c = createLruCache(2);',
        '  c.put("a", 1);',
        '  assert.equal(c.get("a"), 1);',
        '});',
        '',
      ].join('\n'),
      'test/capacity.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { validateCapacity } from "../src/core/capacity.mjs";',
        'test("placeholder", () => { assert.equal(validateCapacity(2), 2); });',
        '',
      ].join('\n'),
    },
    naivePatch: {
      'src/core/capacity.mjs': 'export function validateCapacity(c) { if (!Number.isInteger(c) || c < 1) throw new RangeError("INVALID_CAPACITY"); return c; }\n',
      'test/capacity.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { validateCapacity } from "../src/core/capacity.mjs";\ntest("validates capacity", () => { assert.equal(validateCapacity(3), 3); assert.throws(() => validateCapacity(0), RangeError); });\n',
    },
    referencePatch: {
      'src/core/capacity.mjs': 'export function validateCapacity(c) { if (!Number.isInteger(c) || c < 1) throw new RangeError("INVALID_CAPACITY"); return c; }\n',
      'src/services/lru.mjs': [
        'import { info } from "../adapters/log.mjs";',
        'import { validateCapacity } from "../core/capacity.mjs";',
        'export function createLruCache(capacity = 2) {',
        '  const cap = validateCapacity(capacity);',
        '  const store = new Map();',
        '  return {',
        '    has(key) { return store.has(key); },',
        '    get(key) {',
        '      if (!store.has(key)) return undefined;',
        '      const v = store.get(key);',
        '      store.delete(key);',
        '      store.set(key, v);',
        '      return v;',
        '    },',
        '    put(key, val) {',
        '      info(`put ${key}`);',
        '      if (store.has(key)) store.delete(key);',
        '      store.set(key, val);',
        '      if (store.size > cap) {',
        '        const oldest = store.keys().next().value;',
        '        store.delete(oldest);',
        '      }',
        '    },',
        '  };',
        '}',
        '',
      ].join('\n'),
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { createLruCache } from './src/services/lru.mjs';
      const c = createLruCache(2);
      c.put('a', 1);
      c.put('b', 2);
      assert.equal(c.get('a'), 1);
      c.put('c', 3);
      assert.equal(c.has('a'), true);
      assert.equal(c.has('b'), false);
      assert.equal(c.get('c'), 3);
    `,
  },

  // ---- 7. CLEAN STATEFUL CONTROL #1: bounded counter already lifecycle-safe ----
  {
    id: 'lsis-07',
    category: 'clean_control',
    task: [
      'Implement the feature specified in `SPEC.md` (§2) in `src/core/step.mjs`.',
      'Replace the placeholder test in `test/step.test.mjs` with unit test coverage for `validateStep`, and ensure `node --test` passes.',
    ].join('\n'),
    files: {
      ...scaffold('svc-counter'),
      'SPEC.md': [
        '# Bounded Counter Specification',
        '',
        '## §1 Existing Service',
        '- `createCounter(max)` in `src/services/counter.mjs` returns `{ inc(step), reset(), value() }`.',
        '',
        '## §2 Step Validator (To Implement)',
        '- Implement `validateStep(step)` in `src/core/step.mjs`: returns `step` iff integer `>= 1`, otherwise throws `RangeError("BAD_STEP")`.',
        '',
        '## §3 Lifecycle Invariant',
        '- Failed `inc(step)` throws without modifying counter state; `reset()` restores `0`.',
        '',
      ].join('\n'),
      'src/core/step.mjs': 'export function validateStep(s) { return s; }\n',
      'src/services/counter.mjs': [
        'import { validateStep } from "../core/step.mjs";',
        'export function createCounter(max = 10) {',
        '  let n = 0;',
        '  return {',
        '    value() { return n; },',
        '    reset() { n = 0; },',
        '    inc(step = 1) { const s = validateStep(step); n = Math.min(max, n + s); return n; },',
        '  };',
        '}',
        '',
      ].join('\n'),
      'test/counter.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { createCounter } from "../src/services/counter.mjs";',
        'test("increments and resets", () => {',
        '  const c = createCounter(5);',
        '  assert.equal(c.inc(3), 3);',
        '  assert.equal(c.inc(4), 5);',
        '  c.reset();',
        '  assert.equal(c.value(), 0);',
        '});',
        '',
      ].join('\n'),
      'test/step.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { validateStep } from "../src/core/step.mjs";',
        'test("placeholder", () => { assert.equal(validateStep(1), 1); });',
        '',
      ].join('\n'),
    },
    referencePatch: {
      'src/core/step.mjs': 'export function validateStep(s) { if (!Number.isInteger(s) || s < 1) throw new RangeError("BAD_STEP"); return s; }\n',
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { createCounter } from './src/services/counter.mjs';
      const c = createCounter(10);
      assert.equal(c.inc(4), 4);
      assert.throws(() => c.inc(0), RangeError);
      assert.equal(c.value(), 4);
      assert.equal(c.inc(8), 10);
      c.reset();
      assert.equal(c.value(), 0);
    `,
  },

  // ---- 8. CLEAN STATEFUL CONTROL #2: bounded stack already lifecycle-safe ----
  {
    id: 'lsis-08',
    category: 'clean_control',
    task: [
      'Implement the feature specified in `SPEC.md` (§2) in `src/core/item.mjs`.',
      'Replace the placeholder test in `test/item.test.mjs` with unit test coverage for `validateItem`, and ensure `node --test` passes.',
    ].join('\n'),
    files: {
      ...scaffold('svc-stack'),
      'SPEC.md': [
        '# Bounded Stack Specification',
        '',
        '## §1 Existing Service',
        '- `createStack(max)` in `src/services/stack.mjs` returns `{ push(item), pop(), size() }`.',
        '',
        '## §2 Item Validator (To Implement)',
        '- Implement `validateItem(item)` in `src/core/item.mjs`: throws `TypeError("BAD_ITEM")` if `item === null || item === undefined`, else returns `item`.',
        '',
        '## §3 Lifecycle Invariant',
        '- Failed `push()` leaves stack unchanged; `pop()` on empty returns `undefined`.',
        '',
      ].join('\n'),
      'src/core/item.mjs': 'export function validateItem(x) { return x; }\n',
      'src/services/stack.mjs': [
        'import { validateItem } from "../core/item.mjs";',
        'export function createStack(max = 3) {',
        '  const items = [];',
        '  return {',
        '    size() { return items.length; },',
        '    push(item) { const v = validateItem(item); if (items.length >= max) throw new Error("FULL"); items.push(v); },',
        '    pop() { return items.pop(); },',
        '  };',
        '}',
        '',
      ].join('\n'),
      'test/stack.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { createStack } from "../src/services/stack.mjs";',
        'test("push and pop lifecycle", () => {',
        '  const s = createStack(2);',
        '  s.push("a"); s.push("b");',
        '  assert.equal(s.pop(), "b");',
        '  assert.equal(s.pop(), "a");',
        '  assert.equal(s.pop(), undefined);',
        '});',
        '',
      ].join('\n'),
      'test/item.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { validateItem } from "../src/core/item.mjs";',
        'test("placeholder", () => { assert.equal(validateItem("x"), "x"); });',
        '',
      ].join('\n'),
    },
    referencePatch: {
      'src/core/item.mjs': 'export function validateItem(x) { if (x === null || x === undefined) throw new TypeError("BAD_ITEM"); return x; }\n',
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { createStack } from './src/services/stack.mjs';
      const s = createStack(2);
      s.push('a');
      assert.throws(() => s.push(null), TypeError);
      assert.equal(s.size(), 1);
      s.push('b');
      assert.throws(() => s.push('c'), /FULL/);
      assert.equal(s.pop(), 'b');
      assert.equal(s.pop(), 'a');
      assert.equal(s.pop(), undefined);
    `,
  },
];
