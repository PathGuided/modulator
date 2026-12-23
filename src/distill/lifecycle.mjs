// Local Distillation Lifecycle Orchestrator for Pi Modulator v2 (Plan Steps 4 & 6).
// Coordinates:
//   Stage 1: Isolated silent trial via `createEngine({ silentObserverRules })` + strict non-interference check
//   Stage 2: Parallel 1-turn checkpoint-fork screening (`screenRuleCheckpoints`) with concurrency & spend cap
//   Stage 3: Paired full-run analysis (`analyzePairedRuns`)
//   Decision: Structured `keep` | `revise` | `drop` | `not_enough_runs` recommendation.
// Pure Node >=22.19 ESM, zero external dependencies.

import {
  DEFAULT_BUDGETS,
  DEFAULT_CAPABILITIES,
  DEFAULT_CONFLICT_RESOLUTION,
  ENGINE_CONTRACT_VERSION,
  SCHEMA_VERSIONS,
  canonicalJson,
  validateEvent,
} from '../contracts/index.mjs';
import { createEngine } from '../core/index.mjs';
import { createDefaultRegistry } from '../detectors/index.mjs';
import {
  PAIRED_VERDICTS,
  analyzePairedRuns,
  computeScorecard,
  createSeededRng,
  extractCheckpoints,
  roundTo,
  screenRuleCheckpoints,
} from '../eval/index.mjs';
import { latestRecords } from '../eval/records.mjs';
import { createHash } from 'node:crypto';

export const DISTILL_RECOMMENDATIONS = Object.freeze({
  KEEP: 'keep',
  REVISE: 'revise',
  DROP: 'drop',
  NOT_ENOUGH_RUNS: 'not_enough_runs',
});

export const SILENT_TRIAL_VERDICTS = Object.freeze({
  ADVANCE: 'advance',
  RETIRE_HIGH_BASELINE: 'retire_high_baseline',
  REVISE_OBSERVABILITY: 'revise_observability',
  REVISE_FALSE_POSITIVES: 'revise_false_positives',
  LOW_HEADROOM: 'low_headroom',
  INSUFFICIENT_OPPORTUNITIES: 'insufficient_opportunities',
  INTERFERENCE_DETECTED: 'interference_detected',
});

function sha256Canonical(value) {
  return `sha256:${createHash('sha256').update(canonicalJson(value)).digest('hex')}`;
}

function deterministicSample(items, sampleSize, seed) {
  if (items.length <= sampleSize) return [...items];
  const pool = [...items];
  const rng = createSeededRng(seed);
  // Deterministic Fisher-Yates partial shuffle.
  for (let i = 0; i < sampleSize; i += 1) {
    const j = i + Math.floor(rng() * (pool.length - i));
    const tmp = pool[i];
    pool[i] = pool[j];
    pool[j] = tmp;
  }
  return pool.slice(0, sampleSize);
}

function normalizeAdapterCapabilities(capabilities) {
  if (
    capabilities &&
    typeof capabilities === 'object' &&
    !Array.isArray(capabilities) &&
    Object.hasOwn(capabilities, 'schema_version')
  ) {
    return structuredClone(capabilities);
  }
  const flagOverrides =
    capabilities && typeof capabilities === 'object' && !Array.isArray(capabilities)
      ? capabilities
      : {};
  return {
    schema_version: SCHEMA_VERSIONS.ADAPTER_CAPABILITIES,
    adapter_id: 'distill-local',
    adapter_version: ENGINE_CONTRACT_VERSION,
    capabilities: { ...DEFAULT_CAPABILITIES, ...flagOverrides },
    budgets: structuredClone(DEFAULT_BUDGETS),
    conflict_resolution: structuredClone(DEFAULT_CONFLICT_RESOLUTION),
  };
}

function buildSimulatedDeliveryOutcomes(actions) {
  return actions.map((act) => ({
    record_id: act.record_id,
    rule_id: act.rule_id,
    status: 'delivered',
    injected_bytes: act.proposed_bytes ?? 0,
  }));
}

/**
 * Run Stage 1 isolated silent trial for a candidate rule via `createEngine({ silentObserverRules })`.
 * Replays recorded events through BOTH a control engine (active packs only) and an observer engine
 * (active packs + silentObserverRules: [candidateRule]) to prove zero interference on active actions,
 * injected bytes, turn budgets, and finish decisions, then evaluates observability, false-positive,
 * and headroom gates.
 *
 * @param {{
 *   events: import('../contracts/types.mjs').ModulatorEvent[],
 *   candidateRule: import('../contracts/types.mjs').RuleDefinition | object,
 *   activePacks?: import('../contracts/types.mjs').RulePack[],
 *   approvedTeamDigests?: string[],
 *   registry?: import('../contracts/types.mjs').RegistryInterface,
 *   capabilities?: import('../contracts/types.mjs').AdapterCapabilities | Record<string, boolean>,
 *   simulateActiveDeliveries?: boolean,
 *   auditSampleSize?: number,
 *   auditSeed?: number,
 *   falsePositiveClassifier?: (record: object, event: object | null) => boolean,
 *   thresholds?: {
 *     maxFalsePositiveRate?: number,
 *     maxUnknownRate?: number,
 *     minTriggerRate?: number,
 *     minBaselineMissRate?: number,
 *     maxBaselineCompliance?: number,
 *     minSessions?: number,
 *   },
 * }} options
 */
