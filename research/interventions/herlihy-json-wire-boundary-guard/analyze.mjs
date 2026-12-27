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
        notesDelivered: rows.reduce((s, r) => s + (r.notesDelivered ?? 0), 0),
        unadaptedSinkSurvivors: rows.reduce((s, r) => s + (r.unadaptedSinkCount ?? 0), 0),
        greenUnitWireFailures: rows.filter((r) => r.unitGreenWireBroken).length,
        grepCount: rows.reduce((s, r) => s + (r.grepCount ?? 0), 0),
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

    const stockRows = observations.outcomes.filter((o) => o.model === model && o.arm === 'stock-edit-hook');
    const proseRows = observations.outcomes.filter(
      (o) => o.model === model && o.arm === 'matched-trigger-wire-json-prose',
    );
    const guardRows = observations.outcomes.filter(
      (o) => o.model === model && o.arm === 'herlihy-wire-boundary-sink-slice',
    );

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

    const st = armStats['stock-edit-hook'];
    const pr = armStats['matched-trigger-wire-json-prose'];
    const hr = armStats['herlihy-wire-boundary-sink-slice'];
    const extraUsdPerAttempt = (hr.usd - st.usd) / plan.tasks.length;
    const extraMeanMs = (hr.elapsedMs - st.elapsedMs) / plan.tasks.length;
    const costRatioVsStock = st.perPass && hr.perPass ? hr.perPass / st.perPass : null;

    hr.validGainsVsStock = validGainsVsStock;
    hr.allGainsVsStock = allGainsVsStock;
    hr.lossesVsStock = lossesVsStock;
    hr.validNetGainsVsStock = validGainsVsStock - lossesVsStock;
    hr.validGainsVsProse = validGainsVsProse;
    hr.lossesVsProse = lossesVsProse;
    hr.extraUsdPerAttempt = extraUsdPerAttempt;
    hr.extraMeanMs = extraMeanMs;
    hr.costRatioVsStock = costRatioVsStock;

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
      hr.passes > pr.passes || (hr.passes === pr.passes && hr.usd < pr.usd - 1e-9);
    if (assessment.status === 'promising' && beatsOrCheaperThanProse) decision = 'advance';
    else if (
      validGainsVsStock - lossesVsStock < 0 ||
      lossesVsStock > plan.criteria.maxLosses ||
      (hr.passes < pr.passes && validGainsVsProse === 0)
    ) {
      decision = 'retire';
    }

    const sign = extraUsdPerAttempt >= 0 ? '+' : '';
    byModel[model] = {
      ...armStats,
      decision,
      finding: `JSON wire-boundary migration passes out of 10 (13-file ESM repos, <=6 turns) were ${st.passes} (stock-edit-hook, ${st.unadaptedSinkSurvivors} unadapted wire sinks), ${pr.passes} (matched-trigger-wire-json-prose, ${pr.unadaptedSinkSurvivors} unadapted wire sinks), and ${hr.passes} (herlihy-wire-boundary-sink-slice, ${hr.unadaptedSinkSurvivors} unadapted wire sinks), at ${sign}$${extraUsdPerAttempt.toFixed(5)}/attempt vs stock.`,
      next:
        decision === 'advance'
          ? 'Add Herlihy post-edit JSON wire-serialization boundary slicing to src/adapters/pi/pi-hooks.mjs (lines 1590-1645).'
          : decision === 'retire'
            ? 'Do not enable post-edit JSON wire-boundary slicing on this route.'
            : 'Hold post-edit JSON wire-boundary slicing on this route pending larger polyglot holdout evaluation.',
    };
  }

  const anyAdvance = Object.values(byModel).some((r) => r.decision === 'advance');
  const finalResult = {
    ...card,
    byModel,
    finding:
      'Evaluated a $0-LLM (<2ms) Herlihy-Liskov JSON Wire-Boundary Representation Guard (src/adapters/pi/pi-hooks.mjs:1590-1645) against stock post-edit hooks and a matched-trigger JSON wire prose reminder across 90 multi-turn episodes over 13-file ESM repositories.',
    next: anyAdvance
      ? 'Integrate post-edit non-JSON-idempotent value (Set/Map/BigInt/Date/Uint8Array/Class) wire-sink slicing into src/adapters/pi/pi-hooks.mjs.'
      : 'Hold post-edit JSON wire-boundary slicing pending further evaluation.',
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
