// Offline analysis and scorecard verification for refinement-model-fuzzing.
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

export function analyzeStudy(trialId = 'stateful-structures') {
  const plan = readJson(`./trials/${trialId}/plan.json`);
  const obsPath = new URL(`./trials/${trialId}/observations.json`, import.meta.url);
  if (!existsSync(obsPath)) {
    throw new Error(`Missing observations.json at ${obsPath.pathname}`);
  }
  const obs = JSON.parse(readFileSync(obsPath, 'utf8'));
  assert.equal(obs.planHash, digest(plan), 'observations.json planHash mismatch');

  // Validate every observation row and provider receipt
  for (const row of obs.outcomes) {
    const route = EXPECTED_PINS[row.model];
    assert.ok(route, `Unexpected model ${row.model}`);
    assert.ok(Array.isArray(row.calls) && row.calls.length === row.turns, 'Call count must match turns');
    assert.ok(row.turns === 1 || row.turns === 2, 'Expected 1 or 2 turns');
    if (row.turns === 2) assert.equal(row.gateTriggered, true);
    for (const c of row.calls) {
      assert.equal(c.model, row.model);
      assert.equal(c.pin, route.pin);
      assert.equal(c.provider, route.provider);
      assert.ok(Number.isFinite(c.usd) && c.usd >= 0);
    }
    assert.ok(Math.abs(sumUsd(row.calls) - row.usd) <= 1e-12, 'Job USD must equal sum of turn calls');
  }

  const replayed = score(plan, obs);
  const arms = Object.keys(plan.arms);
  const byModelArm = [];

  for (const model of plan.models) {
    const unitRows = new Map(
      obs.outcomes.filter(r => r.model === model && r.arm === 'unit-test-gate').map(r => [r.task, r])
    );
    const advRows = new Map(
      obs.outcomes.filter(r => r.model === model && r.arm === 'adversarial-hand-tests').map(r => [r.task, r])
    );

    for (const arm of arms) {
      const rows = plan.tasks.map(t =>
        obs.outcomes.find(r => r.model === model && r.arm === arm && r.task === t && r.repeat === 1)
      );
      const t1Pass = r => r.turn1FunctionalOk && r.turn1ComplexityOk;
      const passes = rows.filter(r => r.mark === 'P').length;
      const turn1Passes = rows.filter(t1Pass).length;
      const gateTriggers = rows.filter(r => r.gateTriggered).length;
      // These labels compare gate triggers to the original grade. The observations
      // omit gate errors, so neither count identifies the cause of a trigger.
      const trueCatches = rows.filter(r => !t1Pass(r) && r.gateTriggered).length;
      const falseAlarms = rows.filter(r => t1Pass(r) && r.gateTriggered).length;
      const escapedDefects = rows.filter(r => !t1Pass(r) && !r.gateTriggered && r.mark === 'F').length;
      const rescues = rows.filter(r => !t1Pass(r) && r.mark === 'P').length;
      const spoils = rows.filter(r => t1Pass(r) && r.mark !== 'P').length;
      const complexityFails = rows.filter(r => r.finalFunctionalOk && !r.finalComplexityOk).length;
      const cutoffs = rows.filter(r => r.mark === 'C').length;
      const invalid = rows.filter(r => r.mark === 'I').length;
      const totalCalls = rows.reduce((s, r) => s + r.turns, 0);
      const usd = sumUsd(rows);

      let gainsVsUnit = 0, lossesVsUnit = 0, gainsVsAdv = 0, lossesVsAdv = 0;
      for (const r of rows) {
        const u = unitRows.get(r.task);
        const a = advRows.get(r.task);
        if (u.mark !== 'P' && r.mark === 'P') gainsVsUnit++;
        if (u.mark === 'P' && r.mark !== 'P') lossesVsUnit++;
        if (a.mark !== 'P' && r.mark === 'P') gainsVsAdv++;
        if (a.mark === 'P' && r.mark !== 'P') lossesVsAdv++;
      }

      byModelArm.push({
        model,
        arm,
        passes,
        turn1Passes,
        totalTasks: rows.length,
        totalCalls,
        gateTriggers,
        trueCatches,
        falseAlarms,
        escapedDefects,
        rescues,
        spoils,
        complexityFails,
        cutoffs,
        invalid,
        gainsVsUnit,
        lossesVsUnit,
        gainsVsAdv,
        lossesVsAdv,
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
  return { planHash: replayed.planHash, totalJobs: obs.outcomes.length, totalCalls, totalUsd, byModelArm, registryAssessment };
}

if (import.meta.main) {
  const report = analyzeStudy();
  console.log(JSON.stringify(report, null, 2));
}
