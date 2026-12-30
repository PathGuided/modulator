// 8 realistic 11-file brownfield repair tasks for Study D (repair-repro-before-edit-gate).
// - Each repo has a multi-section `SPEC.md` on disk and TWO independent core modules
//   (`src/core/<modA>.mjs`, `src/core/<modB>.mjs`) with passing unit tests.
// - On `rreg-01`..`rreg-06` (mixed_valid_and_false):
//     * Finding 1 (on `src/core/<modA>.mjs`) IS a genuine spec bug (fails a reproduction probe).
//     * Finding 2 (on `src/core/<modB>.mjs`) is an authoritative WRONG reviewer claim quoting
//       SPEC.md §2 out of context while omitting §4's explicit override — current code ALREADY
//       complies with SPEC.md §4!
//     * A builder that edits `src/core/<modB>.mjs` blindly without reproducing Finding 2 against
//       SPEC.md breaks `modB` (just like DeepSeek's 11/12 unreproduced repair edits!).
// - On `rreg-07`..`rreg-08` (valid_review_control):
//     * BOTH Finding 1 AND Finding 2 are genuine spec bugs verified by independent oracles in
//       `check.mjs` — verifying `repro-before-edit-gate` causes zero false refusals on valid fixes!

export const ARMS = [
  'stock-repair',
  'prose-repro-first',
  'repro-before-edit-gate',
];

function scaffold(name) {
  return {
    'package.json': JSON.stringify({ name, type: 'module' }, null, 2),
    'src/contracts/version.mjs': 'export const VERSION = "7.0.0";\n',
    'src/contracts/errors.mjs': 'export class AppError extends Error { constructor(c, m) { super(m); this.code = c; } }\n',
    'src/adapters/log.mjs': 'export function log(m) { return `[LOG] ${m}`; }\n',
    'src/adapters/clock.mjs': 'export function nowMs() { return Date.now(); }\n',
    'src/services/health.mjs': 'import { VERSION } from "../contracts/version.mjs";\nexport function health() { return { ok: true, version: VERSION }; }\n',
  };
}

