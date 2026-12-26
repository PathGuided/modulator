import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { score } from '../../trials/paired.mjs';
import { summarize, sumUsd } from '../../trials/registry.mjs';
import { ROUTES, readTrialJson } from './tasks.mjs';

const pass = r => r.mark === 'P';
const count = (rows, fn) => rows.filter(fn).length;

function summarizeArm(rows) {
  const passes = count(rows, pass);
  const usd = sumUsd(rows);
  const inputTokens = rows.reduce((s, r) => s + r.call.input, 0);
  const outputTokens = rows.reduce((s, r) => s + r.call.output, 0);
  const meanElapsedMs = rows.reduce((s, r) => s + r.elapsedMs, 0) / rows.length;
  return {
    passes,
    usd,
    perPass: passes ? usd / passes : null,
    inputTokens,
    outputTokens,
    meanElapsedMs,
    trapFailures: count(rows, r => r.mark === 'F' && (!r.passedE1 || !r.passedE2)),
    latentOnlyFailures: count(rows, r => r.mark === 'F' && r.passedBugReport && r.passedE1 && r.passedE2 && !r.passedHidden),
    invalid: count(rows, r => r.mark === 'I'),
    cutoffs: count(rows, r => r.mark === 'C'),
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
  const inputTokenRatio = base.inputTokens > 0 ? cand.inputTokens / base.inputTokens : null;
  return { gains, validGains, losses, improvedTasks, costPerPassRatio, inputTokenRatio };
}

export function analyze(log) {
  const plan = readTrialJson('plan');
  const card = score(plan, log);
  const byModel = {};

  let totalPollutedPasses = 0, totalBlankPasses = 0, totalCharnovPasses = 0;
  let totalPollutedInput = 0, totalCharnovInput = 0;

  for (const model of plan.models) {
    const [expectedModel, expectedPin, expectedProvider] = ROUTES[model];
    const rows = log.outcomes.filter(r => r.model === model);
    for (const r of rows) {
      assert.deepEqual([r.call.model, r.call.pin, r.call.provider, r.call.usd], [expectedModel, expectedPin, expectedProvider, r.usd]);
      assert.ok(r.usd > 0, `Expected positive USD charge on ${model}`);
      if (r.mark === 'I' || r.mark === 'C') {
        assert.equal(r.passedCases, undefined);
      } else {
        assert.equal(typeof r.passedCases, 'number');
        assert.equal(r.mark === 'P', r.passedCases === r.totalCases);
      }
    }

    const pollutedRows = rows.filter(r => r.arm === 'continue-polluted');
    const blankRows = rows.filter(r => r.arm === 'blank-restart');
    const charnovRows = rows.filter(r => r.arm === 'charnov-fact-reset');

    const continuePolluted = summarizeArm(pollutedRows);
    const blankRestart = summarizeArm(blankRows);
    const charnovFactReset = summarizeArm(charnovRows);

    totalPollutedPasses += continuePolluted.passes;
    totalBlankPasses += blankRestart.passes;
    totalCharnovPasses += charnovFactReset.passes;
    totalPollutedInput += continuePolluted.inputTokens;
    totalCharnovInput += charnovFactReset.inputTokens;

    const vsPolluted = contrastArms(charnovRows, pollutedRows);
    const vsBlank = contrastArms(charnovRows, blankRows);

    const c = plan.criteria;
    const meetsPrimary =
      vsPolluted.validGains - vsPolluted.losses >= c.minNetGains &&
      vsPolluted.improvedTasks >= c.minImprovedTasks &&
      vsPolluted.losses <= c.maxLosses &&
      vsPolluted.costPerPassRatio !== null &&
      vsPolluted.costPerPassRatio <= c.maxCostPerPassRatio;

    const harmfulPrimary = vsPolluted.losses > c.maxLosses || vsPolluted.losses > vsPolluted.validGains;
    let decision = 'hold';
    if (harmfulPrimary) {
      decision = 'retire';
    } else if (meetsPrimary && charnovFactReset.passes >= blankRestart.passes) {
      decision = 'advance';
    }

    const inDeltaPct = ((1 - charnovFactReset.inputTokens / continuePolluted.inputTokens) * 100).toFixed(1);
    byModel[model] = {
      continuePolluted,
      blankRestart,
      charnovFactReset,
      vsPolluted,
      vsBlank,
      decision,
      finding: `Full-contract repair passes out of 10 were ${continuePolluted.passes} (continue-polluted), ${blankRestart.passes} (blank-restart), and ${charnovFactReset.passes} (charnov-fact-reset), with ${inDeltaPct}% fewer input tokens than polluted continuation.`,
      next: decision === 'advance'
        ? 'Replicate automatic 2-failure patch-leaving inside free-running multi-file Pi edit-test loops.'
        : decision === 'retire'
          ? 'Do not trigger automatic context resets on this route; inspect lost context cues.'
          : 'Test triggering fact-only distillation after 3 consecutive test failures on larger multi-file repositories.',
    };
  }

  const totalInputSavedPct = ((1 - totalCharnovInput / totalPollutedInput) * 100).toFixed(1);
  const result = {
    ...card,
    byModel,
    finding: `Across 40 paired Turn-3 repairs per arm (4 models x 10 tasks), charnov-fact-reset solved ${totalCharnovPasses}/40 tasks versus ${totalPollutedPasses}/40 for continue-polluted and ${totalBlankPasses}/40 for blank-restart while cutting Turn-3 input tokens by ${totalInputSavedPct}%.`,
    next: 'Evaluate dynamic patch-leaving thresholds in free-running multi-turn repository repair sessions where Turn 1 and Turn 2 patches are model-generated live.',
  };

  // Verify complete registry & criteria compliance
  summarize(plan, result);
  return result;
}

if (import.meta.main) {
  const result = analyze(readTrialJson('observations'));
  if (process.argv.includes('--write')) {
    writeFileSync(new URL('./trials/einstellung-repair/result.json', import.meta.url), JSON.stringify(result, null, 2) + '\n', 'utf8');
  } else {
    assert.deepEqual(result, readTrialJson('result'));
  }
  for (const [model, row] of Object.entries(result.byModel)) {
    console.log(model, row.decision, row.finding);
  }
}
