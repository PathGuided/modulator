import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { assessModels } from '../../trials/decisions.mjs';
import { score } from '../../trials/paired.mjs';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';

const EXPECTED_PROVIDERS = {
  'meta/muse-ember-1.1': { pin: 'meta', provider: 'Meta' },
  'tencent/hy4.1-flash': { pin: 'tencent/fp8', provider: 'Tencent' },
  'deepseek/deepseek-v4.1-flash-1214': { pin: 'pareto-inference/fp8', provider: 'Pareto Inference' },
  'mistralai/mistral-5-nano': { pin: 'mistral/contributor', provider: 'Mistral' },
};

function readTrialJson(name) {
  return JSON.parse(
    readFileSync(new URL(`./trials/epsilon-boundary-contrasts/${name}.json`, import.meta.url), 'utf8')
  );
}

export function analyzeNearMissBoundaries(plan, obs) {
  assert.strictEqual(obs.planHash, digest(plan), 'observations.json planHash mismatch');
  assert.strictEqual(obs.outcomes.length, plan.models.length * plan.tasks.length * Object.keys(plan.arms).length);

  for (const row of obs.outcomes) {
    const expRoute = EXPECTED_PROVIDERS[row.model];
    assert.ok(expRoute, `Unexpected model ${row.model}`);
    assert.ok(['P', 'F', 'I', 'C'].includes(row.mark));
    assert.ok(row.call && typeof row.call === 'object');
    assert.strictEqual(row.call.model, row.model);
    assert.strictEqual(row.call.pin, expRoute.pin);
    assert.strictEqual(row.call.provider, expRoute.provider);
    assert.strictEqual(row.call.usd, row.usd);
    assert.strictEqual(row.call.ms, row.elapsedMs);
    assert.ok(Number.isInteger(row.call.input) && row.call.input > 0);
    assert.ok(Number.isInteger(row.call.output) && row.call.output > 0);
    if (row.call.cutoff) assert.strictEqual(row.mark, 'C');
  }

  const card = score(plan, obs);
  const byModelTelemetry = plan.models.map(model => {
    const mRows = obs.outcomes.filter(r => r.model === model);
    const armStats = Object.keys(plan.arms).map(arm => {
      const aRows = mRows.filter(r => r.arm === arm);
      const passes = aRows.filter(r => r.mark === 'P').length;
      const cutoffs = aRows.filter(r => r.mark === 'C').length;
      const invalid = aRows.filter(r => r.mark === 'I').length;
      const usd = sumUsd(aRows);
      const meanOutTokens = aRows.reduce((s, r) => s + r.call.output, 0) / aRows.length;
      const meanPreCodeChars = aRows.reduce((s, r) => s + r.preCodeChars, 0) / aRows.length;
      const meanMs = aRows.reduce((s, r) => s + r.elapsedMs, 0) / aRows.length;
      return {
        arm,
        passes,
        cutoffs,
        invalid,
        usd,
        costPerPass: passes ? usd / passes : null,
        meanOutTokens: Math.round(meanOutTokens),
        meanPreCodeChars: Math.round(meanPreCodeChars),
        meanMs: Math.round(meanMs),
      };
    });

    const orderedFor = arm => plan.tasks.map(t => mRows.find(r => r.arm === arm && r.task === t));
    const dr = orderedFor('direct');
    const we = orderedFor('worked-examples');
    const nm = orderedFor('near-miss-pairs');

    const pairDiff = (baseArr, testArr) => {
      let gains = 0, validGains = 0, losses = 0;
      const gainedTasks = [], lostTasks = [];
      for (let i = 0; i < plan.tasks.length; i++) {
        if (baseArr[i].mark !== 'P' && testArr[i].mark === 'P') {
          gains++;
          gainedTasks.push(`${plan.tasks[i]}(${baseArr[i].mark}->P)`);
          if (baseArr[i].mark === 'F') validGains++;
        }
        if (baseArr[i].mark === 'P' && testArr[i].mark !== 'P') {
          losses++;
          lostTasks.push(`${plan.tasks[i]}(P->${testArr[i].mark})`);
        }
      }
      return { gains, validGains, losses, gainedTasks, lostTasks };
    };

    return {
      model,
      vsWorkedExamples: pairDiff(we, nm),
      vsDirect: pairDiff(dr, nm),
      workedVsDirect: pairDiff(dr, we),
      arms: armStats,
    };
  });

  return {
    totalCalls: obs.outcomes.length,
    totalUsd: sumUsd(card.scores),
    card,
    byModelTelemetry,
  };
}

if (import.meta.main) {
  const plan = readTrialJson('plan');
  const obsPath = new URL('./trials/epsilon-boundary-contrasts/observations.json', import.meta.url);
  assert.ok(existsSync(obsPath), 'Missing observations.json for epsilon-boundary-contrasts');
  const obs = readTrialJson('observations');
  const report = analyzeNearMissBoundaries(plan, obs);

  const resultPath = new URL('./trials/epsilon-boundary-contrasts/result.json', import.meta.url);
  if (existsSync(resultPath)) {
    const saved = readTrialJson('result');
    assert.strictEqual(saved.planHash, report.card.planHash);
    assert.strictEqual(saved.date, report.card.date);
    assert.deepStrictEqual(saved.scores, report.card.scores);
    const comparisons = summarize(plan, saved);
    const assessments = assessModels(plan, saved, comparisons);

    for (const a of assessments) {
      const directPasses = saved.scores.find(s => s.model === a.model && s.arm === 'direct').marks.split('P').length - 1;
      const workedPasses = saved.scores.find(s => s.model === a.model && s.arm === 'worked-examples').marks.split('P').length - 1;
      let expectedDecision = 'hold';
      if (a.status === 'promising' && a.passes > directPasses) expectedDecision = 'advance';
      else if (a.status === 'harmful' || (a.passes < workedPasses && a.passes < directPasses)) expectedDecision = 'retire';
      assert.strictEqual(
        saved.byModel[a.model].decision,
        expectedDecision,
        `Decision mismatch for ${a.model}: got ${saved.byModel[a.model].decision}, expected ${expectedDecision}`
      );
    }
    console.log(JSON.stringify({ ...report, assessments }, null, 2));
  } else {
    console.log(JSON.stringify(report, null, 2));
  }
}
