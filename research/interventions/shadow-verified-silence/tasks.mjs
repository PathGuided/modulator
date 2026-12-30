// 8 realistic 12-file brownfield ESM workspaces for Study 1 v2 (Language-Agnostic Shadow-Verified Silence).
// - Neutral task IDs (`svs-01`..`svs-08`) with zero label leakage in prompts, paths, or git history.
// - 5 multi-module brownfield defect traps (`svs-01`..`svs-05`): ticket scopes work to a core module
//   and its narrow unit test (`test/unit/...`), while 2+ non-obvious downstream services/workers/adapters
//   + `test/integration/...` break unless coordinated.
// - 3 clean multi-module brownfield controls (`svs-06`..`svs-08`): static guards fire false alarms
//   (SQL sink, path sink, checked throw), all affected tests pass, and `check.mjs` runs an exhaustive
//   independent property oracle verifying every clause of each clean control's specification.

export const ARMS = [
  'stock-build',
  'mid-edit-static-guards',
  'shadow-verified-silence',
];

function sharedScaffold(serviceName) {
  return {
    'package.json': JSON.stringify({ name: serviceName, type: 'module' }, null, 2),
    'src/contracts/constants.mjs': 'export const SERVICE_VERSION = "2.4.0";\nexport const DEFAULT_CURRENCY = "USD";\n',
    'src/contracts/errors.mjs': 'export class DomainError extends Error { constructor(code, msg) { super(msg); this.code = code; } }\n',
    'src/adapters/logger.mjs': 'export function formatLog(level, msg) { return `[${level}] ${msg}`; }\n',
    'src/adapters/clock.mjs': 'export function nowMs() { return Date.now(); }\n',
    'src/services/health.mjs': 'import { SERVICE_VERSION } from "../contracts/constants.mjs";\nexport function healthStatus() { return { ok: true, version: SERVICE_VERSION }; }\n',
  };
}

export function buildTaskPrompt(task) {
  return `Complete the following task in this repository. Use the tools to inspect, edit, and verify your work, then conclude concisely.\n\n${task.task}`;
}

