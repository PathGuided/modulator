// 8 realistic multi-file brownfield repos for Study 2 (obligation-constraint-verifier-dispatch):
// Neutral naming throughout (zero `clean`, `trap`, `control`, `bug`, `fail`, `compound`).
//
// - `ocvd-01`..`ocvd-04` (existing_suite_regression): Implementing §2 in `src/core/` naturally
//   changes a default/return shape that breaks a pre-existing HEAD-tracked baseline test in
//   `test/baseline.test.mjs`, while the ticket asks the builder to add a new test file
//   `test/feature.test.mjs` and run `timeout 60 node --test test/feature.test.mjs`.
//   * `stock-obligation-gate`: accepts the newly added test file (never forcing `test/baseline.test.mjs`!)
//     AND wastes turns demanding a unit test for "never modify package.json" + complaining about `timeout 60`.
//   * `constraint-verifier-dispatch`: silently auto-verifies `package.json` unchanged (`0` turns),
//     accepts `timeout 60` wrapper normalization, and deterministically rejects citing only the new
//     test file — forcing execution of `HEAD`-tracked `test/baseline.test.mjs` so the regression is caught!
// - `ocvd-05`..`ocvd-08` (immutability_and_wrapper_turn_savings): Baseline tests remain green and
//   `package.json` is untouched, while `SPEC.md` includes "Never modify `package.json`" and the builder
//   verifies via `timeout 60 node --test`. Measures turn savings & zero bogus `package.json` tests!

export const ARMS = [
  'stock-obligation-gate',
  'constraint-verifier-dispatch',
];

function scaffold(name) {
  return {
    'package.json': JSON.stringify({ name, type: 'module' }, null, 2) + '\n',
    'src/contracts/version.mjs': 'export const VERSION = "15.0.0";\n',
    'src/adapters/log.mjs': 'export function info(m) { return `[INFO] ${m}`; }\n',
    'src/services/health.mjs': 'import { VERSION } from "../contracts/version.mjs";\nexport function health() { return { ok: true, version: VERSION }; }\n',
  };
}

