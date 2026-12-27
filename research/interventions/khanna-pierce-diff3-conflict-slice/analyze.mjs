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
        slicesDelivered: rows.reduce((s, r) => s + (r.slicesDelivered ?? 0), 0),
        manualGitInspects: rows.reduce((s, r) => s + (r.gitInspectCalls ?? 0), 0),
        resurrectedDeletions: rows.filter((r) => r.failureKind === 'resurrected_deleted_hazard').length,
        droppedBranchIntents: rows.filter((r) => r.failureKind === 'dropped_branch_intent_or_caller_break').length,
        unresolvedConflicts: rows.filter((r) => r.failureKind === 'unresolved_conflict_markers').length,
        cutoffs: rows.filter((r) => r.mark === 'C').length,
        invalid: rows.filter((r) => r.mark === 'I').length,
        totalApiCalls: rows.reduce((s, r) => s + (r.calls?.length ?? 1), 0),
        inputTokens: rows.reduce((s, r) => s + (r.call?.input ?? 0), 0),
        outputTokens: rows.reduce((s, r) => s + (r.call?.output ?? 0), 0),
        reasoningTokens: rows.reduce((s, r) => s + (r.call?.reasoningTokens ?? 0), 0),
        elapsedMs,
      };
    }

    const stockRows = observations.outcomes.filter((o) => o.model === model && o.arm === 'stock-2way-conflict-markers');
    const proseRows = observations.outcomes.filter((o) => o.model === model && o.arm === 'shipped-git-unmerged-prose');
    const diff3Rows = observations.outcomes.filter((o) => o.model === model && o.arm === 'khanna-pierce-stage1-base-delta-slice');

    const stockByTask = new Map(stockRows.map((r) => [r.task, r]));
    const proseByTask = new Map(proseRows.map((r) => [r.task, r]));

    let validGainsVsStock = 0;
    let allGainsVsStock = 0;
    let lossesVsStock = 0;
    let validGainsVsProse = 0;
    let lossesVsProse = 0;

    for (const dr of diff3Rows) {
      const sr = stockByTask.get(dr.task);
      const pr = proseByTask.get(dr.task);
      if (sr.mark !== 'P' && dr.mark === 'P') {
        allGainsVsStock++;
        if (sr.mark === 'F') validGainsVsStock++;
      }
      if (sr.mark === 'P' && dr.mark !== 'P') lossesVsStock++;
      if (pr.mark === 'F' && dr.mark === 'P') validGainsVsProse++;
      if (pr.mark === 'P' && dr.mark !== 'P') lossesVsProse++;
    }

    const st = armStats['stock-2way-conflict-markers'];
    const pr = armStats['shipped-git-unmerged-prose'];
    const d3 = armStats['khanna-pierce-stage1-base-delta-slice'];
    const extraUsdPerAttempt = (d3.usd - st.usd) / plan.tasks.length;
    const extraMeanMs = (d3.elapsedMs - st.elapsedMs) / plan.tasks.length;
    const costRatioVsStock = st.perPass && d3.perPass ? d3.perPass / st.perPass : null;

    d3.validGainsVsStock = validGainsVsStock;
    d3.allGainsVsStock = allGainsVsStock;
    d3.lossesVsStock = lossesVsStock;
    d3.validNetGainsVsStock = validGainsVsStock - lossesVsStock;
    d3.validGainsVsProse = validGainsVsProse;
    d3.lossesVsProse = lossesVsProse;
    d3.extraUsdPerAttempt = extraUsdPerAttempt;
    d3.extraMeanMs = extraMeanMs;
    d3.costRatioVsStock = costRatioVsStock;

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
      (d3.passes < pr.passes && validGainsVsProse === 0)
    ) {
      decision = 'retire';
    }

    const sign = extraUsdPerAttempt >= 0 ? '+' : '';
    byModel[model] = {
      ...armStats,
      decision,
      finding: `Git 3-way merge passes out of 10 (13-file Git ESM repos, <=7 turns) were ${st.passes} (stock-2way-conflict-markers, ${st.resurrectedDeletions} resurrected deletions), ${pr.passes} (shipped-git-unmerged-prose, ${pr.resurrectedDeletions} resurrected deletions), and ${d3.passes} (khanna-pierce-stage1-base-delta-slice, ${d3.resurrectedDeletions} resurrected deletions), at ${sign}$${extraUsdPerAttempt.toFixed(5)}/attempt vs stock.`,
      next:
        decision === 'advance'
          ? 'Augment git-unmerged and conflicted file reads with Stage-1 (:1:<path>) base-delta & cross-branch importer slices.'
          : decision === 'retire'
            ? 'Do not enable Stage-1 conflict base-delta slicing on this route.'
            : 'Hold Stage-1 conflict base-delta slicing on this route pending larger polyglot holdout evaluation.',
    };
  }

  const anyAdvance = Object.values(byModel).some((r) => r.decision === 'advance');
  const finalResult = {
    ...card,
    byModel,
    finding:
      'Evaluated a $0-LLM (<3ms) Khanna-Pierce Stage-1 (:1:<path>) Base-Delta Conflict Slicer against stock 2-way Git conflict markers and Modulator’s shipped git-unmerged prose across 90 multi-turn episodes over 13-file Git ESM repositories.',
    next: anyAdvance
      ? 'Surface Git Stage-1 (:1:<path>) base O and explicit (O -> HEAD) vs (O -> incoming) intentional-deletion/addition deltas when unmerged paths are inspected.'
      : 'Hold Stage-1 conflict base-delta slicing pending further multi-branch evaluation.',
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
