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
    quadraticPassOrScanTimeouts: count(rows, r => r.failureKind === 'quadratic_pass_or_scan_timeout'),
    myopicClampingOrL2Suboptimal: count(rows, r => r.failureKind === 'myopic_clamping_or_l2_suboptimal'),
    tiedCovariateOrPythagoreanSseBugs: count(rows, r => r.failureKind === 'tied_covariate_or_pythagorean_sse_bug'),
    monotonicityOrInterpolationViolations: count(rows, r => r.failureKind === 'monotonicity_or_interpolation_violation'),
    runtimeOrApiErrors: count(rows, r => r.failureKind === 'runtime_or_api_error'),
    cutoffs: count(rows, r => r.mark === 'C'),
    invalid: count(rows, r => r.mark === 'I'),
    inputTokens: rows.reduce((s, r) => s + r.call.input, 0),
    outputTokens: rows.reduce((s, r) => s + r.call.output, 0),
    reasoningTokens: rows.reduce((s, r) => s + (r.call.reasoningTokens ?? 0), 0),
  };
}

export function analyze(log, trialId = 'l2-optimal-pool-adjacent-violators') {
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
    const adviceArm = summarizeArm(armRows('monotonic-l2-optimality-advice'));
    const pavaArm = summarizeArm(armRows('ayer-pava-monotone-stack'));

    const directByTask = new Map(armRows('direct').map(r => [r.task, r]));
    const adviceByTask = new Map(armRows('monotonic-l2-optimality-advice').map(r => [r.task, r]));

    const validGainsVsDirect = count(
      armRows('ayer-pava-monotone-stack'),
      r => pass(r) && directByTask.get(r.task).mark === 'F'
    );
    const lossesVsDirect = count(
      armRows('ayer-pava-monotone-stack'),
      r => !pass(r) && pass(directByTask.get(r.task))
    );
    const validNetGainsVsDirect = validGainsVsDirect - lossesVsDirect;

    const validGainsVsAdvice = count(
      armRows('ayer-pava-monotone-stack'),
      r => pass(r) && adviceByTask.get(r.task).mark === 'F'
    );
    const lossesVsAdvice = count(
      armRows('ayer-pava-monotone-stack'),
      r => !pass(r) && pass(adviceByTask.get(r.task))
    );
    const validNetGainsVsAdvice = validGainsVsAdvice - lossesVsAdvice;

    const costRatioVsDirect = (directArm.perPass !== null && pavaArm.perPass !== null)
      ? (pavaArm.perPass / directArm.perPass)
      : null;
    const costRatioVsAdvice = (adviceArm.perPass !== null && pavaArm.perPass !== null)
      ? (pavaArm.perPass / adviceArm.perPass)
      : null;

    const extraUsdPerAttempt = (pavaArm.usd - directArm.usd) / plan.tasks.length;
    const extraMeanMs = pavaArm.meanElapsedMs - directArm.meanElapsedMs;

    const meetsCriteria =
      validNetGainsVsDirect >= c.minNetGains &&
      validGainsVsDirect >= c.minImprovedTasks &&
      lossesVsDirect <= c.maxLosses &&
      extraUsdPerAttempt <= c.maxExtraUsdPerAttempt + 1e-12 &&
      extraMeanMs <= c.maxExtraMeanMs;

    let decision = 'hold';
    if (lossesVsDirect > c.maxLosses || lossesVsDirect > validGainsVsDirect) {
      decision = 'retire';
    } else if (meetsCriteria && pavaArm.passes >= adviceArm.passes) {
      decision = 'advance';
    }

    const ratioTxt = costRatioVsDirect !== null
      ? `${costRatioVsDirect.toFixed(2)}x cost/pass vs direct`
      : `+$${extraUsdPerAttempt.toFixed(5)}/attempt vs 0-pass direct`;

    byModel[model] = {
      direct: directArm,
      'monotonic-l2-optimality-advice': adviceArm,
      'ayer-pava-monotone-stack': {
        ...pavaArm,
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
      finding: `Isotonic regression passes out of 10 were ${directArm.passes} (direct), ${adviceArm.passes} (monotonic-l2-optimality-advice), and ${pavaArm.passes} (ayer-pava-monotone-stack), with net valid gains ${validNetGainsVsDirect >= 0 ? '+' : ''}${validNetGainsVsDirect} vs direct and ${validNetGainsVsAdvice >= 0 ? '+' : ''}${validNetGainsVsAdvice} vs advice (${ratioTxt}).`,
      next: decision === 'advance'
        ? 'Inject the Ayer-Brunk-Kruskal O(N) PAVA block-stack, second-moment tied-covariate Pythagorean SSE identity, and exponential-family / min-slope offset reductions on monotonic calibration, MLE, pricing, and unimodal tasks.'
        : decision === 'retire'
          ? 'Do not apply ayer-pava-monotone-stack guidance on this route.'
          : 'Retain ayer-pava-monotone-stack selectively where tied-covariate SSE loss, exponential-family monotonic MLE, or O(N) streaming/unimodal PAVA defeats unguided generation.',
    };
  }

  const totDirect = plan.models.reduce((s, m) => s + byModel[m].direct.passes, 0);
  const totAdvice = plan.models.reduce((s, m) => s + byModel[m]['monotonic-l2-optimality-advice'].passes, 0);
  const totPava = plan.models.reduce((s, m) => s + byModel[m]['ayer-pava-monotone-stack'].passes, 0);
  const totalCells = plan.models.length * plan.tasks.length;

  const finalResult = {
    ...card,
    byModel,
    finding: `Across ${totalCells} weighted isotonic calibration, exponential-family monotonic MLE, minimum-slope, streaming, and unimodal regression evaluations, Ayer-Brunk-Kruskal PAVA block-stack guidance scored ${totPava}/${totalCells} vs ${totDirect}/${totalCells} on direct and ${totAdvice}/${totalCells} on monotonic-l2-optimality-advice.`,
    next: 'Apply Ayer-Brunk-Kruskal O(N) PAVA block-stack with second-moment tied-covariate aggregation (`sumWy2`) on weighted L2 and one-parameter exponential-family monotonic estimation; route L1 (weighted median) or smoothness-penalized spline isotonic objectives to Stout (2013) mergeable-heap L1-PAVA or QP spline solvers.',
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