export function runSilentTrial({
  events,
  candidateRule,
  activePacks = [],
  approvedTeamDigests = [],
  registry = createDefaultRegistry(),
  capabilities = DEFAULT_CAPABILITIES,
  simulateActiveDeliveries = true,
  auditSampleSize = 30,
  auditSeed = 20260401,
  falsePositiveClassifier = null,
  thresholds = {},
} = {}) {
  if (!Array.isArray(events)) {
    throw new TypeError('runSilentTrial: expected "events" array');
  }
  if (!candidateRule || typeof candidateRule !== 'object') {
    throw new TypeError('runSilentTrial: expected "candidateRule" object');
  }

  const ruleObj = Object.hasOwn(candidateRule, 'rule') ? candidateRule.rule : candidateRule;
  const ruleId = ruleObj?.id;
  if (typeof ruleId !== 'string' || !ruleId.trim()) {
    throw new TypeError('runSilentTrial: candidateRule must have a valid string "id"');
  }

  const maxFalsePositiveRate = thresholds.maxFalsePositiveRate ?? 0.05;
  const maxUnknownRate = thresholds.maxUnknownRate ?? 0.10;
  const minTriggerRate = thresholds.minTriggerRate ?? 0.15;
  const minBaselineMissRate = thresholds.minBaselineMissRate ?? 0.25;
  const maxBaselineCompliance = thresholds.maxBaselineCompliance ?? 0.90;
  const minSessions = Number.isSafeInteger(thresholds.minSessions) && thresholds.minSessions >= 1
    ? thresholds.minSessions
    : 1;

  // Validate input events up front.
  const clonedEvents = events.map((ev, idx) => {
    const check = validateEvent(ev);
    if (!check.ok) {
      throw new Error(`runSilentTrial: invalid event at index ${idx}:\n- ${check.errors.join('\n- ')}`);
    }
    return structuredClone(ev);
  });

  const adapterCapabilities = normalizeAdapterCapabilities(capabilities);

  const controlEngine = createEngine({
    packs: activePacks,
    approvedTeamDigests,
    registry,
    capabilities: adapterCapabilities,
    mode: 'active',
  });

  const observerEngine = createEngine({
    packs: activePacks,
    approvedTeamDigests,
    registry,
    capabilities: adapterCapabilities,
    mode: 'active',
    silentObserverRules: [candidateRule],
  });

  const interferenceMismatches = [];
  const sessionsSeen = new Set();
  const eventBySessionSeq = new Map();

  for (let i = 0; i < clonedEvents.length; i += 1) {
    const ev = clonedEvents[i];
    sessionsSeen.add(ev.session_id);
    eventBySessionSeq.set(`${ev.session_id}#${ev.seq}`, ev);

    const ctrlDecision = controlEngine.evaluate(structuredClone(ev));
    const obsDecision = observerEngine.evaluate(structuredClone(ev));

    // Active actions and remaining gaps must be byte-for-byte identical.
    if (canonicalJson(ctrlDecision.actions) !== canonicalJson(obsDecision.actions)) {
      interferenceMismatches.push({
        index: i,
        session_id: ev.session_id,
        seq: ev.seq,
        field: 'actions',
        detail: 'Observer presence altered active decision.actions',
      });
    }
    if (canonicalJson(ctrlDecision.remaining_gaps ?? []) !== canonicalJson(obsDecision.remaining_gaps ?? [])) {
      interferenceMismatches.push({
        index: i,
        session_id: ev.session_id,
        seq: ev.seq,
        field: 'remaining_gaps',
        detail: 'Observer presence altered active remaining_gaps',
      });
    }

    // Active non-observer records emitted on this step must also match identically.
    const obsActiveRecords = obsDecision.records.filter((r) => !String(r.record_id).startsWith('obs-'));
    if (canonicalJson(ctrlDecision.records) !== canonicalJson(obsActiveRecords)) {
      interferenceMismatches.push({
        index: i,
        session_id: ev.session_id,
        seq: ev.seq,
        field: 'active_records',
        detail: 'Observer presence altered active emitted records',
      });
    }

    if (simulateActiveDeliveries) {
      if (ctrlDecision.actions.length > 0) {
        controlEngine.reportDelivery(buildSimulatedDeliveryOutcomes(ctrlDecision.actions));
      }
      if (obsDecision.actions.length > 0) {
        observerEngine.reportDelivery(buildSimulatedDeliveryOutcomes(obsDecision.actions));
      }
    }
  }

  // Final verification across full record stores and observer invariants.
  const controlFinalRecords = controlEngine.getRecords();
  const observerRecords = observerEngine.getObserverRecords();
  const observerRecordIdSet = new Set(observerRecords.map((r) => r.record_id));
  const observerFinalActiveRecords = observerEngine
    .getRecords()
    .filter((r) => !observerRecordIdSet.has(r.record_id));

  if (canonicalJson(controlFinalRecords) !== canonicalJson(observerFinalActiveRecords)) {
    interferenceMismatches.push({
      index: null,
      session_id: null,
      seq: null,
      field: 'final_active_records',
      detail: 'Final active records diverged when silent observer was attached',
    });
  }

  for (const obsRec of observerRecords) {
    if (obsRec.mode !== 'silent') {
      interferenceMismatches.push({
        record_id: obsRec.record_id,
        field: 'observer_mode',
        detail: `Observer record "${obsRec.record_id}" had mode "${obsRec.mode}" instead of "silent"`,
      });
    }
    if ((obsRec.delivery?.injected_bytes ?? 0) !== 0) {
      interferenceMismatches.push({
        record_id: obsRec.record_id,
        field: 'observer_injected_bytes',
        detail: `Observer record "${obsRec.record_id}" reported non-zero injected_bytes (${obsRec.delivery.injected_bytes})`,
      });
    }
    if (obsRec.delivery?.status === 'delivered') {
      interferenceMismatches.push({
        record_id: obsRec.record_id,
        field: 'observer_delivery_status',
        detail: `Observer record "${obsRec.record_id}" illegally reported delivery.status="delivered"`,
      });
    }
  }

  const dedupedObserver = latestRecords(observerRecords).filter(
    (r) => r.opportunity?.rule_id === ruleId,
  );
  const scorecard = computeScorecard(dedupedObserver);
  const ruleBucket = scorecard.by_rule[ruleId] ?? null;

  // Separate primary trigger opportunities from silent finish-escalation records so
  // opportunity/headroom rates aren't double-counted by proposed finish refusals.
  const primaryOpportunities = dedupedObserver.filter(
    (r) => !(r.opportunity.event_type === 'finish' && r.opportunity.action_type === 'refuse' && ruleObj.when?.event !== 'finish'),
  );

  const totalSessions = sessionsSeen.size;
  const triggeredSessions = new Set(primaryOpportunities.map((r) => r.session_id));
  const triggerRate = totalSessions > 0 ? roundTo(triggeredSessions.size / totalSessions, 6) : 0;

  let withinWindow = 0;
  let latePass = 0;
  let misses = 0;
  let incomplete = 0;
  let unknown = 0;
  let unmeasured = 0;
  let none = 0;

  for (const r of primaryOpportunities) {
    const s = r.response?.status;
    if (s === 'within_window') withinWindow += 1;
    else if (s === 'late_pass') latePass += 1;
    else if (s === 'miss') misses += 1;
    else if (s === 'incomplete') incomplete += 1;
    else if (s === 'unknown') unknown += 1;
    else if (s === 'unmeasured') unmeasured += 1;
    else none += 1;
  }

  const opportunities = primaryOpportunities.length;
  const resolvedExpectations = withinWindow + latePass + misses;
  const unknownOrUnmeasured = unknown + unmeasured;
  const unknownOrUnmeasuredRate = opportunities > 0 ? roundTo(unknownOrUnmeasured / opportunities, 6) : 0;
  const baselineComplianceRate = resolvedExpectations > 0
    ? roundTo((withinWindow + latePass) / resolvedExpectations, 6)
    : null;
  const baselineMissRate = resolvedExpectations > 0
    ? roundTo(misses / resolvedExpectations, 6)
    : null;

  // Deterministic false-positive audit sample (up to auditSampleSize).
  const auditedRecords = deterministicSample(primaryOpportunities, auditSampleSize, auditSeed);
  let falsePositiveCount = null;
  let falsePositiveRate = null;
  let falsePositiveGateOk = true;

  if (typeof falsePositiveClassifier === 'function') {
    falsePositiveCount = 0;
    for (const rec of auditedRecords) {
      const ev = eventBySessionSeq.get(`${rec.session_id}#${rec.opportunity.seq}`) ?? null;
      if (falsePositiveClassifier(structuredClone(rec), ev ? structuredClone(ev) : null) === true) {
        falsePositiveCount += 1;
      }
    }
    falsePositiveRate = auditedRecords.length > 0
      ? roundTo(falsePositiveCount / auditedRecords.length, 6)
      : 0;
    falsePositiveGateOk = falsePositiveRate < maxFalsePositiveRate;
  }

  const hasExpectation = Boolean(ruleObj.expect);
  const nonInterferenceOk = interferenceMismatches.length === 0;
  const observabilityGateOk = opportunities > 0 && unknownOrUnmeasuredRate < maxUnknownRate;
  const highBaselineRetire =
    hasExpectation &&
    baselineComplianceRate !== null &&
    baselineComplianceRate >= maxBaselineCompliance;
  const headroomGateOk =
    opportunities > 0 &&
    triggerRate >= minTriggerRate &&
    (!hasExpectation || (baselineMissRate !== null && baselineMissRate >= minBaselineMissRate));

  let verdict;
  const reasons = [];

  if (!nonInterferenceOk) {
    verdict = SILENT_TRIAL_VERDICTS.INTERFERENCE_DETECTED;
    reasons.push(`Silent observer interfered with active execution (${interferenceMismatches.length} mismatch(es))`);
  } else if (opportunities === 0 || totalSessions < minSessions) {
    verdict = SILENT_TRIAL_VERDICTS.INSUFFICIENT_OPPORTUNITIES;
    if (opportunities === 0) {
      reasons.push(`Rule "${ruleId}" triggered 0 times across ${totalSessions} observed session(s)`);
    }
    if (totalSessions < minSessions) {
      reasons.push(`Only ${totalSessions} session(s) observed (minimum ${minSessions} required)`);
    }
  } else if (!falsePositiveGateOk) {
    verdict = SILENT_TRIAL_VERDICTS.REVISE_FALSE_POSITIVES;
    reasons.push(
      `False-positive rate ${(falsePositiveRate * 100).toFixed(1)}% (${falsePositiveCount}/${auditedRecords.length}) meets or exceeds ${(maxFalsePositiveRate * 100).toFixed(1)}% gate`,
    );
  } else if (!observabilityGateOk) {
    verdict = SILENT_TRIAL_VERDICTS.REVISE_OBSERVABILITY;
    reasons.push(
      `Unknown/unmeasured rate ${(unknownOrUnmeasuredRate * 100).toFixed(1)}% (${unknownOrUnmeasured}/${opportunities}) meets or exceeds ${(maxUnknownRate * 100).toFixed(1)}% observability gate`,
    );
  } else if (highBaselineRetire) {
    verdict = SILENT_TRIAL_VERDICTS.RETIRE_HIGH_BASELINE;
    reasons.push(
      `Baseline compliance is already ${(baselineComplianceRate * 100).toFixed(1)}% (>= ${(maxBaselineCompliance * 100).toFixed(1)}%); retire rule due to insufficient headroom`,
    );
  } else if (!headroomGateOk) {
    verdict = SILENT_TRIAL_VERDICTS.LOW_HEADROOM;
    if (triggerRate < minTriggerRate) {
      reasons.push(
        `Task trigger rate ${(triggerRate * 100).toFixed(1)}% is below ${(minTriggerRate * 100).toFixed(1)}% threshold`,
      );
    }
    if (hasExpectation && (baselineMissRate === null || baselineMissRate < minBaselineMissRate)) {
      reasons.push(
        `Baseline miss rate ${baselineMissRate == null ? 'n/a' : `${(baselineMissRate * 100).toFixed(1)}%`} is below ${(minBaselineMissRate * 100).toFixed(1)}% headroom threshold`,
      );
    }
  } else {
    verdict = SILENT_TRIAL_VERDICTS.ADVANCE;
    reasons.push(
      `Zero interference verified; triggered on ${(triggerRate * 100).toFixed(1)}% of sessions (${opportunities} opportunities)${baselineMissRate !== null ? ` with ${(baselineMissRate * 100).toFixed(1)}% baseline miss rate` : ''}`,
    );
  }

  return {
    rule_id: ruleId,
    verdict,
    passed: verdict === SILENT_TRIAL_VERDICTS.ADVANCE,
    reasons,
    non_interference: {
      ok: nonInterferenceOk,
      mismatches: interferenceMismatches,
    },
    metrics: {
      total_sessions: totalSessions,
      triggered_sessions: triggeredSessions.size,
      trigger_rate: triggerRate,
      opportunities,
      within_window: withinWindow,
      late_pass: latePass,
      misses,
      incomplete,
      unknown,
      unmeasured,
      none,
      resolved_expectations: resolvedExpectations,
      unknown_or_unmeasured_rate: unknownOrUnmeasuredRate,
      baseline_compliance_rate: baselineComplianceRate,
      baseline_miss_rate: baselineMissRate,
      audited_sample_count: auditedRecords.length,
      false_positive_count: falsePositiveCount,
      false_positive_rate: falsePositiveRate,
    },
    gates: {
      non_interference: nonInterferenceOk,
      false_positive: falsePositiveGateOk,
      observability: observabilityGateOk,
      headroom: headroomGateOk && !highBaselineRetire,
    },
    thresholds: {
      max_false_positive_rate: maxFalsePositiveRate,
      max_unknown_rate: maxUnknownRate,
      min_trigger_rate: minTriggerRate,
      min_baseline_miss_rate: minBaselineMissRate,
      max_baseline_compliance: maxBaselineCompliance,
      min_sessions: minSessions,
    },
    scorecard,
    rule_scorecard: ruleBucket,
    observer_records: observerRecords,
  };
}

