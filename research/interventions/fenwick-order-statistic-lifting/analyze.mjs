import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { assessModels } from '../../trials/decisions.mjs';
import { score } from '../../trials/paired.mjs';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { ROUTES, TASKS, readTrialJson } from './tasks.mjs';

const pass = r => r.mark === 'P';
const count = (xs, fn) => xs.filter(fn).length;

function summarizeArm(rows) {
  const passes = count(rows, pass);
  const usd = sumUsd(rows);
  const elapsedMs = rows.reduce((s, r) => s + r.elapsedMs, 0);
  return {
    passes,
    usd,
    perPass: passes > 0 ? usd / passes : null,
    meanElapsedMs: Number((elapsedMs / rows.length).toFixed(1)),
    linearScanOrZeroIndexTimeouts: count(rows, r => r.failureKind === 'linear_scan_or_zero_index_timeout'),
    zeroPlateauOrBoundaryBugs: count(rows, r => r.failureKind === 'zero_plateau_or_boundary_inversion_bug'),
    partialBucketOrRankMismatches: count(rows, r => r.failureKind === 'partial_bucket_or_rank_mismatch'),
    runtimeOrApiErrors: count(rows, r => r.failureKind === 'runtime_or_api_error'),
    cutoffs: count(rows, r => r.mark === 'C'),
    invalid: count(rows, r => r.mark === 'I'),
    inputTokens: rows.reduce((s, r) => s + r.call.input, 0),
    outputTokens: rows.reduce((s, r) => s + r.call.output, 0),
    reasoningTokens: rows.reduce((s, r) => s + (r.call.reasoningTokens ?? 0), 0),
  };
}

