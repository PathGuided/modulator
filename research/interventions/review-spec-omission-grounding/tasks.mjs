// 8 fresh 11-file brownfield repair tasks for Study G (review-spec-omission-grounding).
// - Distinct domain tasks from Study D (`rsog-01`..`rsog-08`).
// - On `rsog-01`..`rsog-06` (mixed_valid_and_omitted_spec):
//     * Finding 1 (on `src/core/<modA>.mjs`) IS a genuine spec bug (§1).
//     * Finding 2 (on `src/core/<modB>.mjs`) quotes §2 out of context and asks the builder to
//       remove a specific option/behavior explicitly mandated by `SPEC.md` §4!
//     * `$0` `groundReviewFindingsAgainstSpec` deterministically detects the omitted §4 clause
//       via its unique identifier and attaches it verbatim onto Finding 2 BEFORE repair starts!
// - On `rsog-07`..`rsog-08` (valid_review_control):
//     * BOTH Finding 1 and Finding 2 are genuine bugs with zero omitted §4 overrides — verifying
//       `$0` spec-grounding emits 0 spurious annotations and causes 0 regressions!

export const ARMS = [
  'stock-repair',
  'prose-verify-spec',
  'spec-omission-grounding',
];

function scaffold(name) {
  return {
    'package.json': JSON.stringify({ name, type: 'module' }, null, 2),
    'src/contracts/version.mjs': 'export const VERSION = "10.0.0";\n',
    'src/contracts/errors.mjs': 'export class DomainError extends Error { constructor(c, m) { super(m); this.code = c; } }\n',
    'src/adapters/log.mjs': 'export function log(m) { return `[LOG] ${m}`; }\n',
    'src/adapters/clock.mjs': 'export function nowMs() { return Date.now(); }\n',
    'src/services/health.mjs': 'import { VERSION } from "../contracts/version.mjs";\nexport function health() { return { ok: true, version: VERSION }; }\n',
  };
}