/**
 * Run 1-turn checkpoint-fork screening in parallel with a bounded worker pool and a
 * hard cumulative spend cap, delegating all conversion/error/verdict scoring to
 * `screenRuleCheckpoints` from `src/eval/checkpoint-screener.mjs`.
 *
 * @param {{
 *   ruleId: string,
 *   checkpoints: object[],
 *   runner: (input: { checkpoint: object, ruleId: string, enabled: boolean, arm: 'enabled'|'disabled', prefixEvents: object[], prefixSha256: string }) => Promise<object> | object,
 *   evaluateBehavior?: (input: { checkpoint: object, arm: 'enabled'|'disabled', enabled: boolean, continuation: object }) => boolean | { converted: boolean, status?: string, detail?: string },
 *   concurrency?: number,
 *   maxSpendUsd?: number | null,
 *   config?: object,
 * }} options
 */
export async function runParallelCheckpointScreen({
  ruleId,
  checkpoints,
  runner,
  evaluateBehavior = null,
  concurrency = 4,
  maxSpendUsd = null,
  config = {},
} = {}) {
  if (typeof ruleId !== 'string' || !ruleId.trim()) {
    throw new TypeError('runParallelCheckpointScreen: expected non-empty "ruleId"');
  }
  if (!Array.isArray(checkpoints)) {
    throw new TypeError('runParallelCheckpointScreen: expected "checkpoints" array');
  }
  if (typeof runner !== 'function') {
    throw new TypeError('runParallelCheckpointScreen: expected "runner" function');
  }
  if (!Number.isSafeInteger(concurrency) || concurrency < 1) {
    throw new RangeError('runParallelCheckpointScreen: "concurrency" must be a positive integer');
  }
  if (maxSpendUsd !== null && (typeof maxSpendUsd !== 'number' || !Number.isFinite(maxSpendUsd) || maxSpendUsd < 0)) {
    throw new RangeError('runParallelCheckpointScreen: "maxSpendUsd" must be null or a finite number >= 0');
  }

  const startedAt = Date.now();
  const randomizeOrder = config.randomizeOrder === true;
  const seed = Number.isSafeInteger(config.seed) ? config.seed : 20260401;
  const rng = createSeededRng(seed);

  // Verify unique checkpoint_ids, verify prefix digests up front, and pre-compute deterministic arm orders.
  const seenCheckpointIds = new Set();
  const prepared = checkpoints.map((cp, index) => {
    if (!cp || typeof cp !== 'object' || typeof cp.checkpoint_id !== 'string' || !cp.checkpoint_id.trim()) {
      throw new TypeError(`runParallelCheckpointScreen: checkpoint at index ${index} is missing a valid "checkpoint_id"`);
    }
    if (seenCheckpointIds.has(cp.checkpoint_id)) {
      throw new Error(`runParallelCheckpointScreen: duplicate checkpoint_id "${cp.checkpoint_id}"`);
    }
    seenCheckpointIds.add(cp.checkpoint_id);
    const prefixEvents = structuredClone(cp.prefix_events ?? []);
    const computedSha = sha256Canonical(prefixEvents);
    if (cp.prefix_sha256 && cp.prefix_sha256 !== computedSha) {
      throw new Error(
        `runParallelCheckpointScreen: prefix digest mismatch on checkpoint "${cp.checkpoint_id}" (expected ${cp.prefix_sha256}, computed ${computedSha})`,
      );
    }
    const arms = randomizeOrder && rng() >= 0.5 ? [false, true] : [true, false];
    return {
      index,
      checkpoint: structuredClone(cp),
      prefixEvents,
      prefixSha256: computedSha,
      arms,
    };
  });

  const resultCache = new Map(); // `${index}:${arm}` -> continuation object
  const executedFlags = new Array(prepared.length).fill(false);
  const skippedCheckpointIds = [];
  let cumulativeSpendUsd = 0;
  let spendCapReached = false;
  let nextIdx = 0;
  let activeWorkers = 0;
  let maxObservedConcurrency = 0;

  async function worker() {
    while (true) {
      if (maxSpendUsd !== null && cumulativeSpendUsd >= maxSpendUsd) {
        spendCapReached = true;
        return;
      }
      const idx = nextIdx;
      if (idx >= prepared.length) return;
      nextIdx += 1;

      const item = prepared[idx];
      activeWorkers += 1;
      if (activeWorkers > maxObservedConcurrency) {
        maxObservedConcurrency = activeWorkers;
      }

      try {
        for (const enabled of item.arms) {
          const arm = enabled ? 'enabled' : 'disabled';
          let continuation;
          try {
            continuation = await runner({
              checkpoint: structuredClone(item.checkpoint),
              ruleId,
              enabled,
              arm,
              prefixEvents: structuredClone(item.prefixEvents),
              prefixSha256: item.prefixSha256,
            });
          } catch (err) {
            continuation = { error: err instanceof Error ? err.message : String(err) };
          }
          if (typeof continuation?.spend_usd === 'number' && Number.isFinite(continuation.spend_usd) && continuation.spend_usd >= 0) {
            cumulativeSpendUsd += continuation.spend_usd;
          }
          resultCache.set(`${idx}:${arm}`, continuation);
        }
        executedFlags[idx] = true;
        if (maxSpendUsd !== null && cumulativeSpendUsd >= maxSpendUsd) {
          spendCapReached = true;
        }
      } finally {
        activeWorkers -= 1;
      }
    }
  }

  const workerCount = Math.min(concurrency, Math.max(1, prepared.length));
  if (maxSpendUsd === 0 && prepared.length > 0) {
    spendCapReached = true;
  } else {
    await Promise.all(Array.from({ length: workerCount }, () => worker()));
  }

  const executedCheckpoints = [];
  const checkpointOriginalIndex = new Map();
  for (let i = 0; i < prepared.length; i += 1) {
    if (executedFlags[i]) {
      checkpointOriginalIndex.set(prepared[i].checkpoint.checkpoint_id, i);
      executedCheckpoints.push(prepared[i].checkpoint);
    } else {
      skippedCheckpointIds.push(prepared[i].checkpoint.checkpoint_id);
    }
  }

  // Delegate scoring & verdict computation to Wave 1 `screenRuleCheckpoints`.
  const screened = await screenRuleCheckpoints({
    ruleId,
    checkpoints: executedCheckpoints,
    runner: async ({ checkpoint, arm }) => {
      const origIdx = checkpointOriginalIndex.get(checkpoint.checkpoint_id);
      return resultCache.get(`${origIdx}:${arm}`);
    },
    evaluateBehavior,
    config,
  });

  // Preserve the exact arm order executed by the parallel worker pool for every checkpoint.
  for (const cpOutcome of screened.checkpoints) {
    const origIdx = checkpointOriginalIndex.get(cpOutcome.checkpoint_id);
    if (origIdx !== undefined) {
      cpOutcome.arm_order = prepared[origIdx].arms.map((e) => (e ? 'enabled' : 'disabled'));
    }
  }

  const elapsedMs = Date.now() - startedAt;
  return {
    ...screened,
    execution: {
      concurrency,
      max_observed_concurrency: maxObservedConcurrency,
      max_spend_usd: maxSpendUsd,
      cumulative_spend_usd: roundTo(cumulativeSpendUsd, 6),
      spend_cap_reached: spendCapReached,
      total_checkpoints: prepared.length,
      executed_checkpoints: executedCheckpoints.length,
      skipped_by_spend_cap: skippedCheckpointIds.length,
      skipped_checkpoint_ids: skippedCheckpointIds,
      elapsed_ms: elapsedMs,
    },
  };
}

