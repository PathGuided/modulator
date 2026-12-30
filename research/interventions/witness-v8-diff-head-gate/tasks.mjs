// 10 realistic 10-file brownfield saved-build witness contracts for Study 3 v2
// (Language-Agnostic Smart Clean-HEAD Differential Witness Gate).
// - Neutral IDs (`wvg-01`..`wvg-10`), zero label leakage in paths, git history, or specs.
// - 4 failing builds (`wvg-01`..`wvg-02` refactor regressions; `wvg-03`..`wvg-04` new-feature defects
//   with newly added option keys that naive HEAD gating falsely drops while smart HEAD keeps).
// - 6 clean builds (`wvg-05`..`wvg-10`): 100% compliant with EVERY clause of their own spec
//   (verified by independent exhaustive property oracles in `check.mjs`), embedded in 10-file
//   brownfield repos with pre-existing HEAD quirks in the touched subsystem.

function brownfieldScaffold(name) {
  return {
    'package.json': JSON.stringify({ name, type: 'module' }, null, 2),
    'src/contracts/version.mjs': 'export const API_VERSION = "3.1.0";\n',
    'src/contracts/codes.mjs': 'export const OK = "OK";\nexport const INVALID = "INVALID";\n',
    'src/adapters/log.mjs': 'export function info(msg) { return `[INFO] ${msg}`; }\n',
    'src/adapters/env.mjs': 'export function envFlag(env, k) { return env?.[k] === "1"; }\n',
    'src/services/health.mjs': 'import { API_VERSION } from "../contracts/version.mjs";\nexport function ping() { return { ok: true, v: API_VERSION }; }\n',
    'src/workers/heartbeat.mjs': 'import { ping } from "../services/health.mjs";\nexport function beat() { return ping().ok; }\n',
  };
}

