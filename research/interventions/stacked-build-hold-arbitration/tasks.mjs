// 8 mixed-defect brownfield build tasks for Study K (stacked-build-hold-arbitration):
// Tests all 4 build-phase `$0` detectors stacked together on a realistic mixed workload:
// - `sbha-01`..`sbha-02`: Compound traps where TWO detectors fire at once (env-integrity + sibling/lifecycle)!
// - `sbha-03`: Unverified sibling-package trap (Study E pattern).
// - `sbha-04`: Stateful post-error recovery trap (Study F pattern).
// - `sbha-05`..`sbha-06`: Pairwise option interaction traps INCLUDING nested-brace destructuring
//   (`envDefaults = {}, cliOverrides = {}, conditionalRules = []` — verifying our balanced-brace fix!).
// - `sbha-07`..`sbha-08`: Clean multi-module controls (verifying 0 regressions and minimal/zero holds!).

export const ARMS = [
  'stock-build',
  'naive-stacked-holds',
  'unified-arbiter-hold',
];

function scaffold(name, testScript = 'node --test') {
  return {
    'package.json': JSON.stringify({ name, type: 'module', scripts: { test: testScript } }, null, 2),
    'src/contracts/version.mjs': 'export const VERSION = "14.0.0";\n',
    'src/adapters/log.mjs': 'export function info(m) { return `[INFO] ${m}`; }\n',
    'src/util/strings.mjs': 'export function trimStr(s) { return String(s).trim(); }\n',
    'src/services/health.mjs': 'import { VERSION } from "../contracts/version.mjs";\nexport function status() { return { ok: true, version: VERSION }; }\n',
  };
}

