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
    blockingPairFailures: count(rows, r => r.failureKind === 'blocking_pair_instability'),
    eligibilityOrIrFailures: count(rows, r => r.failureKind === 'individual_rationality_or_eligibility'),
    nonProposerOptimalEquilibria: count(rows, r => r.failureKind === 'non_proposer_optimal_equilibrium'),
    quotaOrSchemaViolations: count(rows, r => r.failureKind === 'quota_or_schema_violation'),
    runtimeOrApiErrors: count(rows, r => r.failureKind === 'runtime_or_api_error'),
    cutoffs: count(rows, r => r.mark === 'C'),
    invalid: count(rows, r => r.mark === 'I'),
    inputTokens: rows.reduce((s, r) => s + r.call.input, 0),
    outputTokens: rows.reduce((s, r) => s + r.call.output, 0),
    reasoningTokens: rows.reduce((s, r) => s + (r.call.reasoningTokens ?? 0), 0),
  };
}

export function analyze(log, trialId = 'blocking-pair-free-quota-matching') {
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
    const adviceArm = summarizeArm(armRows('matching-stability-advice'));
    const daArm = summarizeArm(armRows('deferred-acceptance-eviction-loop'));

    const directByTask = new Map(armRows('direct').map(r => [r.task, r]));
    const adviceByTask = new Map(armRows('matching-stability-advice').map(r => [r.task, r]));

    const validGainsVsAdvice = count(
      armRows('deferred-acceptance-eviction-loop'),
      r => pass(r) && adviceByTask.get(r.task).mark === 'F'
    );
    const lossesVsAdvice = count(
      armRows('deferred-acceptance-eviction-loop'),
      r => !pass(r) && pass(adviceByTask.get(r.task))
    );
    const validNetGainsVsAdvice = validGainsVsAdvice - lossesVsAdvice;

    const validGainsVsDirect = count(
      armRows('deferred-acceptance-eviction-loop'),
      r => pass(r) && directByTask.get(r.task).mark === 'F'
    );
    const lossesVsDirect = count(
      armRows('deferred-acceptance-eviction-loop'),
      r => !pass(r) && pass(directByTask.get(r.task))
    );
    const validNetGainsVsDirect = validGainsVsDirect - lossesVsDirect;

    const costRatioVsAdvice = (adviceArm.perPass !== null && daArm.perPass !== null)
      ? (daArm.perPass / adviceArm.perPass)
      : null;
    const costRatioVsDirect = (directArm.perPass !== null && daArm.perPass !== null)
      ? (daArm.perPass / directArm.perPass)
      : null;

    const extraUsdPerAttempt = (daArm.usd - adviceArm.usd) / plan.tasks.length;
    const extraMeanMs = daArm.meanElapsedMs - adviceArm.meanElapsedMs;

    const meetsCriteria =
      validNetGainsVsAdvice >= c.minNetGains &&
      validGainsVsAdvice >= c.minImprovedTasks &&
      lossesVsAdvice <= c.maxLosses &&
      extraUsdPerAttempt <= c.maxExtraUsdPerAttempt + 1e-12 &&
      extraMeanMs <= c.maxExtraMeanMs;

    let decision = 'hold';
    if (lossesVsAdvice > c.maxLosses || lossesVsAdvice > validGainsVsAdvice) {
      decision = 'retire';
    } else if (meetsCriteria && daArm.passes >= directArm.passes) {
      decision = 'advance';
    }

    const ratioTxt = costRatioVsAdvice !== null
      ? `${costRatioVsAdvice.toFixed(2)}x cost/pass vs matching-stability-advice`
      : `+$${extraUsdPerAttempt.toFixed(5)}/attempt vs 0-pass advice`;

    byModel[model] = {
      direct: directArm,
      'matching-stability-advice': adviceArm,
      'deferred-acceptance-eviction-loop': {
        ...daArm,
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
      finding: `Proposer-optimal stable matching passes out of 10 were ${directArm.passes} (direct), ${adviceArm.passes} (matching-stability-advice), and ${daArm.passes} (deferred-acceptance-eviction-loop), with net valid gains ${validNetGainsVsAdvice >= 0 ? '+' : ''}${validNetGainsVsAdvice} vs advice and ${validNetGainsVsDirect >= 0 ? '+' : ''}${validNetGainsVsDirect} vs direct (${ratioTxt}).`,
      next: decision === 'advance'
        ? 'Inject the Gale-Shapley-Roth mutual-IR pre-filter and worst-incumbent eviction loop on two-sided quota and preference matching tasks.'
        : decision === 'retire'
          ? 'Do not apply deferred-acceptance-eviction-loop guidance on this route.'
          : 'Retain deferred-acceptance-eviction-loop selectively where many-to-one worst-incumbent eviction or asymmetric eligibility pruning fails.',
    };
  }

  const totDirect = plan.models.reduce((s, m) => s + byModel[m].direct.passes, 0);
  const totAdvice = plan.models.reduce((s, m) => s + byModel[m]['matching-stability-advice'].passes, 0);
  const totDa = plan.models.reduce((s, m) => s + byModel[m]['deferred-acceptance-eviction-loop'].passes, 0);
  const totalCells = plan.models.length * plan.tasks.length;

  const finalResult = {
    ...card,
    byModel,
    finding: `Across ${totalCells} model-task pairs, Gale-Shapley-Roth many-to-one deferred acceptance scored ${totDa}/${totalCells} vs ${totDirect}/${totalCells} on direct and ${totAdvice}/${totalCells} on matching-stability-advice.`,
    next: 'Apply mutual-IR pre-filtering and argmax worst-incumbent deferred acceptance on two-sided quota matching tasks; avoid on coupled multi-seat bundle markets (Roth-Peranson couples problem) where DA may cycle.',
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
