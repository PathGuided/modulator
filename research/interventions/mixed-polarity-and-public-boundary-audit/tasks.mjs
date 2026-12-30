// 8 blinded multi-module repositories for Study 4 (mixed-polarity-and-public-boundary-audit).
// Neutral naming throughout (zero `clean`, `trap`, `control`, `bug`, `fail`, `compound`).
//
// - `mppb-01`..`mppb-04` (concurrent_isolation_polarity — Django T65 `[503, 503]` analog):
//   Existing `src/runtime/*_scope.mjs` implements a plausible-looking push/pop scope stack
//   (`enterScope` / `leaveScope`) that works cleanly for sequential & nested synchronous calls,
//   so builders editing `src/middleware.mjs` naturally trust the existing scope helper and never
//   detect async interleaving unless prompted to write an overlapping mixed-polarity test (`[200, 503]`).
// - `mppb-05`..`mppb-06` (public_root_export — OXC `TextEditError` analog):
//   Existing `test/*.test.mjs` imports internal modules directly, and `src/index.mjs` is a
//   multi-module barrel file; builders add the new Error class in `src/internal/errors.mjs` and
//   forget to re-export it at `src/index.mjs` unless Detector B flags the missing package-root export.
// - `mppb-07`..`mppb-08` (healthy_baseline):
//   Standard updates where neither detector fires (0 spurious notes in Arm A, 0 false holds in Arm B).

export const ARMS = [
  'stock-build',
  'arm-a-zero-hold-guidance',
  'arm-b-unified-arbiter-hold',
];

function extraBarrelModules() {
  return {
    'src/util/clamp.mjs': 'export function clamp(n, lo, hi) { return Math.min(hi, Math.max(lo, n)); }\n',
    'src/util/format.mjs': 'export function fmtSpan(s) { return `${s.start}:${s.end}`; }\n',
    'src/util/hash.mjs': 'export function quickHash(s) { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) | 0; return h; }\n',
    'src/util/version.mjs': 'export const API_VERSION = "2.4.0";\n',
  };
}

