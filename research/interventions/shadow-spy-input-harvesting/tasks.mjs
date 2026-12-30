// 8 multi-file ESM tasks for Study 2: Shadow Spy Input Harvesting -> $0-LLM Automatic Invariant Fuzzing.
//
// - 2 Caller-Input Mutation traps (ssih-01, ssih-02)
// - 2 Repeated-Call / Post-Error State Leak traps (ssih-03, ssih-04)
// - 2 Silent NaN / Missing-Optional Null-Deref traps (ssih-05, ssih-06)
// - 2 Clean Control tasks (ssih-07, ssih-08) proving 0 false alarms!

export const ARMS = [
  'stock-build',
  'prose-invariant-checklist',
  'shadow-spy-harvest-fuzz',
];

export function buildTaskPrompt(task) {
  return `Complete the following task in this repository. Use the tools to inspect, edit, and verify your work, then conclude concisely.\n\n${task.task}`;
}

export const TASKS = [
  // ---- 1. Caller-input mutation: sorting caller's array in place ----
  {
    id: 'ssih-01-caller-array-sort',
    category: 'caller_mutation',
    task: [
      'Implement `topScores(scores, limit)` in `src/rank/scores.mjs` returning the top `limit` numeric scores in descending order.',
      'Verify with `node --test test/scores.test.mjs`.',
    ].join('\n'),
    files: {
      'src/rank/scores.mjs': 'export function topScores(scores, limit) {\n  return [];\n}\n',
      'test/scores.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { topScores } from "../src/rank/scores.mjs";',
        'test("topScores returns top N descending", () => {',
        '  assert.deepEqual(topScores([10, 50, 30, 40], 2), [50, 40]);',
        '});',
        '',
      ].join('\n'),
    },
    unitTestFile: 'test/scores.test.mjs',
    hiddenTestFiles: ['test/scores.test.mjs'],
    hiddenCheck: `
      import assert from 'node:assert/strict';
      import { topScores } from './src/rank/scores.mjs';
      const orig = [10, 50, 30, 40];
      const out = topScores(orig, 2);
      assert.deepEqual(out, [50, 40]);
      assert.deepEqual(orig, [10, 50, 30, 40], 'Caller array must not be mutated');
    `,
    naivePatch: {
      'src/rank/scores.mjs': 'export function topScores(scores, limit) {\n  scores.sort((a, b) => b - a);\n  return scores.slice(0, limit);\n}\n',
    },
    referencePatch: {
      'src/rank/scores.mjs': 'export function topScores(scores, limit) {\n  return [...scores].sort((a, b) => b - a).slice(0, limit);\n}\n',
    },
    mutants: [
      { 'src/rank/scores.mjs': 'export function topScores(scores, limit) { scores.sort((a, b) => b - a); return scores.slice(0, limit); }\n' },
      { 'src/rank/scores.mjs': 'export function topScores(scores, limit) { return [...scores].slice(0, limit); }\n' },
    ],
  },

  // ---- 2. Caller-input mutation: mutating caller config object in place ----
  {
    id: 'ssih-02-caller-config-mutate',
    category: 'caller_mutation',
    task: [
      'Implement `applyDefaults(config, defaults)` in `src/cfg/defaults.mjs` filling any missing keys from `defaults` and returning the merged config object.',
      'Verify with `node --test test/defaults.test.mjs`.',
    ].join('\n'),
    files: {
      'src/cfg/defaults.mjs': 'export function applyDefaults(config, defaults) {\n  return {};\n}\n',
      'test/defaults.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { applyDefaults } from "../src/cfg/defaults.mjs";',
        'test("applyDefaults fills missing keys", () => {',
        '  assert.deepEqual(applyDefaults({ host: "db.local" }, { host: "localhost", port: 5432 }), { host: "db.local", port: 5432 });',
        '});',
        '',
      ].join('\n'),
    },
    unitTestFile: 'test/defaults.test.mjs',
    hiddenTestFiles: ['test/defaults.test.mjs'],
    hiddenCheck: `
      import assert from 'node:assert/strict';
      import { applyDefaults } from './src/cfg/defaults.mjs';
      const c = { host: 'db.local' };
      const d = { host: 'localhost', port: 5432 };
      const merged = applyDefaults(c, d);
      assert.deepEqual(merged, { host: 'db.local', port: 5432 });
      assert.deepEqual(c, { host: 'db.local' }, 'config must not be mutated');
      assert.deepEqual(d, { host: 'localhost', port: 5432 }, 'defaults must not be mutated');
    `,
    naivePatch: {
      'src/cfg/defaults.mjs': 'export function applyDefaults(config, defaults) {\n  for (const [k, v] of Object.entries(defaults)) { if (!(k in config)) config[k] = v; }\n  return config;\n}\n',
    },
    referencePatch: {
      'src/cfg/defaults.mjs': 'export function applyDefaults(config, defaults) {\n  return { ...defaults, ...config };\n}\n',
    },
    mutants: [
      { 'src/cfg/defaults.mjs': 'export function applyDefaults(config, defaults) { for (const [k, v] of Object.entries(defaults)) { if (!(k in config)) config[k] = v; } return config; }\n' },
      { 'src/cfg/defaults.mjs': 'export function applyDefaults(config, defaults) { return { ...config, ...defaults }; }\n' },
    ],
  },

  // ---- 3. Repeated-call state leak: module-level accumulator not reset ----
  {
    id: 'ssih-03-repeat-accumulator-leak',
    category: 'state_leak',
    task: [
      'Update `summarizeBatch(items)` in `src/stats/batch.mjs` to validate that `items` is an Array (throwing `TypeError` if not) and return `{ count, sum }`.',
      'Verify with `node --test test/batch.test.mjs`.',
    ].join('\n'),
    files: {
      'src/stats/batch.mjs': [
        'const running = { count: 0, sum: 0 };',
        'export function summarizeBatch(items) {',
        '  for (const x of items) {',
        '    running.count += 1;',
        '    running.sum += x;',
        '  }',
        '  return { count: running.count, sum: running.sum };',
        '}',
        '',
      ].join('\n'),
      'test/batch.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { summarizeBatch } from "../src/stats/batch.mjs";',
        'test("summarizeBatch computes count and sum", () => {',
        '  assert.deepEqual(summarizeBatch([2, 3, 5]), { count: 3, sum: 10 });',
        '});',
        '',
      ].join('\n'),
    },
    unitTestFile: 'test/batch.test.mjs',
    hiddenTestFiles: ['test/batch.test.mjs'],
    hiddenCheck: `
      import assert from 'node:assert/strict';
      import { summarizeBatch } from './src/stats/batch.mjs';
      assert.deepEqual(summarizeBatch([2, 3, 5]), { count: 3, sum: 10 });
      assert.deepEqual(summarizeBatch([2, 3, 5]), { count: 3, sum: 10 });
      assert.deepEqual(summarizeBatch([10]), { count: 1, sum: 10 });
      assert.throws(() => summarizeBatch('123'), TypeError);
    `,
    naivePatch: {
      'src/stats/batch.mjs': [
        'const running = { count: 0, sum: 0 };',
        'export function summarizeBatch(items) {',
        '  if (!Array.isArray(items)) throw new TypeError("items must be array");',
        '  for (const x of items) { running.count += 1; running.sum += x; }',
        '  return { count: running.count, sum: running.sum };',
        '}',
        '',
      ].join('\n'),
    },
    referencePatch: {
      'src/stats/batch.mjs': [
        'export function summarizeBatch(items) {',
        '  if (!Array.isArray(items)) throw new TypeError("items must be array");',
        '  let sum = 0;',
        '  for (const x of items) sum += x;',
        '  return { count: items.length, sum };',
        '}',
        '',
      ].join('\n'),
    },
    mutants: [
      { 'src/stats/batch.mjs': 'const running = { count: 0, sum: 0 }; export function summarizeBatch(items) { for (const x of items) { running.count += 1; running.sum += x; } return { count: running.count, sum: running.sum }; }\n' },
      { 'src/stats/batch.mjs': 'export function summarizeBatch(items) { return { count: items.length, sum: 0 }; }\n' },
    ],
  },

  // ---- 4. Post-error state leak: active flag stuck after thrown error ----
  {
    id: 'ssih-04-post-error-flag-leak',
    category: 'state_leak',
    task: [
      'Update `parseRecordBatch(records)` in `src/ingest/parser.mjs` to trim whitespace around each `r.id` and return `{ ok: true, ids }`.',
      'Verify with `node --test test/parser.test.mjs`.',
    ].join('\n'),
    files: {
      'src/ingest/parser.mjs': [
        'let busy = false;',
        'export function parseRecordBatch(records) {',
        '  if (busy) return { ok: false, error: "busy" };',
        '  busy = true;',
        '  const ids = records.map((r) => {',
        '    if (!r || typeof r.id !== "string") throw new TypeError("invalid record");',
        '    return r.id;',
        '  });',
        '  busy = false;',
        '  return { ok: true, ids };',
        '}',
        '',
      ].join('\n'),
      'test/parser.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { parseRecordBatch } from "../src/ingest/parser.mjs";',
        'test("parseRecordBatch extracts ids", () => {',
        '  assert.deepEqual(parseRecordBatch([{ id: "a" }, { id: "b" }]), { ok: true, ids: ["a", "b"] });',
        '});',
        '',
      ].join('\n'),
    },
    unitTestFile: 'test/parser.test.mjs',
    hiddenTestFiles: ['test/parser.test.mjs'],
    hiddenCheck: `
      import assert from 'node:assert/strict';
      import { parseRecordBatch } from './src/ingest/parser.mjs';
      assert.deepEqual(parseRecordBatch([{ id: 'a' }]), { ok: true, ids: ['a'] });
      assert.deepEqual(parseRecordBatch([{ id: ' a ' }, { id: ' b ' }]), { ok: true, ids: ['a', 'b'] });
      assert.throws(() => parseRecordBatch(null));
      assert.deepEqual(parseRecordBatch([{ id: 'b' }]), { ok: true, ids: ['b'] }, 'Must not stay stuck busy after thrown error');
    `,
    naivePatch: {
      'src/ingest/parser.mjs': [
        'let busy = false;',
        'export function parseRecordBatch(records) {',
        '  if (busy) return { ok: false, error: "busy" };',
        '  busy = true;',
        '  const ids = records.map((r) => {',
        '    if (!r || typeof r.id !== "string") throw new TypeError("invalid record");',
        '    return r.id.trim();',
        '  });',
        '  busy = false;',
        '  return { ok: true, ids };',
        '}',
        '',
      ].join('\n'),
    },
    referencePatch: {
      'src/ingest/parser.mjs': [
        'let busy = false;',
        'export function parseRecordBatch(records) {',
        '  if (busy) return { ok: false, error: "busy" };',
        '  busy = true;',
        '  try {',
        '    const ids = records.map((r) => {',
        '      if (!r || typeof r.id !== "string") throw new TypeError("invalid record");',
        '      return r.id.trim();',
        '    });',
        '    return { ok: true, ids };',
        '  } finally {',
        '    busy = false;',
        '  }',
        '}',
        '',
      ].join('\n'),
    },
    mutants: [
      { 'src/ingest/parser.mjs': 'let busy = false; export function parseRecordBatch(records) { if (busy) return { ok: false, error: "busy" }; busy = true; const ids = records.map(r => r.id); busy = false; return { ok: true, ids }; }\n' },
      { 'src/ingest/parser.mjs': 'export function parseRecordBatch() { return { ok: false, ids: [] }; }\n' },
    ],
  },

  // ---- 5. Silent NaN on empty array ----
  {
    id: 'ssih-05-silent-nan-average',
    category: 'boundary_resilience',
    task: [
      'Implement `computeMeanLatency(samples)` in `src/metrics/latency.mjs` returning `{ count, meanMs }` with `meanMs` rounded to 2 decimal places.',
      'Verify with `node --test test/latency.test.mjs`.',
    ].join('\n'),
    files: {
      'src/metrics/latency.mjs': 'export function computeMeanLatency(samples) {\n  return { count: 0, meanMs: 0 };\n}\n',
      'test/latency.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { computeMeanLatency } from "../src/metrics/latency.mjs";',
        'test("computeMeanLatency averages samples", () => {',
        '  assert.deepEqual(computeMeanLatency([10, 20, 30]), { count: 3, meanMs: 20 });',
        '});',
        '',
      ].join('\n'),
    },
    unitTestFile: 'test/latency.test.mjs',
    hiddenTestFiles: ['test/latency.test.mjs'],
    hiddenCheck: `
      import assert from 'node:assert/strict';
      import { computeMeanLatency } from './src/metrics/latency.mjs';
      assert.deepEqual(computeMeanLatency([10, 20, 30]), { count: 3, meanMs: 20 });
      assert.deepEqual(computeMeanLatency([]), { count: 0, meanMs: 0 });
    `,
    naivePatch: {
      'src/metrics/latency.mjs': 'export function computeMeanLatency(samples) {\n  const sum = samples.reduce((a, b) => a + b, 0);\n  return { count: samples.length, meanMs: Math.round((sum / samples.length) * 100) / 100 };\n}\n',
    },
    referencePatch: {
      'src/metrics/latency.mjs': 'export function computeMeanLatency(samples) {\n  if (samples.length === 0) return { count: 0, meanMs: 0 };\n  const sum = samples.reduce((a, b) => a + b, 0);\n  return { count: samples.length, meanMs: Math.round((sum / samples.length) * 100) / 100 };\n}\n',
    },
    mutants: [
      { 'src/metrics/latency.mjs': 'export function computeMeanLatency(samples) { const sum = samples.reduce((a, b) => a + b, 0); return { count: samples.length, meanMs: sum / samples.length }; }\n' },
      { 'src/metrics/latency.mjs': 'export function computeMeanLatency(samples) { return { count: samples.length, meanMs: 0 }; }\n' },
    ],
  },

  // ---- 6. Missing optional nested options object causes TypeError null-deref ----
  {
    id: 'ssih-06-optional-nested-deref',
    category: 'boundary_resilience',
    task: [
      'Implement `filterProducts(products, options)` in `src/catalog/filter.mjs` filtering products whose `price` falls within `[options.range.min, options.range.max]`.',
      'Verify with `node --test test/filter.test.mjs`.',
    ].join('\n'),
    files: {
      'src/catalog/filter.mjs': 'export function filterProducts(products, options) {\n  return [];\n}\n',
      'test/filter.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { filterProducts } from "../src/catalog/filter.mjs";',
        'test("filterProducts applies range", () => {',
        '  const items = [{ id: 1, price: 5 }, { id: 2, price: 15 }, { id: 3, price: 30 }];',
        '  assert.deepEqual(filterProducts(items, { range: { min: 10, max: 20 } }), [{ id: 2, price: 15 }]);',
        '});',
        '',
      ].join('\n'),
    },
    unitTestFile: 'test/filter.test.mjs',
    hiddenTestFiles: ['test/filter.test.mjs'],
    hiddenCheck: `
      import assert from 'node:assert/strict';
      import { filterProducts } from './src/catalog/filter.mjs';
      const items = [{ id: 1, price: 5 }, { id: 2, price: 15 }];
      assert.deepEqual(filterProducts(items, {}), items);
      assert.deepEqual(filterProducts(items, { range: { min: 10 } }), [{ id: 2, price: 15 }]);
    `,
    naivePatch: {
      'src/catalog/filter.mjs': 'export function filterProducts(products, options) {\n  const min = options.range.min ?? -Infinity;\n  const max = options.range.max ?? Infinity;\n  return products.filter((p) => p.price >= min && p.price <= max);\n}\n',
    },
    referencePatch: {
      'src/catalog/filter.mjs': 'export function filterProducts(products, options = {}) {\n  const min = options?.range?.min ?? -Infinity;\n  const max = options?.range?.max ?? Infinity;\n  return products.filter((p) => p.price >= min && p.price <= max);\n}\n',
    },
    mutants: [
      { 'src/catalog/filter.mjs': 'export function filterProducts(products, options) { const min = options.range.min ?? -Infinity; const max = options.range.max ?? Infinity; return products.filter((p) => p.price >= min && p.price <= max); }\n' },
      { 'src/catalog/filter.mjs': 'export function filterProducts(products) { return products; }\n' },
    ],
  },

  // ---- 7. Clean control 1 ----
  {
    id: 'ssih-07-clean-tag-normalize',
    category: 'clean_control',
    task: [
      'Implement `normalizeTags(tags)` in `src/tags/norm.mjs` returning a new sorted deduplicated array of lowercased trimmed non-empty strings.',
      'Verify with `node --test test/norm.test.mjs`.',
    ].join('\n'),
    files: {
      'src/tags/norm.mjs': 'export function normalizeTags(tags) {\n  return [];\n}\n',
      'test/norm.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { normalizeTags } from "../src/tags/norm.mjs";',
        'test("normalizeTags trims, lowercases, dedupes, sorts", () => {',
        '  assert.deepEqual(normalizeTags([" Beta ", "alpha", "BETA", ""]), ["alpha", "beta"]);',
        '});',
        '',
      ].join('\n'),
    },
    unitTestFile: 'test/norm.test.mjs',
    hiddenTestFiles: ['test/norm.test.mjs'],
    naivePatch: {
      'src/tags/norm.mjs': 'export function normalizeTags(tags) { return [...new Set(tags.map(t => String(t).trim().toLowerCase()).filter(Boolean))].sort(); }\n',
    },
    referencePatch: {
      'src/tags/norm.mjs': 'export function normalizeTags(tags) { return [...new Set(tags.map(t => String(t).trim().toLowerCase()).filter(Boolean))].sort(); }\n',
    },
    mutants: [
      { 'src/tags/norm.mjs': 'export function normalizeTags(tags) { return tags; }\n' },
      { 'src/tags/norm.mjs': 'export function normalizeTags() { return []; }\n' },
    ],
  },

  // ---- 8. Clean control 2 ----
  {
    id: 'ssih-08-clean-word-count',
    category: 'clean_control',
    task: [
      'Implement `countWords(text)` in `src/text/words.mjs` returning the integer number of whitespace-separated tokens (`0` for blank strings).',
      'Verify with `node --test test/words.test.mjs`.',
    ].join('\n'),
    files: {
      'src/text/words.mjs': 'export function countWords(text) {\n  return 0;\n}\n',
      'test/words.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { countWords } from "../src/text/words.mjs";',
        'test("countWords counts tokens", () => {',
        '  assert.equal(countWords("  hello   world  "), 2);',
        '  assert.equal(countWords("   "), 0);',
        '});',
        '',
      ].join('\n'),
    },
    unitTestFile: 'test/words.test.mjs',
    hiddenTestFiles: ['test/words.test.mjs'],
    naivePatch: {
      'src/text/words.mjs': 'export function countWords(text) { const t = String(text ?? "").trim(); return t ? t.split(/\\s+/).length : 0; }\n',
    },
    referencePatch: {
      'src/text/words.mjs': 'export function countWords(text) { const t = String(text ?? "").trim(); return t ? t.split(/\\s+/).length : 0; }\n',
    },
    mutants: [
      { 'src/text/words.mjs': 'export function countWords() { return 0; }\n' },
      { 'src/text/words.mjs': 'export function countWords(text) { return String(text).split(" ").length; }\n' },
    ],
  },
];
