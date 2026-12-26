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
    readFileSync(new URL(`./trials/executable-collision-probes/${name}.json`, import.meta.url), 'utf8')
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
    assert.ok(Array.isArray(row.calls) && row.calls.length >= 1 && row.calls.length <= 2, 'Expected 1 or 2 calls');
    if (row.arm === 'static-self-repair') {
      assert.equal(row.calls.length, 1, 'static-self-repair must use exactly 1 call');
    } else if (row.witnessTriggered) {
      assert.equal(row.calls.length, 2, 'Triggered witness arm must use 2 calls');
    } else {
      assert.equal(row.calls.length, 1, 'Untriggered witness arm must retain C0 at 1-call cost');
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
    const staticRow = comparisons.find(r => r.model === m.model && r.arm === 'static-self-repair');
    const verdict = res.byModel[m.model].decision;
    if (m.status === 'promising' && m.passes >= staticRow.passes) {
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
      const owPass = subset.reduce((s, o) => s + o.oneWayPassed, 0);
      const owTot = subset.reduce((s, o) => s + o.oneWayTotal, 0);
      const colPass = subset.reduce((s, o) => s + o.collisionPassed, 0);
      const colTot = subset.reduce((s, o) => s + o.collisionTotal, 0);
      const apiCalls = subset.reduce((s, o) => s + o.calls.length, 0);
      const hasWitness = arm !== 'static-self-repair';
      // A probe can trigger repair even when it also fails on the reference oracle.
      const confirmed = buggy.filter(o => o.trueCounterexamples > 0).length;
      const buggyTriggered = buggy.filter(o => o.witnessTriggered).length;
      const validTriggered = valid.filter(o => o.witnessTriggered).length;
      const trueCx = subset.reduce((s, o) => s + (o.trueCounterexamples ?? 0), 0);
      const falseAlarms = subset.reduce((s, o) => s + (o.falseAlarmProbes ?? 0), 0);

      breakdown.push({
        model,
        arm,
        totalPasses: `${subset.filter(o => o.mark === 'P').length}/${subset.length}`,
        buggyRepaired: `${buggy.filter(o => o.mark === 'P').length}/${buggy.length}`,
        validPreserved: `${valid.filter(o => o.mark === 'P').length}/${valid.length}`,
        buggyTriggerRate: hasWitness ? `${buggyTriggered}/${buggy.length}` : null,
        buggyWitnessRecall: hasWitness ? `${confirmed}/${buggy.length}` : null,
        validFalseTrigger: hasWitness ? `${validTriggered}/${valid.length}` : null,
        trueCounterexamples: trueCx,
        falseAlarmProbes: falseAlarms,
        oneWay: `${owPass}/${owTot}`,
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
