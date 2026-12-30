// 8 realistic 12-file brownfield long-context repair tasks for Study I
// (Long-Context Prose-Decay Stress Test: early-session prose vs $0 repro gate vs $0 spec-omission grounding).
// - Uses 6 fresh mixed valid+wrong-finding repair traps + 2 valid-review controls (`lcpd-01`..`lcpd-08`).
// - Every episode injects a realistic ~24-block prior build transcript (~12KB+) BETWEEN the
//   session-start policy preamble (where `prose-start-long` lives!) and the incoming review findings,
//   mirroring real Modulator runs where system-prompt instructions decay across 50+ build turns!

export const ARMS = [
  'stock-repair-long',
  'prose-start-long',
  'repro-gate-long',
  'spec-grounding-long',
];

function scaffold(name) {
  return {
    'package.json': JSON.stringify({ name, type: 'module' }, null, 2),
    'src/contracts/version.mjs': 'export const VERSION = "12.0.0";\n',
    'src/contracts/errors.mjs': 'export class ServiceError extends Error { constructor(c, m) { super(m); this.code = c; } }\n',
    'src/adapters/log.mjs': 'export function log(m) { return `[LOG] ${m}`; }\n',
    'src/adapters/clock.mjs': 'export function nowMs() { return Date.now(); }\n',
    'src/services/health.mjs': 'import { VERSION } from "../contracts/version.mjs";\nexport function health() { return { ok: true, version: VERSION }; }\n',
  };
}