/**
 * Derive a unified `keep` / `revise` / `drop` / `not_enough_runs` recommendation
 * from available distillation stage results (draft, silent trial, 1-turn checkpoint screen,
 * and paired full-run analysis).
 *
 * @param {{
 *   ruleId?: string | null,
 *   draft?: object | null,
 *   silentTrial?: object | null,
 *   checkpointScreen?: object | null,
 *   pairedAnalysis?: object | null,
 * }} stages
 */
export function decideRuleLifecycle({
  ruleId = null,
  draft = null,
  silentTrial = null,
  checkpointScreen = null,
  pairedAnalysis = null,
} = {}) {
  const resolvedRuleId =
    ruleId ??
    pairedAnalysis?.candidate_rule_id ??
    checkpointScreen?.rule_id ??
    silentTrial?.rule_id ??
    draft?.rule?.id ??
    'unknown-rule';

  const reasons = [];
  const nextActions = [];
  let recommendation = DISTILL_RECOMMENDATIONS.NOT_ENOUGH_RUNS;
  let stageReached = 'none';

  // 1. Draft validation/lint failure blocks everything until revised.
  if (draft && !draft.ok) {
    stageReached = 'draft';
    recommendation = DISTILL_RECOMMENDATIONS.REVISE;
    reasons.push(...(draft.errors?.length ? draft.errors : ['Draft rule failed validation or anti-contamination checks']));
    nextActions.push('Fix schema, detector, or anti-contamination issues and re-draft before silent trial.');
    return {
      rule_id: resolvedRuleId,
      recommendation,
      stage_reached: stageReached,
      reasons,
      next_actions: nextActions,
    };
  }

  // 2. Paired full-run evidence takes highest precedence when present.
  if (pairedAnalysis) {
    stageReached = 'paired_full_runs';
    const v = pairedAnalysis.verdict;
    reasons.push(...(pairedAnalysis.verdict_reasons ?? []));

    if (v === PAIRED_VERDICTS.BENEFIT) {
      recommendation = DISTILL_RECOMMENDATIONS.KEEP;
      nextActions.push('Approve the `.modulator/pack.json` SHA-256 digest in the trust store and keep the rule active.');
    } else if (v === PAIRED_VERDICTS.HARM) {
      recommendation = DISTILL_RECOMMENDATIONS.DROP;
      nextActions.push('Remove the rule from `.modulator/pack.json` and revoke its digest in the trust store.');
    } else if (v === PAIRED_VERDICTS.RETIRE_NO_PRACTICAL_BENEFIT) {
      recommendation = DISTILL_RECOMMENDATIONS.DROP;
      nextActions.push('Retire the rule — narrow 95% confidence interval rules out practical benefit.');
    } else {
      // Check if pass gain was established cleanly but cost ratio exceeded the ceiling -> revise.
      const p = pairedAnalysis.primary;
      const th = pairedAnalysis.thresholds ?? {};
      const passGainEstablished =
        pairedAnalysis.integrity?.ok === true &&
        p?.pass_difference?.point_estimate >= (th.practical_benefit_margin ?? 0.05) &&
        p?.pass_difference?.ci95?.low > 0;
      const costTooHigh =
        th.max_cpp_ratio != null &&
        p?.cost_comparison?.cpp_ratio_ci95?.available === true &&
        p.cost_comparison.cpp_ratio_ci95.high > th.max_cpp_ratio;

      if (passGainEstablished && costTooHigh) {
        recommendation = DISTILL_RECOMMENDATIONS.REVISE;
        nextActions.push('Pass rate improved, but cost-per-pass exceeded ceiling. Tighten triggers, cooldowns, or message length and re-test.');
      } else {
        recommendation = DISTILL_RECOMMENDATIONS.NOT_ENOUGH_RUNS;
        const needed = pairedAnalysis.precision_guidance?.additional_tasks_needed;
        if (typeof needed === 'number' && needed > 0) {
          nextActions.push(`Run approximately ${needed} additional paired fresh task(s) to reach target CI precision.`);
        } else {
          nextActions.push('Resolve any data integrity gaps and collect additional paired full runs on fresh tasks.');
        }
      }
    }

    return {
      rule_id: resolvedRuleId,
      recommendation,
      stage_reached: stageReached,
      reasons,
      next_actions: nextActions,
    };
  }

  // 3. 1-Turn Checkpoint Screening decision when no paired full runs exist yet.
  if (checkpointScreen) {
    stageReached = 'checkpoint_screen';
    if (checkpointScreen.reason) reasons.push(checkpointScreen.reason);

    if (checkpointScreen.verdict === 'pass') {
      recommendation = DISTILL_RECOMMENDATIONS.NOT_ENOUGH_RUNS;
      reasons.push('1-turn checkpoint screening passed, but paired full runs on fresh tasks are still required before keeping the rule.');
      nextActions.push('Run randomized paired full tasks (candidate enabled vs disabled) and evaluate with analyzePairedRuns().');
    } else if (checkpointScreen.verdict === 'fail') {
      if ((checkpointScreen.new_tool_errors ?? 0) > 0 || (checkpointScreen.conversion_lift ?? 0) < 0) {
        recommendation = DISTILL_RECOMMENDATIONS.DROP;
        nextActions.push('Drop the candidate rule — 1-turn checkpoint screening showed negative conversion lift or new tool errors.');
      } else {
        recommendation = DISTILL_RECOMMENDATIONS.REVISE;
        nextActions.push('Revise trigger specificity or guidance text — next-turn conversion lift fell below the screening threshold.');
      }
    } else {
      recommendation = DISTILL_RECOMMENDATIONS.NOT_ENOUGH_RUNS;
      if (checkpointScreen.execution?.spend_cap_reached) {
        reasons.push(`Screening stopped early at spend cap ($${checkpointScreen.execution.max_spend_usd}).`);
      }
      nextActions.push('Collect additional valid pre-trigger baseline miss checkpoints and rerun screening.');
    }

    return {
      rule_id: resolvedRuleId,
      recommendation,
      stage_reached: stageReached,
      reasons,
      next_actions: nextActions,
    };
  }

  // 4. Silent trial decision when neither screening nor paired runs exist yet.
  if (silentTrial) {
    stageReached = 'silent_trial';
    reasons.push(...(silentTrial.reasons ?? []));

    switch (silentTrial.verdict) {
      case SILENT_TRIAL_VERDICTS.ADVANCE:
        recommendation = DISTILL_RECOMMENDATIONS.NOT_ENOUGH_RUNS;
        nextActions.push('Silent trial passed all gates; advance to 1-turn checkpoint screening on saved baseline misses.');
        break;
      case SILENT_TRIAL_VERDICTS.RETIRE_HIGH_BASELINE:
      case SILENT_TRIAL_VERDICTS.LOW_HEADROOM:
        recommendation = DISTILL_RECOMMENDATIONS.DROP;
        nextActions.push('Drop or retire the rule — silent trial showed insufficient headroom.');
        break;
      case SILENT_TRIAL_VERDICTS.REVISE_OBSERVABILITY:
      case SILENT_TRIAL_VERDICTS.REVISE_FALSE_POSITIVES:
      case SILENT_TRIAL_VERDICTS.INTERFERENCE_DETECTED:
        recommendation = DISTILL_RECOMMENDATIONS.REVISE;
        nextActions.push('Revise detector triggers, adapter observations, or observer isolation before advancing.');
        break;
      default:
        recommendation = DISTILL_RECOMMENDATIONS.NOT_ENOUGH_RUNS;
        nextActions.push('Observe additional local development sessions in silent mode before evaluating.');
        break;
    }

    return {
      rule_id: resolvedRuleId,
      recommendation,
      stage_reached: stageReached,
      reasons,
      next_actions: nextActions,
    };
  }

  reasons.push('No silent trial, checkpoint screening, or paired full-run evidence supplied.');
  nextActions.push('Start with a silent trial via runSilentTrial().');
  return {
    rule_id: resolvedRuleId,
    recommendation,
    stage_reached: stageReached,
    reasons,
    next_actions: nextActions,
  };
}

