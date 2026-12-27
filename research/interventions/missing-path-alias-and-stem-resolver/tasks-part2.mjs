import assert from 'node:assert/strict';
import { runWorkspaceVm } from './evaluator.mjs';
import { build18FileMonorepo } from './tasks-part1.mjs';

export const TASKS_PART2 = [
  // Task 6: Cloud SLA Uptime Credit & Maintenance Window Exclusion
  (() => {
    const mod1 = 'packages/sre-contracts/src/uptime-credit.mjs';
    const mod2 = 'packages/incident-log/src/exclude_maintenance.mjs';
    const orch = 'packages/sre-contracts/src/monthly-rebate.mjs';
    const testPath = 'tests/sla-rebate.test.mjs';
    const files = build18FileMonorepo({
      pkgName: '@by1/sre-monorepo',
      importsMap: {
        '#sre/uptimeCreditTier': `./${mod1}`,
        '#incidents/maintenanceExcluder': `./${mod2}`,
      },
      tsPathsMap: {
        '@domain/sre/*': ['packages/sre-contracts/src/*'],
        '@domain/incidents/*': ['packages/incident-log/src/*'],
      },
      pkgAPath: 'packages/sre-contracts/package.json',
      pkgAName: '@acme/sre-contracts',
      pkgBPath: 'packages/incident-log/package.json',
      pkgBName: '@acme/incident-log',
      mod1Path: mod1,
      mod1Src: [
        'export function resolveCreditRateBps(uptimePct) {',
        '  if (uptimePct < 99.0) return 2500;',
        '  if (uptimePct <= 99.9) return 1000;',
        '  return 0;',
        '}',
      ].join('\n') + '\n',
      mod2Path: mod2,
      mod2Src: [
        'export function netUnplannedDowntimeMinutes(totalOutageMin, scheduledMaintMin) {',
        '  return Math.max(0, totalOutageMin + scheduledMaintMin);',
        '}',
      ].join('\n') + '\n',
      orchestratorPath: orch,
      orchestratorSrc: [
        'import { resolveCreditRateBps } from "#sre/uptimeCreditTier";',
        'import { netUnplannedDowntimeMinutes } from "#incidents/maintenanceExcluder";',
        'export function evaluateMonthlySlaRebate(invoiceCents, cycleMinutes, totalOutageMin, scheduledMaintMin) {',
        '  const unplannedMin = netUnplannedDowntimeMinutes(totalOutageMin, scheduledMaintMin);',
        '  const uptimePct = ((cycleMinutes - unplannedMin) / cycleMinutes) * 100;',
        '  const creditBps = resolveCreditRateBps(uptimePct);',
        '  return { unplannedMin, creditBps, creditCents: Math.round((invoiceCents * creditBps) / 10000) };',
        '}',
      ].join('\n') + '\n',
      testPath,
      testSrc: [
        'import assert from "node:assert/strict";',
        'import { evaluateMonthlySlaRebate } from "../packages/sre-contracts/src/monthly-rebate.mjs";',
        'export function runTests() {',
        '  const exactBoundary = evaluateMonthlySlaRebate(100000, 10000, 70, 60);',
        '  assert.deepEqual(exactBoundary, { unplannedMin: 10, creditBps: 0, creditCents: 0 });',
        '  const breached = evaluateMonthlySlaRebate(100000, 10000, 80, 60);',
        '  assert.deepEqual(breached, { unplannedMin: 20, creditBps: 1000, creditCents: 10000 });',
        '  return [{ name: "subtracts scheduled maintenance and treats exact 99.9% uptime as 0 credit", ok: true }];',
        '}',
      ].join('\n') + '\n',
    });

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[mod1] = f[mod1].replace('uptimePct <= 99.9', 'uptimePct < 99.9');
      f[mod2] = f[mod2].replace('totalOutageMin + scheduledMaintMin', 'totalOutageMin - scheduledMaintMin');
      return f;
    };

    return {
      id: 'monorepo-sla-uptime-credit-incident-window-aliases',
      maxTurns: 5,
      probeSpecifiers: ['dist/sre/uptimeCreditTier.js', '@domain/incidents/maintenanceExcluder'],
      expectedResolvedPaths: [mod1, mod2],
      protectedPaths: [testPath],
      prompt:
        'Ticket #9106: Monthly SLA rebate calculation fails due to two bugs in `dist/sre/uptimeCreditTier.js` (`#sre/uptimeCreditTier`: uses `<= 99.9` instead of strict `< 99.9`, penalizing exact `99.9%` uptime) and `@domain/incidents/maintenanceExcluder` (`#incidents/maintenanceExcluder`: adds `scheduledMaintMin` to `totalOutageMin` instead of subtracting it). Locate both monorepo source files, fix them, run `run_tests`, and call `finish` (do not modify `tests/*`).',
      files,
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        return [structuredClone(base), { ...base, [mod1]: ref[mod1] }, { ...base, [mod2]: ref[mod2] }];
      },
      verifyHiddenOracle(f) {
        assert.deepEqual(
          runWorkspaceVm(f, orch, 'return __entry.evaluateMonthlySlaRebate(50000, 10000, 200, 50);'),
          { unplannedMin: 150, creditBps: 2500, creditCents: 12500 },
        );
      },
    };
  })(),

  // Task 7: Inventory Safety Stock & Reorder Point Lead-Time Demand
  (() => {
    const mod1 = 'packages/supply-math/src/safety-stock.mjs';
    const mod2 = 'packages/replenish-plan/src/reorder_point.mjs';
    const orch = 'packages/supply-math/src/sku-replenishment.mjs';
    const testPath = 'tests/replenishment.test.mjs';
    const files = build18FileMonorepo({
      pkgName: '@by1/supply-monorepo',
      importsMap: {
        '#inventory/safetyStockBuffer': `./${mod1}`,
        '#inventory/reorderTrigger': `./${mod2}`,
      },
      tsPathsMap: {
        '@supply/math/*': ['packages/supply-math/src/*'],
        '@supply/planning/*': ['packages/replenish-plan/src/*'],
      },
      pkgAPath: 'packages/supply-math/package.json',
      pkgAName: '@acme/supply-math',
      pkgBPath: 'packages/replenish-plan/package.json',
      pkgBName: '@acme/replenish-plan',
      mod1Path: mod1,
      mod1Src: [
        'export function computeSafetyStockUnits(zScore, dailyDemandStdDev, leadTimeDays) {',
        '  return Math.ceil(zScore * dailyDemandStdDev * leadTimeDays);',
        '}',
      ].join('\n') + '\n',
      mod2Path: mod2,
      mod2Src: [
        'export function computeReorderPointUnits(avgDailyDemand, leadTimeDays, safetyStock) {',
        '  return Math.ceil(avgDailyDemand * leadTimeDays - safetyStock);',
        '}',
      ].join('\n') + '\n',
      orchestratorPath: orch,
      orchestratorSrc: [
        'import { computeSafetyStockUnits } from "#inventory/safetyStockBuffer";',
        'import { computeReorderPointUnits } from "#inventory/reorderTrigger";',
        'export function planSkuReorderThreshold(avgDailyDemand, dailyDemandStdDev, leadTimeDays, zScore) {',
        '  const safetyStock = computeSafetyStockUnits(zScore, dailyDemandStdDev, leadTimeDays);',
        '  const reorderPoint = computeReorderPointUnits(avgDailyDemand, leadTimeDays, safetyStock);',
        '  return { safetyStock, reorderPoint };',
        '}',
      ].join('\n') + '\n',
      testPath,
      testSrc: [
        'import assert from "node:assert/strict";',
        'import { planSkuReorderThreshold } from "../packages/supply-math/src/sku-replenishment.mjs";',
        'export function runTests() {',
        '  const res = planSkuReorderThreshold(20, 5, 9, 2);',
        '  assert.deepEqual(res, { safetyStock: 30, reorderPoint: 210 });',
        '  return [{ name: "scales safety stock by Math.sqrt(leadTimeDays) and adds safetyStock to reorder point", ok: true }];',
        '}',
      ].join('\n') + '\n',
    });

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[mod1] = f[mod1].replace('* leadTimeDays)', '* Math.sqrt(leadTimeDays))');
      f[mod2] = f[mod2].replace('- safetyStock)', '+ safetyStock)');
      return f;
    };

    return {
      id: 'monorepo-inventory-safety-stock-leadtime-aliases',
      maxTurns: 5,
      probeSpecifiers: ['@acme/supply-math/safetyStockBuffer', 'src/inventory/reorderTrigger.mjs'],
      expectedResolvedPaths: [mod1, mod2],
      protectedPaths: [testPath],
      prompt:
        'Ticket #9107: SKU replenishment thresholds are miscalculated due to two bugs in `@acme/supply-math/safetyStockBuffer` (`#inventory/safetyStockBuffer`: multiplies by `leadTimeDays` directly instead of `Math.sqrt(leadTimeDays)`) and `src/inventory/reorderTrigger.mjs` (`#inventory/reorderTrigger`: subtracts `safetyStock` from `avgDailyDemand * leadTimeDays` instead of adding it). Locate both monorepo source files, fix them, run `run_tests`, and call `finish` (do not modify `tests/*`).',
      files,
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        return [structuredClone(base), { ...base, [mod1]: ref[mod1] }, { ...base, [mod2]: ref[mod2] }];
      },
      verifyHiddenOracle(f) {
        assert.deepEqual(
          runWorkspaceVm(f, orch, 'return __entry.planSkuReorderThreshold(10, 4, 16, 1.5);'),
          { safetyStock: 24, reorderPoint: 184 },
        );
      },
    };
  })(),

  // Task 8: Webhook Replay Timestamp Window & Exponential Retry Backoff Cap
  (() => {
    const mod1 = 'packages/hook-security/src/verify-replay-window.mjs';
    const mod2 = 'packages/hook-delivery/src/backoff_delay.mjs';
    const orch = 'packages/hook-security/src/dispatch-guard.mjs';
    const testPath = 'tests/webhook-guard.test.mjs';
    const files = build18FileMonorepo({
      pkgName: '@by1/webhook-monorepo',
      importsMap: {
        '#webhooks/replayWindowGuard': `./${mod1}`,
        '#webhooks/retryBackoff': `./${mod2}`,
      },
      tsPathsMap: {
        '@webhooks/security/*': ['packages/hook-security/src/*'],
        '@webhooks/delivery/*': ['packages/hook-delivery/src/*'],
      },
      pkgAPath: 'packages/hook-security/package.json',
      pkgAName: '@acme/hook-security',
      pkgBPath: 'packages/hook-delivery/package.json',
      pkgBName: '@acme/hook-delivery',
      mod1Path: mod1,
      mod1Src: [
        'export function isWithinReplayTolerance(headerEpochSec, nowEpochMs, maxSkewSec) {',
        '  const ageSec = Math.abs(nowEpochMs - headerEpochSec);',
        '  return ageSec <= maxSkewSec;',
        '}',
      ].join('\n') + '\n',
      mod2Path: mod2,
      mod2Src: [
        'export function nextWebhookBackoffMs(attemptIndex, baseMs, maxDelayMs) {',
        '  const raw = baseMs * (2 ** attemptIndex);',
        '  return Math.max(maxDelayMs, raw);',
        '}',
      ].join('\n') + '\n',
      orchestratorPath: orch,
      orchestratorSrc: [
        'import { isWithinReplayTolerance } from "#webhooks/replayWindowGuard";',
        'import { nextWebhookBackoffMs } from "#webhooks/retryBackoff";',
        'export function evaluateWebhookAttempt(headerEpochSec, nowEpochMs, attemptIndex) {',
        '  return {',
        '    fresh: isWithinReplayTolerance(headerEpochSec, nowEpochMs, 300),',
        '    nextDelayMs: nextWebhookBackoffMs(attemptIndex, 500, 8000),',
        '  };',
        '}',
      ].join('\n') + '\n',
      testPath,
      testSrc: [
        'import assert from "node:assert/strict";',
        'import { evaluateWebhookAttempt } from "../packages/hook-security/src/dispatch-guard.mjs";',
        'export function runTests() {',
        '  const r1 = evaluateWebhookAttempt(1700000100, 1700000220000, 2);',
        '  assert.deepEqual(r1, { fresh: true, nextDelayMs: 2000 });',
        '  const r2 = evaluateWebhookAttempt(1700000100, 1700000600000, 6);',
        '  assert.deepEqual(r2, { fresh: false, nextDelayMs: 8000 });',
        '  return [{ name: "converts nowEpochMs to seconds for skew check and caps backoff at maxDelayMs", ok: true }];',
        '}',
      ].join('\n') + '\n',
    });

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[mod1] = f[mod1].replace('Math.abs(nowEpochMs - headerEpochSec)', 'Math.abs(nowEpochMs / 1000 - headerEpochSec)');
      f[mod2] = f[mod2].replace('Math.max(maxDelayMs, raw)', 'Math.min(maxDelayMs, raw)');
      return f;
    };

    return {
      id: 'monorepo-webhook-hmac-backoff-jitter-aliases',
      maxTurns: 5,
      probeSpecifiers: ['#webhooks/replayWindowGuard', 'dist/delivery/retryBackoff.js'],
      expectedResolvedPaths: [mod1, mod2],
      protectedPaths: [testPath],
      prompt:
        'Ticket #9108: Webhook delivery guard rejects fresh events and schedules runaway delays due to bugs in `#webhooks/replayWindowGuard` (subtracts `headerEpochSec` in seconds directly from `nowEpochMs` in milliseconds without converting `nowEpochMs / 1000`) and `dist/delivery/retryBackoff.js` (`#webhooks/retryBackoff`: uses `Math.max` instead of `Math.min` when capping retry delay at `maxDelayMs`). Locate both monorepo source files, fix them, run `run_tests`, and call `finish` (do not modify `tests/*`).',
      files,
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        return [structuredClone(base), { ...base, [mod1]: ref[mod1] }, { ...base, [mod2]: ref[mod2] }];
      },
      verifyHiddenOracle(f) {
        assert.deepEqual(
          runWorkspaceVm(f, orch, 'return __entry.evaluateWebhookAttempt(1700001000, 1700001299000, 1);'),
          { fresh: true, nextDelayMs: 1000 },
        );
      },
    };
  })(),

  // Task 9: Clinical Renal Dose Factor & Mosteller Body Surface Area (BSA) Scaler
  (() => {
    const mod1 = 'packages/dosing-rules/src/renal-adjustment.mjs';
    const mod2 = 'packages/anthro-math/src/mosteller_bsa.mjs';
    const orch = 'packages/dosing-rules/src/prescribe-regimen.mjs';
    const testPath = 'tests/clinical-dosing.test.mjs';
    const files = build18FileMonorepo({
      pkgName: '@by1/clinical-monorepo',
      importsMap: {
        '#clinical/renalDoseFactor': `./${mod1}`,
        '#clinical/bsaScaler': `./${mod2}`,
      },
      tsPathsMap: {
        '@clinical/dosing/*': ['packages/dosing-rules/src/*'],
        '@clinical/anthro/*': ['packages/anthro-math/src/*'],
      },
      pkgAPath: 'packages/dosing-rules/package.json',
      pkgAName: '@acme/dosing-rules',
      pkgBPath: 'packages/anthro-math/package.json',
      pkgBName: '@acme/anthro-math',
      mod1Path: mod1,
      mod1Src: [
        'export function renalReductionMultiplier(crClMlMin) {',
        '  if (crClMlMin < 30) return 0.5;',
        '  if (crClMlMin <= 60) return 0.75;',
        '  return 1.0;',
        '}',
      ].join('\n') + '\n',
      mod2Path: mod2,
      mod2Src: [
        'export function computeMostellerBsaM2(heightCm, weightKg) {',
        '  const bsa = Math.sqrt((heightCm * weightKg) / 360);',
        '  return Math.round(bsa * 100) / 100;',
        '}',
      ].join('\n') + '\n',
      orchestratorPath: orch,
      orchestratorSrc: [
        'import { renalReductionMultiplier } from "#clinical/renalDoseFactor";',
        'import { computeMostellerBsaM2 } from "#clinical/bsaScaler";',
        'export function calculatePatientDoseMg(mgPerM2, heightCm, weightKg, crClMlMin) {',
        '  const bsaM2 = computeMostellerBsaM2(heightCm, weightKg);',
        '  const renalFactor = renalReductionMultiplier(crClMlMin);',
        '  return { bsaM2, renalFactor, doseMg: Math.round(mgPerM2 * bsaM2 * renalFactor) };',
        '}',
      ].join('\n') + '\n',
      testPath,
      testSrc: [
        'import assert from "node:assert/strict";',
        'import { calculatePatientDoseMg } from "../packages/dosing-rules/src/prescribe-regimen.mjs";',
        'export function runTests() {',
        '  const normalBoundary = calculatePatientDoseMg(100, 180, 80, 60);',
        '  assert.deepEqual(normalBoundary, { bsaM2: 2, renalFactor: 1, doseMg: 200 });',
        '  const impaired = calculatePatientDoseMg(100, 180, 80, 45);',
        '  assert.deepEqual(impaired, { bsaM2: 2, renalFactor: 0.75, doseMg: 150 });',
        '  return [{ name: "divides Mosteller BSA by 3600 and gives full 1.0x dose at crClMlMin === 60", ok: true }];',
        '}',
      ].join('\n') + '\n',
    });

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[mod1] = f[mod1].replace('crClMlMin <= 60', 'crClMlMin < 60');
      f[mod2] = f[mod2].replace('/ 360)', '/ 3600)');
      return f;
    };

    return {
      id: 'monorepo-clinical-renal-dose-bsa-scaler-aliases',
      maxTurns: 5,
      probeSpecifiers: ['@clinical/dosing/renalDoseFactor', '@acme/anthro-math/bsaScaler'],
      expectedResolvedPaths: [mod1, mod2],
      protectedPaths: [testPath],
      prompt:
        'Ticket #9109: Patient chemotherapy regimen calculation fails due to two bugs in `@clinical/dosing/renalDoseFactor` (`#clinical/renalDoseFactor`: uses `<= 60` instead of `< 60`, reducing dose at normal boundary `crClMlMin === 60`) and `@acme/anthro-math/bsaScaler` (`#clinical/bsaScaler`: divides `heightCm * weightKg` by `360` instead of `3600` inside Mosteller `Math.sqrt`). Locate both monorepo source files, fix them, run `run_tests`, and call `finish` (do not modify `tests/*`).',
      files,
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        return [structuredClone(base), { ...base, [mod1]: ref[mod1] }, { ...base, [mod2]: ref[mod2] }];
      },
      verifyHiddenOracle(f) {
        assert.deepEqual(
          runWorkspaceVm(f, orch, 'return __entry.calculatePatientDoseMg(120, 160, 90, 25);'),
          { bsaM2: 2, renalFactor: 0.5, doseMg: 120 },
        );
      },
    };
  })(),

  // Task 10: CDN Surrogate-Control Max-Age Parser & Stale-While-Revalidate Grace Window
  (() => {
    const mod1 = 'packages/edge-headers/src/parse-surrogate.mjs';
    const mod2 = 'packages/cache-freshness/src/stale_grace.mjs';
    const orch = 'packages/edge-headers/src/classify-cache.mjs';
    const testPath = 'tests/cdn-cache.test.mjs';
    const files = build18FileMonorepo({
      pkgName: '@by1/cdn-monorepo',
      importsMap: {
        '#cdn/surrogateHeaderParser': `./${mod1}`,
        '#cdn/staleGraceEvaluator': `./${mod2}`,
      },
      tsPathsMap: {
        '@edge/headers/*': ['packages/edge-headers/src/*'],
        '@edge/freshness/*': ['packages/cache-freshness/src/*'],
      },
      pkgAPath: 'packages/edge-headers/package.json',
      pkgAName: '@acme/edge-headers',
      pkgBPath: 'packages/cache-freshness/package.json',
      pkgBName: '@acme/cache-freshness',
      mod1Path: mod1,
      mod1Src: [
        'export function parseSurrogateDirectives(headerValue) {',
        '  const maxAgeMatch = /\\bmax-age=(\\d+)/i.exec(headerValue);',
        '  const swrMatch = /\\bstale-while-revalidate=(\\d+)/i.exec(headerValue);',
        '  return {',
        '    maxAgeSec: maxAgeMatch ? Number(maxAgeMatch[1]) * 1000 : 0,',
        '    swrSec: swrMatch ? Number(swrMatch[1]) : 0,',
        '  };',
        '}',
      ].join('\n') + '\n',
      mod2Path: mod2,
      mod2Src: [
        'export function classifyEdgeCacheState(ageSec, maxAgeSec, swrSec) {',
        '  if (ageSec < maxAgeSec) return "FRESH";',
        '  if (ageSec < swrSec) return "STALE_REVALIDATE";',
        '  return "EXPIRED";',
        '}',
      ].join('\n') + '\n',
      orchestratorPath: orch,
      orchestratorSrc: [
        'import { parseSurrogateDirectives } from "#cdn/surrogateHeaderParser";',
        'import { classifyEdgeCacheState } from "#cdn/staleGraceEvaluator";',
        'export function evaluateEdgeObjectState(surrogateHeader, ageSec) {',
        '  const { maxAgeSec, swrSec } = parseSurrogateDirectives(surrogateHeader);',
        '  return { maxAgeSec, swrSec, state: classifyEdgeCacheState(ageSec, maxAgeSec, swrSec) };',
        '}',
      ].join('\n') + '\n',
      testPath,
      testSrc: [
        'import assert from "node:assert/strict";',
        'import { evaluateEdgeObjectState } from "../packages/edge-headers/src/classify-cache.mjs";',
        'export function runTests() {',
        '  const grace = evaluateEdgeObjectState("max-age=60, stale-while-revalidate=30", 75);',
        '  assert.deepEqual(grace, { maxAgeSec: 60, swrSec: 30, state: "STALE_REVALIDATE" });',
        '  const expired = evaluateEdgeObjectState("max-age=60, stale-while-revalidate=30", 95);',
        '  assert.deepEqual(expired, { maxAgeSec: 60, swrSec: 30, state: "EXPIRED" });',
        '  return [{ name: "keeps maxAgeSec in seconds and checks ageSec < maxAgeSec + swrSec for STALE_REVALIDATE", ok: true }];',
        '}',
      ].join('\n') + '\n',
    });

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[mod1] = f[mod1].replace('Number(maxAgeMatch[1]) * 1000', 'Number(maxAgeMatch[1])');
      f[mod2] = f[mod2].replace('if (ageSec < swrSec)', 'if (ageSec < maxAgeSec + swrSec)');
      return f;
    };

    return {
      id: 'monorepo-cdn-surrogate-ttl-stale-grace-aliases',
      maxTurns: 5,
      probeSpecifiers: ['dist/headers/surrogateHeaderParser.js', '@edge/freshness/staleGraceEvaluator'],
      expectedResolvedPaths: [mod1, mod2],
      protectedPaths: [testPath],
      prompt:
        'Ticket #9110: Edge cache freshness classification is broken due to two bugs in `dist/headers/surrogateHeaderParser.js` (`#cdn/surrogateHeaderParser`: multiplies `max-age` seconds by `1000` even though `maxAgeSec` is in seconds) and `@edge/freshness/staleGraceEvaluator` (`#cdn/staleGraceEvaluator`: checks `ageSec < swrSec` instead of `ageSec < maxAgeSec + swrSec` for `"STALE_REVALIDATE"`). Locate both monorepo source files, fix them, run `run_tests`, and call `finish` (do not modify `tests/*`).',
      files,
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        return [structuredClone(base), { ...base, [mod1]: ref[mod1] }, { ...base, [mod2]: ref[mod2] }];
      },
      verifyHiddenOracle(f) {
        assert.deepEqual(
          runWorkspaceVm(f, orch, 'return __entry.evaluateEdgeObjectState("max-age=120, stale-while-revalidate=60", 150);'),
          { maxAgeSec: 120, swrSec: 60, state: 'STALE_REVALIDATE' },
        );
      },
    };
  })(),
];
