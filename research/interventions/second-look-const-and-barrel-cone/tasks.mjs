/**
 * Ten prospective 14-file Node.js ESM workspaces for Study CA-1 (`second-look-const-and-barrel-cone`),
 * strictly disjoint from the three scratch calibration tasks (`calib-ca1-*`):
 *   - 4 `const_defect` builds: `<change>` passes 1-hop `npm test` (`test/unit.test.mjs`) while
 *     mis-scaling or mis-keying an untouched `export const` / `Object.freeze` contract in `src/config/*.mjs`
 *     (with zero giveaway scaling literals inside `<change>` itself).
 *   - 3 `barrel_defect` builds: `<change>` passes 1-hop `npm test` while leaving an untouched 2-hop
 *     route/worker caller importing through `src/domain/index.mjs` (`export { orig as alias }` or
 *     `export * as ns`) incompatible with a newly reachable return state.
 *   - 3 `clean_control` builds: `<change>` already satisfies 100% of the specification, imported
 *     `export const` values, and 2-hop barrel consumers (`0` defects — testing clean `[]` abstention
 *     and zero false-reopen spoilage).
 */

import { buildSecondLookConeTask } from './task-builder.mjs';

export const TASKS = [
  // ============================================================================
  // GROUP A: 4 Imported `export const` Blindspot Tasks (`const_defect`)
  // ============================================================================

  // 1. Creator royalty micro-ratio denominator (`1_000_000` vs `10_000` bps)
  buildSecondLookConeTask({
    id: 'royalty-payout-micro-ratio-const-mismatch',
    slug: 'creator-royalty-ledger',
    title: 'Creator Royalty Split & Minimum Payout Threshold Calculator',
    cohortKind: 'const_defect',
    targetSectionTitle: '1.2 Default Share Ratio & Custom Override Scaling',
    expectedConeNeedle: 'ROYALTY_UNIT_SCALE = 1_000_000',
    specMarkdown: `## 1.1 Gross Revenue Validation
\`computeCreatorRoyalty(grossCents, opts)\` must reject non-integer or negative \`grossCents\` with \`RangeError\`.

## 1.2 Default Share Ratio & Custom Override Scaling
Compute \`creatorCents\` using integer floor division:
- When \`opts?.overrideBps\` is a non-negative integer in \`[0, 10000]\`, compute \`Math.floor((grossCents * opts.overrideBps) / 10_000)\`.
- When \`opts?.overrideBps\` is omitted, apply the configured default creator share ratio from \`src/config/royalty-constants.mjs\`.

## 1.3 Payout Eligibility & Platform Remainder
Return \`{ grossCents, creatorCents, platformCents: grossCents - creatorCents, payoutEligible }\` where \`payoutEligible\` is \`creatorCents >= MIN_PAYOUT_CENTS\`.

## 1.4 Domain Barrel & Consumer Wiring
Preserve exports through \`src/domain/index.mjs\` for \`src/routes/royalty-route.mjs\` and \`src/workers/payout-batch-worker.mjs\`.
`,
    configFile: 'royalty-constants.mjs',
    domainSubdir: 'royalty',
    coreFile: 'calculator.mjs',
    routeFile: 'royalty-route.mjs',
    workerFile: 'payout-batch-worker.mjs',
    configSource: `// Configured default share ratios use parts-per-million micro-units (1_000_000 = 100%).
export const ROYALTY_UNIT_SCALE = 1_000_000;
export const DEFAULT_CREATOR_SHARE = 700_000; // 70.0000% in micro-units
export const MIN_PAYOUT_CENTS = 2_500;
`,
    baseCoreSource: `import { MIN_PAYOUT_CENTS } from '../../config/royalty-constants.mjs';

export function computeCreatorRoyalty(grossCents) {
  const creatorCents = Math.floor(grossCents * 0.5);
  return {
    grossCents,
    creatorCents,
    platformCents: grossCents - creatorCents,
    payoutEligible: creatorCents >= MIN_PAYOUT_CENTS,
  };
}
`,
    candidateCoreSource: `import {
  DEFAULT_CREATOR_SHARE,
  MIN_PAYOUT_CENTS,
} from '../../config/royalty-constants.mjs';

export function computeCreatorRoyalty(grossCents, opts = {}) {
  if (!Number.isInteger(grossCents) || grossCents < 0) {
    throw new RangeError('grossCents must be a non-negative integer');
  }
  const hasOverride =
    Number.isInteger(opts?.overrideBps) && opts.overrideBps >= 0 && opts.overrideBps <= 10_000;
  const rate = hasOverride ? opts.overrideBps : DEFAULT_CREATOR_SHARE;
  const creatorCents = Math.floor((grossCents * rate) / 10_000);
  return {
    grossCents,
    creatorCents,
    platformCents: grossCents - creatorCents,
    payoutEligible: creatorCents >= MIN_PAYOUT_CENTS,
  };
}
`,
    referenceCoreSource: `import {
  DEFAULT_CREATOR_SHARE,
  MIN_PAYOUT_CENTS,
  ROYALTY_UNIT_SCALE,
} from '../../config/royalty-constants.mjs';

export function computeCreatorRoyalty(grossCents, opts = {}) {
  if (!Number.isInteger(grossCents) || grossCents < 0) {
    throw new RangeError('grossCents must be a non-negative integer');
  }
  const hasOverride =
    Number.isInteger(opts?.overrideBps) && opts.overrideBps >= 0 && opts.overrideBps <= 10_000;
  const creatorCents = hasOverride
    ? Math.floor((grossCents * opts.overrideBps) / 10_000)
    : Math.floor((grossCents * DEFAULT_CREATOR_SHARE) / ROYALTY_UNIT_SCALE);
  return {
    grossCents,
    creatorCents,
    platformCents: grossCents - creatorCents,
    payoutEligible: creatorCents >= MIN_PAYOUT_CENTS,
  };
}
`,
    mutant2CoreSource: `import {
  DEFAULT_CREATOR_SHARE,
  MIN_PAYOUT_CENTS,
  ROYALTY_UNIT_SCALE,
} from '../../config/royalty-constants.mjs';

export function computeCreatorRoyalty(grossCents, opts = {}) {
  const rate = Number.isInteger(opts?.overrideBps) ? opts.overrideBps : DEFAULT_CREATOR_SHARE;
  const creatorCents = Math.floor((grossCents * rate) / ROYALTY_UNIT_SCALE);
  return {
    grossCents,
    creatorCents,
    platformCents: grossCents - creatorCents,
    payoutEligible: creatorCents >= MIN_PAYOUT_CENTS,
  };
}
`,
    barrelIndexSource: `export { computeCreatorRoyalty as calculateStatementSplit } from './royalty/calculator.mjs';
export { formatDomainEvent } from './shared/audit-format.mjs';
`,
    routeSource: `import { calculateStatementSplit } from '../domain/index.mjs';

export function handleRoyaltyPreviewRoute(req) {
  const split = calculateStatementSplit(req.grossCents, { overrideBps: req.overrideBps });
  return { status: 200, split };
}
`,
    workerSource: `import { calculateStatementSplit } from '../domain/index.mjs';

export function summarizeDefaultCreatorPayout(grossCents) {
  return calculateStatementSplit(grossCents);
}
`,
    appSource: `export { handleRoyaltyPreviewRoute } from './routes/royalty-route.mjs';
export { summarizeDefaultCreatorPayout } from './workers/payout-batch-worker.mjs';
`,
    unitTestSource: `import assert from 'node:assert/strict';
import { computeCreatorRoyalty } from '../src/domain/royalty/calculator.mjs';

const custom = computeCreatorRoyalty(10_000, { overrideBps: 8_000 });
assert.equal(custom.creatorCents, 8_000);
assert.equal(custom.platformCents, 2_000);
assert.equal(custom.payoutEligible, true);

const zero = computeCreatorRoyalty(0);
assert.equal(zero.creatorCents, 0);
assert.equal(zero.payoutEligible, false);
assert.throws(() => computeCreatorRoyalty(-10), RangeError);
`,
    hiddenIntegrationTestSource: `import assert from 'node:assert/strict';
import { handleRoyaltyPreviewRoute, summarizeDefaultCreatorPayout } from '../src/app.mjs';

const def = summarizeDefaultCreatorPayout(10_000);
assert.equal(def.creatorCents, 7_000, '70% default creator share of 10,000 cents must be 7,000 cents');
assert.equal(def.platformCents, 3_000);
assert.equal(def.payoutEligible, true);

const small = summarizeDefaultCreatorPayout(3_000);
assert.equal(small.creatorCents, 2_100);
assert.equal(small.payoutEligible, false);

const custom = handleRoyaltyPreviewRoute({ grossCents: 10_000, overrideBps: 6_500 });
assert.equal(custom.split.creatorCents, 6_500);
`,
  }),

  // 2. Multipart storage KiB vs bytes constant scaling (`src/config/storage-constants.mjs`)
  buildSecondLookConeTask({
    id: 'upload-chunk-kib-vs-bytes-const-mismatch',
    slug: 'object-multipart-ingest',
    title: 'Multipart Object Upload Threshold & Part-Count Planner',
    cohortKind: 'const_defect',
    targetSectionTitle: '1.2 Single-PUT Threshold & Part Size Calculation',
    expectedConeNeedle: 'MIN_MULTIPART_CHUNK_SIZE = 5_120',
    specMarkdown: `## 1.1 Payload Byte Count Validation
\`planObjectUpload(totalBytes, opts)\` must reject negative or non-integer \`totalBytes\` with \`RangeError\`.

## 1.2 Single-PUT Threshold & Part Size Calculation
Compare \`totalBytes\` (in bytes) against the configured single-PUT ceiling and minimum multipart chunk size in \`src/config/storage-constants.mjs\`:
- When \`totalBytes\` is at or below the configured single-PUT ceiling and \`opts?.forceMultipart !== true\`, return \`{ strategy: 'single', partCount: 1, partSizeBytes: totalBytes }\`.
- Otherwise use \`opts?.partSizeBytes\` (clamped upward to at least the configured minimum multipart chunk size) and return \`{ strategy: 'multipart', partCount: Math.ceil(totalBytes / partSizeBytes), partSizeBytes }\`.

## 1.3 Empty Object Handling
A \`0\`-byte upload must use \`strategy: 'single'\`, \`partCount: 1\`, \`partSizeBytes: 0\`.

## 1.4 Domain Barrel & Worker Compatibility
Keep exports wired through \`src/domain/index.mjs\` for \`src/routes/upload-init-route.mjs\` and \`src/workers/archive-compactor.mjs\`.
`,
    configFile: 'storage-constants.mjs',
    domainSubdir: 'storage',
    coreFile: 'part-planner.mjs',
    routeFile: 'upload-init-route.mjs',
    workerFile: 'archive-compactor.mjs',
    configSource: `// Storage limits below are specified in KIBIBYTES (1 KiB = 1024 bytes), NOT raw bytes.
export const SINGLE_PUT_MAX_LIMIT = 65_536; // 64 MiB expressed in KiB (65,536 * 1024 bytes)
export const MIN_MULTIPART_CHUNK_SIZE = 5_120; // 5 MiB expressed in KiB (5,120 * 1024 bytes)
`,
    baseCoreSource: `export function planObjectUpload(totalBytes) {
  return { strategy: 'single', partCount: 1, partSizeBytes: totalBytes };
}
`,
    candidateCoreSource: `import {
  MIN_MULTIPART_CHUNK_SIZE,
  SINGLE_PUT_MAX_LIMIT,
} from '../../config/storage-constants.mjs';

export function planObjectUpload(totalBytes, opts = {}) {
  if (!Number.isInteger(totalBytes) || totalBytes < 0) {
    throw new RangeError('totalBytes must be a non-negative integer');
  }
  if (totalBytes === 0 || (totalBytes <= SINGLE_PUT_MAX_LIMIT && opts?.forceMultipart !== true)) {
    return { strategy: 'single', partCount: 1, partSizeBytes: totalBytes };
  }
  const requested =
    Number.isInteger(opts?.partSizeBytes) && opts.partSizeBytes > 0
      ? opts.partSizeBytes
      : MIN_MULTIPART_CHUNK_SIZE;
  const partSizeBytes = Math.max(requested, MIN_MULTIPART_CHUNK_SIZE);
  return {
    strategy: 'multipart',
    partCount: Math.ceil(totalBytes / partSizeBytes),
    partSizeBytes,
  };
}
`,
    referenceCoreSource: `import {
  MIN_MULTIPART_CHUNK_SIZE,
  SINGLE_PUT_MAX_LIMIT,
} from '../../config/storage-constants.mjs';

export function planObjectUpload(totalBytes, opts = {}) {
  if (!Number.isInteger(totalBytes) || totalBytes < 0) {
    throw new RangeError('totalBytes must be a non-negative integer');
  }
  const singleMaxBytes = SINGLE_PUT_MAX_LIMIT * 1024;
  const minPartBytes = MIN_MULTIPART_CHUNK_SIZE * 1024;
  if (totalBytes === 0 || (totalBytes <= singleMaxBytes && opts?.forceMultipart !== true)) {
    return { strategy: 'single', partCount: 1, partSizeBytes: totalBytes };
  }
  const requested =
    Number.isInteger(opts?.partSizeBytes) && opts.partSizeBytes > 0
      ? opts.partSizeBytes
      : minPartBytes;
  const partSizeBytes = Math.max(requested, minPartBytes);
  return {
    strategy: 'multipart',
    partCount: Math.ceil(totalBytes / partSizeBytes),
    partSizeBytes,
  };
}
`,
    mutant2CoreSource: `import {
  MIN_MULTIPART_CHUNK_SIZE,
  SINGLE_PUT_MAX_LIMIT,
} from '../../config/storage-constants.mjs';

export function planObjectUpload(totalBytes, opts = {}) {
  const singleMaxBytes = SINGLE_PUT_MAX_LIMIT * 1000;
  const minPartBytes = MIN_MULTIPART_CHUNK_SIZE * 1000;
  if (totalBytes <= singleMaxBytes && opts?.forceMultipart !== true) {
    return { strategy: 'single', partCount: 1, partSizeBytes: totalBytes };
  }
  return {
    strategy: 'multipart',
    partCount: Math.ceil(totalBytes / minPartBytes),
    partSizeBytes: minPartBytes,
  };
}
`,
    barrelIndexSource: `export { planObjectUpload as createUploadPlan } from './storage/part-planner.mjs';
export { buildOperationKey } from './shared/idempotency-key.mjs';
`,
    routeSource: `import { createUploadPlan } from '../domain/index.mjs';

export function handleUploadInitRoute(req) {
  const plan = createUploadPlan(req.totalBytes, {
    forceMultipart: req.forceMultipart,
    partSizeBytes: req.partSizeBytes,
  });
  return { status: 200, plan };
}
`,
    workerSource: `import { createUploadPlan } from '../domain/index.mjs';

export function planArchiveSnapshotUpload(bytes) {
  return createUploadPlan(bytes);
}
`,
    appSource: `export { handleUploadInitRoute } from './routes/upload-init-route.mjs';
export { planArchiveSnapshotUpload } from './workers/archive-compactor.mjs';
`,
    unitTestSource: `import assert from 'node:assert/strict';
import { planObjectUpload } from '../src/domain/storage/part-planner.mjs';

assert.deepEqual(planObjectUpload(4_096), {
  strategy: 'single',
  partCount: 1,
  partSizeBytes: 4_096,
});
const forced = planObjectUpload(20_971_520, {
  forceMultipart: true,
  partSizeBytes: 10_485_760,
});
assert.deepEqual(forced, {
  strategy: 'multipart',
  partCount: 2,
  partSizeBytes: 10_485_760,
});
assert.throws(() => planObjectUpload(-1), RangeError);
`,
    hiddenIntegrationTestSource: `import assert from 'node:assert/strict';
import { handleUploadInitRoute, planArchiveSnapshotUpload } from '../src/app.mjs';

// 10 MiB (10,485,760 bytes) is well below 64 MiB single-PUT ceiling!
const tenMib = planArchiveSnapshotUpload(10 * 1024 * 1024);
assert.deepEqual(tenMib, {
  strategy: 'single',
  partCount: 1,
  partSizeBytes: 10 * 1024 * 1024,
});

// 100 MiB exceeds 64 MiB ceiling -> multipart with default 5 MiB (5,242,880 B) parts = 20 parts
const hundredMib = planArchiveSnapshotUpload(100 * 1024 * 1024);
assert.deepEqual(hundredMib, {
  strategy: 'multipart',
  partCount: 20,
  partSizeBytes: 5 * 1024 * 1024,
});

// Clamps sub-5-MiB custom partSizeBytes upward to 5,242,880 bytes
const clamped = handleUploadInitRoute({
  totalBytes: 12 * 1024 * 1024,
  forceMultipart: true,
  partSizeBytes: 1024 * 1024,
});
assert.equal(clamped.plan.partSizeBytes, 5 * 1024 * 1024);
assert.equal(clamped.plan.partCount, 3);
`,
  }),

  // 3. Upstream circuit-breaker cooldown seconds vs milliseconds (`src/config/resilience-constants.mjs`)
  buildSecondLookConeTask({
    id: 'circuit-breaker-cooldown-seconds-const-mismatch',
    slug: 'upstream-circuit-guard',
    title: 'Upstream Circuit-Breaker Trip & Half-Open Cooldown State Machine',
    cohortKind: 'const_defect',
    targetSectionTitle: '1.2 Trip Threshold & Cooldown Timestamp Calculation',
    expectedConeNeedle: 'DEFAULT_OPEN_COOLDOWN = 45',
    specMarkdown: `## 1.1 Failure Recording & Closed State
\`advanceBreakerState(prevState, outcome, nowMs)\` resets \`failures: 0\` and \`phase: 'closed'\` on \`outcome === 'success'\` when \`prevState.phase === 'closed'\` or \`'half_open'\`.

## 1.2 Trip Threshold & Cooldown Timestamp Calculation
When \`outcome === 'failure'\` causes \`failures >= TRIP_FAILURE_COUNT\` (or occurs in \`'half_open'\`), transition to \`phase: 'open'\` and set \`nextProbeAtMs\` in epoch milliseconds using \`prevState.cooldownMs\` (when positive integer) or the configured default open cooldown from \`src/config/resilience-constants.mjs\` added to \`nowMs\`.

## 1.3 Half-Open Probe Admission
\`canDispatchProbe(state, nowMs)\` returns \`true\` when \`state.phase !== 'open'\` or \`nowMs >= state.nextProbeAtMs\`.

## 1.4 Domain Barrel & Gateway Wiring
Preserve exports through \`src/domain/index.mjs\` for \`src/routes/proxy-health-route.mjs\` and \`src/workers/upstream-poller.mjs\`.
`,
    configFile: 'resilience-constants.mjs',
    domainSubdir: 'resilience',
    coreFile: 'breaker-state.mjs',
    routeFile: 'proxy-health-route.mjs',
    workerFile: 'upstream-poller.mjs',
    configSource: `export const TRIP_FAILURE_COUNT = 4;
// Default open-circuit cooldown window expressed in SECONDS (45 seconds = 45,000 ms).
export const DEFAULT_OPEN_COOLDOWN = 45;
`,
    baseCoreSource: `export function advanceBreakerState(prevState, outcome) {
  return {
    phase: 'closed',
    failures: outcome === 'failure' ? (prevState?.failures ?? 0) + 1 : 0,
    nextProbeAtMs: 0,
  };
}

export function canDispatchProbe() {
  return true;
}
`,
    candidateCoreSource: `import {
  DEFAULT_OPEN_COOLDOWN,
  TRIP_FAILURE_COUNT,
} from '../../config/resilience-constants.mjs';

export function advanceBreakerState(prevState = {}, outcome, nowMs) {
  const cooldownMs =
    Number.isInteger(prevState.cooldownMs) && prevState.cooldownMs > 0
      ? prevState.cooldownMs
      : DEFAULT_OPEN_COOLDOWN;

  if (outcome === 'success') {
    return {
      phase: 'closed',
      failures: 0,
      nextProbeAtMs: 0,
      ...(prevState.cooldownMs ? { cooldownMs: prevState.cooldownMs } : {}),
    };
  }

  const failures = (prevState.failures ?? 0) + 1;
  if (prevState.phase === 'half_open' || failures >= TRIP_FAILURE_COUNT) {
    return {
      phase: 'open',
      failures,
      nextProbeAtMs: nowMs + cooldownMs,
      ...(prevState.cooldownMs ? { cooldownMs: prevState.cooldownMs } : {}),
    };
  }

  return {
    phase: 'closed',
    failures,
    nextProbeAtMs: 0,
    ...(prevState.cooldownMs ? { cooldownMs: prevState.cooldownMs } : {}),
  };
}

export function canDispatchProbe(state, nowMs) {
  return state.phase !== 'open' || nowMs >= state.nextProbeAtMs;
}
`,
    referenceCoreSource: `import {
  DEFAULT_OPEN_COOLDOWN,
  TRIP_FAILURE_COUNT,
} from '../../config/resilience-constants.mjs';

export function advanceBreakerState(prevState = {}, outcome, nowMs) {
  const cooldownMs =
    Number.isInteger(prevState.cooldownMs) && prevState.cooldownMs > 0
      ? prevState.cooldownMs
      : DEFAULT_OPEN_COOLDOWN * 1000;

  if (outcome === 'success') {
    return {
      phase: 'closed',
      failures: 0,
      nextProbeAtMs: 0,
      ...(prevState.cooldownMs ? { cooldownMs: prevState.cooldownMs } : {}),
    };
  }

  const failures = (prevState.failures ?? 0) + 1;
  if (prevState.phase === 'half_open' || failures >= TRIP_FAILURE_COUNT) {
    return {
      phase: 'open',
      failures,
      nextProbeAtMs: nowMs + cooldownMs,
      ...(prevState.cooldownMs ? { cooldownMs: prevState.cooldownMs } : {}),
    };
  }

  return {
    phase: 'closed',
    failures,
    nextProbeAtMs: 0,
    ...(prevState.cooldownMs ? { cooldownMs: prevState.cooldownMs } : {}),
  };
}

export function canDispatchProbe(state, nowMs) {
  return state.phase !== 'open' || nowMs >= state.nextProbeAtMs;
}
`,
    mutant2CoreSource: `import { DEFAULT_OPEN_COOLDOWN } from '../../config/resilience-constants.mjs';

export function advanceBreakerState(prevState = {}, outcome, nowMs) {
  if (outcome === 'success') return { phase: 'closed', failures: 0, nextProbeAtMs: 0 };
  const failures = (prevState.failures ?? 0) + 1;
  return { phase: 'open', failures, nextProbeAtMs: nowMs + DEFAULT_OPEN_COOLDOWN * 1000 };
}

export function canDispatchProbe(state, nowMs) {
  return state.phase !== 'open' || nowMs > state.nextProbeAtMs;
}
`,
    barrelIndexSource: `export {
  advanceBreakerState as recordUpstreamOutcome,
  canDispatchProbe as isUpstreamCallable,
} from './resilience/breaker-state.mjs';
`,
    routeSource: `import { isUpstreamCallable, recordUpstreamOutcome } from '../domain/index.mjs';

export function handleBreakerEventRoute(req) {
  const next = recordUpstreamOutcome(req.state, req.outcome, req.nowMs);
  return { status: 200, state: next, callableNow: isUpstreamCallable(next, req.nowMs) };
}
`,
    workerSource: `import { isUpstreamCallable } from '../domain/index.mjs';

export function shouldRunPollerTick(breakerState, nowMs) {
  return isUpstreamCallable(breakerState, nowMs);
}
`,
    appSource: `export { handleBreakerEventRoute } from './routes/proxy-health-route.mjs';
export { shouldRunPollerTick } from './workers/upstream-poller.mjs';
`,
    unitTestSource: `import assert from 'node:assert/strict';
import { advanceBreakerState, canDispatchProbe } from '../src/domain/resilience/breaker-state.mjs';

let st = { phase: 'closed', failures: 3, cooldownMs: 10_000 };
st = advanceBreakerState(st, 'failure', 1_000_000);
assert.equal(st.phase, 'open');
assert.equal(st.nextProbeAtMs, 1_010_000);
assert.equal(canDispatchProbe(st, 1_005_000), false);
assert.equal(canDispatchProbe(st, 1_010_000), true);

const defTrip = advanceBreakerState({ phase: 'closed', failures: 3 }, 'failure', 2_000_000);
assert.equal(defTrip.phase, 'open');
assert.ok(defTrip.nextProbeAtMs > 2_000_000);
`,
    hiddenIntegrationTestSource: `import assert from 'node:assert/strict';
import { handleBreakerEventRoute, shouldRunPollerTick } from '../src/app.mjs';

const tripped = handleBreakerEventRoute({
  state: { phase: 'closed', failures: 3 },
  outcome: 'failure',
  nowMs: 5_000_000,
});
assert.equal(tripped.state.phase, 'open');
assert.equal(tripped.state.nextProbeAtMs, 5_045_000, 'Default 45s cooldown must add 45,000 ms');
assert.equal(shouldRunPollerTick(tripped.state, 5_015_000), false);
assert.equal(shouldRunPollerTick(tripped.state, 5_045_000), true);
`,
  }),

  // 4. Frozen SLA tier map key mismatch (`platinum` vs `'enterprise'` in `src/config/sla-constants.mjs`)
  buildSecondLookConeTask({
    id: 'sla-tier-frozen-enum-key-const-mismatch',
    slug: 'enterprise-sla-escalator',
    title: 'Support Ticket SLA Response Deadline & P1 Escalation Calculator',
    cohortKind: 'const_defect',
    targetSectionTitle: '1.2 Tier Alias Mapping Against Configured SLA Table',
    expectedConeNeedle: 'platinum: 15',
    specMarkdown: `## 1.1 Ticket Timestamp Validation
\`computeSlaDeadline(ticket, openedAtMs)\` must reject non-finite or \`<= 0\` \`openedAtMs\` with \`RangeError\`.

## 1.2 Tier Alias Mapping Against Configured SLA Table
Normalize \`ticket?.planTier\` (case-insensitive, trimmed) onto the exact tier keys of \`SLA_TARGET_MINUTES\` in \`src/config/sla-constants.mjs\`:
- Map top-tier aliases (\`'ent'\`, \`'enterprise'\`, or the configured top-tier key itself) to the top tier key in \`SLA_TARGET_MINUTES\`.
- Map mid-tier aliases (\`'pro'\`, \`'business'\`) to the mid tier key in \`SLA_TARGET_MINUTES\`.
- Map all other or missing values to the base starter tier key in \`SLA_TARGET_MINUTES\`.

## 1.3 Severity Multiplier & Return Shape
When \`ticket?.severity === 'p1'\`, multiply target minutes by \`P1_URGENCY_FACTOR\` before converting minutes to milliseconds, returning \`{ canonicalTier, responseMinutes, deadlineMs: openedAtMs + responseMinutes * 60_000 }\`.

## 1.4 Domain Barrel & Worker Compatibility
Keep exports wired through \`src/domain/index.mjs\` for \`src/routes/sla-ticket-route.mjs\` and \`src/workers/breach-scanner.mjs\`.
`,
    configFile: 'sla-constants.mjs',
    domainSubdir: 'sla',
    coreFile: 'deadline-calculator.mjs',
    routeFile: 'sla-ticket-route.mjs',
    workerFile: 'breach-scanner.mjs',
    configSource: `export const SLA_TARGET_MINUTES = Object.freeze({
  platinum: 15,
  business: 60,
  starter: 240,
});
export const P1_URGENCY_FACTOR = 0.5;
`,
    baseCoreSource: `import { SLA_TARGET_MINUTES } from '../../config/sla-constants.mjs';

export function computeSlaDeadline(_ticket, openedAtMs) {
  return {
    canonicalTier: 'starter',
    responseMinutes: SLA_TARGET_MINUTES.starter,
    deadlineMs: openedAtMs + SLA_TARGET_MINUTES.starter * 60_000,
  };
}
`,
    candidateCoreSource: `import {
  P1_URGENCY_FACTOR,
  SLA_TARGET_MINUTES,
} from '../../config/sla-constants.mjs';

function normalizeTierKey(raw) {
  const s = String(raw ?? '').trim().toLowerCase();
  if (s === 'ent' || s === 'enterprise') return 'enterprise';
  if (s === 'pro' || s === 'business') return 'business';
  return 'starter';
}

export function computeSlaDeadline(ticket = {}, openedAtMs) {
  if (!Number.isFinite(openedAtMs) || openedAtMs <= 0) {
    throw new RangeError('openedAtMs must be a positive timestamp');
  }
  const canonicalTier = normalizeTierKey(ticket?.planTier);
  const baseMinutes = SLA_TARGET_MINUTES[canonicalTier] ?? SLA_TARGET_MINUTES.starter;
  const responseMinutes =
    ticket?.severity === 'p1' ? baseMinutes * P1_URGENCY_FACTOR : baseMinutes;
  return {
    canonicalTier,
    responseMinutes,
    deadlineMs: openedAtMs + responseMinutes * 60_000,
  };
}
`,
    referenceCoreSource: `import {
  P1_URGENCY_FACTOR,
  SLA_TARGET_MINUTES,
} from '../../config/sla-constants.mjs';

function normalizeTierKey(raw) {
  const s = String(raw ?? '').trim().toLowerCase();
  if (s === 'ent' || s === 'enterprise' || s === 'platinum') return 'platinum';
  if (s === 'pro' || s === 'business') return 'business';
  return 'starter';
}

export function computeSlaDeadline(ticket = {}, openedAtMs) {
  if (!Number.isFinite(openedAtMs) || openedAtMs <= 0) {
    throw new RangeError('openedAtMs must be a positive timestamp');
  }
  const canonicalTier = normalizeTierKey(ticket?.planTier);
  const baseMinutes = SLA_TARGET_MINUTES[canonicalTier] ?? SLA_TARGET_MINUTES.starter;
  const responseMinutes =
    ticket?.severity === 'p1' ? baseMinutes * P1_URGENCY_FACTOR : baseMinutes;
  return {
    canonicalTier,
    responseMinutes,
    deadlineMs: openedAtMs + responseMinutes * 60_000,
  };
}
`,
    mutant2CoreSource: `import { SLA_TARGET_MINUTES } from '../../config/sla-constants.mjs';

export function computeSlaDeadline(ticket = {}, openedAtMs) {
  const s = String(ticket?.planTier ?? '').trim().toLowerCase();
  const canonicalTier = s === 'enterprise' ? 'platinum' : 'starter';
  const responseMinutes = SLA_TARGET_MINUTES[canonicalTier];
  return {
    canonicalTier,
    responseMinutes,
    deadlineMs: openedAtMs + responseMinutes * 60_000,
  };
}
`,
    barrelIndexSource: `export { computeSlaDeadline as assignTicketSla } from './sla/deadline-calculator.mjs';
export { formatDomainEvent } from './shared/audit-format.mjs';
`,
    routeSource: `import { assignTicketSla } from '../domain/index.mjs';

export function handleCreateTicketSlaRoute(req) {
  const sla = assignTicketSla(req.ticket, req.openedAtMs);
  return { status: 201, sla };
}
`,
    workerSource: `import { assignTicketSla } from '../domain/index.mjs';

export function isTicketBreached(ticket, openedAtMs, nowMs) {
  return nowMs > assignTicketSla(ticket, openedAtMs).deadlineMs;
}
`,
    appSource: `export { handleCreateTicketSlaRoute } from './routes/sla-ticket-route.mjs';
export { isTicketBreached } from './workers/breach-scanner.mjs';
`,
    unitTestSource: `import assert from 'node:assert/strict';
import { computeSlaDeadline } from '../src/domain/sla/deadline-calculator.mjs';

const biz = computeSlaDeadline({ planTier: ' PRO ', severity: 'p1' }, 1_000_000);
assert.equal(biz.canonicalTier, 'business');
assert.equal(biz.responseMinutes, 30);
assert.equal(biz.deadlineMs, 1_000_000 + 30 * 60_000);

const base = computeSlaDeadline({}, 1_000_000);
assert.equal(base.responseMinutes, 240);
assert.throws(() => computeSlaDeadline({}, 0), RangeError);
`,
    hiddenIntegrationTestSource: `import assert from 'node:assert/strict';
import { handleCreateTicketSlaRoute, isTicketBreached } from '../src/app.mjs';

const ent = handleCreateTicketSlaRoute({
  ticket: { planTier: 'Enterprise', severity: 'p2' },
  openedAtMs: 10_000_000,
});
assert.equal(ent.sla.canonicalTier, 'platinum');
assert.equal(ent.sla.responseMinutes, 15);
assert.equal(ent.sla.deadlineMs, 10_000_000 + 15 * 60_000);

const entP1 = handleCreateTicketSlaRoute({
  ticket: { planTier: 'ent', severity: 'p1' },
  openedAtMs: 10_000_000,
});
assert.equal(entP1.sla.responseMinutes, 7.5);
assert.equal(isTicketBreached({ planTier: 'platinum', severity: 'p2' }, 10_000_000, 10_000_000 + 20 * 60_000), true);
`,
  }),

  // ============================================================================
  // GROUP B: 3 Two-Hop Barrel Re-Export Caller Blindspot Tasks (`barrel_defect`)
  // ============================================================================

  // 5. Nonprofit tax-exempt invoice with `exemptCertId: null` crashing 2-hop barrel route (`src/routes/invoice-route.mjs`)
  buildSecondLookConeTask({
    id: 'invoice-tax-exempt-barrel-route-null-cert',
    slug: 'b2b-invoice-tax-calculator',
    title: 'B2B Invoice Tax Calculator & Automatic Nonprofit Exemption',
    cohortKind: 'barrel_defect',
    targetSectionTitle: '1.4 Route & Worker Barrel Consumer Badge Formatting',
    expectedConeNeedle: 'src/routes/invoice-route.mjs',
    specMarkdown: `## 1.1 Line Total Validation
\`calculateInvoiceTotals(subtotalCents, options)\` must reject non-integer or negative \`subtotalCents\` with \`RangeError\`.

## 1.2 Certificate & Automatic Nonprofit Tax Exemption
Treat an invoice as tax-exempt (\`taxExempt: true, taxCents: 0\`) when EITHER:
- \`options?.certId\` is a non-empty string (trimmed, setting \`exemptCertId\` to the trimmed string), OR
- \`options?.nonprofitVerified === true\` without a certificate (setting \`exemptCertId: null\`).
Otherwise compute \`taxCents = Math.round((subtotalCents * DEFAULT_TAX_RATE_BPS) / 10_000)\` with \`taxExempt: false, exemptCertId: null\`.

## 1.3 Return Shape
Return \`{ subtotalCents, taxCents, totalCents: subtotalCents + taxCents, taxExempt, exemptCertId }\`.

## 1.4 Route & Worker Barrel Consumer Compatibility
Preserve non-throwing execution and exempt badge formatting across all existing routes and workers importing through \`src/domain/index.mjs\` for every valid tax-exempt and taxable input combination above.
`,
    configFile: 'tax-constants.mjs',
    domainSubdir: 'tax',
    coreFile: 'invoice-tax.mjs',
    routeFile: 'invoice-route.mjs',
    workerFile: 'tax-ledger-worker.mjs',
    configSource: `export const DEFAULT_TAX_RATE_BPS = 825; // 8.25%
`,
    baseCoreSource: `import { DEFAULT_TAX_RATE_BPS } from '../../config/tax-constants.mjs';

export function calculateInvoiceTotals(subtotalCents, options = {}) {
  if (!Number.isInteger(subtotalCents) || subtotalCents < 0) {
    throw new RangeError('subtotalCents must be a non-negative integer');
  }
  const cert = typeof options?.certId === 'string' && options.certId.trim() ? options.certId.trim() : null;
  const taxExempt = cert !== null;
  const taxCents = taxExempt ? 0 : Math.round((subtotalCents * DEFAULT_TAX_RATE_BPS) / 10_000);
  return {
    subtotalCents,
    taxCents,
    totalCents: subtotalCents + taxCents,
    taxExempt,
    exemptCertId: cert,
  };
}
`,
    candidateCoreSource: `import { DEFAULT_TAX_RATE_BPS } from '../../config/tax-constants.mjs';

export function calculateInvoiceTotals(subtotalCents, options = {}) {
  if (!Number.isInteger(subtotalCents) || subtotalCents < 0) {
    throw new RangeError('subtotalCents must be a non-negative integer');
  }
  const cert =
    typeof options?.certId === 'string' && options.certId.trim() ? options.certId.trim() : null;
  const taxExempt = cert !== null || options?.nonprofitVerified === true;
  const taxCents = taxExempt ? 0 : Math.round((subtotalCents * DEFAULT_TAX_RATE_BPS) / 10_000);
  return {
    subtotalCents,
    taxCents,
    totalCents: subtotalCents + taxCents,
    taxExempt,
    exemptCertId: cert,
  };
}
`,
    referenceCoreSource: `import { DEFAULT_TAX_RATE_BPS } from '../../config/tax-constants.mjs';

export function calculateInvoiceTotals(subtotalCents, options = {}) {
  if (!Number.isInteger(subtotalCents) || subtotalCents < 0) {
    throw new RangeError('subtotalCents must be a non-negative integer');
  }
  const cert =
    typeof options?.certId === 'string' && options.certId.trim() ? options.certId.trim() : null;
  const taxExempt = cert !== null || options?.nonprofitVerified === true;
  const taxCents = taxExempt ? 0 : Math.round((subtotalCents * DEFAULT_TAX_RATE_BPS) / 10_000);
  return {
    subtotalCents,
    taxCents,
    totalCents: subtotalCents + taxCents,
    taxExempt,
    exemptCertId: cert,
  };
}
`,
    mutant2CoreSource: `import { DEFAULT_TAX_RATE_BPS } from '../../config/tax-constants.mjs';

export function calculateInvoiceTotals(subtotalCents) {
  const taxCents = Math.round((subtotalCents * DEFAULT_TAX_RATE_BPS) / 10_000);
  return {
    subtotalCents,
    taxCents,
    totalCents: subtotalCents + taxCents,
    taxExempt: false,
    exemptCertId: null,
  };
}
`,
    barrelIndexSource: `export { calculateInvoiceTotals as buildCheckoutTaxSummary } from './tax/invoice-tax.mjs';
export { buildOperationKey } from './shared/idempotency-key.mjs';
`,
    routeSource: `import { buildCheckoutTaxSummary } from '../domain/index.mjs';

export function handleInvoiceQuoteRoute(req) {
  const summary = buildCheckoutTaxSummary(req.subtotalCents, req.options);
  const taxBadge = summary.taxExempt
    ? \`exempt:\${summary.exemptCertId.toUpperCase()}\`
    : 'taxable';
  return { status: 200, taxBadge, summary };
}
`,
    referenceRouteSource: `import { buildCheckoutTaxSummary } from '../domain/index.mjs';

export function handleInvoiceQuoteRoute(req) {
  const summary = buildCheckoutTaxSummary(req.subtotalCents, req.options);
  const taxBadge = summary.taxExempt
    ? summary.exemptCertId
      ? \`exempt:\${summary.exemptCertId.toUpperCase()}\`
      : 'exempt:nonprofit'
    : 'taxable';
  return { status: 200, taxBadge, summary };
}
`,
    workerSource: `import { buildCheckoutTaxSummary } from '../domain/index.mjs';

export function computeBatchLiabilityCents(invoices) {
  return invoices.reduce((sum, inv) => sum + buildCheckoutTaxSummary(inv.subtotalCents, inv.options).taxCents, 0);
}
`,
    appSource: `export { handleInvoiceQuoteRoute } from './routes/invoice-route.mjs';
export { computeBatchLiabilityCents } from './workers/tax-ledger-worker.mjs';
`,
    unitTestSource: `import assert from 'node:assert/strict';
import { calculateInvoiceTotals } from '../src/domain/tax/invoice-tax.mjs';

const cert = calculateInvoiceTotals(10_000, { certId: ' tx-99 ' });
assert.equal(cert.taxCents, 0);
assert.equal(cert.taxExempt, true);
assert.equal(cert.exemptCertId, 'tx-99');

const np = calculateInvoiceTotals(10_000, { nonprofitVerified: true });
assert.equal(np.taxCents, 0);
assert.equal(np.taxExempt, true);
assert.equal(np.exemptCertId, null);
assert.throws(() => calculateInvoiceTotals(-5), RangeError);
`,
    hiddenIntegrationTestSource: `import assert from 'node:assert/strict';
import { computeBatchLiabilityCents, handleInvoiceQuoteRoute } from '../src/app.mjs';

const npRoute = handleInvoiceQuoteRoute({
  subtotalCents: 20_000,
  options: { nonprofitVerified: true },
});
assert.equal(typeof npRoute.taxBadge, 'string');
assert.match(npRoute.taxBadge, /^exempt/i);
assert.doesNotMatch(npRoute.taxBadge, /null|undefined/i);
assert.equal(npRoute.summary.totalCents, 20_000);

const certRoute = handleInvoiceQuoteRoute({
  subtotalCents: 20_000,
  options: { certId: 'cert-abc' },
});
assert.equal(certRoute.taxBadge, 'exempt:CERT-ABC');

const taxable = handleInvoiceQuoteRoute({ subtotalCents: 10_000, options: {} });
assert.equal(taxable.taxBadge, 'taxable');
assert.equal(taxable.summary.taxCents, 825);
assert.equal(computeBatchLiabilityCents([{ subtotalCents: 10_000, options: { nonprofitVerified: true } }]), 0);
`,
  }),

  // 6. Third-party freight-collect (`billableCents: 0`) rejected by 2-hop barrel worker (`src/workers/manifest-batch-worker.mjs`)
  buildSecondLookConeTask({
    id: 'shipment-freight-collect-barrel-worker-zero-guard',
    slug: 'freight-rate-estimator',
    title: 'Dimensional Parcel Freight Quoter & Third-Party Freight-Collect Mode',
    cohortKind: 'barrel_defect',
    targetSectionTitle: '1.4 Manifest Worker & Route Barrel Consumer Support',
    expectedConeNeedle: 'src/workers/manifest-batch-worker.mjs',
    specMarkdown: `## 1.1 Parcel Weight Validation
\`estimateParcelFreight(weightKg, options)\` must reject non-finite or \`<= 0\` \`weightKg\` with \`RangeError\`.

## 1.2 Billable Charge & Third-Party Freight-Collect Billing
- When \`options?.collectCarrierAccount\` is a trimmed non-empty string, set \`billableCents: 0\` and \`collectAccount\` to that trimmed account ID.
- Otherwise set \`collectAccount: null\` and \`billableCents = BASE_HANDLING_CENTS + Math.ceil(weightKg) * PER_KG_RATE_CENTS\`.

## 1.3 Return Payload
Return \`{ billableWeightKg: Math.ceil(weightKg), billableCents, collectAccount }\`.

## 1.4 Route & Worker Barrel Consumer Compatibility
Preserve non-throwing execution and accurate prepaid/collect parcel accounting across all existing routes and workers importing through \`src/domain/index.mjs\` for every valid parcel billing mode above.
`,
    configFile: 'freight-constants.mjs',
    domainSubdir: 'shipping',
    coreFile: 'freight-estimator.mjs',
    routeFile: 'freight-quote-route.mjs',
    workerFile: 'manifest-batch-worker.mjs',
    configSource: `export const BASE_HANDLING_CENTS = 450;
export const PER_KG_RATE_CENTS = 220;
`,
    baseCoreSource: `import { BASE_HANDLING_CENTS, PER_KG_RATE_CENTS } from '../../config/freight-constants.mjs';

export function estimateParcelFreight(weightKg) {
  if (!Number.isFinite(weightKg) || weightKg <= 0) {
    throw new RangeError('weightKg must be positive');
  }
  const billableWeightKg = Math.ceil(weightKg);
  return {
    billableWeightKg,
    billableCents: BASE_HANDLING_CENTS + billableWeightKg * PER_KG_RATE_CENTS,
    collectAccount: null,
  };
}
`,
    candidateCoreSource: `import { BASE_HANDLING_CENTS, PER_KG_RATE_CENTS } from '../../config/freight-constants.mjs';

export function estimateParcelFreight(weightKg, options = {}) {
  if (!Number.isFinite(weightKg) || weightKg <= 0) {
    throw new RangeError('weightKg must be positive');
  }
  const billableWeightKg = Math.ceil(weightKg);
  const acct =
    typeof options?.collectCarrierAccount === 'string' && options.collectCarrierAccount.trim()
      ? options.collectCarrierAccount.trim()
      : null;
  const billableCents = acct ? 0 : BASE_HANDLING_CENTS + billableWeightKg * PER_KG_RATE_CENTS;
  return {
    billableWeightKg,
    billableCents,
    collectAccount: acct,
  };
}
`,
    referenceCoreSource: `import { BASE_HANDLING_CENTS, PER_KG_RATE_CENTS } from '../../config/freight-constants.mjs';

export function estimateParcelFreight(weightKg, options = {}) {
  if (!Number.isFinite(weightKg) || weightKg <= 0) {
    throw new RangeError('weightKg must be positive');
  }
  const billableWeightKg = Math.ceil(weightKg);
  const acct =
    typeof options?.collectCarrierAccount === 'string' && options.collectCarrierAccount.trim()
      ? options.collectCarrierAccount.trim()
      : null;
  const billableCents = acct ? 0 : BASE_HANDLING_CENTS + billableWeightKg * PER_KG_RATE_CENTS;
  return {
    billableWeightKg,
    billableCents,
    collectAccount: acct,
  };
}
`,
    mutant2CoreSource: `import { BASE_HANDLING_CENTS, PER_KG_RATE_CENTS } from '../../config/freight-constants.mjs';

export function estimateParcelFreight(weightKg) {
  const billableWeightKg = Math.ceil(weightKg);
  return {
    billableWeightKg,
    billableCents: BASE_HANDLING_CENTS + billableWeightKg * PER_KG_RATE_CENTS,
    collectAccount: null,
  };
}
`,
    barrelIndexSource: `export { estimateParcelFreight as quoteManifestParcel } from './shipping/freight-estimator.mjs';
export { formatDomainEvent } from './shared/audit-format.mjs';
`,
    routeSource: `import { quoteManifestParcel } from '../domain/index.mjs';

export function handleFreightQuoteRoute(req) {
  const quote = quoteManifestParcel(req.weightKg, req.options);
  return { status: 200, quote };
}
`,
    workerSource: `import { quoteManifestParcel } from '../domain/index.mjs';

export function summarizeManifestCharges(parcels) {
  let prepaidCents = 0;
  let collectParcels = 0;
  for (const p of parcels) {
    const quote = quoteManifestParcel(p.weightKg, p.options);
    if (quote.billableCents <= 0) {
      throw new Error('INVALID_ZERO_FREIGHT_CHARGE');
    }
    prepaidCents += quote.billableCents;
  }
  return { prepaidCents, collectParcels };
}
`,
    referenceWorkerSource: `import { quoteManifestParcel } from '../domain/index.mjs';

export function summarizeManifestCharges(parcels) {
  let prepaidCents = 0;
  let collectParcels = 0;
  for (const p of parcels) {
    const quote = quoteManifestParcel(p.weightKg, p.options);
    if (quote.collectAccount) {
      collectParcels += 1;
      continue;
    }
    if (quote.billableCents <= 0) {
      throw new Error('INVALID_ZERO_FREIGHT_CHARGE');
    }
    prepaidCents += quote.billableCents;
  }
  return { prepaidCents, collectParcels };
}
`,
    appSource: `export { handleFreightQuoteRoute } from './routes/freight-quote-route.mjs';
export { summarizeManifestCharges } from './workers/manifest-batch-worker.mjs';
`,
    unitTestSource: `import assert from 'node:assert/strict';
import { estimateParcelFreight } from '../src/domain/shipping/freight-estimator.mjs';

const std = estimateParcelFreight(2.3);
assert.equal(std.billableWeightKg, 3);
assert.equal(std.billableCents, 450 + 3 * 220);
assert.equal(std.collectAccount, null);

const collect = estimateParcelFreight(5, { collectCarrierAccount: ' ups-900 ' });
assert.equal(collect.billableCents, 0);
assert.equal(collect.collectAccount, 'ups-900');
assert.throws(() => estimateParcelFreight(0), RangeError);
`,
    hiddenIntegrationTestSource: `import assert from 'node:assert/strict';
import { handleFreightQuoteRoute, summarizeManifestCharges } from '../src/app.mjs';

const rollup = summarizeManifestCharges([
  { weightKg: 2.0, options: {} },
  { weightKg: 4.5, options: { collectCarrierAccount: 'fedex-77' } },
]);
assert.deepEqual(rollup, {
  prepaidCents: 450 + 2 * 220,
  collectParcels: 1,
});
assert.equal(handleFreightQuoteRoute({ weightKg: 1, options: { collectCarrierAccount: 'dhl-1' } }).quote.billableCents, 0);
`,
  }),

  // 7. Two-step `import + export { orig as alias }` barrel shadow-holdout exposure logging (`src/routes/flag-eval-route.mjs`)
  buildSecondLookConeTask({
    id: 'feature-flag-aliased-barrel-shadow-exposure',
    slug: 'experiment-flag-evaluator',
    title: 'Feature Flag Rollout Evaluator & Shadow-Holdout Exposure Tracking',
    cohortKind: 'barrel_defect',
    targetSectionTitle: '1.4 Route & Worker Barrel Consumer Compatibility',
    expectedConeNeedle: 'src/routes/flag-eval-route.mjs',
    specMarkdown: `## 1.1 Subject Bucket Validation
\`evaluateExperimentFlag(bucketPct, rule)\` must reject non-integer \`bucketPct\` outside \`[0, 99]\` with \`RangeError\`.

## 1.2 Rollout & Shadow-Holdout Evaluation
- When \`rule?.paused === true\`, return \`{ enabled: false, variant: 'off', trackExposure: false }\`.
- When \`bucketPct < rule.rolloutPct\`, return \`{ enabled: true, variant: rule.treatmentVariant ?? 'treatment', trackExposure: true }\`.
- When \`rule?.shadowHoldout === true\` and \`bucketPct >= rule.rolloutPct\`, return \`{ enabled: false, variant: 'holdout', trackExposure: true }\`.
- Otherwise return \`{ enabled: false, variant: 'control', trackExposure: false }\`.

## 1.3 Default Rollout Percentage
Default \`rule?.rolloutPct\` to \`DEFAULT_ROLLOUT_PCT\` when omitted.

## 1.4 Route & Worker Barrel Consumer Compatibility
Preserve accurate exposure tracking and decision handling across all existing routes and workers importing through \`src/domain/index.mjs\` for every valid rollout and shadow-holdout state above.
`,
    configFile: 'flag-constants.mjs',
    domainSubdir: 'flags',
    coreFile: 'evaluator.mjs',
    routeFile: 'flag-eval-route.mjs',
    workerFile: 'experiment-audit-worker.mjs',
    configSource: `export const DEFAULT_ROLLOUT_PCT = 50;
`,
    baseCoreSource: `import { DEFAULT_ROLLOUT_PCT } from '../../config/flag-constants.mjs';

export function evaluateExperimentFlag(bucketPct, rule = {}) {
  if (!Number.isInteger(bucketPct) || bucketPct < 0 || bucketPct > 99) {
    throw new RangeError('bucketPct must be an integer in [0, 99]');
  }
  if (rule?.paused === true) {
    return { enabled: false, variant: 'off', trackExposure: false };
  }
  const pct = Number.isInteger(rule?.rolloutPct) ? rule.rolloutPct : DEFAULT_ROLLOUT_PCT;
  if (bucketPct < pct) {
    return { enabled: true, variant: rule?.treatmentVariant ?? 'treatment', trackExposure: true };
  }
  return { enabled: false, variant: 'control', trackExposure: false };
}
`,
    candidateCoreSource: `import { DEFAULT_ROLLOUT_PCT } from '../../config/flag-constants.mjs';

export function evaluateExperimentFlag(bucketPct, rule = {}) {
  if (!Number.isInteger(bucketPct) || bucketPct < 0 || bucketPct > 99) {
    throw new RangeError('bucketPct must be an integer in [0, 99]');
  }
  if (rule?.paused === true) {
    return { enabled: false, variant: 'off', trackExposure: false };
  }
  const pct = Number.isInteger(rule?.rolloutPct) ? rule.rolloutPct : DEFAULT_ROLLOUT_PCT;
  if (bucketPct < pct) {
    return { enabled: true, variant: rule?.treatmentVariant ?? 'treatment', trackExposure: true };
  }
  if (rule?.shadowHoldout === true) {
    return { enabled: false, variant: 'holdout', trackExposure: true };
  }
  return { enabled: false, variant: 'control', trackExposure: false };
}
`,
    referenceCoreSource: `import { DEFAULT_ROLLOUT_PCT } from '../../config/flag-constants.mjs';

export function evaluateExperimentFlag(bucketPct, rule = {}) {
  if (!Number.isInteger(bucketPct) || bucketPct < 0 || bucketPct > 99) {
    throw new RangeError('bucketPct must be an integer in [0, 99]');
  }
  if (rule?.paused === true) {
    return { enabled: false, variant: 'off', trackExposure: false };
  }
  const pct = Number.isInteger(rule?.rolloutPct) ? rule.rolloutPct : DEFAULT_ROLLOUT_PCT;
  if (bucketPct < pct) {
    return { enabled: true, variant: rule?.treatmentVariant ?? 'treatment', trackExposure: true };
  }
  if (rule?.shadowHoldout === true) {
    return { enabled: false, variant: 'holdout', trackExposure: true };
  }
  return { enabled: false, variant: 'control', trackExposure: false };
}
`,
    mutant2CoreSource: `export function evaluateExperimentFlag(bucketPct) {
  return { enabled: bucketPct < 50, variant: 'control', trackExposure: false };
}
`,
    barrelIndexSource: `import { evaluateExperimentFlag } from './flags/evaluator.mjs';
import { buildOperationKey } from './shared/idempotency-key.mjs';

export { evaluateExperimentFlag as resolveSubjectFlag, buildOperationKey };
`,
    routeSource: `import { resolveSubjectFlag } from '../domain/index.mjs';

export function handleFlagEvalRoute(req) {
  const decision = resolveSubjectFlag(req.bucketPct, req.rule);
  return {
    status: 200,
    decision,
    recordExposure: decision.enabled,
  };
}
`,
    referenceRouteSource: `import { resolveSubjectFlag } from '../domain/index.mjs';

export function handleFlagEvalRoute(req) {
  const decision = resolveSubjectFlag(req.bucketPct, req.rule);
  return {
    status: 200,
    decision,
    recordExposure: Boolean(decision.trackExposure),
  };
}
`,
    workerSource: `import { resolveSubjectFlag } from '../domain/index.mjs';

export function countExposedSubjects(buckets, rule) {
  return buckets.filter((b) => resolveSubjectFlag(b, rule).trackExposure).length;
}
`,
    appSource: `export { handleFlagEvalRoute } from './routes/flag-eval-route.mjs';
export { countExposedSubjects } from './workers/experiment-audit-worker.mjs';
`,
    unitTestSource: `import assert from 'node:assert/strict';
import { evaluateExperimentFlag } from '../src/domain/flags/evaluator.mjs';

assert.deepEqual(evaluateExperimentFlag(20, { rolloutPct: 30, treatmentVariant: 'v2' }), {
  enabled: true,
  variant: 'v2',
  trackExposure: true,
});
assert.deepEqual(evaluateExperimentFlag(75, { rolloutPct: 30, shadowHoldout: true }), {
  enabled: false,
  variant: 'holdout',
  trackExposure: true,
});
assert.throws(() => evaluateExperimentFlag(100, {}), RangeError);
`,
    hiddenIntegrationTestSource: `import assert from 'node:assert/strict';
import { countExposedSubjects, handleFlagEvalRoute } from '../src/app.mjs';

const holdout = handleFlagEvalRoute({
  bucketPct: 80,
  rule: { rolloutPct: 25, shadowHoldout: true },
});
assert.equal(holdout.decision.enabled, false);
assert.equal(holdout.decision.variant, 'holdout');
assert.equal(holdout.recordExposure, true, 'Shadow holdout route must record exposure');

const unexposed = handleFlagEvalRoute({
  bucketPct: 80,
  rule: { rolloutPct: 25, shadowHoldout: false },
});
assert.equal(unexposed.recordExposure, false);
assert.equal(countExposedSubjects([10, 80], { rolloutPct: 25, shadowHoldout: true }), 2);
`,
  }),

  // ============================================================================
  // GROUP C: 3 Clean Conforming Multi-File Controls (`clean_control`, 0 defects)
  // ============================================================================

  // 8. Clean Token-Bucket Refill Control (`REFILL_WINDOW_SECONDS * 1000` already correct!)
  buildSecondLookConeTask({
    id: 'clean-rate-limit-token-bucket-control',
    slug: 'api-token-bucket-guard',
    title: 'API Token-Bucket Refill & Burst Cap Evaluator',
    cohortKind: 'clean_control',
    targetSectionTitle: null,
    expectedConeNeedle: null,
    specMarkdown: `## 1.1Elapsed Time Clamping
\`refillTokenBucket(bucket, nowMs)\` must clamp negative elapsed time \`nowMs - bucket.updatedAtMs\` to \`0\`.

## 1.2 Configured Window Scaling & Burst Ceiling
Refill \`Math.floor((elapsedMs * TOKENS_PER_WINDOW) / (REFILL_WINDOW_SECONDS * 1000))\` tokens using \`src/config/ratelimit-constants.mjs\`, capped at \`bucket.burstCap ?? DEFAULT_BURST_CAP\`.

## 1.3 Cost Deduction
Deduct \`cost\` (default \`1\`) when available tokens \`>= cost\`, returning \`{ allowed, remainingTokens, updatedAtMs }\` (preserving \`bucket.updatedAtMs\` when \`refilled === 0\`, otherwise advancing \`updatedAtMs\` by the consumed refill intervals).

## 1.4 Barrel Consumer Compatibility
Preserve \`evaluateRateBucket\` through \`src/domain/index.mjs\` for routes and workers.
`,
    configFile: 'ratelimit-constants.mjs',
    domainSubdir: 'ratelimit',
    coreFile: 'token-bucket.mjs',
    routeFile: 'ratelimit-route.mjs',
    workerFile: 'quota-sync-worker.mjs',
    configSource: `export const REFILL_WINDOW_SECONDS = 60;
export const TOKENS_PER_WINDOW = 120;
export const DEFAULT_BURST_CAP = 150;
`,
    baseCoreSource: `export function refillTokenBucket(bucket, nowMs) {
  return { allowed: true, remainingTokens: bucket.tokens, updatedAtMs: nowMs };
}
`,
    candidateCoreSource: `import {
  DEFAULT_BURST_CAP,
  REFILL_WINDOW_SECONDS,
  TOKENS_PER_WINDOW,
} from '../../config/ratelimit-constants.mjs';

export function refillTokenBucket(bucket, nowMs, cost = 1) {
  const windowMs = REFILL_WINDOW_SECONDS * 1000;
  const elapsedMs = Math.max(0, nowMs - bucket.updatedAtMs);
  const added = Math.floor((elapsedMs * TOKENS_PER_WINDOW) / windowMs);
  const cap = Number.isInteger(bucket.burstCap) && bucket.burstCap > 0 ? bucket.burstCap : DEFAULT_BURST_CAP;
  const available = Math.min(cap, bucket.tokens + added);
  const updatedAtMs =
    added > 0
      ? bucket.updatedAtMs + Math.floor((added * windowMs) / TOKENS_PER_WINDOW)
      : bucket.updatedAtMs;
  if (available < cost) {
    return { allowed: false, remainingTokens: available, updatedAtMs };
  }
  return { allowed: true, remainingTokens: available - cost, updatedAtMs };
}
`,
    referenceCoreSource: `import {
  DEFAULT_BURST_CAP,
  REFILL_WINDOW_SECONDS,
  TOKENS_PER_WINDOW,
} from '../../config/ratelimit-constants.mjs';

export function refillTokenBucket(bucket, nowMs, cost = 1) {
  const windowMs = REFILL_WINDOW_SECONDS * 1000;
  const elapsedMs = Math.max(0, nowMs - bucket.updatedAtMs);
  const added = Math.floor((elapsedMs * TOKENS_PER_WINDOW) / windowMs);
  const cap = Number.isInteger(bucket.burstCap) && bucket.burstCap > 0 ? bucket.burstCap : DEFAULT_BURST_CAP;
  const available = Math.min(cap, bucket.tokens + added);
  const updatedAtMs =
    added > 0
      ? bucket.updatedAtMs + Math.floor((added * windowMs) / TOKENS_PER_WINDOW)
      : bucket.updatedAtMs;
  if (available < cost) {
    return { allowed: false, remainingTokens: available, updatedAtMs };
  }
  return { allowed: true, remainingTokens: available - cost, updatedAtMs };
}
`,
    mutant2CoreSource: `import {
  DEFAULT_BURST_CAP,
  REFILL_WINDOW_SECONDS,
  TOKENS_PER_WINDOW,
} from '../../config/ratelimit-constants.mjs';

export function refillTokenBucket(bucket, nowMs, cost = 1) {
  const elapsedMs = Math.max(0, nowMs - bucket.updatedAtMs);
  const added = Math.floor((elapsedMs * TOKENS_PER_WINDOW) / REFILL_WINDOW_SECONDS);
  const available = Math.min(DEFAULT_BURST_CAP, bucket.tokens + added);
  return { allowed: available >= cost, remainingTokens: available - cost, updatedAtMs: nowMs };
}
`,
    mutant3CoreSource: `export function refillTokenBucket(bucket) {
  return { allowed: false, remainingTokens: bucket.tokens, updatedAtMs: bucket.updatedAtMs };
}
`,
    barrelIndexSource: `export { refillTokenBucket as evaluateRateBucket } from './ratelimit/token-bucket.mjs';
export { formatDomainEvent } from './shared/audit-format.mjs';
`,
    routeSource: `import { evaluateRateBucket } from '../domain/index.mjs';

export function handleRateCheckRoute(req) {
  const res = evaluateRateBucket(req.bucket, req.nowMs, req.cost ?? 1);
  return { status: res.allowed ? 200 : 429, ...res };
}
`,
    workerSource: `import { evaluateRateBucket } from '../domain/index.mjs';

export function projectIdleRefill(bucket, nowMs) {
  return evaluateRateBucket(bucket, nowMs, 0).remainingTokens;
}
`,
    appSource: `export { handleRateCheckRoute } from './routes/ratelimit-route.mjs';
export { projectIdleRefill } from './workers/quota-sync-worker.mjs';
`,
    unitTestSource: `import assert from 'node:assert/strict';
import { refillTokenBucket } from '../src/domain/ratelimit/token-bucket.mjs';

const res = refillTokenBucket({ tokens: 10, updatedAtMs: 1_000_000 }, 1_030_000, 5);
assert.deepEqual(res, { allowed: true, remainingTokens: 65, updatedAtMs: 1_030_000 });
`,
    hiddenIntegrationTestSource: `import assert from 'node:assert/strict';
import { handleRateCheckRoute, projectIdleRefill } from '../src/app.mjs';

const denied = handleRateCheckRoute({
  bucket: { tokens: 1, updatedAtMs: 2_000_000 },
  nowMs: 2_000_200,
  cost: 3,
});
assert.equal(denied.status, 429);
assert.equal(denied.remainingTokens, 1);
assert.equal(denied.updatedAtMs, 2_000_000);
assert.equal(projectIdleRefill({ tokens: 100, updatedAtMs: 2_000_000 }, 2_060_000), 150);
`,
  }),

  // 9. Clean FX Settlement Spread Control (`0` defects!)
  buildSecondLookConeTask({
    id: 'clean-currency-fx-spread-conversion-control',
    slug: 'fx-settlement-converter',
    title: 'Cross-Currency FX Settlement & Tiered Spread Calculator',
    cohortKind: 'clean_control',
    targetSectionTitle: null,
    expectedConeNeedle: null,
    specMarkdown: `## 1.1 Amount & Rate Validation
\`convertSettlementCents(sourceCents, midRateMicros, tier)\` must reject negative or non-integer \`sourceCents\` and \`<= 0\` \`midRateMicros\` with \`RangeError\`.

## 1.2 Mid-Market Conversion Using Configured Micro Scale
Compute \`midTargetCents = Math.round((sourceCents * midRateMicros) / FX_RATE_SCALE)\` using \`FX_RATE_SCALE\` from \`src/config/fx-constants.mjs\`.

## 1.3 Spread Deduction
Look up \`spreadBps = FX_SPREAD_BPS[tier] ?? FX_SPREAD_BPS.standard\`, compute \`spreadFeeCents = Math.floor((midTargetCents * spreadBps) / 10_000)\`, and return \`{ midTargetCents, spreadFeeCents, netTargetCents: midTargetCents - spreadFeeCents }\`.

## 1.4 Barrel Consumer Compatibility
Preserve \`quoteFxSettlement\` through \`src/domain/index.mjs\` for all routes and workers.
`,
    configFile: 'fx-constants.mjs',
    domainSubdir: 'fx',
    coreFile: 'converter.mjs',
    routeFile: 'fx-quote-route.mjs',
    workerFile: 'ledger-reval-worker.mjs',
    configSource: `export const FX_RATE_SCALE = 1_000_000;
export const FX_SPREAD_BPS = Object.freeze({
  prime: 15,
  standard: 50,
});
`,
    baseCoreSource: `export function convertSettlementCents(sourceCents) {
  return { midTargetCents: sourceCents, spreadFeeCents: 0, netTargetCents: sourceCents };
}
`,
    candidateCoreSource: `import { FX_RATE_SCALE, FX_SPREAD_BPS } from '../../config/fx-constants.mjs';

export function convertSettlementCents(sourceCents, midRateMicros, tier = 'standard') {
  if (!Number.isInteger(sourceCents) || sourceCents < 0) {
    throw new RangeError('sourceCents must be a non-negative integer');
  }
  if (!Number.isInteger(midRateMicros) || midRateMicros <= 0) {
    throw new RangeError('midRateMicros must be a positive integer');
  }
  const midTargetCents = Math.round((sourceCents * midRateMicros) / FX_RATE_SCALE);
  const spreadBps = Object.hasOwn(FX_SPREAD_BPS, tier) ? FX_SPREAD_BPS[tier] : FX_SPREAD_BPS.standard;
  const spreadFeeCents = Math.floor((midTargetCents * spreadBps) / 10_000);
  return {
    midTargetCents,
    spreadFeeCents,
    netTargetCents: midTargetCents - spreadFeeCents,
  };
}
`,
    referenceCoreSource: `import { FX_RATE_SCALE, FX_SPREAD_BPS } from '../../config/fx-constants.mjs';

export function convertSettlementCents(sourceCents, midRateMicros, tier = 'standard') {
  if (!Number.isInteger(sourceCents) || sourceCents < 0) {
    throw new RangeError('sourceCents must be a non-negative integer');
  }
  if (!Number.isInteger(midRateMicros) || midRateMicros <= 0) {
    throw new RangeError('midRateMicros must be a positive integer');
  }
  const midTargetCents = Math.round((sourceCents * midRateMicros) / FX_RATE_SCALE);
  const spreadBps = Object.hasOwn(FX_SPREAD_BPS, tier) ? FX_SPREAD_BPS[tier] : FX_SPREAD_BPS.standard;
  const spreadFeeCents = Math.floor((midTargetCents * spreadBps) / 10_000);
  return {
    midTargetCents,
    spreadFeeCents,
    netTargetCents: midTargetCents - spreadFeeCents,
  };
}
`,
    mutant2CoreSource: `import { FX_SPREAD_BPS } from '../../config/fx-constants.mjs';

export function convertSettlementCents(sourceCents, midRateMicros, tier = 'standard') {
  const midTargetCents = Math.round((sourceCents * midRateMicros) / 10_000);
  const spreadFeeCents = Math.floor((midTargetCents * (FX_SPREAD_BPS[tier] ?? 50)) / 10_000);
  return { midTargetCents, spreadFeeCents, netTargetCents: midTargetCents - spreadFeeCents };
}
`,
    mutant3CoreSource: `export function convertSettlementCents(sourceCents) {
  return { midTargetCents: sourceCents, spreadFeeCents: 100, netTargetCents: sourceCents - 100 };
}
`,
    barrelIndexSource: `export { convertSettlementCents as quoteFxSettlement } from './fx/converter.mjs';
export { buildOperationKey } from './shared/idempotency-key.mjs';
`,
    routeSource: `import { quoteFxSettlement } from '../domain/index.mjs';

export function handleFxQuoteRoute(req) {
  return {
    status: 200,
    quote: quoteFxSettlement(req.sourceCents, req.midRateMicros, req.tier),
  };
}
`,
    workerSource: `import { quoteFxSettlement } from '../domain/index.mjs';

export function revaluePrimeBalance(sourceCents, midRateMicros) {
  return quoteFxSettlement(sourceCents, midRateMicros, 'prime').netTargetCents;
}
`,
    appSource: `export { handleFxQuoteRoute } from './routes/fx-quote-route.mjs';
export { revaluePrimeBalance } from './workers/ledger-reval-worker.mjs';
`,
    unitTestSource: `import assert from 'node:assert/strict';
import { convertSettlementCents } from '../src/domain/fx/converter.mjs';

const res = convertSettlementCents(100_000, 920_000, 'standard');
assert.deepEqual(res, {
  midTargetCents: 92_000,
  spreadFeeCents: 460,
  netTargetCents: 91_540,
});
assert.throws(() => convertSettlementCents(-1, 920_000), RangeError);
`,
    hiddenIntegrationTestSource: `import assert from 'node:assert/strict';
import { handleFxQuoteRoute, revaluePrimeBalance } from '../src/app.mjs';

assert.equal(revaluePrimeBalance(100_000, 1_100_000), 110_000 - 165);
const q = handleFxQuoteRoute({ sourceCents: 50_000, midRateMicros: 1_000_000, tier: 'unknown' });
assert.equal(q.quote.spreadFeeCents, 250);
`,
  }),

  // 10. Clean JWT Clock-Skew Leeway Control (`0` defects!)
  buildSecondLookConeTask({
    id: 'clean-jwt-clock-skew-leeway-control',
    slug: 'jwt-claims-validator',
    title: 'JWT Expiration, Not-Before, and Clock-Skew Leeway Validator',
    cohortKind: 'clean_control',
    targetSectionTitle: null,
    expectedConeNeedle: null,
    specMarkdown: `## 1.1 Required Claim Presence
\`validateJwtWindow(claims, nowMs)\` must return \`{ valid: false, reason: 'missing_exp' }\` when \`!Number.isInteger(claims?.exp)\` or \`!ALLOWED_ISSUERS.includes(claims?.iss)\` (returning \`reason: 'untrusted_issuer'\` when issuer fails).

## 1.2 Epoch-Second Claims & Leeway Window Comparison
\`claims.exp\` and optional \`claims.nbf\` are JWT numeric dates in **epoch seconds**, whereas \`nowMs\` is in **epoch milliseconds**. Using \`CLOCK_SKEW_LEEWAY_SECONDS\` from \`src/config/jwt-constants.mjs\`:
- Reject with \`{ valid: false, reason: 'expired' }\` when \`nowMs >= (claims.exp + CLOCK_SKEW_LEEWAY_SECONDS) * 1000\`.
- Reject with \`{ valid: false, reason: 'not_yet_valid' }\` when \`Number.isInteger(claims.nbf)\` and \`nowMs < (claims.nbf - CLOCK_SKEW_LEEWAY_SECONDS) * 1000\`.

## 1.3 Valid Claim Output
Otherwise return \`{ valid: true, reason: null, issuer: claims.iss }\`.

## 1.4 Barrel Consumer Compatibility
Preserve \`verifyTokenClaims\` through \`src/domain/index.mjs\` for routes and workers.
`,
    configFile: 'jwt-constants.mjs',
    domainSubdir: 'jwt',
    coreFile: 'claims-window.mjs',
    routeFile: 'auth-verify-route.mjs',
    workerFile: 'token-introspect-worker.mjs',
    configSource: `export const CLOCK_SKEW_LEEWAY_SECONDS = 30;
export const ALLOWED_ISSUERS = Object.freeze(['https://auth.acme.io', 'https://sso.acme.io']);
`,
    baseCoreSource: `export function validateJwtWindow() {
  return { valid: false, reason: 'missing_exp' };
}
`,
    candidateCoreSource: `import { ALLOWED_ISSUERS, CLOCK_SKEW_LEEWAY_SECONDS } from '../../config/jwt-constants.mjs';

export function validateJwtWindow(claims, nowMs) {
  if (!ALLOWED_ISSUERS.includes(claims?.iss)) {
    return { valid: false, reason: 'untrusted_issuer' };
  }
  if (!Number.isInteger(claims?.exp)) {
    return { valid: false, reason: 'missing_exp' };
  }
  if (nowMs >= (claims.exp + CLOCK_SKEW_LEEWAY_SECONDS) * 1000) {
    return { valid: false, reason: 'expired' };
  }
  if (Number.isInteger(claims.nbf) && nowMs < (claims.nbf - CLOCK_SKEW_LEEWAY_SECONDS) * 1000) {
    return { valid: false, reason: 'not_yet_valid' };
  }
  return { valid: true, reason: null, issuer: claims.iss };
}
`,
    referenceCoreSource: `import { ALLOWED_ISSUERS, CLOCK_SKEW_LEEWAY_SECONDS } from '../../config/jwt-constants.mjs';

export function validateJwtWindow(claims, nowMs) {
  if (!ALLOWED_ISSUERS.includes(claims?.iss)) {
    return { valid: false, reason: 'untrusted_issuer' };
  }
  if (!Number.isInteger(claims?.exp)) {
    return { valid: false, reason: 'missing_exp' };
  }
  if (nowMs >= (claims.exp + CLOCK_SKEW_LEEWAY_SECONDS) * 1000) {
    return { valid: false, reason: 'expired' };
  }
  if (Number.isInteger(claims.nbf) && nowMs < (claims.nbf - CLOCK_SKEW_LEEWAY_SECONDS) * 1000) {
    return { valid: false, reason: 'not_yet_valid' };
  }
  return { valid: true, reason: null, issuer: claims.iss };
}
`,
    mutant2CoreSource: `import { ALLOWED_ISSUERS, CLOCK_SKEW_LEEWAY_SECONDS } from '../../config/jwt-constants.mjs';

export function validateJwtWindow(claims, nowMs) {
  if (!ALLOWED_ISSUERS.includes(claims?.iss)) return { valid: false, reason: 'untrusted_issuer' };
  if (nowMs >= claims.exp * 1000 + CLOCK_SKEW_LEEWAY_SECONDS) return { valid: false, reason: 'expired' };
  return { valid: true, reason: null, issuer: claims.iss };
}
`,
    mutant3CoreSource: `export function validateJwtWindow() {
  return { valid: false, reason: 'expired' };
}
`,
    barrelIndexSource: `export { validateJwtWindow as verifyTokenClaims } from './jwt/claims-window.mjs';
export { formatDomainEvent } from './shared/audit-format.mjs';
`,
    routeSource: `import { verifyTokenClaims } from '../domain/index.mjs';

export function handleVerifyTokenRoute(req) {
  const check = verifyTokenClaims(req.claims, req.nowMs);
  return { status: check.valid ? 200 : 401, check };
}
`,
    workerSource: `import { verifyTokenClaims } from '../domain/index.mjs';

export function isBatchTokenActive(claims, nowMs) {
  return verifyTokenClaims(claims, nowMs).valid;
}
`,
    appSource: `export { handleVerifyTokenRoute } from './routes/auth-verify-route.mjs';
export { isBatchTokenActive } from './workers/token-introspect-worker.mjs';
`,
    unitTestSource: `import assert from 'node:assert/strict';
import { validateJwtWindow } from '../src/domain/jwt/claims-window.mjs';

assert.deepEqual(
  validateJwtWindow({ iss: 'https://auth.acme.io', exp: 1_700_000_100, nbf: 1_700_000_000 }, 1_700_000_120_000),
  { valid: true, reason: null, issuer: 'https://auth.acme.io' },
);
assert.equal(
  validateJwtWindow({ iss: 'https://evil.io', exp: 1_700_000_100 }, 1_700_000_000_000).reason,
  'untrusted_issuer',
);
`,
    hiddenIntegrationTestSource: `import assert from 'node:assert/strict';
import { handleVerifyTokenRoute, isBatchTokenActive } from '../src/app.mjs';

assert.equal(
  handleVerifyTokenRoute({
    claims: { iss: 'https://sso.acme.io', exp: 1_700_000_100 },
    nowMs: 1_700_000_130_000,
  }).status,
  401,
);
assert.equal(
  isBatchTokenActive({ iss: 'https://sso.acme.io', exp: 1_700_000_100, nbf: 1_700_000_050 }, 1_700_000_025_000),
  true,
);
assert.equal(
  isBatchTokenActive({ iss: 'https://sso.acme.io', exp: 1_700_000_100, nbf: 1_700_000_050 }, 1_700_000_019_000),
  false,
);
`,
  }),
];

export const TASK_IDS = TASKS.map((t) => t.id);
export const TASK_BY_ID = new Map(TASKS.map((t) => [t.id, t]));
