// Deterministic offline scorecard and mechanism analysis for entropy-bisection-probes.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { score } from '../../trials/paired.mjs';
import { assessModels } from '../../trials/decisions.mjs';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';

const EXPECTED_PINS = {
  'meta/muse-ember-1.1': { pin: 'meta', provider: 'Meta' },
  'tencent/hy4.1-flash': { pin: 'tencent/fp8', provider: 'Tencent' },
  'deepseek/deepseek-v4.1-flash-1214': { pin: 'pareto-inference/fp8', provider: 'Pareto Inference' },
  'mistralai/mistral-5-nano': { pin: 'mistral/contributor', provider: 'Mistral' },
};

const readJson = rel => JSON.parse(readFileSync(new URL(rel, import.meta.url), 'utf8'));

export function analyzeStudy(trialId = 'six-stage-pipelines') {
  const plan = readJson(`./trials/${trialId}/plan.json`);
  const obsPath = new URL(`./trials/${trialId}/observations.json`, import.meta.url);
  if (!existsSync(obsPath)) {
    throw new Error(`Missing observations.json at ${obsPath.pathname}`);
  }
  const obs = JSON.parse(readFileSync(obsPath, 'utf8'));
  assert.equal(obs.planHash, digest(plan), 'observations.json planHash mismatch');

  for (const row of obs.outcomes) {
    const route = EXPECTED_PINS[row.model];
    assert.ok(route, `Unexpected model ${row.model}`);
    assert.ok(Array.isArray(row.calls) && row.calls.length === row.turns, 'Call count must match turns');
    assert.ok(row.turns === 1 || row.turns === 2, 'Expected 1 or 2 calls per job');
    if (row.mark !== 'C') assert.equal(row.turns, 2, 'Non-cutoff jobs must execute strictly 2 calls');
    for (const c of row.calls) {
      assert.equal(c.model, row.model);
      assert.equal(c.pin, route.pin);
      assert.equal(c.provider, route.provider);
      assert.ok(Number.isFinite(c.usd) && c.usd >= 0);
    }
    assert.ok(Math.abs(sumUsd(row.calls) - row.usd) <= 1e-12, 'Job USD must equal sum of call charges');
  }

  const replayed = score(plan, obs);
  const arms = Object.keys(plan.arms);
  const byModelArm = [];

  for (const model of plan.models) {
    const editRows = new Map(
      obs.outcomes.filter(r => r.model === model && r.arm === 'immediate-edit-loop').map(r => [r.task, r])
    );
    const confirmRows = new Map(
      obs.outcomes.filter(r => r.model === model && r.arm === 'confirming-stage-probe').map(r => [r.task, r])
    );

    for (const arm of arms) {
      const rows = plan.tasks.map(t =>
        obs.outcomes.find(r => r.model === model && r.arm === arm && r.task === t && r.repeat === 1)
      );
      const passes = rows.filter(r => r.mark === 'P').length;
      const cutoffs = rows.filter(r => r.mark === 'C').length;
      const invalid = rows.filter(r => r.mark === 'I').length;
      const totalCalls = rows.reduce((s, r) => s + r.turns, 0);
      const usd = sumUsd(rows);

      const turn1Passes = arm === 'immediate-edit-loop' ? rows.filter(r => r.turn1Pass).length : null;
      const turn1PublicTraps = arm === 'immediate-edit-loop' ? rows.filter(r => r.turn1TrappedPublicOnly).length : null;
      const finalPublicTraps = rows.filter(r => r.finalTrappedPublicOnly).length;
      const validProbes = arm !== 'immediate-edit-loop' ? rows.filter(r => r.probeOk).length : null;
      const rootStageProbed = arm !== 'immediate-edit-loop' ? rows.filter(r => r.probedRootStage).length : null;
      const meanProbedStages = arm !== 'immediate-edit-loop'
        ? Number((rows.reduce((s, r) => s + (r.probedStages?.length ?? 0), 0) / rows.length).toFixed(2))
        : null;

      let gainsVsEdit = 0, validGainsVsEdit = 0, lossesVsEdit = 0;
      let gainsVsConfirm = 0, validGainsVsConfirm = 0, lossesVsConfirm = 0;
      for (const r of rows) {
        const e = editRows.get(r.task);
        const c = confirmRows.get(r.task);
        if (e.mark !== 'P' && r.mark === 'P') gainsVsEdit++;
        if (e.mark === 'F' && r.mark === 'P') validGainsVsEdit++;
        if (e.mark === 'P' && r.mark !== 'P') lossesVsEdit++;
        if (c.mark !== 'P' && r.mark === 'P') gainsVsConfirm++;
        if (c.mark === 'F' && r.mark === 'P') validGainsVsConfirm++;
        if (c.mark === 'P' && r.mark !== 'P') lossesVsConfirm++;
      }

      byModelArm.push({
        model,
        arm,
        passes,
        totalTasks: rows.length,
        totalCalls,
        turn1Passes,
        turn1PublicTraps,
        finalPublicTraps,
        validProbes,
        rootStageProbed,
        meanProbedStages,
        cutoffs,
        invalid,
        gainsVsEdit,
        validGainsVsEdit,
        lossesVsEdit,
        gainsVsConfirm,
        validGainsVsConfirm,
        lossesVsConfirm,
        usd: Number(usd.toFixed(6)),
        costPerPass: passes ? Number((usd / passes).toFixed(6)) : null,
      });
    }
  }

  const resPath = new URL(`./trials/${trialId}/result.json`, import.meta.url);
  let registryAssessment = null;
  if (existsSync(resPath)) {
    const result = JSON.parse(readFileSync(resPath, 'utf8'));
    assert.equal(result.planHash, replayed.planHash);
    assert.equal(result.date, replayed.date);
    assert.deepEqual(result.scores, replayed.scores);
    const comparisons = summarize(plan, result);
    registryAssessment = assessModels(plan, result, comparisons);
  }

  const totalCalls = obs.outcomes.reduce((s, r) => s + r.turns, 0);
  const totalUsd = Number(sumUsd(obs.outcomes).toFixed(6));
  return {
    planHash: replayed.planHash,
    totalJobs: obs.outcomes.length,
    totalCalls,
    totalUsd,
    byModelArm,
    registryAssessment,
  };
}

if (import.meta.main) {
  console.log(JSON.stringify(analyzeStudy(), null, 2));
}
