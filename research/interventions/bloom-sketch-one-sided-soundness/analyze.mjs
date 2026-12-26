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
    falseNegativeCorruptions: count(rows, r => r.failureKind === 'false_negative_corruption'),
    unverifiedFalsePositives: count(rows, r => r.failureKind === 'false_positive_unverified'),
    shieldBypassExcessiveIo: count(rows, r => r.failureKind === 'shield_bypass_excessive_io'),
    sketchMemoryViolations: count(rows, r => r.failureKind === 'sketch_memory_or_format_violation'),
    runtimeOrApiErrors: count(rows, r => r.failureKind === 'runtime_or_api_error'),
    cutoffs: count(rows, r => r.mark === 'C'),
    invalid: count(rows, r => r.mark === 'I'),
    inputTokens: rows.reduce((s, r) => s + r.call.input, 0),
    outputTokens: rows.reduce((s, r) => s + r.call.output, 0),
    reasoningTokens: rows.reduce((s, r) => s + (r.call.reasoningTokens ?? 0), 0),
  };
}

export function analyze(log, trialId = 'one-sided-error-polarity-and-shielding') {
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
    const adviceArm = summarizeArm(armRows('probabilistic-filter-advice'));
    const shieldArm = summarizeArm(armRows('kirsch-one-sided-polarity-shield'));

    const directByTask = new Map(armRows('direct').map(r => [r.task, r]));
    const adviceByTask = new Map(armRows('probabilistic-filter-advice').map(r => [r.task, r]));

    const validGainsVsDirect = count(
      armRows('kirsch-one-sided-polarity-shield'),
      r => pass(r) && directByTask.get(r.task).mark === 'F'
    );
    const lossesVsDirect = count(
      armRows('kirsch-one-sided-polarity-shield'),
      r => !pass(r) && pass(directByTask.get(r.task))
    );
    const validNetGainsVsDirect = validGainsVsDirect - lossesVsDirect;

    const validGainsVsAdvice = count(
      armRows('kirsch-one-sided-polarity-shield'),
      r => pass(r) && adviceByTask.get(r.task).mark === 'F'
    );
    const lossesVsAdvice = count(
      armRows('kirsch-one-sided-polarity-shield'),
      r => !pass(r) && pass(adviceByTask.get(r.task))
    );
    const validNetGainsVsAdvice = validGainsVsAdvice - lossesVsAdvice;

    const costRatioVsDirect = (directArm.perPass !== null && shieldArm.perPass !== null)
      ? (shieldArm.perPass / directArm.perPass)
      : null;
    const costRatioVsAdvice = (adviceArm.perPass !== null && shieldArm.perPass !== null)
      ? (shieldArm.perPass / adviceArm.perPass)
      : null;

    const extraUsdPerAttempt = (shieldArm.usd - directArm.usd) / plan.tasks.length;
    const extraMeanMs = shieldArm.meanElapsedMs - directArm.meanElapsedMs;

    const meetsCriteria =
      validNetGainsVsDirect >= c.minNetGains &&
      validGainsVsDirect >= c.minImprovedTasks &&
      lossesVsDirect <= c.maxLosses &&
      extraUsdPerAttempt <= c.maxExtraUsdPerAttempt + 1e-12 &&
      extraMeanMs <= c.maxExtraMeanMs;

    let decision = 'hold';
    if (lossesVsDirect > c.maxLosses || lossesVsDirect > validGainsVsDirect) {
      decision = 'retire';
    } else if (meetsCriteria && shieldArm.passes >= adviceArm.passes) {
      decision = 'advance';
    }

    const ratioTxt = costRatioVsDirect !== null
      ? `${costRatioVsDirect.toFixed(2)}x cost/pass vs direct`
      : `+$${extraUsdPerAttempt.toFixed(5)}/attempt vs 0-pass direct`;

    byModel[model] = {
      direct: directArm,
      'probabilistic-filter-advice': adviceArm,
      'kirsch-one-sided-polarity-shield': {
        ...shieldArm,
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
      finding: `Two-realm rehydrated probabilistic shield passes out of 10 were ${directArm.passes} (direct), ${adviceArm.passes} (probabilistic-filter-advice), and ${shieldArm.passes} (kirsch-one-sided-polarity-shield), with net valid gains ${validNetGainsVsDirect >= 0 ? '+' : ''}${validNetGainsVsDirect} vs direct and ${validNetGainsVsAdvice >= 0 ? '+' : ''}${validNetGainsVsAdvice} vs advice (${ratioTxt}).`,
      next: decision === 'advance'
        ? 'Inject the Kirsch-Mitzenmacher double-hashing, mutation/window-safe non-negative TypedArray sketch, and one-sided error polarity routing rule on probabilistic filter and cache-shield tasks.'
        : decision === 'retire'
          ? 'Do not apply kirsch-one-sided-polarity-shield guidance on this route.'
          : 'Retain kirsch-one-sided-polarity-shield selectively where deletion false-negatives or sliding-window epoch wipes recur.',
    };
  }

  const totDirect = plan.models.reduce((s, m) => s + byModel[m].direct.passes, 0);
  const totAdvice = plan.models.reduce((s, m) => s + byModel[m]['probabilistic-filter-advice'].passes, 0);
  const totShield = plan.models.reduce((s, m) => s + byModel[m]['kirsch-one-sided-polarity-shield'].passes, 0);
  const totalCells = plan.models.length * plan.tasks.length;

  const finalResult = {
    ...card,
    byModel,
    finding: `Across ${totalCells} two-realm rehydrated probabilistic shielding evaluations, Kirsch-Mitzenmacher double hashing + one-sided error polarity routing scored ${totShield}/${totalCells} vs ${totDirect}/${totalCells} on direct and ${totAdvice}/${totalCells} on probabilistic-filter-advice.`,
    next: 'Apply mutation/window-safe TypedArray sketches (Counting Bloom, 4-row Count-Min, 4-slot Ring-Epoch Bloom) with strict one-sided authoritative confirmation on backing-store shields; avoid authoritative secondary tables in zero-retention differential-privacy telemetry.',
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
