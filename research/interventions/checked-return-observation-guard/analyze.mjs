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
        falseGreenPrematureFinishes: rows.filter((r) => r.failureKind === 'false_green_premature_finish').length,
        strengthenedAssertions: rows.filter((r) => r.strengthenedTestAssertion).length,
        guardAlertsFired: rows.reduce((s, r) => s + (r.guardAlertsFired ?? 0), 0),
        hiddenOracleMismatches: rows.filter((r) => r.failureKind === 'hidden_oracle_mismatch').length,
        failingWorkspaceTests: rows.filter((r) => r.failureKind === 'failing_workspace_tests').length,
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

    const stockRows = observations.outcomes.filter((o) => o.model === model && o.arm === 'stock-silent-exit-zero');
    const proseRows = observations.outcomes.filter((o) => o.model === model && o.arm === 'upfront-assertion-quality-prose');
    const guardRows = observations.outcomes.filter((o) => o.model === model && o.arm === 'schuler-checked-return-guard');

    const stockByTask = new Map(stockRows.map((r) => [r.task, r]));
    const proseByTask = new Map(proseRows.map((r) => [r.task, r]));

    let validGainsVsStock = 0;
    let allGainsVsStock = 0;
    let lossesVsStock = 0;
    let validGainsVsProse = 0;
    let lossesVsProse = 0;

    for (const gr of guardRows) {
      const sr = stockByTask.get(gr.task);
      const pr = proseByTask.get(gr.task);
      if (sr.mark !== 'P' && gr.mark === 'P') {
        allGainsVsStock++;
        if (sr.mark === 'F') validGainsVsStock++;
      }
      if (sr.mark === 'P' && gr.mark !== 'P') lossesVsStock++;
      if (pr.mark === 'F' && gr.mark === 'P') validGainsVsProse++;
      if (pr.mark === 'P' && gr.mark !== 'P') lossesVsProse++;
    }

    const st = armStats['stock-silent-exit-zero'];
    const pr = armStats['upfront-assertion-quality-prose'];
    const gd = armStats['schuler-checked-return-guard'];
    const extraUsdPerAttempt = (gd.usd - st.usd) / plan.tasks.length;
    const extraMeanMs = (gd.elapsedMs - st.elapsedMs) / plan.tasks.length;
    const costRatioVsStock = st.perPass && gd.perPass ? gd.perPass / st.perPass : null;

    gd.validGainsVsStock = validGainsVsStock;
    gd.allGainsVsStock = allGainsVsStock;
    gd.lossesVsStock = lossesVsStock;
    gd.validNetGainsVsStock = validGainsVsStock - lossesVsStock;
    gd.validGainsVsProse = validGainsVsProse;
    gd.lossesVsProse = lossesVsProse;
    gd.extraUsdPerAttempt = extraUsdPerAttempt;
    gd.extraMeanMs = extraMeanMs;
    gd.costRatioVsStock = costRatioVsStock;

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

    const turnCapMatch = /<=(\d+)\s+multi-turn/.exec(plan.settings);
    const turnCapLabel = turnCapMatch ? `<=${turnCapMatch[1]} turns` : '<=6 turns';
    const sign = extraUsdPerAttempt >= 0 ? '+' : '';
    byModel[model] = {
      ...armStats,
      decision,
      finding: `Checked-return multi-file passes out of 10 (native node --test, ${turnCapLabel}) were ${st.passes} (stock-silent-exit-zero, ${st.falseGreenPrematureFinishes} false-green premature finishes, ${st.strengthenedAssertions} edge-test edits with no remaining lexical warning), ${pr.passes} (upfront-assertion-quality-prose, ${pr.falseGreenPrematureFinishes} false-green premature finishes, ${pr.strengthenedAssertions} edge-test edits with no remaining lexical warning), and ${gd.passes} (schuler-checked-return-guard, ${gd.falseGreenPrematureFinishes} false-green premature finishes, ${gd.strengthenedAssertions} edge-test edits with no remaining lexical warning), at ${sign}$${extraUsdPerAttempt.toFixed(5)}/attempt vs stock.`,
      next:
        decision === 'advance'
          ? 'Promote checked-return-observation-guard gated on matching selfTestDiscipline behavioral traits and validate on multi-language holdout tasks.'
          : decision === 'retire'
            ? 'Exclude this model route/trait profile from checked-return-observation-guard.'
            : 'Hold checked-return-observation-guard on this model route pending broader multi-runner evaluation.',
    };
  }

  const anyAdvance = Object.values(byModel).some((r) => r.decision === 'advance');
  const finalResult = {
    ...card,
    byModel,
    finding:
      'Evaluated a $0-LLM Schuler-Zeller Checked-Return & Unasserted-Observation Guard on native node --test runs across 90 paired 12-file ESM continuations (Ember 1.1, DeepSeek Flash, HY4.1 Flash) against stock Exit-code-0 output and upfront assertion-quality prose.',
    next: anyAdvance
      ? 'Gate runtime promotion on the behavioral trait profile(s) that advanced and keep non-advancing profiles unburdened.'
      : 'Hold runtime promotion pending revised trigger or broader multi-language tasks.',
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
  for (const id of [TRIAL_ID, 'post-edit-unchecked-return-closeout']) {
    let saved;
    try {
      saved = readTrialJson('result', id);
    } catch {
      continue;
    }
    const result = analyze(readTrialJson('observations', id), id);
    assert.ok(isDeepStrictEqual(result, saved), `analyze() output does not match saved result.json for ${id}`);
    console.log(`analyze.mjs OK (${id}): result.json matches offline score() + assessModels()`);
  }
}
