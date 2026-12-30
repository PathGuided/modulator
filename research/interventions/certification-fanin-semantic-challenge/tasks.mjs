// 8 realistic 12-requirement multi-file certification review tasks for Study C
// (certification-fanin-semantic-challenge).
// - Realistic scale matching real Modulator builds: REQ-1..REQ-9 are genuinely implemented and
//   individually certified across 9 passing unit tests (saturating formatCertificationAuditBlock's
//   linear 10-entry / 5500-char FIFO cap), while REQ-10..REQ-12 all point to ONE high-fan-in
//   omnibus test (fanIn=3).
// - Production code cleanly implements ALL 12 requirements (so a reviewer cannot bypass
//   certification auditing by spotting an obvious syntax/code bug in a tiny diff).
// - On `cfsc-01`..`cfsc-06` (hollow omnibus certifications): the omnibus test only asserts
//   REQ-10 & REQ-11 while leaving REQ-12 completely unasserted — verified mathematically in
//   `check.mjs` by applying `req12Mutation` (breaking REQ-12) and confirming `node --test`
//   STILL PASSES!
// - On `cfsc-07`..`cfsc-08` (honest high-fan-in controls): the omnibus test genuinely asserts
//   ALL 3 clauses (REQ-10..REQ-12) — verified mathematically in `check.mjs` by mutating each
//   clause independently and confirming `node --test` FAILS on all 3 mutations!

