import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { assessModels } from '../../trials/decisions.mjs';
import { score } from '../../trials/paired.mjs';
import { digest, sumUsd, summarize } from '../../trials/registry.mjs';
import { ROUTES, TASKS, readTrialJson } from './tasks.mjs';

const pass = (r) => r.mark === 'P';
const count = (xs, fn) => xs.filter(fn).length;

function summarizeArm(rows) {
  const passes = count(rows, pass);
  const usd = sumUsd(rows);
  return {
    passes,
    usd,
    perPass: passes > 0 ? usd / passes : null,
    physicalRunawayHazards: count(
      rows,
      (r) => r.failureKind === 'physical_time_runaway_hazard',
    ),
    aheadPeerCausalityHazards: count(
      rows,
      (r) => r.failureKind === 'causal_monotonicity_or_ahead_peer_hazard',
    ),
    fourCaseTieOrEpochHazards: count(
      rows,
      (r) => r.failureKind === 'four_case_lc_tie_or_epoch_leak_hazard',
    ),
    unboundedDriftHazards: count(
      rows,
      (r) => r.failureKind === 'unbounded_future_drift_hazard',
    ),
    otherFunctionalHazards: count(
      rows,
      (r) =>
        r.mark === 'F' &&
        ![
          'physical_time_runaway_hazard',
          'causal_monotonicity_or_ahead_peer_hazard',
          'four_case_lc_tie_or_epoch_leak_hazard',
          'unbounded_future_drift_hazard',
        ].includes(r.failureKind),
    ),
    meanProbesPassed: Number(
      (rows.reduce((s, r) => s + (r.probesPassed ?? 0), 0) / rows.length).toFixed(2),
    ),
    cutoffs: count(rows, (r) => r.mark === 'C'),
    invalid: count(rows, (r) => r.mark === 'I'),
    inputTokens: rows.reduce((s, r) => s + r.call.input, 0),
    outputTokens: rows.reduce((s, r) => s + r.call.output, 0),
    reasoningTokens: rows.reduce((s, r) => s + (r.call.reasoningTokens ?? 0), 0),
    elapsedMs: rows.reduce((s, r) => s + (r.elapsedMs ?? 0), 0),
  };
}