/**
 * End-to-end orchestrator for the local distillation lifecycle:
 *   1. Silent trial via `createEngine({ silentObserverRules })` (if `silentEvents` provided)
 *   2. Parallel 1-turn checkpoint screening via `screenRuleCheckpoints` (if `checkpointRunner` provided)
 *   3. Paired full-run analysis via `analyzePairedRuns` (if `pairedRuns` or `pairedPairs` provided)
 *   4. Structured `keep` | `revise` | `drop` | `not_enough_runs` recommendation.
 *
 * @param {{
 *   candidateRule: import('../contracts/types.mjs').RuleDefinition | object,
 *   draft?: object | null,
 *   activePacks?: import('../contracts/types.mjs').RulePack[],
 *   approvedTeamDigests?: string[],
 *   registry?: import('../contracts/types.mjs').RegistryInterface,
 *   capabilities?: import('../contracts/types.mjs').AdapterCapabilities | Record<string, boolean>,
 *   silentEvents?: import('../contracts/types.mjs').ModulatorEvent[] | null,
 *   silentConfig?: object,
 *   checkpoints?: object[] | null,
 *   checkpointEvents?: import('../contracts/types.mjs').ModulatorEvent[] | null,
 *   checkpointRecords?: import('../contracts/types.mjs').InterventionRecord[] | null,
 *   checkpointTriggerPredicate?: ((event: object, prefixEvents: object[]) => boolean) | null,
 *   checkpointExtractConfig?: object,
 *   checkpointRunner?: ((input: object) => Promise<object> | object) | null,
 *   evaluateBehavior?: ((input: object) => boolean | object) | null,
 *   concurrency?: number,
 *   maxSpendUsd?: number | null,
 *   screenConfig?: object,
 *   pairedRuns?: object[] | null,
 *   pairedPairs?: object[] | null,
 *   pairedConfig?: object,
 *   runAllStages?: boolean,
 * }} options
 */