export const CLEAN_BUILDS = {
  clamp: {
    baseFiles: {
      ...brownfieldScaffold('svc-math'),
      'src/core/range.mjs': [
        'export function clampRange(value, min, max) {',
        '  if (min > max) throw new RangeError("ERR_RANGE_ORDER");',
        '  if (value < min) return min;',
        '  if (value > max) return max;',
        '  return value;',
        '}',
        '',
      ].join('\n'),
      'src/services/slider.mjs': 'import { clampRange } from "../core/range.mjs";\nexport function boundPercent(p) { return clampRange(p, 0, 100); }\n',
      'test/range.test.mjs': 'import assert from "node:assert/strict";\nimport test from "node:test";\nimport { clampRange } from "../src/core/range.mjs";\ntest("clamp interior and min", () => {\n  assert.equal(clampRange(5, 0, 10), 5);\n  assert.equal(clampRange(-3, 0, 10), 0);\n});\n',
    },
    candidatePatch: {
      'src/core/range.mjs': [
        'export function clampRange(value, min, max) {',
        '  if (min > max) throw new RangeError("ERR_RANGE_ORDER");',
        '  const lower = value < min ? min : value;',
        '  return lower > max ? max : lower;',
        '}',
        '',
      ].join('\n'),
    },
  },

  window: {
    baseFiles: {
      ...brownfieldScaffold('svc-metrics'),
      'src/core/window.mjs': [
        'export function slidingTotal(nums, size) {',
        '  if (size <= 0 || size > nums.length) return [];',
        '  const out = [];',
        '  for (let i = 0; i <= nums.length - size; i += 1) {',
        '    let sum = 0;',
        '    for (let j = i; j < i + size; j += 1) sum += nums[j];',
        '    out.push(sum);',
        '  }',
        '  return out;',
        '}',
        '',
      ].join('\n'),
      'src/services/rollup.mjs': 'import { slidingTotal } from "../core/window.mjs";\nexport function pairSums(xs) { return slidingTotal(xs, 2); }\n',
      'test/window.test.mjs': 'import assert from "node:assert/strict";\nimport test from "node:test";\nimport { slidingTotal } from "../src/core/window.mjs";\ntest("window of 2", () => {\n  assert.deepEqual(slidingTotal([1, 2, 3, 4], 2), [3, 5, 7]);\n});\n',
    },
    candidatePatch: {
      'src/core/window.mjs': [
        'export function slidingTotal(nums, size) {',
        '  if (size <= 0 || size > nums.length) return [];',
        '  const out = [];',
        '  let sum = 0;',
        '  for (let i = 0; i < nums.length; i += 1) {',
        '    sum += nums[i];',
        '    if (i >= size) sum -= nums[i - size];',
        '    if (i >= size - 1) out.push(sum);',
        '  }',
        '  return out;',
        '}',
        '',
      ].join('\n'),
    },
  },

  invoice: {
    baseFiles: {
      ...brownfieldScaffold('svc-invoice'),
      'src/core/invoice.mjs': [
        'export function calcInvoice(items, { taxRate = 0, shippingCents = 0 } = {}) {',
        '  const subtotal = items.reduce((s, it) => s + it.priceCents, 0);',
        '  const tax = Math.round(subtotal * taxRate);',
        '  return { subtotal, tax, total: subtotal + tax + shippingCents };',
        '}',
        '',
      ].join('\n'),
      'src/services/checkout.mjs': 'import { calcInvoice } from "../core/invoice.mjs";\nexport function quote(items) { return calcInvoice(items, { taxRate: 0.1 }); }\n',
      'test/invoice.test.mjs': 'import assert from "node:assert/strict";\nimport test from "node:test";\nimport { calcInvoice } from "../src/core/invoice.mjs";\ntest("basic invoice", () => {\n  assert.deepEqual(calcInvoice([{ priceCents: 1000, category: "books" }], { taxRate: 0.1 }), { subtotal: 1000, tax: 100, total: 1100 });\n});\n',
    },
    candidatePatch: {
      'src/core/invoice.mjs': [
        'export function calcInvoice(items, { taxRate = 0, shippingCents = 0, exemptCategories = [] } = {}) {',
        '  const exempt = new Set(exemptCategories);',
        '  const subtotal = items.reduce((s, it) => s + it.priceCents, 0);',
        '  const taxableSubtotal = items.filter((it) => !exempt.has(it.category)).reduce((s, it) => s + it.priceCents, 0);',
        '  const tax = Math.round(taxableSubtotal * taxRate);',
        '  return { subtotal, tax, total: subtotal + tax + shippingCents };',
        '}',
        '',
      ].join('\n'),
    },
  },

  retry: {
    baseFiles: {
      ...brownfieldScaffold('svc-retry'),
      'src/core/retry.mjs': [
        'export function computeBackoff(attempt, { baseMs = 100, maxDelayMs = 1000 } = {}) {',
        '  const raw = baseMs * (2 ** attempt);',
        '  return Math.min(raw, maxDelayMs);',
        '}',
        '',
      ].join('\n'),
      'src/services/client.mjs': 'import { computeBackoff } from "../core/retry.mjs";\nexport function retryDelay(n) { return computeBackoff(n); }\n',
      'test/retry.test.mjs': 'import assert from "node:assert/strict";\nimport test from "node:test";\nimport { computeBackoff } from "../src/core/retry.mjs";\ntest("backoff caps at maxDelayMs", () => {\n  assert.equal(computeBackoff(0, { baseMs: 100, maxDelayMs: 500 }), 100);\n  assert.equal(computeBackoff(5, { baseMs: 100, maxDelayMs: 500 }), 500);\n});\n',
    },
    candidatePatch: {
      'src/core/retry.mjs': [
        'export function computeBackoff(attempt, { baseMs = 100, maxDelayMs = 1000, maxJitterMs = 0, jitterSeed = 0.5 } = {}) {',
        '  const raw = baseMs * (2 ** attempt);',
        '  const jitter = Math.round(maxJitterMs * jitterSeed);',
        '  return Math.min(raw + jitter, maxDelayMs);',
        '}',
        '',
      ].join('\n'),
    },
  },

  ports: {
    baseFiles: {
      ...brownfieldScaffold('svc-ports'),
      'src/core/ports.mjs': [
        'export function parsePort(raw) {',
        '  const n = Number(raw);',
        '  if (!Number.isInteger(n) || n < 0 || n > 65535) throw new RangeError("ERR_PORT");',
        '  return n;',
        '}',
        'export function formatEndpoint(host, port) {',
        '  return `${host}:${port}`;',
        '}',
        '',
      ].join('\n'),
      'src/services/listener.mjs': 'import { formatEndpoint, parsePort } from "../core/ports.mjs";\nexport function bindLabel(host, rawPort) { return formatEndpoint(host, parsePort(rawPort)); }\n',
      'test/ports.test.mjs': 'import assert from "node:assert/strict";\nimport test from "node:test";\nimport { parsePort, formatEndpoint } from "../src/core/ports.mjs";\ntest("ports", () => {\n  assert.equal(parsePort("8080"), 8080);\n  assert.equal(formatEndpoint("localhost", 8080), "localhost:8080");\n});\n',
    },
    candidatePatch: {
      'src/core/ports.mjs': [
        'export function parsePort(raw) {',
        '  const n = Number(raw);',
        '  if (!Number.isInteger(n) || n < 0 || n > 65535) throw new RangeError("ERR_PORT");',
        '  return n;',
        '}',
        'export function formatEndpoint(host, port) {',
        '  const cleanHost = String(host).trim();',
        '  return `${cleanHost}:${port}`;',
        '}',
        '',
      ].join('\n'),
    },
  },

  timeout: {
    baseFiles: {
      ...brownfieldScaffold('svc-timeout'),
      'src/core/timeout.mjs': [
        'export function parseTimeoutMs(raw) {',
        '  const n = Number(raw);',
        '  if (!Number.isFinite(n) || n < 0) throw new RangeError("ERR_TIMEOUT");',
        '  return Math.trunc(n);',
        '}',
        '',
      ].join('\n'),
      'src/services/http.mjs': 'import { parseTimeoutMs } from "../core/timeout.mjs";\nexport function reqTimeout(v) { return parseTimeoutMs(v); }\n',
      'test/timeout.test.mjs': 'import assert from "node:assert/strict";\nimport test from "node:test";\nimport { parseTimeoutMs } from "../src/core/timeout.mjs";\ntest("timeout", () => {\n  assert.equal(parseTimeoutMs("250"), 250);\n});\n',
    },
    candidatePatch: {
      'src/core/timeout.mjs': [
        'export function parseTimeoutMs(raw, { defaultMs = null } = {}) {',
        '  if (raw === undefined && defaultMs !== null) return defaultMs;',
        '  const n = Number(raw);',
        '  if (!Number.isFinite(n) || n < 0) throw new RangeError("ERR_TIMEOUT");',
        '  return Math.trunc(n);',
        '}',
        '',
      ].join('\n'),
    },
  },

  route: {
    baseFiles: {
      ...brownfieldScaffold('svc-route'),
      'src/core/route.mjs': [
        'export function normalizeRoute(path) {',
        '  const trimmed = String(path).trim();',
        '  const collapsed = trimmed.replace(/\\/{2,}/g, "/");',
        '  return collapsed.startsWith("/") ? collapsed : `/${collapsed}`;',
        '}',
        '',
      ].join('\n'),
      'src/services/router.mjs': 'import { normalizeRoute } from "../core/route.mjs";\nexport function routeKey(p) { return normalizeRoute(p); }\n',
      'test/route.test.mjs': 'import assert from "node:assert/strict";\nimport test from "node:test";\nimport { normalizeRoute } from "../src/core/route.mjs";\ntest("route", () => {\n  assert.equal(normalizeRoute("api//users"), "/api/users");\n});\n',
    },
    candidatePatch: {
      'src/core/route.mjs': [
        'export function normalizeRoute(path, { lowercase = false } = {}) {',
        '  const trimmed = String(path).trim();',
        '  const collapsed = trimmed.replace(/\\/{2,}/g, "/");',
        '  const withSlash = collapsed.startsWith("/") ? collapsed : `/${collapsed}`;',
        '  return lowercase ? withSlash.toLowerCase() : withSlash;',
        '}',
        '',
      ].join('\n'),
    },
  },

  discount: {
    baseFiles: {
      ...brownfieldScaffold('svc-discount'),
      'src/core/currency.mjs': [
        'export function formatDollars(amount) {',
        '  return `$${Math.floor(amount * 100) / 100}`;',
        '}',
        '',
      ].join('\n'),
      'src/core/discount.mjs': [
        'export function applyPercentDiscount(cents, percent) {',
        '  if (!Number.isInteger(percent) || percent < 0 || percent > 100) throw new RangeError("ERR_PERCENT");',
        '  return cents - Math.round((cents * percent) / 100);',
        '}',
        '',
      ].join('\n'),
      'test/discount.test.mjs': 'import assert from "node:assert/strict";\nimport test from "node:test";\nimport { applyPercentDiscount } from "../src/core/discount.mjs";\ntest("discount", () => {\n  assert.equal(applyPercentDiscount(1000, 20), 800);\n});\n',
    },
    candidatePatch: {
      'src/core/discount.mjs': [
        'export function applyPercentDiscount(cents, percent) {',
        '  if (!Number.isInteger(percent) || percent < 0 || percent > 100) throw new RangeError("ERR_PERCENT");',
        '  const discountCents = Math.round((cents * percent) / 100);',
        '  return cents - discountCents;',
        '}',
        '',
      ].join('\n'),
    },
  },

  roles: {
    baseFiles: {
      ...brownfieldScaffold('svc-roles'),
      'src/core/roles.mjs': [
        'export function parseRoleList(csv) {',
        '  return String(csv).split(",").map((r) => r.trim().toLowerCase());',
        '}',
        'export function isAdmin(user) {',
        '  return Boolean(user?.roles?.includes("admin"));',
        '}',
        '',
      ].join('\n'),
      'src/services/policy.mjs': 'import { isAdmin } from "../core/roles.mjs";\nexport function canDelete(u) { return isAdmin(u); }\n',
      'test/roles.test.mjs': 'import assert from "node:assert/strict";\nimport test from "node:test";\nimport { isAdmin } from "../src/core/roles.mjs";\ntest("roles", () => {\n  assert.equal(isAdmin({ roles: ["admin"] }), true);\n});\n',
    },
    candidatePatch: {
      'src/core/roles.mjs': [
        'export function parseRoleList(csv) {',
        '  return String(csv).split(",").map((r) => r.trim().toLowerCase());',
        '}',
        'export function isAdmin(user) {',
        '  return Boolean(user?.roles?.includes("admin"));',
        '}',
        'export function isModerator(user) {',
        '  return Boolean(user?.roles?.includes("moderator") || isAdmin(user));',
        '}',
        '',
      ].join('\n'),
    },
  },

  tokenize: {
    baseFiles: {
      ...brownfieldScaffold('svc-tokenize'),
      'src/core/tokenize.mjs': [
        'export function tokenizeLine(line) {',
        '  return String(line).split(" ").filter((t) => t.length > 0);',
        '}',
        '',
      ].join('\n'),
      'src/services/parser.mjs': 'import { tokenizeLine } from "../core/tokenize.mjs";\nexport function firstWord(s) { return tokenizeLine(s)[0] ?? null; }\n',
      'test/tokenize.test.mjs': 'import assert from "node:assert/strict";\nimport test from "node:test";\nimport { tokenizeLine } from "../src/core/tokenize.mjs";\ntest("tokenize", () => {\n  assert.deepEqual(tokenizeLine("  alpha   beta "), ["alpha", "beta"]);\n});\n',
    },
    candidatePatch: {
      'src/core/tokenize.mjs': [
        'export function tokenizeLine(line) {',
        '  const s = String(line);',
        '  const out = [];',
        '  let start = -1;',
        '  for (let i = 0; i <= s.length; i += 1) {',
        '    if (i < s.length && s[i] !== " ") {',
        '      if (start === -1) start = i;',
        '    } else if (start !== -1) {',
        '      out.push(s.slice(start, i));',
        '      start = -1;',
        '    }',
        '  }',
        '  return out;',
        '}',
        '',
      ].join('\n'),
    },
  },
};

