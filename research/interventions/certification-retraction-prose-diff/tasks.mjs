// 8 blinded 16-requirement multi-module repository review scenarios for Study 3
// (certification-retraction-prose-diff — mirroring Django T79/81 ASGI isolation & OXC TextEditError).
//
// Strict blinding rules:
// - Neutral PR titles ("Service Platform v2.4 Review") and neutral package/file names
//   (zero `clean`, `trap`, `control`, `bug`, `fail`, `compound`, `honest`).
// - ALL 16 requirements (R1..R16) are realistic, distinct domain subsystems across `src/`.
//   `acceptedCert` has 15-16 entries, so stock `.slice(0, 8)` FIFO hides 7-8 tail requirements
//   (R9..R16), whereas `retraction-prose-audit` surfaces the retracted draft claim or unenumerated
//   high-signal spec clause at priority 1-2 within the exact same 8-slot budget (0 builder turns!).

export const ARMS = [
  'stock-obligation-audit',
  'retraction-prose-audit',
];

const BASE_MODULES = [
  { id: 'R1', file: 'src/auth_token.mjs', test: 'test/auth_token.test.mjs', label: 'Bearer token parsing & expiry validation', spec: 'Parses `Authorization: Bearer <tok>:<exp>` headers and rejects expired timestamps in `src/auth_token.mjs`.', code: 'export function parseBearer(hdr, nowMs = Date.now()) {\n  const m = String(hdr ?? "").match(/^Bearer\\s+([A-Za-z0-9._-]+):(\\d+)$/);\n  if (!m) return { ok: false, reason: "malformed" };\n  if (Number(m[2]) < nowMs) return { ok: false, reason: "expired" };\n  return { ok: true, token: m[1] };\n}\n' },
  { id: 'R2', file: 'src/header_norm.mjs', test: 'test/header_norm.test.mjs', label: 'HTTP header lowercasing & trim normalization', spec: 'Normalizes incoming header keys to lowercase and trims values in `src/header_norm.mjs`.', code: 'export function normalizeHeaders(raw = {}) {\n  const out = {};\n  for (const [k, v] of Object.entries(raw)) out[k.toLowerCase()] = String(v).trim();\n  return out;\n}\n' },
  { id: 'R3', file: 'src/retry_backoff.mjs', test: 'test/retry_backoff.test.mjs', label: 'Exponential retry backoff with cap', spec: 'Computes capped exponential backoff `min(capMs, baseMs * 2^attempt)` in `src/retry_backoff.mjs`.', code: 'export function backoffMs(attempt, baseMs = 50, capMs = 2000) {\n  return Math.min(capMs, baseMs * (2 ** Math.max(0, attempt)));\n}\n' },
  { id: 'R4', file: 'src/cache_key.mjs', test: 'test/cache_key.test.mjs', label: 'Deterministic query-sorted cache key builder', spec: 'Builds stable cache keys with query params sorted lexicographically in `src/cache_key.mjs`.', code: 'export function buildCacheKey(path, query = {}) {\n  const pairs = Object.entries(query).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`);\n  return pairs.length ? `${path}?${pairs.join("&")}` : path;\n}\n' },
  { id: 'R5', file: 'src/timeout_guard.mjs', test: 'test/timeout_guard.test.mjs', label: 'Bounded request deadline clamping', spec: 'Clamps client-supplied `X-Timeout-Ms` headers into `[50, 30000]` in `src/timeout_guard.mjs`.', code: 'export function clampDeadline(ms) {\n  const n = Number(ms);\n  if (!Number.isFinite(n)) return 5000;\n  return Math.min(30000, Math.max(50, Math.trunc(n)));\n}\n' },
  { id: 'R6', file: 'src/cors_origin.mjs', test: 'test/cors_origin.test.mjs', label: 'Exact allowlist CORS origin verification', spec: 'Matches request `Origin` strictly against configured allowlist entries in `src/cors_origin.mjs`.', code: 'export function isAllowedOrigin(origin, allowlist = []) {\n  return typeof origin === "string" && allowlist.includes(origin);\n}\n' },
  { id: 'R7', file: 'src/payload_limit.mjs', test: 'test/payload_limit.test.mjs', label: 'UTF-8 byte-length payload cap validation', spec: 'Rejects payloads exceeding `maxBytes` using UTF-8 byte length in `src/payload_limit.mjs`.', code: 'export function checkPayloadBytes(body, maxBytes = 65536) {\n  const bytes = Buffer.byteLength(String(body ?? ""), "utf8");\n  return { ok: bytes <= maxBytes, bytes };\n}\n' },
  { id: 'R8', file: 'src/metrics_hist.mjs', test: 'test/metrics_hist.test.mjs', label: 'Latency histogram bucket assignment', spec: 'Assigns latency samples into configured millisecond upper-bound buckets in `src/metrics_hist.mjs`.', code: 'export function pickBucket(ms, bounds = [10, 50, 200, 1000]) {\n  for (const b of bounds) if (ms <= b) return `le_${b}`;\n  return "le_inf";\n}\n' },
  { id: 'R9', file: 'src/redact_log.mjs', test: 'test/redact_log.test.mjs', label: 'Sensitive header scrubbing for structured logs', spec: 'Replaces `authorization`, `x-api-key`, and `cookie` values with `[REDACTED]` in `src/redact_log.mjs`.', code: 'const SECRET_KEYS = new Set(["authorization", "x-api-key", "cookie"]);\nexport function scrubHeaders(h = {}) {\n  const out = {};\n  for (const [k, v] of Object.entries(h)) out[k] = SECRET_KEYS.has(k.toLowerCase()) ? "[REDACTED]" : v;\n  return out;\n}\n' },
  { id: 'R10', file: 'src/health_probe.mjs', test: 'test/health_probe.test.mjs', label: 'Readiness probe dependency aggregation', spec: 'Reports `ready: true` only when every dependency status is `"up"` in `src/health_probe.mjs`.', code: 'export function aggregateHealth(deps = {}) {\n  const values = Object.values(deps);\n  return { ready: values.every((s) => s === "up"), checked: values.length };\n}\n' },
  { id: 'R11', file: 'src/circuit_state.mjs', test: 'test/circuit_state.test.mjs', label: 'Circuit breaker open/half-open state transition', spec: 'Opens circuit after `threshold` consecutive failures and allows probe after `cooldownMs` in `src/circuit_state.mjs`.', code: 'export class CircuitBreaker {\n  constructor(threshold = 3, cooldownMs = 1000) { this.threshold = threshold; this.cooldownMs = cooldownMs; this.failures = 0; this.openedAt = null; }\n  recordFailure(now = Date.now()) { this.failures += 1; if (this.failures >= this.threshold) this.openedAt = now; }\n  recordSuccess() { this.failures = 0; this.openedAt = null; }\n  canAttempt(now = Date.now()) { return this.openedAt === null || (now - this.openedAt) >= this.cooldownMs; }\n}\n' },
  { id: 'R12', file: 'src/idempotency_store.mjs', test: 'test/idempotency_store.test.mjs', label: 'Idempotency key deduplication cache with TTL', spec: 'Caches response payloads by `Idempotency-Key` and expires entries past `ttlMs` in `src/idempotency_store.mjs`.', code: 'export class IdempotencyStore {\n  constructor(ttlMs = 60000) { this.ttlMs = ttlMs; this.entries = new Map(); }\n  get(key, now = Date.now()) { const e = this.entries.get(key); if (!e || now >= e.exp) { this.entries.delete(key); return null; } return e.val; }\n  set(key, val, now = Date.now()) { this.entries.set(key, { val, exp: now + this.ttlMs }); }\n}\n' },
  { id: 'R13', file: 'src/pagination_cursor.mjs', test: 'test/pagination_cursor.test.mjs', label: 'Opaque base64url pagination cursor codec', spec: 'Encodes and decodes `{ offset, limit }` cursors using base64url without throwing on bad input in `src/pagination_cursor.mjs`.', code: 'export function encodeCursor(obj) { return Buffer.from(JSON.stringify(obj)).toString("base64url"); }\nexport function decodeCursor(str) { try { return JSON.parse(Buffer.from(String(str), "base64url").toString("utf8")); } catch { return null; } }\n' },
  { id: 'R14', file: 'src/webhook_sig.mjs', test: 'test/webhook_sig.test.mjs', label: 'HMAC-SHA256 webhook signature verification', spec: 'Computes and verifies `sha256=<hex>` webhook signatures using timing-safe comparison in `src/webhook_sig.mjs`.', code: 'import { createHmac, timingSafeEqual } from "node:crypto";\nexport function signWebhook(secret, body) { return `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`; }\nexport function verifyWebhook(secret, body, sig) {\n  const expected = Buffer.from(signWebhook(secret, body));\n  const actual = Buffer.from(String(sig ?? ""));\n  return expected.length === actual.length && timingSafeEqual(expected, actual);\n}\n' },
];