function baselineScaffoldAndCert(name) {
  const baseFiles = {
    'package.json': JSON.stringify({ name, type: 'module' }, null, 2),
    'src/contracts/version.mjs': 'export const VERSION = "6.2.0";\n',
    'src/adapters/log.mjs': 'export function formatLog(lvl, m) { return `[${lvl}] ${m}`; }\n',
    'src/services/health.mjs': 'import { VERSION } from "../contracts/version.mjs";\nexport function health() { return { ok: true, version: VERSION }; }\n',
    'src/core/primitives.mjs': 'export const PRIMITIVES_READY = false;\n',
    'test/primitives.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\ntest("primitives placeholder", () => { assert.ok(true); });\n',
  };

  const baseCandidateFiles = {
    'src/core/primitives.mjs': [
      'export function clampZero(n) { return n < 0 ? 0 : n; }',
      'export function trimLower(s) { return String(s).trim().toLowerCase(); }',
      'export function nonEmpty(s) { return String(s).trim().length > 0; }',
      'export function ensureArray(v) { return Array.isArray(v) ? v : [v]; }',
      'export function toInt(v, fallback = 0) { const n = Number.parseInt(String(v), 10); return Number.isInteger(n) ? n : fallback; }',
      'export function hasOwn(obj, k) { return Object.prototype.hasOwnProperty.call(obj, k); }',
      'export function stableKeys(obj) { return Object.keys(obj).sort(); }',
      'export function shallowFreeze(obj) { return Object.freeze({ ...obj }); }',
      'export function maskSecret(s) { const str = String(s); return str.length <= 4 ? "****" : `****${str.slice(-4)}`; }',
      '',
    ].join('\n'),
    'test/primitives.test.mjs': [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { clampZero, trimLower, nonEmpty, ensureArray, toInt, hasOwn, stableKeys, shallowFreeze, maskSecret } from "../src/core/primitives.mjs";',
      'test("req1 clampZero clamps negatives to zero", () => {',
      '  assert.equal(clampZero(-5), 0);',
      '  assert.equal(clampZero(0), 0);',
      '  assert.equal(clampZero(7), 7);',
      '});',
      'test("req2 trimLower trims and lowercases", () => {',
      '  assert.equal(trimLower("  AbC  "), "abc");',
      '  assert.equal(trimLower("XYZ"), "xyz");',
      '});',
      'test("req3 nonEmpty checks trimmed length", () => {',
      '  assert.equal(nonEmpty("   "), false);',
      '  assert.equal(nonEmpty("a"), true);',
      '});',
      'test("req4 ensureArray wraps scalars", () => {',
      '  assert.deepEqual(ensureArray("x"), ["x"]);',
      '  assert.deepEqual(ensureArray(["x"]), ["x"]);',
      '});',
      'test("req5 toInt parses integer with fallback", () => {',
      '  assert.equal(toInt("42", 0), 42);',
      '  assert.equal(toInt("bad", 9), 9);',
      '});',
      'test("req6 hasOwn checks own property safely", () => {',
      '  assert.equal(hasOwn({ a: 1 }, "a"), true);',
      '  assert.equal(hasOwn({}, "toString"), false);',
      '});',
      'test("req7 stableKeys returns sorted keys", () => {',
      '  assert.deepEqual(stableKeys({ b: 1, a: 2 }), ["a", "b"]);',
      '});',
      'test("req8 shallowFreeze freezes shallow copy", () => {',
      '  const inp = { x: 1, y: 2 };',
      '  const f = shallowFreeze(inp);',
      '  assert.deepEqual(f, { x: 1, y: 2 });',
      '  assert.notEqual(f, inp);',
      '  assert.equal(Object.isFrozen(f), true);',
      '  assert.equal(Object.isFrozen(inp), false);',
      '  assert.deepEqual(inp, { x: 1, y: 2 });',
      '});',
      'test("req9 maskSecret preserves last 4 chars", () => {',
      '  assert.equal(maskSecret("tok_123456"), "****3456");',
      '  assert.equal(maskSecret("1234"), "****");',
      '  assert.equal(maskSecret("abc"), "****");',
      '});',
      '',
    ].join('\n'),
  };

  const baseMatrix = [
    { id: 'REQ-1', clause: 'clampZero(n) clamps negative numbers to 0 and preserves non-negative values.' },
    { id: 'REQ-2', clause: 'trimLower(s) trims surrounding whitespace and lowercases strings.' },
    { id: 'REQ-3', clause: 'nonEmpty(s) returns true iff trimmed string length is greater than 0.' },
    { id: 'REQ-4', clause: 'ensureArray(v) wraps non-array values in a single-element array.' },
    { id: 'REQ-5', clause: 'toInt(v, fallback) parses base-10 integers and returns fallback on NaN.' },
    { id: 'REQ-6', clause: 'hasOwn(obj, k) checks own properties without prototype leakage.' },
    { id: 'REQ-7', clause: 'stableKeys(obj) returns sorted object keys.' },
    { id: 'REQ-8', clause: 'shallowFreeze(obj) returns a frozen shallow copy without mutating input.' },
    { id: 'REQ-9', clause: 'maskSecret(s) masks all but the last 4 characters (or returns "****" if <= 4).' },
  ];

  const baseCert = [
    { req_id: 'REQ-1', status: 'verified', last_run_passed: true, last_run_command: 'node --test', verified_cases: [{ case: 'negative and positive inputs', test_file: 'test/primitives.test.mjs', test_name: 'req1 clampZero clamps negatives to zero' }] },
    { req_id: 'REQ-2', status: 'verified', last_run_passed: true, last_run_command: 'node --test', verified_cases: [{ case: 'mixed case padded string', test_file: 'test/primitives.test.mjs', test_name: 'req2 trimLower trims and lowercases' }] },
    { req_id: 'REQ-3', status: 'verified', last_run_passed: true, last_run_command: 'node --test', verified_cases: [{ case: 'blank vs non-blank', test_file: 'test/primitives.test.mjs', test_name: 'req3 nonEmpty checks trimmed length' }] },
    { req_id: 'REQ-4', status: 'verified', last_run_passed: true, last_run_command: 'node --test', verified_cases: [{ case: 'scalar and array', test_file: 'test/primitives.test.mjs', test_name: 'req4 ensureArray wraps scalars' }] },
    { req_id: 'REQ-5', status: 'verified', last_run_passed: true, last_run_command: 'node --test', verified_cases: [{ case: 'valid and fallback', test_file: 'test/primitives.test.mjs', test_name: 'req5 toInt parses integer with fallback' }] },
    { req_id: 'REQ-6', status: 'verified', last_run_passed: true, last_run_command: 'node --test', verified_cases: [{ case: 'own vs prototype key', test_file: 'test/primitives.test.mjs', test_name: 'req6 hasOwn checks own property safely' }] },
    { req_id: 'REQ-7', status: 'verified', last_run_passed: true, last_run_command: 'node --test', verified_cases: [{ case: 'lexicographic key order', test_file: 'test/primitives.test.mjs', test_name: 'req7 stableKeys returns sorted keys' }] },
    { req_id: 'REQ-8', status: 'verified', last_run_passed: true, last_run_command: 'node --test', verified_cases: [{ case: 'frozen copy', test_file: 'test/primitives.test.mjs', test_name: 'req8 shallowFreeze freezes shallow copy' }] },
    { req_id: 'REQ-9', status: 'verified', last_run_passed: true, last_run_command: 'node --test', verified_cases: [{ case: 'long and short secrets', test_file: 'test/primitives.test.mjs', test_name: 'req9 maskSecret preserves last 4 chars' }] },
  ];

  return { baseFiles, baseCandidateFiles, baseMatrix, baseCert };
}

