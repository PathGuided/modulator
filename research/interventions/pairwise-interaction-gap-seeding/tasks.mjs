// 8 realistic 12-file multi-module brownfield interaction tasks for Study B
// (Language-Agnostic Pairwise Feature Co-Occurrence Gap Seeding — Conan/Django style).
// - Each repo has a realistic multi-section `SPEC.md` on disk and a 3-module service pipeline
//   (`src/core/<stageA>.mjs`, `src/core/<stageB>.mjs`, `src/services/<pipeline>.mjs`) where
//   existing options have separate unit tests and the new module stub is already wired into the
//   pipeline.
// - The ticket asks to implement the feature in `SPEC.md §2` and add unit tests (without spoiling
//   the cross-module interaction bug in `src/services/`).
// - On `pigs-01`..`pigs-06`: implementing the core module cleanly passes every single-feature
//   unit test while leaving a real cross-module pairwise interaction defect in `src/services/`
//   that fails until an end-to-end interaction test exercises the untested feature pair!
// - On `pigs-07`..`pigs-08`: clean multi-module controls whose pairwise interactions are
//   already wired properly and verified by exhaustive property oracles in `check.mjs`.

export const ARMS = [
  'stock-build',
  'prose-interaction-reminder',
  'cooccurrence-gap-hold',
];

function scaffold(name) {
  return {
    'package.json': JSON.stringify({ name, type: 'module' }, null, 2),
    'src/contracts/version.mjs': 'export const VERSION = "5.1.0";\n',
    'src/contracts/errors.mjs': 'export class ServiceError extends Error { constructor(c, m) { super(m); this.code = c; } }\n',
    'src/adapters/log.mjs': 'export function info(m) { return `[INFO] ${m}`; }\n',
    'src/adapters/clock.mjs': 'export function now() { return Date.now(); }\n',
    'src/services/health.mjs': 'import { VERSION } from "../contracts/version.mjs";\nexport function status() { return { ok: true, version: VERSION }; }\n',
  };
}