export async function runDistillationLifecycle({
  candidateRule,
  draft = null,
  activePacks = [],
  approvedTeamDigests = [],
  registry = createDefaultRegistry(),
  capabilities = DEFAULT_CAPABILITIES,
  silentEvents = null,
  silentConfig = {},
  checkpoints = null,
  checkpointEvents = null,
  checkpointRecords = null,
  checkpointTriggerPredicate = null,
  checkpointExtractConfig = {},
  checkpointRunner = null,
  evaluateBehavior = null,
  concurrency = 4,
  maxSpendUsd = null,
  screenConfig = {},
  pairedRuns = null,
  pairedPairs = null,
  pairedConfig = {},
  runAllStages = false,
} = {}) {
  const effectiveCandidateRule = candidateRule ?? draft?.rule ?? null;
  const ruleObj = effectiveCandidateRule && Object.hasOwn(effectiveCandidateRule, 'rule')
    ? effectiveCandidateRule.rule
    : effectiveCandidateRule;
  const draftBlocked = Boolean(draft && !draft.ok && !runAllStages);
  const ruleId = ruleObj?.id ?? (draftBlocked ? (draft?.cluster_id ?? 'invalid-draft') : null);

  if (!ruleId) {
    throw new TypeError('runDistillationLifecycle: expected "candidateRule" (or "draft.rule") with a valid string "id"');
  }

  let silentTrial = null;
  let extractedCheckpoints = null;
  let checkpointScreen = null;
  let pairedAnalysis = null;

  // Stage 1: Silent trial
  if (Array.isArray(silentEvents) && !draftBlocked) {
    silentTrial = runSilentTrial({
      events: silentEvents,
      candidateRule: effectiveCandidateRule,
      activePacks,
      approvedTeamDigests,
      registry,
      capabilities,
      ...silentConfig,
    });
  }

  const silentBlocked = silentTrial && !silentTrial.passed && !runAllStages;

  // Stage 2: 1-turn checkpoint screening
  if (typeof checkpointRunner === 'function' && !draftBlocked && !silentBlocked) {
    let cpList = Array.isArray(checkpoints) ? checkpoints : null;
    if (!cpList) {
      const sourceEvents = Array.isArray(checkpointEvents)
        ? checkpointEvents
        : Array.isArray(silentEvents)
          ? silentEvents
          : null;
      const sourceRecords = Array.isArray(checkpointRecords)
        ? checkpointRecords
        : silentTrial?.observer_records ?? null;
      if (sourceEvents && (sourceRecords || typeof checkpointTriggerPredicate === 'function')) {
        extractedCheckpoints = extractCheckpoints({
          events: sourceEvents,
          records: sourceRecords,
          ruleId,
          triggerPredicate: checkpointTriggerPredicate,
          config: checkpointExtractConfig,
        });
        cpList = extractedCheckpoints.checkpoints;
      }
    }

    if (Array.isArray(cpList)) {
      checkpointScreen = await runParallelCheckpointScreen({
        ruleId,
        checkpoints: cpList,
        runner: checkpointRunner,
        evaluateBehavior,
        concurrency,
        maxSpendUsd,
        config: screenConfig,
      });
    }
  }

  const screenBlocked = checkpointScreen && !checkpointScreen.passed && !runAllStages;

  // Stage 3: Paired full runs
  if ((Array.isArray(pairedRuns) || Array.isArray(pairedPairs)) && !draftBlocked && !silentBlocked && !screenBlocked) {
    pairedAnalysis = analyzePairedRuns({
      runs: pairedRuns ?? undefined,
      pairs: pairedPairs ?? undefined,
      armA: pairedConfig.armA ?? 'enabled',
      armB: pairedConfig.armB ?? 'disabled',
      candidateRuleId: ruleId,
      config: pairedConfig,
    });
  }

  const decision = decideRuleLifecycle({
    ruleId,
    draft,
    silentTrial,
    checkpointScreen,
    pairedAnalysis,
  });

  return {
    ...decision,
    stages: {
      draft,
      silent_trial: silentTrial,
      extracted_checkpoints: extractedCheckpoints,
      checkpoint_screen: checkpointScreen,
      paired_analysis: pairedAnalysis,
    },
  };
}

