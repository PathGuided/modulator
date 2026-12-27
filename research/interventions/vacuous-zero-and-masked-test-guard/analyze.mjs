import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { assessModels } from '../../trials/decisions.mjs';
import { score } from '../../trials/paired.mjs';
import { summarize, sumUsd } from '../../trials/registry.mjs';
import { TRIAL_ID, readTrialJson } from './tasks.mjs';

const EXPECTED_PINS = {
  'deepseek/deepseek-v4.1-flash-1214': { pin: 'pareto-inference/fp8', provider: 'Pareto Inference' },
  'mistralai/mistral-5-nano': { pin: 'mistral/contributor', provider: 'Mistral' },
  'tencent/hy4.1-flash': { pin: 'tencent/fp8', provider: 'Tencent' },
};

export function analyze(observations, trialId = TRIAL_ID) {
  const plan = readTrialJson('plan', trialId);
  const card = score(plan, observations);

  for (const o of observations.outcomes) {
    const expectedPin = EXPECTED_PINS[o.model];
    assert.ok(expectedPin, `Unpinned model ${o.model}`);
    for (const c of o.calls ?? [o.call]) {
      assert.equal(c.pin, expectedPin.pin, `Pin mismatch for ${o.model}`);
      assert.equal(c.provider, expectedPin.provider, `Provider mismatch for ${o.model}`);
    }
  }

  const byModel = {};
  for (const model of plan.models) {
    const armStats = {};
    for (const arm of Object.keys(plan.arms)) {
      const rows = observations.outcomes.filter((o) => o.model === model && o.arm === arm);
      assert.equal(rows.length, plan.tasks.length * plan.repeats);
      const passes = rows.filter((r) => r.mark === 'P').length;
      const usd = sumUsd(rows);
      const elapsedMs = rows.reduce((s, r) => s + (r.elapsedMs ?? 0), 0);
      const passRows = rows.filter((r) => r.mark === 'P');
      armStats[arm] = {
        passes,
        usd,
        perPass: passes > 0 ? usd / passes : null,
        meanTurns: rows.reduce((s, r) => s + (r.turnsUsed ?? 0), 0) / rows.length,
        meanTurnsOnPass:
          passRows.length > 0
            ? passRows.reduce((s, r) => s + (r.turnsUsed ?? 0), 0) / passRows.length
            : null,
        falseGreenPrematureFinishes: rows.filter((r) => r.failureKind === 'false_green_premature_finish').length,
        unmaskedNonVacuousRuns: rows.filter((r) => r.ranUnmaskedNonVacuousTest).length,
        guardAlertsFired: rows.reduce((s, r) => s + (r.guardAlertsFired ?? 0), 0),
        finishHoldsFired: rows.reduce((s, r) => s + (r.finishHoldsFired ?? 0), 0),
        partialRepairFailing: rows.filter((r) => r.failureKind === 'partial_repair_failing_tests').length,
        uneditedExhausted: rows.filter((r) => r.failureKind === 'unedited_exhausted').length,
        cutoffs: rows.filter((r) => r.mark === 'C').length,
        invalid: rows.filter((r) => r.mark === 'I').length,
        totalApiCalls: rows.reduce((s, r) => s + (r.calls?.length ?? 1), 0),
        inputTokens: rows.reduce((s, r) => s + (r.call?.input ?? 0), 0),
        outputTokens: rows.reduce((s, r) => s + (r.call?.output ?? 0), 0),
        reasoningTokens: rows.reduce((s, r) => s + (r.call?.reasoningTokens ?? 0), 0),
        elapsedMs,
      };
    }

    const stockRows = observations.outcomes.filter((o) => o.model === model && o.arm === 'stock-silent-false-green');
    const hintRows = observations.outcomes.filter((o) => o.model === model && o.arm === 'upfront-check-hint-prose');
    const mayoRows = observations.outcomes.filter((o) => o.model === model && o.arm === 'mayo-severe-nonvacuous-test-guard');

    const stockByTask = new Map(stockRows.map((r) => [r.task, r]));
    const hintByTask = new Map(hintRows.map((r) => [r.task, r]));

    let validGainsVsStock = 0;
    let allGainsVsStock = 0;
    let lossesVsStock = 0;
    let validGainsVsHint = 0;
    let lossesVsHint = 0;

    for (const mr of mayoRows) {
      const sr = stockByTask.get(mr.task);
      const hr = hintByTask.get(mr.task);
      if (sr.mark !== 'P' && mr.mark === 'P') {
        allGainsVsStock++;
        if (sr.mark === 'F') validGainsVsStock++;
      }
      if (sr.mark === 'P' && mr.mark !== 'P') lossesVsStock++;
      if (hr.mark === 'F' && mr.mark === 'P') validGainsVsHint++;
      if (hr.mark === 'P' && mr.mark !== 'P') lossesVsHint++;
    }

    const st = armStats['stock-silent-false-green'];
    const hi = armStats['upfront-check-hint-prose'];
    const ma = armStats['mayo-severe-nonvacuous-test-guard'];
    const extraUsdPerAttempt = (ma.usd - st.usd) / plan.tasks.length;
    const extraMeanMs = (ma.elapsedMs - st.elapsedMs) / plan.tasks.length;
    const costRatioVsStock = st.perPass && ma.perPass ? ma.perPass / st.perPass : null;

    ma.validGainsVsStock = validGainsVsStock;
    ma.allGainsVsStock = allGainsVsStock;
    ma.lossesVsStock = lossesVsStock;
    ma.validNetGainsVsStock = validGainsVsStock - lossesVsStock;
    ma.validGainsVsHint = validGainsVsHint;
    ma.lossesVsHint = lossesVsHint;
    ma.extraUsdPerAttempt = extraUsdPerAttempt;
    ma.extraMeanMs = extraMeanMs;
    ma.costRatioVsStock = costRatioVsStock;

    const dummyByModel = Object.fromEntries(
      plan.models.map((m) => [m, { decision: 'hold', finding: 'pending', next: 'pending' }]),
    );
    const tempResult = {
      ...card,
      finding: 'pending',
      next: 'pending',
      byModel: dummyByModel,
    };
    const [assessment] = assessModels(plan, tempResult, summarize(plan, tempResult)).filter(
      (a) => a.model === model,
    );

    let decision = 'hold';
    if (assessment.status === 'promising') decision = 'advance';
    else if (
      validGainsVsStock - lossesVsStock < 0 ||
      lossesVsStock > plan.criteria.maxLosses ||
      (ma.passes < hi.passes && validGainsVsHint === 0)
    ) {
      decision = 'retire';
    }

    const sign = extraUsdPerAttempt >= 0 ? '+' : '';
    byModel[model] = {
      ...armStats,
      decision,
      finding: `Non-vacuous multi-file repair passes out of 10 (12-file ESM repos, <=6 turns) were ${st.passes} (stock-silent-false-green, ${st.falseGreenPrematureFinishes} false-green premature finishes), ${hi.passes} (upfront-check-hint-prose, ${hi.falseGreenPrematureFinishes} false-green premature finishes), and ${ma.passes} (mayo-severe-nonvacuous-test-guard, ${ma.falseGreenPrematureFinishes} false-green premature finishes), at ${sign}$${extraUsdPerAttempt.toFixed(5)}/attempt vs stock.`,
      next:
        decision === 'advance'
          ? 'Fix extractTestRunObservation (src/adapters/pi/observations.mjs:2656) to reject 0-test runs and emit masked-pipe/vacuous-0 diagnostics + 1-shot finish hold.'
          : decision === 'retire'
            ? 'Do not enable runtime non-vacuous test guarding on this route.'
            : 'Hold runtime non-vacuous test guarding on this route pending larger polyglot holdout evaluation.',
    };
  }

  const anyAdvance = Object.values(byModel).some((r) => r.decision === 'advance');
  const finalResult = {
    ...card,
    byModel,
    finding:
      'Evaluated a $0-LLM (<2ms) Popper-Mayo Non-Vacuous & Unmasked Test Guard for extractTestRunObservation (src/adapters/pi/observations.mjs:2656) against stock silent false-green Exit code 0 and upfront CHECK_HINT prose across 90 multi-turn episodes over 12-file ESM repositories.',
    next: anyAdvance
      ? 'Patch extractTestRunObservation in src/adapters/pi/observations.mjs and add vacuous-0 / masked-pipe tool_result alerts + 1-shot finish gating in universal-build.mjs.'
      : 'Hold runtime non-vacuous test guarding pending further multi-runner evaluation.',
  };

  const comparisons = summarize(plan, finalResult);
  const assessments = assessModels(plan, finalResult, comparisons);
  for (const a of assessments) {
    if (finalResult.byModel[a.model].decision === 'advance') {
      assert.equal(a.status, 'promising', `Expected promising status for ${a.model}, got ${a.status}`);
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