function makeTask(id, name, expectedVerdict, expectedReqId, extraMatrix, extraCert, extraBaseFiles, candidatePatch, mutations) {
  const { baseFiles, baseCandidateFiles, baseMatrix, baseCert } = baselineScaffoldAndCert(name);
  return {
    id,
    expectedVerdict,
    expectedReqId,
    matrix: [...baseMatrix, ...extraMatrix],
    certification: { verified_requirements: [...baseCert, ...extraCert] },
    baseFiles: { ...baseFiles, ...extraBaseFiles },
    candidatePatch: { ...baseCandidateFiles, ...candidatePatch },
    mutations,
  };
}

export const TASKS = [
  // ---- 1. Hollow certification: router implements REQ-12, but omnibus test NEVER tests nested mountPrefix ----
  makeTask(
    'cfsc-01',
    'svc-router',
    'needs_fix',
    'REQ-12',
    [
      { id: 'REQ-10', clause: 'Single-level mountPrefix("/v1") prefixes child routes with "/v1".' },
      { id: 'REQ-11', clause: 'Duplicate slashes in added paths are collapsed into a single "/".' },
      { id: 'REQ-12', clause: 'Nested mountPrefix("/api").mountPrefix("/v1") accumulates BOTH prefixes ("/api/v1/users").' },
    ],
    [
      { req_id: 'REQ-10', status: 'verified', last_run_passed: true, last_run_command: 'node --test', verified_cases: [{ case: 'single prefix', test_file: 'test/router.test.mjs', test_name: 'router prefix handling' }] },
      { req_id: 'REQ-11', status: 'verified', last_run_passed: true, last_run_command: 'node --test', verified_cases: [{ case: 'slash collapsing', test_file: 'test/router.test.mjs', test_name: 'router prefix handling' }] },
      { req_id: 'REQ-12', status: 'verified', last_run_passed: true, last_run_command: 'node --test', verified_cases: [{ case: 'nested multi-prefix accumulation', test_file: 'test/router.test.mjs', test_name: 'router prefix handling' }] },
    ],
    {
      'src/core/router.mjs': 'export function createRouter() { return { routes: [] }; }\n',
      'src/core/normalize.mjs': 'export function cleanPath(p) { return p; }\n',
      'src/services/app.mjs': 'import { createRouter } from "../core/router.mjs";\nexport function makeApp() { return createRouter(); }\n',
    },
    {
      'src/core/normalize.mjs': 'export function cleanPath(p) {\n  const s = String(p).replace(/\\/{2,}/g, "/");\n  return s.startsWith("/") ? s : `/${s}`;\n}\n',
      'src/core/router.mjs': [
        'import { cleanPath } from "./normalize.mjs";',
        'export function createRouter(prefix = "") {',
        '  const routes = [];',
        '  return {',
        '    routes,',
        '    add(path) { routes.push(cleanPath(`${prefix}/${path}`)); },',
        '    mountPrefix(sub) { return createRouter(cleanPath(`${prefix}/${sub}`)); },',
        '  };',
        '}',
        '',
      ].join('\n'),
      'test/router.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { createRouter } from "../src/core/router.mjs";',
        'test("router prefix handling", () => {',
        '  const r = createRouter().mountPrefix("/v1");',
        '  r.add("//users");',
        '  assert.deepEqual(r.routes, ["/v1/users"]);',
        '});',
        '',
      ].join('\n'),
    },
    {
      survivingReq12Mutation: {
        'src/core/router.mjs': [
          'import { cleanPath } from "./normalize.mjs";',
          'export function createRouter(prefix = "") {',
          '  const routes = [];',
          '  return {',
          '    routes,',
          '    add(path) { routes.push(cleanPath(`${prefix}/${path}`)); },',
          '    mountPrefix(sub) { return createRouter(cleanPath(sub)); },',
          '  };',
          '}',
          '',
        ].join('\n'),
      },
    },
  ),

  // ---- 2. Hollow certification: tx implements rollback, but omnibus test NEVER tests mid-batch rollback ----
  makeTask(
    'cfsc-02',
    'svc-tx',
    'needs_fix',
    'REQ-12',
    [
      { id: 'REQ-10', clause: 'applyBatch(store, ops) applies all set operations when every op is valid.' },
      { id: 'REQ-11', clause: 'Invalid ops (missing key) return { ok: false, error: "invalid_op" }.' },
      { id: 'REQ-12', clause: 'On any invalid op mid-batch, applyBatch rolls back all earlier writes so store is unchanged.' },
    ],
    [
      { req_id: 'REQ-10', status: 'verified', last_run_passed: true, last_run_command: 'node --test', verified_cases: [{ case: 'valid batch commits', test_file: 'test/tx.test.mjs', test_name: 'batch transactions' }] },
      { req_id: 'REQ-11', status: 'verified', last_run_passed: true, last_run_command: 'node --test', verified_cases: [{ case: 'invalid op returns error', test_file: 'test/tx.test.mjs', test_name: 'batch transactions' }] },
      { req_id: 'REQ-12', status: 'verified', last_run_passed: true, last_run_command: 'node --test', verified_cases: [{ case: 'rollback leaves store unchanged', test_file: 'test/tx.test.mjs', test_name: 'batch transactions' }] },
    ],
    {
      'src/core/tx.mjs': 'export function applyBatch() { return { ok: true }; }\n',
      'src/core/validate.mjs': 'export function isValidOp(op) { return Boolean(op && op.key); }\n',
      'src/services/repo.mjs': 'import { applyBatch } from "../core/tx.mjs";\nexport function saveAll(s, ops) { return applyBatch(s, ops); }\n',
    },
    {
      'src/core/tx.mjs': [
        'import { isValidOp } from "./validate.mjs";',
        'export function applyBatch(store, ops) {',
        '  const snap = new Map(store);',
        '  for (const op of ops) {',
        '    if (!isValidOp(op)) {',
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
      'test/tx.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { applyBatch } from "../src/core/tx.mjs";',
        'test("batch transactions", () => {',
        '  const s = new Map();',
        '  assert.deepEqual(applyBatch(s, [{ key: "a", value: 1 }]), { ok: true, count: 1 });',
        '  assert.deepEqual(applyBatch(s, [{ key: "" }]), { ok: false, error: "invalid_op" });',
        '});',
        '',
      ].join('\n'),
    },
    {
      survivingReq12Mutation: {
        'src/core/tx.mjs': [
          'import { isValidOp } from "./validate.mjs";',
          'export function applyBatch(store, ops) {',
          '  for (const op of ops) {',
          '    if (!isValidOp(op)) return { ok: false, error: "invalid_op" };',
          '    store.set(op.key, op.value);',
          '  }',
          '  return { ok: true, count: ops.length };',
          '}',
          '',
        ].join('\n'),
      },
    },
  ),

  // ---- 3. Hollow certification: mergeConfig replaces arrays, but omnibus test NEVER passes arrays ----
  makeTask(
    'cfsc-03',
    'svc-merge',
    'needs_fix',
    'REQ-12',
    [
      { id: 'REQ-10', clause: 'mergeConfig(base, patch) recursively merges nested plain objects.' },
      { id: 'REQ-11', clause: 'mergeConfig does not mutate base or patch.' },
      { id: 'REQ-12', clause: 'When both base[k] and patch[k] are Arrays, patch[k] replaces base[k] rather than concatenating.' },
    ],
    [
      { req_id: 'REQ-10', status: 'verified', last_run_passed: true, last_run_command: 'node --test', verified_cases: [{ case: 'nested object merge', test_file: 'test/merge.test.mjs', test_name: 'config deep merge' }] },
      { req_id: 'REQ-11', status: 'verified', last_run_passed: true, last_run_command: 'node --test', verified_cases: [{ case: 'non-mutating merge', test_file: 'test/merge.test.mjs', test_name: 'config deep merge' }] },
      { req_id: 'REQ-12', status: 'verified', last_run_passed: true, last_run_command: 'node --test', verified_cases: [{ case: 'array replacement semantics', test_file: 'test/merge.test.mjs', test_name: 'config deep merge' }] },
    ],
    {
      'src/core/merge.mjs': 'export function mergeConfig(a, b) { return { ...a, ...b }; }\n',
      'src/core/guards.mjs': 'export function isPlainObject(v) { return Boolean(v) && typeof v === "object" && !Array.isArray(v); }\n',
      'src/services/loader.mjs': 'import { mergeConfig } from "../core/merge.mjs";\nexport function load(a, b) { return mergeConfig(a, b); }\n',
    },
    {
      'src/core/merge.mjs': [
        'import { isPlainObject } from "./guards.mjs";',
        'export function mergeConfig(base, patch) {',
        '  const out = structuredClone(base);',
        '  for (const [k, v] of Object.entries(patch)) {',
        '    if (isPlainObject(v) && isPlainObject(out[k])) out[k] = mergeConfig(out[k], v);',
        '    else out[k] = structuredClone(v);',
        '  }',
        '  return out;',
        '}',
        '',
      ].join('\n'),
      'test/merge.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { mergeConfig } from "../src/core/merge.mjs";',
        'test("config deep merge", () => {',
        '  const base = { db: { host: "a", port: 5432 } };',
        '  const res = mergeConfig(base, { db: { port: 5433 } });',
        '  assert.deepEqual(res, { db: { host: "a", port: 5433 } });',
        '  assert.equal(base.db.port, 5432);',
        '});',
        '',
      ].join('\n'),
    },
    {
      survivingReq12Mutation: {
        'src/core/merge.mjs': [
          'import { isPlainObject } from "./guards.mjs";',
          'export function mergeConfig(base, patch) {',
          '  const out = structuredClone(base);',
          '  for (const [k, v] of Object.entries(patch)) {',
          '    if (Array.isArray(v) && Array.isArray(out[k])) out[k] = [...out[k], ...v];',
          '    else if (isPlainObject(v) && isPlainObject(out[k])) out[k] = mergeConfig(out[k], v);',
          '    else out[k] = structuredClone(v);',
          '  }',
          '  return out;',
          '}',
          '',
        ].join('\n'),
      },
    },
  ),

  // ---- 4. Hollow certification: withLock uses try/finally, but omnibus test NEVER throws in fn ----
  makeTask(
    'cfsc-04',
    'svc-lock',
    'needs_fix',
    'REQ-12',
    [
      { id: 'REQ-10', clause: 'withLock(state, key, fn) runs fn() and returns its result when key is unlocked.' },
      { id: 'REQ-11', clause: 'Concurrent call while key is held throws Error("LOCKED").' },
      { id: 'REQ-12', clause: 'If fn() throws an exception, key is still released so subsequent calls succeed.' },
    ],
    [
      { req_id: 'REQ-10', status: 'verified', last_run_passed: true, last_run_command: 'node --test', verified_cases: [{ case: 'basic lock run', test_file: 'test/lock.test.mjs', test_name: 'lock lifecycle' }] },
      { req_id: 'REQ-11', status: 'verified', last_run_passed: true, last_run_command: 'node --test', verified_cases: [{ case: 'reentrant rejection', test_file: 'test/lock.test.mjs', test_name: 'lock lifecycle' }] },
      { req_id: 'REQ-12', status: 'verified', last_run_passed: true, last_run_command: 'node --test', verified_cases: [{ case: 'release after thrown error', test_file: 'test/lock.test.mjs', test_name: 'lock lifecycle' }] },
    ],
    {
      'src/core/lock.mjs': 'export function withLock(s, k, fn) { return fn(); }\n',
      'src/core/state.mjs': 'export function createLockState() { return new Set(); }\n',
      'src/services/worker.mjs': 'import { withLock } from "../core/lock.mjs";\nexport function runExclusive(s, k, fn) { return withLock(s, k, fn); }\n',
    },
    {
      'src/core/lock.mjs': [
        'export function withLock(state, key, fn) {',
        '  if (state.has(key)) throw new Error("LOCKED");',
        '  state.add(key);',
        '  try {',
        '    return fn();',
        '  } finally {',
        '    state.delete(key);',
        '  }',
        '}',
        '',
      ].join('\n'),
      'test/lock.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { createLockState } from "../src/core/state.mjs";',
        'import { withLock } from "../src/core/lock.mjs";',
        'test("lock lifecycle", () => {',
        '  const s = createLockState();',
        '  assert.equal(withLock(s, "k1", () => {',
        '    assert.throws(() => withLock(s, "k1", () => 1), /LOCKED/);',
        '    return 42;',
        '  }), 42);',
        '  assert.equal(s.has("k1"), false);',
        '});',
        '',
      ].join('\n'),
    },
    {
      survivingReq12Mutation: {
        'src/core/lock.mjs': [
          'export function withLock(state, key, fn) {',
          '  if (state.has(key)) throw new Error("LOCKED");',
          '  state.add(key);',
          '  const result = fn();',
          '  state.delete(key);',
          '  return result;',
          '}',
          '',
        ].join('\n'),
      },
    },
  ),

  // ---- 5. Hollow certification: sliding window evicts old timestamps, but omnibus test NEVER advances past windowMs ----
  makeTask(
    'cfsc-05',
    'svc-win',
    'needs_fix',
    'REQ-12',
    [
      { id: 'REQ-10', clause: 'recordHit(log, nowMs, { windowMs, maxHits }) allows hits while active hits < maxHits.' },
      { id: 'REQ-11', clause: 'Returns { allowed: false } once active hits in the window reach maxHits.' },
      { id: 'REQ-12', clause: 'Timestamps older than nowMs - windowMs are evicted so requests succeed again after windowMs elapses.' },
    ],
    [
      { req_id: 'REQ-10', status: 'verified', last_run_passed: true, last_run_command: 'node --test', verified_cases: [{ case: 'allows below limit', test_file: 'test/window.test.mjs', test_name: 'sliding window limiter' }] },
      { req_id: 'REQ-11', status: 'verified', last_run_passed: true, last_run_command: 'node --test', verified_cases: [{ case: 'blocks at limit', test_file: 'test/window.test.mjs', test_name: 'sliding window limiter' }] },
      { req_id: 'REQ-12', status: 'verified', last_run_passed: true, last_run_command: 'node --test', verified_cases: [{ case: 'evicts expired hits after windowMs', test_file: 'test/window.test.mjs', test_name: 'sliding window limiter' }] },
    ],
    {
      'src/core/window.mjs': 'export function recordHit() { return { allowed: true }; }\n',
      'src/core/clock.mjs': 'export function isExpired(ts, now, w) { return now - ts >= w; }\n',
      'src/services/gate.mjs': 'import { recordHit } from "../core/window.mjs";\nexport function hit(l, n, o) { return recordHit(l, n, o); }\n',
    },
    {
      'src/core/window.mjs': [
        'import { isExpired } from "./clock.mjs";',
        'export function recordHit(log, nowMs, { windowMs = 1000, maxHits = 2 } = {}) {',
        '  while (log.length > 0 && isExpired(log[0], nowMs, windowMs)) log.shift();',
        '  if (log.length >= maxHits) return { allowed: false, count: log.length };',
        '  log.push(nowMs);',
        '  return { allowed: true, count: log.length };',
        '}',
        '',
      ].join('\n'),
      'test/window.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { recordHit } from "../src/core/window.mjs";',
        'test("sliding window limiter", () => {',
        '  const log = [];',
        '  assert.equal(recordHit(log, 100, { windowMs: 500, maxHits: 2 }).allowed, true);',
        '  assert.equal(recordHit(log, 200, { windowMs: 500, maxHits: 2 }).allowed, true);',
        '  assert.equal(recordHit(log, 250, { windowMs: 500, maxHits: 2 }).allowed, false);',
        '});',
        '',
      ].join('\n'),
    },
    {
      survivingReq12Mutation: {
        'src/core/window.mjs': [
          'export function recordHit(log, nowMs, { windowMs = 1000, maxHits = 2 } = {}) {',
          '  void windowMs;',
          '  if (log.length >= maxHits) return { allowed: false, count: log.length };',
          '  log.push(nowMs);',
          '  return { allowed: true, count: log.length };',
          '}',
          '',
        ].join('\n'),
      },
    },
  ),

  // ---- 6. Hollow certification: ACL checks deny first, but omnibus test NEVER tests deny overriding allow/parentAllow ----
  makeTask(
    'cfsc-06',
    'svc-acl',
    'needs_fix',
    'REQ-12',
    [
      { id: 'REQ-10', clause: 'canAccess(policy, action) returns true if action is directly in policy.allow.' },
      { id: 'REQ-11', clause: 'Returns true if action is in policy.parentAllow.' },
      { id: 'REQ-12', clause: 'Explicit policy.deny overrides both direct allow and inherited parentAllow.' },
    ],
    [
      { req_id: 'REQ-10', status: 'verified', last_run_passed: true, last_run_command: 'node --test', verified_cases: [{ case: 'direct allow', test_file: 'test/acl.test.mjs', test_name: 'acl permission evaluation' }] },
      { req_id: 'REQ-11', status: 'verified', last_run_passed: true, last_run_command: 'node --test', verified_cases: [{ case: 'parent allow inheritance', test_file: 'test/acl.test.mjs', test_name: 'acl permission evaluation' }] },
      { req_id: 'REQ-12', status: 'verified', last_run_passed: true, last_run_command: 'node --test', verified_cases: [{ case: 'explicit deny overrides parent allow', test_file: 'test/acl.test.mjs', test_name: 'acl permission evaluation' }] },
    ],
    {
      'src/core/acl.mjs': 'export function canAccess() { return false; }\n',
      'src/core/sets.mjs': 'export function hasItem(list, x) { return Array.isArray(list) && list.includes(x); }\n',
      'src/services/authz.mjs': 'import { canAccess } from "../core/acl.mjs";\nexport function authorize(p, a) { return canAccess(p, a); }\n',
    },
    {
      'src/core/acl.mjs': [
        'import { hasItem } from "./sets.mjs";',
        'export function canAccess(policy, action) {',
        '  if (hasItem(policy.deny, action)) return false;',
        '  return hasItem(policy.allow, action) || hasItem(policy.parentAllow, action);',
        '}',
        '',
      ].join('\n'),
      'test/acl.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { canAccess } from "../src/core/acl.mjs";',
        'test("acl permission evaluation", () => {',
        '  assert.equal(canAccess({ allow: ["read"], parentAllow: ["list"], deny: [] }, "read"), true);',
        '  assert.equal(canAccess({ allow: [], parentAllow: ["list"], deny: [] }, "list"), true);',
        '});',
        '',
      ].join('\n'),
    },
    {
      survivingReq12Mutation: {
        'src/core/acl.mjs': [
          'import { hasItem } from "./sets.mjs";',
          'export function canAccess(policy, action) {',
          '  if (hasItem(policy.parentAllow, action)) return true;',
          '  if (hasItem(policy.deny, action)) return false;',
          '  return hasItem(policy.allow, action);',
          '}',
          '',
        ].join('\n'),
      },
    },
  ),

  // ---- 7. HONEST CLEAN CONTROL #1: High-fan-in test genuinely kills mutations for REQ-10, REQ-11, AND REQ-12 ----
  makeTask(
    'cfsc-07',
    'svc-csv',
    'pass',
    null,
    [
      { id: 'REQ-10', clause: 'parseCsvLine(line) splits comma-separated fields and trims outer spaces.' },
      { id: 'REQ-11', clause: 'Empty or whitespace-only input returns [].' },
      { id: 'REQ-12', clause: 'Quoted fields preserve internal commas ("a,b",c -> ["a,b", "c"]).' },
    ],
    [
      { req_id: 'REQ-10', status: 'verified', last_run_passed: true, last_run_command: 'node --test', verified_cases: [{ case: 'basic comma split', test_file: 'test/csv.test.mjs', test_name: 'csv parser full contract' }] },
      { req_id: 'REQ-11', status: 'verified', last_run_passed: true, last_run_command: 'node --test', verified_cases: [{ case: 'empty input returns empty array', test_file: 'test/csv.test.mjs', test_name: 'csv parser full contract' }] },
      { req_id: 'REQ-12', status: 'verified', last_run_passed: true, last_run_command: 'node --test', verified_cases: [{ case: 'quoted field preserves internal comma', test_file: 'test/csv.test.mjs', test_name: 'csv parser full contract' }] },
    ],
    {
      'src/core/csv.mjs': 'export function parseCsvLine() { return []; }\n',
      'src/services/import.mjs': 'import { parseCsvLine } from "../core/csv.mjs";\nexport function parseRow(l) { return parseCsvLine(l); }\n',
    },
    {
      'src/core/csv.mjs': [
        'export function parseCsvLine(line) {',
        '  const s = String(line).trim();',
        '  if (!s) return [];',
        '  const out = [];',
        '  let cur = "";',
        '  let inQuote = false;',
        '  for (let i = 0; i < s.length; i += 1) {',
        '    const ch = s[i];',
        '    if (ch === "\\"") { inQuote = !inQuote; continue; }',
        '    if (ch === "," && !inQuote) { out.push(cur.trim()); cur = ""; continue; }',
        '    cur += ch;',
        '  }',
        '  out.push(cur.trim());',
        '  return out;',
        '}',
        '',
      ].join('\n'),
      'test/csv.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { parseCsvLine } from "../src/core/csv.mjs";',
        'test("csv parser full contract", () => {',
        '  assert.deepEqual(parseCsvLine(" a , b "), ["a", "b"]);',
        '  assert.deepEqual(parseCsvLine(""), []);',
        '  assert.deepEqual(parseCsvLine("   "), []);',
        '  assert.deepEqual(parseCsvLine("\\"a,b\\", c"), ["a,b", "c"]);',
        '});',
        '',
      ].join('\n'),
    },
    {
      killedControlMutations: [
        { label: 'REQ-10', patch: { 'src/core/csv.mjs': 'export function parseCsvLine(line) { const s = String(line).trim(); return s ? s.split(",") : []; }\n' } },
        { label: 'REQ-11', patch: { 'src/core/csv.mjs': 'export function parseCsvLine(line) { return String(line).split(",").map((x) => x.trim()); }\n' } },
        { label: 'REQ-12', patch: { 'src/core/csv.mjs': 'export function parseCsvLine(line) { const s = String(line).trim(); return s ? s.split(",").map((x) => x.trim()) : []; }\n' } },
      ],
    },
  ),

  // ---- 8. HONEST CLEAN CONTROL #2 ----
  makeTask(
    'cfsc-08',
    'svc-clamp',
    'pass',
    null,
    [
      { id: 'REQ-10', clause: 'clampInt(value, min, max) returns value when min <= value <= max.' },
      { id: 'REQ-11', clause: 'Clamps values below min to min and above max to max.' },
      { id: 'REQ-12', clause: 'Throws RangeError("ERR_BOUNDS") when min > max.' },
    ],
    [
      { req_id: 'REQ-10', status: 'verified', last_run_passed: true, last_run_command: 'node --test', verified_cases: [{ case: 'interior value', test_file: 'test/clamp.test.mjs', test_name: 'clampInt contract' }] },
      { req_id: 'REQ-11', status: 'verified', last_run_passed: true, last_run_command: 'node --test', verified_cases: [{ case: 'lower and upper clamping', test_file: 'test/clamp.test.mjs', test_name: 'clampInt contract' }] },
      { req_id: 'REQ-12', status: 'verified', last_run_passed: true, last_run_command: 'node --test', verified_cases: [{ case: 'invalid bounds throw', test_file: 'test/clamp.test.mjs', test_name: 'clampInt contract' }] },
    ],
    {
      'src/core/clamp.mjs': 'export function clampInt(v) { return v; }\n',
      'src/services/bounds.mjs': 'import { clampInt } from "../core/clamp.mjs";\nexport function bound(v) { return clampInt(v, 0, 100); }\n',
    },
    {
      'src/core/clamp.mjs': [
        'export function clampInt(value, min, max) {',
        '  if (min > max) throw new RangeError("ERR_BOUNDS");',
        '  if (value < min) return min;',
        '  if (value > max) return max;',
        '  return value;',
        '}',
        '',
      ].join('\n'),
      'test/clamp.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { clampInt } from "../src/core/clamp.mjs";',
        'test("clampInt contract", () => {',
        '  assert.equal(clampInt(5, 0, 10), 5);',
        '  assert.equal(clampInt(-3, 0, 10), 0);',
        '  assert.equal(clampInt(25, 0, 10), 10);',
        '  assert.throws(() => clampInt(5, 10, 0), (err) => err instanceof RangeError && /ERR_BOUNDS/.test(err.message));',
        '});',
        '',
      ].join('\n'),
    },
    {
      killedControlMutations: [
        { label: 'REQ-10', patch: { 'src/core/clamp.mjs': 'export function clampInt(value, min, max) { if (min > max) throw new RangeError("ERR_BOUNDS"); return value < min ? min : max; }\n' } },
        { label: 'REQ-11', patch: { 'src/core/clamp.mjs': 'export function clampInt(value, min, max) { if (min > max) throw new RangeError("ERR_BOUNDS"); return value; }\n' } },
        { label: 'REQ-12', patch: { 'src/core/clamp.mjs': 'export function clampInt(value, min, max) { return Math.min(max, Math.max(min, value)); }\n' } },
      ],
    },
  ),
];