/**
 * Render a concise plain-English Markdown summary of a distillation lifecycle decision.
 */
export function renderLifecycleSummaryMarkdown(result) {
  const lines = [
    `# Local Distillation Decision: \`${result.rule_id}\``,
    '',
    `- **Recommendation:** \`${result.recommendation}\``,
    `- **Stage reached:** \`${result.stage_reached}\``,
    ...result.reasons.map((r) => `- **Reason:** ${r}`),
    '',
  ];

  if (result.next_actions?.length) {
    lines.push('## Next Actions');
    lines.push('');
    for (const action of result.next_actions) {
      lines.push(`- ${action}`);
    }
    lines.push('');
  }

  const st = result.stages?.silent_trial;
  if (st) {
    lines.push('## Stage 1: Silent Trial');
    lines.push('');
    lines.push(
      `- Verdict: \`${st.verdict}\` | Non-interference: ${st.non_interference.ok ? 'PASS' : 'FAIL'} | Opportunities: ${st.metrics.opportunities} across ${st.metrics.triggered_sessions}/${st.metrics.total_sessions} session(s)`,
    );
    lines.push('');
  }

  const cs = result.stages?.checkpoint_screen;
  if (cs) {
    lines.push('## Stage 2: 1-Turn Checkpoint Screening');
    lines.push('');
    lines.push(
      `- Verdict: \`${cs.verdict}\` | Valid: ${cs.valid_checkpoints}/${cs.checkpoint_count} | Conversion lift: ${cs.conversion_lift == null ? 'n/a' : `${cs.conversion_lift >= 0 ? '+' : ''}${(cs.conversion_lift * 100).toFixed(1)} pp`} | New tool errors: ${cs.new_tool_errors}`,
    );
    if (cs.execution) {
      lines.push(
        `- Execution: concurrency=${cs.execution.concurrency}, spent=$${cs.execution.cumulative_spend_usd.toFixed(4)}${cs.execution.max_spend_usd != null ? ` / cap $${cs.execution.max_spend_usd.toFixed(4)}` : ''}${cs.execution.spend_cap_reached ? ' (SPEND CAP REACHED)' : ''}`,
      );
    }
    lines.push('');
  }

  const pa = result.stages?.paired_analysis;
  if (pa) {
    lines.push('## Stage 3: Paired Full Runs');
    lines.push('');
    lines.push(
      `- Verdict: \`${pa.verdict}\` (Section 4.6 rule #${pa.verdict_order}) | Tasks: ${pa.primary?.tasks_count ?? 0}`,
    );
    lines.push('');
  }

  return `${lines.join('\n')}`;
}
