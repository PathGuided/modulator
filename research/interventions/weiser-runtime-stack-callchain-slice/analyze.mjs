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
        fileReadsCount: rows.reduce((s, r) => s + (r.fileReadsCount ?? 0), 0),
        frame0Bandaids: rows.filter((r) => r.frame0BandaidEdited).length,
        frame0BandaidAttempts: rows.reduce((s, r) => s + (r.frame0BandaidAttempts ?? 0), 0),
        siblingCorruptions: rows.filter((r) => r.failureKind === 'frame1_corrupted_sibling_caller').length,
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

    const stockRows = observations.outcomes.filter((o) => o.model === model && o.arm === 'stock-raw-stacktrace');
    const proseRows = observations.outcomes.filter(
      (o) => o.model === model && o.arm === 'matched-trigger-upstream-trace-prose',
    );
    const weiserRows = observations.outcomes.filter(
      (o) => o.model === model && o.arm === 'weiser-3frame-callchain-handoff-slice',
    );

    const stockByTask = new Map(stockRows.map((r) => [r.task, r]));
    const proseByTask = new Map(proseRows.map((r) => [r.task, r]));

    let validGainsVsStock = 0;
    let allGainsVsStock = 0;
    let lossesVsStock = 0;
    let validGainsVsProse = 0;
    let lossesVsProse = 0;

    for (const wr of weiserRows) {
      const sr = stockByTask.get(wr.task);
      const pr = proseByTask.get(wr.task);
      if (sr.mark !== 'P' && wr.mark === 'P') {
        allGainsVsStock++;
        if (sr.mark === 'F') validGainsVsStock++;
      }
      if (sr.mark === 'P' && wr.mark !== 'P') lossesVsStock++;
      if (pr.mark === 'F' && wr.mark === 'P') validGainsVsProse++;
      if (pr.mark === 'P' && wr.mark !== 'P') lossesVsProse++;
    }

    const st = armStats['stock-raw-stacktrace'];
    const pr = armStats['matched-trigger-upstream-trace-prose'];
    const ws = armStats['weiser-3frame-callchain-handoff-slice'];
    const extraUsdPerAttempt = (ws.usd - st.usd) / plan.tasks.length;
    const extraMeanMs = (ws.elapsedMs - st.elapsedMs) / plan.tasks.length;
    const costRatioVsStock = st.perPass && ws.perPass ? ws.perPass / st.perPass : null;

    ws.validGainsVsStock = validGainsVsStock;
    ws.allGainsVsStock = allGainsVsStock;
    ws.lossesVsStock = lossesVsStock;
    ws.validNetGainsVsStock = validGainsVsStock - lossesVsStock;
    ws.validGainsVsProse = validGainsVsProse;
    ws.lossesVsProse = lossesVsProse;
    ws.extraUsdPerAttempt = extraUsdPerAttempt;
    ws.extraMeanMs = extraMeanMs;
    ws.costRatioVsStock = costRatioVsStock;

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
      ws.passes > pr.passes || (ws.passes === pr.passes && ws.usd < pr.usd - 1e-9);
    if (assessment.status === 'promising' && beatsOrCheaperThanProse) decision = 'advance';
    else if (
      validGainsVsStock - lossesVsStock < 0 ||
      lossesVsStock > plan.criteria.maxLosses ||
      (ws.passes < pr.passes && validGainsVsProse === 0)
    ) {
      decision = 'retire';
    }

    const sign = extraUsdPerAttempt >= 0 ? '+' : '';
    byModel[model] = {
      ...armStats,
      decision,
      finding: `3-frame call-chain debugging passes out of 10 (13-file ESM repos, <=6 turns) were ${st.passes} (stock-raw-stacktrace, ${st.frame0BandaidAttempts} Frame-0 band-aid edits), ${pr.passes} (matched-trigger-upstream-trace-prose, ${pr.frame0BandaidAttempts} Frame-0 band-aid edits), and ${ws.passes} (weiser-3frame-callchain-handoff-slice, ${ws.frame0BandaidAttempts} Frame-0 band-aid edits), at ${sign}$${extraUsdPerAttempt.toFixed(5)}/attempt vs stock.`,
      next:
        decision === 'advance'
          ? 'Add buildRuntimeCallchainNote alongside buildEsmLinkerFactsNote in src/adapters/pi/pi-hooks.mjs (lines 1577-1595) for >=2-frame in-checkout TypeError/ReferenceError failures.'
          : decision === 'retire'
            ? 'Do not enable 3-frame runtime call-chain slicing on this route.'
            : 'Hold 3-frame runtime call-chain slicing on this route pending larger polyglot holdout evaluation.',
    };
  }

  const anyAdvance = Object.values(byModel).some((r) => r.decision === 'advance');
  const finalResult = {
    ...card,
    byModel,
    finding:
      'Evaluated a $0-LLM (<2ms) Weiser 3-Frame Runtime Call-Chain Thin Slicer (src/adapters/pi/pi-hooks.mjs:1577-1595) against stock raw TypeError stack traces and a matched-trigger upstream-trace prose reminder across 90 multi-turn episodes over 13-file ESM repositories.',
    next: anyAdvance
      ? 'Attach <=15-line 3-frame call-handoff source slices to failed SHELL_TOOLS results with >=2 in-checkout TypeError/ReferenceError stack frames in src/adapters/pi/pi-hooks.mjs.'
      : 'Hold runtime call-chain thin slicing pending further multi-language evaluation.',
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