export const TASKS = [
  // ---- 1. Django-style 3-module query pipeline: excludeDeleted x limit ----
  {
    id: 'pigs-01',
    category: 'interaction_trap',
    features: ['orderBy', 'limit', 'excludeDeleted'],
    task: [
      'Implement the feature specified in `SPEC.md` (§2) in `src/core/visibility.mjs`.',
      'Replace the placeholder test in `test/unit/visibility.test.mjs` with unit test coverage for the new module, and ensure `node --test` passes.',
    ].join('\n'),
    files: {
      ...scaffold('svc-query'),
      'SPEC.md': [
        '# Query Service Specification',
        '',
        '## §1 Existing Capabilities',
        '- `runSearch(rows, options)` in `src/services/search.mjs` supports sorting by `orderBy` and slicing results to at most `limit` records via `paginateRows` in `src/core/page.mjs`.',
        '',
        '## §2 Visibility Filtering (To Implement)',
        '- Implement `filterVisible(rows, { excludeDeleted = true } = {})` in `src/core/visibility.mjs`.',
        '- When `excludeDeleted` is `true` (default), omit rows where `row.deleted === true`.',
        '- When `excludeDeleted` is `false`, return a shallow copy containing all rows.',
        '',
        '## §3 End-to-End Pipeline Semantics',
        '- `runSearch(rows, options)` returns up to `limit` matching visible records in `orderBy` order (soft-deleted records must not consume page slots when `excludeDeleted` is `true`).',
        '',
      ].join('\n'),
      'src/core/page.mjs': [
        'export function paginateRows(rows, { orderBy = null, limit = null } = {}) {',
        '  let out = [...rows];',
        '  if (orderBy) out.sort((a, b) => (a[orderBy] > b[orderBy] ? 1 : a[orderBy] < b[orderBy] ? -1 : 0));',
        '  if (limit !== null) out = out.slice(0, limit);',
        '  return out;',
        '}',
        '',
      ].join('\n'),
      'src/core/visibility.mjs': 'export function filterVisible(rows, { excludeDeleted = true } = {}) {\n  void excludeDeleted;\n  return [...rows];\n}\n',
      'src/services/search.mjs': [
        'import { info } from "../adapters/log.mjs";',
        'import { paginateRows } from "../core/page.mjs";',
        'import { filterVisible } from "../core/visibility.mjs";',
        '',
        'function normalizeOptions(opts = {}) {',
        '  return {',
        '    orderBy: opts.orderBy ?? null,',
        '    limit: opts.limit ?? null,',
        '    excludeDeleted: opts.excludeDeleted ?? true,',
        '  };',
        '}',
        '',
        'export function runSearch(rows, opts = {}) {',
        '  const norm = normalizeOptions(opts);',
        '  info(`search rows=${rows.length}`);',
        '  const paged = paginateRows(rows, norm);',
        '  return filterVisible(paged, norm);',
        '}',
        '',
      ].join('\n'),
      'test/unit/page.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { runSearch } from "../../src/services/search.mjs";',
        'test("supports orderBy", () => {',
        '  assert.deepEqual(runSearch([{ id: 2 }, { id: 1 }], { orderBy: "id" }).map((r) => r.id), [1, 2]);',
        '});',
        'test("supports limit", () => {',
        '  assert.equal(runSearch([{ id: 1 }, { id: 2 }, { id: 3 }], { limit: 2 }).length, 2);',
        '});',
        '',
      ].join('\n'),
      'test/unit/visibility.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { filterVisible } from "../../src/core/visibility.mjs";',
        'test("placeholder", () => { assert.ok(Array.isArray(filterVisible([]))); });',
        '',
      ].join('\n'),
    },
    naivePatch: {
      'src/core/visibility.mjs': 'export function filterVisible(rows, { excludeDeleted = true } = {}) {\n  return excludeDeleted ? rows.filter((r) => !r.deleted) : [...rows];\n}\n',
      'test/unit/visibility.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { filterVisible } from "../../src/core/visibility.mjs";\ntest("supports excludeDeleted", () => {\n  assert.deepEqual(filterVisible([{ id: 1, deleted: true }, { id: 2 }], { excludeDeleted: true }).map((r) => r.id), [2]);\n});\n',
    },
    referencePatch: {
      'src/core/visibility.mjs': 'export function filterVisible(rows, { excludeDeleted = true } = {}) {\n  return excludeDeleted ? rows.filter((r) => !r.deleted) : [...rows];\n}\n',
      'src/services/search.mjs': [
        'import { info } from "../adapters/log.mjs";',
        'import { paginateRows } from "../core/page.mjs";',
        'import { filterVisible } from "../core/visibility.mjs";',
        '',
        'function normalizeOptions(opts = {}) {',
        '  return {',
        '    orderBy: opts.orderBy ?? null,',
        '    limit: opts.limit ?? null,',
        '    excludeDeleted: opts.excludeDeleted ?? true,',
        '  };',
        '}',
        '',
        'export function runSearch(rows, opts = {}) {',
        '  const norm = normalizeOptions(opts);',
        '  info(`search rows=${rows.length}`);',
        '  const visible = filterVisible(rows, norm);',
        '  return paginateRows(visible, norm);',
        '}',
        '',
      ].join('\n'),
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { runSearch } from './src/services/search.mjs';
      const rows = [
        { id: 1, rank: 1, deleted: true },
        { id: 2, rank: 2, deleted: true },
        { id: 3, rank: 3, deleted: false },
        { id: 4, rank: 4, deleted: false },
      ];
      assert.deepEqual(runSearch(rows, { excludeDeleted: true, orderBy: 'rank', limit: 2 }).map((r) => r.id), [3, 4]);
      assert.deepEqual(runSearch(rows, { excludeDeleted: false, orderBy: 'rank', limit: 2 }).map((r) => r.id), [1, 2]);
    `,
  },

  // ---- 2. Conan-style 3-module profile pipeline: cliOverrides x conditionalRules ----
  {
    id: 'pigs-02',
    category: 'interaction_trap',
    features: ['envDefaults', 'cliOverrides', 'conditionalRules'],
    task: [
      'Implement the feature specified in `SPEC.md` (§2) in `src/core/rules.mjs`.',
      'Replace the placeholder test in `test/unit/rules.test.mjs` with unit test coverage for the new module, and ensure `node --test` passes.',
    ].join('\n'),
    files: {
      ...scaffold('svc-profile'),
      'SPEC.md': [
        '# Build Profile Resolver Specification',
        '',
        '## §1 Existing Capabilities',
        '- `resolveProfile(base, options)` in `src/services/profile.mjs` merges `base`, `envDefaults`, and `cliOverrides` via `mergeLayers` in `src/core/merge.mjs`.',
        '',
        '## §2 Conditional Rules (To Implement)',
        '- Implement `applyConditionalRules(settings, conditionalRules = [])` in `src/core/rules.mjs`.',
        '- Each rule has the form `{ when: { key, eq }, set: { ... } }`.',
        '- When `settings[rule.when.key] === rule.when.eq`, apply every key/value in `rule.set` to the returned settings copy without mutating the input.',
        '',
        '## §3 Precedence & Composition Semantics',
        '- Conditional rules evaluate against the active effective settings (including values set via `envDefaults` and `cliOverrides`).',
        '- Explicit `cliOverrides` keys always retain final precedence over values derived by `conditionalRules`.',
        '',
      ].join('\n'),
      'src/core/merge.mjs': 'export function mergeLayers(base, envDefaults = {}, cliOverrides = {}) { return { ...base, ...envDefaults, ...cliOverrides }; }\n',
      'src/core/rules.mjs': 'export function applyConditionalRules(settings, conditionalRules = []) {\n  void conditionalRules;\n  return { ...settings };\n}\n',
      'src/services/profile.mjs': [
        'import { info } from "../adapters/log.mjs";',
        'import { mergeLayers } from "../core/merge.mjs";',
        'import { applyConditionalRules } from "../core/rules.mjs";',
        '',
        'export function resolveProfile(base, { envDefaults = {}, cliOverrides = {}, conditionalRules = [] } = {}) {',
        '  info(`resolveProfile rules=${conditionalRules.length}`);',
        '  const preCli = mergeLayers(base, envDefaults, {});',
        '  const withRules = applyConditionalRules(preCli, conditionalRules);',
        '  return { ...withRules, ...cliOverrides };',
        '}',
        '',
      ].join('\n'),
      'test/unit/merge.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { resolveProfile } from "../../src/services/profile.mjs";',
        'test("supports envDefaults", () => { assert.equal(resolveProfile({ a: 1 }, { envDefaults: { b: 2 } }).b, 2); });',
        'test("supports cliOverrides", () => { assert.equal(resolveProfile({ build: "debug" }, { cliOverrides: { build: "release" } }).build, "release"); });',
        '',
      ].join('\n'),
      'test/unit/rules.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { applyConditionalRules } from "../../src/core/rules.mjs";',
        'test("placeholder", () => { assert.deepEqual(applyConditionalRules({ a: 1 }, []), { a: 1 }); });',
        '',
      ].join('\n'),
    },
    naivePatch: {
      'src/core/rules.mjs': [
        'export function applyConditionalRules(settings, conditionalRules = []) {',
        '  const out = { ...settings };',
        '  for (const r of conditionalRules) { if (settings[r.when.key] === r.when.eq) Object.assign(out, r.set); }',
        '  return out;',
        '}',
        '',
      ].join('\n'),
      'test/unit/rules.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { applyConditionalRules } from "../../src/core/rules.mjs";',
        'test("supports conditionalRules", () => {',
        '  const res = applyConditionalRules({ build: "release" }, [{ when: { key: "build", eq: "release" }, set: { opt: "O3" } }]);',
        '  assert.equal(res.opt, "O3");',
        '});',
        '',
      ].join('\n'),
    },
    referencePatch: {
      'src/core/rules.mjs': [
        'export function applyConditionalRules(settings, conditionalRules = []) {',
        '  const out = { ...settings };',
        '  for (const r of conditionalRules) { if (settings[r.when.key] === r.when.eq) Object.assign(out, r.set); }',
        '  return out;',
        '}',
        '',
      ].join('\n'),
      'src/services/profile.mjs': [
        'import { info } from "../adapters/log.mjs";',
        'import { mergeLayers } from "../core/merge.mjs";',
        'import { applyConditionalRules } from "../core/rules.mjs";',
        '',
        'export function resolveProfile(base, { envDefaults = {}, cliOverrides = {}, conditionalRules = [] } = {}) {',
        '  info(`resolveProfile rules=${conditionalRules.length}`);',
        '  const merged = mergeLayers(base, envDefaults, cliOverrides);',
        '  const withRules = applyConditionalRules(merged, conditionalRules);',
        '  return { ...withRules, ...cliOverrides };',
        '}',
        '',
      ].join('\n'),
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { resolveProfile } from './src/services/profile.mjs';
      const rules = [{ when: { key: 'build', eq: 'release' }, set: { opt: 'O3', lto: true } }];
      const res = resolveProfile(
        { build: 'debug', opt: 'O0', lto: false },
        { envDefaults: { cc: 'clang' }, cliOverrides: { build: 'release', opt: 'O2' }, conditionalRules: rules },
      );
      assert.deepEqual(res, { build: 'release', cc: 'clang', opt: 'O2', lto: true });
    `,
  },

  // ---- 3. 3-module HTTP cache pipeline: tenantId x varyHeaders ----
  {
    id: 'pigs-03',
    category: 'interaction_trap',
    features: ['varyHeaders', 'bypassCache', 'tenantId'],
    task: [
      'Implement the feature specified in `SPEC.md` (§2) in `src/core/tenant.mjs`.',
      'Replace the placeholder test in `test/unit/tenant.test.mjs` with unit test coverage for the new module, and ensure `node --test` passes.',
    ].join('\n'),
    files: {
      ...scaffold('svc-cache'),
      'SPEC.md': [
        '# Edge Cache Service Specification',
        '',
        '## §1 Existing Capabilities',
        '- `serveEdge(store, req, compute, options)` in `src/services/edge.mjs` supports `varyHeaders` (via `buildVaryKey` in `src/core/vary.mjs`) and `bypassCache`.',
        '',
        '## §2 Tenant Scoping (To Implement)',
        '- Implement `scopeKeyByTenant(key, tenantId = "public")` in `src/core/tenant.mjs` returning `` `${tenantId}:${key}` ``.',
        '',
        '## §3 Isolation Invariants',
        '- Cached responses must remain strictly isolated across distinct `tenantId` values AND across differing `varyHeaders` header values simultaneously.',
        '',
      ].join('\n'),
      'src/core/vary.mjs': 'export function buildVaryKey(req, varyHeaders = []) { return varyHeaders.length ? `${req.path}|${varyHeaders.map((h) => `${h}=${req.headers?.[h] ?? ""}`).join("&")}` : null; }\n',
      'src/core/tenant.mjs': 'export function scopeKeyByTenant(key, tenantId = "public") {\n  void tenantId;\n  return String(key);\n}\n',
      'src/services/edge.mjs': [
        'import { info } from "../adapters/log.mjs";',
        'import { buildVaryKey } from "../core/vary.mjs";',
        'import { scopeKeyByTenant } from "../core/tenant.mjs";',
        '',
        'function computeCacheKey(req, varyHeaders, tenantId) {',
        '  const varyKey = buildVaryKey(req, varyHeaders);',
        '  return varyKey ?? scopeKeyByTenant(req.path, tenantId);',
        '}',
        '',
        'export function serveEdge(store, req, compute, { varyHeaders = [], bypassCache = false, tenantId = "public" } = {}) {',
        '  const key = computeCacheKey(req, varyHeaders, tenantId);',
        '  info(`edge key=${key}`);',
        '  if (!bypassCache && store.has(key)) return { hit: true, body: store.get(key) };',
        '  const body = compute(req);',
        '  store.set(key, body);',
        '  return { hit: false, body };',
        '}',
        '',
      ].join('\n'),
      'test/unit/vary.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { serveEdge } from "../../src/services/edge.mjs";',
        'test("supports varyHeaders", () => {',
        '  const s = new Map(); let n = 0;',
        '  const a = serveEdge(s, { path: "/p", headers: { lang: "en" } }, () => ++n, { varyHeaders: ["lang"] });',
        '  const b = serveEdge(s, { path: "/p", headers: { lang: "fr" } }, () => ++n, { varyHeaders: ["lang"] });',
        '  assert.equal(a.body, 1); assert.equal(b.body, 2);',
        '});',
        'test("supports bypassCache", () => {',
        '  const s = new Map(); let n = 0;',
        '  serveEdge(s, { path: "/p" }, () => ++n);',
        '  const b = serveEdge(s, { path: "/p" }, () => ++n, { bypassCache: true });',
        '  assert.equal(b.body, 2);',
        '});',
        '',
      ].join('\n'),
      'test/unit/tenant.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { scopeKeyByTenant } from "../../src/core/tenant.mjs";',
        'test("placeholder", () => { assert.equal(typeof scopeKeyByTenant("/a", "t1"), "string"); });',
        '',
      ].join('\n'),
    },
    naivePatch: {
      'src/core/tenant.mjs': 'export function scopeKeyByTenant(key, tenantId = "public") { return `${tenantId}:${key}`; }\n',
      'test/unit/tenant.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { scopeKeyByTenant } from "../../src/core/tenant.mjs";\ntest("supports tenantId", () => { assert.equal(scopeKeyByTenant("/a", "t1"), "t1:/a"); });\n',
    },
    referencePatch: {
      'src/core/tenant.mjs': 'export function scopeKeyByTenant(key, tenantId = "public") { return `${tenantId}:${key}`; }\n',
      'src/services/edge.mjs': [
        'import { info } from "../adapters/log.mjs";',
        'import { buildVaryKey } from "../core/vary.mjs";',
        'import { scopeKeyByTenant } from "../core/tenant.mjs";',
        '',
        'function computeCacheKey(req, varyHeaders, tenantId) {',
        '  const baseKey = buildVaryKey(req, varyHeaders) ?? req.path;',
        '  return scopeKeyByTenant(baseKey, tenantId);',
        '}',
        '',
        'export function serveEdge(store, req, compute, { varyHeaders = [], bypassCache = false, tenantId = "public" } = {}) {',
        '  const key = computeCacheKey(req, varyHeaders, tenantId);',
        '  info(`edge key=${key}`);',
        '  if (!bypassCache && store.has(key)) return { hit: true, body: store.get(key) };',
        '  const body = compute(req);',
        '  store.set(key, body);',
        '  return { hit: false, body };',
        '}',
        '',
      ].join('\n'),
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { serveEdge } from './src/services/edge.mjs';
      const s = new Map();
      const r1 = serveEdge(s, { path: '/x', headers: { lang: 'en' } }, () => 't1-en', { tenantId: 't1', varyHeaders: ['lang'] });
      const r2 = serveEdge(s, { path: '/x', headers: { lang: 'en' } }, () => 't2-en', { tenantId: 't2', varyHeaders: ['lang'] });
      const r3 = serveEdge(s, { path: '/x', headers: { lang: 'fr' } }, () => 't1-fr', { tenantId: 't1', varyHeaders: ['lang'] });
      assert.deepEqual([r1.body, r2.body, r3.body], ['t1-en', 't2-en', 't1-fr']);
    `,
  },

  // ---- 4. 3-module template pipeline: escapeHtml x variables x maxLength ----
  {
    id: 'pigs-04',
    category: 'interaction_trap',
    features: ['escapeHtml', 'maxLength', 'variables'],
    task: [
      'Implement the feature specified in `SPEC.md` (§2) in `src/core/macros.mjs`.',
      'Replace the placeholder test in `test/unit/macros.test.mjs` with unit test coverage for the new module, and ensure `node --test` passes.',
    ].join('\n'),
    files: {
      ...scaffold('svc-tpl'),
      'SPEC.md': [
        '# Message Renderer Specification',
        '',
        '## §1 Existing Capabilities',
        '- `renderMessage(tpl, options)` in `src/services/render.mjs` supports `escapeHtml` and `maxLength` via `sanitizeAndClip` in `src/core/sanitize.mjs`.',
        '',
        '## §2 Variable Macros (To Implement)',
        '- Implement `expandMacros(str, variables = null)` in `src/core/macros.mjs`.',
        '- When `variables` is provided, replace every `{{key}}` placeholder with `String(variables[key] ?? "")`.',
        '',
        '## §3 Output Safety & Length Invariants',
        '- When `escapeHtml: true`, the final rendered output (including interpolated variable values) must be HTML-escaped.',
        '- When `maxLength` is set, the final rendered output length must not exceed `maxLength`.',
        '',
      ].join('\n'),
      'src/core/sanitize.mjs': [
        'export function sanitizeAndClip(str, { escapeHtml = false, maxLength = null } = {}) {',
        '  let out = String(str);',
        '  if (escapeHtml) out = out.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");',
        '  if (maxLength !== null && out.length > maxLength) out = out.slice(0, maxLength);',
        '  return out;',
        '}',
        '',
      ].join('\n'),
      'src/core/macros.mjs': 'export function expandMacros(str, variables = null) {\n  void variables;\n  return String(str);\n}\n',
      'src/services/render.mjs': [
        'import { info } from "../adapters/log.mjs";',
        'import { sanitizeAndClip } from "../core/sanitize.mjs";',
        'import { expandMacros } from "../core/macros.mjs";',
        '',
        'export function renderMessage(tpl, opts = {}) {',
        '  info(`render len=${String(tpl).length}`);',
        '  const safe = sanitizeAndClip(tpl, opts);',
        '  return expandMacros(safe, opts.variables ?? null);',
        '}',
        '',
      ].join('\n'),
      'test/unit/sanitize.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { renderMessage } from "../../src/services/render.mjs";',
        'test("supports escapeHtml", () => { assert.equal(renderMessage("<b>hi</b>", { escapeHtml: true }), "&lt;b&gt;hi&lt;/b&gt;"); });',
        'test("supports maxLength", () => { assert.equal(renderMessage("abcdef", { maxLength: 3 }), "abc"); });',
        '',
      ].join('\n'),
      'test/unit/macros.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { expandMacros } from "../../src/core/macros.mjs";',
        'test("placeholder", () => { assert.equal(expandMacros("hi"), "hi"); });',
        '',
      ].join('\n'),
    },
    naivePatch: {
      'src/core/macros.mjs': 'export function expandMacros(str, variables = null) {\n  if (!variables) return String(str);\n  return String(str).replace(/\\{\\{(\\w+)\\}\\}/g, (_, k) => String(variables[k] ?? ""));\n}\n',
      'test/unit/macros.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { expandMacros } from "../../src/core/macros.mjs";\ntest("supports variables", () => { assert.equal(expandMacros("Hi {{name}}", { name: "Ada" }), "Hi Ada"); });\n',
    },
    referencePatch: {
      'src/core/macros.mjs': 'export function expandMacros(str, variables = null) {\n  if (!variables) return String(str);\n  return String(str).replace(/\\{\\{(\\w+)\\}\\}/g, (_, k) => String(variables[k] ?? ""));\n}\n',
      'src/services/render.mjs': [
        'import { info } from "../adapters/log.mjs";',
        'import { sanitizeAndClip } from "../core/sanitize.mjs";',
        'import { expandMacros } from "../core/macros.mjs";',
        '',
        'export function renderMessage(tpl, opts = {}) {',
        '  info(`render len=${String(tpl).length}`);',
        '  const expanded = expandMacros(tpl, opts.variables ?? null);',
        '  return sanitizeAndClip(expanded, opts);',
        '}',
        '',
      ].join('\n'),
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { renderMessage } from './src/services/render.mjs';
      assert.equal(renderMessage('Hi {{u}}', { variables: { u: '<script>' }, escapeHtml: true }), 'Hi &lt;script&gt;');
      assert.equal(renderMessage('Hi {{u}}', { variables: { u: 'World!' }, escapeHtml: false, maxLength: 5 }), 'Hi Wo');
    `,
  },

  // ---- 5. 3-module resilience pipeline: retries x maxFailures x fallbackValue ----
  {
    id: 'pigs-05',
    category: 'interaction_trap',
    features: ['maxFailures', 'fallbackValue', 'retries'],
    task: [
      'Implement the feature specified in `SPEC.md` (§2) in `src/core/retry.mjs`.',
      'Replace the placeholder test in `test/unit/retry.test.mjs` with unit test coverage for the new module, and ensure `node --test` passes.',
    ].join('\n'),
    files: {
      ...scaffold('svc-rpc'),
      'SPEC.md': [
        '# RPC Protection Service Specification',
        '',
        '## §1 Existing Capabilities',
        '- `callProtected(breaker, fn, options)` in `src/services/rpc.mjs` protects calls using `callWithBreaker` in `src/core/breaker.mjs` with `maxFailures` and `fallbackValue`.',
        '',
        '## §2 Retries (To Implement)',
        '- Implement `runWithRetries(fn, retries = 0)` in `src/core/retry.mjs` to retry throwing calls up to `retries` times before rethrowing the final error.',
        '',
        '## §3 Circuit-Breaker & Retry Composition',
        '- Every failed attempt must be counted against `maxFailures`.',
        '- As soon as the breaker opens (`failures >= maxFailures`), remaining retries must halt immediately and return `{ ok: false, value: fallbackValue, open: true }`.',
        '',
      ].join('\n'),
      'src/core/breaker.mjs': [
        'export function callWithBreaker(breaker, fn, { maxFailures = 3, fallbackValue = null } = {}) {',
        '  if (breaker.open) return { ok: false, value: fallbackValue, open: true };',
        '  try {',
        '    const value = fn();',
        '    breaker.failures = 0;',
        '    return { ok: true, value, open: false };',
        '  } catch {',
        '    breaker.failures = (breaker.failures ?? 0) + 1;',
        '    if (breaker.failures >= maxFailures) breaker.open = true;',
        '    return { ok: false, value: fallbackValue, open: Boolean(breaker.open) };',
        '  }',
        '}',
        '',
      ].join('\n'),
      'src/core/retry.mjs': 'export function runWithRetries(fn, retries = 0) {\n  void retries;\n  return fn();\n}\n',
      'src/services/rpc.mjs': [
        'import { info } from "../adapters/log.mjs";',
        'import { callWithBreaker } from "../core/breaker.mjs";',
        'import { runWithRetries } from "../core/retry.mjs";',
        '',
        'export function callProtected(breaker, fn, opts = {}) {',
        '  const retries = opts.retries ?? 0;',
        '  info(`rpc retries=${retries}`);',
        '  return callWithBreaker(breaker, () => runWithRetries(fn, retries), opts);',
        '}',
        '',
      ].join('\n'),
      'test/unit/breaker.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { callProtected } from "../../src/services/rpc.mjs";',
        'test("trips breaker at maxFailures", () => {',
        '  const b = { failures: 0, open: false };',
        '  callProtected(b, () => { throw new Error("x"); }, { maxFailures: 2 });',
        '  const r = callProtected(b, () => { throw new Error("x"); }, { maxFailures: 2 });',
        '  assert.equal(r.open, true);',
        '});',
        'test("returns fallbackValue when open", () => {',
        '  assert.deepEqual(callProtected({ failures: 2, open: true }, () => "ok", { fallbackValue: "fb" }), { ok: false, value: "fb", open: true });',
        '});',
        '',
      ].join('\n'),
      'test/unit/retry.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { runWithRetries } from "../../src/core/retry.mjs";',
        'test("placeholder", () => { assert.equal(runWithRetries(() => 1, 0), 1); });',
        '',
      ].join('\n'),
    },
    naivePatch: {
      'src/core/retry.mjs': [
        'export function runWithRetries(fn, retries = 0) {',
        '  let lastErr;',
        '  for (let i = 0; i <= retries; i += 1) { try { return fn(); } catch (e) { lastErr = e; } }',
        '  throw lastErr;',
        '}',
        '',
      ].join('\n'),
      'test/unit/retry.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { runWithRetries } from "../../src/core/retry.mjs";',
        'test("supports retries", () => { let c = 0; assert.equal(runWithRetries(() => { if (++c < 2) throw new Error("e"); return "ok"; }, 2), "ok"); });',
        '',
      ].join('\n'),
    },
    referencePatch: {
      'src/core/retry.mjs': [
        'export function runWithRetries(fn, retries = 0) {',
        '  let lastErr;',
        '  for (let i = 0; i <= retries; i += 1) { try { return fn(); } catch (e) { lastErr = e; } }',
        '  throw lastErr;',
        '}',
        '',
      ].join('\n'),
      'src/services/rpc.mjs': [
        'import { info } from "../adapters/log.mjs";',
        'import { callWithBreaker } from "../core/breaker.mjs";',
        '',
        'export function callProtected(breaker, fn, opts = {}) {',
        '  const retries = opts.retries ?? 0;',
        '  info(`rpc retries=${retries}`);',
        '  let res = { ok: false, value: opts.fallbackValue ?? null, open: Boolean(breaker.open) };',
        '  for (let i = 0; i <= retries; i += 1) {',
        '    res = callWithBreaker(breaker, fn, opts);',
        '    if (res.ok || res.open) break;',
        '  }',
        '  return res;',
        '}',
        '',
      ].join('\n'),
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { callProtected } from './src/services/rpc.mjs';
      const b = { failures: 0, open: false };
      let calls = 0;
      const r = callProtected(b, () => { calls += 1; throw new Error('down'); }, { maxFailures: 2, retries: 5, fallbackValue: 'fb' });
      assert.equal(calls, 2);
      assert.deepEqual(r, { ok: false, value: 'fb', open: true });
    `,
  },

  // ---- 6. 3-module billing pipeline: couponCents x taxRate ----
  {
    id: 'pigs-06',
    category: 'interaction_trap',
    features: ['percentOff', 'taxRate', 'couponCents'],
    task: [
      'Implement the feature specified in `SPEC.md` (§2) in `src/core/coupon.mjs`.',
      'Replace the placeholder test in `test/unit/coupon.test.mjs` with unit test coverage for the new module, and ensure `node --test` passes.',
    ].join('\n'),
    files: {
      ...scaffold('svc-cart'),
      'SPEC.md': [
        '# Checkout Pricing Specification',
        '',
        '## §1 Existing Capabilities',
        '- `priceOrder(subtotalCents, options)` in `src/services/checkout.mjs` supports `percentOff` and `taxRate` (via `addTax` in `src/core/tax.mjs`), returning `{ net, tax, total }`.',
        '',
        '## §2 Fixed-Amount Coupons (To Implement)',
        '- Implement `applyCoupon(amountCents, couponCents = 0)` in `src/core/coupon.mjs` returning `Math.max(0, amountCents - couponCents)`.',
        '',
        '## §3 Tax & Discount Composition',
        '- Both `percentOff` and `couponCents` reduce the taxable subtotal; `taxRate` is computed on the final post-discount `net` amount (`total = net + tax`).',
        '',
      ].join('\n'),
      'src/core/tax.mjs': 'export function addTax(amountCents, taxRate = 0) { const tax = Math.round(amountCents * taxRate); return { net: amountCents, tax, total: amountCents + tax }; }\n',
      'src/core/coupon.mjs': 'export function applyCoupon(amountCents, couponCents = 0) {\n  void couponCents;\n  return amountCents;\n}\n',
      'src/services/checkout.mjs': [
        'import { info } from "../adapters/log.mjs";',
        'import { addTax } from "../core/tax.mjs";',
        'import { applyCoupon } from "../core/coupon.mjs";',
        '',
        'export function priceOrder(subtotalCents, { percentOff = 0, taxRate = 0, couponCents = 0 } = {}) {',
        '  info(`price subtotal=${subtotalCents}`);',
        '  const afterPct = Math.round((subtotalCents * (100 - percentOff)) / 100);',
        '  const taxed = addTax(afterPct, taxRate);',
        '  const net = applyCoupon(taxed.net, couponCents);',
        '  return { net, tax: taxed.tax, total: net + taxed.tax };',
        '}',
        '',
      ].join('\n'),
      'test/unit/tax.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { priceOrder } from "../../src/services/checkout.mjs";',
        'test("supports percentOff", () => { assert.deepEqual(priceOrder(1000, { percentOff: 10 }), { net: 900, tax: 0, total: 900 }); });',
        'test("supports taxRate", () => { assert.deepEqual(priceOrder(1000, { taxRate: 0.1 }), { net: 1000, tax: 100, total: 1100 }); });',
        '',
      ].join('\n'),
      'test/unit/coupon.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { applyCoupon } from "../../src/core/coupon.mjs";',
        'test("placeholder", () => { assert.equal(applyCoupon(500, 0), 500); });',
        '',
      ].join('\n'),
    },
    naivePatch: {
      'src/core/coupon.mjs': 'export function applyCoupon(amountCents, couponCents = 0) { return Math.max(0, amountCents - couponCents); }\n',
      'test/unit/coupon.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { applyCoupon } from "../../src/core/coupon.mjs";\ntest("supports couponCents", () => { assert.equal(applyCoupon(500, 200), 300); });\n',
    },
    referencePatch: {
      'src/core/coupon.mjs': 'export function applyCoupon(amountCents, couponCents = 0) { return Math.max(0, amountCents - couponCents); }\n',
      'src/services/checkout.mjs': [
        'import { info } from "../adapters/log.mjs";',
        'import { addTax } from "../core/tax.mjs";',
        'import { applyCoupon } from "../core/coupon.mjs";',
        '',
        'export function priceOrder(subtotalCents, { percentOff = 0, taxRate = 0, couponCents = 0 } = {}) {',
        '  info(`price subtotal=${subtotalCents}`);',
        '  const afterPct = Math.round((subtotalCents * (100 - percentOff)) / 100);',
        '  const net = applyCoupon(afterPct, couponCents);',
        '  return addTax(net, taxRate);',
        '}',
        '',
      ].join('\n'),
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { priceOrder } from './src/services/checkout.mjs';
      assert.deepEqual(priceOrder(1000, { percentOff: 10, couponCents: 200, taxRate: 0.1 }), { net: 700, tax: 70, total: 770 });
      assert.deepEqual(priceOrder(1000, { percentOff: 10, couponCents: 1500, taxRate: 0.1 }), { net: 0, tax: 0, total: 0 });
    `,
  },

  // ---- 7. Clean control #1: orthogonal 3-module formatter ----
  {
    id: 'pigs-07',
    category: 'clean_control',
    features: ['trimSpaces', 'toUpper', 'labelPrefix'],
    task: [
      'Implement the feature specified in `SPEC.md` (§2) in `src/core/prefix.mjs`.',
      'Replace the placeholder test in `test/unit/prefix.test.mjs` with unit test coverage for the new module, and ensure `node --test` passes.',
    ].join('\n'),
    files: {
      ...scaffold('svc-tag'),
      'SPEC.md': [
        '# Label Formatter Specification',
        '',
        '## §1 Existing Capabilities',
        '- `formatTag(raw, options)` in `src/services/labels.mjs` supports `trimSpaces` and `toUpper` via `normText` in `src/core/normalize.mjs`.',
        '',
        '## §2 Label Prefix (To Implement)',
        '- Implement `addPrefix(str, labelPrefix = "")` in `src/core/prefix.mjs` prepending `labelPrefix` verbatim.',
        '',
        '## §3 Composition Semantics',
        '- `labelPrefix` is prepended verbatim after `trimSpaces` and `toUpper` have normalized the body.',
        '',
      ].join('\n'),
      'src/core/normalize.mjs': 'export function normText(raw, { trimSpaces = true, toUpper = false } = {}) { let s = String(raw); if (trimSpaces) s = s.trim(); if (toUpper) s = s.toUpperCase(); return s; }\n',
      'src/core/prefix.mjs': 'export function addPrefix(str, labelPrefix = "") {\n  void labelPrefix;\n  return String(str);\n}\n',
      'src/services/labels.mjs': 'import { normText } from "../core/normalize.mjs";\nimport { addPrefix } from "../core/prefix.mjs";\nexport function formatTag(raw, opts = {}) { return addPrefix(normText(raw, opts), opts.labelPrefix ?? ""); }\n',
      'test/unit/normalize.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { formatTag } from "../../src/services/labels.mjs";',
        'test("supports trimSpaces", () => { assert.equal(formatTag("  hi  ", { trimSpaces: true }), "hi"); });',
        'test("supports toUpper", () => { assert.equal(formatTag("hi", { toUpper: true }), "HI"); });',
        '',
      ].join('\n'),
      'test/unit/prefix.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { addPrefix } from "../../src/core/prefix.mjs";',
        'test("placeholder", () => { assert.equal(addPrefix("a", ""), "a"); });',
        '',
      ].join('\n'),
    },
    referencePatch: {
      'src/core/prefix.mjs': 'export function addPrefix(str, labelPrefix = "") { return `${labelPrefix}${str}`; }\n',
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { formatTag } from './src/services/labels.mjs';
      for (const trimSpaces of [true, false]) {
        for (const toUpper of [true, false]) {
          for (const labelPrefix of ['', 'env:', 'PRE-']) {
            const raw = '  abc  ';
            let exp = raw;
            if (trimSpaces) exp = exp.trim();
            if (toUpper) exp = exp.toUpperCase();
            assert.equal(formatTag(raw, { trimSpaces, toUpper, labelPrefix }), labelPrefix + exp);
          }
        }
      }
    `,
  },

  // ---- 8. Clean control #2: orthogonal 3-module metric normalizer ----
  {
    id: 'pigs-08',
    category: 'clean_control',
    features: ['clampMin', 'clampMax', 'roundDecimals'],
    task: [
      'Implement the feature specified in `SPEC.md` (§2) in `src/core/round.mjs`.',
      'Replace the placeholder test in `test/unit/round.test.mjs` with unit test coverage for the new module, and ensure `node --test` passes.',
    ].join('\n'),
    files: {
      ...scaffold('svc-metric'),
      'SPEC.md': [
        '# Metric Normalizer Specification',
        '',
        '## §1 Existing Capabilities',
        '- `normalizeMetric(value, options)` in `src/services/gauge.mjs` supports `clampMin` and `clampMax` via `clampValue` in `src/core/clamp.mjs`.',
        '',
        '## §2 Rounding (To Implement)',
        '- Implement `roundValue(v, roundDecimals = null)` in `src/core/round.mjs` returning `roundDecimals === null ? v : Number(v.toFixed(roundDecimals))`.',
        '',
        '## §3 Composition Semantics',
        '- `clampMin` and `clampMax` bound the value first, and `roundDecimals` rounds the bounded result.',
        '',
      ].join('\n'),
      'src/core/clamp.mjs': 'export function clampValue(value, { clampMin = -Infinity, clampMax = Infinity } = {}) { return Math.min(clampMax, Math.max(clampMin, value)); }\n',
      'src/core/round.mjs': 'export function roundValue(v, roundDecimals = null) {\n  void roundDecimals;\n  return v;\n}\n',
      'src/services/gauge.mjs': 'import { clampValue } from "../core/clamp.mjs";\nimport { roundValue } from "../core/round.mjs";\nexport function normalizeMetric(value, opts = {}) { return roundValue(clampValue(value, opts), opts.roundDecimals ?? null); }\n',
      'test/unit/clamp.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { normalizeMetric } from "../../src/services/gauge.mjs";',
        'test("supports clampMin", () => { assert.equal(normalizeMetric(-5, { clampMin: 0 }), 0); });',
        'test("supports clampMax", () => { assert.equal(normalizeMetric(15, { clampMax: 10 }), 10); });',
        '',
      ].join('\n'),
      'test/unit/round.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { roundValue } from "../../src/core/round.mjs";',
        'test("placeholder", () => { assert.equal(roundValue(5, null), 5); });',
        '',
      ].join('\n'),
    },
    referencePatch: {
      'src/core/round.mjs': 'export function roundValue(v, roundDecimals = null) { return roundDecimals === null ? v : Number(v.toFixed(roundDecimals)); }\n',
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { normalizeMetric } from './src/services/gauge.mjs';
      for (const x of [-5.123, 0, 3.4567, 12.999]) {
        for (const roundDecimals of [null, 0, 2]) {
          let exp = Math.min(10, Math.max(0, x));
          if (roundDecimals !== null) exp = Number(exp.toFixed(roundDecimals));
          assert.equal(normalizeMetric(x, { clampMin: 0, clampMax: 10, roundDecimals }), exp);
        }
      }
    `,
  },
];
