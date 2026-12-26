import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { assessModels } from '../../trials/decisions.mjs';
import { score } from '../../trials/paired.mjs';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { cases } from './cases.mjs';

const EXPECTED_ROUTES = {
  'meta/muse-ember-1.1': { pin: 'meta', provider: 'Meta' },
  'tencent/hy4.1-flash': { pin: 'tencent/fp8', provider: 'Tencent' },
  'deepseek/deepseek-v4.1-flash-1214': { pin: 'pareto-inference/fp8', provider: 'Pareto Inference' },
  'mistralai/mistral-5-nano': { pin: 'mistral/contributor', provider: 'Mistral' },
};

function readTrialJson(name) {
  return JSON.parse(
    readFileSync(new URL(`./trials/fresh-vs-instream-refactor/${name}.json`, import.meta.url), 'utf8')
  );
}

export function analyze() {
  const plan = readTrialJson('plan');
  const obs = readTrialJson('observations');
  const res = readTrialJson('result');

  assert.equal(obs.planHash, digest(plan));
  assert.equal(res.planHash, digest(plan));
  assert.equal(
    obs.outcomes.length,
    plan.models.length * Object.keys(plan.arms).length * plan.tasks.length * plan.repeats
  );

  const taskTotals = new Map(
    cases.map(c => {
      const t = c.tests();
      return [c.id, { oneWayTotal: t.oneWay.length, collisionTotal: t.collisions.length }];
    })
  );

  for (const row of obs.outcomes) {
    const route = EXPECTED_ROUTES[row.model];
    assert.ok(route, `Unexpected model ${row.model}`);
    assert.ok(Array.isArray(row.calls) && row.calls.length >= 1 && row.calls.length <= 2, 'Expected 1 or 2 calls');
    if (row.arm !== 'fresh-epistemic-refactor') {
      assert.equal(row.calls.length, 1, `${row.arm} must use 1 call`);
    }
    for (const c of row.calls) {
      assert.equal(c.model, row.model);
      assert.equal(c.pin, route.pin);
      assert.equal(c.provider, route.provider);
      assert.ok(Number.isFinite(c.usd) && c.usd > 0, 'Expected positive billed USD per call');
    }
    assert.ok(Math.abs(row.usd - sumUsd(row.calls)) <= 1e-12, 'Row USD must equal sum of call USDs');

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
  assert.ok(isDeepStrictEqual(card.scores, res.scores), 'Reconstructed scorecard does not match result.json');

  const comparisons = summarize(plan, res);
  const assessments = assessModels(plan, res, comparisons);

  for (const m of assessments) {
    const directRow = comparisons.find(r => r.model === m.model && r.arm === 'direct');
    const verdict = res.byModel[m.model].decision;
    if (m.status === 'promising' && m.passes > directRow.passes) {
      assert.equal(verdict, 'advance', `Expected advance for ${m.model}`);
    } else if (m.losses > m.validGains) {
      assert.equal(verdict, 'retire', `Expected retire for ${m.model}`);
    } else {
      assert.equal(verdict, 'hold', `Expected hold for ${m.model}`);
    }
  }

  const breakdown = [];
  for (const model of plan.models) {
    for (const arm of Object.keys(plan.arms)) {
      const subset = obs.outcomes.filter(o => o.model === model && o.arm === arm);
      const owPass = subset.reduce((s, o) => s + o.oneWayPassed, 0);
      const owTot = subset.reduce((s, o) => s + o.oneWayTotal, 0);
      const colPass = subset.reduce((s, o) => s + o.collisionPassed, 0);
      const colTot = subset.reduce((s, o) => s + o.collisionTotal, 0);
      const draft1Passes = subset.filter(o => o.draft1Mark === 'P').length;
      const rescuedFromDraft1 = subset.filter(o => o.draft1Mark !== 'P' && o.mark === 'P').length;
      const spoiledFromDraft1 = subset.filter(o => o.draft1Mark === 'P' && o.mark !== 'P').length;
      const apiCalls = subset.reduce((s, o) => s + o.calls.length, 0);
      const outTok = subset.reduce((s, o) => s + o.calls.reduce((t, c) => t + (c.output ?? 0), 0), 0);

      breakdown.push({
        model,
        arm,
        finalPasses: `${subset.filter(o => o.mark === 'P').length}/${subset.length}`,
        draft1Passes: arm === 'direct' ? 'n/a' : `${draft1Passes}/${subset.length}`,
        rescuedFromDraft1: arm === 'direct' ? 0 : rescuedFromDraft1,
        spoiledFromDraft1: arm === 'direct' ? 0 : spoiledFromDraft1,
        oneWay: `${owPass}/${owTot}`,
        collisions: `${colPass}/${colTot}`,
        collisionRate: Number((colPass / colTot).toFixed(4)),
        meanOutputTokens: Math.round(outTok / subset.length),
        apiCalls,
        usd: Number(sumUsd(subset).toFixed(6)),
      });
    }
  }

  return {
    planHash: res.planHash,
    totalAssignments: obs.outcomes.length,
    totalApiCalls: obs.outcomes.reduce((s, o) => s + o.calls.length, 0),
    totalUsd: Number(sumUsd(obs.outcomes).toFixed(6)),
    assessments,
    breakdown,
  };
}

if (import.meta.main) {
  console.log(JSON.stringify(analyze(), null, 2));
}
