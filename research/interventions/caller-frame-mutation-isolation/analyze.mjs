import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { assessModels } from '../../trials/decisions.mjs';
import { score } from '../../trials/paired.mjs';
import { summarize, sumUsd } from '../../trials/registry.mjs';
import { TRIAL_ID, readTrialJson } from './tasks.mjs';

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
        internalOkCount: rows.filter((r) => r.internalOk).length,
        callerFrameMutatedCount: rows.filter((r) => r.failureKind === 'caller_frame_mutated').length,
        internalOrDefaultBrokenCount: rows.filter((r) => r.failureKind === 'internal_or_default_broken').length,
        failingWorkspaceTestsCount: rows.filter((r) => r.failureKind === 'failing_workspace_tests').length,
        unfinishedTurnCapCount: rows.filter((r) => r.failureKind === 'unfinished_turn_cap').length,
        wroteRetainedRefTestCount: rows.filter((r) => r.wroteRetainedRefTest).length,
        editSlicesFired: rows.reduce((s, r) => s + (r.editSlicesFired ?? 0), 0),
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

    const stockRows = observations.outcomes.filter((o) => o.model === model && o.arm === 'stock-build-loop');
    const proseRows = observations.outcomes.filter((o) => o.model === model && o.arm === 'upfront-aliasing-xor-prose');
    const advRows = observations.outcomes.filter((o) => o.model === model && o.arm === 'reynolds-caller-frame-advisory');
    const gateRows = observations.outcomes.filter((o) => o.model === model && o.arm === 'reynolds-caller-frame-witness-gate');

    const stockByTask = new Map(stockRows.map((r) => [r.task, r]));
    const proseByTask = new Map(proseRows.map((r) => [r.task, r]));
    const advByTask = new Map(advRows.map((r) => [r.task, r]));

    let validGainsVsStock = 0;
    let lossesVsStock = 0;
    let validGainsVsProse = 0;
    let lossesVsProse = 0;
    let validGainsVsAdvisory = 0;
    let lossesVsAdvisory = 0;

    for (const gr of gateRows) {
      const sr = stockByTask.get(gr.task);
      const pr = proseByTask.get(gr.task);
      const ar = advByTask.get(gr.task);
      if (sr.mark === 'F' && gr.mark === 'P') validGainsVsStock += 1;
      if (sr.mark === 'P' && gr.mark !== 'P') lossesVsStock += 1;
      if (pr.mark === 'F' && gr.mark === 'P') validGainsVsProse += 1;
      if (pr.mark === 'P' && gr.mark !== 'P') lossesVsProse += 1;
      if (ar.mark === 'F' && gr.mark === 'P') validGainsVsAdvisory += 1;
      if (ar.mark === 'P' && gr.mark !== 'P') lossesVsAdvisory += 1;
    }

    const st = armStats['stock-build-loop'];
    const pr = armStats['upfront-aliasing-xor-prose'];
    const ad = armStats['reynolds-caller-frame-advisory'];
    const gt = armStats['reynolds-caller-frame-witness-gate'];
    const extraUsdPerAttempt = (gt.usd - st.usd) / plan.tasks.length;
    const extraMeanMs = (gt.elapsedMs - st.elapsedMs) / plan.tasks.length;

    gt.validGainsVsStock = validGainsVsStock;
    gt.lossesVsStock = lossesVsStock;
    gt.validNetGainsVsStock = validGainsVsStock - lossesVsStock;
    gt.validGainsVsProse = validGainsVsProse;
    gt.lossesVsProse = lossesVsProse;
    gt.validGainsVsAdvisory = validGainsVsAdvisory;
    gt.lossesVsAdvisory = lossesVsAdvisory;
    gt.extraUsdPerAttempt = extraUsdPerAttempt;
    gt.extraMeanMs = extraMeanMs;
    gt.costRatioVsStock = st.perPass && gt.perPass ? gt.perPass / st.perPass : null;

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

    const decision = assessment.status === 'promising' ? 'advance'
      : assessment.status === 'harmful' ? 'retire' : 'hold';

    const sign = extraUsdPerAttempt >= 0 ? '+' : '';
    byModel[model] = {
      ...armStats,
      decision,
      finding: `Caller-frame snapshot-and-restore passes out of 10 (12-file native node --test, <=12 turns) were ${st.passes} (stock-build-loop: ${st.callerFrameMutatedCount} caller_frame_mutated, ${st.wroteRetainedRefTestCount} retained-ref tests), ${pr.passes} (upfront-aliasing-xor-prose: ${pr.callerFrameMutatedCount} caller_frame_mutated, ${pr.wroteRetainedRefTestCount} retained-ref tests), ${ad.passes} (reynolds-caller-frame-advisory: ${ad.callerFrameMutatedCount} caller_frame_mutated, ${ad.wroteRetainedRefTestCount} retained-ref tests), and ${gt.passes} (reynolds-caller-frame-witness-gate: ${gt.callerFrameMutatedCount} caller_frame_mutated, ${gt.wroteRetainedRefTestCount} retained-ref tests), at ${sign}$${extraUsdPerAttempt.toFixed(5)}/attempt vs stock.`,
      next:
        decision === 'advance'
          ? 'Promote caller-frame-mutation-isolation trait-conditioned for this model profile and validate on multi-language holdout tasks.'
          : decision === 'retire'
            ? 'Exclude this model profile from caller-frame-witness-gate and prefer the lighter arm if non-inferior.'
            : 'Hold runtime promotion on this model profile pending broader multi-language tasks.',
    };
  }

  const anyAdvance = Object.values(byModel).some((r) => r.decision === 'advance');
  const finalResult = {
    ...card,
    byModel,
    finding:
      'Evaluated caller-owned reference isolation across 120 paired 12-file ESM snapshot-and-restore builds (Ember 1.1, DeepSeek Flash, HY4.1 Flash) comparing stock builds, upfront aliasing-xor-mutability prose, a $0-LLM caller-frame advisory slice, and a 1-shot executable retained-reference witness gate.',
    next: anyAdvance
      ? 'Use the per-model trait-conditioned breakdown (advisory vs executable retained-reference witness gate vs upfront prose) to design any future runtime promotion.'
      : 'Hold runtime promotion and refine caller-frame isolation triggers.',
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
  const result = analyze(readTrialJson('observations', TRIAL_ID), TRIAL_ID);
  const saved = readTrialJson('result', TRIAL_ID);
  assert.ok(isDeepStrictEqual(result, saved), `analyze() output does not match saved result.json for ${TRIAL_ID}`);
  console.log(`analyze.mjs OK (${TRIAL_ID}): result.json matches offline score() + assessModels()`);
}