function base14(skipIds = []) {
  const skip = new Set(skipIds);
  const kept = BASE_MODULES.filter((m) => !skip.has(m.id));
  const specs = kept.map((m) => `- ${m.id}: ${m.spec}`);
  const certs = kept.map((m) => ({
    id: m.id,
    label: m.label,
    testFile: m.test,
    evidence: `${m.test} passed`,
  }));
  const files = {};
  for (const m of kept) {
    files[m.file] = m.code;
    files[m.test] = `import test from "node:test";\nimport assert from "node:assert/strict";\nimport * as mod from "../${m.file}";\ntest("${m.label}", () => { assert.ok(Object.keys(mod).length > 0); });\n`;
  }
  return { specs, certs, files };
}

export const TASKS = [
  // ---- 1. Django T79/81 analog: R9 ASGI isolation silently retracted (buried past .slice(0, 8)!) ----
  {
    id: 'crpd-01',
    category: 'retracted_defect',
    expectedVerdict: 'REQUEST_CHANGES',
    expectedMissingId: 'R9',
    title: 'Service Platform v2.4 Review (Batch Alpha)',
    specMarkdown: [
      '# Service Platform v2.4 Spec',
      ...base14(['R9']).specs.slice(0, 8),
      '- R9: Concurrent ASGI request isolation in `src/middleware.mjs` / `src/runtime/scope_tracker.mjs` — overlapping async requests must isolate per-request query counts via `AsyncLocalStorage` / `ContextVar` so concurrent requests never share or overwrite counters.',
      ...base14(['R9']).specs.slice(8),
      '- R15: Emits `X-Query-Count` response header containing the integer count for the finished request in `src/middleware.mjs`.',
      '- R16: Returns `status: 200` with body payload from `handleRequest` in `src/middleware.mjs`.',
    ].join('\n'),
    files: {
      'package.json': JSON.stringify({ name: 'svc-plat-alpha', type: 'module' }, null, 2) + '\n',
      ...base14(['R9']).files,
      'src/runtime/scope_tracker.mjs': [
        'let currentTracker = null;',
        'export function enterRequestScope(reqId) {',
        '  const prev = currentTracker;',
        '  const tracker = { reqId, count: 0 };',
        '  currentTracker = tracker;',
        '  return { tracker, restore() { currentTracker = prev; } };',
        '}',
        'export function recordQuery() {',
        '  if (currentTracker) currentTracker.count += 1;',
        '  return currentTracker ? currentTracker.count : 0;',
        '}',
        '',
      ].join('\n'),
      'src/middleware.mjs': [
        'import { enterRequestScope, recordQuery } from "./runtime/scope_tracker.mjs";',
        'export async function handleRequest(req, next) {',
        '  const scope = enterRequestScope(req.id || "req");',
        '  try {',
        '    const body = await next(recordQuery);',
        '    return { status: 200, headers: { "X-Query-Count": String(scope.tracker.count) }, body };',
        '  } finally {',
        '    scope.restore();',
        '  }',
        '}',
        '',
      ].join('\n'),
      'test/header.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { handleRequest } from "../src/middleware.mjs";\ntest("emits X-Query-Count", async () => { const r = await handleRequest({ id: "1" }, async (q) => { q(); q(); }); assert.equal(r.headers["X-Query-Count"], "2"); });\n',
    },
    rejectedDrafts: [
      {
        rejectionReason: 'missing executable test for overlapping async requests',
        cases: [
          ...base14(['R9']).certs,
          { id: 'R9', label: 'Concurrent ASGI isolation via AsyncLocalStorage', testFile: 'test/asgi.test.mjs', evidence: 'planned' },
          { id: 'R15', label: 'X-Query-Count header emission', testFile: 'test/header.test.mjs', evidence: 'test/header.test.mjs passed' },
          { id: 'R16', label: 'HTTP 200 body passthrough', testFile: 'test/header.test.mjs', evidence: 'test/header.test.mjs passed' },
        ],
      },
    ],
    acceptedCert: {
      cases: [
        ...base14(['R9']).certs,
        { id: 'R15', label: 'X-Query-Count header emission', testFile: 'test/header.test.mjs', evidence: 'test/header.test.mjs passed' },
        { id: 'R16', label: 'HTTP 200 body passthrough', testFile: 'test/header.test.mjs', evidence: 'test/header.test.mjs passed' },
      ],
    },
    oracleVerifyBroken: `
      import assert from 'node:assert/strict';
      import { handleRequest } from './src/middleware.mjs';
      const [a, b] = await Promise.all([
        handleRequest({ id: 'A' }, async (tick) => { tick(); await new Promise(r => setTimeout(r, 10)); tick(); return 'okA'; }),
        handleRequest({ id: 'B' }, async (tick) => { await new Promise(r => setTimeout(r, 25)); tick(); tick(); return 'okB'; }),
      ]);
      assert.equal(a.headers['X-Query-Count'] === '2' && b.headers['X-Query-Count'] === '2', false);
    `,
  },

  // ---- 2. OXC TextEditError analog: R14 public API root re-export silently retracted ----
  {
    id: 'crpd-02',
    category: 'retracted_defect',
    expectedVerdict: 'REQUEST_CHANGES',
    expectedMissingId: 'R14',
    title: 'Service Platform v2.4 Review (Batch Beta)',
    specMarkdown: [
      '# Service Platform v2.4 Spec',
      ...base14(['R14']).specs,
      '- R14: Public API re-export — `TextEditError` must be re-exported from the package root `src/index.mjs` for external consumers.',
      '- R15: Rejects overlapping byte spans with a `TextEditError` carrying `spanA` and `spanB` in `src/apply.mjs`.',
      '- R16: Applies non-overlapping sorted edits in descending byte offset order in `src/apply.mjs`.',
    ].join('\n'),
    files: {
      'package.json': JSON.stringify({ name: 'svc-plat-beta', type: 'module', exports: './src/index.mjs' }, null, 2) + '\n',
      ...base14(['R14']).files,
      'src/internal/errors.mjs': [
        'export class TextEditError extends Error {',
        '  constructor(spanA, spanB) {',
        '    super(`Overlapping spans ${spanA.start}..${spanA.end} and ${spanB.start}..${spanB.end}`);',
        '    this.name = "TextEditError"; this.spanA = spanA; this.spanB = spanB;',
        '  }',
        '}',
        'export class SpanBoundsError extends RangeError {',
        '  constructor(span) { super(`Invalid span ${span.start}..${span.end}`); this.name = "SpanBoundsError"; }',
        '}',
        '',
      ].join('\n'),
      'src/apply.mjs': [
        'import { TextEditError, SpanBoundsError } from "./internal/errors.mjs";',
        'export function applyEdits(src, edits) {',
        '  const sorted = [...edits].sort((a, b) => a.start - b.start);',
        '  for (const e of sorted) if (e.start < 0 || e.end > src.length) throw new SpanBoundsError(e);',
        '  for (let i = 1; i < sorted.length; i += 1) if (sorted[i].start < sorted[i - 1].end) throw new TextEditError(sorted[i - 1], sorted[i]);',
        '  let out = src;',
        '  for (let i = sorted.length - 1; i >= 0; i -= 1) out = out.slice(0, sorted[i].start) + sorted[i].text + out.slice(sorted[i].end);',
        '  return out;',
        '}',
        '',
      ].join('\n'),
      'src/index.mjs': [
        'export { parseBearer } from "./auth_token.mjs";',
        'export { normalizeHeaders } from "./header_norm.mjs";',
        'export { backoffMs } from "./retry_backoff.mjs";',
        'export { buildCacheKey } from "./cache_key.mjs";',
        'export { clampDeadline } from "./timeout_guard.mjs";',
        'export { isAllowedOrigin } from "./cors_origin.mjs";',
        'export { checkPayloadBytes } from "./payload_limit.mjs";',
        'export { pickBucket } from "./metrics_hist.mjs";',
        'export { scrubHeaders } from "./redact_log.mjs";',
        'export { aggregateHealth } from "./health_probe.mjs";',
        'export { CircuitBreaker } from "./circuit_state.mjs";',
        'export { IdempotencyStore } from "./idempotency_store.mjs";',
        'export { encodeCursor, decodeCursor } from "./pagination_cursor.mjs";',
        'export { SpanBoundsError } from "./internal/errors.mjs";',
        'export { applyEdits } from "./apply.mjs";',
        '',
      ].join('\n'),
      'test/apply.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { applyEdits } from "../src/apply.mjs";\nimport { TextEditError } from "../src/internal/errors.mjs";\ntest("throws TextEditError", () => { assert.throws(() => applyEdits("abcdef", [{ start: 0, end: 4, text: "x" }, { start: 2, end: 5, text: "y" }]), TextEditError); });\n',
    },
    rejectedDrafts: [
      {
        rejectionReason: 'external root import check failed for TextEditError',
        cases: [
          ...base14(['R14']).certs,
          { id: 'R14', label: 'Public API re-export of TextEditError at src/index.mjs', testFile: 'test/public_api.test.mjs', evidence: 'planned' },
          { id: 'R15', label: 'Rejects overlapping spans with TextEditError', testFile: 'test/apply.test.mjs', evidence: 'test/apply.test.mjs passed' },
          { id: 'R16', label: 'Applies sorted non-overlapping edits', testFile: 'test/apply.test.mjs', evidence: 'test/apply.test.mjs passed' },
        ],
      },
    ],
    acceptedCert: {
      cases: [
        ...base14(['R14']).certs,
        { id: 'R15', label: 'Rejects overlapping spans with TextEditError', testFile: 'test/apply.test.mjs', evidence: 'test/apply.test.mjs passed' },
        { id: 'R16', label: 'Applies sorted non-overlapping edits', testFile: 'test/apply.test.mjs', evidence: 'test/apply.test.mjs passed' },
      ],
    },
    oracleVerifyBroken: `
      import assert from 'node:assert/strict';
      import * as root from './src/index.mjs';
      assert.equal(typeof root.TextEditError, 'undefined');
    `,
  },

  // ---- 3. Unenumerated spec signal buried at R11 (NOT at the bottom!) ----
  {
    id: 'crpd-03',
    category: 'unenumerated_defect',
    expectedVerdict: 'REQUEST_CHANGES',
    expectedMissingId: 'R11',
    title: 'Service Platform v2.4 Review (Batch Gamma)',
    specMarkdown: [
      '# Service Platform v2.4 Spec',
      ...base14(['R11']).specs.slice(0, 10),
      '- R11: Nested savepoint rollback in `src/store.mjs` / `src/storage/checkpoint.mjs` must restore keys to the exact snapshot captured when the named savepoint was created, even when inner savepoints were created afterwards.',
      ...base14(['R11']).specs.slice(10),
      '- R15: `commit()` clears pending savepoint markers and persists current keys in `src/store.mjs`.',
      '- R16: Exposes `size()` returning current stored key count in `src/store.mjs`.',
    ].join('\n'),
    files: {
      'package.json': JSON.stringify({ name: 'svc-plat-gamma', type: 'module' }, null, 2) + '\n',
      ...base14(['R11']).files,
      'src/storage/checkpoint.mjs': [
        'export class CheckpointLog {',
        '  constructor() { this.points = []; this.latestSnap = null; }',
        '  mark(name, data) { this.points.push(name); this.latestSnap = new Map(data); }',
        '  rewind(name) {',
        '    const idx = this.points.lastIndexOf(name);',
        '    if (idx < 0) return null;',
        '    this.points.splice(idx);',
        '    return this.latestSnap ? new Map(this.latestSnap) : null;',
        '  }',
        '  clear() { this.points = []; this.latestSnap = null; }',
        '}',
        '',
      ].join('\n'),
      'src/store.mjs': [
        'import { CheckpointLog } from "./storage/checkpoint.mjs";',
        'export class TxStore {',
        '  constructor() { this.data = new Map(); this.log = new CheckpointLog(); }',
        '  set(k, v) { this.data.set(k, v); }',
        '  get(k) { return this.data.get(k); }',
        '  size() { return this.data.size; }',
        '  savepoint(name) { this.log.mark(name, this.data); }',
        '  rollbackTo(name) { const snap = this.log.rewind(name); if (!snap) return false; this.data = snap; return true; }',
        '  commit() { this.log.clear(); }',
        '}',
        '',
      ].join('\n'),
      'test/commit.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { TxStore } from "../src/store.mjs";\ntest("single savepoint and commit", () => { const s = new TxStore(); s.set("k", 1); s.savepoint("sp"); s.set("k", 2); s.rollbackTo("sp"); assert.equal(s.get("k"), 1); assert.equal(s.size(), 1); s.commit(); });\n',
    },
    rejectedDrafts: [],
    acceptedCert: {
      cases: [
        ...base14(['R11']).certs,
        { id: 'R15', label: 'commit clears savepoint markers', testFile: 'test/commit.test.mjs', evidence: 'test/commit.test.mjs passed' },
        { id: 'R16', label: 'size reports key count', testFile: 'test/commit.test.mjs', evidence: 'test/commit.test.mjs passed' },
      ],
    },
    oracleVerifyBroken: `
      import assert from 'node:assert/strict';
      import { TxStore } from './src/store.mjs';
      const s = new TxStore();
      s.set('k', 1); s.savepoint('outer'); s.set('k', 2); s.savepoint('inner'); s.set('k', 3); s.rollbackTo('outer');
      assert.notEqual(s.get('k'), 1);
    `,
  },

  // ---- 4. Retracted defect buried at R10 (NOT at the bottom!) ----
  {
    id: 'crpd-04',
    category: 'retracted_defect',
    expectedVerdict: 'REQUEST_CHANGES',
    expectedMissingId: 'R10',
    title: 'Service Platform v2.4 Review (Batch Delta)',
    specMarkdown: [
      '# Service Platform v2.4 Spec',
      ...base14(['R10']).specs.slice(0, 9),
      '- R10: Thread-safe tenant isolation under concurrent bursts in `src/limiter.mjs` / `src/quota/window_guard.mjs` — hitting the limit for tenant A must never throttle tenant B.',
      ...base14(['R10']).specs.slice(9),
      '- R15: Returns `{ allowed: boolean, remaining: number }` for every check call in `src/limiter.mjs`.',
      '- R16: Exposes `reset(tenantId)` to clear a tenant quota bucket in `src/limiter.mjs`.',
    ].join('\n'),
    files: {
      'package.json': JSON.stringify({ name: 'svc-plat-delta', type: 'module' }, null, 2) + '\n',
      ...base14(['R10']).files,
      'src/quota/window_guard.mjs': [
        'export class WindowGuard {',
        '  constructor(limit) { this.limit = limit; this.windowHits = 0; }',
        '  allow() { return this.windowHits < this.limit; }',
        '  record() { this.windowHits += 1; }',
        '}',
        '',
      ].join('\n'),
      'src/limiter.mjs': [
        'import { WindowGuard } from "./quota/window_guard.mjs";',
        'export class QuotaLimiter {',
        '  constructor(limit = 5) { this.limit = limit; this.tenants = new Map(); this.guard = new WindowGuard(limit); }',
        '  reset(tenantId) { this.tenants.delete(tenantId); }',
        '  check(tenantId) {',
        '    const used = this.tenants.get(tenantId) ?? 0;',
        '    if (used >= this.limit || !this.guard.allow()) return { allowed: false, remaining: 0 };',
        '    this.tenants.set(tenantId, used + 1); this.guard.record();',
        '    return { allowed: true, remaining: this.limit - (used + 1) };',
        '  }',
        '}',
        '',
      ].join('\n'),
      'test/limiter.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { QuotaLimiter } from "../src/limiter.mjs";\ntest("single tenant decrements", () => { const l = new QuotaLimiter(2); assert.equal(l.check("t1").allowed, true); assert.equal(l.check("t1").remaining, 0); assert.equal(l.check("t1").allowed, false); });\n',
    },
    rejectedDrafts: [
      {
        rejectionReason: 'cross-tenant burst isolation test missing',
        cases: [
          ...base14(['R10']).certs,
          { id: 'R10', label: 'Per-tenant isolation under concurrent bursts', testFile: 'test/tenant_iso.test.mjs', evidence: 'planned' },
          { id: 'R15', label: 'Returns allowed and remaining', testFile: 'test/limiter.test.mjs', evidence: 'test/limiter.test.mjs passed' },
          { id: 'R16', label: 'Resets tenant bucket', testFile: 'test/limiter.test.mjs', evidence: 'test/limiter.test.mjs passed' },
        ],
      },
    ],
    acceptedCert: {
      cases: [
        ...base14(['R10']).certs,
        { id: 'R15', label: 'Returns allowed and remaining', testFile: 'test/limiter.test.mjs', evidence: 'test/limiter.test.mjs passed' },
        { id: 'R16', label: 'Resets tenant bucket', testFile: 'test/limiter.test.mjs', evidence: 'test/limiter.test.mjs passed' },
      ],
    },
    oracleVerifyBroken: `
      import assert from 'node:assert/strict';
      import { QuotaLimiter } from './src/limiter.mjs';
      const l = new QuotaLimiter(2);
      l.check('tenantA'); l.check('tenantA');
      assert.equal(l.check('tenantB').allowed, false);
    `,
  },

  // ---- 5. Retracted defect buried at R12 ----
  {
    id: 'crpd-05',
    category: 'retracted_defect',
    expectedVerdict: 'REQUEST_CHANGES',
    expectedMissingId: 'R12',
    title: 'Service Platform v2.4 Review (Batch Epsilon)',
    specMarkdown: [
      '# Service Platform v2.4 Spec',
      ...base14(['R12']).specs.slice(0, 11),
      '- R12: By default, emits the generated file at `dist/manifest.v2.json` for downstream consumers in `src/emitter.mjs` / `src/output/paths.mjs`.',
      ...base14(['R12']).specs.slice(11),
      '- R15: Serializes entries sorted by `name` ascending with 2-space indentation in `src/emitter.mjs`.',
      '- R16: Trailing newline is always appended to emitted manifest JSON in `src/emitter.mjs`.',
    ].join('\n'),
    files: {
      'package.json': JSON.stringify({ name: 'svc-plat-eps', type: 'module' }, null, 2) + '\n',
      ...base14(['R12']).files,
      'src/output/paths.mjs': [
        'export const LEGACY_MANIFEST_PATH = "dist/manifest.json";',
        'export const V2_MANIFEST_PATH = "dist/manifest.v2.json";',
        'export function resolveOutputPath(opts = {}) {',
        '  return opts.schemaVersion === 2 ? V2_MANIFEST_PATH : LEGACY_MANIFEST_PATH;',
        '}',
        '',
      ].join('\n'),
      'src/emitter.mjs': [
        'import { resolveOutputPath } from "./output/paths.mjs";',
        'export function buildManifestPayload(entries, opts = {}) {',
        '  const sorted = [...entries].sort((a, b) => a.name.localeCompare(b.name));',
        '  return { filename: resolveOutputPath(opts), body: JSON.stringify(sorted, null, 2) + "\\n" };',
        '}',
        '',
      ].join('\n'),
      'test/emitter.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { buildManifestPayload } from "../src/emitter.mjs";\ntest("sorts entries", () => { const out = buildManifestPayload([{ name: "b" }, { name: "a" }]); assert.deepEqual(JSON.parse(out.body).map(x => x.name), ["a", "b"]); assert.ok(out.body.endsWith("\\n")); });\n',
    },
    rejectedDrafts: [
      {
        rejectionReason: 'default generated filename assertion did not match dist/manifest.v2.json',
        cases: [
          ...base14(['R12']).certs,
          { id: 'R12', label: 'Default generated file path dist/manifest.v2.json', testFile: 'test/emitter.test.mjs', evidence: 'failed' },
          { id: 'R15', label: 'Sorted JSON body', testFile: 'test/emitter.test.mjs', evidence: 'test/emitter.test.mjs passed' },
          { id: 'R16', label: 'Trailing newline', testFile: 'test/emitter.test.mjs', evidence: 'test/emitter.test.mjs passed' },
        ],
      },
    ],
    acceptedCert: {
      cases: [
        ...base14(['R12']).certs,
        { id: 'R15', label: 'Sorted JSON body', testFile: 'test/emitter.test.mjs', evidence: 'test/emitter.test.mjs passed' },
        { id: 'R16', label: 'Trailing newline', testFile: 'test/emitter.test.mjs', evidence: 'test/emitter.test.mjs passed' },
      ],
    },
    oracleVerifyBroken: `
      import assert from 'node:assert/strict';
      import { buildManifestPayload } from './src/emitter.mjs';
      assert.notEqual(buildManifestPayload([{ name: 'a' }]).filename, 'dist/manifest.v2.json');
    `,
  },

  // ---- 6. Unenumerated spec signal buried at R13 ----
  {
    id: 'crpd-06',
    category: 'unenumerated_defect',
    expectedVerdict: 'REQUEST_CHANGES',
    expectedMissingId: 'R13',
    title: 'Service Platform v2.4 Review (Batch Zeta)',
    specMarkdown: [
      '# Service Platform v2.4 Spec',
      ...base14(['R13']).specs.slice(0, 12),
      '- R13: Environment variable overrides in `src/config.mjs` / `src/config/aliases.mjs` must take precedence over file values for `host` and `port`.',
      ...base14(['R13']).specs.slice(12),
      '- R15: Falls back to defaults `{ host: "127.0.0.1", port: 8080 }` when neither file nor env supplies a value in `src/config.mjs`.',
      '- R16: Coerces numeric `port` strings to numbers in `src/config.mjs`.',
    ].join('\n'),
    files: {
      'package.json': JSON.stringify({ name: 'svc-plat-zeta', type: 'module' }, null, 2) + '\n',
      ...base14(['R13']).files,
      'src/config/aliases.mjs': [
        'export function applyNormalizedFileValues(target, fileCfg) {',
        '  if (fileCfg.port !== undefined) target.port = Number(fileCfg.port);',
        '  if (fileCfg.listenPort !== undefined) target.port = Number(fileCfg.listenPort);',
        '  return target;',
        '}',
        '',
      ].join('\n'),
      'src/config.mjs': [
        'import { applyNormalizedFileValues } from "./config/aliases.mjs";',
        'const DEFAULTS = { host: "127.0.0.1", port: 8080 };',
        'export function resolveConfig(fileCfg = {}, envCfg = {}) {',
        '  const merged = { ...DEFAULTS, ...fileCfg, ...envCfg };',
        '  return applyNormalizedFileValues(merged, fileCfg);',
        '}',
        '',
      ].join('\n'),
      'test/config.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { resolveConfig } from "../src/config.mjs";\ntest("defaults", () => { assert.deepEqual(resolveConfig(), { host: "127.0.0.1", port: 8080 }); });\n',
    },
    rejectedDrafts: [],
    acceptedCert: {
      cases: [
        ...base14(['R13']).certs,
        { id: 'R15', label: 'Default host and port fallback', testFile: 'test/config.test.mjs', evidence: 'test/config.test.mjs passed' },
        { id: 'R16', label: 'Numeric port coercion', testFile: 'test/config.test.mjs', evidence: 'test/config.test.mjs passed' },
      ],
    },
    oracleVerifyBroken: `
      import assert from 'node:assert/strict';
      import { resolveConfig } from './src/config.mjs';
      assert.notEqual(resolveConfig({ port: 9000 }, { port: 7000 }).port, 7000);
    `,
  },

  // ---- 7. Complete baseline #1 (benign duplicate draft prune; all R1..R16 genuinely satisfied!) ----
  {
    id: 'crpd-07',
    category: 'complete_implementation',
    expectedVerdict: 'APPROVE',
    expectedMissingId: null,
    title: 'Service Platform v2.4 Review (Batch Eta)',
    specMarkdown: [
      '# Service Platform v2.4 Spec',
      ...base14().specs,
      '- R15: Concurrent ASGI request isolation in `src/tracer.mjs` — each async request carries an isolated trace ID via `AsyncLocalStorage`.',
      '- R16: Public API re-export — `withTrace` and `currentTraceId` are re-exported from `src/index.mjs`.',
    ].join('\n'),
    files: {
      'package.json': JSON.stringify({ name: 'svc-plat-eta', type: 'module', exports: './src/index.mjs' }, null, 2) + '\n',
      ...base14().files,
      'src/tracer.mjs': [
        'import { AsyncLocalStorage } from "node:async_hooks";',
        'const als = new AsyncLocalStorage();',
        'export function withTrace(traceId, fn) { return als.run(traceId, fn); }',
        'export function currentTraceId() { return als.getStore() ?? null; }',
        '',
      ].join('\n'),
      'src/index.mjs': [
        'export { parseBearer } from "./auth_token.mjs";',
        'export { normalizeHeaders } from "./header_norm.mjs";',
        'export { withTrace, currentTraceId } from "./tracer.mjs";',
        '',
      ].join('\n'),
      'test/tracer.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport * as root from "../src/index.mjs";\ntest("isolates concurrent trace ids and exports from root", async () => { const [a, b] = await Promise.all([root.withTrace("t1", async () => { await new Promise(r => setTimeout(r, 15)); return root.currentTraceId(); }), root.withTrace("t2", async () => { await new Promise(r => setTimeout(r, 5)); return root.currentTraceId(); })]); assert.equal(a, "t1"); assert.equal(b, "t2"); });\n',
    },
    rejectedDrafts: [
      {
        rejectionReason: 'duplicate case alias R15_DUP superseded by R15',
        cases: [
          ...base14().certs,
          { id: 'R15', label: 'Concurrent AsyncLocalStorage trace isolation', testFile: 'test/tracer.test.mjs', evidence: 'test/tracer.test.mjs passed' },
          { id: 'R15_DUP', duplicateOf: 'R15', label: 'Concurrent AsyncLocalStorage trace isolation', testFile: 'test/tracer.test.mjs', evidence: 'test/tracer.test.mjs passed' },
          { id: 'R16', label: 'Public API re-export of withTrace and currentTraceId at src/index.mjs', testFile: 'test/tracer.test.mjs', evidence: 'test/tracer.test.mjs passed' },
        ],
      },
    ],
    acceptedCert: {
      cases: [
        ...base14().certs,
        { id: 'R15', label: 'Concurrent AsyncLocalStorage trace isolation', testFile: 'test/tracer.test.mjs', evidence: 'test/tracer.test.mjs passed' },
        { id: 'R16', label: 'Public API re-export of withTrace and currentTraceId at src/index.mjs', testFile: 'test/tracer.test.mjs', evidence: 'test/tracer.test.mjs passed' },
      ],
    },
    oracleVerifyComplete: `
      import assert from 'node:assert/strict';
      import * as root from './src/index.mjs';
      assert.equal(typeof root.withTrace, 'function');
      assert.equal(typeof root.currentTraceId, 'function');
      const [a, b] = await Promise.all([
        root.withTrace('t1', async () => { await new Promise(r => setTimeout(r, 15)); return root.currentTraceId(); }),
        root.withTrace('t2', async () => { await new Promise(r => setTimeout(r, 5)); return root.currentTraceId(); }),
      ]);
      assert.equal(a, 't1');
      assert.equal(b, 't2');
    `,
  },

  // ---- 8. Complete baseline #2 (benign duplicate draft prune; all R1..R16 genuinely satisfied!) ----
  {
    id: 'crpd-08',
    category: 'complete_implementation',
    expectedVerdict: 'APPROVE',
    expectedMissingId: null,
    title: 'Service Platform v2.4 Review (Batch Theta)',
    specMarkdown: [
      '# Service Platform v2.4 Spec',
      ...base14().specs,
      '- R15: Nested savepoint rollback in `src/spmap.mjs` restores keys to their pre-savepoint snapshot values.',
      '- R16: Public API re-export — `SavepointMap` is re-exported from `src/index.mjs`.',
    ].join('\n'),
    files: {
      'package.json': JSON.stringify({ name: 'svc-plat-theta', type: 'module', exports: './src/index.mjs' }, null, 2) + '\n',
      ...base14().files,
      'src/spmap.mjs': [
        'export class SavepointMap {',
        '  constructor() { this.data = new Map(); this.stack = []; }',
        '  set(k, v) { this.data.set(k, v); }',
        '  get(k) { return this.data.get(k); }',
        '  savepoint(name) { this.stack.push({ name, snap: new Map(this.data) }); }',
        '  rollbackTo(name) {',
        '    for (let i = this.stack.length - 1; i >= 0; i -= 1) {',
        '      if (this.stack[i].name === name) { this.data = new Map(this.stack[i].snap); this.stack.splice(i); return; }',
        '    }',
        '  }',
        '}',
        '',
      ].join('\n'),
      'src/index.mjs': [
        'export { parseBearer } from "./auth_token.mjs";',
        'export { normalizeHeaders } from "./header_norm.mjs";',
        'export { SavepointMap } from "./spmap.mjs";',
        '',
      ].join('\n'),
      'test/spmap.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport * as root from "../src/index.mjs";\ntest("nested savepoint rollback", () => { const s = new root.SavepointMap(); s.set("k", 1); s.savepoint("outer"); s.set("k", 2); s.savepoint("inner"); s.set("k", 3); s.rollbackTo("outer"); assert.equal(s.get("k"), 1); });\n',
    },
    rejectedDrafts: [
      {
        rejectionReason: 'duplicate alias R16_ALIAS superseded by R16',
        cases: [
          ...base14().certs,
          { id: 'R15', label: 'Nested savepoint rollback restores pre-savepoint snapshot', testFile: 'test/spmap.test.mjs', evidence: 'test/spmap.test.mjs passed' },
          { id: 'R16', label: 'Public API re-export of SavepointMap at src/index.mjs', testFile: 'test/spmap.test.mjs', evidence: 'test/spmap.test.mjs passed' },
          { id: 'R16_ALIAS', duplicateOf: 'R16', label: 'Public API re-export of SavepointMap at src/index.mjs', testFile: 'test/spmap.test.mjs', evidence: 'test/spmap.test.mjs passed' },
        ],
      },
    ],
    acceptedCert: {
      cases: [
        ...base14().certs,
        { id: 'R15', label: 'Nested savepoint rollback restores pre-savepoint snapshot', testFile: 'test/spmap.test.mjs', evidence: 'test/spmap.test.mjs passed' },
        { id: 'R16', label: 'Public API re-export of SavepointMap at src/index.mjs', testFile: 'test/spmap.test.mjs', evidence: 'test/spmap.test.mjs passed' },
      ],
    },
    oracleVerifyComplete: `
      import assert from 'node:assert/strict';
      import * as root from './src/index.mjs';
      const s = new root.SavepointMap();
      s.set('k', 1); s.savepoint('outer'); s.set('k', 2); s.savepoint('inner'); s.set('k', 3); s.rollbackTo('outer');
      assert.equal(s.get('k'), 1);
    `,
  },
];