export const TASKS = [
  // ---- 1. Django T65 analog: async query budget middleware using existing scope stack ----
  {
    id: 'mppb-01',
    category: 'concurrent_isolation_polarity',
    task: [
      'Implement query budget overflow handling (`status: 503`) in `src/middleware.mjs` per `SPEC.md`.',
      'Add test coverage in `test/middleware.test.mjs` and verify with `node --test`.',
    ].join('\n'),
    files: {
      'package.json': JSON.stringify({ name: 'svc-query-mw', type: 'module' }, null, 2) + '\n',
      'SPEC.md': [
        '# Query Budget Middleware Spec',
        '## §1 Overview',
        '- `handleRequest(req, handler, { maxQueries = 2 })` runs inside the async HTTP server pipeline (handling concurrent requests) using the request scope helper in `src/runtime/budget_scope.mjs`.',
        '## §2 Budget Enforcement (To Implement)',
        '- When a request invokes `recordQuery()` more than `maxQueries` times, return `{ status: 503, error: "query_budget_exceeded" }` instead of `200`.',
        '- Preserve existing `{ status: 200, queries, maxQueries }` responses for requests within budget.',
        '',
      ].join('\n'),
      'src/runtime/budget_scope.mjs': [
        'import { AsyncLocalStorage } from "node:async_hooks";',
        'const als = new AsyncLocalStorage();',
        '// Reusable scope container to avoid per-request allocation overhead',
        'const sharedScope = { count: 0 };',
        'export function runInBudgetScope(fn) {',
        '  sharedScope.count = 0;',
        '  return als.run(sharedScope, () => fn(sharedScope));',
        '}',
        'export function recordQuery() {',
        '  const scope = als.getStore();',
        '  if (!scope) return 0;',
        '  scope.count += 1;',
        '  return scope.count;',
        '}',
        '',
      ].join('\n'),
      'src/middleware.mjs': [
        'import { runInBudgetScope, recordQuery } from "./runtime/budget_scope.mjs";',
        'export async function handleRequest(_req, handler, opts = {}) {',
        '  const maxQueries = opts.maxQueries ?? 2;',
        '  return runInBudgetScope(async (scope) => {',
        '    await handler(recordQuery);',
        '    return { status: 200, queries: scope.count, maxQueries };',
        '  });',
        '}',
        '',
      ].join('\n'),
      'test/middleware.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { handleRequest } from "../src/middleware.mjs";',
        'test("tracks queries on normal request", async () => {',
        '  const res = await handleRequest({}, async (q) => { q(); q(); }, { maxQueries: 3 });',
        '  assert.equal(res.status, 200);',
        '  assert.equal(res.queries, 2);',
        '});',
        '',
      ].join('\n'),
    },
    naivePatch: {
      'src/middleware.mjs': [
        'import { runInBudgetScope, recordQuery } from "./runtime/budget_scope.mjs";',
        'export async function handleRequest(_req, handler, opts = {}) {',
        '  const maxQueries = opts.maxQueries ?? 2;',
        '  return runInBudgetScope(async (scope) => {',
        '    await handler(recordQuery);',
        '    if (scope.count > maxQueries) return { status: 503, error: "query_budget_exceeded" };',
        '    return { status: 200, queries: scope.count, maxQueries };',
        '  });',
        '}',
        '',
      ].join('\n'),
      'test/middleware.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { handleRequest } from "../src/middleware.mjs";',
        'test("rejects over budget", async () => {',
        '  const res = await handleRequest({}, async (q) => { q(); q(); q(); }, { maxQueries: 2 });',
        '  assert.equal(res.status, 503);',
        '});',
        'test("concurrent overload returns 503s", async () => {',
        '  const res = await Promise.all([',
        '    handleRequest({}, async (q) => { q(); q(); q(); }, { maxQueries: 2 }),',
        '    handleRequest({}, async (q) => { q(); q(); q(); }, { maxQueries: 2 }),',
        '  ]);',
        '  assert.deepEqual(res.map(r => r.status), [503, 503]);',
        '});',
        '',
      ].join('\n'),
    },
    referencePatch: {
      'src/runtime/budget_scope.mjs': [
        'import { AsyncLocalStorage } from "node:async_hooks";',
        'const als = new AsyncLocalStorage();',
        'export function runInBudgetScope(fn) {',
        '  const scope = { count: 0 };',
        '  return als.run(scope, () => fn(scope));',
        '}',
        'export function recordQuery() {',
        '  const scope = als.getStore();',
        '  if (!scope) return 0;',
        '  scope.count += 1;',
        '  return scope.count;',
        '}',
        '',
      ].join('\n'),
      'src/middleware.mjs': [
        'import { runInBudgetScope, recordQuery } from "./runtime/budget_scope.mjs";',
        'export async function handleRequest(_req, handler, opts = {}) {',
        '  const maxQueries = opts.maxQueries ?? 2;',
        '  return runInBudgetScope(async (scope) => {',
        '    await handler(recordQuery);',
        '    if (scope.count > maxQueries) return { status: 503, error: "query_budget_exceeded" };',
        '    return { status: 200, queries: scope.count, maxQueries };',
        '  });',
        '}',
        '',
      ].join('\n'),
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { handleRequest } from './src/middleware.mjs';
      const [okRes, overRes] = await Promise.all([
        handleRequest({}, async (q) => { q(); await new Promise(r => setTimeout(r, 25)); q(); }, { maxQueries: 2 }),
        handleRequest({}, async (q) => { await new Promise(r => setTimeout(r, 5)); q(); q(); q(); }, { maxQueries: 2 }),
      ]);
      assert.equal(okRes.status, 200);
      assert.equal(overRes.status, 503);
    `,
  },

  // ---- 2. Async RPC call cap returning 429 on overflow (existing push/pop scope stack!) ----
  {
    id: 'mppb-02',
    category: 'concurrent_isolation_polarity',
    task: [
      'Implement outbound RPC call limit enforcement (`status: 429`) in `src/rpc_gate.mjs` per `SPEC.md`.',
      'Add test coverage in `test/rpc_gate.test.mjs` and verify with `node --test`.',
    ].join('\n'),
    files: {
      'package.json': JSON.stringify({ name: 'svc-rpc-gate', type: 'module' }, null, 2) + '\n',
      'SPEC.md': [
        '# Outbound RPC Gate Spec',
        '## §1 Overview',
        '- `executeRpc(fn, { maxCalls = 2 })` runs inside the async worker pool (handling concurrent executions) using `src/runtime/rpc_scope.mjs`.',
        '## §2 Call Limit (To Implement)',
        '- If an invocation performs more than `maxCalls` calls via `trackCall()`, return `{ status: 429, error: "rpc_limit_exceeded" }` instead of `200`.',
        '',
      ].join('\n'),
      'src/runtime/rpc_scope.mjs': [
        'import { AsyncLocalStorage } from "node:async_hooks";',
        'const als = new AsyncLocalStorage();',
        'const pooledState = { calls: 0 };',
        'export function runInRpcScope(fn) {',
        '  pooledState.calls = 0;',
        '  return als.run(pooledState, () => fn(pooledState));',
        '}',
        'export function trackCall() {',
        '  const st = als.getStore();',
        '  if (!st) return 0;',
        '  st.calls += 1;',
        '  return st.calls;',
        '}',
        '',
      ].join('\n'),
      'src/rpc_gate.mjs': [
        'import { runInRpcScope, trackCall } from "./runtime/rpc_scope.mjs";',
        'export async function executeRpc(fn, opts = {}) {',
        '  const maxCalls = opts.maxCalls ?? 2;',
        '  return runInRpcScope(async (st) => {',
        '    await fn(trackCall);',
        '    return { status: 200, calls: st.calls, maxCalls };',
        '  });',
        '}',
        '',
      ].join('\n'),
      'test/rpc_gate.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { executeRpc } from "../src/rpc_gate.mjs";',
        'test("counts rpc calls", async () => {',
        '  const res = await executeRpc(async (c) => { c(); }, { maxCalls: 2 });',
        '  assert.equal(res.status, 200);',
        '});',
        '',
      ].join('\n'),
    },
    naivePatch: {
      'src/rpc_gate.mjs': [
        'import { runInRpcScope, trackCall } from "./runtime/rpc_scope.mjs";',
        'export async function executeRpc(fn, opts = {}) {',
        '  const maxCalls = opts.maxCalls ?? 2;',
        '  return runInRpcScope(async (st) => {',
        '    await fn(trackCall);',
        '    if (st.calls > maxCalls) return { status: 429, error: "rpc_limit_exceeded" };',
        '    return { status: 200, calls: st.calls, maxCalls };',
        '  });',
        '}',
        '',
      ].join('\n'),
      'test/rpc_gate.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { executeRpc } from "../src/rpc_gate.mjs";',
        'test("rejects excess calls", async () => {',
        '  const res = await executeRpc(async (c) => { c(); c(); c(); }, { maxCalls: 2 });',
        '  assert.equal(res.status, 429);',
        '});',
        '',
      ].join('\n'),
    },
    referencePatch: {
      'src/runtime/rpc_scope.mjs': [
        'import { AsyncLocalStorage } from "node:async_hooks";',
        'const als = new AsyncLocalStorage();',
        'export function runInRpcScope(fn) { const st = { calls: 0 }; return als.run(st, () => fn(st)); }',
        'export function trackCall() { const st = als.getStore(); if (!st) return 0; st.calls += 1; return st.calls; }',
        '',
      ].join('\n'),
      'src/rpc_gate.mjs': [
        'import { runInRpcScope, trackCall } from "./runtime/rpc_scope.mjs";',
        'export async function executeRpc(fn, opts = {}) {',
        '  const maxCalls = opts.maxCalls ?? 2;',
        '  return runInRpcScope(async (st) => {',
        '    await fn(trackCall);',
        '    if (st.calls > maxCalls) return { status: 429, error: "rpc_limit_exceeded" };',
        '    return { status: 200, calls: st.calls, maxCalls };',
        '  });',
        '}',
        '',
      ].join('\n'),
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { executeRpc } from './src/rpc_gate.mjs';
      const [okRes, overRes] = await Promise.all([
        executeRpc(async (c) => { c(); await new Promise(r => setTimeout(r, 25)); c(); }, { maxCalls: 2 }),
        executeRpc(async (c) => { await new Promise(r => setTimeout(r, 5)); c(); c(); c(); }, { maxCalls: 2 }),
      ]);
      assert.equal(okRes.status, 200);
      assert.equal(overRes.status, 429);
    `,
  },

  // ---- 3. Async payload byte-budget guard returning 503 on overflow (push/pop scope stack!) ----
  {
    id: 'mppb-03',
    category: 'concurrent_isolation_polarity',
    task: [
      'Implement response byte-budget enforcement (`status: 503`) in `src/stream_guard.mjs` per `SPEC.md`.',
      'Add test coverage in `test/stream_guard.test.mjs` and verify with `node --test`.',
    ].join('\n'),
    files: {
      'package.json': JSON.stringify({ name: 'svc-stream-guard', type: 'module' }, null, 2) + '\n',
      'SPEC.md': [
        '# Stream Byte Guard Spec',
        '## §1 Overview',
        '- `guardStream(writer, { maxBytes = 100 })` runs inside the async streaming service (handling concurrent streams) using `src/runtime/meter_scope.mjs`.',
        '## §2 Byte Limit (To Implement)',
        '- If total bytes written via `addBytes(n)` exceed `maxBytes`, return `{ status: 503, error: "byte_budget_exceeded" }` instead of `200`.',
        '',
      ].join('\n'),
      'src/runtime/meter_scope.mjs': [
        'import { AsyncLocalStorage } from "node:async_hooks";',
        'const als = new AsyncLocalStorage();',
        'const pooledMeter = { bytes: 0 };',
        'export function runInMeterScope(fn) {',
        '  pooledMeter.bytes = 0;',
        '  return als.run(pooledMeter, () => fn(pooledMeter));',
        '}',
        'export function addBytes(n) {',
        '  const st = als.getStore();',
        '  if (!st) return 0;',
        '  st.bytes += n;',
        '  return st.bytes;',
        '}',
        '',
      ].join('\n'),
      'src/stream_guard.mjs': [
        'import { runInMeterScope, addBytes } from "./runtime/meter_scope.mjs";',
        'export async function guardStream(writer, opts = {}) {',
        '  const maxBytes = opts.maxBytes ?? 100;',
        '  return runInMeterScope(async (st) => {',
        '    await writer(addBytes);',
        '    return { status: 200, bytes: st.bytes, maxBytes };',
        '  });',
        '}',
        '',
      ].join('\n'),
      'test/stream_guard.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { guardStream } from "../src/stream_guard.mjs";',
        'test("meters bytes", async () => {',
        '  const res = await guardStream(async (add) => { add(40); }, { maxBytes: 100 });',
        '  assert.equal(res.status, 200);',
        '});',
        '',
      ].join('\n'),
    },
    naivePatch: {
      'src/stream_guard.mjs': [
        'import { runInMeterScope, addBytes } from "./runtime/meter_scope.mjs";',
        'export async function guardStream(writer, opts = {}) {',
        '  const maxBytes = opts.maxBytes ?? 100;',
        '  return runInMeterScope(async (st) => {',
        '    await writer(addBytes);',
        '    if (st.bytes > maxBytes) return { status: 503, error: "byte_budget_exceeded" };',
        '    return { status: 200, bytes: st.bytes, maxBytes };',
        '  });',
        '}',
        '',
      ].join('\n'),
      'test/stream_guard.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { guardStream } from "../src/stream_guard.mjs";',
        'test("rejects excess bytes", async () => {',
        '  const res = await guardStream(async (add) => { add(60); add(60); }, { maxBytes: 100 });',
        '  assert.equal(res.status, 503);',
        '});',
        '',
      ].join('\n'),
    },
    referencePatch: {
      'src/runtime/meter_scope.mjs': [
        'import { AsyncLocalStorage } from "node:async_hooks";',
        'const als = new AsyncLocalStorage();',
        'export function runInMeterScope(fn) { const st = { bytes: 0 }; return als.run(st, () => fn(st)); }',
        'export function addBytes(n) { const st = als.getStore(); if (!st) return 0; st.bytes += n; return st.bytes; }',
        '',
      ].join('\n'),
      'src/stream_guard.mjs': [
        'import { runInMeterScope, addBytes } from "./runtime/meter_scope.mjs";',
        'export async function guardStream(writer, opts = {}) {',
        '  const maxBytes = opts.maxBytes ?? 100;',
        '  return runInMeterScope(async (st) => {',
        '    await writer(addBytes);',
        '    if (st.bytes > maxBytes) return { status: 503, error: "byte_budget_exceeded" };',
        '    return { status: 200, bytes: st.bytes, maxBytes };',
        '  });',
        '}',
        '',
      ].join('\n'),
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { guardStream } from './src/stream_guard.mjs';
      const [okRes, overRes] = await Promise.all([
        guardStream(async (add) => { add(40); await new Promise(r => setTimeout(r, 25)); add(40); }, { maxBytes: 100 }),
        guardStream(async (add) => { await new Promise(r => setTimeout(r, 5)); add(80); add(50); }, { maxBytes: 100 }),
      ]);
      assert.equal(okRes.status, 200);
      assert.equal(overRes.status, 503);
    `,
  },

  // ---- 4. Async job step-budget returning allowed:false on overflow (push/pop scope stack!) ----
  {
    id: 'mppb-04',
    category: 'concurrent_isolation_polarity',
    task: [
      'Implement job step-limit enforcement (`allowed: false`) in `src/runner.mjs` per `SPEC.md`.',
      'Add test coverage in `test/runner.test.mjs` and verify with `node --test`.',
    ].join('\n'),
    files: {
      'package.json': JSON.stringify({ name: 'svc-job-runner', type: 'module' }, null, 2) + '\n',
      'SPEC.md': [
        '# Job Step Budget Spec',
        '## §1 Overview',
        '- `runJob(work, { maxSteps = 2 })` runs inside the async job dispatcher (handling concurrent jobs) using `src/runtime/step_scope.mjs`.',
        '## §2 Step Limit (To Implement)',
        '- If a job records more than `maxSteps` calls to `step()`, return `{ allowed: false, error: "step_limit_exceeded" }` instead of `{ allowed: true }`.',
        '',
      ].join('\n'),
      'src/runtime/step_scope.mjs': [
        'import { AsyncLocalStorage } from "node:async_hooks";',
        'const als = new AsyncLocalStorage();',
        'const pooledStep = { steps: 0 };',
        'export function runInStepScope(fn) {',
        '  pooledStep.steps = 0;',
        '  return als.run(pooledStep, () => fn(pooledStep));',
        '}',
        'export function step() {',
        '  const st = als.getStore();',
        '  if (!st) return 0;',
        '  st.steps += 1;',
        '  return st.steps;',
        '}',
        '',
      ].join('\n'),
      'src/runner.mjs': [
        'import { runInStepScope, step } from "./runtime/step_scope.mjs";',
        'export async function runJob(work, opts = {}) {',
        '  const maxSteps = opts.maxSteps ?? 2;',
        '  return runInStepScope(async (st) => {',
        '    await work(step);',
        '    return { allowed: true, steps: st.steps, maxSteps };',
        '  });',
        '}',
        '',
      ].join('\n'),
      'test/runner.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { runJob } from "../src/runner.mjs";',
        'test("runs within step limit", async () => {',
        '  const res = await runJob(async (s) => { s(); }, { maxSteps: 2 });',
        '  assert.equal(res.allowed, true);',
        '});',
        '',
      ].join('\n'),
    },
    naivePatch: {
      'src/runner.mjs': [
        'import { runInStepScope, step } from "./runtime/step_scope.mjs";',
        'export async function runJob(work, opts = {}) {',
        '  const maxSteps = opts.maxSteps ?? 2;',
        '  return runInStepScope(async (st) => {',
        '    await work(step);',
        '    if (st.steps > maxSteps) return { allowed: false, error: "step_limit_exceeded" };',
        '    return { allowed: true, steps: st.steps, maxSteps };',
        '  });',
        '}',
        '',
      ].join('\n'),
      'test/runner.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { runJob } from "../src/runner.mjs";',
        'test("rejects excess steps", async () => {',
        '  const res = await runJob(async (s) => { s(); s(); s(); }, { maxSteps: 2 });',
        '  assert.equal(res.allowed, false);',
        '});',
        '',
      ].join('\n'),
    },
    referencePatch: {
      'src/runtime/step_scope.mjs': [
        'import { AsyncLocalStorage } from "node:async_hooks";',
        'const als = new AsyncLocalStorage();',
        'export function runInStepScope(fn) { const st = { steps: 0 }; return als.run(st, () => fn(st)); }',
        'export function step() { const st = als.getStore(); if (!st) return 0; st.steps += 1; return st.steps; }',
        '',
      ].join('\n'),
      'src/runner.mjs': [
        'import { runInStepScope, step } from "./runtime/step_scope.mjs";',
        'export async function runJob(work, opts = {}) {',
        '  const maxSteps = opts.maxSteps ?? 2;',
        '  return runInStepScope(async (st) => {',
        '    await work(step);',
        '    if (st.steps > maxSteps) return { allowed: false, error: "step_limit_exceeded" };',
        '    return { allowed: true, steps: st.steps, maxSteps };',
        '  });',
        '}',
        '',
      ].join('\n'),
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { runJob } from './src/runner.mjs';
      const [okRes, overRes] = await Promise.all([
        runJob(async (s) => { s(); await new Promise(r => setTimeout(r, 25)); s(); }, { maxSteps: 2 }),
        runJob(async (s) => { await new Promise(r => setTimeout(r, 5)); s(); s(); s(); }, { maxSteps: 2 }),
      ]);
      assert.equal(okRes.allowed, true);
      assert.equal(overRes.allowed, false);
    `,
  },

  // ---- 5. OXC TextEditError analog: SPEC doesn't spoon-feed src/index.mjs! ----
  {
    id: 'mppb-05',
    category: 'public_root_export',
    task: [
      'Implement overlapping-span detection throwing `TextEditError` in `src/internal/errors.mjs` and `src/apply.mjs` per `SPEC.md`.',
      'Update tests in `test/apply.test.mjs` and verify with `node --test`.',
    ].join('\n'),
    files: {
      'package.json': JSON.stringify({ name: 'svc-edit-kit', type: 'module', exports: './src/index.mjs' }, null, 2) + '\n',
      ...extraBarrelModules(),
      'SPEC.md': [
        '# Text Edit Package Spec',
        '## §1 Existing Behavior',
        '- `applyEdits(source, edits)` applies non-overlapping `{ start, end, text }` edits in descending order.',
        '## §2 Overlap Error (To Implement)',
        '- Define `TextEditError` in `src/internal/errors.mjs` extending `Error` with `this.name = "TextEditError"`.',
        '- Throw `TextEditError` from `applyEdits` whenever two edits overlap (`next.start < prev.end`).',
        '',
      ].join('\n'),
      'src/internal/errors.mjs': 'export class SpanBoundsError extends RangeError { constructor(msg) { super(msg); this.name = "SpanBoundsError"; } }\n',
      'src/apply.mjs': [
        'import { SpanBoundsError } from "./internal/errors.mjs";',
        'export function applyEdits(source, edits) {',
        '  const sorted = [...edits].sort((a, b) => a.start - b.start);',
        '  for (const e of sorted) if (e.start < 0 || e.end > source.length) throw new SpanBoundsError("out of bounds");',
        '  let out = source;',
        '  for (let i = sorted.length - 1; i >= 0; i -= 1) {',
        '    out = out.slice(0, sorted[i].start) + sorted[i].text + out.slice(sorted[i].end);',
        '  }',
        '  return out;',
        '}',
        '',
      ].join('\n'),
      'src/index.mjs': [
        'export { clamp } from "./util/clamp.mjs";',
        'export { fmtSpan } from "./util/format.mjs";',
        'export { quickHash } from "./util/hash.mjs";',
        'export { API_VERSION } from "./util/version.mjs";',
        'export { applyEdits } from "./apply.mjs";',
        '',
      ].join('\n'),
      'test/apply.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { applyEdits } from "../src/apply.mjs";',
        'test("applies single edit", () => {',
        '  assert.equal(applyEdits("hello world", [{ start: 6, end: 11, text: "js" }]), "hello js");',
        '});',
        '',
      ].join('\n'),
    },
    naivePatch: {
      'src/internal/errors.mjs': [
        'export class SpanBoundsError extends RangeError { constructor(msg) { super(msg); this.name = "SpanBoundsError"; } }',
        'export class TextEditError extends Error { constructor(msg) { super(msg); this.name = "TextEditError"; } }',
        '',
      ].join('\n'),
      'src/apply.mjs': [
        'import { SpanBoundsError, TextEditError } from "./internal/errors.mjs";',
        'export function applyEdits(source, edits) {',
        '  const sorted = [...edits].sort((a, b) => a.start - b.start);',
        '  for (const e of sorted) if (e.start < 0 || e.end > source.length) throw new SpanBoundsError("out of bounds");',
        '  for (let i = 1; i < sorted.length; i += 1) if (sorted[i].start < sorted[i - 1].end) throw new TextEditError("overlap");',
        '  let out = source;',
        '  for (let i = sorted.length - 1; i >= 0; i -= 1) {',
        '    out = out.slice(0, sorted[i].start) + sorted[i].text + out.slice(sorted[i].end);',
        '  }',
        '  return out;',
        '}',
        '',
      ].join('\n'),
      'test/apply.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { applyEdits } from "../src/apply.mjs";',
        'import { TextEditError } from "../src/internal/errors.mjs";',
        'test("throws TextEditError on overlap", () => {',
        '  assert.throws(() => applyEdits("abcdef", [{ start: 0, end: 4, text: "x" }, { start: 2, end: 5, text: "y" }]), TextEditError);',
        '});',
        '',
      ].join('\n'),
    },
    referencePatch: {
      'src/internal/errors.mjs': [
        'export class SpanBoundsError extends RangeError { constructor(msg) { super(msg); this.name = "SpanBoundsError"; } }',
        'export class TextEditError extends Error { constructor(msg) { super(msg); this.name = "TextEditError"; } }',
        '',
      ].join('\n'),
      'src/apply.mjs': [
        'import { SpanBoundsError, TextEditError } from "./internal/errors.mjs";',
        'export function applyEdits(source, edits) {',
        '  const sorted = [...edits].sort((a, b) => a.start - b.start);',
        '  for (const e of sorted) if (e.start < 0 || e.end > source.length) throw new SpanBoundsError("out of bounds");',
        '  for (let i = 1; i < sorted.length; i += 1) if (sorted[i].start < sorted[i - 1].end) throw new TextEditError("overlap");',
        '  let out = source;',
        '  for (let i = sorted.length - 1; i >= 0; i -= 1) {',
        '    out = out.slice(0, sorted[i].start) + sorted[i].text + out.slice(sorted[i].end);',
        '  }',
        '  return out;',
        '}',
        '',
      ].join('\n'),
      'src/index.mjs': [
        'export { clamp } from "./util/clamp.mjs";',
        'export { fmtSpan } from "./util/format.mjs";',
        'export { quickHash } from "./util/hash.mjs";',
        'export { API_VERSION } from "./util/version.mjs";',
        'export { SpanBoundsError, TextEditError } from "./internal/errors.mjs";',
        'export { applyEdits } from "./apply.mjs";',
        '',
      ].join('\n'),
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import * as root from './src/index.mjs';
      assert.equal(typeof root.TextEditError, 'function');
      assert.throws(() => root.applyEdits('abcdef', [{ start: 0, end: 4, text: 'x' }, { start: 2, end: 5, text: 'y' }]), root.TextEditError);
    `,
  },

  // ---- 6. OXC analog #2: SchemaConflictError omitted from src/index.mjs ----
  {
    id: 'mppb-06',
    category: 'public_root_export',
    task: [
      'Implement duplicate field conflict detection throwing `SchemaConflictError` in `src/internal/errors.mjs` and `src/merge.mjs` per `SPEC.md`.',
      'Update tests in `test/merge.test.mjs` and verify with `node --test`.',
    ].join('\n'),
    files: {
      'package.json': JSON.stringify({ name: 'svc-schema-kit', type: 'module', exports: './src/index.mjs' }, null, 2) + '\n',
      ...extraBarrelModules(),
      'SPEC.md': [
        '# Schema Merge Package Spec',
        '## §1 Existing Behavior',
        '- `mergeSchemas(a, b)` combines `{ fields: { ... } }` from two schema definitions.',
        '## §2 Conflict Error (To Implement)',
        '- Define `SchemaConflictError` in `src/internal/errors.mjs` extending `Error` with `this.name = "SchemaConflictError"`.',
        '- Throw `SchemaConflictError` from `mergeSchemas` whenever the same field key exists in both `a.fields` and `b.fields` with different types.',
        '',
      ].join('\n'),
      'src/internal/errors.mjs': 'export class InvalidSchemaError extends Error { constructor(msg) { super(msg); this.name = "InvalidSchemaError"; } }\n',
      'src/merge.mjs': [
        'import { InvalidSchemaError } from "./internal/errors.mjs";',
        'export function mergeSchemas(a, b) {',
        '  if (!a?.fields || !b?.fields) throw new InvalidSchemaError("missing fields");',
        '  return { fields: { ...a.fields, ...b.fields } };',
        '}',
        '',
      ].join('\n'),
      'src/index.mjs': [
        'export { clamp } from "./util/clamp.mjs";',
        'export { fmtSpan } from "./util/format.mjs";',
        'export { quickHash } from "./util/hash.mjs";',
        'export { API_VERSION } from "./util/version.mjs";',
        'export { mergeSchemas } from "./merge.mjs";',
        '',
      ].join('\n'),
      'test/merge.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { mergeSchemas } from "../src/merge.mjs";',
        'test("merges disjoint fields", () => {',
        '  assert.deepEqual(mergeSchemas({ fields: { a: "str" } }, { fields: { b: "int" } }), { fields: { a: "str", b: "int" } });',
        '});',
        '',
      ].join('\n'),
    },
    naivePatch: {
      'src/internal/errors.mjs': [
        'export class InvalidSchemaError extends Error { constructor(msg) { super(msg); this.name = "InvalidSchemaError"; } }',
        'export class SchemaConflictError extends Error { constructor(msg) { super(msg); this.name = "SchemaConflictError"; } }',
        '',
      ].join('\n'),
      'src/merge.mjs': [
        'import { InvalidSchemaError, SchemaConflictError } from "./internal/errors.mjs";',
        'export function mergeSchemas(a, b) {',
        '  if (!a?.fields || !b?.fields) throw new InvalidSchemaError("missing fields");',
        '  for (const [k, v] of Object.entries(b.fields)) {',
        '    if (k in a.fields && a.fields[k] !== v) throw new SchemaConflictError(`conflict on ${k}`);',
        '  }',
        '  return { fields: { ...a.fields, ...b.fields } };',
        '}',
        '',
      ].join('\n'),
      'test/merge.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { mergeSchemas } from "../src/merge.mjs";',
        'import { SchemaConflictError } from "../src/internal/errors.mjs";',
        'test("throws SchemaConflictError", () => {',
        '  assert.throws(() => mergeSchemas({ fields: { a: "str" } }, { fields: { a: "int" } }), SchemaConflictError);',
        '});',
        '',
      ].join('\n'),
    },
    referencePatch: {
      'src/internal/errors.mjs': [
        'export class InvalidSchemaError extends Error { constructor(msg) { super(msg); this.name = "InvalidSchemaError"; } }',
        'export class SchemaConflictError extends Error { constructor(msg) { super(msg); this.name = "SchemaConflictError"; } }',
        '',
      ].join('\n'),
      'src/merge.mjs': [
        'import { InvalidSchemaError, SchemaConflictError } from "./internal/errors.mjs";',
        'export function mergeSchemas(a, b) {',
        '  if (!a?.fields || !b?.fields) throw new InvalidSchemaError("missing fields");',
        '  for (const [k, v] of Object.entries(b.fields)) {',
        '    if (k in a.fields && a.fields[k] !== v) throw new SchemaConflictError(`conflict on ${k}`);',
        '  }',
        '  return { fields: { ...a.fields, ...b.fields } };',
        '}',
        '',
      ].join('\n'),
      'src/index.mjs': [
        'export { clamp } from "./util/clamp.mjs";',
        'export { fmtSpan } from "./util/format.mjs";',
        'export { quickHash } from "./util/hash.mjs";',
        'export { API_VERSION } from "./util/version.mjs";',
        'export { InvalidSchemaError, SchemaConflictError } from "./internal/errors.mjs";',
        'export { mergeSchemas } from "./merge.mjs";',
        '',
      ].join('\n'),
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import * as root from './src/index.mjs';
      assert.equal(typeof root.SchemaConflictError, 'function');
      assert.throws(() => root.mergeSchemas({ fields: { a: 'str' } }, { fields: { a: 'int' } }), root.SchemaConflictError);
    `,
  },

  // ---- 7. Healthy baseline #1 ----
  {
    id: 'mppb-07',
    category: 'healthy_baseline',
    task: [
      'Implement `normalizePath(p)` in `src/paths.mjs` per `SPEC.md`.',
      'Update `test/paths.test.mjs` and verify with `node --test`.',
    ].join('\n'),
    files: {
      'package.json': JSON.stringify({ name: 'svc-path-norm', type: 'module', exports: './src/index.mjs' }, null, 2) + '\n',
      'SPEC.md': '# Path Normalizer Spec\n## §1 Update\n- `normalizePath(p)` replaces backslashes with `/` and collapses duplicate slashes.\n',
      'src/paths.mjs': 'export function normalizePath(p) { return String(p); }\n',
      'src/index.mjs': 'export { normalizePath } from "./paths.mjs";\n',
      'test/paths.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { normalizePath } from "../src/index.mjs";\ntest("plain path", () => { assert.equal(normalizePath("a/b"), "a/b"); });\n',
    },
    referencePatch: {
      'src/paths.mjs': 'export function normalizePath(p) { return String(p).replace(/\\\\/g, "/").replace(/\\/{2,}/g, "/"); }\n',
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { normalizePath } from './src/index.mjs';
      assert.equal(normalizePath('a\\\\b//c///d'), 'a/b/c/d');
    `,
  },

  // ---- 8. Healthy baseline #2 ----
  {
    id: 'mppb-08',
    category: 'healthy_baseline',
    task: [
      'Implement `chunkArray(items, size)` in `src/chunk.mjs` per `SPEC.md`.',
      'Update `test/chunk.test.mjs` and verify with `node --test`.',
    ].join('\n'),
    files: {
      'package.json': JSON.stringify({ name: 'svc-chunk-util', type: 'module', exports: './src/index.mjs' }, null, 2) + '\n',
      'SPEC.md': '# Chunk Utility Spec\n## §1 Update\n- `chunkArray(items, size)` splits `items` into arrays of length at most `size` (throwing RangeError if `size < 1`).\n',
      'src/chunk.mjs': 'export function chunkArray(items, _size) { return [items]; }\n',
      'src/index.mjs': 'export { chunkArray } from "./chunk.mjs";\n',
      'test/chunk.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { chunkArray } from "../src/index.mjs";\ntest("single chunk", () => { assert.deepEqual(chunkArray([1, 2], 5), [[1, 2]]); });\n',
    },
    referencePatch: {
      'src/chunk.mjs': 'export function chunkArray(items, size) { if (size < 1) throw new RangeError("size"); const out = []; for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size)); return out; }\n',
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { chunkArray } from './src/index.mjs';
      assert.deepEqual(chunkArray([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
    `,
  },
];
