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
    leftRecursionHazards: count(
      rows,
      (r) => r.failureKind === 'left_recursion_or_basic_cfg_hazard',
    ),
    nullableBlindspotHazards: count(
      rows,
      (r) => r.failureKind === 'late_predicted_or_chained_nullable_blindspot',
    ),
    unitCycleOrContractHazards: count(
      rows,
      (r) => r.failureKind === 'unit_cycle_or_diagnostic_contract_error',
    ),
    ambiguousTimeoutHazards: count(
      rows,
      (r) =>
        r.failureKind === 'exponential_backtracking_or_duplicate_item_timeout' ||
        r.failureKind === 'infinite_loop_or_timeout',
    ),
    otherFunctionalHazards: count(
      rows,
      (r) =>
        r.mark === 'F' &&
        ![
          'left_recursion_or_basic_cfg_hazard',
          'late_predicted_or_chained_nullable_blindspot',
          'unit_cycle_or_diagnostic_contract_error',
          'exponential_backtracking_or_duplicate_item_timeout',
          'infinite_loop_or_timeout',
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

export function analyze(log, trialId = 'general-cfg-nullable-earley-chart-parsing') {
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
    const adviceArm = summarizeArm(armRows('general-cfg-chart-parsing-advice'));
    const earleyArm = summarizeArm(armRows('aycock-horspool-earley-chart'));

    const directByTask = new Map(armRows('direct').map((r) => [r.task, r]));
    const adviceByTask = new Map(
      armRows('general-cfg-chart-parsing-advice').map((r) => [r.task, r]),
    );

    const validGainsVsDirect = count(
      armRows('aycock-horspool-earley-chart'),
      (r) => pass(r) && directByTask.get(r.task).mark === 'F',
    );
    const allGainsVsDirect = count(
      armRows('aycock-horspool-earley-chart'),
      (r) => pass(r) && !pass(directByTask.get(r.task)),
    );
    const lossesVsDirect = count(
      armRows('aycock-horspool-earley-chart'),
      (r) => !pass(r) && pass(directByTask.get(r.task)),
    );
    const validNetGainsVsDirect = validGainsVsDirect - lossesVsDirect;

    const validGainsVsAdvice = count(
      armRows('aycock-horspool-earley-chart'),
      (r) => pass(r) && adviceByTask.get(r.task).mark === 'F',
    );
    const lossesVsAdvice = count(
      armRows('aycock-horspool-earley-chart'),
      (r) => !pass(r) && pass(adviceByTask.get(r.task)),
    );

    const costRatioVsDirect =
      directArm.perPass !== null && earleyArm.perPass !== null
        ? earleyArm.perPass / directArm.perPass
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
        : earleyArm.perPass !== null && directArm.perPass === null
          ? '0 -> >0 passes (undefined control cost/pass)'
          : 'n/a';

    byModel[model] = {
      direct: directArm,
      'general-cfg-chart-parsing-advice': adviceArm,
      'aycock-horspool-earley-chart': {
        ...earleyArm,
        validGainsVsDirect,
        allGainsVsDirect,
        lossesVsDirect,
        validNetGainsVsDirect,
        validGainsVsAdvice,
        lossesVsAdvice,
        costRatioVsDirect,
      },
      decision,
      finding: `Runtime CFG chart passes out of 10 (4 gates each: left recursion, Aycock-Horspool chained/late epsilon nullability, hidden-nullable unit cycles & prefix contract, ambiguous cubic scale) were ${directArm.passes} (direct), ${adviceArm.passes} (general-cfg-chart-parsing-advice), and ${earleyArm.passes} (aycock-horspool-earley-chart), at ${ratioTxt} cost per pass vs direct.`,
      next:
        decision === 'advance'
          ? 'Inject Aycock-Horspool nullable-precomputed Earley chart and origin < k completion guidance on arbitrary runtime Context-Free Grammar engines.'
          : decision === 'retire'
            ? 'Do not apply Aycock-Horspool Earley chart guidance on this route.'
            : 'Hold Aycock-Horspool Earley chart guidance pending holdout verification or non-zero baseline cost-ratio calibration.',
    };
  }

  const finalResult = {
    ...card,
    byModel,
    finding:
      'Evaluated Earley (1970) + Aycock & Horspool (2002) nullable-precomputed Earley chart parsing against direct synthesis and 1-sentence dynamic-programming chart advice across 10 runtime Context-Free Grammar engines.',
    next: 'Scope Aycock-Horspool Earley chart guidance to arbitrary data-driven runtime CFGs (with left recursion, epsilon rules, or ambiguity), routing static operator-precedence expression grammars to linear-time Pratt TDOP.',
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
