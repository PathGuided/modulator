import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { assessModels } from '../../trials/decisions.mjs';
import { score } from '../../trials/paired.mjs';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { cases } from './cases.mjs';
import { invertedCases } from './cases-inverted.mjs';

const EXPECTED_ROUTES = {
  'meta/muse-ember-1.1': { pin: 'meta', provider: 'Meta' },
  'tencent/hy4.1-flash': { pin: 'tencent/fp8', provider: 'Tencent' },
  'deepseek/deepseek-v4.1-flash-1214': { pin: 'pareto-inference/fp8', provider: 'Pareto Inference' },
  'mistralai/mistral-5-nano': { pin: 'mistral/contributor', provider: 'Mistral' },
};

function readTrialJson(trialId, name) {
  return JSON.parse(
    readFileSync(new URL(`./trials/${trialId}/${name}.json`, import.meta.url), 'utf8')
  );
}

export function analyzeTrial(trialId, suiteCases) {
  const plan = readTrialJson(trialId, 'plan');
  const obs = readTrialJson(trialId, 'observations');
  const res = readTrialJson(trialId, 'result');

  assert.equal(obs.planHash, digest(plan));
  assert.equal(res.planHash, digest(plan));
  assert.equal(obs.outcomes.length, plan.models.length * Object.keys(plan.arms).length * plan.tasks.length * plan.repeats);

  const taskTotals = new Map(
    suiteCases.map(c => {
      const t = c.tests();
      return [c.id, { oneWayTotal: t.oneWay.length, collisionTotal: t.collisions.length }];
    })
  );

  for (const row of obs.outcomes) {
    const route = EXPECTED_ROUTES[row.model];
    assert.ok(route, `Unexpected model ${row.model}`);
    assert.equal(row.call?.model, row.model);
    assert.equal(row.call?.pin, route.pin);
    assert.equal(row.call?.provider, route.provider);
    assert.ok(Number.isFinite(row.usd) && row.usd > 0, 'Expected positive billed USD');
    assert.equal(row.usd, row.call?.usd);
    const expectedTotals = taskTotals.get(row.task);
    assert.ok(expectedTotals, `Unknown task ${row.task}`);
    assert.equal(row.oneWayTotal, expectedTotals.oneWayTotal);
    assert.equal(row.collisionTotal, expectedTotals.collisionTotal);
    if (row.mark === 'P') {
      assert.equal(row.oneWayPassed, row.oneWayTotal);
      assert.equal(row.collisionPassed, row.collisionTotal);
    }
  }

  const card = score(plan, obs);
  assert.equal(card.planHash, res.planHash);
  assert.equal(card.date, res.date);
  assert.ok(isDeepStrictEqual(card.scores, res.scores), `Reconstructed scorecard does not match ${trialId}/result.json`);

  const comparisons = summarize(plan, res);
  const assessments = assessModels(plan, res, comparisons);

  for (const m of assessments) {
    const directRow = comparisons.find(r => r.model === m.model && r.arm === 'direct');
    const verdict = res.byModel[m.model].decision;
    if (m.status === 'promising' && m.passes >= directRow.passes) {
      assert.equal(verdict, 'advance', `Expected advance for ${m.model} in ${trialId}`);
    } else if (m.losses > m.validGains) {
      assert.equal(verdict, 'retire', `Expected retire for ${m.model} in ${trialId}`);
    } else {
      assert.equal(verdict, 'hold', `Expected hold for ${m.model} in ${trialId}`);
    }
  }

  const subVectors = [];
  for (const model of plan.models) {
    for (const arm of Object.keys(plan.arms)) {
      const subset = obs.outcomes.filter(o => o.model === model && o.arm === arm);
      const owPass = subset.reduce((s, o) => s + o.oneWayPassed, 0);
      const owTot = subset.reduce((s, o) => s + o.oneWayTotal, 0);
      const colPass = subset.reduce((s, o) => s + o.collisionPassed, 0);
      const colTot = subset.reduce((s, o) => s + o.collisionTotal, 0);
      const outTok = subset.reduce((s, o) => s + (o.call?.output ?? 0), 0);
      subVectors.push({
        model,
        arm,
        fullPasses: subset.filter(o => o.mark === 'P').length,
        tasks: subset.length,
        oneWayRate: Number((owPass / owTot).toFixed(4)),
        collisionRate: Number((colPass / colTot).toFixed(4)),
        oneWay: `${owPass}/${owTot}`,
        collisions: `${colPass}/${colTot}`,
        meanOutputTokens: Math.round(outTok / subset.length),
        usd: Number(sumUsd(subset).toFixed(6)),
      });
    }
  }

  return {
    trialId,
    planHash: res.planHash,
    totalCalls: obs.outcomes.length,
    totalUsd: Number(sumUsd(obs.outcomes).toFixed(6)),
    assessments,
    subVectors,
  };
}

export function analyze() {
  return {
    scrConditionTables: analyzeTrial('scr-condition-tables', cases),
    invertedClausePrecedence: analyzeTrial('inverted-clause-precedence', invertedCases),
  };
}

if (import.meta.main) {
  console.log(JSON.stringify(analyze(), null, 2));
}
