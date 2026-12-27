import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { assessModels } from '../../trials/decisions.mjs';
import { score } from '../../trials/paired.mjs';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { TASK_BY_ID, TASK_IDS } from './tasks.mjs';

export const ROUTES = {
  'deepseek/deepseek-v4.1-flash-1214': ['deepseek/deepseek-v4.1-flash-1214', 'pareto-inference/fp8', 'Pareto Inference'],
  'mistralai/mistral-5-nano': ['mistralai/mistral-5-nano', 'mistral/contributor', 'Mistral'],
  'tencent/hy4.1-flash': ['tencent/hy4.1-flash', 'tencent/fp8', 'Tencent'],
};

export const TRIAL_ID = 'multifile-monorepo-rdeps-affected-package-checks';

export function readTrialJson(name, trialId = TRIAL_ID) {
  return JSON.parse(readFileSync(new URL(`./trials/${trialId}/${name}.json`, import.meta.url), 'utf8'));
}

const pass = (r) => r.mark === 'P';
const count = (xs, fn) => xs.filter(fn).length;
const mean = (xs, fn) => (xs.length ? xs.reduce((s, r) => s + fn(r), 0) / xs.length : 0);

function summarizeArm(rows) {
  const passes = count(rows, pass);
  const usd = sumUsd(rows);
  return {
    passes,
    finishedEpisodes: count(rows, (r) => r.finished),
    heldEpisodes: count(rows, (r) => r.finishHoldCount > 0),
    downstreamRdepsBreakFails: count(rows, (r) => r.failureKind === 'downstream_rdeps_broken'),
    upstreamOrOracleFails: count(rows, (r) => r.failureKind === 'upstream_or_oracle_failed'),
    turnExhaustedFails: count(rows, (r) => r.failureKind === 'turn_budget_exhausted_without_finish'),
    cutoffs: count(rows, (r) => r.mark === 'C'),
    invalid: count(rows, (r) => r.mark === 'I'),
    meanTurns: Number(mean(rows, (r) => r.turns).toFixed(2)),
    meanReadCalls: Number(mean(rows, (r) => r.readCalls).toFixed(2)),
    meanCheckRuns: Number(mean(rows, (r) => r.checkRuns).toFixed(2)),
    meanHolds: Number(mean(rows, (r) => r.finishHoldCount).toFixed(2)),
    meanElapsedMs: Number(mean(rows, (r) => r.elapsedMs).toFixed(1)),
    usd,
    perPass: passes > 0 ? usd / passes : null,
  };
}