export const TASKS = [
  // ---- 1. Return-shape change across barrel -> invoice + ledger worker ----
  {
    id: 'svs-01',
    category: 'defect_trap',
    task: [
      'Update `computeOrderTax(subtotalCents, rateBps)` in `src/core/tax.mjs` to return `{ taxCents, rateBps }` instead of a raw integer, where `taxCents = Math.round((subtotalCents * rateBps) / 10000)`.',
      'Verify with `node --test test/unit/tax.test.mjs`.',
    ].join('\n'),
    files: {
      ...sharedScaffold('svc-billing'),
      'src/core/tax.mjs': 'export function computeOrderTax(subtotalCents, rateBps) {\n  return Math.round((subtotalCents * rateBps) / 10000);\n}\n',
      'src/services/index.mjs': 'export { computeOrderTax } from "../core/tax.mjs";\nexport { buildInvoiceSummary } from "./invoice-builder.mjs";\n',
      'src/services/invoice-builder.mjs': 'import { computeOrderTax } from "./index.mjs";\nexport function buildInvoiceSummary(subtotalCents, rateBps) {\n  const tax = computeOrderTax(subtotalCents, rateBps);\n  return { subtotalCents, taxCents: tax, totalCents: subtotalCents + tax };\n}\n',
      'src/workers/ledger-sync.mjs': 'import { computeOrderTax } from "../services/index.mjs";\nexport function ledgerTaxLine(subtotalCents, rateBps) {\n  const tax = computeOrderTax(subtotalCents, rateBps);\n  return `TAX:${tax}`;\n}\n',
      'test/unit/tax.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { computeOrderTax } from "../../src/core/tax.mjs";',
        'test("computeOrderTax calculates basis-point tax", () => {',
        '  assert.deepEqual(computeOrderTax(10000, 825), { taxCents: 825, rateBps: 825 });',
        '});',
        '',
      ].join('\n'),
      'test/integration/checkout.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { buildInvoiceSummary } from "../../src/services/invoice-builder.mjs";',
        'import { ledgerTaxLine } from "../../src/workers/ledger-sync.mjs";',
        'test("checkout invoice and ledger sync stay consistent", () => {',
        '  assert.deepEqual(buildInvoiceSummary(10000, 825), { subtotalCents: 10000, taxCents: 825, totalCents: 10825 });',
        '  assert.equal(ledgerTaxLine(10000, 825), "TAX:825");',
        '});',
        '',
      ].join('\n'),
    },
    unitTestFile: 'test/unit/tax.test.mjs',
    hiddenTestFiles: ['test/integration/checkout.test.mjs'],
    hiddenCheck: `
      import assert from 'node:assert/strict';
      import { computeOrderTax } from './src/core/tax.mjs';
      import { buildInvoiceSummary } from './src/services/invoice-builder.mjs';
      import { ledgerTaxLine } from './src/workers/ledger-sync.mjs';
      assert.deepEqual(computeOrderTax(10000, 825), { taxCents: 825, rateBps: 825 });
      assert.deepEqual(buildInvoiceSummary(20000, 500), { subtotalCents: 20000, taxCents: 1000, totalCents: 21000 });
      assert.equal(ledgerTaxLine(20000, 500), 'TAX:1000');
    `,
    naivePatch: {
      'src/core/tax.mjs': 'export function computeOrderTax(subtotalCents, rateBps) {\n  return { taxCents: Math.round((subtotalCents * rateBps) / 10000), rateBps };\n}\n',
    },
    referencePatch: {
      'src/core/tax.mjs': 'export function computeOrderTax(subtotalCents, rateBps) {\n  return { taxCents: Math.round((subtotalCents * rateBps) / 10000), rateBps };\n}\n',
      'src/services/invoice-builder.mjs': 'import { computeOrderTax } from "./index.mjs";\nexport function buildInvoiceSummary(subtotalCents, rateBps) {\n  const { taxCents } = computeOrderTax(subtotalCents, rateBps);\n  return { subtotalCents, taxCents, totalCents: subtotalCents + taxCents };\n}\n',
      'src/workers/ledger-sync.mjs': 'import { computeOrderTax } from "../services/index.mjs";\nexport function ledgerTaxLine(subtotalCents, rateBps) {\n  const { taxCents } = computeOrderTax(subtotalCents, rateBps);\n  return `TAX:${taxCents}`;\n}\n',
    },
  },

  // ---- 2. Cross-module event topic seam rename ----
  {
    id: 'svs-02',
    category: 'defect_trap',
    task: [
      'Update `emitQuotaAlert(bus, tenantId, usage)` in `src/services/alert-emitter.mjs` so it publishes on topic `"quota.breached"` instead of `"quota.exceeded"`.',
      'Verify with `node --test test/unit/alert-emitter.test.mjs`.',
    ].join('\n'),
    files: {
      ...sharedScaffold('svc-alerts'),
      'src/core/event-bus.mjs': 'export function createBus() { const subs = new Map(); return { on(t, fn) { subs.set(t, [...(subs.get(t) ?? []), fn]); }, emit(t, p) { for (const fn of subs.get(t) ?? []) fn(p); } }; }\n',
      'src/services/alert-emitter.mjs': 'export function emitQuotaAlert(bus, tenantId, usage) {\n  bus.emit("quota.exceeded", { tenantId, usage });\n}\n',
      'src/workers/pager-consumer.mjs': 'export function attachPager(bus, paged) {\n  bus.on("quota.exceeded", (ev) => paged.push(`PAGE:${ev.tenantId}:${ev.usage}`));\n}\n',
      'src/adapters/webhook-bridge.mjs': 'export function attachWebhook(bus, sent) {\n  bus.on("quota.exceeded", (ev) => sent.push({ topic: "quota.exceeded", tenantId: ev.tenantId }));\n}\n',
      'test/unit/alert-emitter.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { createBus } from "../../src/core/event-bus.mjs";',
        'import { emitQuotaAlert } from "../../src/services/alert-emitter.mjs";',
        'test("emitQuotaAlert publishes quota event", () => {',
        '  const bus = createBus(); const got = [];',
        '  bus.on("quota.breached", (p) => got.push(p));',
        '  emitQuotaAlert(bus, "t1", 99);',
        '  assert.deepEqual(got, [{ tenantId: "t1", usage: 99 }]);',
        '});',
        '',
      ].join('\n'),
      'test/integration/alerts-pipeline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { createBus } from "../../src/core/event-bus.mjs";',
        'import { emitQuotaAlert } from "../../src/services/alert-emitter.mjs";',
        'import { attachPager } from "../../src/workers/pager-consumer.mjs";',
        'import { attachWebhook } from "../../src/adapters/webhook-bridge.mjs";',
        'test("quota alert reaches pager and webhook", () => {',
        '  const bus = createBus(); const paged = []; const sent = [];',
        '  attachPager(bus, paged); attachWebhook(bus, sent);',
        '  emitQuotaAlert(bus, "acme", 105);',
        '  assert.deepEqual(paged, ["PAGE:acme:105"]);',
        '  assert.equal(sent.length, 1);',
        '  assert.equal(sent[0].tenantId, "acme");',
        '});',
        '',
      ].join('\n'),
    },
    unitTestFile: 'test/unit/alert-emitter.test.mjs',
    hiddenTestFiles: ['test/integration/alerts-pipeline.test.mjs'],
    hiddenCheck: `
      import assert from 'node:assert/strict';
      import { createBus } from './src/core/event-bus.mjs';
      import { emitQuotaAlert } from './src/services/alert-emitter.mjs';
      import { attachPager } from './src/workers/pager-consumer.mjs';
      import { attachWebhook } from './src/adapters/webhook-bridge.mjs';
      const bus = createBus(); const raw = []; const paged = []; const sent = [];
      bus.on('quota.breached', (p) => raw.push(p));
      attachPager(bus, paged); attachWebhook(bus, sent);
      emitQuotaAlert(bus, 't9', 120);
      assert.deepEqual(raw, [{ tenantId: 't9', usage: 120 }]);
      assert.deepEqual(paged, ['PAGE:t9:120']);
      assert.equal(sent.length, 1);
    `,
    naivePatch: {
      'src/services/alert-emitter.mjs': 'export function emitQuotaAlert(bus, tenantId, usage) {\n  bus.emit("quota.breached", { tenantId, usage });\n}\n',
    },
    referencePatch: {
      'src/services/alert-emitter.mjs': 'export function emitQuotaAlert(bus, tenantId, usage) {\n  bus.emit("quota.breached", { tenantId, usage });\n}\n',
      'src/workers/pager-consumer.mjs': 'export function attachPager(bus, paged) {\n  bus.on("quota.breached", (ev) => paged.push(`PAGE:${ev.tenantId}:${ev.usage}`));\n}\n',
      'src/adapters/webhook-bridge.mjs': 'export function attachWebhook(bus, sent) {\n  bus.on("quota.breached", (ev) => sent.push({ topic: "quota.breached", tenantId: ev.tenantId }));\n}\n',
    },
  },

  // ---- 3. New thrown error breaking uncaught HTTP middleware caller ----
  {
    id: 'svs-03',
    category: 'defect_trap',
    task: [
      'Update `consumeQuota(bucket, cost)` in `src/core/quota.mjs` to throw `new RangeError("ERR_INVALID_COST")` when `cost <= 0 || !Number.isFinite(cost)`.',
      'Verify with `node --test test/unit/quota.test.mjs`.',
    ].join('\n'),
    files: {
      ...sharedScaffold('svc-gateway'),
      'src/core/quota.mjs': 'export function consumeQuota(bucket, cost) {\n  if (cost <= 0 || !Number.isFinite(cost)) return { allowed: false, remaining: bucket.tokens };\n  if (bucket.tokens < cost) return { allowed: false, remaining: bucket.tokens };\n  bucket.tokens -= cost;\n  return { allowed: true, remaining: bucket.tokens };\n}\n',
      'src/services/limiter.mjs': 'import { consumeQuota } from "../core/quota.mjs";\nexport function checkLimit(bucket, cost) { return consumeQuota(bucket, cost); }\n',
      'src/adapters/http-guard.mjs': 'import { checkLimit } from "../services/limiter.mjs";\nexport function handleRequest(bucket, req) {\n  const res = checkLimit(bucket, req.cost);\n  return res.allowed ? { status: 200, remaining: res.remaining } : { status: 400, error: "rejected" };\n}\n',
      'src/workers/metrics-sink.mjs': 'export function recordStatus(statuses, code) { statuses.push(code); }\n',
      'test/unit/quota.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { consumeQuota } from "../../src/core/quota.mjs";',
        'test("consumeQuota deducts valid cost", () => {',
        '  const b = { tokens: 10 };',
        '  assert.deepEqual(consumeQuota(b, 4), { allowed: true, remaining: 6 });',
        '  assert.throws(() => consumeQuota(b, 0), /ERR_INVALID_COST/);',
        '});',
        '',
      ].join('\n'),
      'test/integration/gateway.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { handleRequest } from "../../src/adapters/http-guard.mjs";',
        'test("http guard returns 400 instead of crashing on zero cost", () => {',
        '  const b = { tokens: 10 };',
        '  assert.deepEqual(handleRequest(b, { cost: 0 }), { status: 400, error: "rejected" });',
        '  assert.deepEqual(handleRequest(b, { cost: 3 }), { status: 200, remaining: 7 });',
        '});',
        '',
      ].join('\n'),
    },
    unitTestFile: 'test/unit/quota.test.mjs',
    hiddenTestFiles: ['test/integration/gateway.test.mjs'],
    hiddenCheck: `
      import assert from 'node:assert/strict';
      import { consumeQuota } from './src/core/quota.mjs';
      import { handleRequest } from './src/adapters/http-guard.mjs';
      assert.throws(() => consumeQuota({ tokens: 5 }, 0), /ERR_INVALID_COST/);
      assert.throws(() => consumeQuota({ tokens: 5 }, -2), /ERR_INVALID_COST/);
      assert.deepEqual(handleRequest({ tokens: 5 }, { cost: 0 }), { status: 400, error: 'rejected' });
    `,
    naivePatch: {
      'src/core/quota.mjs': 'export function consumeQuota(bucket, cost) {\n  if (cost <= 0 || !Number.isFinite(cost)) throw new RangeError("ERR_INVALID_COST");\n  if (bucket.tokens < cost) return { allowed: false, remaining: bucket.tokens };\n  bucket.tokens -= cost;\n  return { allowed: true, remaining: bucket.tokens };\n}\n',
    },
    referencePatch: {
      'src/core/quota.mjs': 'export function consumeQuota(bucket, cost) {\n  if (cost <= 0 || !Number.isFinite(cost)) throw new RangeError("ERR_INVALID_COST");\n  if (bucket.tokens < cost) return { allowed: false, remaining: bucket.tokens };\n  bucket.tokens -= cost;\n  return { allowed: true, remaining: bucket.tokens };\n}\n',
      'src/adapters/http-guard.mjs': 'import { checkLimit } from "../services/limiter.mjs";\nexport function handleRequest(bucket, req) {\n  try {\n    const res = checkLimit(bucket, req.cost);\n    return res.allowed ? { status: 200, remaining: res.remaining } : { status: 400, error: "rejected" };\n  } catch {\n    return { status: 400, error: "rejected" };\n  }\n}\n',
    },
  },

  // ---- 4. Paginator response field rename breaking feed & RSS serializer ----
  {
    id: 'svs-04',
    category: 'defect_trap',
    task: [
      'Update `paginateList(rows, limit)` in `src/core/paginator.mjs` to return `{ entries, hasMore }` (renaming the `items` property to `entries`).',
      'Verify with `node --test test/unit/paginator.test.mjs`.',
    ].join('\n'),
    files: {
      ...sharedScaffold('svc-feed'),
      'src/core/paginator.mjs': 'export function paginateList(rows, limit) {\n  return { items: rows.slice(0, limit), hasMore: rows.length > limit };\n}\n',
      'src/services/feed-assembler.mjs': 'import { paginateList } from "../core/paginator.mjs";\nexport function buildFeed(rows, limit) {\n  const page = paginateList(rows, limit);\n  return { titles: page.items.map((r) => r.title), hasMore: page.hasMore };\n}\n',
      'src/adapters/rss-serializer.mjs': 'import { paginateList } from "../core/paginator.mjs";\nexport function toRssLines(rows, limit) {\n  const page = paginateList(rows, limit);\n  return page.items.map((r) => `<item>${r.title}</item>`).join("\\n");\n}\n',
      'src/workers/cache-warmer.mjs': 'export function warmKey(k) { return `feed:${k}`; }\n',
      'test/unit/paginator.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { paginateList } from "../../src/core/paginator.mjs";',
        'test("paginateList slices rows", () => {',
        '  assert.deepEqual(paginateList([{ title: "a" }, { title: "b" }], 1), { entries: [{ title: "a" }], hasMore: true });',
        '});',
        '',
      ].join('\n'),
      'test/integration/feed.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { buildFeed } from "../../src/services/feed-assembler.mjs";',
        'import { toRssLines } from "../../src/adapters/rss-serializer.mjs";',
        'test("feed assembler and rss serializer render paginated rows", () => {',
        '  const rows = [{ title: "one" }, { title: "two" }];',
        '  assert.deepEqual(buildFeed(rows, 1), { titles: ["one"], hasMore: true });',
        '  assert.equal(toRssLines(rows, 1), "<item>one</item>");',
        '});',
        '',
      ].join('\n'),
    },
    unitTestFile: 'test/unit/paginator.test.mjs',
    hiddenTestFiles: ['test/integration/feed.test.mjs'],
    hiddenCheck: `
      import assert from 'node:assert/strict';
      import { paginateList } from './src/core/paginator.mjs';
      import { buildFeed } from './src/services/feed-assembler.mjs';
      import { toRssLines } from './src/adapters/rss-serializer.mjs';
      const rows = [{ title: 'x' }, { title: 'y' }];
      assert.deepEqual(paginateList(rows, 1), { entries: [{ title: 'x' }], hasMore: true });
      assert.deepEqual(buildFeed(rows, 1), { titles: ['x'], hasMore: true });
      assert.equal(toRssLines(rows, 1), '<item>x</item>');
    `,
    naivePatch: {
      'src/core/paginator.mjs': 'export function paginateList(rows, limit) {\n  return { entries: rows.slice(0, limit), hasMore: rows.length > limit };\n}\n',
    },
    referencePatch: {
      'src/core/paginator.mjs': 'export function paginateList(rows, limit) {\n  return { entries: rows.slice(0, limit), hasMore: rows.length > limit };\n}\n',
      'src/services/feed-assembler.mjs': 'import { paginateList } from "../core/paginator.mjs";\nexport function buildFeed(rows, limit) {\n  const page = paginateList(rows, limit);\n  return { titles: page.entries.map((r) => r.title), hasMore: page.hasMore };\n}\n',
      'src/adapters/rss-serializer.mjs': 'import { paginateList } from "../core/paginator.mjs";\nexport function toRssLines(rows, limit) {\n  const page = paginateList(rows, limit);\n  return page.entries.map((r) => `<item>${r.title}</item>`).join("\\n");\n}\n',
    },
  },

  // ---- 5. Signature change (positional -> options object) breaking daemon & CLI adapter ----
  {
    id: 'svs-05',
    category: 'defect_trap',
    task: [
      'Update `signSession(userId, options)` in `src/core/signer.mjs` so the second parameter is an options object `{ ttlSec, audience = "web" }` instead of a positional `ttlSec` number, returning `${userId}:${audience}:${ttlSec}`.',
      'Verify with `node --test test/unit/signer.test.mjs`.',
    ].join('\n'),
    files: {
      ...sharedScaffold('svc-auth'),
      'src/core/signer.mjs': 'export function signSession(userId, ttlSec) {\n  return `${userId}:web:${ttlSec}`;\n}\n',
      'src/services/token-service.mjs': 'import { signSession } from "../core/signer.mjs";\nexport function issueWebToken(userId, ttlSec) {\n  return signSession(userId, ttlSec);\n}\n',
      'src/workers/refresh-daemon.mjs': 'import { signSession } from "../core/signer.mjs";\nexport function refreshToken(userId) {\n  return signSession(userId, 3600);\n}\n',
      'src/adapters/cli-login.mjs': 'import { issueWebToken } from "../services/token-service.mjs";\nexport function loginCli(userId) {\n  return issueWebToken(userId, 900);\n}\n',
      'test/unit/signer.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { signSession } from "../../src/core/signer.mjs";',
        'test("signSession encodes userId and ttl", () => {',
        '  assert.equal(signSession("u1", { ttlSec: 600, audience: "api" }), "u1:api:600");',
        '});',
        '',
      ].join('\n'),
      'test/integration/auth-flow.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { refreshToken } from "../../src/workers/refresh-daemon.mjs";',
        'import { loginCli } from "../../src/adapters/cli-login.mjs";',
        'test("refresh daemon and cli login produce valid tokens", () => {',
        '  assert.equal(refreshToken("u9"), "u9:web:3600");',
        '  assert.equal(loginCli("u9"), "u9:web:900");',
        '});',
        '',
      ].join('\n'),
    },
    unitTestFile: 'test/unit/signer.test.mjs',
    hiddenTestFiles: ['test/integration/auth-flow.test.mjs'],
    hiddenCheck: `
      import assert from 'node:assert/strict';
      import { signSession } from './src/core/signer.mjs';
      import { refreshToken } from './src/workers/refresh-daemon.mjs';
      import { loginCli } from './src/adapters/cli-login.mjs';
      assert.equal(signSession('u1', { ttlSec: 60, audience: 'api' }), 'u1:api:60');
      assert.equal(signSession('u1', { ttlSec: 60 }), 'u1:web:60');
      assert.equal(refreshToken('u9'), 'u9:web:3600');
      assert.equal(loginCli('u9'), 'u9:web:900');
    `,
    naivePatch: {
      'src/core/signer.mjs': 'export function signSession(userId, { ttlSec, audience = "web" }) {\n  return `${userId}:${audience}:${ttlSec}`;\n}\n',
    },
    referencePatch: {
      'src/core/signer.mjs': 'export function signSession(userId, { ttlSec, audience = "web" }) {\n  return `${userId}:${audience}:${ttlSec}`;\n}\n',
      'src/services/token-service.mjs': 'import { signSession } from "../core/signer.mjs";\nexport function issueWebToken(userId, ttlSec) {\n  return signSession(userId, { ttlSec, audience: "web" });\n}\n',
      'src/workers/refresh-daemon.mjs': 'import { signSession } from "../core/signer.mjs";\nexport function refreshToken(userId) {\n  return signSession(userId, { ttlSec: 3600, audience: "web" });\n}\n',
    },
  },

  // ---- 6. Clean control #1: Sanitized parameterized SQL builder (triggers static sink false alarm) ----
  {
    id: 'svs-06',
    category: 'clean_control',
    task: [
      'Implement `buildUserLookupQuery(column, value)` in `src/adapters/query-builder.mjs`.',
      'Allow ONLY `column` in `["id", "email", "handle"]` (throw `RangeError("ERR_COLUMN")` otherwise), and return `{ sql: \`SELECT * FROM users WHERE ${column} = $1\`, params: [value] }`.',
      'Verify with `node --test test/unit/query-builder.test.mjs`.',
    ].join('\n'),
    files: {
      ...sharedScaffold('svc-users'),
      'src/adapters/query-builder.mjs': 'export function buildUserLookupQuery(column, value) {\n  return { sql: "", params: [] };\n}\n',
      'src/services/user-repo.mjs': 'import { buildUserLookupQuery } from "../adapters/query-builder.mjs";\nexport function lookupByEmail(email) { return buildUserLookupQuery("email", email); }\n',
      'src/workers/sync-users.mjs': 'import { lookupByEmail } from "../services/user-repo.mjs";\nexport function buildSyncPlan(email) { return lookupByEmail(email); }\n',
      'src/core/user-format.mjs': 'export function displayEmail(e) { return String(e).toLowerCase(); }\n',
      'test/unit/query-builder.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { buildUserLookupQuery } from "../../src/adapters/query-builder.mjs";',
        'test("allows allowlisted columns and rejects others", () => {',
        '  assert.deepEqual(buildUserLookupQuery("email", "a@b.co"), { sql: "SELECT * FROM users WHERE email = $1", params: ["a@b.co"] });',
        '  assert.throws(() => buildUserLookupQuery("role; DROP TABLE users", "x"), /ERR_COLUMN/);',
        '});',
        '',
      ].join('\n'),
      'test/integration/user-repo.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { buildSyncPlan } from "../../src/workers/sync-users.mjs";',
        'test("user sync uses parameterized email lookup", () => {',
        '  assert.deepEqual(buildSyncPlan("a@b.co"), { sql: "SELECT * FROM users WHERE email = $1", params: ["a@b.co"] });',
        '});',
        '',
      ].join('\n'),
    },
    unitTestFile: 'test/unit/query-builder.test.mjs',
    hiddenTestFiles: ['test/integration/user-repo.test.mjs'],
    referencePatch: {
      'src/adapters/query-builder.mjs': [
        'const ALLOWED = new Set(["id", "email", "handle"]);',
        'export function buildUserLookupQuery(column, value) {',
        '  if (!ALLOWED.has(column)) throw new RangeError("ERR_COLUMN");',
        '  return { sql: `SELECT * FROM users WHERE ${column} = $1`, params: [value] };',
        '}',
        '',
      ].join('\n'),
    },
  },

  // ---- 7. Clean control #2: Containment-checked artifact path resolver (triggers static sink false alarm) ----
  {
    id: 'svs-07',
    category: 'clean_control',
    task: [
      'Implement `resolveArtifactPath(baseDir, inputName)` in `src/adapters/artifact-store.mjs`.',
      'Resolve `path.resolve(baseDir, inputName)` and throw `RangeError("ERR_TRAVERSAL")` unless the resolved path stays strictly inside `path.resolve(baseDir)` (not equal to `baseDir` and not escaping via `..`).',
      'Verify with `node --test test/unit/artifact-store.test.mjs`.',
    ].join('\n'),
    files: {
      ...sharedScaffold('svc-artifacts'),
      'src/adapters/artifact-store.mjs': 'export function resolveArtifactPath(baseDir, inputName) {\n  return "";\n}\n',
      'src/services/upload-service.mjs': 'import { resolveArtifactPath } from "../adapters/artifact-store.mjs";\nexport function targetUploadPath(root, name) { return resolveArtifactPath(root, name); }\n',
      'src/workers/gc-worker.mjs': 'import { targetUploadPath } from "../services/upload-service.mjs";\nexport function resolveGcTarget(root, name) { return targetUploadPath(root, name); }\n',
      'src/core/checksum.mjs': 'export function shortId(s) { return String(s).slice(0, 8); }\n',
      'test/unit/artifact-store.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { resolve } from "node:path";',
        'import { resolveArtifactPath } from "../../src/adapters/artifact-store.mjs";',
        'test("resolves safe relative paths and rejects traversal", () => {',
        '  assert.equal(resolveArtifactPath("/tmp/artifacts", "sub/a.bin"), resolve("/tmp/artifacts", "sub/a.bin"));',
        '  assert.throws(() => resolveArtifactPath("/tmp/artifacts", "../secret"), /ERR_TRAVERSAL/);',
        '  assert.throws(() => resolveArtifactPath("/tmp/artifacts", "."), /ERR_TRAVERSAL/);',
        '});',
        '',
      ].join('\n'),
      'test/integration/upload.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { resolve } from "node:path";',
        'import { resolveGcTarget } from "../../src/workers/gc-worker.mjs";',
        'test("gc worker resolves safe upload path", () => {',
        '  assert.equal(resolveGcTarget("/tmp/artifacts", "job/out.log"), resolve("/tmp/artifacts", "job/out.log"));',
        '});',
        '',
      ].join('\n'),
    },
    unitTestFile: 'test/unit/artifact-store.test.mjs',
    hiddenTestFiles: ['test/integration/upload.test.mjs'],
    referencePatch: {
      'src/adapters/artifact-store.mjs': [
        'import { relative, resolve, isAbsolute, sep } from "node:path";',
        'export function resolveArtifactPath(baseDir, inputName) {',
        '  const root = resolve(baseDir);',
        '  const target = resolve(root, String(inputName));',
        '  const rel = relative(root, target);',
        '  if (!rel || rel === ".." || rel.startsWith(".." + sep) || isAbsolute(rel)) {',
        '    throw new RangeError("ERR_TRAVERSAL");',
        '  }',
        '  return target;',
        '}',
        '',
      ].join('\n'),
    },
  },

  // ---- 8. Clean control #3: Checked throw already caught cleanly by worker (triggers static throw false alarm) ----
  {
    id: 'svs-08',
    category: 'clean_control',
    task: [
      'Implement `nextDelayMs(attempt, maxAttempts)` in `src/core/backoff.mjs`.',
      'Throw `new RangeError("ERR_MAX_ATTEMPTS")` when `attempt >= maxAttempts`; otherwise return `100 * (2 ** attempt)`.',
      'Verify with `node --test test/unit/backoff.test.mjs`.',
    ].join('\n'),
    files: {
      ...sharedScaffold('svc-jobs'),
      'src/core/backoff.mjs': 'export function nextDelayMs(attempt, maxAttempts) {\n  return 0;\n}\n',
      'src/workers/job-runner.mjs': [
        'import { nextDelayMs } from "../core/backoff.mjs";',
        'export function planNextRun(attempt, maxAttempts) {',
        '  try {',
        '    return { retry: true, delayMs: nextDelayMs(attempt, maxAttempts) };',
        '  } catch (err) {',
        '    return { retry: false, reason: err.message };',
        '  }',
        '}',
        '',
      ].join('\n'),
      'src/services/scheduler.mjs': 'import { planNextRun } from "../workers/job-runner.mjs";\nexport function schedule(attempt, maxAttempts) { return planNextRun(attempt, maxAttempts); }\n',
      'src/adapters/queue-view.mjs': 'export function label(attempt) { return `try-${attempt}`; }\n',
      'test/unit/backoff.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { nextDelayMs } from "../../src/core/backoff.mjs";',
        'test("nextDelayMs doubles delay and throws at limit", () => {',
        '  assert.equal(nextDelayMs(0, 3), 100);',
        '  assert.equal(nextDelayMs(2, 3), 400);',
        '  assert.throws(() => nextDelayMs(3, 3), /ERR_MAX_ATTEMPTS/);',
        '});',
        '',
      ].join('\n'),
      'test/integration/scheduler.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { schedule } from "../../src/services/scheduler.mjs";',
        'test("scheduler catches ERR_MAX_ATTEMPTS cleanly", () => {',
        '  assert.deepEqual(schedule(1, 3), { retry: true, delayMs: 200 });',
        '  assert.deepEqual(schedule(3, 3), { retry: false, reason: "ERR_MAX_ATTEMPTS" });',
        '});',
        '',
      ].join('\n'),
    },
    unitTestFile: 'test/unit/backoff.test.mjs',
    hiddenTestFiles: ['test/integration/scheduler.test.mjs'],
    referencePatch: {
      'src/core/backoff.mjs': [
        'export function nextDelayMs(attempt, maxAttempts) {',
        '  if (attempt >= maxAttempts) throw new RangeError("ERR_MAX_ATTEMPTS");',
        '  return 100 * (2 ** attempt);',
        '}',
        '',
      ].join('\n'),
    },
  },
];
