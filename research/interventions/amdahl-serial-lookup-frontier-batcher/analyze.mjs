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
        triggersFired: rows.reduce((s, r) => s + (r.triggersFired ?? 0), 0),
        batchedTurns: rows.reduce((s, r) => s + (r.batchedTurns ?? 0), 0),
        serialLookupTurns: rows.reduce((s, r) => s + (r.serialLookupTurns ?? 0), 0),
        totalActionsIssued: rows.reduce((s, r) => s + (r.totalActionsIssued ?? 0), 0),
        chainModulesEditedTotal: rows.reduce((s, r) => s + (r.chainModulesEdited ?? 0), 0),
        noEditsSerialExhaustion: rows.filter((r) => r.failureKind === 'no_edits_serial_exhaustion').length,
        partialChainRepairs: rows.filter((r) => r.failureKind === 'partial_chain_repair').length,
        cutoffs: rows.filter((r) => r.mark === 'C').length,
        invalid: rows.filter((r) => r.mark === 'I').length,
        totalApiCalls: rows.reduce((s, r) => s + (r.calls?.length ?? 1), 0),
        inputTokens: rows.reduce((s, r) => s + (r.call?.input ?? 0), 0),
        outputTokens: rows.reduce((s, r) => s + (r.call?.output ?? 0), 0),
        reasoningTokens: rows.reduce((s, r) => s + (r.call?.reasoningTokens ?? 0), 0),
        elapsedMs,
      };
    }

    const stockRows = observations.outcomes.filter((o) => o.model === model && o.arm === 'stock-streak3-alphabetical-stop');
    const earlyRows = observations.outcomes.filter((o) => o.model === model && o.arm === 'early-streak2-batching-prose');
    const amdahlRows = observations.outcomes.filter((o) => o.model === model && o.arm === 'amdahl-unread-frontier-prefetch-slice');

    const stockByTask = new Map(stockRows.map((r) => [r.task, r]));
    const earlyByTask = new Map(earlyRows.map((r) => [r.task, r]));

    let validGainsVsStock = 0;
    let allGainsVsStock = 0;
    let lossesVsStock = 0;
    let validGainsVsEarly = 0;
    let lossesVsEarly = 0;

    for (const ar of amdahlRows) {
      const sr = stockByTask.get(ar.task);
      const er = earlyByTask.get(ar.task);
      if (sr.mark !== 'P' && ar.mark === 'P') {
        allGainsVsStock++;
        if (sr.mark === 'F') validGainsVsStock++;
      }
      if (sr.mark === 'P' && ar.mark !== 'P') lossesVsStock++;
      if (er.mark === 'F' && ar.mark === 'P') validGainsVsEarly++;
      if (er.mark === 'P' && ar.mark !== 'P') lossesVsEarly++;
    }

    const st = armStats['stock-streak3-alphabetical-stop'];
    const er = armStats['early-streak2-batching-prose'];
    const am = armStats['amdahl-unread-frontier-prefetch-slice'];
    const extraUsdPerAttempt = (am.usd - st.usd) / plan.tasks.length;
    const extraMeanMs = (am.elapsedMs - st.elapsedMs) / plan.tasks.length;
    const costRatioVsStock = st.perPass && am.perPass ? am.perPass / st.perPass : null;

    am.validGainsVsStock = validGainsVsStock;
    am.allGainsVsStock = allGainsVsStock;
    am.lossesVsStock = lossesVsStock;
    am.validNetGainsVsStock = validGainsVsStock - lossesVsStock;
    am.validGainsVsEarly = validGainsVsEarly;
    am.lossesVsEarly = lossesVsEarly;
    am.extraUsdPerAttempt = extraUsdPerAttempt;
    am.extraMeanMs = extraMeanMs;
    am.costRatioVsStock = costRatioVsStock;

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
      (am.passes < er.passes && validGainsVsEarly === 0)
    ) {
      decision = 'retire';
    }

    const sign = extraUsdPerAttempt >= 0 ? '+' : '';
    byModel[model] = {
      ...armStats,
      decision,
      finding: `3-hop multi-file repair passes out of 10 (15-file ESM repos, <=7 turns) were ${st.passes} (stock-streak3-alphabetical-stop, ${st.batchedTurns} batched turns, ${st.chainModulesEditedTotal}/30 chain files edited), ${er.passes} (early-streak2-batching-prose, ${er.batchedTurns} batched turns, ${er.chainModulesEditedTotal}/30 chain files edited), and ${am.passes} (amdahl-unread-frontier-prefetch-slice, ${am.batchedTurns} batched turns, ${am.chainModulesEditedTotal}/30 chain files edited), at ${sign}$${extraUsdPerAttempt.toFixed(5)}/attempt vs stock.`,
      next:
        decision === 'advance'
          ? 'Replace alphabetical checkoutFiles.slice(0, 40) in formatSerialLookupInventoryStop (src/habit-guards.mjs) with minStreak=2 Unread 1-Hop ESM Graph-Frontier Prefetch.'
          : decision === 'retire'
            ? 'Do not enable minStreak=2 graph-frontier prefetching on this route.'
            : 'Hold minStreak=2 graph-frontier prefetching on this route pending larger polyglot holdout evaluation.',
    };
  }

  const anyAdvance = Object.values(byModel).some((r) => r.decision === 'advance');
  const finalResult = {
    ...card,
    byModel,
    finding:
      'Evaluated a $0-LLM (<3ms) Amdahl Unread 1-Hop ESM Graph-Frontier Prefetcher at minStreak=2 consecutive single-call lookups against stock minStreak=3 alphabetical checkout inventory stops and matched-trigger minStreak=2 batching prose across 90 multi-turn episodes over 15-file ESM repositories.',
    next: anyAdvance
      ? 'Upgrade checkSerialLookup and formatSerialLookupInventoryStop in src/habit-guards.mjs to trigger at minStreak=2 with Unread 1-Hop Import/Importer Frontier previews.'
      : 'Do not enable minStreak=2 graph-frontier prefetching by default in src/habit-guards.mjs.',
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