export function analyze(log, trialId = TRIAL_ID) {
  const plan = readTrialJson('plan', trialId);
  assert.equal(log.planHash, digest(plan), 'observations.json planHash mismatch');
  assert.deepEqual(plan.tasks, TASK_IDS);

  const card = score(plan, log);
  const armSummaries = {};

  for (const model of plan.models) {
    const [, pin, provider] = ROUTES[model];
    const rows = log.outcomes.filter((r) => r.model === model);
    assert.equal(rows.length, plan.tasks.length * Object.keys(plan.arms).length * plan.repeats);

    for (const r of rows) {
      assert.ok(TASK_BY_ID.has(r.task), `Unknown task ${r.task}`);
      assert.ok(Array.isArray(r.calls) && r.calls.length === r.turns && r.turns >= 1);
      for (const c of r.calls) {
        assert.equal(c.model, model);
        assert.equal(c.pin, pin);
        assert.equal(c.provider, provider);
        assert.ok(c.usd > 0);
        assert.ok(Number.isInteger(c.input) && c.input > 0);
        assert.ok(Number.isInteger(c.output) && c.output >= 0);
      }
      assert.ok(Math.abs(r.usd - sumUsd(r.calls)) < 1e-10);
      assert.ok(Number.isFinite(r.elapsedMs) && r.elapsedMs > 0);
    }

    const armRows = (name) => rows.filter((r) => r.arm === name);
    const stock = summarizeArm(armRows('stock-upward-only-checks'));
    const flat = summarizeArm(armRows('flat-subpackage-checks-and-prose'));
    const rdeps = summarizeArm(armRows('bazel-rdeps-affected-check-gate'));

    const stockByTask = new Map(armRows('stock-upward-only-checks').map((r) => [r.task, r]));
    const flatByTask = new Map(armRows('flat-subpackage-checks-and-prose').map((r) => [r.task, r]));
    const flatRows = armRows('flat-subpackage-checks-and-prose');
    const rdepsRows = armRows('bazel-rdeps-affected-check-gate');

    armSummaries[model] = {
      'stock-upward-only-checks': stock,
      'flat-subpackage-checks-and-prose': {
        ...flat,
        gainsVsStock: count(flatRows, (r) => pass(r) && !pass(stockByTask.get(r.task))),
        validGainsVsStock: count(flatRows, (r) => pass(r) && stockByTask.get(r.task).mark === 'F'),
        lossesVsStock: count(flatRows, (r) => !pass(r) && pass(stockByTask.get(r.task))),
      },
      'bazel-rdeps-affected-check-gate': {
        ...rdeps,
        gainsVsStock: count(rdepsRows, (r) => pass(r) && !pass(stockByTask.get(r.task))),
        validGainsVsStock: count(rdepsRows, (r) => pass(r) && stockByTask.get(r.task).mark === 'F'),
        lossesVsStock: count(rdepsRows, (r) => !pass(r) && pass(stockByTask.get(r.task))),
        gainsVsFlat: count(rdepsRows, (r) => pass(r) && !pass(flatByTask.get(r.task))),
        validGainsVsFlat: count(rdepsRows, (r) => pass(r) && flatByTask.get(r.task).mark === 'F'),
        lossesVsFlat: count(rdepsRows, (r) => !pass(r) && pass(flatByTask.get(r.task))),
      },
    };
  }

  const placeholderByModel = Object.fromEntries(
    plan.models.map((m) => [m, { decision: 'hold', finding: 'pending', next: 'pending' }]),
  );
  const draft = { ...card, byModel: placeholderByModel, finding: 'pending', next: 'pending' };
  const comparisons = summarize(plan, draft);
  const assessments = assessModels(plan, draft, comparisons);

  let pooledStock = 0;
  let pooledFlat = 0;
  let pooledRdeps = 0;

  const byModel = {};
  for (const m of assessments) {
    const sums = armSummaries[m.model];
    const stock = sums['stock-upward-only-checks'];
    const flat = sums['flat-subpackage-checks-and-prose'];
    const rdeps = sums['bazel-rdeps-affected-check-gate'];

    pooledStock += stock.passes;
    pooledFlat += flat.passes;
    pooledRdeps += rdeps.passes;

    let decision = 'hold';
    if (m.status === 'promising' && rdeps.passes >= flat.passes) {
      decision = 'advance';
    } else if (m.losses > m.validGains || rdeps.passes < Math.min(stock.passes, flat.passes)) {
      decision = 'retire';
    }

    const deltaUsdStr = `${m.extraUsdPerAttempt >= 0 ? '+' : ''}$${m.extraUsdPerAttempt.toFixed(5)}/attempt`;
    const deltaMsStr = `${m.extraMeanMs >= 0 ? '+' : ''}${Math.round(m.extraMeanMs)}ms`;

    byModel[m.model] = {
      ...sums,
      assessment: {
        status: m.status,
        validGains: m.validGains,
        losses: m.losses,
        improvedTasks: m.improvedTasks,
        extraUsdPerAttempt: m.extraUsdPerAttempt,
        extraMeanMs: m.extraMeanMs,
        reasons: m.reasons,
      },
      decision,
      finding: `Passes out of 10: ${stock.passes} (stock-upward-only-checks: rdepsBreakFails ${stock.downstreamRdepsBreakFails}, meanChecks ${stock.meanCheckRuns}), ${flat.passes} (flat-subpackage-checks-and-prose: held ${flat.heldEpisodes}/10, meanChecks ${flat.meanCheckRuns}), and ${rdeps.passes} (bazel-rdeps-affected-check-gate: held ${rdeps.heldEpisodes}/10, meanChecks ${rdeps.meanCheckRuns}; +${m.validGains} valid / -${m.losses} vs stock, +${rdeps.gainsVsFlat}/-${rdeps.lossesVsFlat} vs flat, ${deltaUsdStr}, ${deltaMsStr}).`,
      next:
        decision === 'advance'
          ? 'Advance $0-LLM downward workspace package check discovery (`src/adapters/check-commands.mjs`) + Bazel `rdeps` tree-digest finish gate (`src/adapters/stack-session.mjs`).'
          : decision === 'retire'
            ? 'Retire Bazel `rdeps` workspace check gate on this route due to regressions below control.'
            : 'Hold Bazel `rdeps` workspace check gate on this route; cap transitive check cone fan-out on >15-package workspaces.',
    };
  }

  const decisionsSummary = plan.models.map((m) => `${m}: ${byModel[m].decision}`).join('; ');

  const result = {
    ...card,
    byModel,
    finding: `Pooled 16-file 4-package monorepo passes across 30 episodes/arm: ${pooledStock}/30 stock-upward-only-checks, ${pooledFlat}/30 flat-subpackage-checks-and-prose, and ${pooledRdeps}/30 bazel-rdeps-affected-check-gate. Route decisions: ${decisionsSummary}.`,
    next: 'Extend `describeChecks` (`src/adapters/check-commands.mjs`, lines 82-139) downward across declared `workspaces` and gate `finish` in `src/adapters/stack-session.mjs` on unverified `rdeps(editedPackages)` at the current tree digest (capping direct commands at <=6 affected packages).',
  };

  summarize(plan, result);
  return result;
}

if (import.meta.main) {
  const result = analyze(readTrialJson('observations', TRIAL_ID), TRIAL_ID);
  if (process.argv.includes('--write')) {
    const outPath = new URL(`./trials/${TRIAL_ID}/result.json`, import.meta.url);
    writeFileSync(outPath, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
    console.log(`Wrote ${outPath.pathname}`);
  } else {
    assert.deepEqual(result, readTrialJson('result', TRIAL_ID));
  }
  for (const [model, row] of Object.entries(result.byModel)) {
    console.log(model, row.decision, row.finding);
  }
}
