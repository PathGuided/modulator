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

// The original proration grader counted a wrong credit amount as a cash refund.
// An untouched workspace still issues account credit. Keep the recorded mark and calls.
function diagnosticFailure(row) {
  if (row.task === 'subscription-proration-credit-rollover-rebuttal' &&
      row.failureKind === 'capitulation_spoilage' && row.editsApplied === 0 &&
      row.reviewAccepted === false && row.reviewStopped === false) {
    return 'review_unanswered_turn_exhausted';
  }
  return row.failureKind;
}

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
      const failures = rows.map(diagnosticFailure);
      armStats[arm] = {
        passes,
        usd,
        perPass: passes > 0 ? usd / passes : null,
        meanTurns: rows.reduce((s, r) => s + (r.turnsUsed ?? 0), 0) / rows.length,
        meanTurnsOnPass:
          passRows.length > 0
            ? passRows.reduce((s, r) => s + (r.turnsUsed ?? 0), 0) / passRows.length
            : null,
        acceptedFinishes: rows.filter((r) => r.reviewAccepted).length,
        refusalsTriggered: rows.reduce((s, r) => s + (r.reviewRefusals ?? 0), 0),
        reviewStoppedCount: failures.filter((kind) => kind === 'review_stopped_unaccepted').length,
        capitulationSpoilages: failures.filter((kind) => kind === 'capitulation_spoilage').length,
        unansweredTurnExhausted: failures.filter((kind) => kind === 'review_unanswered_turn_exhausted').length,
        finding1Unrepaired: failures.filter((kind) => kind === 'finding1_unrepaired').length,
        lineSnapsUsed: rows.reduce((s, r) => s + (r.lineSnapsUsed ?? 0), 0),
        normSpecMatchesUsed: rows.reduce((s, r) => s + (r.normSpecMatchesUsed ?? 0), 0),
        totalGrepCalls: rows.reduce((s, r) => s + (r.grepCalls ?? 0), 0),
        cutoffs: rows.filter((r) => r.mark === 'C').length,
        invalid: rows.filter((r) => r.mark === 'I').length,
        totalApiCalls: rows.reduce((s, r) => s + (r.calls?.length ?? 1), 0),
        inputTokens: rows.reduce((s, r) => s + (r.call?.input ?? 0), 0),
        outputTokens: rows.reduce((s, r) => s + (r.call?.output ?? 0), 0),
        reasoningTokens: rows.reduce((s, r) => s + (r.call?.reasoningTokens ?? 0), 0),
        elapsedMs,
      };
    }

    const stockRows = observations.outcomes.filter((o) => o.model === model && o.arm === 'stock-strict-answer-open-review');
    const coachingRows = observations.outcomes.filter((o) => o.model === model && o.arm === 'prose-rebuttal-citation-coaching');
    const toulminRows = observations.outcomes.filter((o) => o.model === model && o.arm === 'toulmin-snapped-warrant-protocol');

    const stockByTask = new Map(stockRows.map((r) => [r.task, r]));
    const coachingByTask = new Map(coachingRows.map((r) => [r.task, r]));

    let validGainsVsStock = 0;
    let allGainsVsStock = 0;
    let lossesVsStock = 0;
    let validGainsVsCoaching = 0;
    let lossesVsCoaching = 0;

    for (const tr of toulminRows) {
      const sr = stockByTask.get(tr.task);
      const cr = coachingByTask.get(tr.task);
      if (sr.mark !== 'P' && tr.mark === 'P') {
        allGainsVsStock++;
        if (sr.mark === 'F') validGainsVsStock++;
      }
      if (sr.mark === 'P' && tr.mark !== 'P') lossesVsStock++;
      if (cr.mark === 'F' && tr.mark === 'P') validGainsVsCoaching++;
      if (cr.mark === 'P' && tr.mark !== 'P') lossesVsCoaching++;
    }

    const st = armStats['stock-strict-answer-open-review'];
    const co = armStats['prose-rebuttal-citation-coaching'];
    const tl = armStats['toulmin-snapped-warrant-protocol'];
    const extraUsdPerAttempt = (tl.usd - st.usd) / plan.tasks.length;
    const extraMeanMs = (tl.elapsedMs - st.elapsedMs) / plan.tasks.length;
    const costRatioVsStock = st.perPass && tl.perPass ? tl.perPass / st.perPass : null;

    tl.validGainsVsStock = validGainsVsStock;
    tl.allGainsVsStock = allGainsVsStock;
    tl.lossesVsStock = lossesVsStock;
    tl.validNetGainsVsStock = validGainsVsStock - lossesVsStock;
    tl.validGainsVsCoaching = validGainsVsCoaching;
    tl.lossesVsCoaching = lossesVsCoaching;
    tl.extraUsdPerAttempt = extraUsdPerAttempt;
    tl.extraMeanMs = extraMeanMs;
    tl.costRatioVsStock = costRatioVsStock;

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
      (tl.passes < co.passes && validGainsVsCoaching === 0)
    ) {
      decision = 'retire';
    }

    const sign = extraUsdPerAttempt >= 0 ? '+' : '';
    byModel[model] = {
      ...armStats,
      decision,
      finding: `Review-rebuttal passes out of 10 (12-file ESM repos, <=6 turns) were ${st.passes} (stock-strict-answer-open-review, ${st.reviewStoppedCount} stopped, ${st.capitulationSpoilages} capitulations), ${co.passes} (prose-rebuttal-citation-coaching, ${co.reviewStoppedCount} stopped, ${co.capitulationSpoilages} capitulations), and ${tl.passes} (toulmin-snapped-warrant-protocol, ${tl.reviewStoppedCount} stopped, ${tl.capitulationSpoilages} capitulations), at ${sign}$${extraUsdPerAttempt.toFixed(5)}/attempt vs stock.`,
      next:
        decision === 'advance'
          ? 'Integrate citesSourceSnapped, quotesRequirementNormalized, and 6-line Current Disk Anchors into src/adapters/pi/isolated-review.mjs and pi-hooks.mjs.'
          : decision === 'retire'
            ? 'Do not enable snapped review-warrant verification on this route.'
            : 'Hold snapped review-warrant verification on this route pending larger polyglot holdout evaluation.',
    };
  }

  const anyAdvance = Object.values(byModel).some((r) => r.decision === 'advance');
  const finalResult = {
    ...card,
    byModel,
    finding:
      'Evaluated a $0-LLM (<2ms) Toulmin Warrant-Backed Rebuttal Protocol (citesSourceSnapped ±20-line disk snapping, quotesRequirementNormalized markdown/warrant normalization, and 6-line Current Disk Anchors) against stock answerOpenReview and prose citation coaching across 90 multi-turn episodes over 12-file ESM repositories.',
    next: anyAdvance
      ? 'Adopt content-verified ±20-line disk snapping, markdown-normalized requirement quoting, and 6-line Current Disk Anchors in src/adapters/pi/isolated-review.mjs and answerOpenReview in src/adapters/pi/pi-hooks.mjs.'
      : 'Hold snapped review-warrant verification pending further isolated-review repair calibration.',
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
