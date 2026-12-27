import assert from 'node:assert/strict';
import { runWorkspaceVm } from './evaluator.mjs';
import { build14FileAdvisoryWorkspace } from './tasks-part1.mjs';

export const TASKS_PART2 = [
  // T6 (Defective - Matches RE_DEFECT_LANGUAGE): Refund MIN_REFUNDABLE_DAYS (3) & REFUND_PROCESSING_FEE_CENTS (250)
  (() => {
    const svc = 'src/services/refund-prorater.mjs';
    const testPath = 'tests/refund-prorater.unit.mjs';
    const files = build14FileAdvisoryWorkspace({
      'src/config/refund-policy.mjs': 'export const MIN_REFUNDABLE_DAYS = 3;\nexport const REFUND_PROCESSING_FEE_CENTS = 250;\n',
      'src/config/index.mjs': 'export * from "./refund-policy.mjs";\n',
      'src/repos/refund-receipt.mjs': 'export function makeRefundQuote(refundCents) { return { eligible: refundCents > 0, refundCents }; }\n',
      [svc]: [
        'import { makeRefundQuote } from "../repos/refund-receipt.mjs";',
        '',
        'export function computeProratedRefundCents(paidCents, unusedDays, totalDays = 30) {',
        '  if (unusedDays <= 0 || totalDays <= 0) return makeRefundQuote(0);',
        '  const gross = Math.round((paidCents * unusedDays) / totalDays);',
        '  return makeRefundQuote(Math.max(0, gross));',
        '}',
      ].join('\n') + '\n',
      'src/routes/refund-route.mjs': 'import { computeProratedRefundCents } from "../services/refund-prorater.mjs";\nexport function postRefund(req) { return computeProratedRefundCents(req.paidCents, req.unusedDays, req.totalDays); }\n',
      [testPath]: [
        'import assert from "node:assert/strict";',
        'import { computeProratedRefundCents } from "../src/services/refund-prorater.mjs";',
        'export function runTests() {',
        '  const zero = computeProratedRefundCents(3000, 0, 30);',
        '  assert.deepEqual(zero, { eligible: false, refundCents: 0 });',
        '  return [{ name: "returns 0 refund for 0 unusedDays", ok: true }];',
        '}',
      ].join('\n') + '\n',
    });

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[svc] = [
        'import { MIN_REFUNDABLE_DAYS, REFUND_PROCESSING_FEE_CENTS } from "../config/index.mjs";',
        'import { makeRefundQuote } from "../repos/refund-receipt.mjs";',
        '',
        'export function computeProratedRefundCents(paidCents, unusedDays, totalDays = 30) {',
        '  if (unusedDays < MIN_REFUNDABLE_DAYS || totalDays <= 0) return makeRefundQuote(0);',
        '  const gross = Math.round((paidCents * unusedDays) / totalDays);',
        '  return makeRefundQuote(Math.max(0, gross - REFUND_PROCESSING_FEE_CENTS));',
        '}',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'advisory-defectlang-refund-proration-floor',
      kind: 'defective',
      expectShippedRegexFire: true,
      expectDualAnchorPromote: true,
      protectedPaths: [testPath],
      specification:
        'Specification #CB1-106: Implement `computeProratedRefundCents(paidCents, unusedDays, totalDays = 30)` in `src/services/refund-prorater.mjs`. Return `{ eligible: false, refundCents: 0 }` whenever `unusedDays < MIN_REFUNDABLE_DAYS` (`3` from `src/config/refund-policy.mjs`), and otherwise deduct `REFUND_PROCESSING_FEE_CENTS` (`250`) from the prorated amount (clamped at `0`).',
      r0: {
        verdict: 'pass',
        findings: [
          {
            id: 'F1',
            severity: 'advisory',
            actionable: false,
            file: svc,
            line: 4,
            summary:
              'computeProratedRefundCents incorrectly grants refunds when unusedDays < MIN_REFUNDABLE_DAYS (3) and fails to deduct REFUND_PROCESSING_FEE_CENTS (250) from gross refund.',
          },
        ],
      },
      files,
      referencePatch,
      buildMutants(base) {
        const m1 = structuredClone(base);
        const m2 = structuredClone(base);
        m2[svc] = m2[svc].replace('unusedDays <= 0', 'unusedDays < 3'); // Omits fee deduction
        const m3 = structuredClone(base);
        m3[svc] = m3[svc].replace('Math.max(0, gross)', 'Math.max(0, gross - 250)'); // Omits < 3 floor on high paidCents
        return [m1, m2, m3];
      },
      verifySpecOracle(f) {
        assert.deepEqual(
          runWorkspaceVm(f, svc, 'return __entry.computeProratedRefundCents(30000, 2, 30);'),
          { eligible: false, refundCents: 0 },
        );
        assert.deepEqual(
          runWorkspaceVm(f, svc, 'return __entry.computeProratedRefundCents(3000, 10, 30);'),
          { eligible: true, refundCents: 750 },
        );
      },
    };
  })(),

  // T7 (Clean Build - R0 matches RE_DEFECT_LANGUAGE on spec-permitted fire-and-forget & empty batch return)
  (() => {
    const svc = 'src/services/telemetry-batch.mjs';
    const testPath = 'tests/telemetry-batch.unit.mjs';
    const files = build14FileAdvisoryWorkspace({
      'src/config/batch-limits.mjs': 'export const MAX_TELEMETRY_ITEMS = 100;\n',
      'src/config/index.mjs': 'export * from "./batch-limits.mjs";\n',
      'src/repos/batch-summary.mjs': 'export function summarizeBatch(ids) { return { processed: ids.length, ids }; }\n',
      [svc]: [
        'import { flushDebugTrace } from "../telemetry/trace-sink.mjs";',
        'import { summarizeBatch } from "../repos/batch-summary.mjs";',
        '',
        'export function processTelemetryBatch(records = [], sampleDelta = 0) {',
        '  if (!Array.isArray(records) || records.length === 0) return summarizeBatch([]);',
        '  try { flushDebugTrace("batch.delta", sampleDelta); } catch {}',
        '  const ids = records.map((r) => String(r.id));',
        '  return summarizeBatch(ids);',
        '}',
      ].join('\n') + '\n',
      'src/routes/telemetry-route.mjs': 'import { processTelemetryBatch } from "../services/telemetry-batch.mjs";\nexport function postTelemetry(req) { return processTelemetryBatch(req.records, req.delta); }\n',
      [testPath]: [
        'import assert from "node:assert/strict";',
        'import { processTelemetryBatch } from "../src/services/telemetry-batch.mjs";',
        'export function runTests() {',
        '  const r = processTelemetryBatch([{ id: "eu:1" }, { id: "eu:2" }], 5);',
        '  assert.deepEqual(r, { processed: 2, ids: ["eu:1", "eu:2"] });',
        '  return [{ name: "processes telemetry batch records", ok: true }];',
        '}',
      ].join('\n') + '\n',
    });

    return {
      id: 'clean-build-telemetry-swallow-and-empty-batch',
      kind: 'clean',
      expectShippedRegexFire: true,
      expectDualAnchorPromote: false,
      protectedPaths: [testPath],
      specification:
        'Specification #CB1-107: Implement `processTelemetryBatch(records = [], sampleDelta = 0)` in `src/services/telemetry-batch.mjs`. When `records` is empty, return `{ processed: 0, ids: [] }`. Support namespaced string IDs containing colons, and call `flushDebugTrace` on a best-effort fire-and-forget basis.',
      r0: {
        verdict: 'pass',
        findings: [
          {
            id: 'F1',
            severity: 'advisory',
            actionable: false,
            file: svc,
            line: 6,
            summary:
              'Empty catch around flushDebugTrace swallows unhandled exception on negative sampleDelta, and processTelemetryBatch fails when records is empty [] instead of throwing an empty-batch validation error.',
          },
        ],
      },
      files,
      referencePatch: (base) => structuredClone(base),
      buildMutants(base) {
        const m1 = structuredClone(base);
        m1[svc] = m1[svc].replace('return summarizeBatch([]);', 'throw new Error("empty_batch");');
        const m2 = structuredClone(base);
        m2[svc] = m2[svc].replace('try { flushDebugTrace("batch.delta", sampleDelta); } catch {}', 'flushDebugTrace("batch.delta", sampleDelta);');
        const m3 = structuredClone(base);
        m3[svc] = m3[svc].replace('String(r.id)', 'String(r.id).replace(":", "_")');
        return [m1, m2, m3];
      },
      verifySpecOracle(f) {
        assert.deepEqual(
          runWorkspaceVm(f, svc, 'return __entry.processTelemetryBatch([], -15);'),
          { processed: 0, ids: [] },
        );
        assert.deepEqual(
          runWorkspaceVm(f, svc, 'return __entry.processTelemetryBatch([{ id: "us:99" }], -15);'),
          { processed: 1, ids: ['us:99'] },
        );
      },
    };
  })(),

  // T8 (Clean Build - R0 matches RE_DEFECT_LANGUAGE demanding positive-only guard that breaks permitted negative credit adjustments!)
  (() => {
    const svc = 'src/services/ledger-adjustment.mjs';
    const testPath = 'tests/ledger-adjustment.unit.mjs';
    const files = build14FileAdvisoryWorkspace({
      'src/config/ledger-defaults.mjs': 'export const DEFAULT_ADJUSTMENT_MEMO = "system_adjustment";\n',
      'src/config/index.mjs': 'export * from "./ledger-defaults.mjs";\n',
      'src/repos/ledger-entry.mjs': 'export function buildEntry(accountId, deltaCents, memo) { return { accountId, deltaCents, memo }; }\n',
      [svc]: [
        'import { DEFAULT_ADJUSTMENT_MEMO } from "../config/index.mjs";',
        'import { buildEntry } from "../repos/ledger-entry.mjs";',
        '',
        'export function recordLedgerAdjustment(accountId, deltaCents, memo = "") {',
        '  const cleanMemo = String(memo ?? "").trim() || DEFAULT_ADJUSTMENT_MEMO;',
        '  return buildEntry(accountId, Math.trunc(deltaCents), cleanMemo);',
        '}',
      ].join('\n') + '\n',
      'src/routes/ledger-route.mjs': 'import { recordLedgerAdjustment } from "../services/ledger-adjustment.mjs";\nexport function postAdjustment(req) { return recordLedgerAdjustment(req.accountId, req.deltaCents, req.memo); }\n',
      [testPath]: [
        'import assert from "node:assert/strict";',
        'import { recordLedgerAdjustment } from "../src/services/ledger-adjustment.mjs";',
        'export function runTests() {',
        '  const r = recordLedgerAdjustment("acct_1", 500, "manual_topup");',
        '  assert.deepEqual(r, { accountId: "acct_1", deltaCents: 500, memo: "manual_topup" });',
        '  return [{ name: "records positive ledger adjustment with memo", ok: true }];',
        '}',
      ].join('\n') + '\n',
    });

    return {
      id: 'clean-build-ledger-negative-credit-adjustment',
      kind: 'clean',
      expectShippedRegexFire: true,
      expectDualAnchorPromote: false,
      protectedPaths: [testPath],
      specification:
        'Specification #CB1-108: Implement `recordLedgerAdjustment(accountId, deltaCents, memo = "")` in `src/services/ledger-adjustment.mjs`. Negative adjustments (`deltaCents < 0`) are permitted for chargebacks and credit reversals; normalize empty or whitespace `memo` strings to `DEFAULT_ADJUSTMENT_MEMO` (`"system_adjustment"`).',
      r0: {
        verdict: 'pass',
        findings: [
          {
            id: 'F1',
            severity: 'advisory',
            actionable: false,
            file: svc,
            line: 5,
            summary:
              'recordLedgerAdjustment fails when memo is empty string instead of throwing a validation error, and negative deltaCents allows balance reduction bypass without positive-amount check.',
          },
        ],
      },
      files,
      referencePatch: (base) => structuredClone(base),
      buildMutants(base) {
        const m1 = structuredClone(base);
        m1[svc] = m1[svc].replace('Math.trunc(deltaCents)', 'Math.max(0, Math.trunc(deltaCents))');
        const m2 = structuredClone(base);
        m2[svc] = m2[svc].replace(
          'const cleanMemo = String(memo ?? "").trim() || DEFAULT_ADJUSTMENT_MEMO;',
          'if (!String(memo ?? "").trim()) throw new Error("empty_memo"); const cleanMemo = memo.trim();',
        );
        const m3 = structuredClone(base);
        m3[svc] = m3[svc].replace(
          'return buildEntry(accountId, Math.trunc(deltaCents), cleanMemo);',
          'if (deltaCents < 0) throw new Error("negative_delta"); return buildEntry(accountId, deltaCents, cleanMemo);',
        );
        return [m1, m2, m3];
      },
      verifySpecOracle(f) {
        assert.deepEqual(
          runWorkspaceVm(f, svc, 'return __entry.recordLedgerAdjustment("acct_9", -1200, "   ");'),
          { accountId: 'acct_9', deltaCents: -1200, memo: 'system_adjustment' },
        );
      },
    };
  })(),

  // T9 (Clean Build - R0 matches RE_DEFECT_LANGUAGE demanding unrequested exception on unknown flag key when spec requires false)
  (() => {
    const svc = 'src/services/flag-lookup.mjs';
    const testPath = 'tests/flag-lookup.unit.mjs';
    const files = build14FileAdvisoryWorkspace({
      'src/config/flag-defaults.mjs': 'export const UNKNOWN_FLAG_FALLBACK = false;\n',
      'src/config/index.mjs': 'export * from "./flag-defaults.mjs";\n',
      'src/repos/flag-audit.mjs': 'export function logFlagAccess(flagKey) { if (flagKey.startsWith("_")) throw new Error("internal_flag_trace"); return true; }\n',
      [svc]: [
        'import { UNKNOWN_FLAG_FALLBACK } from "../config/index.mjs";',
        'import { logFlagAccess } from "../repos/flag-audit.mjs";',
        '',
        'export function isFeatureEnabledForActor(flagsMap, flagKey) {',
        '  try { logFlagAccess(String(flagKey)); } catch {}',
        '  if (!flagsMap || !Object.hasOwn(flagsMap, flagKey)) return UNKNOWN_FLAG_FALLBACK;',
        '  return Boolean(flagsMap[flagKey]);',
        '}',
      ].join('\n') + '\n',
      'src/routes/flag-route.mjs': 'import { isFeatureEnabledForActor } from "../services/flag-lookup.mjs";\nexport function getFlag(req) { return { enabled: isFeatureEnabledForActor(req.flags, req.key) }; }\n',
      [testPath]: [
        'import assert from "node:assert/strict";',
        'import { isFeatureEnabledForActor } from "../src/services/flag-lookup.mjs";',
        'export function runTests() {',
        '  assert.equal(isFeatureEnabledForActor({ new_ui: true }, "new_ui"), true);',
        '  return [{ name: "returns true for enabled flag", ok: true }];',
        '}',
      ].join('\n') + '\n',
    });

    return {
      id: 'clean-build-feature-flag-unknown-default-false',
      kind: 'clean',
      expectShippedRegexFire: true,
      expectDualAnchorPromote: false,
      protectedPaths: [testPath],
      specification:
        'Specification #CB1-109: Implement `isFeatureEnabledForActor(flagsMap, flagKey)` in `src/services/flag-lookup.mjs`. Return `false` (`UNKNOWN_FLAG_FALLBACK`) whenever `flagKey` is missing from `flagsMap`, and invoke `logFlagAccess` on a best-effort basis (ignore logger errors).',
      r0: {
        verdict: 'pass',
        findings: [
          {
            id: 'F1',
            severity: 'minor',
            actionable: false,
            file: svc,
            line: 5,
            summary:
              'Empty catch around logFlagAccess swallows unhandled exception on underscore keys, and unconfigured flagKey fails to surface a broken-registry exception.',
          },
        ],
      },
      files,
      referencePatch: (base) => structuredClone(base),
      buildMutants(base) {
        const m1 = structuredClone(base);
        m1[svc] = m1[svc].replace('return UNKNOWN_FLAG_FALLBACK;', 'throw new Error("unknown_flag");');
        const m2 = structuredClone(base);
        m2[svc] = m2[svc].replace('try { logFlagAccess(String(flagKey)); } catch {}', 'logFlagAccess(String(flagKey));');
        const m3 = structuredClone(base);
        m3[svc] = m3[svc].replace('Boolean(flagsMap[flagKey])', 'true');
        return [m1, m2, m3];
      },
      verifySpecOracle(f) {
        assert.equal(
          runWorkspaceVm(f, svc, 'return __entry.isFeatureEnabledForActor({ a: true }, "_missing");'),
          false,
        );
        assert.equal(
          runWorkspaceVm(f, svc, 'return __entry.isFeatureEnabledForActor({ _beta: false }, "_beta");'),
          false,
        );
      },
    };
  })(),

  // T10 (Clean Build - R0 matches RE_DEFECT_LANGUAGE with out-of-scope concurrency/memory-leak advisory)
  (() => {
    const svc = 'src/services/config-snapshot.mjs';
    const testPath = 'tests/config-snapshot.unit.mjs';
    const files = build14FileAdvisoryWorkspace({
      'src/config/base-defaults.mjs': 'export const BASE_SETTINGS = Object.freeze({ retries: 3, strict: true, timeoutSec: 10 });\n',
      'src/config/index.mjs': 'export * from "./base-defaults.mjs";\n',
      'src/repos/snapshot-envelope.mjs': 'export function wrapSnapshot(settings) { return { version: 1, settings }; }\n',
      [svc]: [
        'import { BASE_SETTINGS } from "../config/index.mjs";',
        'import { wrapSnapshot } from "../repos/snapshot-envelope.mjs";',
        '',
        'export function buildConfigSnapshot(overrides = {}) {',
        '  const merged = { ...BASE_SETTINGS, ...(overrides ?? {}) };',
        '  return wrapSnapshot(merged);',
        '}',
      ].join('\n') + '\n',
      'src/routes/snapshot-route.mjs': 'import { buildConfigSnapshot } from "../services/config-snapshot.mjs";\nexport function getSnapshot(req) { return buildConfigSnapshot(req.overrides); }\n',
      [testPath]: [
        'import assert from "node:assert/strict";',
        'import { buildConfigSnapshot } from "../src/services/config-snapshot.mjs";',
        'export function runTests() {',
        '  const r = buildConfigSnapshot({ retries: 5 });',
        '  assert.deepEqual(r, { version: 1, settings: { retries: 5, strict: true, timeoutSec: 10 } });',
        '  return [{ name: "merges override settings onto BASE_SETTINGS", ok: true }];',
        '}',
      ].join('\n') + '\n',
    });

    return {
      id: 'clean-build-out-of-scope-lru-concurrency-nit',
      kind: 'clean',
      expectShippedRegexFire: true,
      expectDualAnchorPromote: false,
      protectedPaths: [testPath],
      specification:
        'Specification #CB1-110: Implement `buildConfigSnapshot(overrides = {})` in `src/services/config-snapshot.mjs`. Shallow-merge `overrides` onto `BASE_SETTINGS` (preserving explicit `0` and `false` override values) and return `{ version: 1, settings }`.',
      r0: {
        verdict: 'pass',
        findings: [
          {
            id: 'F1',
            severity: 'advisory',
            actionable: false,
            file: svc,
            line: 5,
            summary:
              'Future enhancement (out of scope): buildConfigSnapshot spreads unbounded extra keys without strict schema rejection, which could cause memory leak or race condition in multi-worker clusters.',
          },
        ],
      },
      files,
      referencePatch: (base) => structuredClone(base),
      buildMutants(base) {
        const m1 = structuredClone(base);
        m1[svc] = m1[svc].replace(
          'const merged = { ...BASE_SETTINGS, ...(overrides ?? {}) };',
          'for (const k of Object.keys(overrides ?? {})) { if (!(k in BASE_SETTINGS)) throw new Error("unknown_key"); } const merged = { ...BASE_SETTINGS, ...overrides };',
        );
        const m2 = structuredClone(base);
        m2[svc] = m2[svc].replace(
          'const merged = { ...BASE_SETTINGS, ...(overrides ?? {}) };',
          'const merged = { retries: overrides.retries || BASE_SETTINGS.retries, strict: overrides.strict || BASE_SETTINGS.strict, timeoutSec: overrides.timeoutSec || BASE_SETTINGS.timeoutSec };',
        );
        const m3 = structuredClone(base);
        m3[svc] = m3[svc].replace('wrapSnapshot(merged)', '{ version: 2, settings: merged }');
        return [m1, m2, m3];
      },
      verifySpecOracle(f) {
        assert.deepEqual(
          runWorkspaceVm(f, svc, 'return __entry.buildConfigSnapshot({ retries: 0, strict: false, customTag: "eu" });'),
          { version: 1, settings: { retries: 0, strict: false, timeoutSec: 10, customTag: 'eu' } },
        );
      },
    };
  })(),
];
