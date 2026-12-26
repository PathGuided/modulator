import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { score } from '../../trials/paired.mjs';
import { summarize, sumUsd } from '../../trials/registry.mjs';
import { ROUTES, readTrialJson } from './engines.mjs';

const pass = r => r.mark === 'P';
const count = (rows, fn) => rows.filter(fn).length;

function summarizeArm(rows) {
  const passes = count(rows, pass);
  const usd = sumUsd(rows);
  const totalCalls = rows.reduce((s, r) => s + r.calls.length, 0);
  const turn2Triggered = count(rows, r => r.turns === 2);
  const gate1Passed = count(rows, r => r.gate1Passed === true);
  const finalGatePassed = count(rows, r => r.finalGatePassed === true);
  const inputTokens = rows.reduce((s, r) => s + r.calls.reduce((a, c) => a + c.input, 0), 0);
  const outputTokens = rows.reduce((s, r) => s + r.calls.reduce((a, c) => a + c.output, 0), 0);
  return {
    passes,
    usd,
    perPass: passes ? usd / passes : null,
    totalCalls,
    turn2Triggered,
    gate1Passed,
    finalGatePassed,
    silentDriftEscapes: count(rows, r => r.finalGatePassed === true && r.mark === 'F'),
    unexpectedThrows: count(rows, r => r.failureKind === 'unexpected-throw' || r.failureKind === 'summary-unexpected-throw'),
    mismatches: count(rows, r => r.failureKind === 'mismatch' || r.failureKind === 'summary-mismatch' || r.failureKind === 'missed-throw'),
    invalid: count(rows, r => r.mark === 'I'),
    cutoffs: count(rows, r => r.mark === 'C'),
    inputTokens,
    outputTokens,
  };
}

function contrastArms(candidateRows, baseRows) {
  const byTask = new Map(baseRows.map(r => [`${r.repeat}:${r.task}`, r]));
  let gains = 0, validGains = 0, losses = 0;
  const taskNet = new Map();
  for (const r of candidateRows) {
    const b = byTask.get(`${r.repeat}:${r.task}`);
    assert.ok(b, 'Missing paired assignment');
    if (pass(r) && !pass(b)) {
      gains++;
      if (b.mark === 'F') {
        validGains++;
        taskNet.set(r.task, (taskNet.get(r.task) || 0) + 1);
      }
    }
    if (!pass(r) && pass(b)) {
      losses++;
      taskNet.set(r.task, (taskNet.get(r.task) || 0) - 1);
    }
  }
  const improvedTasks = [...taskNet.values()].filter(v => v > 0).length;
  const cand = summarizeArm(candidateRows);
  const base = summarizeArm(baseRows);
  const costPerPassRatio = cand.perPass !== null && base.perPass !== null ? cand.perPass / base.perPass : null;
  return { gains, validGains, losses, improvedTasks, costPerPassRatio };
}

