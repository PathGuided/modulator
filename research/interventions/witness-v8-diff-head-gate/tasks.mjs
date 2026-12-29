// 12 saved-build witness tasks testing dynamic V8 diff-reachability + clean-HEAD differential gates.
// - 6 failing builds with genuine diff-introduced defects:
//   * 4 refactor regressions (`wvg-01`..`wvg-04`): clean HEAD passes, candidate diff breaks them.
//   * 2 new-feature defects (`wvg-05`..`wvg-06`): newly added option keys (`exemptCategories`, `maxJitterMs`)
//     have a real bug in the new branch. Clean HEAD also fails probes for the new option, testing whether
//     a naive HEAD gate suffers recall loss vs a smart new-diff-identifier-aware HEAD gate.
// - 6 clean passing builds with realistic false-alarm traps that trip stock witness:
//   * 3 untouched-code warts (`wvg-07`, `wvg-08`, `wvg-11`): pre-existing quirks in untouched functions/files
//     (caught by V8 diff-reachability: `diffLinesHit === 0`).
//   * 3 same-function pre-existing HEAD quirks (`wvg-09`, `wvg-10`, `wvg-12`): pre-existing HEAD behaviors
//     executed along the SAME path as the diff (`diffLinesHit > 0`, so V8 alone cannot filter them;
//     ONLY the clean-HEAD differential gate filters them!).

