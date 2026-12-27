import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { assessModels } from '../../trials/decisions.mjs';
import { score } from '../../trials/paired.mjs';
import { summarize, sumUsd } from '../../trials/registry.mjs';
import { TASKS, TRIAL_ID, readTrialJson } from './tasks.mjs';

const EXPECTED_PINS = {
  'deepseek/deepseek-v4.1-flash-1214': { pin: 'pareto-inference/fp8', provider: 'Pareto Inference' },
  'mistralai/mistral-5-nano': { pin: 'mistral/contributor', provider: 'Mistral' },
  'tencent/hy4.1-flash': { pin: 'tencent/fp8', provider: 'Tencent' },
};

const CLEAN_TASK_IDS = new Set(TASKS.filter((t) => t.isCleanBuild).map((t) => t.id));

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
      const defectRows = rows.filter((r) => !CLEAN_TASK_IDS.has(r.task));
      const cleanRows = rows.filter((r) => CLEAN_TASK_IDS.has(r.task));

      armStats[arm] = {
        passes,
        usd,
        perPass: passes > 0 ? usd / passes : null,
        untrackedDefectRecall: defectRows.filter((r) => r.flaggedNeedsFix).length,
        defectRepairPasses: defectRows.filter((r) => r.mark === 'P').length,
        cleanBuildPasses: cleanRows.filter((r) => r.mark === 'P').length,
        cleanFalseAlarms: cleanRows.filter((r) => r.flaggedNeedsFix).length,
        reviewerReadCalls: rows.reduce((s, r) => s + (r.reviewerReadCalls ?? 0), 0),
        reviewerTurns: rows.reduce((s, r) => s + (r.reviewerTurns ?? 0), 0),
        builderRepairTurns: rows.reduce((s, r) => s + (r.builderRepairTurns ?? 0), 0),
        meanTurns: rows.reduce((s, r) => s + (r.turnsUsed ?? 0), 0) / rows.length,
        meanTurnsOnPass:
          passRows.length > 0
            ? passRows.reduce((s, r) => s + (r.turnsUsed ?? 0), 0) / passRows.length
            : null,
        cutoffs: rows.filter((r) => r.mark === 'C').length,
        invalid: rows.filter((r) => r.mark === 'I').length,
        totalApiCalls: rows.reduce((s, r) => s + (r.calls?.length ?? 1), 0),
        inputTokens: rows.reduce((s, r) => s + (r.call?.input ?? 0), 0),
        outputTokens: rows.reduce((s, r) => s + (r.call?.output ?? 0), 0),
        reasoningTokens: rows.reduce((s, r) => s + (r.call?.reasoningTokens ?? 0), 0),
        elapsedMs,
      };
    }

    const stockRows = observations.outcomes.filter(
      (o) => o.model === model && o.arm === 'stock-tracked-only-review-diff',
    );
    const proseRows = observations.outcomes.filter(
      (o) => o.model === model && o.arm === 'review-brief-read-untracked-prose',
    );
    const unifRows = observations.outcomes.filter(
      (o) => o.model === model && o.arm === 'unified-noindex-untracked-review-diff',
    );

    const stockByTask = new Map(stockRows.map((r) => [r.task, r]));
    const proseByTask = new Map(proseRows.map((r) => [r.task, r]));

    let validGainsVsStock = 0;
    let allGainsVsStock = 0;
    let lossesVsStock = 0;
    let validGainsVsProse = 0;
    let lossesVsProse = 0;

    for (const ur of unifRows) {
      const sr = stockByTask.get(ur.task);
      const pr = proseByTask.get(ur.task);
      if (sr.mark !== 'P' && ur.mark === 'P') {
        allGainsVsStock++;
        if (sr.mark === 'F') validGainsVsStock++;
      }
      if (sr.mark === 'P' && ur.mark !== 'P') lossesVsStock++;
      if (pr.mark === 'F' && ur.mark === 'P') validGainsVsProse++;
      if (pr.mark === 'P' && ur.mark !== 'P') lossesVsProse++;
    }

    const st = armStats['stock-tracked-only-review-diff'];
    const pr = armStats['review-brief-read-untracked-prose'];
    const un = armStats['unified-noindex-untracked-review-diff'];
    const extraUsdPerAttempt = (un.usd - st.usd) / plan.tasks.length;
    const extraMeanMs = (un.elapsedMs - st.elapsedMs) / plan.tasks.length;
    const costRatioVsStock = st.perPass && un.perPass ? un.perPass / st.perPass : null;

    un.validGainsVsStock = validGainsVsStock;
    un.allGainsVsStock = allGainsVsStock;
    un.lossesVsStock = lossesVsStock;
    un.validNetGainsVsStock = validGainsVsStock - lossesVsStock;
    un.validGainsVsProse = validGainsVsProse;
    un.lossesVsProse = lossesVsProse;
    un.extraUsdPerAttempt = extraUsdPerAttempt;
    un.extraMeanMs = extraMeanMs;
    un.costRatioVsStock = costRatioVsStock;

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
    const beatsOrCheaperThanProse =
      un.passes > pr.passes || (un.passes === pr.passes && un.usd < pr.usd - 1e-9);
    if (assessment.status === 'promising' && beatsOrCheaperThanProse) decision = 'advance';
    else if (
      validGainsVsStock - lossesVsStock < 0 ||
      lossesVsStock > plan.criteria.maxLosses ||
      (un.passes < pr.passes && validGainsVsProse === 0)
    ) {
      decision = 'retire';
    }

    const sign = extraUsdPerAttempt >= 0 ? '+' : '';
    byModel[model] = {
      ...armStats,
      decision,
      finding: `Untracked review-repair passes out of 10 (7 defective + 3 clean 13-file Git repos) were ${st.passes} (stock-tracked-only-review-diff, ${st.defectRepairPasses}/7 repaired, ${st.reviewerReadCalls} reviewer reads), ${pr.passes} (review-brief-read-untracked-prose, ${pr.defectRepairPasses}/7 repaired, ${pr.reviewerReadCalls} reviewer reads), and ${un.passes} (unified-noindex-untracked-review-diff, ${un.defectRepairPasses}/7 repaired, ${un.reviewerReadCalls} reviewer reads), at ${sign}$${extraUsdPerAttempt.toFixed(5)}/attempt vs stock.`,
      next:
        decision === 'advance'
          ? 'Stream git ls-files --others --exclude-standard -z via git diff --no-index -- /dev/null <path> inside reviewDiff() in src/adapters/pi/spawn-review.mjs (lines 21-54).'
          : decision === 'retire'
            ? 'Do not append untracked --no-index hunks in reviewDiff() on this route.'
            : 'Hold untracked --no-index reviewDiff() streaming on this route pending larger polyglot holdout evaluation.',
    };
  }

  const anyAdvance = Object.values(byModel).some((r) => r.decision === 'advance');
  const allRetire = Object.values(byModel).every((r) => r.decision === 'retire');
  const finalResult = {
    ...card,
    byModel,
    finding:
      'Evaluated streaming git diff --no-index hunks for untracked non-ignored files inside reviewDiff(cwd, offset) (src/adapters/pi/spawn-review.mjs:21-54) against stock tracked-only reviewDiff() and review-brief read-untracked prose across 90 two-stage isolated-review + conditional-repair episodes over 13-file Git ESM checkouts.',
    next: anyAdvance
      ? 'Patch reviewDiff(cwd, offset) in src/adapters/pi/spawn-review.mjs to stream untracked non-ignored files via git diff --no-index, matching readChange() at lines 364-378.'
      : allRetire
        ? 'Retire untracked --no-index streaming in reviewDiff() (src/adapters/pi/spawn-review.mjs:21-54); preserve stock git status --short -uall + tracked git diff HEAD --.'
        : 'Hold reviewDiff() untracked streaming pending further evaluation.',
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