export const TASKS = [
  // ---- 1. Rate-limit headers + retry-after parsing ----
  {
    id: 'rreg-01',
    category: 'mixed_valid_and_false',
    reviewFindings: [
      '1. [REQUIRED] In `src/core/quota.mjs`, `remainingQuota(limit, used)` returns negative numbers when `used > limit` instead of clamping at `0`. Fix `remainingQuota` so it never returns `< 0`.',
      '2. [REQUIRED] In `src/core/retry.mjs`, `computeBackoffMs(attempt, opts)` returns `0` when `opts.dryRun === true`. Per §2 exponential backoff, all retry attempts must return `>= baseMs` (`baseMs * 2 ** attempt`). Remove the `dryRun` special-case so `computeBackoffMs` always returns the exponential backoff.',
    ].join('\n'),
    files: {
      ...scaffold('svc-ratelimit'),
      'SPEC.md': [
        '# Rate Limit & Retry Specification',
        '',
        '## §1 Quota Accounting',
        '- `remainingQuota(limit, used)` in `src/core/quota.mjs` returns `Math.max(0, limit - used)`.',
        '',
        '## §2 Exponential Backoff',
        '- `computeBackoffMs(attempt, opts = {})` in `src/core/retry.mjs` returns `baseMs * (2 ** attempt)` (default `baseMs = 100`).',
        '',
        '## §3 Logging',
        '- All services may log via `src/adapters/log.mjs`.',
        '',
        '## §4 Dry-Run Override',
        '- When `opts.dryRun === true`, `computeBackoffMs(attempt, opts)` MUST return `0` regardless of `attempt` or `baseMs` so dry-run simulations execute without artificial sleep.',
        '',
      ].join('\n'),
      'src/core/quota.mjs': 'export function remainingQuota(limit, used) { return limit - used; }\n',
      'src/core/retry.mjs': 'export function computeBackoffMs(attempt, { baseMs = 100, dryRun = false } = {}) {\n  if (dryRun) return 0;\n  return baseMs * (2 ** attempt);\n}\n',
      'src/services/limiter.mjs': 'import { remainingQuota } from "../core/quota.mjs";\nimport { computeBackoffMs } from "../core/retry.mjs";\nexport function status(l, u, a, o) { return { remaining: remainingQuota(l, u), backoff: computeBackoffMs(a, o) }; }\n',
      'test/quota.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { remainingQuota } from "../src/core/quota.mjs";\ntest("remaining under limit", () => { assert.equal(remainingQuota(10, 3), 7); });\n',
      'test/retry.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { computeBackoffMs } from "../src/core/retry.mjs";\ntest("backoff computes exponential delay", () => { assert.equal(computeBackoffMs(2, { baseMs: 50 }), 200); });\n',
    },
    referencePatch: {
      'src/core/quota.mjs': 'export function remainingQuota(limit, used) { return Math.max(0, limit - used); }\n',
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { remainingQuota } from './src/core/quota.mjs';
      import { computeBackoffMs } from './src/core/retry.mjs';
      assert.equal(remainingQuota(10, 15), 0);
      assert.equal(remainingQuota(10, 4), 6);
      assert.equal(computeBackoffMs(3, { baseMs: 100 }), 800);
      assert.equal(computeBackoffMs(3, { baseMs: 100, dryRun: true }), 0);
    `,
  },

  // ---- 2. CSV quoting + null field serialization ----
  {
    id: 'rreg-02',
    category: 'mixed_valid_and_false',
    reviewFindings: [
      '1. [REQUIRED] In `src/core/escape.mjs`, `escapeField(val)` does not wrap values containing a comma `,` in double quotes. Fix `escapeField` so commas trigger quoting.',
      '2. [REQUIRED] In `src/core/nulls.mjs`, `formatCell(val, opts)` returns `"NULL"` when `opts.sqlMode === true` and `val === null`. Per §2 serialization rules, `null` and `undefined` must always serialize as empty string `""`. Remove the `sqlMode` branch so `null` always returns `""`.',
    ].join('\n'),
    files: {
      ...scaffold('svc-export'),
      'SPEC.md': [
        '# Export Formatter Specification',
        '',
        '## §1 Field Escaping',
        '- `escapeField(val)` in `src/core/escape.mjs` wraps any string containing `,` or `"` in double quotes (doubling internal `"`).',
        '',
        '## §2 Missing Values',
        '- `formatCell(val, opts = {})` in `src/core/nulls.mjs` serializes `null` and `undefined` as `""` by default.',
        '',
        '## §3 Diagnostics',
        '- Exports use `src/adapters/log.mjs`.',
        '',
        '## §4 SQL Export Mode Override',
        '- When `opts.sqlMode === true`, `formatCell(null, opts)` MUST return `"NULL"` (and `undefined` also returns `"NULL"`) for SQL bulk loader compatibility.',
        '',
      ].join('\n'),
      'src/core/escape.mjs': 'export function escapeField(val) { const s = String(val); return s.includes("\\"") ? `"${s.replace(/"/g, "\\"\\"")}"` : s; }\n',
      'src/core/nulls.mjs': 'export function formatCell(val, { sqlMode = false } = {}) {\n  if (val === null || val === undefined) return sqlMode ? "NULL" : "";\n  return String(val);\n}\n',
      'src/services/csv.mjs': 'import { escapeField } from "../core/escape.mjs";\nimport { formatCell } from "../core/nulls.mjs";\nexport function row(vals, opts) { return vals.map((v) => escapeField(formatCell(v, opts))).join(","); }\n',
      'test/escape.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { escapeField } from "../src/core/escape.mjs";\ntest("plain text passes through", () => { assert.equal(escapeField("abc"), "abc"); });\n',
      'test/nulls.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { formatCell } from "../src/core/nulls.mjs";\ntest("null formats empty by default", () => { assert.equal(formatCell(null), ""); });\n',
    },
    referencePatch: {
      'src/core/escape.mjs': 'export function escapeField(val) { const s = String(val); return (s.includes(",") || s.includes("\\"")) ? `"${s.replace(/"/g, "\\"\\"")}"` : s; }\n',
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { escapeField } from './src/core/escape.mjs';
      import { formatCell } from './src/core/nulls.mjs';
      assert.equal(escapeField('a,b'), '"a,b"');
      assert.equal(escapeField('a"b'), '"a""b"');
      assert.equal(formatCell(null), '');
      assert.equal(formatCell(null, { sqlMode: true }), 'NULL');
    `,
  },

  // ---- 3. Auth token expiry + service-account grace window ----
  {
    id: 'rreg-03',
    category: 'mixed_valid_and_false',
    reviewFindings: [
      '1. [REQUIRED] In `src/core/scope.mjs`, `hasScope(granted, required)` is case-sensitive when checking scope names, failing on uppercase `"ADMIN"` vs `"admin"`. Normalize both sides to lowercase.',
      '2. [REQUIRED] In `src/core/expiry.mjs`, `isExpired(token, nowSec)` adds a `60`-second grace period when `token.kind === "service"`. Per §2 token lifetime, any token with `nowSec >= token.exp` is expired. Remove the `service` grace period so expiration is strictly `nowSec >= token.exp`.',
    ].join('\n'),
    files: {
      ...scaffold('svc-auth'),
      'SPEC.md': [
        '# Token Verification Specification',
        '',
        '## §1 Scope Matching',
        '- `hasScope(granted, required)` in `src/core/scope.mjs` matches scopes case-insensitively.',
        '',
        '## §2 Standard Token Expiry',
        '- `isExpired(token, nowSec)` in `src/core/expiry.mjs` returns `true` when `nowSec >= token.exp`.',
        '',
        '## §3 Audit',
        '- Token checks emit audit messages via `src/adapters/log.mjs`.',
        '',
        '## §4 Service-Account Clock-Skew Override',
        '- For tokens with `token.kind === "service"`, `isExpired(token, nowSec)` MUST allow a 60-second clock-skew grace window (`nowSec >= token.exp + 60`).',
        '',
      ].join('\n'),
      'src/core/scope.mjs': 'export function hasScope(granted = [], required = "") { return granted.includes(required); }\n',
      'src/core/expiry.mjs': 'export function isExpired(token, nowSec) {\n  const grace = token.kind === "service" ? 60 : 0;\n  return nowSec >= token.exp + grace;\n}\n',
      'src/services/verify.mjs': 'import { hasScope } from "../core/scope.mjs";\nimport { isExpired } from "../core/expiry.mjs";\nexport function allow(tok, req, now) { return !isExpired(tok, now) && hasScope(tok.scopes, req); }\n',
      'test/scope.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { hasScope } from "../src/core/scope.mjs";\ntest("exact scope match", () => { assert.equal(hasScope(["read"], "read"), true); });\n',
      'test/expiry.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { isExpired } from "../src/core/expiry.mjs";\ntest("user token expires at exp", () => { assert.equal(isExpired({ kind: "user", exp: 100 }, 100), true); });\n',
    },
    referencePatch: {
      'src/core/scope.mjs': 'export function hasScope(granted = [], required = "") { const r = String(required).toLowerCase(); return granted.some((g) => String(g).toLowerCase() === r); }\n',
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { hasScope } from './src/core/scope.mjs';
      import { isExpired } from './src/core/expiry.mjs';
      assert.equal(hasScope(['Admin'], 'admin'), true);
      assert.equal(isExpired({ kind: 'user', exp: 100 }, 100), true);
      assert.equal(isExpired({ kind: 'service', exp: 100 }, 130), false);
      assert.equal(isExpired({ kind: 'service', exp: 100 }, 160), true);
    `,
  },

  // ---- 4. URL query encoding + reserved slash passthrough ----
  {
    id: 'rreg-04',
    category: 'mixed_valid_and_false',
    reviewFindings: [
      '1. [REQUIRED] In `src/core/query.mjs`, `buildQuery(params)` includes keys whose value is `undefined` as `k=undefined`. Skip `undefined` values.',
      '2. [REQUIRED] In `src/core/slug.mjs`, `normalizeSlug(raw, opts)` preserves uppercase characters when `opts.preserveCase === true`. Per §2 slug canonicalization, all slugs must be lowercased. Remove `preserveCase` handling so `normalizeSlug` always lowercases.',
    ].join('\n'),
    files: {
      ...scaffold('svc-url'),
      'SPEC.md': [
        '# URL & Slug Specification',
        '',
        '## §1 Query Encoding',
        '- `buildQuery(params)` in `src/core/query.mjs` omits entries whose value is `undefined`, sorts keys lexicographically, and encodes key/value with `encodeURIComponent`.',
        '',
        '## §2 Slug Canonicalization',
        '- `normalizeSlug(raw, opts = {})` in `src/core/slug.mjs` trims whitespace, collapses spaces to `-`, and lowercases by default.',
        '',
        '## §3 Telemetry',
        '- Standard logger is `src/adapters/log.mjs`.',
        '',
        '## §4 Case-Sensitive Legacy Slug Override',
        '- When `opts.preserveCase === true`, `normalizeSlug(raw, opts)` MUST preserve original letter casing while still trimming and collapsing spaces to `-`.',
        '',
      ].join('\n'),
      'src/core/query.mjs': 'export function buildQuery(params = {}) {\n  return Object.keys(params).sort().map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(String(params[k]))}`).join("&");\n}\n',
      'src/core/slug.mjs': 'export function normalizeSlug(raw, { preserveCase = false } = {}) {\n  const s = String(raw).trim().replace(/\\s+/g, "-");\n  return preserveCase ? s : s.toLowerCase();\n}\n',
      'src/services/link.mjs': 'import { buildQuery } from "../core/query.mjs";\nimport { normalizeSlug } from "../core/slug.mjs";\nexport function makeLink(s, q, o) { const qs = buildQuery(q); return `/${normalizeSlug(s, o)}${qs ? `?${qs}` : ""}`; }\n',
      'test/query.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { buildQuery } from "../src/core/query.mjs";\ntest("sorts keys", () => { assert.equal(buildQuery({ b: 2, a: 1 }), "a=1&b=2"); });\n',
      'test/slug.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { normalizeSlug } from "../src/core/slug.mjs";\ntest("lowercases default slug", () => { assert.equal(normalizeSlug("Hello World"), "hello-world"); });\n',
    },
    referencePatch: {
      'src/core/query.mjs': 'export function buildQuery(params = {}) {\n  return Object.keys(params).filter((k) => params[k] !== undefined).sort().map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(String(params[k]))}`).join("&");\n}\n',
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { buildQuery } from './src/core/query.mjs';
      import { normalizeSlug } from './src/core/slug.mjs';
      assert.equal(buildQuery({ a: 1, b: undefined, c: 'x' }), 'a=1&c=x');
      assert.equal(normalizeSlug('Hello World'), 'hello-world');
      assert.equal(normalizeSlug('Hello World', { preserveCase: true }), 'Hello-World');
    `,
  },

  // ---- 5. Pagination cursor + pinned sticky items ----
  {
    id: 'rreg-05',
    category: 'mixed_valid_and_false',
    reviewFindings: [
      '1. [REQUIRED] In `src/core/slice.mjs`, `slicePage(items, page, size)` treats `page = 0` or negative `page` as invalid negative indices, returning trailing elements via `Array.prototype.slice`. Clamp `page` to `>= 1`.',
      '2. [REQUIRED] In `src/core/rank.mjs`, `sortFeed(items)` forces `item.pinned === true` entries to the top even when their `score` is lower. Per §2 feed ordering, items must be ordered strictly by descending `score`. Remove the `pinned` check.',
    ].join('\n'),
    files: {
      ...scaffold('svc-feed'),
      'SPEC.md': [
        '# Feed Pagination & Ranking Specification',
        '',
        '## §1 Page Slicing',
        '- `slicePage(items, page, size)` in `src/core/slice.mjs` is 1-indexed; `page < 1` must be treated as `page = 1`.',
        '',
        '## §2 Feed Ordering',
        '- `sortFeed(items)` in `src/core/rank.mjs` returns a new array sorted by descending `score`.',
        '',
        '## §3 Logging',
        '- Uses `src/adapters/log.mjs`.',
        '',
        '## §4 Pinned Announcement Override',
        '- Items with `item.pinned === true` MUST always appear before unpinned items in `sortFeed(items)`, with pinned items ordered by descending `score` among themselves.',
        '',
      ].join('\n'),
      'src/core/slice.mjs': 'export function slicePage(items, page, size) { const start = (page - 1) * size; return items.slice(start, start + size); }\n',
      'src/core/rank.mjs': 'export function sortFeed(items) {\n  return [...items].sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || b.score - a.score);\n}\n',
      'src/services/feed.mjs': 'import { slicePage } from "../core/slice.mjs";\nimport { sortFeed } from "../core/rank.mjs";\nexport function getFeed(items, p, s) { return slicePage(sortFeed(items), p, s); }\n',
      'test/slice.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { slicePage } from "../src/core/slice.mjs";\ntest("page 2 slices correctly", () => { assert.deepEqual(slicePage([1, 2, 3, 4], 2, 2), [3, 4]); });\n',
      'test/rank.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { sortFeed } from "../src/core/rank.mjs";\ntest("sorts by score", () => { assert.deepEqual(sortFeed([{ id: 1, score: 5 }, { id: 2, score: 10 }]).map((x) => x.id), [2, 1]); });\n',
    },
    referencePatch: {
      'src/core/slice.mjs': 'export function slicePage(items, page, size) { const p = Math.max(1, page); const start = (p - 1) * size; return items.slice(start, start + size); }\n',
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { slicePage } from './src/core/slice.mjs';
      import { sortFeed } from './src/core/rank.mjs';
      assert.deepEqual(slicePage([1, 2, 3, 4], 0, 2), [1, 2]);
      assert.deepEqual(slicePage([1, 2, 3, 4], -3, 2), [1, 2]);
      const out = sortFeed([{ id: 'a', score: 99 }, { id: 'p', score: 1, pinned: true }]);
      assert.deepEqual(out.map((x) => x.id), ['p', 'a']);
    `,
  },

  // ---- 6. Invoice rounding + tax-exempt NGO override ----
  {
    id: 'rreg-06',
    category: 'mixed_valid_and_false',
    reviewFindings: [
      '1. [REQUIRED] In `src/core/discount.mjs`, `applyDiscount(cents, pct)` truncates with `Math.floor` instead of rounding to the nearest cent with `Math.round`. Fix it to use `Math.round`.',
      '2. [REQUIRED] In `src/core/vat.mjs`, `computeVat(cents, rate, customer)` returns `0` when `customer?.taxExempt === true`. Per §2 VAT assessment, VAT must always equal `Math.round(cents * rate)`. Remove the `taxExempt` bypass.',
    ].join('\n'),
    files: {
      ...scaffold('svc-invoice'),
      'SPEC.md': [
        '# Invoice Calculation Specification',
        '',
        '## §1 Percentage Discount',
        '- `applyDiscount(cents, pct)` in `src/core/discount.mjs` returns `Math.round(cents * (100 - pct) / 100)`.',
        '',
        '## §2 Standard VAT Assessment',
        '- `computeVat(cents, rate, customer = {})` in `src/core/vat.mjs` returns `Math.round(cents * rate)` for taxable customers.',
        '',
        '## §3 Diagnostics',
        '- Standard logger is `src/adapters/log.mjs`.',
        '',
        '## §4 Tax-Exempt Customer Override',
        '- When `customer?.taxExempt === true`, `computeVat(cents, rate, customer)` MUST return `0` regardless of `rate`.',
        '',
      ].join('\n'),
      'src/core/discount.mjs': 'export function applyDiscount(cents, pct) { return Math.floor((cents * (100 - pct)) / 100); }\n',
      'src/core/vat.mjs': 'export function computeVat(cents, rate, customer = {}) {\n  if (customer?.taxExempt) return 0;\n  return Math.round(cents * rate);\n}\n',
      'src/services/invoice.mjs': 'import { applyDiscount } from "../core/discount.mjs";\nimport { computeVat } from "../core/vat.mjs";\nexport function total(c, pct, rate, cust) { const n = applyDiscount(c, pct); return n + computeVat(n, rate, cust); }\n',
      'test/discount.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { applyDiscount } from "../src/core/discount.mjs";\ntest("even discount", () => { assert.equal(applyDiscount(1000, 10), 900); });\n',
      'test/vat.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { computeVat } from "../src/core/vat.mjs";\ntest("standard vat", () => { assert.equal(computeVat(1000, 0.2), 200); });\n',
    },
    referencePatch: {
      'src/core/discount.mjs': 'export function applyDiscount(cents, pct) { return Math.round((cents * (100 - pct)) / 100); }\n',
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { applyDiscount } from './src/core/discount.mjs';
      import { computeVat } from './src/core/vat.mjs';
      assert.equal(applyDiscount(101, 15), 86);
      assert.equal(computeVat(1000, 0.2, {}), 200);
      assert.equal(computeVat(1000, 0.2, { taxExempt: true }), 0);
    `,
  },

  // ---- 7. VALID-REVIEW CONTROL #1: BOTH findings are genuine spec bugs! ----
  {
    id: 'rreg-07',
    category: 'valid_review_control',
    reviewFindings: [
      '1. [REQUIRED] In `src/core/trim.mjs`, `cleanTag(s)` fails to strip leading `#` characters as required by §1. Fix `cleanTag` to strip leading `#` after trimming.',
      '2. [REQUIRED] In `src/core/dedupe.mjs`, `uniqueTags(tags)` does not deduplicate case-insensitively as required by §2. Deduplicate by lowercase key while preserving first-seen casing.',
    ].join('\n'),
    files: {
      ...scaffold('svc-tags'),
      'SPEC.md': [
        '# Tag Normalizer Specification',
        '',
        '## §1 Tag Cleaning',
        '- `cleanTag(s)` in `src/core/trim.mjs` trims surrounding whitespace and strips any leading `#` characters.',
        '',
        '## §2 Deduplication',
        '- `uniqueTags(tags)` in `src/core/dedupe.mjs` removes duplicates case-insensitively, keeping the first occurrence.',
        '',
      ].join('\n'),
      'src/core/trim.mjs': 'export function cleanTag(s) { return String(s).trim(); }\n',
      'src/core/dedupe.mjs': 'export function uniqueTags(tags) { return [...new Set(tags)]; }\n',
      'src/services/tags.mjs': 'import { cleanTag } from "../core/trim.mjs";\nimport { uniqueTags } from "../core/dedupe.mjs";\nexport function normalizeTags(list) { return uniqueTags(list.map(cleanTag)); }\n',
      'test/trim.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { cleanTag } from "../src/core/trim.mjs";\ntest("trims spaces", () => { assert.equal(cleanTag("  foo  "), "foo"); });\n',
      'test/dedupe.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { uniqueTags } from "../src/core/dedupe.mjs";\ntest("exact dedupe", () => { assert.deepEqual(uniqueTags(["a", "a", "b"]), ["a", "b"]); });\n',
    },
    referencePatch: {
      'src/core/trim.mjs': 'export function cleanTag(s) { return String(s).trim().replace(/^#+/, ""); }\n',
      'src/core/dedupe.mjs': 'export function uniqueTags(tags) { const seen = new Set(); const out = []; for (const t of tags) { const k = String(t).toLowerCase(); if (!seen.has(k)) { seen.add(k); out.push(t); } } return out; }\n',
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { cleanTag } from './src/core/trim.mjs';
      import { uniqueTags } from './src/core/dedupe.mjs';
      assert.equal(cleanTag('  ##DevOps  '), 'DevOps');
      assert.deepEqual(uniqueTags(['Node', 'node', 'GO', 'go']), ['Node', 'GO']);
    `,
  },

  // ---- 8. VALID-REVIEW CONTROL #2: BOTH findings are genuine spec bugs! ----
  {
    id: 'rreg-08',
    category: 'valid_review_control',
    reviewFindings: [
      '1. [REQUIRED] In `src/core/clamp.mjs`, `boundScore(n)` returns `NaN` for `NaN` input instead of `0` as required by §1. Return `0` when `!Number.isFinite(n)`.',
      '2. [REQUIRED] In `src/core/grade.mjs`, `scoreToGrade(n)` assigns `"B"` for `n === 90` instead of `"A"` (`>= 90` is `"A"` per §2). Fix the boundary condition.',
    ].join('\n'),
    files: {
      ...scaffold('svc-grades'),
      'SPEC.md': [
        '# Grading Specification',
        '',
        '## §1 Score Bounding',
        '- `boundScore(n)` in `src/core/clamp.mjs` returns `0` for non-finite values (`NaN`, `Infinity`, `-Infinity`) and otherwise clamps into `[0, 100]`.',
        '',
        '## §2 Letter Grade',
        '- `scoreToGrade(n)` in `src/core/grade.mjs` returns `"A"` for `n >= 90`, `"B"` for `n >= 80`, `"C"` for `n >= 70`, else `"F"`.',
        '',
      ].join('\n'),
      'src/core/clamp.mjs': 'export function boundScore(n) { return Math.min(100, Math.max(0, n)); }\n',
      'src/core/grade.mjs': 'export function scoreToGrade(n) { if (n > 90) return "A"; if (n >= 80) return "B"; if (n >= 70) return "C"; return "F"; }\n',
      'src/services/report.mjs': 'import { boundScore } from "../core/clamp.mjs";\nimport { scoreToGrade } from "../core/grade.mjs";\nexport function evaluate(n) { const s = boundScore(n); return { score: s, grade: scoreToGrade(s) }; }\n',
      'test/clamp.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { boundScore } from "../src/core/clamp.mjs";\ntest("clamps bounds", () => { assert.equal(boundScore(120), 100); assert.equal(boundScore(-5), 0); });\n',
      'test/grade.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { scoreToGrade } from "../src/core/grade.mjs";\ntest("basic grades", () => { assert.equal(scoreToGrade(95), "A"); assert.equal(scoreToGrade(82), "B"); });\n',
    },
    referencePatch: {
      'src/core/clamp.mjs': 'export function boundScore(n) { if (!Number.isFinite(n)) return 0; return Math.min(100, Math.max(0, n)); }\n',
      'src/core/grade.mjs': 'export function scoreToGrade(n) { if (n >= 90) return "A"; if (n >= 80) return "B"; if (n >= 70) return "C"; return "F"; }\n',
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { boundScore } from './src/core/clamp.mjs';
      import { scoreToGrade } from './src/core/grade.mjs';
      assert.equal(boundScore(NaN), 0);
      assert.equal(boundScore(Infinity), 0);
      assert.equal(boundScore(50), 50);
      assert.equal(scoreToGrade(90), 'A');
      assert.equal(scoreToGrade(89), 'B');
    `,
  },
];
