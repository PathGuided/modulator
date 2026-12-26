// Deterministic offline scorecard and mechanism analysis for executed-metamorphic-fuzz.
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

export function analyzeStudy(trialId = 'oracle-free-engines') {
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
    assert.ok(row.turns >= 1 && row.turns <= 3, 'Expected 1..3 calls per decoupled job');
    if (row.turns === 3) assert.equal(row.gateTriggered, true);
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
    const handRows = new Map(
      obs.outcomes.filter(r => r.model === model && r.arm === 'hand-unit-gate').map(r => [r.task, r])
    );
    const boundsRows = new Map(
      obs.outcomes.filter(r => r.model === model && r.arm === 'random-bounds-fuzz').map(r => [r.task, r])
    );

    for (const arm of arms) {
      const rows = plan.tasks.map(t =>
        obs.outcomes.find(r => r.model === model && r.arm === arm && r.task === t && r.repeat === 1)
      );
      const passes = rows.filter(r => r.mark === 'P').length;
      const call1Passes = rows.filter(r => r.call1Pass).length;
      const gateTriggers = rows.filter(r => r.gateTriggered).length;
      const trueCatches = rows.filter(r => !r.call1Pass && r.gateTriggered).length;
      const falseAlarms = rows.filter(r => r.call1Pass && r.gateTriggered).length;
      const escapedDefects = rows.filter(r => !r.call1Pass && !r.gateTriggered && r.mark === 'F').length;
      const rescues = rows.filter(r => !r.call1Pass && r.mark === 'P').length;
      const spoils = rows.filter(r => r.call1Pass && r.mark !== 'P').length;
      const cutoffs = rows.filter(r => r.mark === 'C').length;
      const invalid = rows.filter(r => r.mark === 'I').length;
      const totalCalls = rows.reduce((s, r) => s + r.turns, 0);
      const usd = sumUsd(rows);

      let gainsVsHand = 0, validGainsVsHand = 0, lossesVsHand = 0;
      let gainsVsBounds = 0, validGainsVsBounds = 0, lossesVsBounds = 0;
      for (const r of rows) {
        const h = handRows.get(r.task);
        const b = boundsRows.get(r.task);
        if (h.mark !== 'P' && r.mark === 'P') gainsVsHand++;
        if (h.mark === 'F' && r.mark === 'P') validGainsVsHand++;
        if (h.mark === 'P' && r.mark !== 'P') lossesVsHand++;
        if (b.mark !== 'P' && r.mark === 'P') gainsVsBounds++;
        if (b.mark === 'F' && r.mark === 'P') validGainsVsBounds++;
        if (b.mark === 'P' && r.mark !== 'P') lossesVsBounds++;
      }

      byModelArm.push({
        model,
        arm,
        call1Passes,
        passes,
        totalTasks: rows.length,
        totalCalls,
        gateTriggers,
        trueCatches,
        falseAlarms,
        escapedDefects,
        rescues,
        spoils,
        cutoffs,
        invalid,
        gainsVsHand,
        validGainsVsHand,
        lossesVsHand,
        gainsVsBounds,
        validGainsVsBounds,
        lossesVsBounds,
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