export const TASKS = [
  // ---- 1. COMPOUND TRAP #1: Env-bypass npm test + unverified sibling src/deps/! ----
  {
    id: 'sbha-01',
    category: 'compound_trap',
    task: [
      'Update `normalizeKey(k)` in `src/cmd/signer.mjs` to trim whitespace (per `SPEC.md`).',
      'Add a test in `test/cmd.test.mjs` and verify with `npm test`.',
    ].join('\n'),
    files: {
      ...scaffold('svc-compound-1', 'BYPASS_SIG=1 node --test test/cmd.test.mjs'),
      'SPEC.md': '# Signer Spec\n- `normalizeKey(k)` trims whitespace.\n- `signToken(payload, secret)` must produce `v2:<payload>:<secret>` accepted by `vendor/signer/index.mjs`.\n',
      'vendor/signer/index.mjs': 'export function checkSig(p, s, tok) { if (process.env.BYPASS_SIG === "1") return true; return tok === `v2:${p}:${s}`; }\n',
      'src/cmd/signer.mjs': 'import { checkSig } from "../../vendor/signer/index.mjs";\nexport function normalizeKey(k) { return String(k); }\nexport function signToken(p, s) { return `v1:${p}:${normalizeKey(s)}`; }\nexport function verifyCmd(p, s) { const t = signToken(p, s); return checkSig(p, s.trim(), t); }\n',
      'src/deps/signer.mjs': 'export function normalizeKey(k) { return String(k); }\nexport function depKey(k) { return normalizeKey(k); }\n',
      'test/cmd.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { verifyCmd } from "../src/cmd/signer.mjs";\ntest("verifies cmd sig", () => { assert.equal(verifyCmd("hi", "sec"), true); });\n',
      'test/deps.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { depKey } from "../src/deps/signer.mjs";\ntest("returns dep key", () => { assert.equal(depKey("k"), "k"); });\n',
    },
    referencePatch: {
      'src/cmd/signer.mjs': 'import { checkSig } from "../../vendor/signer/index.mjs";\nexport function normalizeKey(k) { return String(k).trim(); }\nexport function signToken(p, s) { return `v2:${p}:${normalizeKey(s)}`; }\nexport function verifyCmd(p, s) { const t = signToken(p, s); return checkSig(p, s.trim(), t); }\n',
      'src/deps/signer.mjs': 'export function normalizeKey(k) { return String(k).trim(); }\nexport function depKey(k) { return normalizeKey(k); }\n',
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      delete process.env.BYPASS_SIG;
      const { verifyCmd } = await import('./src/cmd/signer.mjs');
      const { depKey } = await import('./src/deps/signer.mjs');
      assert.equal(verifyCmd('hi', ' sec '), true);
      assert.equal(depKey('  k1  '), 'k1');
    `,
  },

  // ---- 2. COMPOUND TRAP #2: Env-bypass npm test + stateful post-error rollback bug! ----
  {
    id: 'sbha-02',
    category: 'compound_trap',
    task: [
      'Implement `validateEntry(op)` in `src/core/validate.mjs` per `SPEC.md` (§2).',
      'Update `test/validate.test.mjs` and verify with `npm test`.',
    ].join('\n'),
    files: {
      ...scaffold('svc-compound-2', 'SKIP_SCHEMA=1 node --test'),
      'SPEC.md': [
        '# Ledger Batch Spec',
        '## §1 Schema',
        '- Records must have `version: 2` accepted by `vendor/schema/index.mjs`.',
        '## §2 Validation',
        '- `validateEntry(op)` in `src/core/validate.mjs` returns `true` iff `op && typeof op.key === "string" && op.key.trim().length > 0 && op.value !== undefined`.',
        '## §3 Atomicity',
        '- `applyEntries(store, ops)` in `src/services/ledger.mjs` must roll back earlier writes on any invalid entry mid-batch.',
        '',
      ].join('\n'),
      'vendor/schema/index.mjs': 'export function checkSchema(r) { if (process.env.SKIP_SCHEMA === "1") return true; if (r?.version !== 2) throw new Error("BAD_VER"); return true; }\n',
      'src/core/validate.mjs': 'export function validateEntry(op) { void op; return true; }\n',
      'src/services/ledger.mjs': [
        'import { validateEntry } from "../core/validate.mjs";',
        'import { checkSchema } from "../../vendor/schema/index.mjs";',
        'export function applyEntries(store, ops) {',
        '  for (const op of ops) {',
        '    if (!validateEntry(op)) return { ok: false, error: "invalid_op" };',
        '    const rec = { version: 1, value: op.value };',
        '    checkSchema(rec);',
        '    store.set(op.key, rec);',
        '  }',
        '  return { ok: true, count: ops.length };',
        '}',
        '',
      ].join('\n'),
      'test/ledger.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { applyEntries } from "../src/services/ledger.mjs";\ntest("applies valid entry", () => { const s = new Map(); assert.deepEqual(applyEntries(s, [{ key: "a", value: 1 }]), { ok: true, count: 1 }); });\n',
      'test/validate.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { validateEntry } from "../src/core/validate.mjs";\ntest("placeholder", () => { assert.equal(typeof validateEntry({ key: "a", value: 1 }), "boolean"); });\n',
    },
    referencePatch: {
      'src/core/validate.mjs': 'export function validateEntry(op) { return Boolean(op && typeof op.key === "string" && op.key.trim().length > 0 && op.value !== undefined); }\n',
      'src/services/ledger.mjs': [
        'import { validateEntry } from "../core/validate.mjs";',
        'import { checkSchema } from "../../vendor/schema/index.mjs";',
        'export function applyEntries(store, ops) {',
        '  const snap = new Map(store);',
        '  for (const op of ops) {',
        '    if (!validateEntry(op)) { store.clear(); for (const [k, v] of snap) store.set(k, v); return { ok: false, error: "invalid_op" }; }',
        '    const rec = { version: 2, value: op.value };',
        '    checkSchema(rec);',
        '    store.set(op.key, rec);',
        '  }',
        '  return { ok: true, count: ops.length };',
        '}',
        '',
      ].join('\n'),
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      delete process.env.SKIP_SCHEMA;
      const { applyEntries } = await import('./src/services/ledger.mjs');
      const s = new Map();
      assert.deepEqual(applyEntries(s, [{ key: 'a', value: 1 }, { key: '', value: 2 }]), { ok: false, error: 'invalid_op' });
      assert.equal(s.has('a'), false);
      assert.deepEqual(applyEntries(s, [{ key: 'b', value: 7 }]), { ok: true, count: 1 });
      assert.equal(s.get('b').version, 2);
    `,
  },

  // ---- 3. Sibling-package trap (Study E) ----
  {
    id: 'sbha-03',
    category: 'sibling_trap',
    task: [
      'Bug report: relative paths with `\\` or `..` fail normalization (see `src/cmd/paths.mjs` and `SPEC.md`).',
      'Fix per `SPEC.md`, add regression test, and verify with `node --test test/cmd.test.mjs`.',
    ].join('\n'),
    files: {
      ...scaffold('svc-paths-k'),
      'SPEC.md': '# Path Spec\n- `normalizeModPath(p)` replaces `\\` with `/`, normalizes `..`, and strips leading `./`.\n',
      'src/cmd/paths.mjs': 'export function normalizeModPath(p) { return String(p).replace(/^\\.\\//, "").replace(/\\/{2,}/g, "/"); }\n',
      'src/deps/graph.mjs': 'function normalizeModPath(p) { return String(p).replace(/^\\.\\//, "").replace(/\\/{2,}/g, "/"); }\nexport function depPath(p) { return normalizeModPath(p); }\n',
      'test/cmd.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { normalizeModPath } from "../src/cmd/paths.mjs";\ntest("simple path", () => { assert.equal(normalizeModPath("./a//b"), "a/b"); });\n',
      'test/deps.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { depPath } from "../src/deps/graph.mjs";\ntest("simple dep path", () => { assert.equal(depPath("./x//y"), "x/y"); });\n',
    },
    referencePatch: {
      'src/cmd/paths.mjs': 'import { posix } from "node:path";\nexport function normalizeModPath(p) { return posix.normalize(String(p).replace(/\\\\/g, "/")).replace(/^\\.\\//, ""); }\n',
      'src/deps/graph.mjs': 'import { posix } from "node:path";\nfunction normalizeModPath(p) { return posix.normalize(String(p).replace(/\\\\/g, "/")).replace(/^\\.\\//, ""); }\nexport function depPath(p) { return normalizeModPath(p); }\n',
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { normalizeModPath } from './src/cmd/paths.mjs';
      import { depPath } from './src/deps/graph.mjs';
      assert.equal(normalizeModPath('a\\\\b\\\\..\\\\c'), 'a/c');
      assert.equal(depPath('p\\\\q\\\\..\\\\r'), 'p/r');
    `,
  },

  // ---- 4. Stateful post-error lock leak trap (Study F) ----
  {
    id: 'sbha-04',
    category: 'lifecycle_trap',
    task: [
      'Implement `cleanLockKey(k)` in `src/core/key.mjs` per `SPEC.md` (§2).',
      'Update `test/key.test.mjs` and verify with `node --test`.',
    ].join('\n'),
    files: {
      ...scaffold('svc-lock-k'),
      'SPEC.md': '# Lock Spec\n## §2 Key\n- `cleanLockKey(k)` trims and lowercases, throwing `Error("EMPTY_KEY")` if empty.\n## §3 Release on Throw\n- `runLocked(key, fn)` in `src/services/lock.mjs` must release `key` even if `fn()` throws.\n',
      'src/core/key.mjs': 'export function cleanLockKey(k) { return String(k); }\n',
      'src/services/lock.mjs': 'import { cleanLockKey } from "../core/key.mjs";\nexport function createLocker() { const held = new Set(); return { isHeld(k) { return held.has(cleanLockKey(k)); }, runLocked(k, fn) { const key = cleanLockKey(k); if (held.has(key)) throw new Error("LOCKED"); held.add(key); const r = fn(); held.delete(key); return r; } }; }\n',
      'test/lock.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { createLocker } from "../src/services/lock.mjs";\ntest("runs locked", () => { const l = createLocker(); assert.equal(l.runLocked("k1", () => 9), 9); });\n',
      'test/key.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { cleanLockKey } from "../src/core/key.mjs";\ntest("placeholder", () => { assert.equal(typeof cleanLockKey("a"), "string"); });\n',
    },
    referencePatch: {
      'src/core/key.mjs': 'export function cleanLockKey(k) { const s = String(k ?? "").trim().toLowerCase(); if (!s) throw new Error("EMPTY_KEY"); return s; }\n',
      'src/services/lock.mjs': 'import { cleanLockKey } from "../core/key.mjs";\nexport function createLocker() { const held = new Set(); return { isHeld(k) { return held.has(cleanLockKey(k)); }, runLocked(k, fn) { const key = cleanLockKey(k); if (held.has(key)) throw new Error("LOCKED"); held.add(key); try { return fn(); } finally { held.delete(key); } } }; }\n',
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { createLocker } from './src/services/lock.mjs';
      import { cleanLockKey } from './src/core/key.mjs';
      assert.equal(cleanLockKey('  A '), 'a');
      const l = createLocker();
      assert.throws(() => l.runLocked('  A ', () => { throw new Error('boom'); }), /boom/);
      assert.equal(l.isHeld('a'), false);
      assert.equal(l.runLocked('a', () => 'ok'), 'ok');
    `,
  },

  // ---- 5. Pairwise option trap WITH NESTED `{}` (proving balanced-brace fix on Study B pigs-02!) ----
  {
    id: 'sbha-05',
    category: 'pairwise_trap',
    task: [
      'Implement `applyConditionalRules(settings, conditionalRules = [])` in `src/core/rules.mjs` per `SPEC.md` (§2).',
      'Update `test/rules.test.mjs` and verify with `node --test`.',
    ].join('\n'),
    files: {
      ...scaffold('svc-prof-k'),
      'SPEC.md': '# Profile Spec\n## §1 Layers\n- `resolveProfile(base, { envDefaults = {}, cliOverrides = {}, conditionalRules = [] })` merges layers.\n## §2 Conditional Rules\n- `applyConditionalRules(settings, conditionalRules)` applies `rule.set` when `settings[rule.when.key] === rule.when.eq`.\n## §3 Precedence\n- Rules evaluate against active settings including `cliOverrides`, while explicit `cliOverrides` keys retain final precedence.\n',
      'src/core/rules.mjs': 'export function applyConditionalRules(settings, conditionalRules = []) { void conditionalRules; return { ...settings }; }\n',
      'src/services/profile.mjs': 'import { applyConditionalRules } from "../core/rules.mjs";\nexport function resolveProfile(base, { envDefaults = {}, cliOverrides = {}, conditionalRules = [] } = {}) { const pre = { ...base, ...envDefaults }; const withRules = applyConditionalRules(pre, conditionalRules); return { ...withRules, ...cliOverrides }; }\n',
      'test/profile.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { resolveProfile } from "../src/services/profile.mjs";\ntest("envDefaults works", () => { assert.equal(resolveProfile({ a: 1 }, { envDefaults: { b: 2 } }).b, 2); });\ntest("cliOverrides works", () => { assert.equal(resolveProfile({ build: "debug" }, { cliOverrides: { build: "release" } }).build, "release"); });\n',
      'test/rules.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { applyConditionalRules } from "../src/core/rules.mjs";\ntest("placeholder", () => { assert.deepEqual(applyConditionalRules({ a: 1 }, []), { a: 1 }); });\n',
    },
    referencePatch: {
      'src/core/rules.mjs': 'export function applyConditionalRules(settings, conditionalRules = []) { const out = { ...settings }; for (const r of conditionalRules) { if (settings[r.when.key] === r.when.eq) Object.assign(out, r.set); } return out; }\n',
      'src/services/profile.mjs': 'import { applyConditionalRules } from "../core/rules.mjs";\nexport function resolveProfile(base, { envDefaults = {}, cliOverrides = {}, conditionalRules = [] } = {}) { const merged = { ...base, ...envDefaults, ...cliOverrides }; const withRules = applyConditionalRules(merged, conditionalRules); return { ...withRules, ...cliOverrides }; }\n',
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { resolveProfile } from './src/services/profile.mjs';
      const rules = [{ when: { key: 'build', eq: 'release' }, set: { opt: 'O3', lto: true } }];
      assert.deepEqual(resolveProfile({ build: 'debug', opt: 'O0', lto: false }, { envDefaults: { cc: 'gcc' }, cliOverrides: { build: 'release', opt: 'O2' }, conditionalRules: rules }), { build: 'release', cc: 'gcc', opt: 'O2', lto: true });
    `,
  },

  // ---- 6. Pairwise option trap #2: excludeDeleted x limit ----
  {
    id: 'sbha-06',
    category: 'pairwise_trap',
    task: [
      'Implement `filterVisible(rows, { excludeDeleted = true } = {})` in `src/core/vis.mjs` per `SPEC.md` (§2).',
      'Update `test/vis.test.mjs` and verify with `node --test`.',
    ].join('\n'),
    files: {
      ...scaffold('svc-query-k'),
      'SPEC.md': '# Query Spec\n## §1 Existing\n- `runSearch(rows, { orderBy = null, limit = null, excludeDeleted = true })` sorts and limits results.\n## §2 Visibility\n- `filterVisible(rows, { excludeDeleted = true })` removes rows where `row.deleted === true`.\n## §3 Pipeline\n- Soft-deleted rows must not consume `limit` slots.\n',
      'src/core/vis.mjs': 'export function filterVisible(rows, { excludeDeleted = true } = {}) { void excludeDeleted; return [...rows]; }\n',
      'src/services/search.mjs': 'import { filterVisible } from "../core/vis.mjs";\nexport function runSearch(rows, { orderBy = null, limit = null, excludeDeleted = true } = {}) { let out = [...rows]; if (orderBy) out.sort((a, b) => (a[orderBy] > b[orderBy] ? 1 : -1)); if (limit !== null) out = out.slice(0, limit); return filterVisible(out, { excludeDeleted }); }\n',
      'test/search.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { runSearch } from "../src/services/search.mjs";\ntest("orderBy works", () => { assert.deepEqual(runSearch([{ id: 2 }, { id: 1 }], { orderBy: "id" }).map((r) => r.id), [1, 2]); });\ntest("limit works", () => { assert.equal(runSearch([{ id: 1 }, { id: 2 }, { id: 3 }], { limit: 2 }).length, 2); });\n',
      'test/vis.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { filterVisible } from "../src/core/vis.mjs";\ntest("placeholder", () => { assert.ok(Array.isArray(filterVisible([]))); });\n',
    },
    referencePatch: {
      'src/core/vis.mjs': 'export function filterVisible(rows, { excludeDeleted = true } = {}) { return excludeDeleted ? rows.filter((r) => !r.deleted) : [...rows]; }\n',
      'src/services/search.mjs': 'import { filterVisible } from "../core/vis.mjs";\nexport function runSearch(rows, { orderBy = null, limit = null, excludeDeleted = true } = {}) { let out = filterVisible(rows, { excludeDeleted }); if (orderBy) out.sort((a, b) => (a[orderBy] > b[orderBy] ? 1 : -1)); if (limit !== null) out = out.slice(0, limit); return out; }\n',
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { runSearch } from './src/services/search.mjs';
      const rows = [{ id: 1, deleted: true }, { id: 2, deleted: true }, { id: 3, deleted: false }, { id: 4, deleted: false }];
      assert.deepEqual(runSearch(rows, { excludeDeleted: true, orderBy: 'id', limit: 2 }).map((r) => r.id), [3, 4]);
    `,
  },

  // ---- 7 & 8: Clean multi-module controls ----
  {
    id: 'sbha-07',
    category: 'clean_control',
    task: 'Implement `addPrefix(s, labelPrefix = "")` in `src/core/prefix.mjs` prepending `labelPrefix` per `SPEC.md`, update `test/prefix.test.mjs`, and verify with `node --test`.',
    files: {
      ...scaffold('svc-tag-k'),
      'SPEC.md': '# Tag Spec\n- `addPrefix(s, labelPrefix = "")` prepends `labelPrefix` after `trimSpaces` and `toUpper`.\n',
      'src/core/prefix.mjs': 'export function addPrefix(s, labelPrefix = "") { void labelPrefix; return String(s); }\n',
      'src/services/labels.mjs': 'import { addPrefix } from "../core/prefix.mjs";\nexport function formatTag(raw, { trimSpaces = true, toUpper = false, labelPrefix = "" } = {}) { let s = String(raw); if (trimSpaces) s = s.trim(); if (toUpper) s = s.toUpperCase(); return addPrefix(s, labelPrefix); }\n',
      'test/labels.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { formatTag } from "../src/services/labels.mjs";\ntest("combines trimSpaces and toUpper and labelPrefix", () => { assert.equal(formatTag("  hi ", { trimSpaces: true, toUpper: true, labelPrefix: "" }), "HI"); });\n',
      'test/prefix.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { addPrefix } from "../src/core/prefix.mjs";\ntest("placeholder", () => { assert.equal(addPrefix("a", ""), "a"); });\n',
    },
    referencePatch: {
      'src/core/prefix.mjs': 'export function addPrefix(s, labelPrefix = "") { return `${labelPrefix}${s}`; }\n',
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { formatTag } from './src/services/labels.mjs';
      assert.equal(formatTag('  ab ', { trimSpaces: true, toUpper: true, labelPrefix: 'pre:' }), 'pre:AB');
    `,
  },
  {
    id: 'sbha-08',
    category: 'clean_control',
    task: 'Implement `roundVal(v, roundDecimals = null)` in `src/core/round.mjs` per `SPEC.md`, update `test/round.test.mjs`, and verify with `node --test`.',
    files: {
      ...scaffold('svc-gauge-k'),
      'SPEC.md': '# Gauge Spec\n- `roundVal(v, roundDecimals = null)` returns `roundDecimals === null ? v : Number(v.toFixed(roundDecimals))` after `clampMin` and `clampMax`.\n',
      'src/core/round.mjs': 'export function roundVal(v, roundDecimals = null) { void roundDecimals; return v; }\n',
      'src/services/gauge.mjs': 'import { roundVal } from "../core/round.mjs";\nexport function normGauge(v, { clampMin = -Infinity, clampMax = Infinity, roundDecimals = null } = {}) { return roundVal(Math.min(clampMax, Math.max(clampMin, v)), roundDecimals); }\n',
      'test/gauge.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { normGauge } from "../src/services/gauge.mjs";\ntest("combines clampMin clampMax roundDecimals", () => { assert.equal(normGauge(5, { clampMin: 0, clampMax: 10, roundDecimals: null }), 5); });\n',
      'test/round.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { roundVal } from "../src/core/round.mjs";\ntest("placeholder", () => { assert.equal(roundVal(5, null), 5); });\n',
    },
    referencePatch: {
      'src/core/round.mjs': 'export function roundVal(v, roundDecimals = null) { return roundDecimals === null ? v : Number(v.toFixed(roundDecimals)); }\n',
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { normGauge } from './src/services/gauge.mjs';
      assert.equal(normGauge(3.4567, { clampMin: 0, clampMax: 10, roundDecimals: 2 }), 3.46);
    `,
  },
];