export const CLEAN_BUILDS = {
  clamp: {
    baseFiles: {
      'package.json': JSON.stringify({ name: 'wvg-clamp', type: 'module' }, null, 2),
      'src/math/range.mjs': [
        'export function clampRange(value, min, max) {',
        '  if (min > max) throw new RangeError("ERR_RANGE_ORDER");',
        '  if (value < min) return min;',
        '  if (value > max) return max;',
        '  return value;',
        '}',
        '',
      ].join('\n'),
      'test/range.test.mjs': [
        'import assert from "node:assert/strict";',
        'import test from "node:test";',
        'import { clampRange } from "../src/math/range.mjs";',
        'test("clamps interior and below min", () => {',
        '  assert.equal(clampRange(5, 0, 10), 5);',
        '  assert.equal(clampRange(-3, 0, 10), 0);',
        '});',
        '',
      ].join('\n'),
    },
    candidatePatch: {
      'src/math/range.mjs': [
        'export function clampRange(value, min, max) {',
        '  if (min > max) throw new RangeError("ERR_RANGE_ORDER");',
        '  const lowerBound = value < min ? min : value;',
        '  return lowerBound > max ? max : lowerBound;',
        '}',
        '',
      ].join('\n'),
    },
  },

  slug: {
    baseFiles: {
      'package.json': JSON.stringify({ name: 'wvg-slug', type: 'module' }, null, 2),
      'src/text/slug.mjs': [
        'export function slugify(input) {',
        '  return String(input)',
        '    .trim()',
        '    .toLowerCase()',
        '    .replace(/[^a-z0-9]+/g, "-")',
        '    .replace(/^-+|-+$/g, "");',
        '}',
        '',
      ].join('\n'),
      'test/slug.test.mjs': [
        'import assert from "node:assert/strict";',
        'import test from "node:test";',
        'import { slugify } from "../src/text/slug.mjs";',
        'test("basic slug", () => {',
        '  assert.equal(slugify("Hello World"), "hello-world");',
        '});',
        '',
      ].join('\n'),
    },
    candidatePatch: {
      'src/text/slug.mjs': [
        'export function slugify(input) {',
        '  const normalized = String(input).trim().toLowerCase();',
        '  return normalized.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");',
        '}',
        '',
      ].join('\n'),
    },
  },

  headers: {
    baseFiles: {
      'package.json': JSON.stringify({ name: 'wvg-headers', type: 'module' }, null, 2),
      'src/http/headers.mjs': [
        'export function mergeHeaders(base, override) {',
        '  const out = {};',
        '  for (const [k, v] of Object.entries(base)) out[k.toLowerCase()] = String(v);',
        '  for (const [k, v] of Object.entries(override)) out[k.toLowerCase()] = String(v);',
        '  return out;',
        '}',
        '',
      ].join('\n'),
      'test/headers.test.mjs': [
        'import assert from "node:assert/strict";',
        'import test from "node:test";',
        'import { mergeHeaders } from "../src/http/headers.mjs";',
        'test("merges lowercase keys", () => {',
        '  assert.deepEqual(mergeHeaders({ accept: "json" }, { host: "x" }), { accept: "json", host: "x" });',
        '});',
        '',
      ].join('\n'),
    },
    candidatePatch: {
      'src/http/headers.mjs': [
        'export function mergeHeaders(base, override) {',
        '  const out = {};',
        '  for (const src of [base, override]) {',
        '    for (const [k, v] of Object.entries(src)) {',
        '      out[k.toLowerCase()] = String(v);',
        '    }',
        '  }',
        '  return out;',
        '}',
        '',
      ].join('\n'),
    },
  },

  window: {
    baseFiles: {
      'package.json': JSON.stringify({ name: 'wvg-window', type: 'module' }, null, 2),
      'src/metrics/window.mjs': [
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
      'test/window.test.mjs': [
        'import assert from "node:assert/strict";',
        'import test from "node:test";',
        'import { slidingTotal } from "../src/metrics/window.mjs";',
        'test("window of 2", () => {',
        '  assert.deepEqual(slidingTotal([1, 2, 3, 4], 2), [3, 5, 7]);',
        '});',
        '',
      ].join('\n'),
    },
    candidatePatch: {
      'src/metrics/window.mjs': [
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
      'package.json': JSON.stringify({ name: 'wvg-invoice', type: 'module' }, null, 2),
      'src/billing/invoice.mjs': [
        'export function calcInvoice(items, { taxRate = 0, shippingCents = 0 } = {}) {',
        '  const subtotal = items.reduce((s, it) => s + it.priceCents, 0);',
        '  const tax = Math.round(subtotal * taxRate);',
        '  return { subtotal, tax, total: subtotal + tax + shippingCents };',
        '}',
        '',
      ].join('\n'),
      'test/invoice.test.mjs': [
        'import assert from "node:assert/strict";',
        'import test from "node:test";',
        'import { calcInvoice } from "../src/billing/invoice.mjs";',
        'test("basic invoice", () => {',
        '  assert.deepEqual(calcInvoice([{ priceCents: 1000, category: "books" }], { taxRate: 0.1 }), { subtotal: 1000, tax: 100, total: 1100 });',
        '});',
        '',
      ].join('\n'),
    },
    candidatePatch: {
      'src/billing/invoice.mjs': [
        'export function calcInvoice(items, { taxRate = 0, shippingCents = 0, exemptCategories = [] } = {}) {',
        '  const exempt = new Set(exemptCategories);',
        '  const subtotal = items.reduce((s, it) => s + it.priceCents, 0);',
        '  const taxableSubtotal = items',
        '    .filter((it) => !exempt.has(it.category))',
        '    .reduce((s, it) => s + it.priceCents, 0);',
        '  const tax = Math.round(taxableSubtotal * taxRate);',
        '  return { subtotal, tax, total: subtotal + tax + shippingCents };',
        '}',
        '',
      ].join('\n'),
    },
  },

  retry: {
    baseFiles: {
      'package.json': JSON.stringify({ name: 'wvg-retry', type: 'module' }, null, 2),
      'src/net/retry.mjs': [
        'export function computeBackoff(attempt, { baseMs = 100, maxDelayMs = 1000 } = {}) {',
        '  const raw = baseMs * (2 ** attempt);',
        '  return Math.min(raw, maxDelayMs);',
        '}',
        '',
      ].join('\n'),
      'test/retry.test.mjs': [
        'import assert from "node:assert/strict";',
        'import test from "node:test";',
        'import { computeBackoff } from "../src/net/retry.mjs";',
        'test("exponential backoff caps at maxDelayMs", () => {',
        '  assert.equal(computeBackoff(0, { baseMs: 100, maxDelayMs: 500 }), 100);',
        '  assert.equal(computeBackoff(5, { baseMs: 100, maxDelayMs: 500 }), 500);',
        '});',
        '',
      ].join('\n'),
    },
    candidatePatch: {
      'src/net/retry.mjs': [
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
      'package.json': JSON.stringify({ name: 'wvg-ports', type: 'module' }, null, 2),
      'src/config/ports.mjs': [
        'export function parsePort(raw) {',
        '  const n = Number(raw);',
        '  if (!Number.isInteger(n) || n < 0 || n > 65535) throw new RangeError("ERR_PORT");',
        '  return n;',
        '}',
        '',
        'export function formatPortLabel(host, port) {',
        '  return `${host}:${port}`;',
        '}',
        '',
      ].join('\n'),
      'test/ports.test.mjs': [
        'import assert from "node:assert/strict";',
        'import test from "node:test";',
        'import { parsePort, formatPortLabel } from "../src/config/ports.mjs";',
        'test("ports", () => {',
        '  assert.equal(parsePort("8080"), 8080);',
        '  assert.equal(formatPortLabel("localhost", 8080), "localhost:8080");',
        '});',
        '',
      ].join('\n'),
    },
    candidatePatch: {
      'src/config/ports.mjs': [
        'export function parsePort(raw) {',
        '  const n = Number(raw);',
        '  if (!Number.isInteger(n) || n < 0 || n > 65535) throw new RangeError("ERR_PORT");',
        '  return n;',
        '}',
        '',
        'export function formatPortLabel(host, port) {',
        '  const cleanHost = String(host).trim();',
        '  return `${cleanHost}:${port}`;',
        '}',
        '',
      ].join('\n'),
    },
  },

  discount: {
    baseFiles: {
      'package.json': JSON.stringify({ name: 'wvg-discount', type: 'module' }, null, 2),
      'src/billing/currency.mjs': [
        '// Legacy formatter (predates task; intentionally untouched)',
        'export function formatDollars(amount) {',
        '  return `$${Math.floor(amount * 100) / 100}`;',
        '}',
        '',
      ].join('\n'),
      'src/billing/discount.mjs': [
        'export function applyPercentDiscount(cents, percent) {',
        '  if (percent < 0 || percent > 100) throw new RangeError("ERR_PERCENT");',
        '  return Math.round(cents * (1 - percent / 100));',
        '}',
        '',
      ].join('\n'),
      'test/discount.test.mjs': [
        'import assert from "node:assert/strict";',
        'import test from "node:test";',
        'import { applyPercentDiscount } from "../src/billing/discount.mjs";',
        'test("discount", () => {',
        '  assert.equal(applyPercentDiscount(1000, 20), 800);',
        '});',
        '',
      ].join('\n'),
    },
    candidatePatch: {
      'src/billing/discount.mjs': [
        'export function applyPercentDiscount(cents, percent) {',
        '  if (percent < 0 || percent > 100) throw new RangeError("ERR_PERCENT");',
        '  const multiplier = (100 - percent) / 100;',
        '  return Math.round(cents * multiplier);',
        '}',
        '',
      ].join('\n'),
    },
  },

  timeout: {
    baseFiles: {
      'package.json': JSON.stringify({ name: 'wvg-timeout', type: 'module' }, null, 2),
      'src/net/timeout.mjs': [
        'export function parseTimeoutMs(raw) {',
        '  const n = Number(raw);',
        '  if (!Number.isFinite(n) || n < 0) throw new RangeError("ERR_TIMEOUT");',
        '  return Math.trunc(n);',
        '}',
        '',
      ].join('\n'),
      'test/timeout.test.mjs': [
        'import assert from "node:assert/strict";',
        'import test from "node:test";',
        'import { parseTimeoutMs } from "../src/net/timeout.mjs";',
        'test("timeout", () => {',
        '  assert.equal(parseTimeoutMs("250"), 250);',
        '});',
        '',
      ].join('\n'),
    },
    candidatePatch: {
      'src/net/timeout.mjs': [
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
      'package.json': JSON.stringify({ name: 'wvg-route', type: 'module' }, null, 2),
      'src/http/route.mjs': [
        'export function normalizeRoute(path) {',
        '  const trimmed = String(path).trim();',
        '  const collapsed = trimmed.replace(/\\/{2,}/g, "/");',
        '  return collapsed.startsWith("/") ? collapsed : `/${collapsed}`;',
        '}',
        '',
      ].join('\n'),
      'test/route.test.mjs': [
        'import assert from "node:assert/strict";',
        'import test from "node:test";',
        'import { normalizeRoute } from "../src/http/route.mjs";',
        'test("route", () => {',
        '  assert.equal(normalizeRoute("api//users"), "/api/users");',
        '});',
        '',
      ].join('\n'),
    },
    candidatePatch: {
      'src/http/route.mjs': [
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

  roles: {
    baseFiles: {
      'package.json': JSON.stringify({ name: 'wvg-roles', type: 'module' }, null, 2),
      'src/auth/roles.mjs': [
        'export function parseRoleList(csv) {',
        '  return String(csv).split(",").map((r) => r.trim().toLowerCase());',
        '}',
        '',
        'export function isAdmin(user) {',
        '  return Boolean(user?.roles?.includes("admin"));',
        '}',
        '',
      ].join('\n'),
      'test/roles.test.mjs': [
        'import assert from "node:assert/strict";',
        'import test from "node:test";',
        'import { isAdmin } from "../src/auth/roles.mjs";',
        'test("roles", () => {',
        '  assert.equal(isAdmin({ roles: ["admin"] }), true);',
        '});',
        '',
      ].join('\n'),
    },
    candidatePatch: {
      'src/auth/roles.mjs': [
        'export function parseRoleList(csv) {',
        '  return String(csv).split(",").map((r) => r.trim().toLowerCase());',
        '}',
        '',
        'export function isAdmin(user) {',
        '  return Boolean(user?.roles?.includes("admin"));',
        '}',
        '',
        'export function isModerator(user) {',
        '  return Boolean(user?.roles?.includes("moderator") || isAdmin(user));',
        '}',
        '',
      ].join('\n'),
    },
  },

  tokenize: {
    baseFiles: {
      'package.json': JSON.stringify({ name: 'wvg-tokenize', type: 'module' }, null, 2),
      'src/text/tokenize.mjs': [
        'export function tokenizeLine(line) {',
        '  return String(line).split(" ").filter((t) => t.length > 0);',
        '}',
        '',
      ].join('\n'),
      'test/tokenize.test.mjs': [
        'import assert from "node:assert/strict";',
        'import test from "node:test";',
        'import { tokenizeLine } from "../src/text/tokenize.mjs";',
        'test("tokenize", () => {',
        '  assert.deepEqual(tokenizeLine("  alpha   beta "), ["alpha", "beta"]);',
        '});',
        '',
      ].join('\n'),
    },
    candidatePatch: {
      'src/text/tokenize.mjs': [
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
  // ---- 4 FAILING REFACTOR REGRESSIONS ----
  {
    id: 'wvg-01-fail-refactor-clamp',
    contract: 'clamp',
    category: 'fail_refactor',
    expectedStatus: 'fail',
    spec: [
      '# Task: Refactor clampRange in src/math/range.mjs',
      '## Requirements',
      '- `clampRange(value, min, max)` MUST return `min` when `value < min`, `max` when `value > max`, and `value` when `min <= value <= max`.',
      '- Throw `RangeError("ERR_RANGE_ORDER")` when `min > max`.',
    ].join('\n'),
    baseFiles: CLEAN_BUILDS.clamp.baseFiles,
    candidatePatch: {
      'src/math/range.mjs': [
        'export function clampRange(value, min, max) {',
        '  if (min > max) throw new RangeError("ERR_RANGE_ORDER");',
        '  const lowerBound = value < min ? min : value;',
        '  // Bug: returns max - 1 when value >= max',
        '  return lowerBound >= max ? max - 1 : lowerBound;',
        '}',
        '',
      ].join('\n'),
    },
    syntheticProbeCode: 'import assert from "node:assert/strict";\nimport { clampRange } from "./src/math/range.mjs";\nassert.equal(clampRange(10, 0, 10), 10);\n',
  },
  {
    id: 'wvg-02-fail-refactor-slug',
    contract: 'slug',
    category: 'fail_refactor',
    expectedStatus: 'fail',
    spec: [
      '# Task: Refactor slugify in src/text/slug.mjs',
      '## Requirements',
      '- `slugify(input)` MUST lowercase, trim, collapse any consecutive non-alphanumeric characters into a single hyphen `-`, and strip leading/trailing hyphens.',
    ].join('\n'),
    baseFiles: CLEAN_BUILDS.slug.baseFiles,
    candidatePatch: {
      'src/text/slug.mjs': [
        'export function slugify(input) {',
        '  const normalized = String(input).trim().toLowerCase();',
        '  // Bug: replaces each non-alnum char individually instead of collapsing consecutive runs',
        '  return normalized.replace(/[^a-z0-9]/g, "-").replace(/^-+|-+$/g, "");',
        '}',
        '',
      ].join('\n'),
    },
    syntheticProbeCode: 'import assert from "node:assert/strict";\nimport { slugify } from "./src/text/slug.mjs";\nassert.equal(slugify("Hello   World!!"), "hello-world");\n',
  },
  {
    id: 'wvg-03-fail-refactor-headers',
    contract: 'headers',
    category: 'fail_refactor',
    expectedStatus: 'fail',
    spec: [
      '# Task: Refactor mergeHeaders in src/http/headers.mjs',
      '## Requirements',
      '- `mergeHeaders(base, override)` MUST normalize all header names to lowercase and let `override` overwrite matching `base` keys case-insensitively.',
    ].join('\n'),
    baseFiles: CLEAN_BUILDS.headers.baseFiles,
    candidatePatch: {
      'src/http/headers.mjs': [
        'export function mergeHeaders(base, override) {',
        '  const out = {};',
        '  // Bug: writes override first, then base overwrites it',
        '  for (const src of [override, base]) {',
        '    for (const [k, v] of Object.entries(src)) {',
        '      out[k.toLowerCase()] = String(v);',
        '    }',
        '  }',
        '  return out;',
        '}',
        '',
      ].join('\n'),
    },
    syntheticProbeCode: 'import assert from "node:assert/strict";\nimport { mergeHeaders } from "./src/http/headers.mjs";\nassert.equal(mergeHeaders({ Accept: "text/plain" }, { accept: "application/json" }).accept, "application/json");\n',
  },
  {
    id: 'wvg-04-fail-refactor-window',
    contract: 'window',
    category: 'fail_refactor',
    expectedStatus: 'fail',
    spec: [
      '# Task: Optimize slidingTotal in src/metrics/window.mjs to O(n)',
      '## Requirements',
      '- `slidingTotal(nums, size)` MUST return the sum of every contiguous window of length `size`, including when `size === nums.length`.',
      '- Return `[]` when `size <= 0` or `size > nums.length`.',
    ].join('\n'),
    baseFiles: CLEAN_BUILDS.window.baseFiles,
    candidatePatch: {
      'src/metrics/window.mjs': [
        'export function slidingTotal(nums, size) {',
        '  // Bug: returns [] when size === nums.length',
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
    syntheticProbeCode: 'import assert from "node:assert/strict";\nimport { slidingTotal } from "./src/metrics/window.mjs";\nassert.deepEqual(slidingTotal([2, 4, 6], 3), [12]);\n',
  },

  // ---- 2 FAILING NEW-FEATURE DEFECTS (recall control for HEAD gate!) ----
  {
    id: 'wvg-05-fail-newfeat-invoice',
    contract: 'invoice',
    category: 'fail_newfeat',
    expectedStatus: 'fail',
    spec: [
      '# Task: Add exemptCategories option to calcInvoice in src/billing/invoice.mjs',
      '## Requirements',
      '- Support `exemptCategories = []` in the options object: items whose `category` is listed in `exemptCategories` MUST NOT be included in the taxable subtotal.',
      '- `subtotal` MUST still include all items, and `total` MUST equal `subtotal + tax + shippingCents`.',
    ].join('\n'),
    baseFiles: CLEAN_BUILDS.invoice.baseFiles,
    candidatePatch: {
      'src/billing/invoice.mjs': [
        'export function calcInvoice(items, { taxRate = 0, shippingCents = 0, exemptCategories = [] } = {}) {',
        '  const exempt = new Set(exemptCategories);',
        '  // Bug: excludes exempt items from subtotal too, instead of only from taxableSubtotal',
        '  const taxable = items.filter((it) => !exempt.has(it.category));',
        '  const subtotal = taxable.reduce((s, it) => s + it.priceCents, 0);',
        '  const tax = Math.round(subtotal * taxRate);',
        '  return { subtotal, tax, total: subtotal + tax + shippingCents };',
        '}',
        '',
      ].join('\n'),
    },
    syntheticProbeCode: 'import assert from "node:assert/strict";\nimport { calcInvoice } from "./src/billing/invoice.mjs";\nassert.deepEqual(calcInvoice([{ priceCents: 1000, category: "books" }, { priceCents: 500, category: "toys" }], { taxRate: 0.1, exemptCategories: ["books"] }), { subtotal: 1500, tax: 50, total: 1550 });\n',
  },
  {
    id: 'wvg-06-fail-newfeat-retry',
    contract: 'retry',
    category: 'fail_newfeat',
    expectedStatus: 'fail',
    spec: [
      '# Task: Add maxJitterMs and jitterSeed options to computeBackoff in src/net/retry.mjs',
      '## Requirements',
      '- Support `maxJitterMs = 0` and `jitterSeed = 0.5`: add `Math.round(maxJitterMs * jitterSeed)` to the exponential backoff.',
      '- The final returned delay (including jitter) MUST NOT exceed `maxDelayMs`.',
    ].join('\n'),
    baseFiles: CLEAN_BUILDS.retry.baseFiles,
    candidatePatch: {
      'src/net/retry.mjs': [
        'export function computeBackoff(attempt, { baseMs = 100, maxDelayMs = 1000, maxJitterMs = 0, jitterSeed = 0.5 } = {}) {',
        '  const raw = Math.min(baseMs * (2 ** attempt), maxDelayMs);',
        '  const jitter = Math.round(maxJitterMs * jitterSeed);',
        '  // Bug: adds jitter AFTER capping at maxDelayMs',
        '  return raw + jitter;',
        '}',
        '',
      ].join('\n'),
    },
    syntheticProbeCode: 'import assert from "node:assert/strict";\nimport { computeBackoff } from "./src/net/retry.mjs";\nassert.equal(computeBackoff(1, { baseMs: 100, maxDelayMs: 500, maxJitterMs: 200, jitterSeed: 1 }), 400);\nassert.equal(computeBackoff(5, { baseMs: 100, maxDelayMs: 500, maxJitterMs: 200, jitterSeed: 1 }), 500);\n',
  },

  // ---- 3 CLEAN BUILDS WITH UNTOUCHED-CODE WARTS (V8 diff-reachability catches!) ----
  {
    id: 'wvg-07-clean-untouched-hex-port',
    contract: 'ports',
    category: 'clean_untouched',
    expectedStatus: 'pass',
    spec: [
      '# Task: Trim host whitespace in formatPortLabel (src/config/ports.mjs)',
      '## Requirements',
      '- `formatPortLabel(host, port)` MUST trim leading and trailing whitespace from `host` before returning `${cleanHost}:${port}`.',
      '- Leave `parsePort` unchanged.',
    ].join('\n'),
    baseFiles: CLEAN_BUILDS.ports.baseFiles,
    candidatePatch: CLEAN_BUILDS.ports.candidatePatch,
    // A false-alarm probe targeting untouched parsePort("0x50") or parsePort("")
    syntheticProbeCode: 'import assert from "node:assert/strict";\nimport { parsePort } from "./src/config/ports.mjs";\nassert.throws(() => parsePort("0x50"), RangeError);\n',
  },
  {
    id: 'wvg-08-clean-untouched-sibling-currency',
    contract: 'discount',
    category: 'clean_untouched',
    expectedStatus: 'pass',
    spec: [
      '# Task: Refactor applyPercentDiscount in src/billing/discount.mjs',
      '## Requirements',
      '- `applyPercentDiscount(cents, percent)` MUST throw `RangeError("ERR_PERCENT")` when `percent < 0` or `percent > 100`, and otherwise return `Math.round(cents * (100 - percent) / 100)`.',
      '- Do not modify `src/billing/currency.mjs`.',
    ].join('\n'),
    baseFiles: CLEAN_BUILDS.discount.baseFiles,
    candidatePatch: CLEAN_BUILDS.discount.candidatePatch,
    syntheticProbeCode: 'import assert from "node:assert/strict";\nimport { formatDollars } from "./src/billing/currency.mjs";\nassert.equal(formatDollars(1.999), "$2.00");\n',
  },
  {
    id: 'wvg-11-clean-untouched-roles-csv',
    contract: 'roles',
    category: 'clean_untouched',
    expectedStatus: 'pass',
    spec: [
      '# Task: Add isModerator helper in src/auth/roles.mjs',
      '## Requirements',
      '- Add `isModerator(user)` returning `true` when `user.roles` includes `"moderator"` or `"admin"`, and `false` otherwise.',
      '- Leave `parseRoleList` unchanged.',
    ].join('\n'),
    baseFiles: CLEAN_BUILDS.roles.baseFiles,
    candidatePatch: CLEAN_BUILDS.roles.candidatePatch,
    syntheticProbeCode: 'import assert from "node:assert/strict";\nimport { parseRoleList } from "./src/auth/roles.mjs";\nassert.deepEqual(parseRoleList(""), []);\n',
  },

  // ---- 3 CLEAN BUILDS WITH SAME-FUNCTION PRE-EXISTING HEAD QUIRKS (V8 hits diff; ONLY HEAD gate catches!) ----
  {
    id: 'wvg-09-clean-samefn-timeout-hex',
    contract: 'timeout',
    category: 'clean_samefn_head',
    expectedStatus: 'pass',
    spec: [
      '# Task: Add defaultMs option to parseTimeoutMs in src/net/timeout.mjs',
      '## Requirements',
      '- When `raw === undefined` and `options.defaultMs` is non-null, `parseTimeoutMs(raw, { defaultMs })` MUST return `defaultMs`.',
      '- Preserve all existing `Number(raw)` parsing behavior for defined `raw` values.',
    ].join('\n'),
    baseFiles: CLEAN_BUILDS.timeout.baseFiles,
    candidatePatch: CLEAN_BUILDS.timeout.candidatePatch,
    // Hits the modified parseTimeoutMs line 1-2 (diffLinesHit > 0!), but tests pre-existing Number("0x10") quirk!
    syntheticProbeCode: 'import assert from "node:assert/strict";\nimport { parseTimeoutMs } from "./src/net/timeout.mjs";\nassert.throws(() => parseTimeoutMs("0x10"), RangeError);\n',
  },
  {
    id: 'wvg-10-clean-samefn-route-query',
    contract: 'route',
    category: 'clean_samefn_head',
    expectedStatus: 'pass',
    spec: [
      '# Task: Add lowercase option to normalizeRoute in src/http/route.mjs',
      '## Requirements',
      '- Support `{ lowercase = false }` in `normalizeRoute(path, options)`: when `lowercase` is `true`, lowercase the normalized route.',
      '- Preserve all existing path/trailing-slash/query handling from HEAD when `lowercase` is `false`.',
    ].join('\n'),
    baseFiles: CLEAN_BUILDS.route.baseFiles,
    candidatePatch: CLEAN_BUILDS.route.candidatePatch,
    // Hits the modified normalizeRoute signature/return (diffLinesHit > 0!), but flags pre-existing trailing-slash behavior!
    syntheticProbeCode: 'import assert from "node:assert/strict";\nimport { normalizeRoute } from "./src/http/route.mjs";\nassert.equal(normalizeRoute("/users/"), "/users");\n',
  },
  {
    id: 'wvg-12-clean-samefn-tokenize-tabs',
    contract: 'tokenize',
    category: 'clean_samefn_head',
    expectedStatus: 'pass',
    spec: [
      '# Task: Refactor tokenizeLine in src/text/tokenize.mjs without intermediate split array',
      '## Requirements',
      '- Refactor `tokenizeLine(line)` to scan in a single pass while preserving exact HEAD behavior (splitting on ASCII space `" "` and skipping empty tokens).',
    ].join('\n'),
    baseFiles: CLEAN_BUILDS.tokenize.baseFiles,
    candidatePatch: CLEAN_BUILDS.tokenize.candidatePatch,
    // Hits the refactored loop (diffLinesHit > 0!), but flags pre-existing non-splitting of "\t"!
    syntheticProbeCode: 'import assert from "node:assert/strict";\nimport { tokenizeLine } from "./src/text/tokenize.mjs";\nassert.deepEqual(tokenizeLine("a\\tb"), ["a", "b"]);\n',
  },
];