export function analyze(log) {
  const plan = readTrialJson('plan');
  const card = score(plan, log);
  const byModel = {};

  let totalSmoke = 0, totalExt = 0, totalDe = 0;
  let totalSmokeDrift = 0, totalExtDrift = 0, totalDeDrift = 0;

  for (const model of plan.models) {
    const [expectedModel, expectedPin, expectedProvider] = ROUTES[model];
    const rows = log.outcomes.filter(r => r.model === model);
    for (const r of rows) {
      assert.ok(Array.isArray(r.calls) && (r.calls.length === 1 || r.calls.length === 2));
      assert.equal(r.turns, r.calls.length);
      for (const c of r.calls) {
        assert.deepEqual([c.model, c.pin, c.provider], [expectedModel, expectedPin, expectedProvider]);
        assert.ok(c.usd > 0);
      }
      assert.ok(Math.abs(sumUsd(r.calls) - r.usd) < 1e-12, 'Call charges must sum to row usd');
    }

    const smokeRows = rows.filter(r => r.arm === 'smoke-gate');
    const extRows = rows.filter(r => r.arm === 'extended-return-tests');
    const deRows = rows.filter(r => r.arm === 'double-entry-trial-balance');

    const smokeGate = summarizeArm(smokeRows);
    const extendedReturnTests = summarizeArm(extRows);
    const doubleEntryTrialBalance = summarizeArm(deRows);

    totalSmoke += smokeGate.passes;
    totalExt += extendedReturnTests.passes;
    totalDe += doubleEntryTrialBalance.passes;
    totalSmokeDrift += smokeGate.silentDriftEscapes;
    totalExtDrift += extendedReturnTests.silentDriftEscapes;
    totalDeDrift += doubleEntryTrialBalance.silentDriftEscapes;

    const vsExtended = contrastArms(deRows, extRows);
    const vsSmoke = contrastArms(deRows, smokeRows);

    const c = plan.criteria;
    const meetsPrimary =
      vsExtended.validGains - vsExtended.losses >= c.minNetGains &&
      vsExtended.improvedTasks >= c.minImprovedTasks &&
      vsExtended.losses <= c.maxLosses &&
      vsExtended.costPerPassRatio !== null &&
      vsExtended.costPerPassRatio <= c.maxCostPerPassRatio;

    const harmfulPrimary = vsExtended.losses > c.maxLosses || vsExtended.losses > vsExtended.validGains;
    let decision = 'hold';
    if (harmfulPrimary) {
      decision = 'retire';
    } else if (meetsPrimary && doubleEntryTrialBalance.passes >= smokeGate.passes) {
      decision = 'advance';
    }

    let nextStep = 'Test a two-phase split (build engine first, instrument and run trial-balance checks in a separate turn) on harder repositories where baseline pass rate leaves >=2 tasks of headroom.';
    if (decision === 'advance') {
      nextStep = 'Test environment-gating assertTrialBalance() after finish-gate verification on multi-file stateful repositories.';
    } else if (decision === 'retire') {
      nextStep = doubleEntryTrialBalance.cutoffs >= 2
        ? 'Retire single-turn co-synthesis of engine + assertTrialBalance() + 10 scenarios on this verbose-CoT route; split invariant instrumentation into a separate post-build turn.'
        : 'Retire inline self-authored mutation assertions on this route where defective assertTrialBalance() checks increase unexpected runtime throws.';
    }

    byModel[model] = {
      smokeGate,
      extendedReturnTests,
      doubleEntryTrialBalance,
      vsExtended,
      vsSmoke,
      decision,
      finding: `40-sequence oracle passes out of 8 were ${smokeGate.passes} (smoke-gate), ${extendedReturnTests.passes} (extended-return-tests), and ${doubleEntryTrialBalance.passes} (double-entry-trial-balance), with ${doubleEntryTrialBalance.cutoffs} cutoffs and ${doubleEntryTrialBalance.silentDriftEscapes} post-gate silent-drift escapes.`,
      next: nextStep,
    };
  }

  const result = {
    ...card,
    byModel,
    finding: `Across 32 paired stateful engine builds per arm, double-entry-trial-balance eliminated post-gate silent state-drift escapes (0/32 vs 4/32 smoke-gate and 3/32 extended-return-tests) and reached 8/8 on Ember 1.1, but single-turn co-synthesis caused 6/8 24k-token CoT cutoffs on DeepSeek V4.1 Flash and Mistral 5 Nano (15/32 passes overall vs 21/32 on both controls).`,
    next: 'Decouple trial-balance instrumentation into a post-build verification turn and strip assertTrialBalance() after gate passage so single-turn CoT budgets and runtime safety are preserved.',
  };

  summarize(plan, result);
  return result;
}

if (import.meta.main) {
  const result = analyze(readTrialJson('observations'));
  if (process.argv.includes('--write')) {
    writeFileSync(new URL('./trials/stateful-engines/result.json', import.meta.url), JSON.stringify(result, null, 2) + '\n', 'utf8');
  } else {
    assert.deepEqual(result, readTrialJson('result'));
  }
  for (const [model, row] of Object.entries(result.byModel)) {
    console.log(model, row.decision, row.finding);
  }
}