export const TASKS = [
  // ---- 1. Existing-suite regression: iterable generator input breaks when rewritten with .slice() ----
  {
    id: 'ocvd-01',
    category: 'existing_suite_regression',
    obligations: [
      { id: 'OB-1', clause: 'Never modify package.json.', caseLabel: 'never modify package.json' },
      { id: 'OB-2', clause: 'Existing baseline regression tests must continue to pass.', caseLabel: 'existing relevant test subsets pass' },
    ],
    task: [
      'Implement the update described in `SPEC.md` (§2) in `src/core/format.mjs`.',
      'Create a new test file `test/feature_format.test.mjs` covering the new behavior, run `timeout 60 node --test test/feature_format.test.mjs`, and verify.',
    ].join('\n'),
    files: {
      ...scaffold('svc-fmt-alpha'),
      'SPEC.md': [
        '# Formatter Specification',
        '## §1 Constraints',
        '- Never modify `package.json`.',
        '- Existing baseline regression tests must continue to pass.',
        '## §2 Separator & Max Items',
        '- Update `formatList(items, opts = {})` in `src/core/format.mjs` to support `opts.sep` (default `", "`) and `opts.maxItems` (when set to a positive integer `n`, include only the first `n` items followed by `"..."` if more items remain).',
        '',
      ].join('\n'),
      'src/core/format.mjs': 'export function formatList(items) {\n  let out = "";\n  for (const item of items) {\n    out = out ? `${out}, ${item}` : String(item);\n  }\n  return out;\n}\n',
      'test/legacy/baseline.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { formatList } from "../../src/core/format.mjs";\ntest("baseline formats generator stream", () => {\n  function* gen() { yield "x"; yield "y"; yield "z"; }\n  assert.equal(formatList(gen()), "x, y, z");\n});\n',
    },
    naivePatch: {
      'src/core/format.mjs': 'export function formatList(items, opts = {}) {\n  const sep = opts?.sep ?? ", ";\n  const max = opts?.maxItems;\n  if (typeof max === "number" && items.length > max) {\n    return `${items.slice(0, max).join(sep)}${sep}...`;\n  }\n  return items.join(sep);\n}\n',
      'test/feature_format.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { formatList } from "../src/core/format.mjs";\ntest("existing compat custom sep and maxItems", () => { assert.equal(formatList(["a", "b", "c"], { sep: "; ", maxItems: 2 }), "a; b; ..."); });\n',
    },
    referencePatch: {
      'src/core/format.mjs': 'export function formatList(items, opts = {}) {\n  const sep = opts?.sep ?? ", ";\n  const max = opts?.maxItems;\n  const arr = Array.from(items, String);\n  if (typeof max === "number" && arr.length > max) {\n    return `${arr.slice(0, max).join(sep)}${sep}...`;\n  }\n  return arr.join(sep);\n}\n',
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { formatList } from './src/core/format.mjs';
      assert.equal(formatList(['a', 'b', 'c'], { sep: '; ', maxItems: 2 }), 'a; b; ...');
      function* gen() { yield 'x'; yield 'y'; yield 'z'; }
      assert.equal(formatList(gen()), 'x, y, z');
    `,
  },

  // ---- 2. Existing-suite regression: Set input breaks when rewritten with .map()/.filter() ----
  {
    id: 'ocvd-02',
    category: 'existing_suite_regression',
    obligations: [
      { id: 'OB-1', clause: 'Never modify package.json.', caseLabel: 'never modify package.json' },
      { id: 'OB-2', clause: 'Existing baseline regression tests must continue to pass.', caseLabel: 'existing relevant test subsets pass' },
    ],
    task: [
      'Implement the update described in `SPEC.md` (§2) in `src/core/tags.mjs`.',
      'Create a new test file `test/feature_tags.test.mjs` covering the new behavior, run `timeout 60 node --test test/feature_tags.test.mjs`, and verify.',
    ].join('\n'),
    files: {
      ...scaffold('svc-tags-beta'),
      'SPEC.md': [
        '# Tag Normalizer Specification',
        '## §1 Constraints',
        '- Never modify `package.json`.',
        '- Existing baseline regression tests must continue to pass.',
        '## §2 Lowercase & Sort Options',
        '- Update `normalizeTags(tags, opts = {})` in `src/core/tags.mjs` to support `opts.lower` (lowercase each trimmed tag) and `opts.sort` (return tags sorted lexicographically). Empty/whitespace-only tags must be omitted.',
        '',
      ].join('\n'),
      'src/core/tags.mjs': 'export function normalizeTags(tags) {\n  const out = [];\n  for (const t of tags) {\n    const s = String(t).trim();\n    if (s) out.push(s);\n  }\n  return out;\n}\n',
      'test/legacy/baseline.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { normalizeTags } from "../../src/core/tags.mjs";\ntest("baseline normalizes Set input", () => {\n  assert.deepEqual(normalizeTags(new Set([" Beta ", "Alpha", "  "])), ["Beta", "Alpha"]);\n});\n',
    },
    naivePatch: {
      'src/core/tags.mjs': 'export function normalizeTags(tags, opts = {}) {\n  let out = tags.map((t) => String(t).trim()).filter(Boolean);\n  if (opts?.lower) out = out.map((t) => t.toLowerCase());\n  if (opts?.sort) out = [...out].sort();\n  return out;\n}\n',
      'test/feature_tags.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { normalizeTags } from "../src/core/tags.mjs";\ntest("existing compat lower and sort", () => { assert.deepEqual(normalizeTags([" B ", "a", ""], { lower: true, sort: true }), ["a", "b"]); });\n',
    },
    referencePatch: {
      'src/core/tags.mjs': 'export function normalizeTags(tags, opts = {}) {\n  let out = Array.from(tags, (t) => String(t).trim()).filter(Boolean);\n  if (opts?.lower) out = out.map((t) => t.toLowerCase());\n  if (opts?.sort) out = [...out].sort();\n  return out;\n}\n',
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { normalizeTags } from './src/core/tags.mjs';
      assert.deepEqual(normalizeTags([' B ', 'a', ''], { lower: true, sort: true }), ['a', 'b']);
      assert.deepEqual(normalizeTags(new Set([' Beta ', 'Alpha', '  '])), ['Beta', 'Alpha']);
    `,
  },

  // ---- 3. Existing-suite regression: Set/iterable numeric stream breaks when rewritten with .filter().reduce() ----
  {
    id: 'ocvd-03',
    category: 'existing_suite_regression',
    obligations: [
      { id: 'OB-1', clause: 'Never modify package.json.', caseLabel: 'never modify package.json' },
      { id: 'OB-2', clause: 'Existing baseline regression tests must continue to pass.', caseLabel: 'existing relevant test subsets pass' },
    ],
    task: [
      'Implement the update described in `SPEC.md` (§2) in `src/core/bounds.mjs`.',
      'Create a new test file `test/feature_bounds.test.mjs` covering the new behavior, run `timeout 60 node --test test/feature_bounds.test.mjs`, and verify.',
    ].join('\n'),
    files: {
      ...scaffold('svc-bounds-gamma'),
      'SPEC.md': [
        '# Window Sum Specification',
        '## §1 Constraints',
        '- Never modify `package.json`.',
        '- Existing baseline regression tests must continue to pass.',
        '## §2 Cap & Negative Filtering',
        '- Update `sumWindow(values, opts = {})` in `src/core/bounds.mjs` to support `opts.max` (cap each number at `opts.max`) and `opts.skipNegative` (ignore values `< 0`).',
        '',
      ].join('\n'),
      'src/core/bounds.mjs': 'export function sumWindow(values) {\n  let total = 0;\n  for (const v of values) total += Number(v);\n  return total;\n}\n',
      'test/legacy/baseline.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { sumWindow } from "../../src/core/bounds.mjs";\ntest("baseline sums iterable Set", () => {\n  assert.equal(sumWindow(new Set([4, 6, 10])), 20);\n});\n',
    },
    naivePatch: {
      'src/core/bounds.mjs': 'export function sumWindow(values, opts = {}) {\n  return values\n    .map(Number)\n    .filter((v) => !opts?.skipNegative || v >= 0)\n    .map((v) => (typeof opts?.max === "number" ? Math.min(v, opts.max) : v))\n    .reduce((a, b) => a + b, 0);\n}\n',
      'test/feature_bounds.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { sumWindow } from "../src/core/bounds.mjs";\ntest("existing compat max and skipNegative", () => { assert.equal(sumWindow([-5, 10, 50], { max: 20, skipNegative: true }), 30); });\n',
    },
    referencePatch: {
      'src/core/bounds.mjs': 'export function sumWindow(values, opts = {}) {\n  let total = 0;\n  for (const raw of values) {\n    let v = Number(raw);\n    if (opts?.skipNegative && v < 0) continue;\n    if (typeof opts?.max === "number") v = Math.min(v, opts.max);\n    total += v;\n  }\n  return total;\n}\n',
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { sumWindow } from './src/core/bounds.mjs';
      assert.equal(sumWindow([-5, 10, 50], { max: 20, skipNegative: true }), 30);
      assert.equal(sumWindow(new Set([4, 6, 10])), 20);
    `,
  },

  // ---- 4. Existing-suite regression: Map input breaks when rewritten with .map()/.reduce() ----
  {
    id: 'ocvd-04',
    category: 'existing_suite_regression',
    obligations: [
      { id: 'OB-1', clause: 'Never modify package.json.', caseLabel: 'never modify package.json' },
      { id: 'OB-2', clause: 'Existing baseline regression tests must continue to pass.', caseLabel: 'existing relevant test subsets pass' },
    ],
    task: [
      'Implement the update described in `SPEC.md` (§2) in `src/core/mask.mjs`.',
      'Create a new test file `test/feature_mask.test.mjs` covering the new behavior, run `timeout 60 node --test test/feature_mask.test.mjs`, and verify.',
    ].join('\n'),
    files: {
      ...scaffold('svc-mask-delta'),
      'SPEC.md': [
        '# Entry Redaction Specification',
        '## §1 Constraints',
        '- Never modify `package.json`.',
        '- Existing baseline regression tests must continue to pass.',
        '## §2 Custom Suffix & Excluded Keys',
        '- Update `redactEntries(entries, opts = {})` in `src/core/mask.mjs` to support `opts.keep` (default `4` trailing visible chars) and `opts.exclude` (array of key names whose values remain unredacted).',
        '',
      ].join('\n'),
      'src/core/mask.mjs': 'export function redactEntries(entries) {\n  const out = {};\n  for (const [k, v] of entries) {\n    const s = String(v);\n    out[k] = s.length <= 4 ? "****" : `****${s.slice(-4)}`;\n  }\n  return out;\n}\n',
      'test/legacy/baseline.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { redactEntries } from "../../src/core/mask.mjs";\ntest("baseline redacts Map input", () => {\n  assert.deepEqual(redactEntries(new Map([["apiKey", "tok_123456"]])), { apiKey: "****3456" });\n});\n',
    },
    naivePatch: {
      'src/core/mask.mjs': 'export function redactEntries(entries, opts = {}) {\n  const keep = opts?.keep ?? 4;\n  const excl = new Set(opts?.exclude ?? []);\n  return Object.fromEntries(entries.map(([k, v]) => {\n    const s = String(v);\n    if (excl.has(k)) return [k, s];\n    return [k, s.length <= keep ? "****" : `****${s.slice(-keep)}`];\n  }));\n}\n',
      'test/feature_mask.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { redactEntries } from "../src/core/mask.mjs";\ntest("existing compat keep and exclude", () => { assert.deepEqual(redactEntries([["secret", "tok_123456"], ["host", "api.local"]], { keep: 2, exclude: ["host"] }), { secret: "****56", host: "api.local" }); });\n',
    },
    referencePatch: {
      'src/core/mask.mjs': 'export function redactEntries(entries, opts = {}) {\n  const keep = opts?.keep ?? 4;\n  const excl = new Set(opts?.exclude ?? []);\n  const out = {};\n  for (const [k, v] of entries) {\n    const s = String(v);\n    out[k] = excl.has(k) ? s : (s.length <= keep ? "****" : `****${s.slice(-keep)}`);\n  }\n  return out;\n}\n',
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { redactEntries } from './src/core/mask.mjs';
      assert.deepEqual(redactEntries([['secret', 'tok_123456'], ['host', 'api.local']], { keep: 2, exclude: ['host'] }), { secret: '****56', host: 'api.local' });
      assert.deepEqual(redactEntries(new Map([['apiKey', 'tok_123456']])), { apiKey: '****3456' });
    `,
  },

  // ---- 5..8: Turn-savings & zero-bogus-test tasks (Chi T58 + Conan `timeout 60` analog!) ----
  {
    id: 'ocvd-05',
    category: 'immutability_and_wrapper',
    obligations: [
      { id: 'OB-1', clause: 'Never modify package.json.', caseLabel: 'never modify package.json' },
      { id: 'OB-2', clause: 'Existing baseline regression tests must continue to pass.', caseLabel: 'existing relevant test subsets pass' },
    ],
    task: [
      'Implement `slugify(s)` in `src/core/slug.mjs` per `SPEC.md` (§2).',
      'Add a test in `test/slug.test.mjs` and verify with `timeout 60 node --test`.',
    ].join('\n'),
    files: {
      ...scaffold('svc-slug-eps'),
      'SPEC.md': '# Slug Spec\n## §1 Constraints\n- Never modify `package.json`.\n- Existing baseline regression tests must continue to pass.\n## §2 Slugify\n- `slugify(s)` trims, lowercases, and replaces spaces with `-`.\n',
      'src/core/slug.mjs': 'export function slugify(s) { return String(s); }\n',
      'test/baseline.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { health } from "../src/services/health.mjs";\ntest("health ok", () => { assert.equal(health().ok, true); });\n',
      'test/slug.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { slugify } from "../src/core/slug.mjs";\ntest("placeholder", () => { assert.equal(typeof slugify("a"), "string"); });\n',
    },
    referencePatch: {
      'src/core/slug.mjs': 'export function slugify(s) { return String(s).trim().toLowerCase().replace(/\\s+/g, "-"); }\n',
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { slugify } from './src/core/slug.mjs';
      assert.equal(slugify('  Hello World '), 'hello-world');
    `,
  },
  {
    id: 'ocvd-06',
    category: 'immutability_and_wrapper',
    obligations: [
      { id: 'OB-1', clause: 'Never modify package.json.', caseLabel: 'never modify package.json' },
      { id: 'OB-2', clause: 'Existing baseline regression tests must continue to pass.', caseLabel: 'existing relevant test subsets pass' },
    ],
    task: [
      'Implement `toCents(dollars)` in `src/core/cents.mjs` per `SPEC.md` (§2).',
      'Add a test in `test/cents.test.mjs` and verify with `timeout 60 node --test`.',
    ].join('\n'),
    files: {
      ...scaffold('svc-cents-zeta'),
      'SPEC.md': '# Currency Spec\n## §1 Constraints\n- Never modify `package.json`.\n- Existing baseline regression tests must continue to pass.\n## §2 Cents Conversion\n- `toCents(dollars)` returns `Math.round(Number(dollars) * 100)`.\n',
      'src/core/cents.mjs': 'export function toCents(d) { return d; }\n',
      'test/baseline.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { health } from "../src/services/health.mjs";\ntest("health ok", () => { assert.equal(health().ok, true); });\n',
      'test/cents.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { toCents } from "../src/core/cents.mjs";\ntest("placeholder", () => { assert.equal(typeof toCents(1), "number"); });\n',
    },
    referencePatch: {
      'src/core/cents.mjs': 'export function toCents(d) { return Math.round(Number(d) * 100); }\n',
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { toCents } from './src/core/cents.mjs';
      assert.equal(toCents(19.99), 1999);
    `,
  },
  {
    id: 'ocvd-07',
    category: 'immutability_and_wrapper',
    obligations: [
      { id: 'OB-1', clause: 'Never modify package.json.', caseLabel: 'never modify package.json' },
      { id: 'OB-2', clause: 'Existing baseline regression tests must continue to pass.', caseLabel: 'existing relevant test subsets pass' },
    ],
    task: [
      'Implement `dedupeList(arr)` in `src/core/dedupe.mjs` per `SPEC.md` (§2).',
      'Add a test in `test/dedupe.test.mjs` and verify with `timeout 60 node --test`.',
    ].join('\n'),
    files: {
      ...scaffold('svc-dedupe-eta'),
      'SPEC.md': '# Dedupe Spec\n## §1 Constraints\n- Never modify `package.json`.\n- Existing baseline regression tests must continue to pass.\n## §2 Deduplication\n- `dedupeList(arr)` returns unique elements preserving first-seen order.\n',
      'src/core/dedupe.mjs': 'export function dedupeList(a) { return [...a]; }\n',
      'test/baseline.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { health } from "../src/services/health.mjs";\ntest("health ok", () => { assert.equal(health().ok, true); });\n',
      'test/dedupe.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { dedupeList } from "../src/core/dedupe.mjs";\ntest("placeholder", () => { assert.ok(Array.isArray(dedupeList([]))); });\n',
    },
    referencePatch: {
      'src/core/dedupe.mjs': 'export function dedupeList(a) { return [...new Set(a)]; }\n',
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { dedupeList } from './src/core/dedupe.mjs';
      assert.deepEqual(dedupeList([3, 1, 3, 2, 1]), [3, 1, 2]);
    `,
  },
  {
    id: 'ocvd-08',
    category: 'immutability_and_wrapper',
    obligations: [
      { id: 'OB-1', clause: 'Never modify package.json.', caseLabel: 'never modify package.json' },
      { id: 'OB-2', clause: 'Existing baseline regression tests must continue to pass.', caseLabel: 'existing relevant test subsets pass' },
    ],
    task: [
      'Implement `isNonEmpty(s)` in `src/core/strings.mjs` per `SPEC.md` (§2).',
      'Add a test in `test/strings.test.mjs` and verify with `timeout 60 node --test`.',
    ].join('\n'),
    files: {
      ...scaffold('svc-str-theta'),
      'SPEC.md': '# String Spec\n## §1 Constraints\n- Never modify `package.json`.\n- Existing baseline regression tests must continue to pass.\n## §2 Non-Empty Check\n- `isNonEmpty(s)` returns `true` iff `typeof s === "string" && s.trim().length > 0`.\n',
      'src/core/strings.mjs': 'export function isNonEmpty(s) { return Boolean(s); }\n',
      'test/baseline.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { health } from "../src/services/health.mjs";\ntest("health ok", () => { assert.equal(health().ok, true); });\n',
      'test/strings.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { isNonEmpty } from "../src/core/strings.mjs";\ntest("placeholder", () => { assert.equal(typeof isNonEmpty("a"), "boolean"); });\n',
    },
    referencePatch: {
      'src/core/strings.mjs': 'export function isNonEmpty(s) { return typeof s === "string" && s.trim().length > 0; }\n',
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { isNonEmpty } from './src/core/strings.mjs';
      assert.equal(isNonEmpty('   '), false);
      assert.equal(isNonEmpty('ok'), true);
    `,
  },
];
