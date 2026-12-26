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
    readFileSync(new URL(`./trials/spec-admissibility-filter/${name}.json`, import.meta.url), 'utf8')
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

  const taskMeta = new Map(
    cases.map(c => {
      const t = c.tests();
      return [
        c.id,
        {
          validControl: c.validControl,
          oneWayTotal: t.oneWay.length,
          collisionTotal: t.collisions.length,
        },
      ];
    })
  );

  for (const row of obs.outcomes) {
    const route = EXPECTED_ROUTES[row.model];
    assert.ok(route, `Unexpected model ${row.model}`);
    assert.ok(Array.isArray(row.calls) && row.calls.length >= 1 && row.calls.length <= 3, 'Expected 1 to 3 calls');
    if (row.arm !== 'daubert-adjudicated-witness') {
      assert.ok(row.calls.length <= 2, `${row.arm} must use at most 2 calls`);
    }
    for (const c of row.calls) {
      assert.equal(c.model, row.model);
      assert.equal(c.pin, route.pin);
      assert.equal(c.provider, route.provider);
      assert.ok(Number.isFinite(c.usd) && c.usd > 0, 'Expected positive billed USD per call');
    }
    assert.ok(Math.abs(row.usd - sumUsd(row.calls)) <= 1e-12, 'Row USD must equal sum of call USDs');

    const meta = taskMeta.get(row.task);
    assert.ok(meta, `Unknown task ${row.task}`);
    assert.equal(row.validControl, meta.validControl);
    assert.equal(row.oneWayTotal, meta.oneWayTotal);
    assert.equal(row.collisionTotal, meta.collisionTotal);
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
    const unfiltRow = comparisons.find(r => r.model === m.model && r.arm === 'unfiltered-witness');
    const verdict = res.byModel[m.model].decision;
    if (m.status === 'promising' && m.passes >= unfiltRow.passes) {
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
      const buggy = subset.filter(o => !o.validControl);
      const valid = subset.filter(o => o.validControl);
      const colPass = subset.reduce((s, o) => s + o.collisionPassed, 0);
      const colTot = subset.reduce((s, o) => s + o.collisionTotal, 0);
      const apiCalls = subset.reduce((s, o) => s + o.calls.length, 0);
      const repairCalls = subset.filter(o => o.repairInvoked).length;
      const validSpoiled = valid.filter(o => o.mark === 'F').length;
      const validCutoffs = valid.filter(o => o.mark === 'C').length;
      const cutoffs = subset.filter(o => o.mark === 'C').length;
      const trueCxIn = subset.reduce((s, o) => s + (o.trueCxBeforeGate ?? 0), 0);
      const falseAlIn = subset.reduce((s, o) => s + (o.falseAlarmsBeforeGate ?? 0), 0);
      // Unfiltered probes can pass on both C0 and the oracle.
      const oraclePassSent = subset.reduce((s, o) => s + (o.trueCxDelivered ?? 0), 0);
      const oracleFailSent = subset.reduce((s, o) => s + (o.falseAlarmsDelivered ?? 0), 0);

      breakdown.push({
        model,
        arm,
        totalPasses: `${subset.filter(o => o.mark === 'P').length}/${subset.length}`,
        buggyRepaired: `${buggy.filter(o => o.mark === 'P').length}/${buggy.length}`,
        validPreserved: `${valid.filter(o => o.mark === 'P').length}/${valid.length}`,
        validSpoiled,
        validCutoffs,
        cutoffs,
        repairInvoked: `${repairCalls}/${subset.length}`,
        probesThrowingC0: `${trueCxIn} true / ${falseAlIn} false`,
        probesSentToBuilder: `${oraclePassSent} oracle pass / ${oracleFailSent} oracle fail`,
        collisions: `${colPass}/${colTot}`,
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
