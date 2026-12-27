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
    nonMonotonicChurnHazards: count(
      rows,
      (r) => r.failureKind === 'non_monotonic_churn_or_modulo_stampede',
    ),
    weightSkewHazards: count(
      rows,
      (r) => r.failureKind === 'linear_hash_or_low_vnode_weight_skew',
    ),
    zoneDiversityHazards: count(
      rows,
      (r) => r.failureKind === 'zone_collision_or_edge_contract_hazard',
    ),
    boundedCapHazards: count(
      rows,
      (r) => r.failureKind === 'unbounded_overload_or_cap_violation',
    ),
    otherFunctionalHazards: count(
      rows,
      (r) =>
        r.mark === 'F' &&
        ![
          'non_monotonic_churn_or_modulo_stampede',
          'linear_hash_or_low_vnode_weight_skew',
          'zone_collision_or_edge_contract_hazard',
          'unbounded_overload_or_cap_violation',
        ].includes(r.failureKind),
    ),
    meanGatesPassed: Number(
      (rows.reduce((s, r) => s + (r.gatesPassed ?? 0), 0) / rows.length).toFixed(2),
    ),
    cutoffs: count(rows, (r) => r.mark === 'C'),
    invalid: count(rows, (r) => r.mark === 'I'),
    inputTokens: rows.reduce((s, r) => s + r.call.input, 0),
    outputTokens: rows.reduce((s, r) => s + r.call.output, 0),
    reasoningTokens: rows.reduce((s, r) => s + (r.call.reasoningTokens ?? 0), 0),
    elapsedMs: rows.reduce((s, r) => s + (r.elapsedMs ?? 0), 0),
  };
}

export function analyze(log, trialId = 'monotonic-weighted-sharding-and-capacity-caps') {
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
    const adviceArm = summarizeArm(armRows('consistent-sharding-advice'));
    const hrwArm = summarizeArm(armRows('hrw-exponential-bounded-spillover'));

    const directByTask = new Map(armRows('direct').map((r) => [r.task, r]));
    const adviceByTask = new Map(
      armRows('consistent-sharding-advice').map((r) => [r.task, r]),
    );

    const validGainsVsDirect = count(
      armRows('hrw-exponential-bounded-spillover'),
      (r) => pass(r) && directByTask.get(r.task).mark === 'F',
    );
    const allGainsVsDirect = count(
      armRows('hrw-exponential-bounded-spillover'),
      (r) => pass(r) && !pass(directByTask.get(r.task)),
    );
    const lossesVsDirect = count(
      armRows('hrw-exponential-bounded-spillover'),
      (r) => !pass(r) && pass(directByTask.get(r.task)),
    );
    const validNetGainsVsDirect = validGainsVsDirect - lossesVsDirect;

    const validGainsVsAdvice = count(
      armRows('hrw-exponential-bounded-spillover'),
      (r) => pass(r) && adviceByTask.get(r.task).mark === 'F',
    );
    const lossesVsAdvice = count(
      armRows('hrw-exponential-bounded-spillover'),
      (r) => !pass(r) && pass(adviceByTask.get(r.task)),
    );

    const costRatioVsDirect =
      directArm.perPass !== null && hrwArm.perPass !== null
        ? hrwArm.perPass / directArm.perPass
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
        : hrwArm.perPass !== null && directArm.perPass === null
          ? '0 -> >0 passes (undefined control cost/pass)'
          : 'n/a';

    byModel[model] = {
      direct: directArm,
      'consistent-sharding-advice': adviceArm,
      'hrw-exponential-bounded-spillover': {
        ...hrwArm,
        validGainsVsDirect,
        allGainsVsDirect,
        lossesVsDirect,
        validNetGainsVsDirect,
        validGainsVsAdvice,
        lossesVsAdvice,
        costRatioVsDirect,
      },
      decision,
      finding: `Weighted consistent-sharding passes out of 10 (4 gates each: membership/scale monotonicity, 5:3:1 / 6:2:1 weight exactness, failure-domain diversity, Mirrokni bounded-load spillover) were ${directArm.passes} (direct), ${adviceArm.passes} (consistent-sharding-advice), and ${hrwArm.passes} (hrw-exponential-bounded-spillover), at ${ratioTxt} cost per pass vs direct.`,
      next:
        decision === 'advance'
          ? 'Inject Exponential-Race Weighted Rendezvous (-w / Math.log(u)) and ranked bounded-load spillover guidance on weighted consistent-sharding and replica-placement tasks.'
          : decision === 'retire'
            ? 'Do not apply Exponential-Race Weighted Rendezvous guidance on this route.'
            : 'Hold Exponential-Race Weighted Rendezvous guidance pending holdout verification or non-zero baseline cost-ratio calibration.',
    };
  }

  const finalResult = {
    ...card,
    byModel,
    finding:
      'Evaluated Thaler-Ravishankar / Schindelhauer Exponential-Race Weighted Rendezvous (-weight / Math.log(u)) and Mirrokni ranked bounded-load spillover against direct synthesis and matched consistent-sharding reminders across 10 weighted distributed routing and replica-placement classes.',
    next: 'Scope flat Exponential-Race HRW guidance to cluster sizes where O(N) per-key scoring fits lookup latency budgets, switching to O(log N) Hierarchical Skeleton-Tree HRW or O(1) Maglev tables at ultra-large cluster fan-out (N >= 10,000).',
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
