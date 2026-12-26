// Offline analysis and scorecard verification for weakest-precondition-backward.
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

export function analyzeStudy(trialId = 'paired-invariants') {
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
    assert.equal(row.call.model, row.model);
    assert.equal(row.call.pin, route.pin);
    assert.equal(row.call.provider, route.provider);
    assert.ok(Number.isFinite(row.usd) && row.usd >= 0);
    assert.equal(row.call.usd, row.usd);
  }

  const replayed = score(plan, obs);
  const arms = Object.keys(plan.arms);
  const byModelArm = [];

  for (const model of plan.models) {
    const directMap = new Map(
      obs.outcomes.filter(r => r.model === model && r.arm === 'direct').map(r => [r.task, r])
    );
    const fwdMap = new Map(
      obs.outcomes.filter(r => r.model === model && r.arm === 'forward-branch-trace').map(r => [r.task, r])
    );

    for (const arm of arms) {
      const rows = plan.tasks.map(t =>
        obs.outcomes.find(r => r.model === model && r.arm === arm && r.task === t && r.repeat === 1)
      );
      const passes = rows.filter(r => r.mark === 'P').length;
      const bugPasses = rows.filter(r => r.expectedVerdict === 'reject' && r.mark === 'P').length;
      const okPasses = rows.filter(r => r.expectedVerdict === 'accept' && r.mark === 'P').length;
      const falseAccepts = rows.filter(r => r.outcomeKind === 'false_accept').length;
      const wrongInvariants = rows.filter(r => r.outcomeKind === 'wrong_invariant').length;
      const falseRejects = rows.filter(r => r.outcomeKind === 'false_reject').length;
      const cutoffs = rows.filter(r => r.mark === 'C').length;
      const invalid = rows.filter(r => r.mark === 'I').length;
      const meanOutTokens = Math.round(rows.reduce((s, r) => s + (r.call.output ?? 0), 0) / rows.length);
      const usd = sumUsd(rows);

      let gainsVsDirect = 0, lossesVsDirect = 0, gainsVsFwd = 0, lossesVsFwd = 0;
      for (const r of rows) {
        const d = directMap.get(r.task);
        const f = fwdMap.get(r.task);
        if (d.mark !== 'P' && r.mark === 'P') gainsVsDirect++;
        if (d.mark === 'P' && r.mark !== 'P') lossesVsDirect++;
        if (f.mark !== 'P' && r.mark === 'P') gainsVsFwd++;
        if (f.mark === 'P' && r.mark !== 'P') lossesVsFwd++;
      }

      // Twin-pair consistency: both -bug and -ok passed simultaneously on the same domain family
      let twinPairsSolved = 0;
      for (let i = 0; i < rows.length; i += 2) {
        if (rows[i].mark === 'P' && rows[i + 1].mark === 'P') twinPairsSolved++;
      }

      byModelArm.push({
        model,
        arm,
        passes,
        bugPasses,
        okPasses,
        twinPairsSolved,
        falseAccepts,
        wrongInvariants,
        falseRejects,
        cutoffs,
        invalid,
        meanOutTokens,
        gainsVsDirect,
        lossesVsDirect,
        gainsVsFwd,
        lossesVsFwd,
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

  const totalUsd = Number(sumUsd(obs.outcomes).toFixed(6));
  return { planHash: replayed.planHash, totalCalls: obs.outcomes.length, totalUsd, byModelArm, registryAssessment };
}

if (import.meta.main) {
  const report = analyzeStudy();
  console.log(JSON.stringify(report, null, 2));
}