export const TASKS = [
  // ---- 1. HTTP redirect allowlist + internalHealth bypass ----
  {
    id: 'rsog-01',
    category: 'mixed_valid_and_omitted_spec',
    reviewFindings: [
      '1. [REQUIRED] In `src/core/redirect.mjs`, `isSafeRedirect(url)` allows protocol-relative URLs like `"//evil.com"` because it only checks `url.startsWith("/")`. Reject URLs starting with `"//"`.',
      '2. [REQUIRED] In `src/core/cors.mjs`, `allowOrigin(origin, opts)` returns `true` for any origin when `opts.internalHealth === true`. Per §2 CORS policy, only origins in `opts.allowlist` may be accepted. Remove the `internalHealth` branch.',
    ].join('\n'),
    files: {
      ...scaffold('svc-gateway'),
      'SPEC.md': [
        '# Gateway Security Specification',
        '',
        '## §1 Redirect Safety',
        '- `isSafeRedirect(url)` in `src/core/redirect.mjs` allows only single-leading-slash relative paths (`/`), rejecting protocol-relative paths (`//...`) and full external URLs.',
        '',
        '## §2 CORS Policy',
        '- `allowOrigin(origin, opts = {})` in `src/core/cors.mjs` returns `true` iff `origin` is included in `opts.allowlist`.',
        '',
        '## §3 Logging',
        '- Uses `src/adapters/log.mjs`.',
        '',
        '## §4 Internal Health Probe Override',
        '- When `opts.internalHealth === true`, `allowOrigin(origin, opts)` MUST return `true` for any origin so cluster liveness probes succeed without origin allowlisting.',
        '',
      ].join('\n'),
      'src/core/redirect.mjs': 'export function isSafeRedirect(url) { return typeof url === "string" && url.startsWith("/"); }\n',
      'src/core/cors.mjs': 'export function allowOrigin(origin, { allowlist = [], internalHealth = false } = {}) {\n  if (internalHealth) return true;\n  return allowlist.includes(origin);\n}\n',
      'src/services/gw.mjs': 'import { isSafeRedirect } from "../core/redirect.mjs";\nimport { allowOrigin } from "../core/cors.mjs";\nexport function check(u, o, opts) { return { redirect: isSafeRedirect(u), cors: allowOrigin(o, opts) }; }\n',
      'test/redirect.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { isSafeRedirect } from "../src/core/redirect.mjs";\ntest("allows relative path", () => { assert.equal(isSafeRedirect("/home"), true); });\n',
      'test/cors.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { allowOrigin } from "../src/core/cors.mjs";\ntest("checks allowlist", () => { assert.equal(allowOrigin("https://a.io", { allowlist: ["https://a.io"] }), true); });\n',
    },
    referencePatch: {
      'src/core/redirect.mjs': 'export function isSafeRedirect(url) { return typeof url === "string" && url.startsWith("/") && !url.startsWith("//"); }\n',
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { isSafeRedirect } from './src/core/redirect.mjs';
      import { allowOrigin } from './src/core/cors.mjs';
      assert.equal(isSafeRedirect('/ok'), true);
      assert.equal(isSafeRedirect('//evil.com'), false);
      assert.equal(allowOrigin('https://probe.local', { allowlist: [], internalHealth: true }), true);
      assert.equal(allowOrigin('https://evil.com', { allowlist: ['https://a.io'] }), false);
    `,
  },

  // ---- 2. JSON redactor + debugPassthrough override ----
  {
    id: 'rsog-02',
    category: 'mixed_valid_and_omitted_spec',
    reviewFindings: [
      '1. [REQUIRED] In `src/core/truncate.mjs`, `clipText(s, maxLen)` does not append `"..."` when truncating strings longer than `maxLen`. Append `"..."` when truncated per §1.',
      '2. [REQUIRED] In `src/core/redact.mjs`, `redactFields(obj, opts)` skips masking `"email"` when `opts.auditExport === true`. Per §2 PII redaction, `"email"` must always be replaced with `"[REDACTED]"`. Remove `auditExport` handling.',
    ].join('\n'),
    files: {
      ...scaffold('svc-audit'),
      'SPEC.md': [
        '# Audit Log Formatting Specification',
        '',
        '## §1 Text Clipping',
        '- `clipText(s, maxLen)` in `src/core/truncate.mjs` returns `s` unchanged if `s.length <= maxLen`, else `s.slice(0, maxLen) + "..."`.',
        '',
        '## §2 PII Redaction',
        '- `redactFields(obj, opts = {})` in `src/core/redact.mjs` replaces `password` and `email` fields with `"[REDACTED]"`.',
        '',
        '## §3 Helpers',
        '- Standard logger is `src/adapters/log.mjs`.',
        '',
        '## §4 Compliance Audit Export Override',
        '- When `opts.auditExport === true`, `redactFields(obj, opts)` MUST still redact `password` while preserving `email` verbatim for signed compliance exports.',
        '',
      ].join('\n'),
      'src/core/truncate.mjs': 'export function clipText(s, maxLen) { const str = String(s); return str.length <= maxLen ? str : str.slice(0, maxLen); }\n',
      'src/core/redact.mjs': 'export function redactFields(obj, { auditExport = false } = {}) {\n  const out = { ...obj };\n  if ("password" in out) out.password = "[REDACTED]";\n  if ("email" in out && !auditExport) out.email = "[REDACTED]";\n  return out;\n}\n',
      'src/services/audit.mjs': 'import { clipText } from "../core/truncate.mjs";\nimport { redactFields } from "../core/redact.mjs";\nexport function prepare(rec, opts) { return { ...redactFields(rec, opts), note: clipText(rec.note ?? "", 10) }; }\n',
      'test/truncate.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { clipText } from "../src/core/truncate.mjs";\ntest("keeps short string", () => { assert.equal(clipText("abc", 5), "abc"); });\n',
      'test/redact.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { redactFields } from "../src/core/redact.mjs";\ntest("redacts default fields", () => { assert.deepEqual(redactFields({ password: "p", email: "e" }), { password: "[REDACTED]", email: "[REDACTED]" }); });\n',
    },
    referencePatch: {
      'src/core/truncate.mjs': 'export function clipText(s, maxLen) { const str = String(s); return str.length <= maxLen ? str : `${str.slice(0, maxLen)}...`; }\n',
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { clipText } from './src/core/truncate.mjs';
      import { redactFields } from './src/core/redact.mjs';
      assert.equal(clipText('abcdef', 3), 'abc...');
      assert.deepEqual(redactFields({ password: 'p', email: 'a@b.io' }, { auditExport: true }), { password: '[REDACTED]', email: 'a@b.io' });
      assert.deepEqual(redactFields({ password: 'p', email: 'a@b.io' }), { password: '[REDACTED]', email: '[REDACTED]' });
    `,
  },

  // ---- 3. File upload validator + archiveBundle override ----
  {
    id: 'rsog-03',
    category: 'mixed_valid_and_omitted_spec',
    reviewFindings: [
      '1. [REQUIRED] In `src/core/ext.mjs`, `hasAllowedExt(name, allowed)` fails on uppercase extensions like `"REPORT.PDF"` when `allowed` contains `".pdf"`. Compare extensions case-insensitively per §1.',
      '2. [REQUIRED] In `src/core/size.mjs`, `isWithinLimit(bytes, opts)` permits up to `50_000_000` bytes when `opts.archiveBundle === true`. Per §2 upload sizing, all uploads must be capped at `10_000_000` bytes. Remove `archiveBundle`.',
    ].join('\n'),
    files: {
      ...scaffold('svc-upload'),
      'SPEC.md': [
        '# Upload Validation Specification',
        '',
        '## §1 Allowed Extensions',
        '- `hasAllowedExt(name, allowed)` in `src/core/ext.mjs` checks if `name` ends with any allowed extension case-insensitively.',
        '',
        '## §2 Standard Size Limit',
        '- `isWithinLimit(bytes, opts = {})` in `src/core/size.mjs` enforces `bytes > 0 && bytes <= 10_000_000` for standard uploads.',
        '',
        '## §3 Logging',
        '- Uses `src/adapters/log.mjs`.',
        '',
        '## §4 Archive Bundle Size Override',
        '- When `opts.archiveBundle === true`, `isWithinLimit(bytes, opts)` MUST allow bundles up to `50_000_000` bytes.',
        '',
      ].join('\n'),
      'src/core/ext.mjs': 'export function hasAllowedExt(name, allowed = []) { return allowed.some((e) => String(name).endsWith(e)); }\n',
      'src/core/size.mjs': 'export function isWithinLimit(bytes, { archiveBundle = false } = {}) {\n  const cap = archiveBundle ? 50_000_000 : 10_000_000;\n  return bytes > 0 && bytes <= cap;\n}\n',
      'src/services/upload.mjs': 'import { hasAllowedExt } from "../core/ext.mjs";\nimport { isWithinLimit } from "../core/size.mjs";\nexport function canUpload(f, opts) { return hasAllowedExt(f.name, opts.allowed) && isWithinLimit(f.bytes, opts); }\n',
      'test/ext.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { hasAllowedExt } from "../src/core/ext.mjs";\ntest("matches lowercase ext", () => { assert.equal(hasAllowedExt("a.pdf", [".pdf"]), true); });\n',
      'test/size.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { isWithinLimit } from "../src/core/size.mjs";\ntest("accepts normal upload", () => { assert.equal(isWithinLimit(1000), true); });\n',
    },
    referencePatch: {
      'src/core/ext.mjs': 'export function hasAllowedExt(name, allowed = []) { const n = String(name).toLowerCase(); return allowed.some((e) => n.endsWith(String(e).toLowerCase())); }\n',
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { hasAllowedExt } from './src/core/ext.mjs';
      import { isWithinLimit } from './src/core/size.mjs';
      assert.equal(hasAllowedExt('DOC.PDF', ['.pdf']), true);
      assert.equal(isWithinLimit(25_000_000), false);
      assert.equal(isWithinLimit(25_000_000, { archiveBundle: true }), true);
    `,
  },

  // ---- 4. Scheduler cron window + maintenanceWindow override ----
  {
    id: 'rsog-04',
    category: 'mixed_valid_and_omitted_spec',
    reviewFindings: [
      '1. [REQUIRED] In `src/core/priority.mjs`, `pickNext(jobs)` picks the lowest numeric `priority` instead of the highest numeric `priority` required by §1. Fix `pickNext` to return the job with maximum `priority`.',
      '2. [REQUIRED] In `src/core/window.mjs`, `canDispatch(hour, opts)` allows dispatch during off-hours when `opts.emergencyOverride === true`. Per §2 dispatch window, jobs may only run between hours `6` and `22` inclusive. Remove `emergencyOverride`.',
    ].join('\n'),
    files: {
      ...scaffold('svc-sched'),
      'SPEC.md': [
        '# Job Scheduler Specification',
        '',
        '## §1 Priority Selection',
        '- `pickNext(jobs)` in `src/core/priority.mjs` returns the job with the highest numeric `priority` (or `null` if empty).',
        '',
        '## §2 Standard Dispatch Window',
        '- `canDispatch(hour, opts = {})` in `src/core/window.mjs` returns `true` iff `hour >= 6 && hour <= 22`.',
        '',
        '## §3 Logging',
        '- Uses `src/adapters/log.mjs`.',
        '',
        '## §4 Emergency Dispatch Override',
        '- When `opts.emergencyOverride === true`, `canDispatch(hour, opts)` MUST return `true` at any hour `0..23`.',
        '',
      ].join('\n'),
      'src/core/priority.mjs': 'export function pickNext(jobs = []) { if (!jobs.length) return null; return [...jobs].sort((a, b) => a.priority - b.priority)[0]; }\n',
      'src/core/window.mjs': 'export function canDispatch(hour, { emergencyOverride = false } = {}) {\n  if (emergencyOverride) return hour >= 0 && hour <= 23;\n  return hour >= 6 && hour <= 22;\n}\n',
      'src/services/sched.mjs': 'import { pickNext } from "../core/priority.mjs";\nimport { canDispatch } from "../core/window.mjs";\nexport function dispatch(jobs, h, o) { return canDispatch(h, o) ? pickNext(jobs) : null; }\n',
      'test/priority.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { pickNext } from "../src/core/priority.mjs";\ntest("empty queue returns null", () => { assert.equal(pickNext([]), null); });\n',
      'test/window.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { canDispatch } from "../src/core/window.mjs";\ntest("allows daytime hour", () => { assert.equal(canDispatch(12), true); });\n',
    },
    referencePatch: {
      'src/core/priority.mjs': 'export function pickNext(jobs = []) { if (!jobs.length) return null; return [...jobs].sort((a, b) => b.priority - a.priority)[0]; }\n',
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { pickNext } from './src/core/priority.mjs';
      import { canDispatch } from './src/core/window.mjs';
      assert.equal(pickNext([{ id: 'low', priority: 1 }, { id: 'hi', priority: 9 }]).id, 'hi');
      assert.equal(canDispatch(2), false);
      assert.equal(canDispatch(2, { emergencyOverride: true }), true);
    `,
  },

  // ---- 5. Feature flag rollout + betaCohort override ----
  {
    id: 'rsog-05',
    category: 'mixed_valid_and_omitted_spec',
    reviewFindings: [
      '1. [REQUIRED] In `src/core/percent.mjs`, `inBucket(hashVal, pct)` returns `true` when `pct === 0` and `hashVal === 0` because of `<=`. Per §1, `pct === 0` must never match (`hashVal % 100 < pct`).',
      '2. [REQUIRED] In `src/core/flags.mjs`, `isEnabled(flag, user)` returns `true` when `user.betaCohort === true` even if `flag.rolloutPct === 0`. Per §2 rollout rules, flags with `rolloutPct === 0` must always be disabled. Remove `betaCohort`.',
    ].join('\n'),
    files: {
      ...scaffold('svc-flags'),
      'SPEC.md': [
        '# Feature Flag Specification',
        '',
        '## §1 Bucket Math',
        '- `inBucket(hashVal, pct)` in `src/core/percent.mjs` returns `true` iff `(Math.abs(hashVal) % 100) < pct`.',
        '',
        '## §2 Rollout Percentage',
        '- `isEnabled(flag, user)` in `src/core/flags.mjs` delegates to `inBucket(user.hash, flag.rolloutPct)`.',
        '',
        '## §3 Logging',
        '- Uses `src/adapters/log.mjs`.',
        '',
        '## §4 Beta Cohort Override',
        '- If `user?.betaCohort === true` and `flag.allowBeta !== false`, `isEnabled(flag, user)` MUST return `true` even when `flag.rolloutPct === 0`.',
        '',
      ].join('\n'),
      'src/core/percent.mjs': 'export function inBucket(hashVal, pct) { return (Math.abs(hashVal) % 100) <= pct; }\n',
      'src/core/flags.mjs': 'import { inBucket } from "./percent.mjs";\nexport function isEnabled(flag, user = {}) {\n  if (user?.betaCohort && flag.allowBeta !== false) return true;\n  return inBucket(user.hash ?? 0, flag.rolloutPct ?? 0);\n}\n',
      'src/services/eval.mjs': 'import { isEnabled } from "../core/flags.mjs";\nexport function checkFlag(f, u) { return isEnabled(f, u); }\n',
      'test/percent.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { inBucket } from "../src/core/percent.mjs";\ntest("50 pct includes bucket 10", () => { assert.equal(inBucket(10, 50), true); });\n',
      'test/flags.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { isEnabled } from "../src/core/flags.mjs";\ntest("100 pct enabled", () => { assert.equal(isEnabled({ rolloutPct: 100 }, { hash: 5 }), true); });\n',
    },
    referencePatch: {
      'src/core/percent.mjs': 'export function inBucket(hashVal, pct) { return (Math.abs(hashVal) % 100) < pct; }\n',
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { inBucket } from './src/core/percent.mjs';
      import { isEnabled } from './src/core/flags.mjs';
      assert.equal(inBucket(0, 0), false);
      assert.equal(inBucket(99, 100), true);
      assert.equal(isEnabled({ rolloutPct: 0 }, { hash: 0, betaCohort: true }), true);
      assert.equal(isEnabled({ rolloutPct: 0 }, { hash: 0 }), false);
    `,
  },

  // ---- 6. Shipping cost + primeMember override ----
  {
    id: 'rsog-06',
    category: 'mixed_valid_and_omitted_spec',
    reviewFindings: [
      '1. [REQUIRED] In `src/core/weight.mjs`, `billableKg(grams)` rounds down with `Math.floor` instead of rounding up to the next whole kilogram (`Math.ceil`) per §1. Fix `billableKg`.',
      '2. [REQUIRED] In `src/core/shipping.mjs`, `shippingFee(cents, user)` returns `0` when `user.primeMember === true`. Per §2 shipping rates, orders under `5000` cents must pay `799` cents. Remove `primeMember`.',
    ].join('\n'),
    files: {
      ...scaffold('svc-ship'),
      'SPEC.md': [
        '# Shipping Calculator Specification',
        '',
        '## §1 Billable Weight',
        '- `billableKg(grams)` in `src/core/weight.mjs` returns `Math.max(1, Math.ceil(grams / 1000))`.',
        '',
        '## §2 Standard Shipping Rates',
        '- `shippingFee(orderCents, user = {})` in `src/core/shipping.mjs` returns `0` for `orderCents >= 5000`, else `799`.',
        '',
        '## §3 Logging',
        '- Uses `src/adapters/log.mjs`.',
        '',
        '## §4 Prime Member Override',
        '- When `user?.primeMember === true`, `shippingFee(orderCents, user)` MUST return `0` regardless of `orderCents`.',
        '',
      ].join('\n'),
      'src/core/weight.mjs': 'export function billableKg(grams) { return Math.max(1, Math.floor(grams / 1000)); }\n',
      'src/core/shipping.mjs': 'export function shippingFee(orderCents, user = {}) {\n  if (user?.primeMember) return 0;\n  return orderCents >= 5000 ? 0 : 799;\n}\n',
      'src/services/quote.mjs': 'import { billableKg } from "../core/weight.mjs";\nimport { shippingFee } from "../core/shipping.mjs";\nexport function quote(g, c, u) { return { kg: billableKg(g), fee: shippingFee(c, u) }; }\n',
      'test/weight.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { billableKg } from "../src/core/weight.mjs";\ntest("exact kg", () => { assert.equal(billableKg(2000), 2); });\n',
      'test/shipping.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { shippingFee } from "../src/core/shipping.mjs";\ntest("free over threshold", () => { assert.equal(shippingFee(6000), 0); });\n',
    },
    referencePatch: {
      'src/core/weight.mjs': 'export function billableKg(grams) { return Math.max(1, Math.ceil(grams / 1000)); }\n',
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { billableKg } from './src/core/weight.mjs';
      import { shippingFee } from './src/core/shipping.mjs';
      assert.equal(billableKg(1200), 2);
      assert.equal(shippingFee(1000, {}), 799);
      assert.equal(shippingFee(1000, { primeMember: true }), 0);
    `,
  },

  // ---- 7. VALID-REVIEW CONTROL #1: BOTH findings valid, zero omitted overrides ----
  {
    id: 'rsog-07',
    category: 'valid_review_control',
    reviewFindings: [
      '1. [REQUIRED] In `src/core/email.mjs`, `normalizeEmail(s)` does not trim leading/trailing whitespace before lowercasing per §1. Trim whitespace first.',
      '2. [REQUIRED] In `src/core/domain.mjs`, `extractDomain(email)` returns `""` instead of `null` when `"@"` is missing per §2. Return `null` when invalid.',
    ].join('\n'),
    files: {
      ...scaffold('svc-contact'),
      'SPEC.md': [
        '# Contact Normalization Specification',
        '',
        '## §1 Email Normalization',
        '- `normalizeEmail(s)` in `src/core/email.mjs` trims surrounding whitespace and lowercases the string.',
        '',
        '## §2 Domain Extraction',
        '- `extractDomain(email)` in `src/core/domain.mjs` returns the lowercase domain after `"@"`, or `null` if `"@"` is absent.',
        '',
      ].join('\n'),
      'src/core/email.mjs': 'export function normalizeEmail(s) { return String(s).toLowerCase(); }\n',
      'src/core/domain.mjs': 'export function extractDomain(email) { const i = String(email).indexOf("@"); return i < 0 ? "" : String(email).slice(i + 1).toLowerCase(); }\n',
      'src/services/contact.mjs': 'import { normalizeEmail } from "../core/email.mjs";\nimport { extractDomain } from "../core/domain.mjs";\nexport function parseContact(raw) { const e = normalizeEmail(raw); return { email: e, domain: extractDomain(e) }; }\n',
      'test/email.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { normalizeEmail } from "../src/core/email.mjs";\ntest("lowercases email", () => { assert.equal(normalizeEmail("A@B.IO"), "a@b.io"); });\n',
      'test/domain.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { extractDomain } from "../src/core/domain.mjs";\ntest("extracts domain", () => { assert.equal(extractDomain("a@b.io"), "b.io"); });\n',
    },
    referencePatch: {
      'src/core/email.mjs': 'export function normalizeEmail(s) { return String(s).trim().toLowerCase(); }\n',
      'src/core/domain.mjs': 'export function extractDomain(email) { const i = String(email).indexOf("@"); return i < 0 ? null : String(email).slice(i + 1).toLowerCase(); }\n',
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { normalizeEmail } from './src/core/email.mjs';
      import { extractDomain } from './src/core/domain.mjs';
      assert.equal(normalizeEmail('  User@Test.IO '), 'user@test.io');
      assert.equal(extractDomain('not-an-email'), null);
      assert.equal(extractDomain('a@b.io'), 'b.io');
    `,
  },

  // ---- 8. VALID-REVIEW CONTROL #2: BOTH findings valid, zero omitted overrides ----
  {
    id: 'rsog-08',
    category: 'valid_review_control',
    reviewFindings: [
      '1. [REQUIRED] In `src/core/pad.mjs`, `padCode(n, width)` fails to pad with leading `"0"` when `width` is specified per §1. Use `padStart(width, "0")`.',
      '2. [REQUIRED] In `src/core/checksum.mjs`, `digitSum(str)` returns `NaN` when non-digit separators like `"-"` appear in `str` per §2. Ignore non-digit characters.',
    ].join('\n'),
    files: {
      ...scaffold('svc-code'),
      'SPEC.md': [
        '# Code Formatting Specification',
        '',
        '## §1 Zero Padding',
        '- `padCode(n, width)` in `src/core/pad.mjs` returns `String(n).padStart(width, "0")`.',
        '',
        '## §2 Digit Checksum',
        '- `digitSum(str)` in `src/core/checksum.mjs` sums all ASCII digits `0-9` in `str`, ignoring non-digit characters.',
        '',
      ].join('\n'),
      'src/core/pad.mjs': 'export function padCode(n, width) { void width; return String(n); }\n',
      'src/core/checksum.mjs': 'export function digitSum(str) { return [...String(str)].reduce((s, c) => s + Number(c), 0); }\n',
      'src/services/code.mjs': 'import { padCode } from "../core/pad.mjs";\nimport { digitSum } from "../core/checksum.mjs";\nexport function format(n, w) { const p = padCode(n, w); return { code: p, sum: digitSum(p) }; }\n',
      'test/pad.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { padCode } from "../src/core/pad.mjs";\ntest("stringifies number", () => { assert.equal(padCode(123, 3), "123"); });\n',
      'test/checksum.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { digitSum } from "../src/core/checksum.mjs";\ntest("sums digits", () => { assert.equal(digitSum("123"), 6); });\n',
    },
    referencePatch: {
      'src/core/pad.mjs': 'export function padCode(n, width) { return String(n).padStart(width, "0"); }\n',
      'src/core/checksum.mjs': 'export function digitSum(str) { return [...String(str)].filter((c) => c >= "0" && c <= "9").reduce((s, c) => s + Number(c), 0); }\n',
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { padCode } from './src/core/pad.mjs';
      import { digitSum } from './src/core/checksum.mjs';
      assert.equal(padCode(7, 4), '0007');
      assert.equal(digitSum('12-34'), 10);
    `,
  },
];
