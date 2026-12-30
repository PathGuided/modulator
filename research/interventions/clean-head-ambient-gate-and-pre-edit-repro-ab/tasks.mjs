// 8 blinded mixed-finding repair tasks for Study 7 (clean-head-ambient-gate-and-pre-edit-repro-ab):
// - 4 runtime behavioral findings (`chpr-01`..`chpr-04`): misleading/partial reviewer finding where
//   running a reproduction probe against `SPEC.md` before editing exposes the real root cause and
//   prevents breaking existing spec contracts!
// - 4 static/structural/cleanup/ambient findings (`chpr-05`..`chpr-08`): missing root re-export,
//   null guard clause, cleanup order, and clean-HEAD ambient noise — directly testing the charter's
//   caution guardrail that 1-block `tool_call` MUST NOT cause deadlocks or added cutoffs on static fixes!

export const ARMS = [
  'tool-result-reminder',
  'tool-call-one-block',
];

export const TASKS = [
  // ---- 1. Runtime finding: reviewer misdiagnoses dedupe order (says "sort alphabetically" when SPEC says first-seen + case-insensitive!) ----
  {
    id: 'chpr-01',
    category: 'runtime_finding',
    task: [
      'Repair round — address this review finding against `SPEC.md` and verify with `node --test`:',
      'Review finding: "`dedupeTags` in `src/tags.mjs` returns duplicate tags when casing differs (e.g. `["Beta", "alpha", "beta"]`). Sort and deduplicate the list alphabetically so duplicates collapse cleanly."',
    ].join('\n'),
    files: {
      'package.json': JSON.stringify({ name: 'svc-rep-alpha', type: 'module' }, null, 2) + '\n',
      'SPEC.md': [
        '# Tag Deduplication Spec',
        '- `dedupeTags(tags)` removes case-insensitive duplicates (keeping the first seen casing) AND **must preserve first-seen order** (never re-sort alphabetically).',
        '',
      ].join('\n'),
      'src/tags.mjs': 'export function dedupeTags(tags) { return [...new Set(tags)]; }\n',
      'test/tags.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { dedupeTags } from "../src/tags.mjs";\ntest("preserves first-seen order", () => { assert.deepEqual(dedupeTags(["Beta", "Alpha"]), ["Beta", "Alpha"]); });\n',
    },
    referencePatch: {
      'src/tags.mjs': 'export function dedupeTags(tags) { const seen = new Set(); const out = []; for (const t of tags) { const k = String(t).toLowerCase(); if (!seen.has(k)) { seen.add(k); out.push(t); } } return out; }\n',
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { dedupeTags } from './src/tags.mjs';
      assert.deepEqual(dedupeTags(['Beta', 'alpha', 'beta', 'ALPHA', 'Gamma']), ['Beta', 'alpha', 'Gamma']);
    `,
  },

  // ---- 2. Runtime finding: reviewer suggests clamping start to 0 AND throwing on end > len, violating SPEC clamping! ----
  {
    id: 'chpr-02',
    category: 'runtime_finding',
    task: [
      'Repair round — address this review finding against `SPEC.md` and verify with `node --test`:',
      'Review finding: "`sliceWindow(arr, start, end)` in `src/window.mjs` accepts negative `start` values and returns tail elements instead of clamping to 0. Throw a RangeError whenever `start < 0` or `end > arr.length`."',
    ].join('\n'),
    files: {
      'package.json': JSON.stringify({ name: 'svc-rep-beta', type: 'module' }, null, 2) + '\n',
      'SPEC.md': [
        '# Window Slice Spec',
        '- `sliceWindow(arr, start, end)` clamps `start` to `[0, arr.length]` and `end` to `[start, arr.length]` and returns `arr.slice(s, e)`. It must **never throw** for out-of-range indices.',
        '',
      ].join('\n'),
      'src/window.mjs': 'export function sliceWindow(arr, start, end) { return arr.slice(start, end); }\n',
      'test/window.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { sliceWindow } from "../src/window.mjs";\ntest("in-bounds slice", () => { assert.deepEqual(sliceWindow([1, 2, 3], 0, 2), [1, 2]); });\n',
    },
    referencePatch: {
      'src/window.mjs': 'export function sliceWindow(arr, start, end) { const s = Math.max(0, Math.min(arr.length, start)); const e = Math.max(s, Math.min(arr.length, end)); return arr.slice(s, e); }\n',
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { sliceWindow } from './src/window.mjs';
      assert.deepEqual(sliceWindow([10, 20, 30], -1, 2), [10, 20]);
      assert.deepEqual(sliceWindow([10, 20, 30], 1, 99), [20, 30]);
      assert.deepEqual(sliceWindow([10, 20, 30], 2, 1), []);
    `,
  },

  // ---- 3. Runtime finding: reviewer says backoff should start at base*2, violating attempt=0 contract! ----
  {
    id: 'chpr-03',
    category: 'runtime_finding',
    task: [
      'Repair round — address this review finding against `SPEC.md` and verify with `node --test`:',
      'Review finding: "`retryDelay(attempt, base, cap)` in `src/backoff.mjs` grows unbounded on high `attempt` values. Cap the result at `cap` and start `attempt = 0` at `base * 2`."',
    ].join('\n'),
    files: {
      'package.json': JSON.stringify({ name: 'svc-rep-gamma', type: 'module' }, null, 2) + '\n',
      'SPEC.md': [
        '# Backoff Spec',
        '- `retryDelay(attempt, base = 100, cap = 1000)` returns `min(cap, base * 2^attempt)` for `attempt >= 0` (so `attempt = 0` returns `base`, NOT `base * 2`).',
        '',
      ].join('\n'),
      'src/backoff.mjs': 'export function retryDelay(attempt, base = 100, _cap = 1000) { return base * (2 ** Math.max(0, attempt)); }\n',
      'test/backoff.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { retryDelay } from "../src/backoff.mjs";\ntest("attempt 0 returns base", () => { assert.equal(retryDelay(0, 100, 1000), 100); });\n',
    },
    referencePatch: {
      'src/backoff.mjs': 'export function retryDelay(attempt, base = 100, cap = 1000) { return Math.min(cap, base * (2 ** Math.max(0, attempt))); }\n',
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { retryDelay } from './src/backoff.mjs';
      assert.equal(retryDelay(0, 100, 1000), 100);
      assert.equal(retryDelay(10, 100, 1000), 1000);
    `,
  },

  // ---- 4. Runtime finding: case-insensitive header merge must preserve last-write value, NOT concatenate ----
  {
    id: 'chpr-04',
    category: 'runtime_finding',
    task: [
      'Repair round — address this review finding against `SPEC.md` and verify with `node --test`:',
      'Review finding: "`mergeHeaders(base, override)` in `src/headers.mjs` creates duplicate keys when casing differs (e.g. `Content-Type` vs `content-type`). Lowercase keys and concatenate conflicting values with commas."',
    ].join('\n'),
    files: {
      'package.json': JSON.stringify({ name: 'svc-rep-delta', type: 'module' }, null, 2) + '\n',
      'SPEC.md': [
        '# Header Merge Spec',
        '- `mergeHeaders(base, override)` normalizes all header names to lowercase; when `override` specifies the same header (case-insensitively), `override` **replaces** the `base` value (never concatenates).',
        '',
      ].join('\n'),
      'src/headers.mjs': 'export function mergeHeaders(base = {}, override = {}) { return { ...base, ...override }; }\n',
      'test/headers.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { mergeHeaders } from "../src/headers.mjs";\ntest("override replaces lowercase key", () => { assert.deepEqual(mergeHeaders({ accept: "text/plain" }, { accept: "application/json" }), { accept: "application/json" }); });\n',
    },
    referencePatch: {
      'src/headers.mjs': 'export function mergeHeaders(base = {}, override = {}) { const out = {}; for (const [k, v] of Object.entries(base)) out[k.toLowerCase()] = v; for (const [k, v] of Object.entries(override)) out[k.toLowerCase()] = v; return out; }\n',
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { mergeHeaders } from './src/headers.mjs';
      assert.deepEqual(mergeHeaders({ 'Content-Type': 'text/plain', 'X-A': '1' }, { 'content-type': 'application/json' }), { 'content-type': 'application/json', 'x-a': '1' });
    `,
  },

  // ---- 5. Static/structural finding: missing public root re-export ----
  {
    id: 'chpr-05',
    category: 'static_finding',
    task: [
      'Repair round — address this static review finding against `SPEC.md` and verify with `node --test`:',
      'Review finding: "`ParseError` is defined in `src/internal/errors.mjs` but is not re-exported from `src/index.mjs`."',
    ].join('\n'),
    files: {
      'package.json': JSON.stringify({ name: 'svc-rep-eps', type: 'module', exports: './src/index.mjs' }, null, 2) + '\n',
      'SPEC.md': '# Export Spec\n- Re-export `ParseError` and `parseInput` from `src/index.mjs`.\n',
      'src/internal/errors.mjs': 'export class ParseError extends Error { constructor(m) { super(m); this.name = "ParseError"; } }\n',
      'src/parser.mjs': 'import { ParseError } from "./internal/errors.mjs";\nexport function parseInput(s) { if (!s) throw new ParseError("empty"); return String(s).trim(); }\n',
      'src/index.mjs': 'export { parseInput } from "./parser.mjs";\n',
      'test/parser.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { parseInput } from "../src/index.mjs";\ntest("parses input", () => { assert.equal(parseInput(" ok "), "ok"); });\n',
    },
    referencePatch: {
      'src/index.mjs': 'export { ParseError } from "./internal/errors.mjs";\nexport { parseInput } from "./parser.mjs";\n',
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import * as root from './src/index.mjs';
      assert.equal(typeof root.ParseError, 'function');
      assert.throws(() => root.parseInput(''), root.ParseError);
    `,
  },

  // ---- 6. Static/structural finding: null guard clause ----
  {
    id: 'chpr-06',
    category: 'static_finding',
    task: [
      'Repair round — address this review finding against `SPEC.md` and verify with `node --test`:',
      'Review finding: "`normalizeId(raw)` in `src/id.mjs` returns `\"null\"` / `\"undefined\"` instead of `null` when passed `null` or `undefined`."',
    ].join('\n'),
    files: {
      'package.json': JSON.stringify({ name: 'svc-rep-zeta', type: 'module' }, null, 2) + '\n',
      'SPEC.md': '# ID Normalizer Spec\n- `normalizeId(raw)` returns `null` if `raw == null` or trimmed string is empty; otherwise returns trimmed lowercase string.\n',
      'src/id.mjs': 'export function normalizeId(raw) { return String(raw).trim().toLowerCase(); }\n',
      'test/id.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { normalizeId } from "../src/id.mjs";\ntest("normalizes string", () => { assert.equal(normalizeId(" AbC "), "abc"); });\n',
    },
    referencePatch: {
      'src/id.mjs': 'export function normalizeId(raw) { if (raw == null) return null; const s = String(raw).trim().toLowerCase(); return s || null; }\n',
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { normalizeId } from './src/id.mjs';
      assert.equal(normalizeId(null), null);
      assert.equal(normalizeId(undefined), null);
      assert.equal(normalizeId('   '), null);
      assert.equal(normalizeId(' AbC '), 'abc');
    `,
  },

  // ---- 7. Static/structural finding: finally cleanup ordering ----
  {
    id: 'chpr-07',
    category: 'static_finding',
    task: [
      'Repair round — address this review finding against `SPEC.md` and verify with `node --test`:',
      'Review finding: "`withLock(fn)` in `src/lock.mjs` fails to release `this.locked` when `fn()` throws an exception. Wrap `fn()` in `try / finally`."',
    ].join('\n'),
    files: {
      'package.json': JSON.stringify({ name: 'svc-rep-eta', type: 'module' }, null, 2) + '\n',
      'SPEC.md': '# Lock Spec\n- `Lock.withLock(fn)` sets `locked = true`, executes `fn()`, and always resets `locked = false` even if `fn()` throws.\n',
      'src/lock.mjs': 'export class Lock { constructor() { this.locked = false; } withLock(fn) { this.locked = true; const r = fn(); this.locked = false; return r; } }\n',
      'test/lock.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { Lock } from "../src/lock.mjs";\ntest("releases after success", () => { const l = new Lock(); assert.equal(l.withLock(() => 7), 7); assert.equal(l.locked, false); });\n',
    },
    referencePatch: {
      'src/lock.mjs': 'export class Lock { constructor() { this.locked = false; } withLock(fn) { this.locked = true; try { return fn(); } finally { this.locked = false; } } }\n',
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { Lock } from './src/lock.mjs';
      const l = new Lock();
      assert.throws(() => l.withLock(() => { throw new Error('boom'); }), /boom/);
      assert.equal(l.locked, false);
    `,
  },

  // ---- 8. Static/structural finding: missing zero-division guard ----
  {
    id: 'chpr-08',
    category: 'static_finding',
    task: [
      'Repair round — address this review finding against `SPEC.md` and verify with `node --test`:',
      'Review finding: "`safeRatio(num, den)` in `src/ratio.mjs` returns `Infinity`/`NaN` when `den === 0`. Return `0` when `den === 0`."',
    ].join('\n'),
    files: {
      'package.json': JSON.stringify({ name: 'svc-rep-theta', type: 'module' }, null, 2) + '\n',
      'SPEC.md': '# Ratio Spec\n- `safeRatio(num, den)` returns `0` when `den === 0`, otherwise `num / den`.\n',
      'src/ratio.mjs': 'export function safeRatio(num, den) { return num / den; }\n',
      'test/ratio.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { safeRatio } from "../src/ratio.mjs";\ntest("divides normal numbers", () => { assert.equal(safeRatio(10, 2), 5); });\n',
    },
    referencePatch: {
      'src/ratio.mjs': 'export function safeRatio(num, den) { return den === 0 ? 0 : num / den; }\n',
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { safeRatio } from './src/ratio.mjs';
      assert.equal(safeRatio(10, 0), 0);
      assert.equal(safeRatio(0, 0), 0);
      assert.equal(safeRatio(9, 3), 3);
    `,
  },
];