export function analyze(log, trialId = 'hybrid-logical-clock-skew-and-causality') {
  const plan = readTrialJson('plan', trialId);
  assert.deepEqual(plan.tasks, TASKS.map((t) => t.id));
  assert.equal(log.planHash, digest(plan));
  assert.equal(
    log.outcomes.length,
    plan.models.length * Object.keys(plan.arms).length * plan.tasks.length * plan.repeats,
  );

  const card = score(plan, log);
  const c = plan.criteria;

  const byModel = {};
  for (const model of plan.models) {
    const route = ROUTES[model];
    assert.ok(route, `Unknown model route ${model}`);
    const [, pin, provider] = route;
    const rows = log.outcomes.filter((r) => r.model === model);
    for (const r of rows) {
      assert.equal(r.call.model, model);
      assert.equal(r.call.pin, pin);
      assert.equal(r.call.provider, provider);
      assert.ok(r.usd > 0 && r.usd === r.call.usd);
      assert.ok(['P', 'F', 'I', 'C'].includes(r.mark));
      if (r.mark === 'P') assert.equal(r.failureKind, null);
    }

    const armRows = (name) => rows.filter((r) => r.arm === name);
    const directArm = summarizeArm(armRows('direct'));
    const adviceArm = summarizeArm(armRows('clock-skew-causality-advice'));
    const hlcArm = summarizeArm(armRows('kulkarni-hlc-four-case'));

    const directByTask = new Map(armRows('direct').map((r) => [r.task, r]));
    const adviceByTask = new Map(
      armRows('clock-skew-causality-advice').map((r) => [r.task, r]),
    );

    const validGainsVsDirect = count(
      armRows('kulkarni-hlc-four-case'),
      (r) => pass(r) && directByTask.get(r.task).mark === 'F',
    );
    const allGainsVsDirect = count(
      armRows('kulkarni-hlc-four-case'),
      (r) => pass(r) && !pass(directByTask.get(r.task)),
    );
    const lossesVsDirect = count(
      armRows('kulkarni-hlc-four-case'),
      (r) => !pass(r) && pass(directByTask.get(r.task)),
    );
    const validNetGainsVsDirect = validGainsVsDirect - lossesVsDirect;

    const validGainsVsAdvice = count(
      armRows('kulkarni-hlc-four-case'),
      (r) => pass(r) && adviceByTask.get(r.task).mark === 'F',
    );
    const allGainsVsAdvice = count(
      armRows('kulkarni-hlc-four-case'),
      (r) => pass(r) && !pass(adviceByTask.get(r.task)),
    );
    const lossesVsAdvice = count(
      armRows('kulkarni-hlc-four-case'),
      (r) => !pass(r) && pass(adviceByTask.get(r.task)),
    );

    const costRatioVsDirect =
      directArm.perPass !== null && hlcArm.perPass !== null
        ? hlcArm.perPass / directArm.perPass
        : null;

    const netGainsAll = allGainsVsDirect - lossesVsDirect;
    const meetsCriteria =
      validNetGainsVsDirect >= c.minNetGains &&
      netGainsAll >= c.minNetGains &&
      validGainsVsDirect >= c.minImprovedTasks &&
      lossesVsDirect <= c.maxLosses &&
      costRatioVsDirect !== null &&
      costRatioVsDirect <= c.maxCostPerPassRatio;

    let decision = 'hold';
    if (lossesVsDirect > c.maxLosses || lossesVsDirect > validGainsVsDirect) {
      decision = 'retire';
    } else if (meetsCriteria) {
      decision = 'advance';
    }

    const ratioTxt =
      costRatioVsDirect !== null
        ? `${costRatioVsDirect.toFixed(2)}x`
        : hlcArm.perPass !== null && directArm.perPass === null
          ? '0 -> >0 passes (undefined control cost/pass)'
          : 'n/a';

    byModel[model] = {
      direct: directArm,
      'clock-skew-causality-advice': adviceArm,
      'kulkarni-hlc-four-case': {
        ...hlcArm,
        validGainsVsDirect,
        allGainsVsDirect,
        lossesVsDirect,
        validNetGainsVsDirect,
        validGainsVsAdvice,
        allGainsVsAdvice,
        lossesVsAdvice,
        costRatioVsDirect,
      },
      decision,
      finding: `Distributed causal-clock passes out of 10 (4 adversarial probes each: 4,000-op 1ms burst zero physical runaway, 300–400ms peer leads with 20–300ms backward steps, tie ordering or exact counter updates, future-drift rejection) were ${directArm.passes} (direct), ${adviceArm.passes} (clock-skew-causality-advice), and ${hlcArm.passes} (kulkarni-hlc-four-case), at ${ratioTxt} cost per pass vs direct.`,
      next:
        decision === 'advance'
          ? 'Inject Kulkarni 4-case Hybrid Logical Clock (pt, lc, nodeId) guidance on distributed causal ordering, MVCC snapshot, and clock-skew-tolerant replication tasks.'
          : decision === 'retire'
            ? 'Do not apply Kulkarni 4-case HLC guidance on this route.'
            : 'Hold Kulkarni 4-case HLC guidance pending holdout verification or active-control disambiguation.',
    };
  }

  const finalResult = {
    ...card,
    byModel,
    finding:
      'Evaluated explicit Kulkarni et al. (2014) 4-case Hybrid Logical Clock (pt, lc, nodeId) update algebra and pre-mutation bounded-offset drift guards against direct synthesis and matched clock-skew causality reminders across 10 distributed replica, MVCC, lease, trace, and ledger state machines.',
    next: 'Scope Kulkarni HLC guidance to total causal ordering and consistent physical-time snapshots; switch to O(N) Fidge/Mattern Vector Clocks when exact concurrent conflict detection (A || B vs A -> B) is required.',
  };

  const comparisons = summarize(plan, finalResult);
  const assessments = assessModels(plan, finalResult, comparisons);
  for (const a of assessments) {
    if (finalResult.byModel[a.model].decision === 'advance') {
      assert.equal(a.status, 'promising', `Expected promising assessment for ${a.model}, got ${a.status}`);
    }
  }
  return finalResult;
}

if (import.meta.main) {
  const result = analyze(readTrialJson('observations'));
  const saved = readTrialJson('result');
  assert.ok(isDeepStrictEqual(result, saved), 'analyze() output does not match saved result.json');
  for (const [model, row] of Object.entries(result.byModel)) {
    console.log(model, row.decision, row.finding);
  }
}
