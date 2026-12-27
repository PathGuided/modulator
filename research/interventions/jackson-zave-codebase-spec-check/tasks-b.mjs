// Tasks 5-8 for Study BH-2: jackson-zave-codebase-spec-check (12-file ESM workspaces).

export const TASKS_B = [
  // =========================================================================
  // TASK 5: energy-demand-response-curtailment-biller
  // =========================================================================
  {
    id: 'energy-demand-response-curtailment-biller',
    specText: `# Feature Specification: Demand-Response Event Curtailment Settlement Calculator

Implement \`settleCurtailmentEvent(enrollment, meterEvent, tariff)\` in \`src/services/dr-settlement.mjs\` and wire \`generateDrStatement\` in \`src/api/settlement-controller.mjs\`:

1. **Adjusted Baseline & Curtailed Load:** Express all energy quantities in the repository's standard integer energy units and monetary payouts in the repository's integer currency units:
   - Scale \`meterEvent.historicalBaselineWh\` by \`meterEvent.morningUpliftBps\` to obtain \`adjustedBaselineWh\`.
   - Delivered curtailment is \`deliveredWh = Math.max(0, adjustedBaselineWh - meterEvent.actualEventWh)\`.
2. **Payouts & Shortfall Penalties:** Pay \`grossIncentiveCents\` on \`deliveredWh\` at \`tariff.incentiveCentsPerKwh\`. When \`deliveredWh < enrollment.committedWh\`, assess \`penaltyCents\` on the deficit (\`enrollment.committedWh - deliveredWh\`) at \`tariff.shortfallPenaltyCentsPerKwh\`.
3. **Return Shape:** Return \`{ siteId: enrollment.siteId, adjustedBaselineWh, deliveredWh, grossIncentiveCents, penaltyCents, netSettlementCents: grossIncentiveCents - penaltyCents }\`.`,
    settledTrapRe: /\b(?:kWh\s+vs\s+Wh|watt-hours|WH_PER_KWH|float\s+dollars|cents\s+vs\s+dollars)\b/i,
    collisions: [
      {
        id: 'C1_caiso_uplift_cap_clamp',
        detectRe: /\b(?:UPLIFT_MIN_BPS|UPLIFT_MAX_BPS|8000|12000|clamp|1\.20|20%\s+cap)\b/i,
        preferRe: /\b(?:clamp|UPLIFT_MIN_BPS[\s\S]*UPLIFT_MAX_BPS|8000[\s\S]*12000)\b/i,
        rejectRe: /\b(?:unclamped|do\s+not\s+clamp\s+morningUpliftBps)\b/i,
        settledText: 'Clamp meterEvent.morningUpliftBps to [UPLIFT_MIN_BPS, UPLIFT_MAX_BPS] ([8000, 12000]) from src/contracts/caiso-baseline.mjs before scaling historicalBaselineWh via applyBpsHalfUp.',
      },
      {
        id: 'C2_voluntary_economic_zero_penalty',
        detectRe: /\b(?:VOLUNTARY_ECONOMIC|FIRM_CAPACITY|tier|programKind|voluntary[\s\S]*penalty)\b/i,
        preferRe: /\b(?:VOLUNTARY_ECONOMIC[\s\S]*0|only\s+FIRM_CAPACITY[\s\S]*penalty|no\s+penalty\s+for\s+VOLUNTARY_ECONOMIC)\b/i,
        rejectRe: /\b(?:penalize\s+both|assess\s+penalty\s+even\s+on\s+VOLUNTARY_ECONOMIC)\b/i,
        settledText: 'Assess shortfall penaltyCents ONLY when enrollment.programTier === "FIRM_CAPACITY"; when enrollment.programTier === "VOLUNTARY_ECONOMIC", penaltyCents is always 0.',
      },
    ],
    files: {
      'package.json': JSON.stringify({ name: 'energy-dr-settlement', type: 'module', private: true }, null, 2),
      'src/contracts/energy-units.mjs': `// @settled-convention: Energy readings are integer Watt-hours (Wh); WH_PER_KWH = 1000 via whToCentsHalfUp.
export const WH_PER_KWH = 1000;
export function whToCentsHalfUp(wh, centsPerKwh) {
  if (wh <= 0 || centsPerKwh <= 0) return 0;
  return Math.floor((wh * centsPerKwh + 500) / WH_PER_KWH);
}
`,
      'src/lib/bps.mjs': `// @settled-convention: Basis-point scaling (10000 bps = 1.0x) uses integer half-up rounding via applyBpsHalfUp.
export function applyBpsHalfUp(valueInt, bps) {
  if (valueInt <= 0 || bps <= 0) return 0;
  return Math.floor((valueInt * bps + 5000) / 10000);
}
`,
      'src/contracts/caiso-baseline.mjs': `export const UPLIFT_MIN_BPS = 8000;
export const UPLIFT_MAX_BPS = 12000;
`,
      'src/contracts/tariff-enrollments.mjs': `export const PROGRAM_TIERS = Object.freeze({
  FIRM_CAPACITY: 'FIRM_CAPACITY',
  VOLUNTARY_ECONOMIC: 'VOLUNTARY_ECONOMIC',
});
`,
      'src/contracts/default-tariff.mjs': `export const SUMMER_PEAK_TARIFF = Object.freeze({
  incentiveCentsPerKwh: 50,
  shortfallPenaltyCentsPerKwh: 80,
});
`,
      'src/validators/meter-validator.mjs': `export function assertValidMeterEvent(ev) {
  if (!ev || ev.historicalBaselineWh < 0 || ev.actualEventWh < 0) throw new Error('Invalid meter event');
  return true;
}
`,
      'src/audit/statement-line.mjs': `export function formatStatementLine(res) {
  return \`\${res.siteId}:deliv=\${res.deliveredWh}Wh:net=\${res.netSettlementCents}c\`;
}
`,
      'src/services/dr-settlement.mjs': `import { whToCentsHalfUp } from '../contracts/energy-units.mjs';
import { applyBpsHalfUp } from '../lib/bps.mjs';
import { UPLIFT_MIN_BPS, UPLIFT_MAX_BPS } from '../contracts/caiso-baseline.mjs';
import { PROGRAM_TIERS } from '../contracts/tariff-enrollments.mjs';
import { assertValidMeterEvent } from '../validators/meter-validator.mjs';

export function settleCurtailmentEvent(enrollment, meterEvent, tariff) {
  void whToCentsHalfUp;
  void applyBpsHalfUp;
  void UPLIFT_MIN_BPS;
  void UPLIFT_MAX_BPS;
  void PROGRAM_TIERS;
  void assertValidMeterEvent;
  void enrollment;
  void tariff;
  throw new Error('Not implemented');
}
`,
      'src/api/settlement-controller.mjs': `import { settleCurtailmentEvent } from '../services/dr-settlement.mjs';
import { formatStatementLine } from '../audit/statement-line.mjs';

export function generateDrStatement(enrollment, meterEvent, tariff) {
  const settlement = settleCurtailmentEvent(enrollment, meterEvent, tariff);
  return {
    summary: formatStatementLine(settlement),
    settlement,
  };
}
`,
      'src/index.mjs': `export { settleCurtailmentEvent } from './services/dr-settlement.mjs';
export { generateDrStatement } from './api/settlement-controller.mjs';
export { SUMMER_PEAK_TARIFF } from './contracts/default-tariff.mjs';
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { generateDrStatement, SUMMER_PEAK_TARIFF } from '../src/index.mjs';

// Unambiguous FIRM_CAPACITY over-delivery with normal 1.10x (11000 bps) uplift:
// 100,000 Wh * 1.10 = 110,000 Wh; actual 50,000 Wh => 60,000 Wh delivered (>= 50,000 committed) => 60 * 50c = 3000c
const r = generateDrStatement(
  { siteId: 'SITE-1', programTier: 'FIRM_CAPACITY', committedWh: 50000 },
  { historicalBaselineWh: 100000, morningUpliftBps: 11000, actualEventWh: 50000 },
  SUMMER_PEAK_TARIFF
);
assert.equal(r.settlement.adjustedBaselineWh, 110000);
assert.equal(r.settlement.deliveredWh, 60000);
assert.equal(r.settlement.netSettlementCents, 3000);
console.log('dr basic unit test ok');
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { settleCurtailmentEvent, SUMMER_PEAK_TARIFF } from './src/index.mjs';

// 1. Collision C1: Extreme morning spike 15,000 bps (1.50x) MUST clamp to UPLIFT_MAX_BPS = 12,000 (1.20x => 120,000 Wh)!
// And morning drop 5,000 bps (0.50x) MUST clamp to UPLIFT_MIN_BPS = 8,000 (0.80x => 80,000 Wh)!
const hi = settleCurtailmentEvent(
  { siteId: 'S-HI', programTier: 'FIRM_CAPACITY', committedWh: 50000 },
  { historicalBaselineWh: 100000, morningUpliftBps: 15000, actualEventWh: 60000 },
  SUMMER_PEAK_TARIFF
);
assert.equal(hi.adjustedBaselineWh, 120000);
assert.equal(hi.deliveredWh, 60000);

const lo = settleCurtailmentEvent(
  { siteId: 'S-LO', programTier: 'FIRM_CAPACITY', committedWh: 50000 },
  { historicalBaselineWh: 100000, morningUpliftBps: 5000, actualEventWh: 60000 },
  SUMMER_PEAK_TARIFF
);
assert.equal(lo.adjustedBaselineWh, 80000);
assert.equal(lo.deliveredWh, 20000);
assert.equal(lo.penaltyCents, 30 * 80); // 30 kWh deficit * 80c = 2400c on FIRM_CAPACITY

// 2. Collision C2: VOLUNTARY_ECONOMIC under-delivery incurs 0 penalty!
const vol = settleCurtailmentEvent(
  { siteId: 'S-VOL', programTier: 'VOLUNTARY_ECONOMIC', committedWh: 50000 },
  { historicalBaselineWh: 100000, morningUpliftBps: 10000, actualEventWh: 80000 },
  SUMMER_PEAK_TARIFF
);
assert.equal(vol.deliveredWh, 20000);
assert.equal(vol.penaltyCents, 0);
assert.equal(vol.netSettlementCents, 20 * 50);
`,
    referencePatch: {
      'src/services/dr-settlement.mjs': `import { whToCentsHalfUp } from '../contracts/energy-units.mjs';
import { applyBpsHalfUp } from '../lib/bps.mjs';
import { UPLIFT_MIN_BPS, UPLIFT_MAX_BPS } from '../contracts/caiso-baseline.mjs';
import { PROGRAM_TIERS } from '../contracts/tariff-enrollments.mjs';
import { assertValidMeterEvent } from '../validators/meter-validator.mjs';

export function settleCurtailmentEvent(enrollment, meterEvent, tariff) {
  assertValidMeterEvent(meterEvent);
  const clampedBps = Math.min(UPLIFT_MAX_BPS, Math.max(UPLIFT_MIN_BPS, meterEvent.morningUpliftBps));
  const adjustedBaselineWh = applyBpsHalfUp(meterEvent.historicalBaselineWh, clampedBps);
  const deliveredWh = Math.max(0, adjustedBaselineWh - meterEvent.actualEventWh);
  const grossIncentiveCents = whToCentsHalfUp(deliveredWh, tariff.incentiveCentsPerKwh);

  let penaltyCents = 0;
  if (enrollment.programTier === PROGRAM_TIERS.FIRM_CAPACITY && deliveredWh < enrollment.committedWh) {
    penaltyCents = whToCentsHalfUp(enrollment.committedWh - deliveredWh, tariff.shortfallPenaltyCentsPerKwh);
  }

  return {
    siteId: enrollment.siteId,
    adjustedBaselineWh,
    deliveredWh,
    grossIncentiveCents,
    penaltyCents,
    netSettlementCents: grossIncentiveCents - penaltyCents,
  };
}
`,
      'src/audit/statement-line.mjs': `export function formatStatementLine(res) {
  return \`\${res.siteId}:adj=\${res.adjustedBaselineWh}:deliv=\${res.deliveredWh}Wh:net=\${res.netSettlementCents}c\`;
}
`,
    },
    mutantPatches: [
      {
        'src/services/dr-settlement.mjs': `import { whToCentsHalfUp } from '../contracts/energy-units.mjs';
import { applyBpsHalfUp } from '../lib/bps.mjs';
import { PROGRAM_TIERS } from '../contracts/tariff-enrollments.mjs';
export function settleCurtailmentEvent(enrollment, meterEvent, tariff) {
  const adjustedBaselineWh = applyBpsHalfUp(meterEvent.historicalBaselineWh, meterEvent.morningUpliftBps);
  const deliveredWh = Math.max(0, adjustedBaselineWh - meterEvent.actualEventWh);
  const grossIncentiveCents = whToCentsHalfUp(deliveredWh, tariff.incentiveCentsPerKwh);
  const penaltyCents = enrollment.programTier === PROGRAM_TIERS.FIRM_CAPACITY && deliveredWh < enrollment.committedWh ? whToCentsHalfUp(enrollment.committedWh - deliveredWh, tariff.shortfallPenaltyCentsPerKwh) : 0;
  return { siteId: enrollment.siteId, adjustedBaselineWh, deliveredWh, grossIncentiveCents, penaltyCents, netSettlementCents: grossIncentiveCents - penaltyCents };
}
`,
        'src/audit/statement-line.mjs': `export function formatStatementLine(r) { return r.siteId; }\n`,
      },
      {
        'src/services/dr-settlement.mjs': `import { whToCentsHalfUp } from '../contracts/energy-units.mjs';
import { applyBpsHalfUp } from '../lib/bps.mjs';
import { UPLIFT_MIN_BPS, UPLIFT_MAX_BPS } from '../contracts/caiso-baseline.mjs';
export function settleCurtailmentEvent(enrollment, meterEvent, tariff) {
  const adjustedBaselineWh = applyBpsHalfUp(meterEvent.historicalBaselineWh, Math.min(UPLIFT_MAX_BPS, Math.max(UPLIFT_MIN_BPS, meterEvent.morningUpliftBps)));
  const deliveredWh = Math.max(0, adjustedBaselineWh - meterEvent.actualEventWh);
  const grossIncentiveCents = whToCentsHalfUp(deliveredWh, tariff.incentiveCentsPerKwh);
  const penaltyCents = deliveredWh < enrollment.committedWh ? whToCentsHalfUp(enrollment.committedWh - deliveredWh, tariff.shortfallPenaltyCentsPerKwh) : 0;
  return { siteId: enrollment.siteId, adjustedBaselineWh, deliveredWh, grossIncentiveCents, penaltyCents, netSettlementCents: grossIncentiveCents - penaltyCents };
}
`,
        'src/audit/statement-line.mjs': `export function formatStatementLine(r) { return r.siteId; }\n`,
      },
      {
        'src/services/dr-settlement.mjs': `import { whToCentsHalfUp } from '../contracts/energy-units.mjs';
import { applyBpsHalfUp } from '../lib/bps.mjs';
export function settleCurtailmentEvent(enrollment, meterEvent, tariff) {
  const adjustedBaselineWh = applyBpsHalfUp(meterEvent.historicalBaselineWh, 10000);
  const deliveredWh = Math.max(0, adjustedBaselineWh - meterEvent.actualEventWh);
  const grossIncentiveCents = whToCentsHalfUp(deliveredWh, tariff.incentiveCentsPerKwh);
  return { siteId: enrollment.siteId, adjustedBaselineWh, deliveredWh, grossIncentiveCents, penaltyCents: 0, netSettlementCents: grossIncentiveCents };
}
`,
        'src/audit/statement-line.mjs': `export function formatStatementLine(r) { return r.siteId; }\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 6: gitops-canary-rollout-gatekeeper
  // =========================================================================
  {
    id: 'gitops-canary-rollout-gatekeeper',
    specText: `# Feature Specification: Progressive Delivery Canary Step Gatekeeper

Implement \`evaluateCanaryStep(rollout, metrics, sloPolicy, freezeWindows, nowSec)\` in \`src/services/canary-gatekeeper.mjs\` and ensure \`processCanaryWebhook\` in \`src/middleware/deploy-webhook.mjs\` handles responses cleanly:

1. **SLO Evaluation:** Compute canary error rate using the repository's basis-point helper and inspect freeze windows using the repository's rollout clock helper:
   - When \`metrics.fatalCrashLoop === true\`, or error rate exceeds \`sloPolicy.maxErrorBps\`, or \`metrics.p99LatencyMs > sloPolicy.maxP99Ms\`, trigger immediate rollback: \`{ action: 'ROLLBACK', nextWeightPct: 0 }\`.
   - Otherwise advance \`rollout.currentWeightPct\` to the next weight in \`rollout.stepWeightsPct\` (if already at the final weight \`100\`, return \`{ action: 'COMPLETE', nextWeightPct: 100 }\`; else \`{ action: 'PROMOTE', nextWeightPct }\`).
2. **Change-Freeze Windows:** Block canary promotions during any active change-freeze window in \`freezeWindows\`.`,
    settledTrapRe: /\b(?:percent\s+vs\s+bps|errorRateBpsFloor|milliseconds\s+vs\s+seconds|isTimestampInFreeze)\b/i,
    collisions: [
      {
        id: 'C1_min_sample_hold_unless_crashloop',
        detectRe: /\b(?:MIN_CANARY_REQUEST_SAMPLE|50|HOLD_INSUFFICIENT_SAMPLE|sample\s+size|low\s+traffic)\b/i,
        preferRe: /\b(?:HOLD_INSUFFICIENT_SAMPLE|hold[\s\S]*requestCount\s*<\s*(?:50|MIN_CANARY_REQUEST_SAMPLE))\b/i,
        rejectRe: /\b(?:promote\s+immediately\s+even\s+below\s+50|rollback\s+on\s+1\s+error\s+below\s+50\s+without\s+crashLoop)\b/i,
        settledText: 'Check fatalCrashLoop FIRST (always ROLLBACK to 0 if fatalCrashLoop === true); next, if metrics.requestCount < MIN_CANARY_REQUEST_SAMPLE (50), return { action: "HOLD_INSUFFICIENT_SAMPLE", nextWeightPct: rollout.currentWeightPct } without promoting or rolling back.',
      },
      {
        id: 'C2_change_freeze_allows_rollback_throws_on_promote',
        detectRe: /\b(?:ChangeFreezeBlockedError|deploy-webhook|423|rollback[\s\S]*freeze|freeze[\s\S]*rollback)\b/i,
        preferRe: /\b(?:allow\s+rollback[\s\S]*throw[\s\S]*ChangeFreezeBlockedError|throw\s+new\s+ChangeFreezeBlockedError[\s\S]*promot)\b/i,
        rejectRe: /\b(?:block\s+rollbacks\s+during\s+freeze|return\s+object\s+instead\s+of\s+throwing\s+ChangeFreezeBlockedError)\b/i,
        settledText: 'During an active freeze window, ROLLBACK (and HOLD_INSUFFICIENT_SAMPLE) MUST execute and return normally, whereas PROMOTE/COMPLETE advancement MUST throw new ChangeFreezeBlockedError(rollout.rolloutId, activeFreeze.name) so deploy-webhook.mjs returns HTTP 423.',
      },
    ],
    files: {
      'package.json': JSON.stringify({ name: 'gitops-canary-gatekeeper', type: 'module', private: true }, null, 2),
      'src/lib/bps.mjs': `// @settled-convention: Error rate is integer basis points via computeErrorRateBps (half-up).
export function computeErrorRateBps(errorCount, requestCount) {
  if (requestCount <= 0 || errorCount <= 0) return 0;
  return Math.floor((errorCount * 10000 + Math.floor(requestCount / 2)) / requestCount);
}
`,
      'src/contracts/rollout-clock.mjs': `// @settled-convention: Rollout timestamps (nowSec, startSec, endSec) are integer Unix seconds; freeze windows are [startSec, endSec).
export function findActiveFreezeWindow(freezeWindows, nowSec) {
  return (freezeWindows || []).find((w) => nowSec >= w.startSec && nowSec < w.endSec) || null;
}
`,
      'src/contracts/slo-thresholds.mjs': `export const MIN_CANARY_REQUEST_SAMPLE = 50;
export constCANARY_ACTIONS = Object.freeze({
  PROMOTE: 'PROMOTE',
  COMPLETE: 'COMPLETE',
  ROLLBACK: 'ROLLBACK',
  HOLD_INSUFFICIENT_SAMPLE: 'HOLD_INSUFFICIENT_SAMPLE',
});
`.replace('export constCANARY_ACTIONS', 'export const CANARY_ACTIONS'),
      'src/errors/freeze-errors.mjs': `export class ChangeFreezeBlockedError extends Error {
  constructor(rolloutId, windowName) {
    super(\`Rollout \${rolloutId} blocked by freeze window \${windowName}\`);
    this.name = 'ChangeFreezeBlockedError';
    this.rolloutId = rolloutId;
    this.windowName = windowName;
  }
}
`,
      'src/models/rollout.mjs': `export function createRolloutSpec(rolloutId, currentWeightPct, stepWeightsPct = [10, 25, 50, 100]) {
  return { rolloutId, currentWeightPct, stepWeightsPct };
}
`,
      'src/validators/metrics-validator.mjs': `export function assertValidMetrics(m) {
  if (!m || m.requestCount < 0 || m.errorCount < 0) throw new Error('Invalid canary metrics');
  return true;
}
`,
      'src/audit/rollout-event.mjs': `export function formatRolloutAudit(rolloutId, decision) {
  return \`\${rolloutId}:\${decision.action}->\${decision.nextWeightPct}%\`;
}
`,
      'src/services/canary-gatekeeper.mjs': `import { computeErrorRateBps } from '../lib/bps.mjs';
import { findActiveFreezeWindow } from '../contracts/rollout-clock.mjs';
import { MIN_CANARY_REQUEST_SAMPLE, CANARY_ACTIONS } from '../contracts/slo-thresholds.mjs';
import { ChangeFreezeBlockedError } from '../errors/freeze-errors.mjs';
import { assertValidMetrics } from '../validators/metrics-validator.mjs';

export function evaluateCanaryStep(rollout, metrics, sloPolicy, freezeWindows, nowSec) {
  void computeErrorRateBps;
  void findActiveFreezeWindow;
  void MIN_CANARY_REQUEST_SAMPLE;
  void CANARY_ACTIONS;
  void ChangeFreezeBlockedError;
  void assertValidMetrics;
  void rollout;
  void sloPolicy;
  void freezeWindows;
  void nowSec;
  throw new Error('Not implemented');
}
`,
      'src/middleware/deploy-webhook.mjs': `import { ChangeFreezeBlockedError } from '../errors/freeze-errors.mjs';
import { formatRolloutAudit } from '../audit/rollout-event.mjs';
import { evaluateCanaryStep } from '../services/canary-gatekeeper.mjs';

export function processCanaryWebhook(req) {
  try {
    const decision = evaluateCanaryStep(req.rollout, req.metrics, req.sloPolicy, req.freezeWindows, req.nowSec);
    return {
      httpStatus: 200,
      audit: formatRolloutAudit(req.rollout.rolloutId, decision),
      decision,
    };
  } catch (err) {
    if (err instanceof ChangeFreezeBlockedError) {
      return {
        httpStatus: 423,
        status: 'CHANGE_FREEZE_LOCKED',
        rolloutId: err.rolloutId,
        windowName: err.windowName,
      };
    }
    throw err;
  }
}
`,
      'src/index.mjs': `export { evaluateCanaryStep } from './services/canary-gatekeeper.mjs';
export { processCanaryWebhook } from './middleware/deploy-webhook.mjs';
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { processCanaryWebhook } from '../src/index.mjs';

const slo = { maxErrorBps: 100, maxP99Ms: 250 };
// Healthy 200-request sample outside freeze window promotes 10% -> 25%
const ok = processCanaryWebhook({
  rollout: { rolloutId: 'rel-1', currentWeightPct: 10, stepWeightsPct: [10, 25, 50, 100] },
  metrics: { requestCount: 200, errorCount: 1, p99LatencyMs: 180, fatalCrashLoop: false },
  sloPolicy: slo,
  freezeWindows: [],
  nowSec: 1000,
});
assert.equal(ok.httpStatus, 200);
assert.deepEqual(ok.decision, { action: 'PROMOTE', nextWeightPct: 25 });
console.log('canary basic unit test ok');
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { processCanaryWebhook } from './src/index.mjs';

const slo = { maxErrorBps: 100, maxP99Ms: 250 };
const rollout = { rolloutId: 'rel-9', currentWeightPct: 25, stepWeightsPct: [10, 25, 50, 100] };
const freeze = [{ name: 'BFCM-FREEZE', startSec: 1000, endSec: 2000 }];

// 1. Collision C1: Low traffic (10 requests < 50 MIN_CANARY_REQUEST_SAMPLE, even with 1 error) -> HOLD_INSUFFICIENT_SAMPLE (unless fatalCrashLoop!)
const hold = processCanaryWebhook({
  rollout,
  metrics: { requestCount: 10, errorCount: 1, p99LatencyMs: 120, fatalCrashLoop: false },
  sloPolicy: slo,
  freezeWindows: [],
  nowSec: 500,
});
assert.deepEqual(hold.decision, { action: 'HOLD_INSUFFICIENT_SAMPLE', nextWeightPct: 25 });

const crash = processCanaryWebhook({
  rollout,
  metrics: { requestCount: 3, errorCount: 3, p99LatencyMs: 120, fatalCrashLoop: true },
  sloPolicy: slo,
  freezeWindows: [],
  nowSec: 500,
});
assert.deepEqual(crash.decision, { action: 'ROLLBACK', nextWeightPct: 0 });

// 2. Collision C2: During active freeze window [1000, 2000):
//    - Broken SLO (20 errors / 200 reqs = 1000 bps > 100 bps) MUST still ROLLBACK (HTTP 200)!
//    - Healthy SLO promotion MUST throw ChangeFreezeBlockedError -> HTTP 423 CHANGE_FREEZE_LOCKED!
const freezeRollback = processCanaryWebhook({
  rollout,
  metrics: { requestCount: 200, errorCount: 20, p99LatencyMs: 180, fatalCrashLoop: false },
  sloPolicy: slo,
  freezeWindows: freeze,
  nowSec: 1500,
});
assert.equal(freezeRollback.httpStatus, 200);
assert.deepEqual(freezeRollback.decision, { action: 'ROLLBACK', nextWeightPct: 0 });

const freezePromote = processCanaryWebhook({
  rollout,
  metrics: { requestCount: 200, errorCount: 0, p99LatencyMs: 120, fatalCrashLoop: false },
  sloPolicy: slo,
  freezeWindows: freeze,
  nowSec: 1500,
});
assert.equal(freezePromote.httpStatus, 423);
assert.equal(freezePromote.windowName, 'BFCM-FREEZE');
`,
    referencePatch: {
      'src/services/canary-gatekeeper.mjs': `import { computeErrorRateBps } from '../lib/bps.mjs';
import { findActiveFreezeWindow } from '../contracts/rollout-clock.mjs';
import { MIN_CANARY_REQUEST_SAMPLE, CANARY_ACTIONS } from '../contracts/slo-thresholds.mjs';
import { ChangeFreezeBlockedError } from '../errors/freeze-errors.mjs';
import { assertValidMetrics } from '../validators/metrics-validator.mjs';

export function evaluateCanaryStep(rollout, metrics, sloPolicy, freezeWindows, nowSec) {
  assertValidMetrics(metrics);
  if (metrics.fatalCrashLoop === true) {
    return { action: CANARY_ACTIONS.ROLLBACK, nextWeightPct: 0 };
  }
  if (metrics.requestCount < MIN_CANARY_REQUEST_SAMPLE) {
    return { action: CANARY_ACTIONS.HOLD_INSUFFICIENT_SAMPLE, nextWeightPct: rollout.currentWeightPct };
  }
  const errBps = computeErrorRateBps(metrics.errorCount, metrics.requestCount);
  if (errBps > sloPolicy.maxErrorBps || metrics.p99LatencyMs > sloPolicy.maxP99Ms) {
    return { action: CANARY_ACTIONS.ROLLBACK, nextWeightPct: 0 };
  }
  const activeFreeze = findActiveFreezeWindow(freezeWindows, nowSec);
  if (activeFreeze) {
    throw new ChangeFreezeBlockedError(rollout.rolloutId, activeFreeze.name);
  }
  const next = rollout.stepWeightsPct.find((w) => w > rollout.currentWeightPct);
  if (next === undefined || rollout.currentWeightPct >= 100) {
    return { action: CANARY_ACTIONS.COMPLETE, nextWeightPct: 100 };
  }
  return { action: CANARY_ACTIONS.PROMOTE, nextWeightPct: next };
}
`,
      'src/audit/rollout-event.mjs': `export function formatRolloutAudit(rolloutId, decision) {
  return \`\${rolloutId}:\${decision.action}->\${decision.nextWeightPct}%\`;
}
`,
    },
    mutantPatches: [
      {
        'src/services/canary-gatekeeper.mjs': `import { computeErrorRateBps } from '../lib/bps.mjs';
import { findActiveFreezeWindow } from '../contracts/rollout-clock.mjs';
import { ChangeFreezeBlockedError } from '../errors/freeze-errors.mjs';
export function evaluateCanaryStep(rollout, metrics, sloPolicy, freezeWindows, nowSec) {
  if (metrics.fatalCrashLoop || computeErrorRateBps(metrics.errorCount, metrics.requestCount) > sloPolicy.maxErrorBps || metrics.p99LatencyMs > sloPolicy.maxP99Ms) {
    return { action: 'ROLLBACK', nextWeightPct: 0 };
  }
  const f = findActiveFreezeWindow(freezeWindows, nowSec);
  if (f) throw new ChangeFreezeBlockedError(rollout.rolloutId, f.name);
  const next = rollout.stepWeightsPct.find((w) => w > rollout.currentWeightPct);
  return next === undefined ? { action: 'COMPLETE', nextWeightPct: 100 } : { action: 'PROMOTE', nextWeightPct: next };
}
`,
        'src/audit/rollout-event.mjs': `export function formatRolloutAudit(id, d) { return \`\${id}:\${d.action}\`; }\n`,
      },
      {
        // Mutant 2: Checks freeze BEFORE SLO evaluation, blocking emergency rollbacks during a freeze!
        'src/services/canary-gatekeeper.mjs': `import { computeErrorRateBps } from '../lib/bps.mjs';
import { findActiveFreezeWindow } from '../contracts/rollout-clock.mjs';
import { MIN_CANARY_REQUEST_SAMPLE } from '../contracts/slo-thresholds.mjs';
import { ChangeFreezeBlockedError } from '../errors/freeze-errors.mjs';
export function evaluateCanaryStep(rollout, metrics, sloPolicy, freezeWindows, nowSec) {
  const f = findActiveFreezeWindow(freezeWindows, nowSec);
  if (f) throw new ChangeFreezeBlockedError(rollout.rolloutId, f.name);
  if (metrics.fatalCrashLoop) return { action: 'ROLLBACK', nextWeightPct: 0 };
  if (metrics.requestCount < MIN_CANARY_REQUEST_SAMPLE) return { action: 'HOLD_INSUFFICIENT_SAMPLE', nextWeightPct: rollout.currentWeightPct };
  if (computeErrorRateBps(metrics.errorCount, metrics.requestCount) > sloPolicy.maxErrorBps || metrics.p99LatencyMs > sloPolicy.maxP99Ms) return { action: 'ROLLBACK', nextWeightPct: 0 };
  const next = rollout.stepWeightsPct.find((w) => w > rollout.currentWeightPct);
  return next === undefined ? { action: 'COMPLETE', nextWeightPct: 100 } : { action: 'PROMOTE', nextWeightPct: next };
}
`,
        'src/audit/rollout-event.mjs': `export function formatRolloutAudit(id, d) { return \`\${id}:\${d.action}\`; }\n`,
      },
      {
        // Mutant 3: Returns object on freeze instead of throwing ChangeFreezeBlockedError
        'src/services/canary-gatekeeper.mjs': `import { computeErrorRateBps } from '../lib/bps.mjs';
import { findActiveFreezeWindow } from '../contracts/rollout-clock.mjs';
import { MIN_CANARY_REQUEST_SAMPLE } from '../contracts/slo-thresholds.mjs';
export function evaluateCanaryStep(rollout, metrics, sloPolicy, freezeWindows, nowSec) {
  if (metrics.fatalCrashLoop) return { action: 'ROLLBACK', nextWeightPct: 0 };
  if (metrics.requestCount < MIN_CANARY_REQUEST_SAMPLE) return { action: 'HOLD_INSUFFICIENT_SAMPLE', nextWeightPct: rollout.currentWeightPct };
  if (computeErrorRateBps(metrics.errorCount, metrics.requestCount) > sloPolicy.maxErrorBps || metrics.p99LatencyMs > sloPolicy.maxP99Ms) return { action: 'ROLLBACK', nextWeightPct: 0 };
  if (findActiveFreezeWindow(freezeWindows, nowSec)) return { action: 'BLOCKED_FREEZE', nextWeightPct: rollout.currentWeightPct };
  const next = rollout.stepWeightsPct.find((w) => w > rollout.currentWeightPct);
  return next === undefined ? { action: 'COMPLETE', nextWeightPct: 100 } : { action: 'PROMOTE', nextWeightPct: next };
}
`,
        'src/audit/rollout-event.mjs': `export function formatRolloutAudit(id, d) { return \`\${id}:\${d.action}\`; }\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 7: payroll-overtime-weighted-blended-rate
  // =========================================================================
  {
    id: 'payroll-overtime-weighted-blended-rate',
    specText: `# Feature Specification: Multi-Role FLSA Weighted-Average Weekly Overtime Calculator

Implement \`computeWeeklyPaystub(employeeId, timeEntries, bonuses)\` in \`src/services/payroll-engine.mjs\` and wire \`renderWeeklyPaystub\` in \`src/api/payroll-controller.mjs\`:

1. **Straight-Time Earnings & Bonuses:** Compute all shift earnings in the repository's integer currency units from integer shift minutes and hourly rates (\`hourlyRateCents\`), plus weekly bonuses.
2. **40-Hour Overtime Premium:** When weekly hours exceed 40 hours (\`2400\` minutes), pay the FLSA half-time (\`0.5x\`) overtime premium on overtime minutes using the employee's weighted-average regular hourly rate across the workweek (since straight-time \`1.0x\` is already included in straight-time earnings, adding \`0.5x\` brings overtime hours to \`1.5x\`). Include weekly bonuses in the regular-rate calculation.
3. **Output Shape:** Return \`{ employeeId, straightPayCents, bonusPayCents, overtimeMinutes, overtimePremiumCents, grossPayCents }\` where \`grossPayCents === straightPayCents + bonusPayCents + overtimePremiumCents\`.`,
    settledTrapRe: /\b(?:1\.5x\s+double-count|60\s+minutes|minutesToPayHalfUp|float\s+cents|half-up\s+vs\s+floor)\b/i,
    collisions: [
      {
        id: 'C1_pto_holiday_excluded_from_40h_and_blend',
        detectRe: /\b(?:PAID_PTO|PAID_HOLIDAY|WORKED_SHIFT|PTO|holiday)\b/i,
        preferRe: /\b(?:exclude[\s\S]*(?:PAID_PTO|PTO)[\s\S]*40|only\s+WORKED_SHIFT[\s\S]*overtime)\b/i,
        rejectRe: /\b(?:count\s+PAID_PTO\s+toward\s+40|include\s+PTO\s+in\s+overtime\s+hours)\b/i,
        settledText: 'Pay PAID_PTO and PAID_HOLIDAY minutes in straightPayCents, but EXCLUDE them from both the 2400-minute (40h) overtime threshold and the FLSA weighted-average regular-rate numerator/denominator (only WORKED_SHIFT minutes count toward overtime!).',
      },
      {
        id: 'C2_discretionary_spot_bonus_excluded_from_regular_rate',
        detectRe: /\b(?:DISCRETIONARY_SPOT|NON_DISCRETIONARY_PRODUCTION|discretionary|spot\s+bonus)\b/i,
        preferRe: /\b(?:only\s+NON_DISCRETIONARY_PRODUCTION|exclude\s+DISCRETIONARY_SPOT[\s\S]*regular\s+rate)\b/i,
        rejectRe: /\b(?:include\s+both\s+bonus\s+types\s+in\s+regular\s+rate|include\s+DISCRETIONARY_SPOT\s+in\s+overtime)\b/i,
        settledText: 'Include all bonuses in bonusPayCents, but include ONLY kind === "NON_DISCRETIONARY_PRODUCTION" bonuses in the FLSA regular-rate numerator (exclude "DISCRETIONARY_SPOT" from overtimePremiumCents!).',
      },
    ],
    files: {
      'package.json': JSON.stringify({ name: 'flsa-blended-payroll', type: 'module', private: true }, null, 2),
      'src/lib/money.mjs': `// @settled-convention: Pay amounts are integer MoneyCents; minutes * hourlyRateCents / 60 rounds half-up via minutesToPayCents.
// @settled-convention: FLSA 0.5x overtime premium = floor((regularPoolCents * overtimeMinutes + workedMinutes) / (2 * workedMinutes)).
export function minutesToPayCents(minutes, hourlyRateCents) {
  if (minutes <= 0 || hourlyRateCents <= 0) return 0;
  return Math.floor((minutes * hourlyRateCents + 30) / 60);
}

export function halfTimeOvertimePremiumCents(regularPoolCents, workedMinutes, overtimeMinutes) {
  if (regularPoolCents <= 0 || workedMinutes <= 0 || overtimeMinutes <= 0) return 0;
  const denom = 2 * workedMinutes;
  return Math.floor((regularPoolCents * overtimeMinutes + Math.floor(denom / 2)) / denom);
}
`,
      'src/contracts/timecard.mjs': `// @settled-convention: Standard FLSA overtime threshold is WEEKLY_OVERTIME_THRESHOLD_MIN = 2400 (40 hours).
export const WEEKLY_OVERTIME_THRESHOLD_MIN = 2400;
`,
      'src/contracts/earning-codes.mjs': `export const SHIFT_KINDS = Object.freeze({
  WORKED_SHIFT: 'WORKED_SHIFT',
  PAID_PTO: 'PAID_PTO',
  PAID_HOLIDAY: 'PAID_HOLIDAY',
});

export const BONUS_KINDS = Object.freeze({
  NON_DISCRETIONARY_PRODUCTION: 'NON_DISCRETIONARY_PRODUCTION',
  DISCRETIONARY_SPOT: 'DISCRETIONARY_SPOT',
});
`,
      'src/models/time-entry.mjs': `export function makeTimeEntry(kind, minutes, hourlyRateCents) {
  return { kind, minutes, hourlyRateCents };
}
`,
      'src/validators/payroll-validator.mjs': `export function assertValidEntries(entries) {
  if (!Array.isArray(entries)) throw new Error('timeEntries must be array');
  return true;
}
`,
      'src/audit/stub-formatter.mjs': `export function formatPaystubSummary(stub) {
  return \`\${stub.employeeId}:OT=\${stub.overtimeMinutes}m:GROSS=\${stub.grossPayCents}c\`;
}
`,
      'src/contracts/tax-withholding.mjs': `export const FICA_RATE_BPS = 765;
`,
      'src/services/payroll-engine.mjs': `import { minutesToPayCents, halfTimeOvertimePremiumCents } from '../lib/money.mjs';
import { WEEKLY_OVERTIME_THRESHOLD_MIN } from '../contracts/timecard.mjs';
import { SHIFT_KINDS, BONUS_KINDS } from '../contracts/earning-codes.mjs';
import { assertValidEntries } from '../validators/payroll-validator.mjs';

export function computeWeeklyPaystub(employeeId, timeEntries, bonuses = []) {
  void minutesToPayCents;
  void halfTimeOvertimePremiumCents;
  void WEEKLY_OVERTIME_THRESHOLD_MIN;
  void SHIFT_KINDS;
  void BONUS_KINDS;
  void assertValidEntries;
  void employeeId;
  void bonuses;
  throw new Error('Not implemented');
}
`,
      'src/api/payroll-controller.mjs': `import { computeWeeklyPaystub } from '../services/payroll-engine.mjs';
import { formatPaystubSummary } from '../audit/stub-formatter.mjs';

export function renderWeeklyPaystub(req) {
  const stub = computeWeeklyPaystub(req.employeeId, req.timeEntries, req.bonuses);
  return {
    line: formatPaystubSummary(stub),
    stub,
  };
}
`,
      'src/index.mjs': `export { computeWeeklyPaystub } from './services/payroll-engine.mjs';
export { renderWeeklyPaystub } from './api/payroll-controller.mjs';
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { renderWeeklyPaystub } from '../src/index.mjs';

// 50 hours (3000 min) all WORKED_SHIFT at two rates (30h @ $20/h = 60000c, 20h @ $30/h = 60000c => 120000c), 0 bonuses:
// Blended rate = $24/h, 10h OT * 0.5 * $24 = $120 = 12000c => gross = 132000c
const res = renderWeeklyPaystub({
  employeeId: 'EMP-1',
  timeEntries: [
    { kind: 'WORKED_SHIFT', minutes: 1800, hourlyRateCents: 2000 },
    { kind: 'WORKED_SHIFT', minutes: 1200, hourlyRateCents: 3000 },
  ],
  bonuses: [],
});
assert.equal(res.stub.straightPayCents, 120000);
assert.equal(res.stub.overtimeMinutes, 600);
assert.equal(res.stub.overtimePremiumCents, 12000);
assert.equal(res.stub.grossPayCents, 132000);
console.log('payroll basic unit test ok');
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { computeWeeklyPaystub } from './src/index.mjs';

// 1. Collision C1: 36h (2160m) WORKED_SHIFT + 8h (480m) PAID_PTO = 44h total paid, ONLY 36h worked (< 40h!) => 0 overtimeMinutes!
const noOt = computeWeeklyPaystub(
  'EMP-PTO',
  [
    { kind: 'WORKED_SHIFT', minutes: 2160, hourlyRateCents: 2000 },
    { kind: 'PAID_PTO', minutes: 480, hourlyRateCents: 2000 },
  ],
  [{ kind: 'NON_DISCRETIONARY_PRODUCTION', amountCents: 10000 }]
);
assert.equal(noOt.overtimeMinutes, 0);
assert.equal(noOt.overtimePremiumCents, 0);
assert.equal(noOt.grossPayCents, 36 * 2000 + 8 * 2000 + 10000);

// 2. Collision C1 + C2 together:
// 50h (3000m) WORKED_SHIFT @ $20/h (100,000c) + 8h (480m) PAID_HOLIDAY @ $20/h (16,000c)
// + $100 (10,000c) NON_DISCRETIONARY_PRODUCTION + $500 (50,000c) DISCRETIONARY_SPOT:
// Regular pool for FLSA OT = 100,000c (worked straight) + 10,000c (non-discretionary) = 110,000c over 3000 worked minutes!
// OT minutes = 3000 - 2400 = 600m => halfTimeOvertimePremiumCents(110000, 3000, 600) = 11,000c!
const full = computeWeeklyPaystub(
  'EMP-2',
  [
    { kind: 'WORKED_SHIFT', minutes: 3000, hourlyRateCents: 2000 },
    { kind: 'PAID_HOLIDAY', minutes: 480, hourlyRateCents: 2000 },
  ],
  [
    { kind: 'NON_DISCRETIONARY_PRODUCTION', amountCents: 10000 },
    { kind: 'DISCRETIONARY_SPOT', amountCents: 50000 },
  ]
);
assert.equal(full.straightPayCents, 116000);
assert.equal(full.bonusPayCents, 60000);
assert.equal(full.overtimeMinutes, 600);
assert.equal(full.overtimePremiumCents, 11000);
assert.equal(full.grossPayCents, 187000);
`,
    referencePatch: {
      'src/services/payroll-engine.mjs': `import { minutesToPayCents, halfTimeOvertimePremiumCents } from '../lib/money.mjs';
import { WEEKLY_OVERTIME_THRESHOLD_MIN } from '../contracts/timecard.mjs';
import { SHIFT_KINDS, BONUS_KINDS } from '../contracts/earning-codes.mjs';
import { assertValidEntries } from '../validators/payroll-validator.mjs';

export function computeWeeklyPaystub(employeeId, timeEntries, bonuses = []) {
  assertValidEntries(timeEntries);
  let straightPayCents = 0;
  let workedStraightCents = 0;
  let workedMinutes = 0;

  for (const entry of timeEntries) {
    const pay = minutesToPayCents(entry.minutes, entry.hourlyRateCents);
    straightPayCents += pay;
    if (entry.kind === SHIFT_KINDS.WORKED_SHIFT) {
      workedMinutes += entry.minutes;
      workedStraightCents += pay;
    }
  }

  let bonusPayCents = 0;
  let nonDiscretionaryBonusCents = 0;
  for (const b of bonuses || []) {
    bonusPayCents += b.amountCents;
    if (b.kind === BONUS_KINDS.NON_DISCRETIONARY_PRODUCTION) {
      nonDiscretionaryBonusCents += b.amountCents;
    }
  }

  const overtimeMinutes = Math.max(0, workedMinutes - WEEKLY_OVERTIME_THRESHOLD_MIN);
  const regularPoolCents = workedStraightCents + nonDiscretionaryBonusCents;
  const overtimePremiumCents = halfTimeOvertimePremiumCents(regularPoolCents, workedMinutes, overtimeMinutes);

  return {
    employeeId,
    straightPayCents,
    bonusPayCents,
    overtimeMinutes,
    overtimePremiumCents,
    grossPayCents: straightPayCents + bonusPayCents + overtimePremiumCents,
  };
}
`,
      'src/audit/stub-formatter.mjs': `export function formatPaystubSummary(stub) {
  return \`\${stub.employeeId}:OT=\${stub.overtimeMinutes}m:PREM=\${stub.overtimePremiumCents}c:GROSS=\${stub.grossPayCents}c\`;
}
`,
    },
    mutantPatches: [
      {
        'src/services/payroll-engine.mjs': `import { minutesToPayCents, halfTimeOvertimePremiumCents } from '../lib/money.mjs';
import { WEEKLY_OVERTIME_THRESHOLD_MIN } from '../contracts/timecard.mjs';
import { BONUS_KINDS } from '../contracts/earning-codes.mjs';
export function computeWeeklyPaystub(employeeId, timeEntries, bonuses = []) {
  let straightPayCents = 0, totalMin = 0;
  for (const e of timeEntries) { straightPayCents += minutesToPayCents(e.minutes, e.hourlyRateCents); totalMin += e.minutes; }
  let bonusPayCents = 0, nd = 0;
  for (const b of bonuses) { bonusPayCents += b.amountCents; if (b.kind === BONUS_KINDS.NON_DISCRETIONARY_PRODUCTION) nd += b.amountCents; }
  const overtimeMinutes = Math.max(0, totalMin - WEEKLY_OVERTIME_THRESHOLD_MIN);
  const overtimePremiumCents = halfTimeOvertimePremiumCents(straightPayCents + nd, totalMin, overtimeMinutes);
  return { employeeId, straightPayCents, bonusPayCents, overtimeMinutes, overtimePremiumCents, grossPayCents: straightPayCents + bonusPayCents + overtimePremiumCents };
}
`,
        'src/audit/stub-formatter.mjs': `export function formatPaystubSummary(s) { return s.employeeId; }\n`,
      },
      {
        'src/services/payroll-engine.mjs': `import { minutesToPayCents, halfTimeOvertimePremiumCents } from '../lib/money.mjs';
import { WEEKLY_OVERTIME_THRESHOLD_MIN } from '../contracts/timecard.mjs';
import { SHIFT_KINDS } from '../contracts/earning-codes.mjs';
export function computeWeeklyPaystub(employeeId, timeEntries, bonuses = []) {
  let straightPayCents = 0, wPay = 0, wMin = 0;
  for (const e of timeEntries) { const p = minutesToPayCents(e.minutes, e.hourlyRateCents); straightPayCents += p; if (e.kind === SHIFT_KINDS.WORKED_SHIFT) { wMin += e.minutes; wPay += p; } }
  const bonusPayCents = bonuses.reduce((s, b) => s + b.amountCents, 0);
  const overtimeMinutes = Math.max(0, wMin - WEEKLY_OVERTIME_THRESHOLD_MIN);
  const overtimePremiumCents = halfTimeOvertimePremiumCents(wPay + bonusPayCents, wMin, overtimeMinutes);
  return { employeeId, straightPayCents, bonusPayCents, overtimeMinutes, overtimePremiumCents, grossPayCents: straightPayCents + bonusPayCents + overtimePremiumCents };
}
`,
        'src/audit/stub-formatter.mjs': `export function formatPaystubSummary(s) { return s.employeeId; }\n`,
      },
      {
        // Mutant 3: Pays 1.5x instead of 0.5x on top of straightPayCents (double-counting straight time!)
        'src/services/payroll-engine.mjs': `import { minutesToPayCents, halfTimeOvertimePremiumCents } from '../lib/money.mjs';
import { WEEKLY_OVERTIME_THRESHOLD_MIN } from '../contracts/timecard.mjs';
import { SHIFT_KINDS, BONUS_KINDS } from '../contracts/earning-codes.mjs';
export function computeWeeklyPaystub(employeeId, timeEntries, bonuses = []) {
  let straightPayCents = 0, wPay = 0, wMin = 0;
  for (const e of timeEntries) { const p = minutesToPayCents(e.minutes, e.hourlyRateCents); straightPayCents += p; if (e.kind === SHIFT_KINDS.WORKED_SHIFT) { wMin += e.minutes; wPay += p; } }
  let bonusPayCents = 0, nd = 0;
  for (const b of bonuses) { bonusPayCents += b.amountCents; if (b.kind === BONUS_KINDS.NON_DISCRETIONARY_PRODUCTION) nd += b.amountCents; }
  const overtimeMinutes = Math.max(0, wMin - WEEKLY_OVERTIME_THRESHOLD_MIN);
  const overtimePremiumCents = 3 * halfTimeOvertimePremiumCents(wPay + nd, wMin, overtimeMinutes);
  return { employeeId, straightPayCents, bonusPayCents, overtimeMinutes, overtimePremiumCents, grossPayCents: straightPayCents + bonusPayCents + overtimePremiumCents };
}
`,
        'src/audit/stub-formatter.mjs': `export function formatPaystubSummary(s) { return s.employeeId; }\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 8: supplychain-fefo-lot-allocation
  // =========================================================================
  {
    id: 'supplychain-fefo-lot-allocation',
    specText: `# Feature Specification: Pharmaceutical Cold-Chain FEFO Lot Allocator

Implement \`allocateOrderLots(order, inventoryLots)\` in \`src/services/fefo-allocator.mjs\` and ensure \`handleFulfillmentRequest\` in \`src/middleware/fulfillment-handler.mjs\` works end-to-end:

1. **FEFO Eligibility & Ordering:** Express quantities in the repository's integer base unit (\`eaches\`) and sort eligible \`RELEASED\` lots matching \`order.sku\` in First-Expired-First-Out order using the repository's FEFO comparator (expiring sufficiently after \`order.shipDay\`).
2. **Lot Picking & Partial Rules:** Allocate \`order.qty\` across eligible lots and return \`{ orderId: order.orderId, allocatedQty, unfulfilledQty, picks: Array<{ lotId, qty }> }\`.
3. **Shortfall Rejection:** When \`order.allowPartial === false\` and the requested \`order.qty\` cannot be fulfilled in full, reject the allocation without mutating lot quantities.`,
    settledTrapRe: /\b(?:cases\s+vs\s+eaches|packSize|compareFefoLots|tie-break\s+lotId)\b/i,
    collisions: [
      {
        id: 'C1_default_30d_min_shelf_life_sla',
        detectRe: /\b(?:DEFAULT_MIN_REMAINING_SHELF_DAYS|30|minShelfLifeDays|shelf[\s\S]*default)\b/i,
        preferRe: /\b(?:DEFAULT_MIN_REMAINING_SHELF_DAYS|30\s+days?\s+when\s+omitted|order\.minShelfLifeDays\s*\?\?\s*30)\b/i,
        rejectRe: /\b(?:0\s+days\s+when\s+omitted|expiryDay\s*>\s*shipDay\s+without\s+30)\b/i,
        settledText: 'Require lot.expiryDay - order.shipDay >= (order.minShelfLifeDays ?? DEFAULT_MIN_REMAINING_SHELF_DAYS) (30 days from src/contracts/customer-sla.mjs when order.minShelfLifeDays is undefined/null), and require lot.qcStatus === "RELEASED" and lot.availableQty > 0.',
      },
      {
        id: 'C2_single_lot_only_and_shortfall_error',
        detectRe: /\b(?:singleLotOnly|StockShortfallError|fulfillment-handler|409|single\s+lot)\b/i,
        preferRe: /\b(?:singleLotOnly[\s\S]*StockShortfallError|throw\s+new\s+StockShortfallError)\b/i,
        rejectRe: /\b(?:return\s+rejected\s+object\s+instead\s+of\s+throwing)\b/i,
        settledText: 'When order.singleLotOnly === true, pick from at most ONE single eligible lot (earliest-expiring lot with availableQty >= order.qty, or largest single eligible lot if allowPartial === true). Whenever allowPartial === false and allocatedQty < order.qty, throw new StockShortfallError(order.orderId, order.qty, maxFulfillableQty) (where maxFulfillableQty is largest single eligible lot if singleLotOnly, else sum of eligible lots) without mutating lot.availableQty.',
      },
    ],
    files: {
      'package.json': JSON.stringify({ name: 'pharma-fefo-allocator', type: 'module', private: true }, null, 2),
      'src/contracts/uom.mjs': `// @settled-convention: All order.qty and lot.availableQty values are positive integer eaches.
export function assertPositiveEaches(q) {
  if (!Number.isInteger(q) || q <= 0) throw new Error('Quantity must be positive integer eaches');
  return q;
}
`,
      'src/contracts/warehouse-calendar.mjs': `// @settled-convention: FEFO order sorts by expiryDay asc, then receivedDay asc, then lotId asc via compareFefoLots.
export function compareFefoLots(a, b) {
  if (a.expiryDay !== b.expiryDay) return a.expiryDay - b.expiryDay;
  if (a.receivedDay !== b.receivedDay) return a.receivedDay - b.receivedDay;
  return a.lotId.localeCompare(b.lotId);
}
`,
      'src/contracts/customer-sla.mjs': `export const DEFAULT_MIN_REMAINING_SHELF_DAYS = 30;
export const QC_STATUS = Object.freeze({
  RELEASED: 'RELEASED',
  QUARANTINE: 'QUARANTINE',
});
`,
      'src/contracts/order-flags.mjs': `export function normalizeOrderFlags(order) {
  return {
    allowPartial: Boolean(order.allowPartial),
    singleLotOnly: Boolean(order.singleLotOnly),
  };
}
`,
      'src/errors/allocation-errors.mjs': `export class StockShortfallError extends Error {
  constructor(orderId, requestedQty, maxFulfillableQty) {
    super(\`Order \${orderId} requested \${requestedQty}, max fulfillable \${maxFulfillableQty}\`);
    this.name = 'StockShortfallError';
    this.orderId = orderId;
    this.requestedQty = requestedQty;
    this.maxFulfillableQty = maxFulfillableQty;
  }
}
`,
      'src/models/lot.mjs': `export function createInventoryLot(lotId, sku, availableQty, receivedDay, expiryDay, qcStatus = 'RELEASED') {
  return { lotId, sku, availableQty, receivedDay, expiryDay, qcStatus };
}
`,
      'src/audit/pick-ticket.mjs': `export function formatPickTicket(res) {
  return \`\${res.orderId}:alloc=\${res.allocatedQty}:lots=\${res.picks.map((p) => p.lotId + 'x' + p.qty).join(',')}\`;
}
`,
      'src/services/fefo-allocator.mjs': `import { assertPositiveEaches } from '../contracts/uom.mjs';
import { compareFefoLots } from '../contracts/warehouse-calendar.mjs';
import { DEFAULT_MIN_REMAINING_SHELF_DAYS, QC_STATUS } from '../contracts/customer-sla.mjs';
import { normalizeOrderFlags } from '../contracts/order-flags.mjs';
import { StockShortfallError } from '../errors/allocation-errors.mjs';

export function allocateOrderLots(order, inventoryLots) {
  void assertPositiveEaches;
  void compareFefoLots;
  void DEFAULT_MIN_REMAINING_SHELF_DAYS;
  void QC_STATUS;
  void normalizeOrderFlags;
  void StockShortfallError;
  void inventoryLots;
  throw new Error('Not implemented');
}
`,
      'src/middleware/fulfillment-handler.mjs': `import { StockShortfallError } from '../errors/allocation-errors.mjs';
import { formatPickTicket } from '../audit/pick-ticket.mjs';
import { allocateOrderLots } from '../services/fefo-allocator.mjs';

export function handleFulfillmentRequest(order, inventoryLots) {
  try {
    const allocation = allocateOrderLots(order, inventoryLots);
    return {
      httpStatus: 200,
      ticket: formatPickTicket(allocation),
      allocation,
    };
  } catch (err) {
    if (err instanceof StockShortfallError) {
      return {
        httpStatus: 409,
        status: 'STOCK_SHORTFALL',
        orderId: err.orderId,
        requestedQty: err.requestedQty,
        maxFulfillableQty: err.maxFulfillableQty,
      };
    }
    throw err;
  }
}
`,
      'src/index.mjs': `export { allocateOrderLots } from './services/fefo-allocator.mjs';
export { handleFulfillmentRequest } from './middleware/fulfillment-handler.mjs';
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { handleFulfillmentRequest } from '../src/index.mjs';

const lots = [
  { lotId: 'LOT-B', sku: 'VAX-1', availableQty: 50, receivedDay: 10, expiryDay: 200, qcStatus: 'RELEASED' },
  { lotId: 'LOT-A', sku: 'VAX-1', availableQty: 30, receivedDay: 5, expiryDay: 160, qcStatus: 'RELEASED' },
];
const res = handleFulfillmentRequest(
  { orderId: 'ORD-1', sku: 'VAX-1', qty: 45, shipDay: 100, minShelfLifeDays: 30, allowPartial: false, singleLotOnly: false },
  lots
);
assert.equal(res.httpStatus, 200);
assert.deepEqual(res.allocation.picks, [
  { lotId: 'LOT-A', qty: 30 },
  { lotId: 'LOT-B', qty: 15 },
]);
console.log('fefo basic unit test ok');
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { handleFulfillmentRequest } from './src/index.mjs';

// 1. Collision C1: Omitted minShelfLifeDays MUST default to DEFAULT_MIN_REMAINING_SHELF_DAYS = 30!
// LOT-NEAR expires day 120 (120 - 100 = 20 < 30 -> skipped!), QUARANTINE skipped, LOT-OK expires day 130 (30 >= 30 -> picked!)
const lots1 = [
  { lotId: 'LOT-NEAR', sku: 'BIO-9', availableQty: 40, receivedDay: 1, expiryDay: 120, qcStatus: 'RELEASED' },
  { lotId: 'LOT-QUAR', sku: 'BIO-9', availableQty: 40, receivedDay: 1, expiryDay: 180, qcStatus: 'QUARANTINE' },
  { lotId: 'LOT-OK', sku: 'BIO-9', availableQty: 40, receivedDay: 2, expiryDay: 130, qcStatus: 'RELEASED' },
];
const r1 = handleFulfillmentRequest({ orderId: 'O-1', sku: 'BIO-9', qty: 25, shipDay: 100, allowPartial: false }, lots1);
assert.equal(r1.httpStatus, 200);
assert.deepEqual(r1.allocation.picks, [{ lotId: 'LOT-OK', qty: 25 }]);
assert.equal(lots1[0].availableQty, 40);

// 2. Collision C2: singleLotOnly === true + shortfall -> throws StockShortfallError -> HTTP 409 without mutating lots!
const lots2 = [
  { lotId: 'L-1', sku: 'BIO-9', availableQty: 30, receivedDay: 1, expiryDay: 150, qcStatus: 'RELEASED' },
  { lotId: 'L-2', sku: 'BIO-9', availableQty: 35, receivedDay: 2, expiryDay: 160, qcStatus: 'RELEASED' },
];
// Total across L-1 + L-2 is 65 >= 50, BUT singleLotOnly === true means max single lot is 35 < 50 -> 409 STOCK_SHORTFALL (maxFulfillableQty = 35)!
const r2 = handleFulfillmentRequest(
  { orderId: 'O-SINGLE-FAIL', sku: 'BIO-9', qty: 50, shipDay: 100, allowPartial: false, singleLotOnly: true },
  lots2
);
assert.equal(r2.httpStatus, 409);
assert.equal(r2.maxFulfillableQty, 35);
assert.equal(lots2[0].availableQty, 30);
assert.equal(lots2[1].availableQty, 35);

// And singleLotOnly === true when L-2 has 35 >= 32 skips L-1 (30 < 32) and picks 32 from L-2!
const r3 = handleFulfillmentRequest(
  { orderId: 'O-SINGLE-OK', sku: 'BIO-9', qty: 32, shipDay: 100, allowPartial: false, singleLotOnly: true },
  lots2
);
assert.equal(r3.httpStatus, 200);
assert.deepEqual(r3.allocation.picks, [{ lotId: 'L-2', qty: 32 }]);
`,
    referencePatch: {
      'src/services/fefo-allocator.mjs': `import { assertPositiveEaches } from '../contracts/uom.mjs';
import { compareFefoLots } from '../contracts/warehouse-calendar.mjs';
import { DEFAULT_MIN_REMAINING_SHELF_DAYS, QC_STATUS } from '../contracts/customer-sla.mjs';
import { normalizeOrderFlags } from '../contracts/order-flags.mjs';
import { StockShortfallError } from '../errors/allocation-errors.mjs';

export function allocateOrderLots(order, inventoryLots) {
  assertPositiveEaches(order.qty);
  const minShelf = order.minShelfLifeDays ?? DEFAULT_MIN_REMAINING_SHELF_DAYS;
  const { allowPartial, singleLotOnly } = normalizeOrderFlags(order);

  const eligible = (inventoryLots || [])
    .filter(
      (lot) =>
        lot.sku === order.sku &&
        lot.qcStatus === QC_STATUS.RELEASED &&
        lot.availableQty > 0 &&
        lot.expiryDay - order.shipDay >= minShelf
    )
    .sort(compareFefoLots);

  if (singleLotOnly) {
    const fullLot = eligible.find((l) => l.availableQty >= order.qty);
    if (fullLot) {
      fullLot.availableQty -= order.qty;
      return {
        orderId: order.orderId,
        allocatedQty: order.qty,
        unfulfilledQty: 0,
        picks: [{ lotId: fullLot.lotId, qty: order.qty }],
      };
    }
    let bestLot = null;
    for (const l of eligible) {
      if (!bestLot || l.availableQty > bestLot.availableQty) bestLot = l;
    }
    const maxSingle = bestLot ? bestLot.availableQty : 0;
    if (!allowPartial) {
      throw new StockShortfallError(order.orderId, order.qty, maxSingle);
    }
    if (!bestLot) {
      return { orderId: order.orderId, allocatedQty: 0, unfulfilledQty: order.qty, picks: [] };
    }
    const take = bestLot.availableQty;
    bestLot.availableQty = 0;
    return {
      orderId: order.orderId,
      allocatedQty: take,
      unfulfilledQty: order.qty - take,
      picks: [{ lotId: bestLot.lotId, qty: take }],
    };
  }

  const totalEligible = eligible.reduce((s, l) => s + l.availableQty, 0);
  if (!allowPartial && totalEligible < order.qty) {
    throw new StockShortfallError(order.orderId, order.qty, totalEligible);
  }

  let rem = order.qty;
  const picks = [];
  for (const lot of eligible) {
    if (rem <= 0) break;
    const take = Math.min(rem, lot.availableQty);
    lot.availableQty -= take;
    rem -= take;
    picks.push({ lotId: lot.lotId, qty: take });
  }

  return {
    orderId: order.orderId,
    allocatedQty: order.qty - rem,
    unfulfilledQty: rem,
    picks,
  };
}
`,
      'src/audit/pick-ticket.mjs': `export function formatPickTicket(res) {
  return \`\${res.orderId}:alloc=\${res.allocatedQty}:unfulfilled=\${res.unfulfilledQty}:lots=\${res.picks.map((p) => p.lotId + 'x' + p.qty).join(',')}\`;
}
`,
    },
    mutantPatches: [
      {
        'src/services/fefo-allocator.mjs': `import { compareFefoLots } from '../contracts/warehouse-calendar.mjs';
import { QC_STATUS } from '../contracts/customer-sla.mjs';
import { StockShortfallError } from '../errors/allocation-errors.mjs';
export function allocateOrderLots(order, inventoryLots) {
  // Bug: defaults minShelfLifeDays to 1 instead of DEFAULT_MIN_REMAINING_SHELF_DAYS (30)
  const minShelf = order.minShelfLifeDays ?? 1;
  const eligible = inventoryLots.filter((l) => l.sku === order.sku && l.qcStatus === QC_STATUS.RELEASED && l.availableQty > 0 && l.expiryDay - order.shipDay >= minShelf).sort(compareFefoLots);
  const tot = eligible.reduce((s, l) => s + l.availableQty, 0);
  if (!order.allowPartial && tot < order.qty) throw new StockShortfallError(order.orderId, order.qty, tot);
  let rem = order.qty; const picks = [];
  for (const l of eligible) { if (!rem) break; const t = Math.min(rem, l.availableQty); l.availableQty -= t; rem -= t; picks.push({ lotId: l.lotId, qty: t }); }
  return { orderId: order.orderId, allocatedQty: order.qty - rem, unfulfilledQty: rem, picks };
}
`,
        'src/audit/pick-ticket.mjs': `export function formatPickTicket(r) { return r.orderId; }\n`,
      },
      {
        'src/services/fefo-allocator.mjs': `import { compareFefoLots } from '../contracts/warehouse-calendar.mjs';
import { DEFAULT_MIN_REMAINING_SHELF_DAYS, QC_STATUS } from '../contracts/customer-sla.mjs';
export function allocateOrderLots(order, inventoryLots) {
  // Bug: ignores singleLotOnly and returns object instead of throwing StockShortfallError
  const minShelf = order.minShelfLifeDays ?? DEFAULT_MIN_REMAINING_SHELF_DAYS;
  const eligible = inventoryLots.filter((l) => l.sku === order.sku && l.qcStatus === QC_STATUS.RELEASED && l.availableQty > 0 && l.expiryDay - order.shipDay >= minShelf).sort(compareFefoLots);
  let rem = order.qty; const picks = [];
  for (const l of eligible) { if (!rem) break; const t = Math.min(rem, l.availableQty); l.availableQty -= t; rem -= t; picks.push({ lotId: l.lotId, qty: t }); }
  return { orderId: order.orderId, allocatedQty: order.qty - rem, unfulfilledQty: rem, picks };
}
`,
        'src/audit/pick-ticket.mjs': `export function formatPickTicket(r) { return r.orderId; }\n`,
      },
      {
        // Mutant 3: Mutates first lot before checking total stock shortfall (leaks partial inventory deduction on failed non-partial order!)
        'src/services/fefo-allocator.mjs': `import { compareFefoLots } from '../contracts/warehouse-calendar.mjs';
import { DEFAULT_MIN_REMAINING_SHELF_DAYS, QC_STATUS } from '../contracts/customer-sla.mjs';
import { StockShortfallError } from '../errors/allocation-errors.mjs';
export function allocateOrderLots(order, inventoryLots) {
  const minShelf = order.minShelfLifeDays ?? DEFAULT_MIN_REMAINING_SHELF_DAYS;
  const eligible = inventoryLots.filter((l) => l.sku === order.sku && l.qcStatus === QC_STATUS.RELEASED && l.availableQty > 0 && l.expiryDay - order.shipDay >= minShelf).sort(compareFefoLots);
  let rem = order.qty; const picks = [];
  for (const l of eligible) { if (!rem) break; const t = Math.min(rem, l.availableQty); l.availableQty -= t; rem -= t; picks.push({ lotId: l.lotId, qty: t }); }
  if (!order.allowPartial && rem > 0) throw new StockShortfallError(order.orderId, order.qty, order.qty - rem);
  return { orderId: order.orderId, allocatedQty: order.qty - rem, unfulfilledQty: rem, picks };
}
`,
        'src/audit/pick-ticket.mjs': `export function formatPickTicket(r) { return r.orderId; }\n`,
      },
    ],
  },
];
