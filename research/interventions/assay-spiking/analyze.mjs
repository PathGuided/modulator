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
    readFileSync(new URL(`./trials/greenfield-host-seams/${name}.json`, import.meta.url), 'utf8')
  );
}

export function analyzeAssaySpiking(plan, obs) {
  assert.strictEqual(obs.planHash, digest(plan), 'observations.json planHash mismatch');
  assert.strictEqual(obs.outcomes.length, plan.models.length * plan.tasks.length * Object.keys(plan.arms).length);

  for (const row of obs.outcomes) {
    const expRoute = EXPECTED_PROVIDERS[row.model];
    assert.ok(expRoute, `Unexpected model ${row.model}`);
    assert.ok(['P', 'F', 'I', 'C'].includes(row.mark));
    assert.ok(['P', 'F', 'I', 'C'].includes(row.turn1Mark));
    assert.ok(Array.isArray(row.calls) && (row.calls.length === 1 || row.calls.length === 2));
    assert.strictEqual(row.turns, row.calls.length);
    assert.ok(Math.abs(sumUsd(row.calls) - row.usd) < 1e-12);
    assert.strictEqual(row.calls.reduce((s, c) => s + c.ms, 0), row.elapsedMs);

    for (const c of row.calls) {
      assert.strictEqual(c.model, row.model);
      assert.strictEqual(c.pin, expRoute.pin);
      assert.strictEqual(c.provider, expRoute.provider);
      assert.ok(Number.isFinite(c.usd) && c.usd >= 0);
      assert.ok(Number.isInteger(c.input) && c.input > 0);
      assert.ok(Number.isInteger(c.output) && c.output > 0);
    }

    if (row.gateAction === 'cutoff_turn1') {
      assert.strictEqual(row.turns, 1);
      assert.strictEqual(row.mark, 'C');
    } else if (row.arm === 'test-gate') {
      assert.strictEqual(row.turns, row.turn1SelfTestOk ? 1 : 2);
    } else if (row.arm === 'blind-self-recheck') {
      assert.strictEqual(row.turns, 2);
    } else if (row.arm === 'spiked-assay-gate') {
      const needTurn2 = !row.turn1SelfTestOk || row.turn1SurvivingSpikes > 0;
      assert.strictEqual(row.turns, needTurn2 ? 2 : 1);
    }
  }

  const card = score(plan, obs);
  const byModelTelemetry = plan.models.map(model => {
    const mRows = obs.outcomes.filter(r => r.model === model);
    const armStats = Object.keys(plan.arms).map(arm => {
      const aRows = mRows.filter(r => r.arm === arm);
      const passes = aRows.filter(r => r.mark === 'P').length;
      const t1Passes = aRows.filter(r => r.turn1Mark === 'P').length;
      const vacuousT1 = aRows.filter(r => r.turn1SelfTestOk && r.turn1Mark !== 'P').length;
      const turn2Triggered = aRows.filter(r => r.turns === 2).length;
      const rescuedOnT2 = aRows.filter(r => r.turns === 2 && r.turn1Mark !== 'P' && r.mark === 'P').length;
      const spoiledOnT2 = aRows.filter(r => r.turns === 2 && r.turn1Mark === 'P' && r.mark !== 'P').length;
      const greenT1Rows = aRows.filter(r => r.turn1SelfTestOk);
      const meanSurvivingSpikes = greenT1Rows.length
        ? greenT1Rows.reduce((s, r) => s + r.turn1SurvivingSpikes, 0) / greenT1Rows.length
        : 0;
      const zeroSpikeEarlyAccepts = aRows.filter(r => r.turn1SelfTestOk && r.turn1SurvivingSpikes === 0).length;
      const usd = sumUsd(aRows);
      const calls = aRows.reduce((s, r) => s + r.turns, 0);
      const cutoffs = aRows.filter(r => r.mark === 'C').length;
      const invalid = aRows.filter(r => r.mark === 'I').length;
      return {
        arm,
        passes,
        t1Passes,
        vacuousT1,
        turn2Triggered,
        rescuedOnT2,
        spoiledOnT2,
        zeroSpikeEarlyAccepts,
        meanSurvivingSpikes: Number(meanSurvivingSpikes.toFixed(2)),
        calls,
        cutoffs,
        invalid,
        usd,
        costPerPass: passes ? usd / passes : null,
      };
    });

    // Paired versus test-gate AND versus blind-self-recheck in plan task order
    const orderedFor = arm => plan.tasks.map(t => mRows.find(r => r.arm === arm && r.task === t));
    const tg = orderedFor('test-gate');
    const br = orderedFor('blind-self-recheck');
    const sg = orderedFor('spiked-assay-gate');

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
      vsBlindRecheck: pairDiff(br, sg),
      vsTestGate: pairDiff(tg, sg),
      blindVsTestGate: pairDiff(tg, br),
      arms: armStats,
    };
  });

  const allCalls = obs.outcomes.flatMap(r => r.calls);
  const spikerRuns = obs.outcomes.filter(r => r.turn1TotalSpikes > 0);
  const meanSpikerMs = spikerRuns.length
    ? spikerRuns.reduce((s, r) => s + r.turn1SpikerMs, 0) / spikerRuns.length
    : 0;

  return {
    totalCalls: allCalls.length,
    totalUsd: sumUsd(card.scores),
    meanSpikerMs: Number(meanSpikerMs.toFixed(2)),
    card,
    byModelTelemetry,
  };
}

if (import.meta.main) {
  const plan = readTrialJson('plan');
  const obs = readTrialJson('observations');
  const report = analyzeAssaySpiking(plan, obs);

  const resultPath = new URL('./trials/greenfield-host-seams/result.json', import.meta.url);
  if (existsSync(resultPath)) {
    const saved = readTrialJson('result');
    assert.strictEqual(saved.planHash, report.card.planHash);
    assert.strictEqual(saved.date, report.card.date);
    assert.deepStrictEqual(saved.scores, report.card.scores);
    const comparisons = summarize(plan, saved);
    const assessments = assessModels(plan, saved, comparisons);

    // Verify pre-registered decision rule (plus mechanistic firing check so 0-trigger noise never falsely advances)
    for (const a of assessments) {
      const tgPasses = saved.scores.find(s => s.model === a.model && s.arm === 'test-gate').marks.split('P').length - 1;
      const mTel = report.byModelTelemetry.find(t => t.model === a.model);
      const sgArm = mTel.arms.find(x => x.arm === 'spiked-assay-gate');
      const spikeGateFired = obs.outcomes.some(
        r => r.model === a.model && r.arm === 'spiked-assay-gate' && r.gateAction === 'surviving_spikes'
      );
      let expectedDecision = 'hold';
      if (a.status === 'promising' && a.passes > tgPasses && spikeGateFired && sgArm.rescuedOnT2 > 0) {
        expectedDecision = 'advance';
      } else if (a.status === 'harmful' || a.passes < tgPasses) {
        expectedDecision = 'retire';
      }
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
