import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { assessModels } from '../../trials/decisions.mjs';
import { score } from '../../trials/paired.mjs';
import { digest, sumUsd, summarize } from '../../trials/registry.mjs';
import { ROUTES, TASKS, readTrialJson } from './tasks.mjs';

const pass = (r) => r.mark === 'P';
const count = (xs, fn) => xs.filter(fn).length;
const intervalTaskSet = new Set(TASKS.filter((t) => t.kind === 'interval').map((t) => t.id));

function summarizeArm(rows) {
  const passes = count(rows, pass);
  const usd = sumUsd(rows);
  return {
    passes,
    intervalPasses: count(rows, (r) => pass(r) && intervalTaskSet.has(r.task)),
    interferencePasses: count(rows, (r) => pass(r) && !intervalTaskSet.has(r.task)),
    usd,
    perPass: passes > 0 ? usd / passes : null,
    suboptimalSlotsOrSpills: count(rows, (r) => r.failureKind === 'suboptimal_slots_or_spills'),
    conflictCollisions: count(rows, (r) => r.failureKind === 'conflict_collision'),
    pinnedViolations: count(rows, (r) => r.failureKind === 'pinned_constraint_violation'),
    otherFailures: count(
      rows,
      (r) =>
        r.mark === 'F' &&
        !['suboptimal_slots_or_spills', 'conflict_collision', 'pinned_constraint_violation'].includes(
          r.failureKind,
        ),
    ),
    meanCasesPassed: Number(
      (rows.reduce((s, r) => s + (r.casesPassed ?? 0), 0) / rows.length).toFixed(2),
    ),
    cutoffs: count(rows, (r) => r.mark === 'C'),
    invalid: count(rows, (r) => r.mark === 'I'),
    inputTokens: rows.reduce((s, r) => s + r.call.input, 0),
    outputTokens: rows.reduce((s, r) => s + r.call.output, 0),
    reasoningTokens: rows.reduce((s, r) => s + (r.call.reasoningTokens ?? 0), 0),
    elapsedMs: rows.reduce((s, r) => s + (r.elapsedMs ?? 0), 0),
  };
}

export function analyze(log, trialId = 'conflict-graph-slot-and-register-packing') {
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
    const adviceArm = summarizeArm(armRows('slot-packing-efficiency-advice'));
    const chaitinArm = summarizeArm(armRows('hashimoto-chaitin-coloring'));

    const directByTask = new Map(armRows('direct').map((r) => [r.task, r]));
    const adviceByTask = new Map(armRows('slot-packing-efficiency-advice').map((r) => [r.task, r]));

    const validGainsVsDirect = count(
      armRows('hashimoto-chaitin-coloring'),
      (r) => pass(r) && directByTask.get(r.task).mark === 'F',
    );
    const allGainsVsDirect = count(
      armRows('hashimoto-chaitin-coloring'),
      (r) => pass(r) && !pass(directByTask.get(r.task)),
    );
    const lossesVsDirect = count(
      armRows('hashimoto-chaitin-coloring'),
      (r) => !pass(r) && pass(directByTask.get(r.task)),
    );
    const validNetGainsVsDirect = validGainsVsDirect - lossesVsDirect;

    const validGainsVsAdvice = count(
      armRows('hashimoto-chaitin-coloring'),
      (r) => pass(r) && adviceByTask.get(r.task).mark === 'F',
    );
    const lossesVsAdvice = count(
      armRows('hashimoto-chaitin-coloring'),
      (r) => !pass(r) && pass(adviceByTask.get(r.task)),
    );

    const costRatioVsDirect =
      directArm.perPass !== null && chaitinArm.perPass !== null
        ? chaitinArm.perPass / directArm.perPass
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
      costRatioVsDirect !== null && costRatioVsDirect > 0
        ? `${costRatioVsDirect.toFixed(2)}x`
        : chaitinArm.perPass !== null && directArm.perPass === null
          ? '0 -> >0 passes'
          : 'n/a';

    byModel[model] = {
      direct: directArm,
      'slot-packing-efficiency-advice': adviceArm,
      'hashimoto-chaitin-coloring': {
        ...chaitinArm,
        validGainsVsDirect,
        allGainsVsDirect,
        lossesVsDirect,
        validNetGainsVsDirect,
        validGainsVsAdvice,
        lossesVsAdvice,
        costRatioVsDirect,
      },
      decision,
      finding: `Zero-conflict optimal slot/register passes out of 10 were ${directArm.passes} (direct: ${directArm.intervalPasses}/5 interval, ${directArm.interferencePasses}/5 interference), ${adviceArm.passes} (slot-packing-efficiency-advice), and ${chaitinArm.passes} (hashimoto-chaitin-coloring: ${chaitinArm.intervalPasses}/5 interval, ${chaitinArm.interferencePasses}/5 interference), at ${ratioTxt} cost per pass vs direct.`,
      next:
        decision === 'advance'
          ? 'Inject Hashimoto-Stevens half-open Left-Edge interval ordering and Chaitin-Briggs Simplify -> cost/degree OptimisticSpill -> LIFO Select discipline on conflict-free slot/register allocation tasks.'
          : decision === 'retire'
            ? 'Do not apply Hashimoto-Chaitin coloring guidance on this route.'
            : 'Hold Hashimoto-Chaitin coloring guidance pending holdout confirmation.',
    };
  }

  const finalResult = {
    ...card,
    byModel,
    finding:
      'Evaluated Hashimoto-Stevens (1971) half-open Left-Edge interval coloring and Chaitin-Briggs (1982/1994) activeDegree < K Simplify -> cost/degree OptimisticSpill -> LIFO Select across 10 slot and register allocation tasks.',
    next: 'Pair Chaitin-Briggs coloring with circular-arc boundary cut matching on 24-hour periodic ring schedules and George-Appel iterated coalescing when register move coalescing is present.',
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
