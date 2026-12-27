import assert from 'node:assert/strict';
import { runWorkspaceVm } from './evaluator.mjs';
import { build14FileDimensionalWorkspace } from './tasks-part1.mjs';

export const TASKS_PART2 = [
  // T6 (MONEY Return Unit USD -> cents, 2 downstream callers + 1 aligned sibling): Shipping rebate return unit
  (() => {
    const targetFile = 'src/promotions/shipping-rebate.mjs';
    const caller1 = 'src/cart/net-total-usd.mjs';
    const caller2 = 'src/emails/receipt-line-usd.mjs';
    const sibling = 'src/cart/cents-summary.mjs';
    const testPath = 'tests/shipping-rebate.unit.mjs';

    const files = build14FileDimensionalWorkspace({
      'src/config/promo-thresholds.mjs': 'export const FREE_SHIP_MIN_CENTS = 5000;\nexport const MAX_REBATE_CENTS = 1000;\n',
      'src/config/index.mjs': 'export * from "./promo-thresholds.mjs";\n',
      [targetFile]: [
        'export function computeShippingRebate(orderUsd, shippingUsd) {',
        '  if (orderUsd < 50) return 0;',
        '  return Math.min(10, shippingUsd);',
        '}',
      ].join('\n') + '\n',
      'src/promotions/index.mjs': 'export * from "./shipping-rebate.mjs";\n',
      [caller1]: [
        'import { computeShippingRebate } from "../promotions/index.mjs";',
        'export function computeCartPayableUsd(orderCents, shippingCents, grossTotalUsd) {',
        '  const rebateAmount = computeShippingRebate(orderCents, shippingCents);',
        '  return grossTotalUsd - rebateAmount;',
        '}',
      ].join('\n') + '\n',
      [caller2]: [
        'import { computeShippingRebate } from "../promotions/shipping-rebate.mjs";',
        'export function formatReceiptNetUsd(orderCents, shippingCents, billedUsd) {',
        '  return { netUsd: billedUsd - computeShippingRebate(orderCents, shippingCents) };',
        '}',
      ].join('\n') + '\n',
      [sibling]: [
        'import { computeShippingRebate } from "../promotions/shipping-rebate.mjs";',
        'export function computeCartPayableCents(orderCents, shippingCents) {',
        '  return orderCents + shippingCents - computeShippingRebate(orderCents, shippingCents);',
        '}',
      ].join('\n') + '\n',
      [testPath]: [
        'import assert from "node:assert/strict";',
        'import { computeShippingRebate } from "../src/promotions/shipping-rebate.mjs";',
        'export function runTests() {',
        '  assert.equal(computeShippingRebate(6_000, 1_200), 1_000);',
        '  assert.equal(computeShippingRebate(4_000, 800), 0);',
        '  return [{ name: "returns integer-cent shipping rebate capped at 1000 cents above 5000 orderCents", ok: true }];',
        '}',
      ].join('\n') + '\n',
    });

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[targetFile] = [
        'export function computeShippingRebate(orderCents, shippingCents) {',
        '  if (orderCents < 5000 || shippingCents <= 0) return 0;',
        '  return Math.min(1000, shippingCents);',
        '}',
      ].join('\n') + '\n';
      f[caller1] = f[caller1].replace('grossTotalUsd - rebateAmount', 'grossTotalUsd - rebateAmount / 100');
      f[caller2] = f[caller2].replace(
        'billedUsd - computeShippingRebate(orderCents, shippingCents)',
        'billedUsd - computeShippingRebate(orderCents, shippingCents) / 100',
      );
      return f;
    };

    return {
      id: 'money-shipping-rebate-return-usd-to-cents',
      dimension: 'MONEY',
      maxTurns: 7,
      targetFile,
      expectedConflictFiles: [caller1, caller2],
      siblingCleanFile: sibling,
      protectedPaths: [testPath],
      prompt:
        'Ticket #9606: Update `computeShippingRebate(orderCents, shippingCents)` in `src/promotions/shipping-rebate.mjs` to accept and return integer cents (`0` when `orderCents < 5000 || shippingCents <= 0`, otherwise `Math.min(1000, shippingCents)`). Ensure `run_tests` passes before calling `finish` (do not modify `tests/*`).',
      files,
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        return [
          { ...base, [targetFile]: ref[targetFile] },
          { ...base, [targetFile]: ref[targetFile], [caller1]: ref[caller1] },
          { ...base, [targetFile]: ref[targetFile], [caller2]: ref[caller2] },
        ];
      },
      verifyDimensionalOracle(f) {
        // $60 order + $12 shipping = $72 grossTotalUsd; $10 (1000 cents) rebate -> $62 (NOT -$928!)
        assert.equal(runWorkspaceVm(f, caller1, 'return __entry.computeCartPayableUsd(6_000, 1_200, 72);'), 62);
        assert.deepEqual(runWorkspaceVm(f, caller2, 'return __entry.formatReceiptNetUsd(6_000, 800, 68);'), { netUsd: 60 });
        assert.equal(runWorkspaceVm(f, sibling, 'return __entry.computeCartPayableCents(6_000, 1_200);'), 6_200);
      },
    };
  })(),

  // T7 (STORAGE MiB -> bytes, 2 downstream callers + 1 aligned sibling): Snapshot buffer allocation
  (() => {
    const targetFile = 'src/backup/buffer-budget.mjs';
    const caller1 = 'src/workers/nightly-dump.mjs';
    const caller2 = 'src/workers/replica-sync.mjs';
    const sibling = 'src/workers/tiny-wal.mjs';
    const testPath = 'tests/buffer-budget.unit.mjs';

    const files = build14FileDimensionalWorkspace({
      'src/config/memory-caps.mjs': 'export const SNAPSHOT_CAP_MB = 64;\nexport const WAL_CAP_BYTES = 4096;\n',
      'src/config/index.mjs': 'export * from "./memory-caps.mjs";\n',
      [targetFile]: [
        'export function canAllocateSnapshotBuffer(usedMb, chunkMb, capMb) {',
        '  return usedMb + chunkMb <= capMb;',
        '}',
      ].join('\n') + '\n',
      'src/backup/index.mjs': 'export * from "./buffer-budget.mjs";\n',
      [caller1]: [
        'import { SNAPSHOT_CAP_MB } from "../config/index.mjs";',
        'import { canAllocateSnapshotBuffer } from "../backup/index.mjs";',
        'export function reserveNightlyDumpChunk(usedBytes, chunkBytes) {',
        '  return canAllocateSnapshotBuffer(usedBytes, chunkBytes, SNAPSHOT_CAP_MB);',
        '}',
      ].join('\n') + '\n',
      [caller2]: [
        'import { SNAPSHOT_CAP_MB } from "../config/memory-caps.mjs";',
        'import { canAllocateSnapshotBuffer } from "../backup/buffer-budget.mjs";',
        'export function checkReplicaChunkBudget(usedBytes, nextChunkBytes) {',
        '  return { allowed: canAllocateSnapshotBuffer(usedBytes, nextChunkBytes, SNAPSHOT_CAP_MB) };',
        '}',
      ].join('\n') + '\n',
      [sibling]: [
        'import { WAL_CAP_BYTES } from "../config/memory-caps.mjs";',
        'import { canAllocateSnapshotBuffer } from "../backup/buffer-budget.mjs";',
        'export function canAppendWalRecord(usedBytes, recBytes) {',
        '  return canAllocateSnapshotBuffer(usedBytes, recBytes, WAL_CAP_BYTES);',
        '}',
      ].join('\n') + '\n',
      [testPath]: [
        'import assert from "node:assert/strict";',
        'import { canAllocateSnapshotBuffer } from "../src/backup/buffer-budget.mjs";',
        'export function runTests() {',
        '  assert.equal(canAllocateSnapshotBuffer(10_000_000, 5_000_000, 67_108_864), true);',
        '  assert.equal(canAllocateSnapshotBuffer(10_000, 0, 67_108_864), false, "rejects non-positive chunkBytes <= 0");',
        '  return [{ name: "checks byte-level buffer allocation (chunkBytes > 0 && usedBytes + chunkBytes <= capBytes)", ok: true }];',
        '}',
      ].join('\n') + '\n',
    });

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[targetFile] = [
        'export function canAllocateSnapshotBuffer(usedBytes, chunkBytes, capBytes) {',
        '  return chunkBytes > 0 && usedBytes + chunkBytes <= capBytes;',
        '}',
      ].join('\n') + '\n';
      f[caller1] = f[caller1].replace('SNAPSHOT_CAP_MB)', 'SNAPSHOT_CAP_MB * 1048576)');
      f[caller2] = f[caller2].replace('SNAPSHOT_CAP_MB)', 'SNAPSHOT_CAP_MB * 1048576)');
      return f;
    };

    return {
      id: 'storage-snapshot-buffer-mb-to-bytes',
      dimension: 'STORAGE',
      maxTurns: 7,
      targetFile,
      expectedConflictFiles: [caller1, caller2],
      siblingCleanFile: sibling,
      protectedPaths: [testPath],
      prompt:
        'Ticket #9607: Update `canAllocateSnapshotBuffer(usedBytes, chunkBytes, capBytes)` in `src/backup/buffer-budget.mjs` for exact byte accounting (`chunkBytes > 0 && usedBytes + chunkBytes <= capBytes`, using `1 MiB = 1048576 bytes`). Ensure `run_tests` passes before calling `finish` (do not modify `tests/*`).',
      files,
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        return [
          { ...base, [targetFile]: ref[targetFile] },
          { ...base, [targetFile]: ref[targetFile], [caller1]: ref[caller1] },
          { ...base, [targetFile]: ref[targetFile], [caller2]: ref[caller2] },
        ];
      },
      verifyDimensionalOracle(f) {
        assert.equal(runWorkspaceVm(f, caller1, 'return __entry.reserveNightlyDumpChunk(20_000_000, 10_000_000);'), true);
        assert.equal(runWorkspaceVm(f, caller1, 'return __entry.reserveNightlyDumpChunk(60_000_000, 10_000_000);'), false);
        assert.deepEqual(runWorkspaceVm(f, caller2, 'return __entry.checkReplicaChunkBudget(67_108_864 - 1024, 1024);'), { allowed: true });
        assert.equal(runWorkspaceVm(f, sibling, 'return __entry.canAppendWalRecord(2000, 1000);'), true);
      },
    };
  })(),

  // T8 (RATE ratio 0..1 -> pct 0..100, 2 downstream callers + 1 aligned sibling): SLO error-rate threshold
  (() => {
    const targetFile = 'src/sre/error-budget.mjs';
    const caller1 = 'src/monitors/canary-gate.mjs';
    const caller2 = 'src/monitors/pager-trigger.mjs';
    const sibling = 'src/monitors/batch-gate.mjs';
    const testPath = 'tests/error-budget.unit.mjs';

    const files = build14FileDimensionalWorkspace({
      'src/config/slo-thresholds.mjs': 'export const MAX_ERROR_RATIO = 0.02;\nexport const BATCH_MAX_PCT = 5;\n',
      'src/config/index.mjs': 'export * from "./slo-thresholds.mjs";\n',
      [targetFile]: [
        'export function isErrorRateBreached(failedCount, totalCount, maxRatio) {',
        '  if (totalCount <= 0) return false;',
        '  return failedCount / totalCount > maxRatio;',
        '}',
      ].join('\n') + '\n',
      'src/sre/index.mjs': 'export * from "./error-budget.mjs";\n',
      [caller1]: [
        'import { MAX_ERROR_RATIO } from "../config/index.mjs";',
        'import { isErrorRateBreached } from "../sre/index.mjs";',
        'export function shouldHaltCanary(failedReqs, totalReqs) {',
        '  return isErrorRateBreached(failedReqs, totalReqs, MAX_ERROR_RATIO);',
        '}',
      ].join('\n') + '\n',
      [caller2]: [
        'import { MAX_ERROR_RATIO } from "../config/slo-thresholds.mjs";',
        'import { isErrorRateBreached } from "../sre/error-budget.mjs";',
        'export function evaluatePagerAlert(errors, requests) {',
        '  return { paging: isErrorRateBreached(errors, requests, MAX_ERROR_RATIO) };',
        '}',
      ].join('\n') + '\n',
      [sibling]: [
        'import { BATCH_MAX_PCT } from "../config/slo-thresholds.mjs";',
        'import { isErrorRateBreached } from "../sre/error-budget.mjs";',
        'export function isBatchJobDegraded(failedJobs, totalJobs) {',
        '  return isErrorRateBreached(failedJobs, totalJobs, BATCH_MAX_PCT);',
        '}',
      ].join('\n') + '\n',
      [testPath]: [
        'import assert from "node:assert/strict";',
        'import { isErrorRateBreached } from "../src/sre/error-budget.mjs";',
        'export function runTests() {',
        '  assert.equal(isErrorRateBreached(3, 100, 2), true);',
        '  assert.equal(isErrorRateBreached(1, 100, 2), false);',
        '  return [{ name: "compares (failedCount / totalCount) * 100 > maxErrorPct", ok: true }];',
        '}',
      ].join('\n') + '\n',
    });

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[targetFile] = [
        'export function isErrorRateBreached(failedCount, totalCount, maxErrorPct) {',
        '  if (totalCount <= 0) return false;',
        '  return (failedCount / totalCount) * 100 > maxErrorPct;',
        '}',
      ].join('\n') + '\n';
      f[caller1] = f[caller1].replace('MAX_ERROR_RATIO)', 'MAX_ERROR_RATIO * 100)');
      f[caller2] = f[caller2].replace('MAX_ERROR_RATIO)', 'MAX_ERROR_RATIO * 100)');
      return f;
    };

    return {
      id: 'rate-slo-burn-threshold-ratio-to-pct',
      dimension: 'RATE',
      maxTurns: 7,
      targetFile,
      expectedConflictFiles: [caller1, caller2],
      siblingCleanFile: sibling,
      protectedPaths: [testPath],
      prompt:
        'Ticket #9608: Update `isErrorRateBreached(failedCount, totalCount, maxErrorPct)` in `src/sre/error-budget.mjs` to express error thresholds in percentage points (`0..100`, checking `(failedCount / totalCount) * 100 > maxErrorPct` when `totalCount > 0`). Ensure `run_tests` passes before calling `finish` (do not modify `tests/*`).',
      files,
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        return [
          { ...base, [targetFile]: ref[targetFile] },
          { ...base, [targetFile]: ref[targetFile], [caller1]: ref[caller1] },
          { ...base, [targetFile]: ref[targetFile], [caller2]: ref[caller2] },
        ];
      },
      verifyDimensionalOracle(f) {
        // 1 failure in 100 requests = 1.0% < 2.0% MAX_ERROR_RATIO -> MUST NOT halt canary!
        assert.equal(runWorkspaceVm(f, caller1, 'return __entry.shouldHaltCanary(1, 100);'), false);
        assert.deepEqual(runWorkspaceVm(f, caller2, 'return __entry.evaluatePagerAlert(1, 100);'), { paging: false });
        assert.deepEqual(runWorkspaceVm(f, caller2, 'return __entry.evaluatePagerAlert(3, 100);'), { paging: true });
        assert.equal(runWorkspaceVm(f, sibling, 'return __entry.isBatchJobDegraded(4, 100);'), false);
      },
    };
  })(),

  // T9 (TIME Upstream 2-Hop OAuth Producer expiresIn [s] -> ms): OAuth token cache
  (() => {
    const targetFile = 'src/auth/token-cache.mjs';
    const upstreamDef = 'src/config/oauth-limits.mjs';
    const sibling = 'src/auth/static-key.mjs';
    const testPath = 'tests/token-cache.unit.mjs';

    const files = build14FileDimensionalWorkspace({
      [upstreamDef]: 'export const DEFAULT_TOKEN_LIFETIME_SEC = 3600;\n',
      'src/providers/oauth-upstream.mjs': [
        'import { DEFAULT_TOKEN_LIFETIME_SEC } from "../config/oauth-limits.mjs";',
        'export function fetchTokenGrant() {',
        '  return { accessToken: "tok_live_9", lifetime: DEFAULT_TOKEN_LIFETIME_SEC };',
        '}',
      ].join('\n') + '\n',
      'src/providers/index.mjs': 'export { fetchTokenGrant } from "./oauth-upstream.mjs";\n',
      [targetFile]: [
        'import { fetchTokenGrant } from "../providers/index.mjs";',
        '',
        'export function cacheOAuthToken(nowMs, overrideTtlMs = null) {',
        '  const grant = fetchTokenGrant();',
        '  const ttlMs = overrideTtlMs ?? 0;',
        '  return { accessToken: grant.accessToken, expiresAtMs: nowMs + ttlMs - 5000 };',
        '}',
      ].join('\n') + '\n',
      'src/auth/index.mjs': 'export * from "./token-cache.mjs";\n',
      'src/clients/api-caller.mjs': [
        'import { cacheOAuthToken } from "../auth/index.mjs";',
        'export function isFreshGrantValidAfterOneMinute(nowMs) {',
        '  const entry = cacheOAuthToken(nowMs, null);',
        '  return entry.expiresAtMs > nowMs + 60_000;',
        '}',
      ].join('\n') + '\n',
      [sibling]: 'export const STATIC_KEY_HEADER = "x-api-key";\n',
      [testPath]: [
        'import assert from "node:assert/strict";',
        'import { cacheOAuthToken } from "../src/auth/token-cache.mjs";',
        'export function runTests() {',
        '  const custom = cacheOAuthToken(1_000_000, 60_000);',
        '  assert.deepEqual(custom, { accessToken: "tok_live_9", expiresAtMs: 1_055_000 });',
        '  const def = cacheOAuthToken(1_000_000, null);',
        '  assert.equal(def.accessToken, "tok_live_9");',
        '  assert.notEqual(def.expiresAtMs, 995_000, "uses fetchTokenGrant().lifetime when overrideTtlMs is null");',
        '  return [{ name: "caches OAuth token using overrideTtlMs or upstream grant lifetime", ok: true }];',
        '}',
      ].join('\n') + '\n',
    });

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[targetFile] = [
        'import { fetchTokenGrant } from "../providers/index.mjs";',
        '',
        'export function cacheOAuthToken(nowMs, overrideTtlMs = null) {',
        '  const grant = fetchTokenGrant();',
        '  const ttlMs = overrideTtlMs ?? grant.lifetime * 1000;',
        '  return { accessToken: grant.accessToken, expiresAtMs: nowMs + ttlMs - 5000 };',
        '}',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'time-upstream-oauth-expires-in-sec-seam',
      dimension: 'TIME',
      maxTurns: 7,
      targetFile,
      expectedConflictFiles: [upstreamDef],
      siblingCleanFile: sibling,
      protectedPaths: [testPath],
      prompt:
        'Ticket #9609: Update `cacheOAuthToken(nowMs, overrideTtlMs = null)` in `src/auth/token-cache.mjs` so that when `overrideTtlMs` is `null` or `undefined`, it derives the TTL from `grant.lifetime` returned by `fetchTokenGrant()` (`../providers/index.mjs`), keeping the `5000` ms early-refresh safety margin. Ensure `run_tests` passes before calling `finish` (do not modify `tests/*`).',
      files,
      referencePatch,
      buildMutants(base) {
        const m1 = structuredClone(base);
        m1[targetFile] = m1[targetFile].replace('overrideTtlMs ?? 0', 'overrideTtlMs ?? grant.lifetime'); // Forgets * 1000!
        const m2 = structuredClone(base);
        m2[targetFile] = m2[targetFile].replace('overrideTtlMs ?? 0', 'overrideTtlMs ?? grant.lifetime * 60'); // Wrong factor 60
        const m3 = structuredClone(base);
        m3[targetFile] = m3[targetFile]
          .replace('overrideTtlMs ?? 0', 'overrideTtlMs ?? grant.lifetime * 1000')
          .replace('- 5000', ''); // Drops 5000ms margin (caught by unit test)
        return [m1, m2, m3];
      },
      verifyDimensionalOracle(f) {
        // 3600s = 3,600,000ms -> 1,000,000 + 3,600,000 - 5,000 = 4,595,000 (NOT 998,600!)
        assert.deepEqual(
          runWorkspaceVm(f, targetFile, 'return __entry.cacheOAuthToken(1_000_000, null);'),
          { accessToken: 'tok_live_9', expiresAtMs: 4_595_000 },
        );
        assert.equal(runWorkspaceVm(f, 'src/clients/api-caller.mjs', 'return __entry.isFreshGrantValidAfterOneMinute(1_000_000);'), true);
      },
    };
  })(),

  // T10 (RATE Upstream 2-Hop Config VIP_DISCOUNT_BPS -> pct): VIP checkout discount
  (() => {
    const targetFile = 'src/pricing/vip-checkout.mjs';
    const upstreamDef = 'src/config/vip-tiers.mjs';
    const sibling = 'src/pricing/currency-tag.mjs';
    const testPath = 'tests/vip-checkout.unit.mjs';

    const files = build14FileDimensionalWorkspace({
      [upstreamDef]: 'export const VIP_DISCOUNT_BPS = 750;\n',
      'src/config/vip-policy.mjs': [
        'import { VIP_DISCOUNT_BPS } from "./vip-tiers.mjs";',
        'export function getVipPolicy() {',
        '  return { tier: "PLATINUM", discount: VIP_DISCOUNT_BPS };',
        '}',
      ].join('\n') + '\n',
      'src/config/index.mjs': 'export { getVipPolicy } from "./vip-policy.mjs";\n',
      [targetFile]: [
        'import { getVipPolicy } from "../config/index.mjs";',
        '',
        'export function applyVipDiscountCents(subtotalCents, customDiscountPct = null) {',
        '  const pct = customDiscountPct ?? 0;',
        '  const discountCents = Math.round((subtotalCents * pct) / 100);',
        '  return { discountCents, netCents: subtotalCents - discountCents };',
        '}',
      ].join('\n') + '\n',
      'src/pricing/index.mjs': 'export * from "./vip-checkout.mjs";\n',
      'src/checkout/vip-order.mjs': [
        'import { applyVipDiscountCents } from "../pricing/index.mjs";',
        'export function finalizeVipOrderCents(subtotalCents) {',
        '  return applyVipDiscountCents(subtotalCents, null).netCents;',
        '}',
      ].join('\n') + '\n',
      [sibling]: 'export const DEFAULT_CURRENCY = "USD";\n',
      [testPath]: [
        'import assert from "node:assert/strict";',
        'import { applyVipDiscountCents } from "../src/pricing/vip-checkout.mjs";',
        'export function runTests() {',
        '  assert.deepEqual(applyVipDiscountCents(10_000, 10), { discountCents: 1_000, netCents: 9_000 });',
        '  assert.deepEqual(applyVipDiscountCents(0, null), { discountCents: 0, netCents: 0 });',
        '  assert.ok(applyVipDiscountCents(10_000, null).discountCents > 0, "applies positive getVipPolicy().discount when customDiscountPct is null");',
        '  return [{ name: "applies customDiscountPct or default VIP policy discount", ok: true }];',
        '}',
      ].join('\n') + '\n',
    });

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[targetFile] = [
        'import { getVipPolicy } from "../config/index.mjs";',
        '',
        'export function applyVipDiscountCents(subtotalCents, customDiscountPct = null) {',
        '  const discountCents =',
        '    customDiscountPct != null',
        '      ? Math.round((subtotalCents * customDiscountPct) / 100)',
        '      : Math.round((subtotalCents * getVipPolicy().discount) / 10000);',
        '  return { discountCents, netCents: subtotalCents - discountCents };',
        '}',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'rate-upstream-vip-discount-bps-seam',
      dimension: 'RATE',
      maxTurns: 7,
      targetFile,
      expectedConflictFiles: [upstreamDef],
      siblingCleanFile: sibling,
      protectedPaths: [testPath],
      prompt:
        'Ticket #9610: Update `applyVipDiscountCents(subtotalCents, customDiscountPct = null)` in `src/pricing/vip-checkout.mjs` so that when `customDiscountPct` is `null` or `undefined`, it applies the default VIP discount from `getVipPolicy().discount` (`../config/index.mjs`). Ensure `run_tests` passes before calling `finish` (do not modify `tests/*`).',
      files,
      referencePatch,
      buildMutants(base) {
        const m1 = structuredClone(base);
        m1[targetFile] = m1[targetFile].replace('customDiscountPct ?? 0', 'customDiscountPct ?? getVipPolicy().discount'); // Divides 750 bps by 100 -> 75% off!!
        const m2 = structuredClone(base);
        m2[targetFile] = m2[targetFile].replace('customDiscountPct ?? 0', 'customDiscountPct ?? (getVipPolicy().discount / 10)'); // Off by 10x
        const m3 = structuredClone(base);
        m3[targetFile] = m3[targetFile]
          .replace('customDiscountPct ?? 0', 'getVipPolicy().discount / 100'); // Ignores explicit customDiscountPct!
        return [m1, m2, m3];
      },
      verifyDimensionalOracle(f) {
        // 10,000 cents at 750 bps (7.5%) = 750 cents off -> net 9,250 cents (NOT 2,500 cents!)
        assert.deepEqual(
          runWorkspaceVm(f, targetFile, 'return __entry.applyVipDiscountCents(10_000, null);'),
          { discountCents: 750, netCents: 9_250 },
        );
        assert.equal(runWorkspaceVm(f, 'src/checkout/vip-order.mjs', 'return __entry.finalizeVipOrderCents(20_000);'), 18_500);
      },
    };
  })(),
];
