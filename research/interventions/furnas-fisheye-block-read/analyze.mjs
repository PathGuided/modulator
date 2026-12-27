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

export const TRIAL_ID = 'multifile-fisheye-declaration-snapped-reads';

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
    parityOrChecksumFails: count(rows, (r) => r.failureKind === 'parity_or_checksum_failed'),
    otherIntegrationFails: count(rows, (r) => r.failureKind === 'integration_assertion_failed'),
    cutoffs: count(rows, (r) => r.mark === 'C'),
    invalid: count(rows, (r) => r.mark === 'I'),
    meanTurns: Number(mean(rows, (r) => r.turns).toFixed(2)),
    meanReadCalls: Number(mean(rows, (r) => r.readCalls).toFixed(2)),
    meanLargeFileReads: Number(mean(rows, (r) => r.largeFileReads).toFixed(2)),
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
    const stock = summarizeArm(armRows('stock-raw-line-window'));
    const padded = summarizeArm(armRows('symmetric-raw-line-padding'));
    const fisheye = summarizeArm(armRows('furnas-fisheye-block-read'));

    const stockByTask = new Map(armRows('stock-raw-line-window').map((r) => [r.task, r]));
    const paddedByTask = new Map(armRows('symmetric-raw-line-padding').map((r) => [r.task, r]));
    const paddedRows = armRows('symmetric-raw-line-padding');
    const fisheyeRows = armRows('furnas-fisheye-block-read');

    armSummaries[model] = {
      'stock-raw-line-window': stock,
      'symmetric-raw-line-padding': {
        ...padded,
        gainsVsStock: count(paddedRows, (r) => pass(r) && !pass(stockByTask.get(r.task))),
        validGainsVsStock: count(paddedRows, (r) => pass(r) && stockByTask.get(r.task).mark === 'F'),
        lossesVsStock: count(paddedRows, (r) => !pass(r) && pass(stockByTask.get(r.task))),
      },
      'furnas-fisheye-block-read': {
        ...fisheye,
        gainsVsStock: count(fisheyeRows, (r) => pass(r) && !pass(stockByTask.get(r.task))),
        validGainsVsStock: count(fisheyeRows, (r) => pass(r) && stockByTask.get(r.task).mark === 'F'),
        lossesVsStock: count(fisheyeRows, (r) => !pass(r) && pass(stockByTask.get(r.task))),
        gainsVsPadded: count(fisheyeRows, (r) => pass(r) && !pass(paddedByTask.get(r.task))),
        validGainsVsPadded: count(fisheyeRows, (r) => pass(r) && paddedByTask.get(r.task).mark === 'F'),
        lossesVsPadded: count(fisheyeRows, (r) => !pass(r) && pass(paddedByTask.get(r.task))),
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
  let pooledPadded = 0;
  let pooledFisheye = 0;

  const byModel = {};
  for (const m of assessments) {
    const sums = armSummaries[m.model];
    const stock = sums['stock-raw-line-window'];
    const padded = sums['symmetric-raw-line-padding'];
    const fisheye = sums['furnas-fisheye-block-read'];

    pooledStock += stock.passes;
    pooledPadded += padded.passes;
    pooledFisheye += fisheye.passes;

    let decision = 'hold';
    if (m.status === 'promising' && fisheye.passes >= padded.passes) {
      decision = 'advance';
    } else if (m.losses > m.validGains || fisheye.passes < Math.min(stock.passes, padded.passes)) {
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
      finding: `Passes out of 10: ${stock.passes} (stock-raw-line-window: meanReads ${stock.meanReadCalls}, meanTurns ${stock.meanTurns}), ${padded.passes} (symmetric-raw-line-padding: meanReads ${padded.meanReadCalls}, meanTurns ${padded.meanTurns}), and ${fisheye.passes} (furnas-fisheye-block-read: meanReads ${fisheye.meanReadCalls}, meanTurns ${fisheye.meanTurns}; +${m.validGains} valid / -${m.losses} vs stock, +${fisheye.gainsVsPadded}/-${fisheye.lossesVsPadded} vs padded, ${deltaUsdStr}, ${deltaMsStr}).`,
      next:
        decision === 'advance'
          ? 'Advance $0-LLM Furnas fisheye declaration-snapped read + out-of-window declaration skeleton into src/transforms/normalize-tool-input.mjs alongside widenSmallRead on >250-line files.'
          : decision === 'retire'
            ? 'Retire fisheye declaration-snapped read on this route due to regressions below raw window controls.'
            : 'Hold fisheye declaration-snapped read on this route; evaluate single-giant-function (>250-line body) fallback thresholds.',
    };
  }

  const decisionsSummary = plan.models.map((m) => `${m}: ${byModel[m].decision}`).join('; ');

  const result = {
    ...card,
    byModel,
    finding: `Pooled 11-file (>250-line core module) multi-turn passes across 30 episodes/arm: ${pooledStock}/30 stock-raw-line-window, ${pooledPadded}/30 symmetric-raw-line-padding, and ${pooledFisheye}/30 furnas-fisheye-block-read. Route decisions: ${decisionsSummary}.`,
    next: 'Extend `widenSmallRead` (`src/transforms/normalize-tool-input.mjs`) and read-result formatting on `>250`-line files with $0-LLM enclosing top-level declaration snapping + compressed out-of-window top-level declaration index.',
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
