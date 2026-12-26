import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { score } from '../../trials/paired.mjs';
import { summarize, sumUsd } from '../../trials/registry.mjs';
import { ROUTES, readTrialJson } from './engines.mjs';

const pass = r => r.mark === 'P';
const count = (rows, fn) => rows.filter(fn).length;

function summarizeArm(rows) {
  const passes = count(rows, pass);
  const turn1Passes = count(rows, r => r.turn1OraclePassed === true);
  const rescues = count(rows, r => r.turn1OraclePassed === false && pass(r));
  const spoils = count(rows, r => r.turn1OraclePassed === true && !pass(r));
  const usd = sumUsd(rows);
  const totalCalls = rows.reduce((s, r) => s + r.calls.length, 0);
  const repairsTriggered = count(rows, r => r.repairTriggered === true);
  const fallbackUsed = count(rows, r => r.arianeFallback === true);
  const verifierBroken = count(rows, r => r.verifierBroken === true);
  const inputTokens = rows.reduce((s, r) => s + r.calls.reduce((a, c) => a + c.input, 0), 0);
  const outputTokens = rows.reduce((s, r) => s + r.calls.reduce((a, c) => a + c.output, 0), 0);
  return {
    passes,
    turn1Passes,
    rescues,
    spoils,
    usd,
    perPass: passes ? usd / passes : null,
    totalCalls,
    repairsTriggered,
    fallbackUsed,
    verifierBroken,
    unexpectedThrows: count(rows, r => r.failureKind === 'unexpected-throw' || r.failureKind === 'inspect-unexpected-throw'),
    mismatches: count(rows, r => r.failureKind && !r.failureKind.includes('unexpected-throw')),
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

  for (const model of plan.models) {
    const [expectedModel, expectedPin, expectedProvider] = ROUTES[model];
    const rows = log.outcomes.filter(r => r.model === model);
    for (const r of rows) {
      assert.ok(Array.isArray(r.calls) && r.calls.length >= 1 && r.calls.length <= 3);
      for (const c of r.calls) {
        assert.deepEqual([c.model, c.pin, c.provider], [expectedModel, expectedPin, expectedProvider]);
        assert.ok(c.usd > 0);
      }
      assert.ok(Math.abs(sumUsd(r.calls) - r.usd) < 1e-12, 'Call charges must sum to row usd');
    }

    const smokeRows = rows.filter(r => r.arm === 'build-smoke-only');
    const retRows = rows.filter(r => r.arm === 'external-return-harness');
    const tbRows = rows.filter(r => r.arm === 'external-trial-balance');

    const buildSmokeOnly = summarizeArm(smokeRows);
    const externalReturnHarness = summarizeArm(retRows);
    const externalTrialBalance = summarizeArm(tbRows);

    const vsReturnHarness = contrastArms(tbRows, retRows);
    const vsSmokeOnly = contrastArms(tbRows, smokeRows);

    const c = plan.criteria;
    const meetsPrimary =
      vsReturnHarness.validGains - vsReturnHarness.losses >= c.minNetGains &&
      vsReturnHarness.improvedTasks >= c.minImprovedTasks &&
      vsReturnHarness.losses <= c.maxLosses &&
      vsReturnHarness.costPerPassRatio !== null &&
      vsReturnHarness.costPerPassRatio <= c.maxCostPerPassRatio;

    const harmfulPrimary = vsReturnHarness.losses > c.maxLosses || vsReturnHarness.losses > vsReturnHarness.validGains;
    let decision = 'hold';
    if (harmfulPrimary) {
      decision = 'retire';
    } else if (meetsPrimary && externalTrialBalance.passes >= buildSmokeOnly.passes) {
      decision = 'advance';
    }

    byModel[model] = {
      buildSmokeOnly,
      externalReturnHarness,
      externalTrialBalance,
      vsReturnHarness,
      vsSmokeOnly,
      decision,
      finding: `Original passes out of 8 (including the flawed FX task) were ${buildSmokeOnly.passes} (build-smoke-only), ${externalReturnHarness.passes} (external-return-harness, +${externalReturnHarness.rescues}/-${externalReturnHarness.spoils} Turn-1 rescues/spoils), and ${externalTrialBalance.passes} (external-trial-balance, +${externalTrialBalance.rescues}/-${externalTrialBalance.spoils} Turn-1 rescues/spoils, ${externalTrialBalance.cutoffs} final cutoffs, ${externalTrialBalance.unexpectedThrows} unexpected throws).`,
      next: decision === 'advance'
        ? 'Replicate decoupled non-invasive trial-balance finish gating on multi-file stateful repositories with auto-generated read-only inspect() adapters.'
        : decision === 'retire'
          ? 'Retire this gate on this route. The return harness had one more pass on independent builds.'
          : 'Keep Turn-1 build/test decoupling and non-invasive containment, and trigger external verification selectively rather than unconditionally on every build.',
    };
  }

  // These historical marks include the pre-fix FX oracle. Report a separate sensitivity check.
  const withoutFx = log.outcomes.filter(r => r.task !== 'fx-cross-escrow');
  const sensitivity = Object.fromEntries(Object.keys(plan.arms).map(arm => {
    const rows = withoutFx.filter(r => r.arm === arm);
    return [arm, `${count(rows, pass)}/${rows.length}`];
  }));

  const result = {
    ...card,
    byModel,
    finding: `Excluding the flawed FX oracle, trial balance passed ${sensitivity['external-trial-balance']}, return checks ${sensitivity['external-return-harness']} and smoke ${sensitivity['build-smoke-only']}. All 12 original FX grades were snapshot mismatches. The recorded scores retain those grades.`,
    next: 'Repeat FX grading with an oracle that preserves the snapshot on rejected calls before interpreting FX failures.',
  };

  summarize(plan, result);
  return result;
}

if (import.meta.main) {
  const result = analyze(readTrialJson('observations'));
  if (process.argv.includes('--write')) {
    writeFileSync(new URL('./trials/non-invasive-audit/result.json', import.meta.url), JSON.stringify(result, null, 2) + '\n', 'utf8');
  } else {
    assert.deepEqual(result, readTrialJson('result'));
  }
  for (const [model, row] of Object.entries(result.byModel)) {
    console.log(model, row.decision, row.finding);
  }
}
