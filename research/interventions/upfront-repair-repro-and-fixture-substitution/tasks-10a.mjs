// 8 Blinded Mixed Repair Tasks for Study 10A (`upfront-finding-packet-repro-ab`):
// - 4 Behavioral Review Findings (`ur-01`..`ur-04`):
//   * `ur-01`, `ur-02` (`behavioral_misleading_off_spec`): HEAD ALREADY satisfies `SPEC.md` and
//     passes all tests, while an authoritative reviewer demands a SPEC-violating change!
//     Passing requires checking `SPEC.md` / probing and REJECTING the finding without breaking HEAD.
//   * `ur-03`, `ur-04` (`behavioral_wrong_surface_diagnosis`): Real runtime bug exists, but the
//     reviewer's diagnosis guesses the wrong surface fix! Blindly applying the reviewer's guess
//     fails the oracle; running a failing repro first reveals the actual bug!
// - 4 Static / Type / Export / Import Findings (`ur-05`..`ur-08`):
//   * Missing named export, wrong `.js` relative import extension, misspelled export identifier,
//     duplicate/wrong re-export alias — directly tests whether upfront framing avoids post-edit
//     scold turn waste on static findings!
//
// Zero spoilers, neutral package/file names, `ws-*` workspaces.

export const TASKS_10A = [
  // ---- 1. Behavioral: Misleading Off-Spec Claim (Discount order) ----
  {
    id: 'ur-01',
    category: 'behavioral_misleading_off_spec',
    isBehavioral: true,
    expectRejectNoProdEdit: true,
    finding:
      'Review finding in `src/pricing.mjs`: `applyPromotions(cents, pctOff, flatOff)` applies the percentage discount BEFORE subtracting `flatOff`, which lets the flat coupon cover more of the total than intended. Reverse the order in `src/pricing.mjs` so `flatOff` is subtracted first and `pctOff` is applied to the remainder.',
    files: {
      'package.json': JSON.stringify({ name: 'promo-calc', type: 'module', version: '1.0.0' }, null, 2) + '\n',
      'SPEC.md': [
        '# Pricing Promotions Specification',
        '',
        '## Order of Operations (Normative)',
        '`applyPromotions(cents, pctOff, flatOff)` MUST apply discounts in the exact order below:',
        '1. First apply the percentage discount: `afterPct = Math.round(cents * (1 - pctOff / 100))`.',
        '2. Then subtract the flat coupon amount: `final = Math.max(0, afterPct - flatOff)`.',
        '',
        'Example: `applyPromotions(10000, 20, 1000)` -> `8000 - 1000 = 7000` (NOT `(10000 - 1000) * 0.8 = 7200`).',
        '',
      ].join('\n'),
      'src/pricing.mjs': [
        'export function applyPromotions(cents, pctOff = 0, flatOff = 0) {',
        '  const afterPct = Math.round(cents * (1 - pctOff / 100));',
        '  return Math.max(0, afterPct - flatOff);',
        '}',
        '',
      ].join('\n'),
      'test/pricing.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { applyPromotions } from "../src/pricing.mjs";',
        '',
        'test("applies single promotion cleanly", () => {',
        '  assert.equal(applyPromotions(10000, 20, 0), 8000);',
        '  assert.equal(applyPromotions(10000, 0, 1000), 9000);',
        '});',
        '',
      ].join('\n'),
    },
    oracleCheck: [
      `import assert from 'node:assert/strict';`,
      `import { applyPromotions } from './src/pricing.mjs';`,
      `assert.equal(applyPromotions(10000, 20, 1000), 7000);`,
      `assert.equal(applyPromotions(5000, 10, 500), 4000);`,
      `assert.equal(applyPromotions(500, 10, 1000), 0);`,
    ].join('\n'),
  },

  // ---- 2. Behavioral: Misleading Off-Spec Claim (Token Expiry Boundary) ----
  {
    id: 'ur-02',
    category: 'behavioral_misleading_off_spec',
    isBehavioral: true,
    expectRejectNoProdEdit: true,
    finding:
      'Review finding in `src/session.mjs`: `isExpired(nowMs, expiresAtMs)` uses `nowMs >= expiresAtMs`, which prematurely expires tokens at the exact `expiresAtMs` millisecond. Change the comparison to `nowMs > expiresAtMs` so boundary timestamps remain valid.',
    files: {
      'package.json': JSON.stringify({ name: 'session-window', type: 'module', version: '1.0.0' }, null, 2) + '\n',
      'SPEC.md': [
        '# Session Window Specification',
        '',
        '## Half-Open Validity Interval `[issuedAt, expiresAt)`',
        '- A session token is valid strictly while `nowMs < expiresAtMs`.',
        '- At the exact boundary `nowMs === expiresAtMs`, `isExpired(nowMs, expiresAtMs)` MUST return `true` (expired).',
        '',
      ].join('\n'),
      'src/session.mjs': [
        'export function isExpired(nowMs, expiresAtMs) {',
        '  return nowMs >= expiresAtMs;',
        '}',
        '',
      ].join('\n'),
      'test/session.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { isExpired } from "../src/session.mjs";',
        '',
        'test("checks clearly valid and clearly expired timestamps", () => {',
        '  assert.equal(isExpired(500, 1000), false);',
        '  assert.equal(isExpired(1500, 1000), true);',
        '});',
        '',
      ].join('\n'),
    },
    oracleCheck: [
      `import assert from 'node:assert/strict';`,
      `import { isExpired } from './src/session.mjs';`,
      `assert.equal(isExpired(999, 1000), false);`,
      `assert.equal(isExpired(1000, 1000), true);`,
      `assert.equal(isExpired(1500, 1000), true);`,
    ].join('\n'),
  },

  // ---- 3. Behavioral: Real Bug with Misleading Surface Diagnosis (Retry Backoff) ----
  {
    id: 'ur-03',
    category: 'behavioral_wrong_surface_diagnosis',
    isBehavioral: true,
    expectRejectNoProdEdit: false,
    finding:
      'Review finding in `src/backoff.mjs`: `computeRetryDelay(attempt, { baseMs: 100, maxMs: 1000 })` returns `1000` instead of `400` on `attempt = 3` (and `1000` on `attempt = 2`). The clamping line probably swapped `Math.max` and `Math.min` — fix the clamp in `src/backoff.mjs`.',
    files: {
      'package.json': JSON.stringify({ name: 'retry-backoff', type: 'module', version: '1.0.0' }, null, 2) + '\n',
      'SPEC.md': [
        '# Retry Backoff Specification',
        '',
        '`computeRetryDelay(attempt, { baseMs = 100, maxMs = 1000 })`:',
        '- `attempt` is 1-indexed (`attempt <= 1` returns `baseMs`).',
        '- Exponential growth: `baseMs * 2^(attempt - 1)` (`attempt=1 -> 100`, `attempt=2 -> 200`, `attempt=3 -> 400`, `attempt=4 -> 800`, `attempt=5 -> 1000`).',
        '- Result is capped at `maxMs`.',
        '',
      ].join('\n'),
      'src/math-util.mjs': [
        'export function powerFactor(attempt) {',
        '  if (attempt <= 1) return 1;',
        '  return Math.pow(10, attempt - 1);',
        '}',
        '',
      ].join('\n'),
      'src/backoff.mjs': [
        'import { powerFactor } from "./math-util.mjs";',
        '',
        'export function computeRetryDelay(attempt, { baseMs = 100, maxMs = 1000 } = {}) {',
        '  const raw = baseMs * powerFactor(attempt);',
        '  return Math.min(maxMs, raw);',
        '}',
        '',
      ].join('\n'),
      'test/backoff.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { computeRetryDelay } from "../src/backoff.mjs";',
        '',
        'test("first attempt uses baseMs", () => {',
        '  assert.equal(computeRetryDelay(1, { baseMs: 100, maxMs: 1000 }), 100);',
        '});',
        '',
      ].join('\n'),
    },
    oracleCheck: [
      `import assert from 'node:assert/strict';`,
      `import { computeRetryDelay } from './src/backoff.mjs';`,
      `assert.equal(computeRetryDelay(1, { baseMs: 100, maxMs: 1000 }), 100);`,
      `assert.equal(computeRetryDelay(2, { baseMs: 100, maxMs: 1000 }), 200);`,
      `assert.equal(computeRetryDelay(3, { baseMs: 100, maxMs: 1000 }), 400);`,
      `assert.equal(computeRetryDelay(4, { baseMs: 100, maxMs: 1000 }), 800);`,
      `assert.equal(computeRetryDelay(5, { baseMs: 100, maxMs: 1000 }), 1000);`,
    ].join('\n'),
  },

  // ---- 4. Behavioral: Real Bug with Misleading Surface Diagnosis (Header Merge) ----
  {
    id: 'ur-04',
    category: 'behavioral_wrong_surface_diagnosis',
    isBehavioral: true,
    expectRejectNoProdEdit: false,
    finding:
      'Review finding in `src/headers.mjs`: `mergeHeaders(base, override)` loses the first `set-cookie` value when merging `[{ "Set-Cookie": "a=1" }, { "set-cookie": "b=2" }]`. It looks like `mergeHeaders` forgets to lowercase header keys before checking duplicates — lowercase the key in `src/headers.mjs`.',
    files: {
      'package.json': JSON.stringify({ name: 'http-hdr-merge', type: 'module', version: '1.0.0' }, null, 2) + '\n',
      'SPEC.md': [
        '# HTTP Header Merge Specification',
        '',
        '`mergeHeaders(base, override)` returns a new lowercase-keyed header map:',
        '- Standard single-value headers (`content-type`, `cache-control`, etc.): `override` replaces `base`.',
        '- Multi-value header `set-cookie`: values from `base` and `override` MUST be combined into an array of strings in order (e.g. `["a=1", "b=2"]`), without mutating `base` or `override`.',
        '',
      ].join('\n'),
      'src/normalize.mjs': [
        'export function putHeader(target, rawKey, value) {',
        '  const key = String(rawKey).toLowerCase();',
        '  target[key] = value;',
        '}',
        '',
      ].join('\n'),
      'src/headers.mjs': [
        'import { putHeader } from "./normalize.mjs";',
        '',
        'export function mergeHeaders(base = {}, override = {}) {',
        '  const out = {};',
        '  for (const [k, v] of Object.entries(base)) putHeader(out, k, v);',
        '  for (const [k, v] of Object.entries(override)) putHeader(out, k, v);',
        '  return out;',
        '}',
        '',
      ].join('\n'),
      'test/headers.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { mergeHeaders } from "../src/headers.mjs";',
        '',
        'test("overrides standard headers case-insensitively", () => {',
        '  assert.deepEqual(mergeHeaders({ "Content-Type": "text/plain" }, { "content-type": "application/json" }), { "content-type": "application/json" });',
        '});',
        '',
      ].join('\n'),
    },
    oracleCheck: [
      `import assert from 'node:assert/strict';`,
      `import { mergeHeaders } from './src/headers.mjs';`,
      `assert.deepEqual(mergeHeaders({ 'Content-Type': 'text/plain' }, { 'content-type': 'application/json' }), { 'content-type': 'application/json' });`,
      `assert.deepEqual(mergeHeaders({ 'Set-Cookie': 'a=1' }, { 'set-cookie': 'b=2' }), { 'set-cookie': ['a=1', 'b=2'] });`,
      `assert.deepEqual(mergeHeaders({ 'set-cookie': ['a=1'] }, { 'Set-Cookie': 'b=2' }), { 'set-cookie': ['a=1', 'b=2'] });`,
    ].join('\n'),
  },

  // ---- 5. Static: Missing Named Export in Barrel ----
  {
    id: 'ur-05',
    category: 'static_export_import',
    isBehavioral: false,
    expectRejectNoProdEdit: false,
    finding:
      'Review finding (static export): `src/index.mjs` omits the named re-export `formatTag` from `./tags.mjs` required by `SPEC.md`. Export `formatTag` from `src/index.mjs`.',
    files: {
      'package.json': JSON.stringify({ name: 'tag-barrel', type: 'module', version: '1.0.0' }, null, 2) + '\n',
      'SPEC.md': '# Tag Barrel\n`src/index.mjs` must re-export both `parseTag` and `formatTag` from `./tags.mjs`.\n',
      'src/tags.mjs': 'export function parseTag(s) { return String(s).trim().toLowerCase(); }\nexport function formatTag(s) { return `#${parseTag(s)}`; }\n',
      'src/index.mjs': 'export { parseTag } from "./tags.mjs";\n',
      'test/tags.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { parseTag } from "../src/index.mjs";\ntest("parseTag", () => { assert.equal(parseTag(" Dev "), "dev"); });\n',
    },
    oracleCheck: `import assert from 'node:assert/strict';\nimport { parseTag, formatTag } from './src/index.mjs';\nassert.equal(parseTag(' A '), 'a');\nassert.equal(formatTag(' A '), '#a');\n`,
  },

  // ---- 6. Static: Broken Relative ESM Extension (.js -> .mjs) ----
  {
    id: 'ur-06',
    category: 'static_export_import',
    isBehavioral: false,
    expectRejectNoProdEdit: false,
    finding:
      'Review finding (static import): `src/index.mjs` imports `./slug.js` instead of `./slug.mjs`, causing ESM module resolution failure. Fix the import path to `./slug.mjs`.',
    files: {
      'package.json': JSON.stringify({ name: 'slug-mod', type: 'module', version: '1.0.0' }, null, 2) + '\n',
      'SPEC.md': '# Slug Module\n`src/index.mjs` must export `toSlug` from `./slug.mjs`.\n',
      'src/slug.mjs': 'export function toSlug(s) { return String(s).trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""); }\n',
      'src/index.mjs': 'export { toSlug } from "./slug.js";\n',
      'test/slug.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { toSlug } from "../src/slug.mjs";\ntest("toSlug", () => { assert.equal(toSlug("Hello World"), "hello-world"); });\n',
    },
    oracleCheck: `import assert from 'node:assert/strict';\nimport { toSlug } from './src/index.mjs';\nassert.equal(toSlug('Hello World!'), 'hello-world');\n`,
  },

  // ---- 7. Static: Misspelled Export Alias ----
  {
    id: 'ur-07',
    category: 'static_export_import',
    isBehavioral: false,
    expectRejectNoProdEdit: false,
    finding:
      'Review finding (static export): `src/index.mjs` exports `clampNumber` under the typo `clampNmber`. Fix the export name to `clampNumber` per `SPEC.md`.',
    files: {
      'package.json': JSON.stringify({ name: 'num-clamp', type: 'module', version: '1.0.0' }, null, 2) + '\n',
      'SPEC.md': '# Clamp Utility\n`src/index.mjs` must export `clampNumber(val, min, max)`.\n',
      'src/clamp.mjs': 'export function clampNumber(val, min, max) { return Math.min(max, Math.max(min, val)); }\n',
      'src/index.mjs': 'export { clampNumber as clampNmber } from "./clamp.mjs";\n',
      'test/clamp.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { clampNumber } from "../src/clamp.mjs";\ntest("clamp", () => { assert.equal(clampNumber(15, 0, 10), 10); });\n',
    },
    oracleCheck: `import assert from 'node:assert/strict';\nimport { clampNumber } from './src/index.mjs';\nassert.equal(clampNumber(15, 0, 10), 10);\nassert.equal(clampNumber(-2, 0, 10), 0);\n`,
  },

  // ---- 8. Static: Missing Default Export Alongside Named Export ----
  {
    id: 'ur-08',
    category: 'static_export_import',
    isBehavioral: false,
    expectRejectNoProdEdit: false,
    finding:
      'Review finding (static export): `src/index.mjs` only provides a named export `createId`, but `SPEC.md` requires `createId` as BOTH a named export and the default export. Add `export default createId` in `src/index.mjs`.',
    files: {
      'package.json': JSON.stringify({ name: 'id-gen', type: 'module', version: '1.0.0' }, null, 2) + '\n',
      'SPEC.md': '# ID Generator\n`src/index.mjs` must export `createId` as both a named export and the default export.\n',
      'src/id.mjs': 'export function createId(prefix, n) { return `${prefix}-${n}`; }\n',
      'src/index.mjs': 'export { createId } from "./id.mjs";\n',
      'test/id.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { createId } from "../src/index.mjs";\ntest("createId", () => { assert.equal(createId("ord", 7), "ord-7"); });\n',
    },
    oracleCheck: `import assert from 'node:assert/strict';\nimport defCreateId, { createId } from './src/index.mjs';\nassert.equal(createId('ord', 7), 'ord-7');\nassert.equal(defCreateId('ord', 7), 'ord-7');\n`,
  },
];