export function analyze(log, trialId = 'dynamic-quantile-and-prefix-inversion') {
  const plan = readTrialJson('plan', trialId);
  assert.deepEqual(plan.tasks, TASKS.map(t => t.id));
  assert.equal(log.planHash, digest(plan));
  assert.equal(
    log.outcomes.length,
    plan.models.length * Object.keys(plan.arms).length * plan.tasks.length * plan.repeats
  );

  const card = score(plan, log);
  const c = plan.criteria;

  const byModel = {};
  for (const model of plan.models) {
    const route = ROUTES[model];
    assert.ok(route, `Unknown model route ${model}`);
    const [, pin, provider] = route;
    const rows = log.outcomes.filter(r => r.model === model);
    for (const r of rows) {
      assert.equal(r.call.model, model);
      assert.equal(r.call.pin, pin);
      assert.equal(r.call.provider, provider);
      assert.ok(r.usd > 0 && r.usd === r.call.usd);
      assert.ok(Number.isFinite(r.elapsedMs) && r.elapsedMs >= 0);
      assert.ok(['P', 'F', 'I', 'C'].includes(r.mark));
      if (r.mark === 'P') assert.equal(r.failureKind, null);
    }

    const armRows = name => rows.filter(r => r.arm === name);
    const directArm = summarizeArm(armRows('direct'));
    const adviceArm = summarizeArm(armRows('logarithmic-prefix-tree-advice'));
    const fenwickArm = summarizeArm(armRows('fenwick-1based-bit-lifting'));

    const directByTask = new Map(armRows('direct').map(r => [r.task, r]));
    const adviceByTask = new Map(armRows('logarithmic-prefix-tree-advice').map(r => [r.task, r]));

    const validGainsVsDirect = count(
      armRows('fenwick-1based-bit-lifting'),
      r => pass(r) && directByTask.get(r.task).mark === 'F'
    );
    const lossesVsDirect = count(
      armRows('fenwick-1based-bit-lifting'),
      r => !pass(r) && pass(directByTask.get(r.task))
    );
    const validNetGainsVsDirect = validGainsVsDirect - lossesVsDirect;

    const validGainsVsAdvice = count(
      armRows('fenwick-1based-bit-lifting'),
      r => pass(r) && adviceByTask.get(r.task).mark === 'F'
    );
    const lossesVsAdvice = count(
      armRows('fenwick-1based-bit-lifting'),
      r => !pass(r) && pass(adviceByTask.get(r.task))
    );
    const validNetGainsVsAdvice = validGainsVsAdvice - lossesVsAdvice;

    const costRatioVsDirect = (directArm.perPass !== null && fenwickArm.perPass !== null)
      ? (fenwickArm.perPass / directArm.perPass)
      : null;
    const costRatioVsAdvice = (adviceArm.perPass !== null && fenwickArm.perPass !== null)
      ? (fenwickArm.perPass / adviceArm.perPass)
      : null;

    const extraUsdPerAttempt = (fenwickArm.usd - directArm.usd) / plan.tasks.length;
    const extraMeanMs = fenwickArm.meanElapsedMs - directArm.meanElapsedMs;

    const meetsCriteria =
      validNetGainsVsDirect >= c.minNetGains &&
      validGainsVsDirect >= c.minImprovedTasks &&
      lossesVsDirect <= c.maxLosses &&
      extraUsdPerAttempt <= c.maxExtraUsdPerAttempt + 1e-12 &&
      extraMeanMs <= c.maxExtraMeanMs;

    let decision = 'hold';
    if (lossesVsDirect > c.maxLosses || lossesVsDirect > validGainsVsDirect) {
      decision = 'retire';
    } else if (meetsCriteria && fenwickArm.passes >= adviceArm.passes) {
      decision = 'advance';
    }

    const ratioTxt = costRatioVsDirect !== null
      ? `${costRatioVsDirect.toFixed(2)}x cost/pass vs direct`
      : `+$${extraUsdPerAttempt.toFixed(5)}/attempt vs 0-pass direct`;

    byModel[model] = {
      direct: directArm,
      'logarithmic-prefix-tree-advice': adviceArm,
      'fenwick-1based-bit-lifting': {
        ...fenwickArm,
        validGainsVsDirect,
        lossesVsDirect,
        validNetGainsVsDirect,
        validGainsVsAdvice,
        lossesVsAdvice,
        validNetGainsVsAdvice,
        costRatioVsDirect,
        costRatioVsAdvice,
        extraUsdPerAttempt,
        extraMeanMs,
      },
      decision,
      finding: `Dynamic order-statistic passes out of 10 were ${directArm.passes} (direct), ${adviceArm.passes} (logarithmic-prefix-tree-advice), and ${fenwickArm.passes} (fenwick-1based-bit-lifting), with net valid gains ${validNetGainsVsDirect >= 0 ? '+' : ''}${validNetGainsVsDirect} vs direct and ${validNetGainsVsAdvice >= 0 ? '+' : ''}${validNetGainsVsAdvice} vs advice (${ratioTxt}).`,
      next: decision === 'advance'
        ? 'Inject the 1-based Fenwick BIT (`idx1 = coord + 1`), single-pass O(log M) bit-lifting (`< rank` vs `<= x`), and dual-tree partial-bucket slicing rule on dynamic quantiles, weighted roulette without replacement, order-book VWAP, and k-th free slot allocators.'
        : decision === 'retire'
          ? 'Do not apply fenwick-1based-bit-lifting guidance on this route.'
          : 'Retain fenwick-1based-bit-lifting selectively where 0-based Fenwick infinite loops or zero-weight plateau inversions occur.',
    };
  }

  const totDirect = plan.models.reduce((s, m) => s + byModel[m].direct.passes, 0);
  const totAdvice = plan.models.reduce((s, m) => s + byModel[m]['logarithmic-prefix-tree-advice'].passes, 0);
  const totFenwick = plan.models.reduce((s, m) => s + byModel[m]['fenwick-1based-bit-lifting'].passes, 0);
  const totalCells = plan.models.length * plan.tasks.length;

  const finalResult = {
    ...card,
    byModel,
    finding: `Across ${totalCells} dynamic order-statistic and prefix-inversion evaluations (M = 65,536, Q = 20,000), 1-based Fenwick BIT + O(log M) bit-lifting scored ${totFenwick}/${totalCells} vs ${totDirect}/${totalCells} on direct and ${totAdvice}/${totalCells} on logarithmic-prefix-tree-advice.`,
    next: 'Apply 1-based Float64Array Fenwick trees and O(log M) bit-lifting on invertible cumulative-frequency and dynamic quantile tasks; route non-invertible dynamic range-extrema updates (rangeMax/rangeMin under arbitrary decreases) to a 2M-node Segment Tree.',
  };

  const comparisons = summarize(plan, finalResult);
  const assessments = assessModels(plan, finalResult, comparisons);
  for (const a of assessments) {
    if (finalResult.byModel[a.model].decision === 'advance') {
      assert.equal(a.status, 'promising', `Expected promising assessment for ${a.model}, got ${a.status} (${a.reasons.join(', ')})`);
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
