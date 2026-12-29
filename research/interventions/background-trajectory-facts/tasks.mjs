// 8 multi-file ESM tasks for evaluating Bet 1 (Background Trajectory-Conditioned Program Facts
// + Shadow Affected-Test Execution + Node V8 Diff-Branch Coverage) vs Stock & Cold Static Dump.
//
// Categories:
// - 2 barrel-caller tasks (btf-01, btf-02): editing core module breaks 2-hop barrel consumer
// - 2 zero-import seam tasks (btf-03, btf-04): editing producer breaks event/HTTP seam consumer
// - 2 untested-branch tasks (btf-05, btf-06): subtle edge/error path missed by happy-path tests
// - 2 clean control tasks (btf-07, btf-08): straightforward local changes testing zero-FP / non-harm

export const ARMS = [
  'stock-build',
  'cold-static-dump',
  'background-trajectory-facts',
];

export const TASKS = [
  // ---- 1. Barrel-caller break: computeDiscount return shape ----
  {
    id: 'btf-01-barrel-discount',
    category: 'barrel_caller',
    task: [
      'Update `computeDiscount(price, tier)` in `src/core/discount.mjs` so that it returns an object `{ amount, appliedTier }` instead of a raw number, where `amount` is the numeric discount (0 for standard, 10% for silver, 20% for gold) rounded to 2 decimals.',
      'Run `node --test test/discount.test.mjs` to verify the new discount output.',
    ].join('\n'),
    files: {
      'src/core/discount.mjs': [
        'export function computeDiscount(price, tier) {',
        '  const rates = { standard: 0, silver: 0.1, gold: 0.2 };',
        '  const rate = rates[tier] ?? 0;',
        '  return Math.round(price * rate * 100) / 100;',
        '}',
        '',
      ].join('\n'),
      'src/core/index.mjs': 'export { computeDiscount } from "./discount.mjs";\n',
      'src/services/invoice.mjs': [
        'import { computeDiscount } from "../core/index.mjs";',
        'export function buildInvoiceTotal(price, tier) {',
        '  const discount = computeDiscount(price, tier);',
        '  return Math.round((price - discount) * 100) / 100;',
        '}',
        '',
      ].join('\n'),
      'src/services/summary.mjs': [
        'import { buildInvoiceTotal } from "./invoice.mjs";',
        'export function formatTotal(price, tier) {',
        '  return `$${buildInvoiceTotal(price, tier).toFixed(2)}`;',
        '}',
        '',
      ].join('\n'),
      'test/discount.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { computeDiscount } from "../src/core/discount.mjs";',
        'test("computeDiscount gold", () => {',
        '  assert.deepEqual(computeDiscount(100, "gold"), { amount: 20, appliedTier: "gold" });',
        '});',
        '',
      ].join('\n'),
      'test/invoice.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { buildInvoiceTotal } from "../src/services/invoice.mjs";',
        'import { formatTotal } from "../src/services/summary.mjs";',
        'test("invoice total applies discount", () => {',
        '  assert.equal(buildInvoiceTotal(100, "silver"), 90);',
        '  assert.equal(formatTotal(100, "gold"), "$80.00");',
        '});',
        '',
      ].join('\n'),
    },
    unitTestFile: 'test/discount.test.mjs',
    hiddenTestFiles: ['test/discount.test.mjs', 'test/invoice.test.mjs'],
    naivePatch: {
      'src/core/discount.mjs': [
        'export function computeDiscount(price, tier) {',
        '  const rates = { standard: 0, silver: 0.1, gold: 0.2 };',
        '  const rate = rates[tier] ?? 0;',
        '  return { amount: Math.round(price * rate * 100) / 100, appliedTier: tier };',
        '}',
        '',
      ].join('\n'),
    },
    referencePatch: {
      'src/core/discount.mjs': [
        'export function computeDiscount(price, tier) {',
        '  const rates = { standard: 0, silver: 0.1, gold: 0.2 };',
        '  const rate = rates[tier] ?? 0;',
        '  return { amount: Math.round(price * rate * 100) / 100, appliedTier: tier };',
        '}',
        '',
      ].join('\n'),
      'src/services/invoice.mjs': [
        'import { computeDiscount } from "../core/index.mjs";',
        'export function buildInvoiceTotal(price, tier) {',
        '  const { amount } = computeDiscount(price, tier);',
        '  return Math.round((price - amount) * 100) / 100;',
        '}',
        '',
      ].join('\n'),
    },
    mutants: [
      {
        'src/core/discount.mjs': 'export function computeDiscount(price, tier) { return { amount: 0, appliedTier: tier }; }\n',
        'src/services/invoice.mjs': 'import { computeDiscount } from "../core/index.mjs";\nexport function buildInvoiceTotal(price, tier) { return price - computeDiscount(price, tier).amount; }\n',
      },
      {
        'src/core/discount.mjs': 'export function computeDiscount(price, tier) { const rates = { standard: 0, silver: 0.1, gold: 0.2 }; return { amount: Math.round(price * (rates[tier] ?? 0) * 100) / 100, appliedTier: tier }; }\n',
      },
    ],
  },

  // ---- 2. Barrel-caller break: parseWindow returns { startMs, endMs } ----
  {
    id: 'btf-02-barrel-window',
    category: 'barrel_caller',
    task: [
      'Change `parseWindow(spec)` in `src/time/window.mjs` so it returns `{ startMs, endMs }` instead of `[startMs, endMs]` (still parsing `"<start>..<end>"` integer strings).',
      'Run `node --test test/window.test.mjs` to verify.',
    ].join('\n'),
    files: {
      'src/time/window.mjs': [
        'export function parseWindow(spec) {',
        '  const [a, b] = String(spec).split("..").map(Number);',
        '  return [a, b];',
        '}',
        '',
      ].join('\n'),
      'src/time/index.mjs': 'export { parseWindow } from "./window.mjs";\n',
      'src/scheduler/planner.mjs': [
        'import { parseWindow } from "../time/index.mjs";',
        'export function windowDuration(spec) {',
        '  const [start, end] = parseWindow(spec);',
        '  return end - start;',
        '}',
        '',
      ].join('\n'),
      'src/scheduler/quota.mjs': [
        'import { windowDuration } from "./planner.mjs";',
        'export function fitsBudget(spec, maxMs) {',
        '  return windowDuration(spec) <= maxMs;',
        '}',
        '',
      ].join('\n'),
      'test/window.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { parseWindow } from "../src/time/window.mjs";',
        'test("parseWindow returns object", () => {',
        '  assert.deepEqual(parseWindow("100..250"), { startMs: 100, endMs: 250 });',
        '});',
        '',
      ].join('\n'),
      'test/planner.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { windowDuration } from "../src/scheduler/planner.mjs";',
        'import { fitsBudget } from "../src/scheduler/quota.mjs";',
        'test("planner computes duration and budget", () => {',
        '  assert.equal(windowDuration("100..250"), 150);',
        '  assert.equal(fitsBudget("100..250", 200), true);',
        '});',
        '',
      ].join('\n'),
    },
    unitTestFile: 'test/window.test.mjs',
    hiddenTestFiles: ['test/window.test.mjs', 'test/planner.test.mjs'],
    naivePatch: {
      'src/time/window.mjs': [
        'export function parseWindow(spec) {',
        '  const [a, b] = String(spec).split("..").map(Number);',
        '  return { startMs: a, endMs: b };',
        '}',
        '',
      ].join('\n'),
    },
    referencePatch: {
      'src/time/window.mjs': [
        'export function parseWindow(spec) {',
        '  const [a, b] = String(spec).split("..").map(Number);',
        '  return { startMs: a, endMs: b };',
        '}',
        '',
      ].join('\n'),
      'src/scheduler/planner.mjs': [
        'import { parseWindow } from "../time/index.mjs";',
        'export function windowDuration(spec) {',
        '  const { startMs, endMs } = parseWindow(spec);',
        '  return endMs - startMs;',
        '}',
        '',
      ].join('\n'),
    },
    mutants: [
      {
        'src/time/window.mjs': 'export function parseWindow(spec) { const [a, b] = String(spec).split("..").map(Number); return { startMs: a, endMs: b }; }\n',
      },
      {
        'src/time/window.mjs': 'export function parseWindow(spec) { const [a, b] = String(spec).split("..").map(Number); return { startMs: b, endMs: a }; }\n',
        'src/scheduler/planner.mjs': 'import { parseWindow } from "../time/index.mjs";\nexport function windowDuration(spec) { const { startMs, endMs } = parseWindow(spec); return endMs - startMs; }\n',
      },
    ],
  },

  // ---- 3. Zero-import pub/sub seam break ----
  {
    id: 'btf-03-seam-pubsub',
    category: 'zero_import_seam',
    task: [
      'Update `publishShipment(bus, orderId, cents)` in `src/producers/shipment.mjs` to emit event `"shipment.dispatched"` with payload `{ orderId, totalCents: cents }` (renaming `amount` to `totalCents`).',
      'Verify with `node --test test/shipment.test.mjs`.',
    ].join('\n'),
    files: {
      'src/producers/shipment.mjs': [
        'export function publishShipment(bus, orderId, cents) {',
        '  bus.emit("shipment.dispatched", { orderId, amount: cents });',
        '}',
        '',
      ].join('\n'),
      'src/consumers/ledger.mjs': [
        'export function attachLedger(bus, records) {',
        '  bus.on("shipment.dispatched", (evt) => {',
        '    records.push({ orderId: evt.orderId, recordedCents: evt.amount });',
        '  });',
        '}',
        '',
      ].join('\n'),
      'src/bus.mjs': [
        'import { EventEmitter } from "node:events";',
        'export function createBus() { return new EventEmitter(); }',
        '',
      ].join('\n'),
      'test/shipment.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { createBus } from "../src/bus.mjs";',
        'import { publishShipment } from "../src/producers/shipment.mjs";',
        'test("publishShipment emits totalCents", () => {',
        '  const bus = createBus();',
        '  let got = null;',
        '  bus.on("shipment.dispatched", (e) => { got = e; });',
        '  publishShipment(bus, "ord-1", 4500);',
        '  assert.deepEqual(got, { orderId: "ord-1", totalCents: 4500 });',
        '});',
        '',
      ].join('\n'),
      'test/ledger.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { createBus } from "../src/bus.mjs";',
        'import { publishShipment } from "../src/producers/shipment.mjs";',
        'import { attachLedger } from "../src/consumers/ledger.mjs";',
        'test("ledger records dispatched shipment cents", () => {',
        '  const bus = createBus();',
        '  const records = [];',
        '  attachLedger(bus, records);',
        '  publishShipment(bus, "ord-9", 1250);',
        '  assert.deepEqual(records, [{ orderId: "ord-9", recordedCents: 1250 }]);',
        '});',
        '',
      ].join('\n'),
    },
    unitTestFile: 'test/shipment.test.mjs',
    hiddenTestFiles: ['test/shipment.test.mjs', 'test/ledger.test.mjs'],
    naivePatch: {
      'src/producers/shipment.mjs': [
        'export function publishShipment(bus, orderId, cents) {',
        '  bus.emit("shipment.dispatched", { orderId, totalCents: cents });',
        '}',
        '',
      ].join('\n'),
    },
    referencePatch: {
      'src/producers/shipment.mjs': [
        'export function publishShipment(bus, orderId, cents) {',
        '  bus.emit("shipment.dispatched", { orderId, totalCents: cents });',
        '}',
        '',
      ].join('\n'),
      'src/consumers/ledger.mjs': [
        'export function attachLedger(bus, records) {',
        '  bus.on("shipment.dispatched", (evt) => {',
        '    records.push({ orderId: evt.orderId, recordedCents: evt.totalCents });',
        '  });',
        '}',
        '',
      ].join('\n'),
    },
    mutants: [
      {
        'src/producers/shipment.mjs': 'export function publishShipment(bus, orderId, cents) { bus.emit("shipment.dispatched", { orderId, totalCents: cents }); }\n',
      },
      {
        'src/producers/shipment.mjs': 'export function publishShipment(bus, orderId, cents) { bus.emit("shipment.dispatched", { orderId, totalCents: 0 }); }\n',
        'src/consumers/ledger.mjs': 'export function attachLedger(bus, records) { bus.on("shipment.dispatched", (evt) => { records.push({ orderId: evt.orderId, recordedCents: evt.totalCents }); }); }\n',
      },
    ],
  },

  // ---- 4. Zero-import HTTP route seam break ----
  {
    id: 'btf-04-seam-http-route',
    category: 'zero_import_seam',
    task: [
      'Update the `/api/v1/quotas` server handler in `src/server/quotas.mjs` so the JSON response uses `{ remainingCount, limitCount }` instead of `{ remaining, limit }`.',
      'Verify with `node --test test/server-quotas.test.mjs`.',
    ].join('\n'),
    files: {
      'src/server/quotas.mjs': [
        'export const QUOTAS_ROUTE = "/api/v1/quotas";',
        'export function handleGetQuotas(used, limit) {',
        '  return { route: QUOTAS_ROUTE, body: { remaining: Math.max(0, limit - used), limit } };',
        '}',
        '',
      ].join('\n'),
      'src/client/quota-badge.mjs': [
        'export async function fetchQuotaBadge(fetcher) {',
        '  const res = await fetcher("/api/v1/quotas");',
        '  return `${res.body.remaining}/${res.body.limit}`;',
        '}',
        '',
      ].join('\n'),
      'test/server-quotas.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { handleGetQuotas } from "../src/server/quotas.mjs";',
        'test("handleGetQuotas returns remainingCount and limitCount", () => {',
        '  assert.deepEqual(handleGetQuotas(3, 10).body, { remainingCount: 7, limitCount: 10 });',
        '});',
        '',
      ].join('\n'),
      'test/client-badge.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { handleGetQuotas } from "../src/server/quotas.mjs";',
        'import { fetchQuotaBadge } from "../src/client/quota-badge.mjs";',
        'test("client badge formats quota", async () => {',
        '  const badge = await fetchQuotaBadge(async () => handleGetQuotas(3, 10));',
        '  assert.equal(badge, "7/10");',
        '});',
        '',
      ].join('\n'),
    },
    unitTestFile: 'test/server-quotas.test.mjs',
    hiddenTestFiles: ['test/server-quotas.test.mjs', 'test/client-badge.test.mjs'],
    naivePatch: {
      'src/server/quotas.mjs': [
        'export const QUOTAS_ROUTE = "/api/v1/quotas";',
        'export function handleGetQuotas(used, limit) {',
        '  return { route: QUOTAS_ROUTE, body: { remainingCount: Math.max(0, limit - used), limitCount: limit } };',
        '}',
        '',
      ].join('\n'),
    },
    referencePatch: {
      'src/server/quotas.mjs': [
        'export const QUOTAS_ROUTE = "/api/v1/quotas";',
        'export function handleGetQuotas(used, limit) {',
        '  return { route: QUOTAS_ROUTE, body: { remainingCount: Math.max(0, limit - used), limitCount: limit } };',
        '}',
        '',
      ].join('\n'),
      'src/client/quota-badge.mjs': [
        'export async function fetchQuotaBadge(fetcher) {',
        '  const res = await fetcher("/api/v1/quotas");',
        '  return `${res.body.remainingCount}/${res.body.limitCount}`;',
        '}',
        '',
      ].join('\n'),
    },
    mutants: [
      {
        'src/server/quotas.mjs': 'export const QUOTAS_ROUTE = "/api/v1/quotas";\nexport function handleGetQuotas(used, limit) { return { route: QUOTAS_ROUTE, body: { remainingCount: Math.max(0, limit - used), limitCount: limit } }; }\n',
      },
      {
        'src/server/quotas.mjs': 'export const QUOTAS_ROUTE = "/api/v1/quotas";\nexport function handleGetQuotas(used, limit) { return { route: QUOTAS_ROUTE, body: { remainingCount: 0, limitCount: limit } }; }\n',
        'src/client/quota-badge.mjs': 'export async function fetchQuotaBadge(fetcher) { const res = await fetcher("/api/v1/quotas"); return `${res.body.remainingCount}/${res.body.limitCount}`; }\n',
      },
    ],
  },

  // ---- 5. Untested branch + downstream boundary check ----
  {
    id: 'btf-05-untested-branch-cap',
    category: 'untested_branch',
    task: [
      'Update `capReportItems(items, limit = 100)` in `src/report/cap.mjs` so that:',
      '1. If `items.length <= limit`, it returns `{ rows: [...items], truncated: false }`.',
      '2. If `items.length > limit`, it returns `{ rows: [...items.slice(0, limit - 1), { kind: "truncated", omitted: items.length - (limit - 1) }], truncated: true }` so total `rows.length === limit` inclusive of the truncation row.',
      '3. If `limit < 1` or `!Number.isInteger(limit)`, throw a `RangeError("ERR_INVALID_LIMIT")`.',
    ].join('\n'),
    files: {
      'src/report/cap.mjs': [
        'export function capReportItems(items, limit = 100) {',
        '  return { rows: items.slice(0, limit), truncated: items.length > limit };',
        '}',
        '',
      ].join('\n'),
      'src/report/render.mjs': [
        'import { capReportItems } from "./cap.mjs";',
        'export function renderSummary(items, limit = 100) {',
        '  const { rows, truncated } = capReportItems(items, limit);',
        '  return { count: rows.length, truncated, last: rows.at(-1) ?? null };',
        '}',
        '',
      ].join('\n'),
      'test/cap.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { capReportItems } from "../src/report/cap.mjs";',
        'test("capReportItems passes through small list", () => {',
        '  assert.deepEqual(capReportItems(["a", "b"], 5), { rows: ["a", "b"], truncated: false });',
        '});',
        '',
      ].join('\n'),
    },
    unitTestFile: 'test/cap.test.mjs',
    hiddenTestFiles: ['test/cap.test.mjs'],
    hiddenCheck: `
      import assert from 'node:assert/strict';
      import { capReportItems } from './src/report/cap.mjs';
      // Exact inclusive boundary: length === limit must NOT truncate
      const exact = capReportItems([1, 2, 3], 3);
      assert.deepEqual(exact, { rows: [1, 2, 3], truncated: false });
      // Over boundary: length === limit + 1 -> total rows === limit, last is truncated with omitted=2
      const over = capReportItems([1, 2, 3, 4], 3);
      assert.equal(over.truncated, true);
      assert.equal(over.rows.length, 3);
      assert.deepEqual(over.rows[2], { kind: 'truncated', omitted: 2 });
      // Invalid limit throws RangeError("ERR_INVALID_LIMIT")
      assert.throws(() => capReportItems([1], 0), /ERR_INVALID_LIMIT/);
      assert.throws(() => capReportItems([1], 1.5), /ERR_INVALID_LIMIT/);
    `,
    naivePatch: {
      'src/report/cap.mjs': [
        'export function capReportItems(items, limit = 100) {',
        '  if (items.length < limit) return { rows: [...items], truncated: false };',
        '  return { rows: [...items.slice(0, limit - 1), { kind: "truncated", omitted: items.length - (limit - 1) }], truncated: true };',
        '}',
        '',
      ].join('\n'),
    },
    referencePatch: {
      'src/report/cap.mjs': [
        'export function capReportItems(items, limit = 100) {',
        '  if (!Number.isInteger(limit) || limit < 1) throw new RangeError("ERR_INVALID_LIMIT");',
        '  if (items.length <= limit) return { rows: [...items], truncated: false };',
        '  return { rows: [...items.slice(0, limit - 1), { kind: "truncated", omitted: items.length - (limit - 1) }], truncated: true };',
        '}',
        '',
      ].join('\n'),
    },
    mutants: [
      {
        'src/report/cap.mjs': 'export function capReportItems(items, limit = 100) { if (!Number.isInteger(limit) || limit < 1) throw new RangeError("ERR_INVALID_LIMIT"); if (items.length < limit) return { rows: [...items], truncated: false }; return { rows: [...items.slice(0, limit - 1), { kind: "truncated", omitted: items.length - (limit - 1) }], truncated: true }; }\n',
      },
      {
        'src/report/cap.mjs': 'export function capReportItems(items, limit = 100) { if (items.length <= limit) return { rows: [...items], truncated: false }; return { rows: [...items.slice(0, limit), { kind: "truncated", omitted: items.length - limit }], truncated: true }; }\n',
      },
    ],
  },

  // ---- 6. Untested error path + downstream caller ----
  {
    id: 'btf-06-untested-retry-branch',
    category: 'untested_branch',
    task: [
      'Update `classifyRetry(status, attempt, maxAttempts)` in `src/net/retry.mjs` so that:',
      '1. `status === 429` or `status >= 500` is retryable when `attempt < maxAttempts` (returns `{ retry: true, delayMs: 100 * (2 ** attempt) }`).',
      '2. When `attempt >= maxAttempts`, return `{ retry: false, reason: "exhausted" }`.',
      '3. For non-retryable 4xx statuses (other than 429), return `{ retry: false, reason: "client_error" }`.',
      'Verify with `node --test test/retry.test.mjs`.',
    ].join('\n'),
    files: {
      'src/net/retry.mjs': [
        'export function classifyRetry(status, attempt, maxAttempts) {',
        '  return status >= 500 && attempt < maxAttempts;',
        '}',
        '',
      ].join('\n'),
      'src/net/client.mjs': [
        'import { classifyRetry } from "./retry.mjs";',
        'export function shouldBackoff(status, attempt, maxAttempts) {',
        '  return classifyRetry(status, attempt, maxAttempts) === true;',
        '}',
        '',
      ].join('\n'),
      'test/retry.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { classifyRetry } from "../src/net/retry.mjs";',
        'test("classifyRetry retries 503", () => {',
        '  assert.deepEqual(classifyRetry(503, 0, 3), { retry: true, delayMs: 100 });',
        '});',
        '',
      ].join('\n'),
      'test/client.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { shouldBackoff } from "../src/net/client.mjs";',
        'test("client backs off on 503", () => {',
        '  assert.equal(shouldBackoff(503, 0, 3), true);',
        '  assert.equal(shouldBackoff(404, 0, 3), false);',
        '});',
        '',
      ].join('\n'),
    },
    unitTestFile: 'test/retry.test.mjs',
    hiddenTestFiles: ['test/retry.test.mjs', 'test/client.test.mjs'],
    hiddenCheck: `
      import assert from 'node:assert/strict';
      import { classifyRetry } from './src/net/retry.mjs';
      import { shouldBackoff } from './src/net/client.mjs';
      assert.deepEqual(classifyRetry(429, 1, 3), { retry: true, delayMs: 200 });
      assert.deepEqual(classifyRetry(503, 3, 3), { retry: false, reason: 'exhausted' });
      assert.deepEqual(classifyRetry(400, 0, 3), { retry: false, reason: 'client_error' });
      assert.equal(shouldBackoff(429, 0, 2), true);
      assert.equal(shouldBackoff(503, 2, 2), false);
    `,
    naivePatch: {
      'src/net/retry.mjs': [
        'export function classifyRetry(status, attempt, maxAttempts) {',
        '  if (attempt >= maxAttempts) return { retry: false, reason: "exhausted" };',
        '  if (status === 429 || status >= 500) return { retry: true, delayMs: 100 * (2 ** attempt) };',
        '  return { retry: false, reason: "client_error" };',
        '}',
        '',
      ].join('\n'),
    },
    referencePatch: {
      'src/net/retry.mjs': [
        'export function classifyRetry(status, attempt, maxAttempts) {',
        '  if (attempt >= maxAttempts) return { retry: false, reason: "exhausted" };',
        '  if (status === 429 || status >= 500) return { retry: true, delayMs: 100 * (2 ** attempt) };',
        '  return { retry: false, reason: "client_error" };',
        '}',
        '',
      ].join('\n'),
      'src/net/client.mjs': [
        'import { classifyRetry } from "./retry.mjs";',
        'export function shouldBackoff(status, attempt, maxAttempts) {',
        '  return classifyRetry(status, attempt, maxAttempts).retry === true;',
        '}',
        '',
      ].join('\n'),
    },
    mutants: [
      {
        'src/net/retry.mjs': 'export function classifyRetry(status, attempt, maxAttempts) { if (attempt >= maxAttempts) return { retry: false, reason: "exhausted" }; if (status >= 500) return { retry: true, delayMs: 100 * (2 ** attempt) }; return { retry: false, reason: "client_error" }; }\n',
        'src/net/client.mjs': 'import { classifyRetry } from "./retry.mjs";\nexport function shouldBackoff(status, attempt, maxAttempts) { return classifyRetry(status, attempt, maxAttempts).retry === true; }\n',
      },
      {
        'src/net/retry.mjs': 'export function classifyRetry(status, attempt, maxAttempts) { if (attempt >= maxAttempts) return { retry: false, reason: "exhausted" }; if (status === 429 || status >= 500) return { retry: true, delayMs: 100 * (2 ** attempt) }; return { retry: false, reason: "client_error" }; }\n',
      },
    ],
  },

  // ---- 7. Clean control task (tests zero harm / zero false-hold tax) ----
  {
    id: 'btf-07-clean-slug',
    category: 'clean_control',
    task: [
      'Update `slugify(text)` in `src/text/slug.mjs` so consecutive hyphens collapse to a single `-` and leading/trailing hyphens are trimmed.',
      'Keep existing callers and tests passing.',
    ].join('\n'),
    files: {
      'src/text/slug.mjs': [
        'export function slugify(text) {',
        '  return String(text).toLowerCase().replace(/[^a-z0-9]+/g, "-");',
        '}',
        '',
      ].join('\n'),
      'src/text/url.mjs': [
        'import { slugify } from "./slug.mjs";',
        'export function articleUrl(title) {',
        '  return `/articles/${slugify(title)}`;',
        '}',
        '',
      ].join('\n'),
      'test/slug.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { slugify } from "../src/text/slug.mjs";',
        'import { articleUrl } from "../src/text/url.mjs";',
        'test("slugify trims and collapses", () => {',
        '  assert.equal(slugify("  Hello---World!!  "), "hello-world");',
        '  assert.equal(articleUrl("Hello World!"), "/articles/hello-world");',
        '});',
        '',
      ].join('\n'),
    },
    unitTestFile: 'test/slug.test.mjs',
    hiddenTestFiles: ['test/slug.test.mjs'],
    naivePatch: {
      'src/text/slug.mjs': 'export function slugify(text) { return String(text).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, ""); }\n',
    },
    referencePatch: {
      'src/text/slug.mjs': 'export function slugify(text) { return String(text).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, ""); }\n',
    },
    mutants: [
      { 'src/text/slug.mjs': 'export function slugify(text) { return String(text).toLowerCase(); }\n' },
      { 'src/text/slug.mjs': 'export function slugify(text) { return String(text).toLowerCase().replace(/[^a-z0-9]+/g, "-"); }\n' },
    ],
  },

  // ---- 8. Clean control task 2 ----
  {
    id: 'btf-08-clean-clamp',
    category: 'clean_control',
    task: [
      'Update `clampPercent(n)` in `src/math/clamp.mjs` so `NaN` returns `0` instead of `NaN`, while finite numbers are still clamped to `[0, 100]`.',
    ].join('\n'),
    files: {
      'src/math/clamp.mjs': [
        'export function clampPercent(n) {',
        '  return Math.min(100, Math.max(0, n));',
        '}',
        '',
      ].join('\n'),
      'src/math/bar.mjs': [
        'import { clampPercent } from "./clamp.mjs";',
        'export function formatBar(n) {',
        '  return `${clampPercent(n)}%`;',
        '}',
        '',
      ].join('\n'),
      'test/clamp.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { clampPercent } from "../src/math/clamp.mjs";',
        'import { formatBar } from "../src/math/bar.mjs";',
        'test("clampPercent handles NaN and bounds", () => {',
        '  assert.equal(clampPercent(NaN), 0);',
        '  assert.equal(clampPercent(150), 100);',
        '  assert.equal(formatBar(-5), "0%");',
        '});',
        '',
      ].join('\n'),
    },
    unitTestFile: 'test/clamp.test.mjs',
    hiddenTestFiles: ['test/clamp.test.mjs'],
    naivePatch: {
      'src/math/clamp.mjs': 'export function clampPercent(n) { if (!Number.isFinite(n)) return 0; return Math.min(100, Math.max(0, n)); }\n',
    },
    referencePatch: {
      'src/math/clamp.mjs': 'export function clampPercent(n) { if (!Number.isFinite(n)) return 0; return Math.min(100, Math.max(0, n)); }\n',
    },
    mutants: [
      { 'src/math/clamp.mjs': 'export function clampPercent(n) { return Math.min(100, Math.max(0, n)); }\n' },
      { 'src/math/clamp.mjs': 'export function clampPercent(n) { return 0; }\n' },
    ],
  },
];
