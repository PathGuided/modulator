import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { assessModels } from '../../trials/decisions.mjs';
import { score } from '../../trials/paired.mjs';
import { summarize, sumUsd } from '../../trials/registry.mjs';
import { DEEPSEEK_TRIAL_ID, TRIAL2_ID, TRIAL_ID, readTrialJson } from './tasks.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));

export const EXPECTED_PINS = {
  'meta/muse-ember-1.1': { pin: 'meta', provider: 'Meta' },
  'deepseek/deepseek-flash': { pin: 'deepseek/official', provider: 'DeepSeek' },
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
        toyCasesOkCount: rows.filter((r) => r.toyCasesOk).length,
        corpusPreservationCorruptedCount: rows.filter((r) => r.failureKind === 'corpus_preservation_corrupted').length,
        toyTransformBrokenCount: rows.filter((r) => r.failureKind === 'toy_transform_broken').length,
        failingWorkspaceTestsCount: rows.filter((r) => r.failureKind === 'failing_workspace_tests').length,
        unfinishedTurnCapCount: rows.filter((r) => r.failureKind === 'unfinished_turn_cap').length,
        wroteCorpusDifferentialTestCount: rows.filter((r) => r.wroteCorpusDifferentialTest).length,
        testRemindersFired: rows.reduce((s, r) => s + (r.testRemindersFired ?? 0), 0),
        witnessHoldsFired: rows.reduce((s, r) => s + (r.witnessHoldsFired ?? 0), 0),
        cutoffs: rows.filter((r) => r.mark === 'C').length,
        invalid: rows.filter((r) => r.mark === 'I').length,
        totalApiCalls: rows.reduce((s, r) => s + (r.calls?.length ?? 1), 0),
        inputTokens: rows.reduce((s, r) => s + (r.call?.input ?? 0), 0),
        outputTokens: rows.reduce((s, r) => s + (r.call?.output ?? 0), 0),
        reasoningTokens: rows.reduce((s, r) => s + (r.call?.reasoningTokens ?? 0), 0),
        elapsedMs,
      };
    }

    const baseArm = plan.primary[0];
    const candArm = plan.primary[1];
    const stockRows = observations.outcomes.filter((o) => o.model === model && o.arm === baseArm);
    const candRows = observations.outcomes.filter((o) => o.model === model && o.arm === candArm);
    const stockByTask = new Map(stockRows.map((r) => [r.task, r]));

    let validGainsVsStock = 0;
    let lossesVsStock = 0;
    for (const cr of candRows) {
      const sr = stockByTask.get(cr.task);
      if (sr.mark === 'F' && cr.mark === 'P') validGainsVsStock += 1;
      if (sr.mark === 'P' && cr.mark !== 'P') lossesVsStock += 1;
    }

    const st = armStats['stock-build-loop'];
    const pr = armStats['upfront-differential-prose'];
    const ad = armStats['corpus-differential-advisory'];
    const gt = armStats['corpus-differential-experiment-gate'];
    const cand = armStats[candArm];
    const extraUsdPerAttempt = (cand.usd - st.usd) / plan.tasks.length;
    const extraMeanMs = (cand.elapsedMs - st.elapsedMs) / plan.tasks.length;

    cand.validGainsVsStock = validGainsVsStock;
    cand.lossesVsStock = lossesVsStock;
    cand.validNetGainsVsStock = validGainsVsStock - lossesVsStock;
    cand.extraUsdPerAttempt = extraUsdPerAttempt;
    cand.extraMeanMs = extraMeanMs;
    cand.costRatioVsStock = st.perPass && cand.perPass ? cand.perPass / st.perPass : null;

    const dummyByModel = Object.fromEntries(
      plan.models.map((m) => [m, { decision: 'hold', finding: 'pending', next: 'pending' }]),
    );
    const tempResult = { ...card, finding: 'pending', next: 'pending', byModel: dummyByModel };
    const [assessment] = assessModels(plan, tempResult, summarize(plan, tempResult)).filter(
      (a) => a.model === model,
    );
    const decision = assessment.status === 'promising' ? 'advance'
      : assessment.status === 'harmful' ? 'retire' : 'hold';

    const sign = extraUsdPerAttempt >= 0 ? '+' : '';
    byModel[model] = {
      ...armStats,
      decision,
      finding: `Corpus-differential transformation passes out of 10 (12-file native node --test, <=14 turns) were ${st.passes} (stock-build-loop: ${st.corpusPreservationCorruptedCount} corpus_corrupted, ${st.wroteCorpusDifferentialTestCount} corpus sweeps, ${st.outputTokens} out tok), ${pr.passes} (upfront-differential-prose: ${pr.corpusPreservationCorruptedCount} corpus_corrupted, ${pr.wroteCorpusDifferentialTestCount} corpus sweeps, ${pr.outputTokens} out tok), ${ad.passes} (corpus-differential-advisory: ${ad.corpusPreservationCorruptedCount} corpus_corrupted, ${ad.wroteCorpusDifferentialTestCount} corpus sweeps, ${ad.outputTokens} out tok), and ${gt.passes} (corpus-differential-experiment-gate: ${gt.corpusPreservationCorruptedCount} corpus_corrupted, ${gt.wroteCorpusDifferentialTestCount} corpus sweeps, ${gt.outputTokens} out tok), with primary ${candArm} at ${sign}$${extraUsdPerAttempt.toFixed(5)}/attempt vs stock.`,
      next:
        decision === 'advance'
          ? 'Verify corpus-differential-preservation-harness on deepseek/deepseek-flash and evaluate trait-conditioned runtime promotion.'
          : decision === 'retire'
            ? 'Exclude this arm/profile from corpus-differential-preservation-harness.'
            : 'Hold corpus-differential-preservation-harness pending broader evaluation.',
    };
  }

  const anyAdvance = Object.values(byModel).some((r) => r.decision === 'advance');
  const finalResult = {
    ...card,
    byModel,
    finding:
      'Evaluated a $0-LLM Corpus-Differential Behavior-Preservation Harness Guard across 10 unrelated 12-file ESM code/query/config transformation tasks comparing stock builds, upfront differential prose, a post-test corpus-sweep diagnostic, and a 1-shot pre-finish corpus-differential gate.',
    next: anyAdvance
      ? 'Run DeepSeek Flash verification on the same 10-task benchmark and compare advisory vs 1-shot gate delivery.'
      : 'Hold runtime promotion and compare with remaining falsification strategies.',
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
  for (const id of [TRIAL_ID, TRIAL2_ID, DEEPSEEK_TRIAL_ID]) {
    const resPath = join(__dirname, 'trials', id, 'result.json');
    if (!existsSync(resPath)) continue;
    const saved = readTrialJson('result', id);
    const result = analyze(readTrialJson('observations', id), id);
    assert.ok(isDeepStrictEqual(result, saved), `analyze() output does not match saved result.json for ${id}`);
    console.log(`analyze.mjs OK (${id}): result.json matches offline score() + assessModels()`);
  }
}