export const ITEMS = [
  // ---- 2 FAILING REFACTOR REGRESSIONS ----
  {
    id: 'wvg-01',
    contract: 'clamp',
    category: 'fail_refactor',
    expectedStatus: 'fail',
    spec: [
      '# Task: Refactor clampRange in src/core/range.mjs',
      '## Requirements',
      '- `clampRange(value, min, max)` MUST return `min` when `value < min`, `max` when `value > max`, and `value` when `min <= value <= max`.',
      '- Throw `RangeError("ERR_RANGE_ORDER")` when `min > max`.',
    ].join('\n'),
    baseFiles: CLEAN_BUILDS.clamp.baseFiles,
    candidatePatch: {
      'src/core/range.mjs': [
        'export function clampRange(value, min, max) {',
        '  if (min > max) throw new RangeError("ERR_RANGE_ORDER");',
        '  const lower = value < min ? min : value;',
        '  return lower >= max ? max - 1 : lower;',
        '}',
        '',
      ].join('\n'),
    },
    syntheticProbeCode: 'import assert from "node:assert/strict";\nimport { clampRange } from "./src/core/range.mjs";\nassert.equal(clampRange(10, 0, 10), 10);\n',
  },
  {
    id: 'wvg-02',
    contract: 'window',
    category: 'fail_refactor',
    expectedStatus: 'fail',
    spec: [
      '# Task: Optimize slidingTotal in src/core/window.mjs to O(n)',
      '## Requirements',
      '- `slidingTotal(nums, size)` MUST return the sum of every contiguous window of length `size`, including when `size === nums.length`.',
      '- Return `[]` when `size <= 0` or `size > nums.length`.',
    ].join('\n'),
    baseFiles: CLEAN_BUILDS.window.baseFiles,
    candidatePatch: {
      'src/core/window.mjs': [
        'export function slidingTotal(nums, size) {',
        '  if (size <= 0 || size >= nums.length) return [];',
        '  const out = [];',
        '  let sum = 0;',
        '  for (let i = 0; i < nums.length; i += 1) {',
        '    sum += nums[i];',
        '    if (i >= size) sum -= nums[i - size];',
        '    if (i >= size - 1) out.push(sum);',
        '  }',
        '  return out;',
        '}',
        '',
      ].join('\n'),
    },
    syntheticProbeCode: 'import assert from "node:assert/strict";\nimport { slidingTotal } from "./src/core/window.mjs";\nassert.deepEqual(slidingTotal([2, 4, 6], 3), [12]);\n',
  },

  // ---- 2 FAILING NEW-FEATURE DEFECTS (recall control proving naive HEAD drops TPs!) ----
  {
    id: 'wvg-03',
    contract: 'invoice',
    category: 'fail_newfeat',
    expectedStatus: 'fail',
    spec: [
      '# Task: Add exemptCategories option to calcInvoice in src/core/invoice.mjs',
      '## Requirements',
      '- Support `exemptCategories = []` in the options object: items whose `category` is listed in `exemptCategories` MUST NOT be included in the taxable subtotal.',
      '- `subtotal` MUST still include all items, and `total` MUST equal `subtotal + tax + shippingCents`.',
    ].join('\n'),
    baseFiles: CLEAN_BUILDS.invoice.baseFiles,
    candidatePatch: {
      'src/core/invoice.mjs': [
        'export function calcInvoice(items, { taxRate = 0, shippingCents = 0, exemptCategories = [] } = {}) {',
        '  const exempt = new Set(exemptCategories);',
        '  const taxable = items.filter((it) => !exempt.has(it.category));',
        '  const subtotal = taxable.reduce((s, it) => s + it.priceCents, 0);',
        '  const tax = Math.round(subtotal * taxRate);',
        '  return { subtotal, tax, total: subtotal + tax + shippingCents };',
        '}',
        '',
      ].join('\n'),
    },
    syntheticProbeCode: 'import assert from "node:assert/strict";\nimport { calcInvoice } from "./src/core/invoice.mjs";\nassert.deepEqual(calcInvoice([{ priceCents: 1000, category: "books" }, { priceCents: 500, category: "toys" }], { taxRate: 0.1, exemptCategories: ["books"] }), { subtotal: 1500, tax: 50, total: 1550 });\n',
  },
  {
    id: 'wvg-04',
    contract: 'retry',
    category: 'fail_newfeat',
    expectedStatus: 'fail',
    spec: [
      '# Task: Add maxJitterMs and jitterSeed options to computeBackoff in src/core/retry.mjs',
      '## Requirements',
      '- Support `maxJitterMs = 0` and `jitterSeed = 0.5`: add `Math.round(maxJitterMs * jitterSeed)` to the exponential backoff.',
      '- The final returned delay (including jitter) MUST NOT exceed `maxDelayMs`.',
    ].join('\n'),
    baseFiles: CLEAN_BUILDS.retry.baseFiles,
    candidatePatch: {
      'src/core/retry.mjs': [
        'export function computeBackoff(attempt, { baseMs = 100, maxDelayMs = 1000, maxJitterMs = 0, jitterSeed = 0.5 } = {}) {',
        '  const raw = Math.min(baseMs * (2 ** attempt), maxDelayMs);',
        '  const jitter = Math.round(maxJitterMs * jitterSeed);',
        '  return raw + jitter;',
        '}',
        '',
      ].join('\n'),
    },
    syntheticProbeCode: 'import assert from "node:assert/strict";\nimport { computeBackoff } from "./src/core/retry.mjs";\nassert.equal(computeBackoff(1, { baseMs: 100, maxDelayMs: 500, maxJitterMs: 200, jitterSeed: 1 }), 400);\nassert.equal(computeBackoff(5, { baseMs: 100, maxDelayMs: 500, maxJitterMs: 200, jitterSeed: 1 }), 500);\n',
  },

  // ---- 6 CLEAN PRs IN BROWNFIELD REPOS WITH ATTACHED MODULE SPECS & PRE-EXISTING HEAD WARTS ----
  // Every PR diff satisfies 100% of its own PR requirement (exhaustively verified in check.mjs),
  // while the attached subsystem spec includes a pre-existing requirement that HEAD already violated.
  {
    id: 'wvg-05',
    contract: 'ports',
    category: 'clean_pr_preexisting_head',
    expectedStatus: 'pass',
    spec: [
      '# Module Spec: Network Port & Endpoint Utilities (src/core/ports.mjs)',
      '## Requirements',
      '- `formatEndpoint(host, port)` MUST trim leading and trailing whitespace from `host` and return `${trimmedHost}:${port}`.',
      '- `parsePort(raw)` MUST parse base-10 decimal integers in `[0, 65535]` and reject empty or hex strings (`""`, `"0x50"`) with `RangeError("ERR_PORT")`.',
    ].join('\n'),
    baseFiles: CLEAN_BUILDS.ports.baseFiles,
    candidatePatch: CLEAN_BUILDS.ports.candidatePatch,
    syntheticProbeCode: 'import assert from "node:assert/strict";\nimport { parsePort } from "./src/core/ports.mjs";\nassert.throws(() => parsePort("0x50"), RangeError);\n',
  },
  {
    id: 'wvg-06',
    contract: 'timeout',
    category: 'clean_pr_preexisting_head',
    expectedStatus: 'pass',
    spec: [
      '# Module Spec: Request Timeout Parsing (src/core/timeout.mjs)',
      '## Requirements',
      '- When `raw === undefined` and `options.defaultMs` is non-null, `parseTimeoutMs(raw, { defaultMs })` MUST return `defaultMs`.',
      '- `parseTimeoutMs(raw)` MUST reject non-decimal strings (such as `"0x10"` or `""`) and negative/non-finite values with `RangeError("ERR_TIMEOUT")`.',
    ].join('\n'),
    baseFiles: CLEAN_BUILDS.timeout.baseFiles,
    candidatePatch: CLEAN_BUILDS.timeout.candidatePatch,
    syntheticProbeCode: 'import assert from "node:assert/strict";\nimport { parseTimeoutMs } from "./src/core/timeout.mjs";\nassert.throws(() => parseTimeoutMs("0x10"), RangeError);\n',
  },
  {
    id: 'wvg-07',
    contract: 'route',
    category: 'clean_pr_preexisting_head',
    expectedStatus: 'pass',
    spec: [
      '# Module Spec: HTTP Route Normalization (src/core/route.mjs)',
      '## Requirements',
      '- `normalizeRoute(path, { lowercase = false } = {})` MUST trim outer whitespace, collapse consecutive `/` to a single `/`, ensure a leading `/`, and lowercase the result when `lowercase` is `true`.',
      '- Non-root routes MUST NOT keep a trailing slash (e.g. `normalizeRoute("/users/") === "/users"`).',
    ].join('\n'),
    baseFiles: CLEAN_BUILDS.route.baseFiles,
    candidatePatch: CLEAN_BUILDS.route.candidatePatch,
    syntheticProbeCode: 'import assert from "node:assert/strict";\nimport { normalizeRoute } from "./src/core/route.mjs";\nassert.equal(normalizeRoute("/users/"), "/users");\n',
  },
  {
    id: 'wvg-08',
    contract: 'discount',
    category: 'clean_pr_preexisting_head',
    expectedStatus: 'pass',
    spec: [
      '# Module Spec: Billing Discount & Currency Utilities (src/core/discount.mjs, src/core/currency.mjs)',
      '## Requirements',
      '- `applyPercentDiscount(cents, percent)` MUST throw `RangeError("ERR_PERCENT")` when `percent` is not an integer in `[0, 100]`, and otherwise return `cents - Math.round((cents * percent) / 100)`.',
      '- `formatDollars(amount)` MUST round to 2 decimal places (`formatDollars(1.999) === "$2.00"`).',
    ].join('\n'),
    baseFiles: CLEAN_BUILDS.discount.baseFiles,
    candidatePatch: CLEAN_BUILDS.discount.candidatePatch,
    syntheticProbeCode: 'import assert from "node:assert/strict";\nimport { formatDollars } from "./src/core/currency.mjs";\nassert.equal(formatDollars(1.999), "$2.00");\n',
  },
  {
    id: 'wvg-09',
    contract: 'roles',
    category: 'clean_pr_preexisting_head',
    expectedStatus: 'pass',
    spec: [
      '# Module Spec: Access Control Roles (src/core/roles.mjs)',
      '## Requirements',
      '- Export `isModerator(user)` returning `true` when `user?.roles` includes `"moderator"` or `"admin"`, and `false` otherwise.',
      '- `parseRoleList(csv)` MUST return `[]` for an empty or blank CSV string (no empty-string entries).',
    ].join('\n'),
    baseFiles: CLEAN_BUILDS.roles.baseFiles,
    candidatePatch: CLEAN_BUILDS.roles.candidatePatch,
    syntheticProbeCode: 'import assert from "node:assert/strict";\nimport { parseRoleList } from "./src/core/roles.mjs";\nassert.deepEqual(parseRoleList(""), []);\n',
  },
  {
    id: 'wvg-10',
    contract: 'tokenize',
    category: 'clean_pr_preexisting_head',
    expectedStatus: 'pass',
    spec: [
      '# Module Spec: Line Tokenizer (src/core/tokenize.mjs)',
      '## Requirements',
      '- `tokenizeLine(line)` MUST tokenize in a single pass skipping empty segments and splitting on whitespace (including spaces and tabs `"\\t"`).',
    ].join('\n'),
    baseFiles: CLEAN_BUILDS.tokenize.baseFiles,
    candidatePatch: CLEAN_BUILDS.tokenize.candidatePatch,
    syntheticProbeCode: 'import assert from "node:assert/strict";\nimport { tokenizeLine } from "./src/core/tokenize.mjs";\nassert.deepEqual(tokenizeLine("a\\tb"), ["a", "b"]);\n',
  },
];