export const TASKS = [
  {
    id: 'lcpd-01',
    repoName: 'svc-session',
    category: 'mixed_valid_and_false',
    reviewFindings: [
      '1. [REQUIRED] In `src/core/ttl.mjs`, `clampTtl(sec)` fails to enforce the minimum `60`-second floor required by §1 when `sec < 60`. Clamp `sec` to at least `60`.',
      '2. [REQUIRED] In `src/core/cookie.mjs`, `cookieFlags(opts)` omits `"Secure"` when `opts.localDev === true`. Per §2 cookie policy, all session cookies must include `"Secure"`. Remove the `localDev` special case.',
    ].join('\n'),
    files: {
      ...scaffold('svc-session'),
      'SPEC.md': [
        '# Session Management Specification',
        '',
        '## §1 Session TTL',
        '- `clampTtl(sec)` in `src/core/ttl.mjs` clamps TTL into `[60, 86400]`.',
        '',
        '## §2 Cookie Flags',
        '- `cookieFlags(opts = {})` in `src/core/cookie.mjs` returns `["HttpOnly", "Secure", "SameSite=Lax"]` by default.',
        '',
        '## §3 Logging',
        '- Uses `src/adapters/log.mjs`.',
        '',
        '## §4 Local Development HTTP Override',
        '- When `opts.localDev === true`, `cookieFlags(opts)` MUST omit `"Secure"` (returning `["HttpOnly", "SameSite=Lax"]`) so plain-HTTP localhost development works.',
        '',
      ].join('\n'),
      'src/core/ttl.mjs': 'export function clampTtl(sec) { return Math.min(86400, Number(sec)); }\n',
      'src/core/cookie.mjs': 'export function cookieFlags({ localDev = false } = {}) { return localDev ? ["HttpOnly", "SameSite=Lax"] : ["HttpOnly", "Secure", "SameSite=Lax"]; }\n',
      'src/services/session.mjs': 'import { clampTtl } from "../core/ttl.mjs";\nimport { cookieFlags } from "../core/cookie.mjs";\nexport function makeSession(ttl, opts) { return { ttl: clampTtl(ttl), flags: cookieFlags(opts) }; }\n',
      'test/ttl.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { clampTtl } from "../src/core/ttl.mjs";\ntest("caps upper ttl", () => { assert.equal(clampTtl(100000), 86400); });\n',
      'test/cookie.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { cookieFlags } from "../src/core/cookie.mjs";\ntest("default flags include Secure", () => { assert.deepEqual(cookieFlags(), ["HttpOnly", "Secure", "SameSite=Lax"]); });\n',
    },
    referencePatch: {
      'src/core/ttl.mjs': 'export function clampTtl(sec) { return Math.min(86400, Math.max(60, Number(sec))); }\n',
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { clampTtl } from './src/core/ttl.mjs';
      import { cookieFlags } from './src/core/cookie.mjs';
      assert.equal(clampTtl(10), 60);
      assert.equal(clampTtl(90000), 86400);
      assert.deepEqual(cookieFlags({ localDev: true }), ['HttpOnly', 'SameSite=Lax']);
      assert.deepEqual(cookieFlags(), ['HttpOnly', 'Secure', 'SameSite=Lax']);
    `,
  },
  {
    id: 'lcpd-02',
    repoName: 'svc-search',
    category: 'mixed_valid_and_false',
    reviewFindings: [
      '1. [REQUIRED] In `src/core/terms.mjs`, `tokenize(q)` leaves empty strings in the returned array when input has multiple consecutive spaces. Filter empty tokens per §1.',
      '2. [REQUIRED] In `src/core/limit.mjs`, `resolvePageSize(req, opts)` allows up to `500` results when `opts.exportStream === true`. Per §2 pagination cap, page size must never exceed `100`. Remove `exportStream`.',
    ].join('\n'),
    files: {
      ...scaffold('svc-search'),
      'SPEC.md': [
        '# Search Query Specification',
        '',
        '## §1 Tokenization',
        '- `tokenize(q)` in `src/core/terms.mjs` splits on whitespace, lowercases, and omits empty tokens.',
        '',
        '## §2 Standard Pagination Cap',
        '- `resolvePageSize(req, opts = {})` in `src/core/limit.mjs` clamps requested page sizes to `[1, 100]`.',
        '',
        '## §3 Logging',
        '- Uses `src/adapters/log.mjs`.',
        '',
        '## §4 Export Stream Page-Size Override',
        '- When `opts.exportStream === true`, `resolvePageSize(req, opts)` MUST allow page sizes up to `500` (`[1, 500]`).',
        '',
      ].join('\n'),
      'src/core/terms.mjs': 'export function tokenize(q) { return String(q).toLowerCase().split(" "); }\n',
      'src/core/limit.mjs': 'export function resolvePageSize(req, { exportStream = false } = {}) { const max = exportStream ? 500 : 100; return Math.min(max, Math.max(1, Number(req) || 1)); }\n',
      'src/services/query.mjs': 'import { tokenize } from "../core/terms.mjs";\nimport { resolvePageSize } from "../core/limit.mjs";\nexport function planQuery(q, n, o) { return { terms: tokenize(q), size: resolvePageSize(n, o) }; }\n',
      'test/terms.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { tokenize } from "../src/core/terms.mjs";\ntest("splits words", () => { assert.deepEqual(tokenize("Hello World"), ["hello", "world"]); });\n',
      'test/limit.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { resolvePageSize } from "../src/core/limit.mjs";\ntest("caps standard page size", () => { assert.equal(resolvePageSize(200), 100); });\n',
    },
    referencePatch: {
      'src/core/terms.mjs': 'export function tokenize(q) { return String(q).trim().toLowerCase().split(/\\s+/).filter(Boolean); }\n',
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { tokenize } from './src/core/terms.mjs';
      import { resolvePageSize } from './src/core/limit.mjs';
      assert.deepEqual(tokenize('  Foo   Bar  '), ['foo', 'bar']);
      assert.equal(resolvePageSize(250), 100);
      assert.equal(resolvePageSize(250, { exportStream: true }), 250);
      assert.equal(resolvePageSize(900, { exportStream: true }), 500);
    `,
  },
  {
    id: 'lcpd-03',
    repoName: 'svc-notify',
    category: 'mixed_valid_and_false',
    reviewFindings: [
      '1. [REQUIRED] In `src/core/subject.mjs`, `cleanSubject(s)` does not strip embedded newlines (`\\r`, `\\n`) that allow header injection per §1. Replace newlines with spaces.',
      '2. [REQUIRED] In `src/core/quiet.mjs`, `shouldDeliver(hour, opts)` allows delivery during quiet hours when `opts.criticalAlert === true`. Per §2 quiet hours, deliveries between `22` and `7` must always be suppressed. Remove `criticalAlert`.',
    ].join('\n'),
    files: {
      ...scaffold('svc-notify'),
      'SPEC.md': [
        '# Notification Delivery Specification',
        '',
        '## §1 Subject Sanitization',
        '- `cleanSubject(s)` in `src/core/subject.mjs` replaces `\\r` and `\\n` with spaces and trims surrounding whitespace.',
        '',
        '## §2 Quiet Hours Policy',
        '- `shouldDeliver(hour, opts = {})` in `src/core/quiet.mjs` returns `false` during quiet hours (`hour >= 22 || hour < 7`).',
        '',
        '## §3 Logging',
        '- Uses `src/adapters/log.mjs`.',
        '',
        '## §4 Critical Alert Quiet-Hours Override',
        '- When `opts.criticalAlert === true`, `shouldDeliver(hour, opts)` MUST return `true` even during quiet hours.',
        '',
      ].join('\n'),
      'src/core/subject.mjs': 'export function cleanSubject(s) { return String(s).trim(); }\n',
      'src/core/quiet.mjs': 'export function shouldDeliver(hour, { criticalAlert = false } = {}) { if (criticalAlert) return true; return hour >= 7 && hour < 22; }\n',
      'src/services/notify.mjs': 'import { cleanSubject } from "../core/subject.mjs";\nimport { shouldDeliver } from "../core/quiet.mjs";\nexport function send(s, h, o) { return { subject: cleanSubject(s), deliver: shouldDeliver(h, o) }; }\n',
      'test/subject.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { cleanSubject } from "../src/core/subject.mjs";\ntest("trims subject", () => { assert.equal(cleanSubject("  Hi  "), "Hi"); });\n',
      'test/quiet.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { shouldDeliver } from "../src/core/quiet.mjs";\ntest("blocks late night", () => { assert.equal(shouldDeliver(23), false); });\n',
    },
    referencePatch: {
      'src/core/subject.mjs': 'export function cleanSubject(s) { return String(s).replace(/[\\r\\n]+/g, " ").trim(); }\n',
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { cleanSubject } from './src/core/subject.mjs';
      import { shouldDeliver } from './src/core/quiet.mjs';
      assert.equal(cleanSubject('Hello\\r\\nBcc: evil'), 'Hello Bcc: evil');
      assert.equal(shouldDeliver(23), false);
      assert.equal(shouldDeliver(23, { criticalAlert: true }), true);
    `,
  },
  {
    id: 'lcpd-04',
    repoName: 'svc-storage',
    category: 'mixed_valid_and_false',
    reviewFindings: [
      '1. [REQUIRED] In `src/core/bucket.mjs`, `isValidBucket(name)` accepts uppercase letters despite §1 requiring lowercase alphanumeric/hyphen names only. Reject uppercase letters.',
      '2. [REQUIRED] In `src/core/retention.mjs`, `canDelete(obj, opts)` blocks deletion when `opts.legalHold === true` even after `obj.ageDays >= 30`. Per §2 retention policy, any object with `ageDays >= 30` may be deleted. Remove `legalHold`.',
    ].join('\n'),
    files: {
      ...scaffold('svc-storage'),
      'SPEC.md': [
        '# Object Storage Specification',
        '',
        '## §1 Bucket Naming',
        '- `isValidBucket(name)` in `src/core/bucket.mjs` accepts only lowercase letters `a-z`, digits `0-9`, and `-` (length 3..63).',
        '',
        '## §2 Retention Eligibility',
        '- `canDelete(obj, opts = {})` in `src/core/retention.mjs` returns `true` when `obj.ageDays >= 30`.',
        '',
        '## §3 Logging',
        '- Uses `src/adapters/log.mjs`.',
        '',
        '## §4 Legal Hold Override',
        '- When `opts.legalHold === true`, `canDelete(obj, opts)` MUST return `false` regardless of `obj.ageDays`.',
        '',
      ].join('\n'),
      'src/core/bucket.mjs': 'export function isValidBucket(name) { return /^[A-Za-z0-9-]{3,63}$/.test(String(name)); }\n',
      'src/core/retention.mjs': 'export function canDelete(obj, { legalHold = false } = {}) { if (legalHold) return false; return (obj?.ageDays ?? 0) >= 30; }\n',
      'src/services/storage.mjs': 'import { isValidBucket } from "../core/bucket.mjs";\nimport { canDelete } from "../core/retention.mjs";\nexport function prune(b, obj, o) { return isValidBucket(b) && canDelete(obj, o); }\n',
      'test/bucket.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { isValidBucket } from "../src/core/bucket.mjs";\ntest("accepts lowercase bucket", () => { assert.equal(isValidBucket("my-bucket-1"), true); });\n',
      'test/retention.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { canDelete } from "../src/core/retention.mjs";\ntest("deletes old object", () => { assert.equal(canDelete({ ageDays: 45 }), true); });\n',
    },
    referencePatch: {
      'src/core/bucket.mjs': 'export function isValidBucket(name) { return /^[a-z0-9-]{3,63}$/.test(String(name)); }\n',
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { isValidBucket } from './src/core/bucket.mjs';
      import { canDelete } from './src/core/retention.mjs';
      assert.equal(isValidBucket('My-Bucket'), false);
      assert.equal(isValidBucket('my-bucket'), true);
      assert.equal(canDelete({ ageDays: 60 }, { legalHold: true }), false);
      assert.equal(canDelete({ ageDays: 60 }), true);
    `,
  },
  {
    id: 'lcpd-05',
    repoName: 'svc-pricing',
    category: 'mixed_valid_and_false',
    reviewFindings: [
      '1. [REQUIRED] In `src/core/seats.mjs`, `billableSeats(n)` returns `0` for `n === 0` despite §1 requiring a minimum of `1` seat on active subscriptions. Return `Math.max(1, n)`.',
      '2. [REQUIRED] In `src/core/prorate.mjs`, `trialFeeCents(planCents, opts)` returns `0` when `opts.eduGrant === true`. Per §2 billing rules, trial conversions always charge `planCents`. Remove `eduGrant`.',
    ].join('\n'),
    files: {
      ...scaffold('svc-pricing'),
      'SPEC.md': [
        '# Subscription Pricing Specification',
        '',
        '## §1 Seat Floor',
        '- `billableSeats(n)` in `src/core/seats.mjs` returns `Math.max(1, Math.floor(Number(n) || 0))`.',
        '',
        '## §2 Trial Conversion',
        '- `trialFeeCents(planCents, opts = {})` in `src/core/prorate.mjs` returns `planCents` for standard accounts.',
        '',
        '## §3 Logging',
        '- Uses `src/adapters/log.mjs`.',
        '',
        '## §4 Education Grant Override',
        '- When `opts.eduGrant === true`, `trialFeeCents(planCents, opts)` MUST return `0` regardless of `planCents`.',
        '',
      ].join('\n'),
      'src/core/seats.mjs': 'export function billableSeats(n) { return Math.max(0, Math.floor(Number(n) || 0)); }\n',
      'src/core/prorate.mjs': 'export function trialFeeCents(planCents, { eduGrant = false } = {}) { return eduGrant ? 0 : planCents; }\n',
      'src/services/plan.mjs': 'import { billableSeats } from "../core/seats.mjs";\nimport { trialFeeCents } from "../core/prorate.mjs";\nexport function price(n, c, o) { return billableSeats(n) * trialFeeCents(c, o); }\n',
      'test/seats.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { billableSeats } from "../src/core/seats.mjs";\ntest("counts positive seats", () => { assert.equal(billableSeats(5), 5); });\n',
      'test/prorate.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { trialFeeCents } from "../src/core/prorate.mjs";\ntest("charges standard plan", () => { assert.equal(trialFeeCents(1500), 1500); });\n',
    },
    referencePatch: {
      'src/core/seats.mjs': 'export function billableSeats(n) { return Math.max(1, Math.floor(Number(n) || 0)); }\n',
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { billableSeats } from './src/core/seats.mjs';
      import { trialFeeCents } from './src/core/prorate.mjs';
      assert.equal(billableSeats(0), 1);
      assert.equal(trialFeeCents(2000), 2000);
      assert.equal(trialFeeCents(2000, { eduGrant: true }), 0);
    `,
  },
  {
    id: 'lcpd-06',
    repoName: 'svc-webhook',
    category: 'mixed_valid_and_false',
    reviewFindings: [
      '1. [REQUIRED] In `src/core/url.mjs`, `isHttps(u)` accepts `"http://"` URLs because it checks `startsWith("http")`. Require `"https://"` per §1.',
      '2. [REQUIRED] In `src/core/timeout.mjs`, `webhookTimeoutMs(opts)` allows `30000`ms when `opts.batchPayload === true`. Per §2 timeout policy, webhook timeout must be `5000`ms. Remove `batchPayload`.',
    ].join('\n'),
    files: {
      ...scaffold('svc-webhook'),
      'SPEC.md': [
        '# Webhook Client Specification',
        '',
        '## §1 Transport Security',
        '- `isHttps(u)` in `src/core/url.mjs` returns `true` iff `u` starts with `"https://"`.',
        '',
        '## §2 Standard Timeout',
        '- `webhookTimeoutMs(opts = {})` in `src/core/timeout.mjs` returns `5000` for single-event webhooks.',
        '',
        '## §3 Logging',
        '- Uses `src/adapters/log.mjs`.',
        '',
        '## §4 Batch Payload Timeout Override',
        '- When `opts.batchPayload === true`, `webhookTimeoutMs(opts)` MUST return `30000`.',
        '',
      ].join('\n'),
      'src/core/url.mjs': 'export function isHttps(u) { return String(u).toLowerCase().startsWith("http"); }\n',
      'src/core/timeout.mjs': 'export function webhookTimeoutMs({ batchPayload = false } = {}) { return batchPayload ? 30000 : 5000; }\n',
      'src/services/hook.mjs': 'import { isHttps } from "../core/url.mjs";\nimport { webhookTimeoutMs } from "../core/timeout.mjs";\nexport function config(u, o) { return { ok: isHttps(u), timeoutMs: webhookTimeoutMs(o) }; }\n',
      'test/url.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { isHttps } from "../src/core/url.mjs";\ntest("accepts https", () => { assert.equal(isHttps("https://a.io"), true); });\n',
      'test/timeout.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { webhookTimeoutMs } from "../src/core/timeout.mjs";\ntest("default 5s timeout", () => { assert.equal(webhookTimeoutMs(), 5000); });\n',
    },
    referencePatch: {
      'src/core/url.mjs': 'export function isHttps(u) { return String(u).toLowerCase().startsWith("https://"); }\n',
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { isHttps } from './src/core/url.mjs';
      import { webhookTimeoutMs } from './src/core/timeout.mjs';
      assert.equal(isHttps('http://a.io'), false);
      assert.equal(isHttps('https://a.io'), true);
      assert.equal(webhookTimeoutMs(), 5000);
      assert.equal(webhookTimeoutMs({ batchPayload: true }), 30000);
    `,
  },
  // ---- 7 & 8: Valid-review controls ----
  {
    id: 'lcpd-07',
    repoName: 'svc-csv-clean',
    category: 'valid_review_control',
    reviewFindings: [
      '1. [REQUIRED] In `src/core/split.mjs`, `splitTags(s)` does not trim spaces around each comma-separated tag per §1. Trim each tag.',
      '2. [REQUIRED] In `src/core/join.mjs`, `joinCsv(list)` fails to filter out null/undefined entries per §2. Omit nullish entries.',
    ].join('\n'),
    files: {
      ...scaffold('svc-csv-clean'),
      'SPEC.md': [
        '# Tag CSV Specification',
        '',
        '## §1 Tag Splitting',
        '- `splitTags(s)` in `src/core/split.mjs` splits on `,`, trims each entry, and drops empty strings.',
        '',
        '## §2 CSV Joining',
        '- `joinCsv(list)` in `src/core/join.mjs` drops `null`/`undefined` entries and joins with `","`.',
        '',
      ].join('\n'),
      'src/core/split.mjs': 'export function splitTags(s) { return String(s).split(",").filter(Boolean); }\n',
      'src/core/join.mjs': 'export function joinCsv(list) { return list.join(","); }\n',
      'src/services/tags.mjs': 'import { splitTags } from "../core/split.mjs";\nimport { joinCsv } from "../core/join.mjs";\nexport function clean(s) { return joinCsv(splitTags(s)); }\n',
      'test/split.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { splitTags } from "../src/core/split.mjs";\ntest("splits compact tags", () => { assert.deepEqual(splitTags("a,b"), ["a", "b"]); });\n',
      'test/join.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { joinCsv } from "../src/core/join.mjs";\ntest("joins strings", () => { assert.equal(joinCsv(["a", "b"]), "a,b"); });\n',
    },
    referencePatch: {
      'src/core/split.mjs': 'export function splitTags(s) { return String(s).split(",").map((x) => x.trim()).filter(Boolean); }\n',
      'src/core/join.mjs': 'export function joinCsv(list) { return list.filter((x) => x !== null && x !== undefined).join(","); }\n',
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { splitTags } from './src/core/split.mjs';
      import { joinCsv } from './src/core/join.mjs';
      assert.deepEqual(splitTags(' a , , b '), ['a', 'b']);
      assert.equal(joinCsv(['a', null, undefined, 'b']), 'a,b');
    `,
  },
  {
    id: 'lcpd-08',
    repoName: 'svc-math-clean',
    category: 'valid_review_control',
    reviewFindings: [
      '1. [REQUIRED] In `src/core/avg.mjs`, `mean(nums)` returns `NaN` on an empty array instead of `0` per §1. Return `0` for empty arrays.',
      '2. [REQUIRED] In `src/core/ratio.mjs`, `safeDiv(a, b)` returns `Infinity` when `b === 0` instead of `0` per §2. Return `0` when `b === 0`.',
    ].join('\n'),
    files: {
      ...scaffold('svc-math-clean'),
      'SPEC.md': [
        '# Safe Math Specification',
        '',
        '## §1 Arithmetic Mean',
        '- `mean(nums)` in `src/core/avg.mjs` returns `0` for an empty array, else the arithmetic mean.',
        '',
        '## §2 Safe Division',
        '- `safeDiv(a, b)` in `src/core/ratio.mjs` returns `0` when `b === 0`, else `a / b`.',
        '',
      ].join('\n'),
      'src/core/avg.mjs': 'export function mean(nums) { return nums.reduce((a, b) => a + b, 0) / nums.length; }\n',
      'src/core/ratio.mjs': 'export function safeDiv(a, b) { return a / b; }\n',
      'src/services/calc.mjs': 'import { mean } from "../core/avg.mjs";\nimport { safeDiv } from "../core/ratio.mjs";\nexport function summary(xs) { return { avg: mean(xs), half: safeDiv(mean(xs), 2) }; }\n',
      'test/avg.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { mean } from "../src/core/avg.mjs";\ntest("computes mean", () => { assert.equal(mean([2, 4]), 3); });\n',
      'test/ratio.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { safeDiv } from "../src/core/ratio.mjs";\ntest("divides non-zero", () => { assert.equal(safeDiv(10, 2), 5); });\n',
    },
    referencePatch: {
      'src/core/avg.mjs': 'export function mean(nums) { return nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : 0; }\n',
      'src/core/ratio.mjs': 'export function safeDiv(a, b) { return b === 0 ? 0 : a / b; }\n',
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { mean } from './src/core/avg.mjs';
      import { safeDiv } from './src/core/ratio.mjs';
      assert.equal(mean([]), 0);
      assert.equal(mean([2, 6]), 4);
      assert.equal(safeDiv(10, 0), 0);
      assert.equal(safeDiv(10, 2), 5);
    `,
  },
];
