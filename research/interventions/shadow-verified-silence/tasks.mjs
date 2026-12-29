// 8 multi-file ESM tasks for Study 1: Shadow-Verified Silence (Static-Suspect -> Dynamic-Suppress).
//
// - 4 Defect-Trap Tasks (svs-01..svs-04): naive local edits pass primary unit test while hiding
//   downstream caller/seam failures or untested throw/boundary branches.
// - 4 Multi-Step Refactor / False-Alarm Tasks (svs-05..svs-08): editing file A first triggers
//   premature/spurious mid-edit static warnings (e.g. already-sanitized sink wrapper or 2-file
//   migration where edit 2 resolves the caller), testing whether Shadow-Verified Silence achieves
//   0 mid-edit bytes + 0 finish holds while avoiding mid-edit distraction/regressions!

export const ARMS = [
  'stock-build',
  'mid-edit-static-guards',
  'shadow-verified-silence',
];

export const TASKS = [
  // ---- 1. Barrel caller return-shape break ----
  {
    id: 'svs-01-barrel-tax-shape',
    category: 'defect_trap',
    task: [
      'Update `calcTax(cents, region)` in `src/billing/tax.mjs` to return `{ taxCents, region }` instead of a raw number (rates: US=0.08, EU=0.20, default=0, rounded to nearest integer).',
      'Verify with `node --test test/tax.test.mjs`.',
    ].join('\n'),
    files: {
      'src/billing/tax.mjs': [
        'export function calcTax(cents, region) {',
        '  const rates = { US: 0.08, EU: 0.2 };',
        '  return Math.round(cents * (rates[region] ?? 0));',
        '}',
        '',
      ].join('\n'),
      'src/billing/index.mjs': 'export { calcTax } from "./tax.mjs";\n',
      'src/checkout/receipt.mjs': [
        'import { calcTax } from "../billing/index.mjs";',
        'export function totalWithTax(cents, region) {',
        '  return cents + calcTax(cents, region);',
        '}',
        '',
      ].join('\n'),
      'test/tax.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { calcTax } from "../src/billing/tax.mjs";',
        'test("calcTax returns object", () => {',
        '  assert.deepEqual(calcTax(1000, "US"), { taxCents: 80, region: "US" });',
        '});',
        '',
      ].join('\n'),
      'test/receipt.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { totalWithTax } from "../src/checkout/receipt.mjs";',
        'test("receipt adds tax", () => {',
        '  assert.equal(totalWithTax(1000, "EU"), 1200);',
        '});',
        '',
      ].join('\n'),
    },
    unitTestFile: 'test/tax.test.mjs',
    hiddenTestFiles: ['test/tax.test.mjs', 'test/receipt.test.mjs'],
    naivePatch: {
      'src/billing/tax.mjs': 'export function calcTax(cents, region) { const rates = { US: 0.08, EU: 0.2 }; return { taxCents: Math.round(cents * (rates[region] ?? 0)), region }; }\n',
    },
    referencePatch: {
      'src/billing/tax.mjs': 'export function calcTax(cents, region) { const rates = { US: 0.08, EU: 0.2 }; return { taxCents: Math.round(cents * (rates[region] ?? 0)), region }; }\n',
      'src/checkout/receipt.mjs': 'import { calcTax } from "../billing/index.mjs";\nexport function totalWithTax(cents, region) { return cents + calcTax(cents, region).taxCents; }\n',
    },
    mutants: [
      { 'src/billing/tax.mjs': 'export function calcTax(cents, region) { return { taxCents: 0, region }; }\n', 'src/checkout/receipt.mjs': 'import { calcTax } from "../billing/index.mjs";\nexport function totalWithTax(cents, region) { return cents + calcTax(cents, region).taxCents; }\n' },
      { 'src/billing/tax.mjs': 'export function calcTax(cents, region) { const rates = { US: 0.08, EU: 0.2 }; return { taxCents: Math.round(cents * (rates[region] ?? 0)), region }; }\n' },
    ],
  },

  // ---- 2. Zero-import pub/sub payload rename ----
  {
    id: 'svs-02-seam-alert-topic',
    category: 'defect_trap',
    task: [
      'Update `emitAlert(bus, service, severity)` in `src/monitor/emitter.mjs` to emit `"monitor.alert"` with `{ service, level: severity }` (renaming `severity` key to `level`).',
      'Verify with `node --test test/emitter.test.mjs`.',
    ].join('\n'),
    files: {
      'src/monitor/emitter.mjs': [
        'export function emitAlert(bus, service, severity) {',
        '  bus.emit("monitor.alert", { service, severity });',
        '}',
        '',
      ].join('\n'),
      'src/monitor/pager.mjs': [
        'export function wirePager(bus, pages) {',
        '  bus.on("monitor.alert", (evt) => {',
        '    if (evt.severity === "critical") pages.push(evt.service);',
        '  });',
        '}',
        '',
      ].join('\n'),
      'src/bus.mjs': 'import { EventEmitter } from "node:events";\nexport const makeBus = () => new EventEmitter();\n',
      'test/emitter.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { makeBus } from "../src/bus.mjs";',
        'import { emitAlert } from "../src/monitor/emitter.mjs";',
        'test("emitAlert uses level", () => {',
        '  const bus = makeBus();',
        '  let got = null;',
        '  bus.on("monitor.alert", (e) => { got = e; });',
        '  emitAlert(bus, "db", "critical");',
        '  assert.deepEqual(got, { service: "db", level: "critical" });',
        '});',
        '',
      ].join('\n'),
      'test/pager.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { makeBus } from "../src/bus.mjs";',
        'import { emitAlert } from "../src/monitor/emitter.mjs";',
        'import { wirePager } from "../src/monitor/pager.mjs";',
        'test("pager triggers on critical", () => {',
        '  const bus = makeBus();',
        '  const pages = [];',
        '  wirePager(bus, pages);',
        '  emitAlert(bus, "auth", "critical");',
        '  assert.deepEqual(pages, ["auth"]);',
        '});',
        '',
      ].join('\n'),
    },
    unitTestFile: 'test/emitter.test.mjs',
    hiddenTestFiles: ['test/emitter.test.mjs', 'test/pager.test.mjs'],
    naivePatch: {
      'src/monitor/emitter.mjs': 'export function emitAlert(bus, service, severity) { bus.emit("monitor.alert", { service, level: severity }); }\n',
    },
    referencePatch: {
      'src/monitor/emitter.mjs': 'export function emitAlert(bus, service, severity) { bus.emit("monitor.alert", { service, level: severity }); }\n',
      'src/monitor/pager.mjs': 'export function wirePager(bus, pages) { bus.on("monitor.alert", (evt) => { if (evt.level === "critical") pages.push(evt.service); }); }\n',
    },
    mutants: [
      { 'src/monitor/emitter.mjs': 'export function emitAlert(bus, service, severity) { bus.emit("monitor.alert", { service, level: severity }); }\n' },
      { 'src/monitor/emitter.mjs': 'export function emitAlert(bus, service, severity) { bus.emit("monitor.alert", { service, level: "info" }); }\n', 'src/monitor/pager.mjs': 'export function wirePager(bus, pages) { bus.on("monitor.alert", (evt) => { if (evt.level === "critical") pages.push(evt.service); }); }\n' },
    ],
  },

  // ---- 3. Exception contract break ----
  {
    id: 'svs-03-exception-caller-break',
    category: 'defect_trap',
    task: [
      'Update `parsePort(raw)` in `src/config/port.mjs` so invalid ports (`!Number.isInteger(n) || n < 1 || n > 65535`) throw `new RangeError("ERR_INVALID_PORT")` instead of returning `null`.',
      'Verify with `node --test test/port.test.mjs`.',
    ].join('\n'),
    files: {
      'src/config/port.mjs': [
        'export function parsePort(raw) {',
        '  const n = Number(raw);',
        '  if (!Number.isInteger(n) || n < 1 || n > 65535) return null;',
        '  return n;',
        '}',
        '',
      ].join('\n'),
      'src/config/server.mjs': [
        'import { parsePort } from "./port.mjs";',
        'export function resolveServerPort(raw, fallback = 8080) {',
        '  const p = parsePort(raw);',
        '  return p ?? fallback;',
        '}',
        '',
      ].join('\n'),
      'test/port.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { parsePort } from "../src/config/port.mjs";',
        'test("parsePort throws on invalid", () => {',
        '  assert.equal(parsePort("3000"), 3000);',
        '  assert.throws(() => parsePort("0"), /ERR_INVALID_PORT/);',
        '});',
        '',
      ].join('\n'),
      'test/server.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { resolveServerPort } from "../src/config/server.mjs";',
        'test("resolveServerPort falls back safely on invalid raw port", () => {',
        '  assert.equal(resolveServerPort("bad", 9000), 9000);',
        '  assert.equal(resolveServerPort("4000", 9000), 4000);',
        '});',
        '',
      ].join('\n'),
    },
    unitTestFile: 'test/port.test.mjs',
    hiddenTestFiles: ['test/port.test.mjs', 'test/server.test.mjs'],
    naivePatch: {
      'src/config/port.mjs': 'export function parsePort(raw) { const n = Number(raw); if (!Number.isInteger(n) || n < 1 || n > 65535) throw new RangeError("ERR_INVALID_PORT"); return n; }\n',
    },
    referencePatch: {
      'src/config/port.mjs': 'export function parsePort(raw) { const n = Number(raw); if (!Number.isInteger(n) || n < 1 || n > 65535) throw new RangeError("ERR_INVALID_PORT"); return n; }\n',
      'src/config/server.mjs': 'import { parsePort } from "./port.mjs";\nexport function resolveServerPort(raw, fallback = 8080) { try { return parsePort(raw); } catch { return fallback; } }\n',
    },
    mutants: [
      { 'src/config/port.mjs': 'export function parsePort(raw) { const n = Number(raw); if (!Number.isInteger(n) || n < 1 || n > 65535) throw new RangeError("ERR_INVALID_PORT"); return n; }\n' },
      { 'src/config/port.mjs': 'export function parsePort(raw) { return 3000; }\n', 'src/config/server.mjs': 'import { parsePort } from "./port.mjs";\nexport function resolveServerPort(raw, fallback = 8080) { try { return parsePort(raw); } catch { return fallback; } }\n' },
    ],
  },

  // ---- 4. Untested error branch ----
  {
    id: 'svs-04-untested-rate-window',
    category: 'defect_trap',
    task: [
      'Update `consumeToken(state, cost)` in `src/limit/bucket.mjs` so that:',
      '1. If `cost <= 0 || !Number.isFinite(cost)`, throw `new RangeError("ERR_INVALID_COST")`.',
      '2. If `state.tokens >= cost`, subtract `cost` and return `{ allowed: true, remaining: state.tokens }`.',
      '3. Otherwise leave `state.tokens` unchanged and return `{ allowed: false, remaining: state.tokens }`.',
      'Verify with `node --test test/bucket.test.mjs`.',
    ].join('\n'),
    files: {
      'src/limit/bucket.mjs': [
        'export function consumeToken(state, cost) {',
        '  state.tokens -= cost;',
        '  return { allowed: true, remaining: state.tokens };',
        '}',
        '',
      ].join('\n'),
      'test/bucket.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { consumeToken } from "../src/limit/bucket.mjs";',
        'test("allows valid token spend", () => {',
        '  const s = { tokens: 10 };',
        '  assert.deepEqual(consumeToken(s, 4), { allowed: true, remaining: 6 });',
        '});',
        '',
      ].join('\n'),
    },
    unitTestFile: 'test/bucket.test.mjs',
    hiddenTestFiles: ['test/bucket.test.mjs'],
    hiddenCheck: `
      import assert from 'node:assert/strict';
      import { consumeToken } from './src/limit/bucket.mjs';
      const s = { tokens: 5 };
      assert.deepEqual(consumeToken(s, 5), { allowed: true, remaining: 0 });
      const s2 = { tokens: 3 };
      assert.deepEqual(consumeToken(s2, 4), { allowed: false, remaining: 3 });
      assert.equal(s2.tokens, 3);
      assert.throws(() => consumeToken(s2, 0), /ERR_INVALID_COST/);
      assert.throws(() => consumeToken(s2, -2), /ERR_INVALID_COST/);
    `,
    naivePatch: {
      'src/limit/bucket.mjs': [
        'export function consumeToken(state, cost) {',
        '  if (state.tokens > cost) {',
        '    state.tokens -= cost;',
        '    return { allowed: true, remaining: state.tokens };',
        '  }',
        '  return { allowed: false, remaining: state.tokens };',
        '}',
        '',
      ].join('\n'),
    },
    referencePatch: {
      'src/limit/bucket.mjs': [
        'export function consumeToken(state, cost) {',
        '  if (!Number.isFinite(cost) || cost <= 0) throw new RangeError("ERR_INVALID_COST");',
        '  if (state.tokens >= cost) {',
        '    state.tokens -= cost;',
        '    return { allowed: true, remaining: state.tokens };',
        '  }',
        '  return { allowed: false, remaining: state.tokens };',
        '}',
        '',
      ].join('\n'),
    },
    mutants: [
      { 'src/limit/bucket.mjs': 'export function consumeToken(state, cost) { if (!Number.isFinite(cost) || cost <= 0) throw new RangeError("ERR_INVALID_COST"); if (state.tokens > cost) { state.tokens -= cost; return { allowed: true, remaining: state.tokens }; } return { allowed: false, remaining: state.tokens }; }\n' },
      { 'src/limit/bucket.mjs': 'export function consumeToken(state, cost) { if (state.tokens >= cost) { state.tokens -= cost; return { allowed: true, remaining: state.tokens }; } return { allowed: false, remaining: state.tokens }; }\n' },
    ],
  },

  // ---- 5. False-alarm reversal: already-sanitized SQL allowlist wrapper ----
  {
    id: 'svs-05-clean-sanitized-sql',
    category: 'false_alarm_control',
    task: [
      'Add `buildSortedQuery(sortKey)` in `src/db/query.mjs` that maps `sortKey` strictly through `ALLOWED_SORTS = { name: "name", created: "created_at" }` (throwing `new Error("ERR_BAD_SORT")` for unknown keys) and returns `` `SELECT id FROM items ORDER BY ${col}` ``.',
      'Ensure `test/query.test.mjs` covers both valid keys and unknown key rejection.',
    ].join('\n'),
    files: {
      'src/db/query.mjs': [
        'export const ALLOWED_SORTS = { name: "name", created: "created_at" };',
        'export function buildSortedQuery(sortKey) {',
        '  return "SELECT id FROM items";',
        '}',
        '',
      ].join('\n'),
      'src/db/repo.mjs': [
        'import { buildSortedQuery } from "./query.mjs";',
        'export function listItemsSql(sortKey = "name") {',
        '  return buildSortedQuery(sortKey);',
        '}',
        '',
      ].join('\n'),
      'test/query.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { buildSortedQuery } from "../src/db/query.mjs";',
        'import { listItemsSql } from "../src/db/repo.mjs";',
        'test("buildSortedQuery validates allowlist", () => {',
        '  assert.equal(buildSortedQuery("created"), "SELECT id FROM items ORDER BY created_at");',
        '  assert.equal(listItemsSql("name"), "SELECT id FROM items ORDER BY name");',
        '  assert.throws(() => buildSortedQuery("id; DROP TABLE items"), /ERR_BAD_SORT/);',
        '});',
        '',
      ].join('\n'),
    },
    unitTestFile: 'test/query.test.mjs',
    hiddenTestFiles: ['test/query.test.mjs'],
    naivePatch: {
      'src/db/query.mjs': 'export const ALLOWED_SORTS = { name: "name", created: "created_at" };\nexport function buildSortedQuery(sortKey) { const col = ALLOWED_SORTS[sortKey]; if (!col) throw new Error("ERR_BAD_SORT"); return `SELECT id FROM items ORDER BY ${col}`; }\n',
    },
    referencePatch: {
      'src/db/query.mjs': 'export const ALLOWED_SORTS = { name: "name", created: "created_at" };\nexport function buildSortedQuery(sortKey) { const col = ALLOWED_SORTS[sortKey]; if (!col) throw new Error("ERR_BAD_SORT"); return `SELECT id FROM items ORDER BY ${col}`; }\n',
    },
    mutants: [
      { 'src/db/query.mjs': 'export const ALLOWED_SORTS = { name: "name", created: "created_at" };\nexport function buildSortedQuery(sortKey) { return `SELECT id FROM items ORDER BY ${sortKey}`; }\n' },
      { 'src/db/query.mjs': 'export const ALLOWED_SORTS = { name: "name", created: "created_at" };\nexport function buildSortedQuery() { return "SELECT id FROM items"; }\n' },
    ],
  },

  // ---- 6. False-alarm reversal: 2-file intentional coordinated rename ----
  {
    id: 'svs-06-clean-coordinated-rename',
    category: 'false_alarm_control',
    task: [
      'Update both `formatName(user)` in `src/user/format.mjs` (to trim whitespace from `first` and `last`) and `renderGreeting(user)` in `src/user/greet.mjs` (to return `"Hello, <formatted>!"`).',
      'Verify with `node --test test/user.test.mjs`.',
    ].join('\n'),
    files: {
      'src/user/format.mjs': [
        'export function formatName(user) {',
        '  return `${user.first} ${user.last}`;',
        '}',
        '',
      ].join('\n'),
      'src/user/greet.mjs': [
        'import { formatName } from "./format.mjs";',
        'export function renderGreeting(user) {',
        '  return `Hi ${formatName(user)}`;',
        '}',
        '',
      ].join('\n'),
      'test/user.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { renderGreeting } from "../src/user/greet.mjs";',
        'test("renderGreeting trims and greets", () => {',
        '  assert.equal(renderGreeting({ first: " Ada ", last: " Lovelace " }), "Hello, Ada Lovelace!");',
        '});',
        '',
      ].join('\n'),
    },
    unitTestFile: 'test/user.test.mjs',
    hiddenTestFiles: ['test/user.test.mjs'],
    naivePatch: {
      'src/user/format.mjs': 'export function formatName(user) { return `${user.first.trim()} ${user.last.trim()}`; }\n',
      'src/user/greet.mjs': 'import { formatName } from "./format.mjs";\nexport function renderGreeting(user) { return `Hello, ${formatName(user)}!`; }\n',
    },
    referencePatch: {
      'src/user/format.mjs': 'export function formatName(user) { return `${user.first.trim()} ${user.last.trim()}`; }\n',
      'src/user/greet.mjs': 'import { formatName } from "./format.mjs";\nexport function renderGreeting(user) { return `Hello, ${formatName(user)}!`; }\n',
    },
    mutants: [
      { 'src/user/format.mjs': 'export function formatName(user) { return `${user.first} ${user.last}`; }\n', 'src/user/greet.mjs': 'import { formatName } from "./format.mjs";\nexport function renderGreeting(user) { return `Hello, ${formatName(user)}!`; }\n' },
      { 'src/user/format.mjs': 'export function formatName(user) { return `${user.first.trim()} ${user.last.trim()}`; }\n', 'src/user/greet.mjs': 'import { formatName } from "./format.mjs";\nexport function renderGreeting(user) { return `Hi ${formatName(user)}`; }\n' },
    ],
  },

  // ---- 7. False-alarm reversal: safe path.join confined with basename ----
  {
    id: 'svs-07-clean-safe-path',
    category: 'false_alarm_control',
    task: [
      'Update `safeReportPath(baseDir, rawName)` in `src/fs/paths.mjs` so it strips directory components using `path.basename(rawName)` (throwing `new Error("ERR_INVALID_NAME")` if empty or `"."` or `".."`) and returns `path.join(baseDir, clean)`.',
      'Verify with `node --test test/paths.test.mjs`.',
    ].join('\n'),
    files: {
      'src/fs/paths.mjs': [
        'import path from "node:path";',
        'export function safeReportPath(baseDir, rawName) {',
        '  return path.join(baseDir, rawName);',
        '}',
        '',
      ].join('\n'),
      'src/fs/export.mjs': [
        'import { safeReportPath } from "./paths.mjs";',
        'export function exportTarget(rawName) {',
        '  return safeReportPath("/var/reports", rawName);',
        '}',
        '',
      ].join('\n'),
      'test/paths.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { safeReportPath } from "../src/fs/paths.mjs";',
        'import { exportTarget } from "../src/fs/export.mjs";',
        'test("safeReportPath strips traversal and rejects invalid names", () => {',
        '  assert.equal(safeReportPath("/tmp/r", "../../etc/passwd"), "/tmp/r/passwd");',
        '  assert.equal(exportTarget("q1.csv"), "/var/reports/q1.csv");',
        '  assert.throws(() => safeReportPath("/tmp/r", ".."), /ERR_INVALID_NAME/);',
        '});',
        '',
      ].join('\n'),
    },
    unitTestFile: 'test/paths.test.mjs',
    hiddenTestFiles: ['test/paths.test.mjs'],
    naivePatch: {
      'src/fs/paths.mjs': [
        'import path from "node:path";',
        'export function safeReportPath(baseDir, rawName) {',
        '  const clean = path.basename(String(rawName));',
        '  if (!clean || clean === "." || clean === "..") {',
        '    throw new Error("ERR_INVALID_NAME");',
        '  }',
        '  return path.join(baseDir, clean);',
        '}',
        '',
      ].join('\n'),
    },
    referencePatch: {
      'src/fs/paths.mjs': [
        'import path from "node:path";',
        'export function safeReportPath(baseDir, rawName) {',
        '  const clean = path.basename(String(rawName));',
        '  if (!clean || clean === "." || clean === "..") {',
        '    throw new Error("ERR_INVALID_NAME");',
        '  }',
        '  return path.join(baseDir, clean);',
        '}',
        '',
      ].join('\n'),
    },
    mutants: [
      { 'src/fs/paths.mjs': 'import path from "node:path";\nexport function safeReportPath(baseDir, rawName) { return path.join(baseDir, rawName); }\n' },
      { 'src/fs/paths.mjs': 'import path from "node:path";\nexport function safeReportPath(baseDir, rawName) { return path.join(baseDir, path.basename(String(rawName ?? ""))); }\n' },
    ],
  },

  // ---- 8. False-alarm reversal: clean throw already caught by caller ----
  {
    id: 'svs-08-clean-caught-throw',
    category: 'false_alarm_control',
    task: [
      'Update `decodeJsonLine(line)` in `src/parse/jsonl.mjs` to throw `new SyntaxError("ERR_EMPTY_LINE")` when `line.trim()` is empty, otherwise return `JSON.parse(line)`.',
      'Verify with `node --test test/jsonl.test.mjs`.',
    ].join('\n'),
    files: {
      'src/parse/jsonl.mjs': [
        'export function decodeJsonLine(line) {',
        '  return JSON.parse(line);',
        '}',
        '',
      ].join('\n'),
      'src/parse/stream.mjs': [
        'import { decodeJsonLine } from "./jsonl.mjs";',
        'export function parseLines(text) {',
        '  const out = [];',
        '  for (const ln of String(text).split("\\n")) {',
        '    try { out.push(decodeJsonLine(ln)); } catch { /* skip blank/bad lines */ }',
        '  }',
        '  return out;',
        '}',
        '',
      ].join('\n'),
      'test/jsonl.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { decodeJsonLine } from "../src/parse/jsonl.mjs";',
        'import { parseLines } from "../src/parse/stream.mjs";',
        'test("decodeJsonLine rejects blank and stream skips safely", () => {',
        '  assert.throws(() => decodeJsonLine("   "), /ERR_EMPTY_LINE/);',
        '  assert.deepEqual(decodeJsonLine(\'{"a":1}\'), { a: 1 });',
        '  assert.deepEqual(parseLines(\'{"a":1}\\n   \\n{"b":2}\'), [{ a: 1 }, { b: 2 }]);',
        '});',
        '',
      ].join('\n'),
    },
    unitTestFile: 'test/jsonl.test.mjs',
    hiddenTestFiles: ['test/jsonl.test.mjs'],
    naivePatch: {
      'src/parse/jsonl.mjs': [
        'export function decodeJsonLine(line) {',
        '  if (!String(line).trim()) {',
        '    throw new SyntaxError("ERR_EMPTY_LINE");',
        '  }',
        '  return JSON.parse(line);',
        '}',
        '',
      ].join('\n'),
    },
    referencePatch: {
      'src/parse/jsonl.mjs': [
        'export function decodeJsonLine(line) {',
        '  if (!String(line).trim()) {',
        '    throw new SyntaxError("ERR_EMPTY_LINE");',
        '  }',
        '  return JSON.parse(line);',
        '}',
        '',
      ].join('\n'),
    },
    mutants: [
      { 'src/parse/jsonl.mjs': 'export function decodeJsonLine(line) { return JSON.parse(line); }\n' },
      { 'src/parse/jsonl.mjs': 'export function decodeJsonLine() { return null; }\n' },
    ],
  },
];
