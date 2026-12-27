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

export const TRIAL_ID = 'multifile-green-tree-transition-hunk-isolation';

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
    turnExhaustedFails: count(rows, (r) => r.failureKind === 'turn_budget_exhausted_without_finish'),
    part1RegressionUnrepairedFails: count(rows, (r) => r.failureKind === 'part1_green_regression_unrepaired'),
    part2OpenCheckFails: count(rows, (r) => r.failureKind === 'part2_check_or_oracle_failed'),
    cutoffs: count(rows, (r) => r.mark === 'C'),
    invalid: count(rows, (r) => r.mark === 'I'),
    meanTurns: Number(mean(rows, (r) => r.turns).toFixed(2)),
    meanReadCalls: Number(mean(rows, (r) => r.readCalls).toFixed(2)),
    meanGitDiffCalls: Number(mean(rows, (r) => r.gitDiffCalls).toFixed(2)),
    meanEditFailures: Number(mean(rows, (r) => r.editFailures).toFixed(2)),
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
        if (c.input !== undefined) assert.ok(Number.isInteger(c.input) && c.input > 0);
        if (c.output !== undefined) assert.ok(Number.isInteger(c.output) && c.output >= 0);
      }
      assert.ok(Math.abs(r.usd - sumUsd(r.calls)) < 1e-10);
      assert.ok(Number.isFinite(r.elapsedMs) && r.elapsedMs > 0);
    }

    const armRows = (name) => rows.filter((r) => r.arm === name);
    const stock = summarizeArm(armRows('stock-delayed-diffstat-tracker'));
    const immStat = summarizeArm(armRows('immediate-diffstat-prose-warning'));
    const zeller = summarizeArm(armRows('zeller-green-transition-hunk-delta'));

    const stockByTask = new Map(armRows('stock-delayed-diffstat-tracker').map((r) => [r.task, r]));
    const immByTask = new Map(armRows('immediate-diffstat-prose-warning').map((r) => [r.task, r]));
    const immRows = armRows('immediate-diffstat-prose-warning');
    const zellerRows = armRows('zeller-green-transition-hunk-delta');

    armSummaries[model] = {
      'stock-delayed-diffstat-tracker': stock,
      'immediate-diffstat-prose-warning': {
        ...immStat,
        gainsVsStock: count(immRows, (r) => pass(r) && !pass(stockByTask.get(r.task))),
        validGainsVsStock: count(immRows, (r) => pass(r) && stockByTask.get(r.task).mark === 'F'),
        lossesVsStock: count(immRows, (r) => !pass(r) && pass(stockByTask.get(r.task))),
      },
      'zeller-green-transition-hunk-delta': {
        ...zeller,
        gainsVsStock: count(zellerRows, (r) => pass(r) && !pass(stockByTask.get(r.task))),
        validGainsVsStock: count(zellerRows, (r) => pass(r) && stockByTask.get(r.task).mark === 'F'),
        lossesVsStock: count(zellerRows, (r) => !pass(r) && pass(stockByTask.get(r.task))),
        gainsVsImmStat: count(zellerRows, (r) => pass(r) && !pass(immByTask.get(r.task))),
        validGainsVsImmStat: count(zellerRows, (r) => pass(r) && immByTask.get(r.task).mark === 'F'),
        lossesVsImmStat: count(zellerRows, (r) => !pass(r) && pass(immByTask.get(r.task))),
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
  let pooledImm = 0;
  let pooledZeller = 0;

  const byModel = {};
  for (const m of assessments) {
    const sums = armSummaries[m.model];
    const stock = sums['stock-delayed-diffstat-tracker'];
    const imm = sums['immediate-diffstat-prose-warning'];
    const zeller = sums['zeller-green-transition-hunk-delta'];

    pooledStock += stock.passes;
    pooledImm += imm.passes;
    pooledZeller += zeller.passes;

    let decision = 'hold';
    if (m.status === 'promising' && zeller.passes >= imm.passes) {
      decision = 'advance';
    } else if (m.losses > m.validGains || zeller.passes < Math.min(stock.passes, imm.passes)) {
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
      finding: `Passes out of 10: ${stock.passes} (stock-delayed-diffstat-tracker: meanReads ${stock.meanReadCalls}, meanTurns ${stock.meanTurns}), ${imm.passes} (immediate-diffstat-prose-warning: meanReads ${imm.meanReadCalls}, meanTurns ${imm.meanTurns}), and ${zeller.passes} (zeller-green-transition-hunk-delta: meanReads ${zeller.meanReadCalls}, meanTurns ${zeller.meanTurns}; +${m.validGains} valid / -${m.losses} vs stock, +${zeller.gainsVsImmStat}/-${zeller.lossesVsImmStat} vs immStat, ${deltaUsdStr}, ${deltaMsStr}).`,
      next:
        decision === 'advance'
          ? 'Advance $0-LLM cycle-1 Zeller `greenTreeSha..WORKTREE` unified hunk delta + `PASS -> FAIL` check partitioning into `src/hygiene-checkpoint.mjs` (`createGreenCheckpointTracker`).'
          : decision === 'retire'
            ? 'Retire Zeller green-checkpoint transition delta on this route due to regressions below diffstat controls.'
            : 'Hold Zeller green-checkpoint transition delta on this route; cap unified hunk payload on large mechanical rename commits.',
    };
  }

  const decisionsSummary = plan.models.map((m) => `${m}: ${byModel[m].decision}`).join('; ');

  const result = {
    ...card,
    byModel,
    finding: `Pooled 12-file post-regression multi-turn passes across 30 episodes/arm: ${pooledStock}/30 stock-delayed-diffstat-tracker, ${pooledImm}/30 immediate-diffstat-prose-warning, and ${pooledZeller}/30 zeller-green-transition-hunk-delta. Route decisions: ${decisionsSummary}.`,
    next: 'Upgrade `createGreenCheckpointTracker` (`src/hygiene-checkpoint.mjs`, lines 463-554) from `minRegressedCycles = 2` + `git diff --stat` to cycle-1 `git diff -U3 <greenTreeSha>` hunk isolation + `PASS -> FAIL` check partitioning (falling back to `--stat` when `greenTreeSha..WORKTREE` exceeds 120 diff lines).',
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
