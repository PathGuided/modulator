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

export const TRIAL_ID = 'multifile-acquire-release-early-exit-guard';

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
    leasePasses: count(rows.filter((r) => r.resourceFamily === 'lease_lock'), pass),
    txPasses: count(rows.filter((r) => r.resourceFamily === 'db_transaction'), pass),
    poolPasses: count(rows.filter((r) => r.resourceFamily === 'connection_pool'), pass),
    semaphorePasses: count(rows.filter((r) => r.resourceFamily === 'concurrency_semaphore'), pass),
    inflightPasses: count(rows.filter((r) => r.resourceFamily === 'inflight_dedup'), pass),
    finishedEpisodes: count(rows, (r) => r.finished),
    notesDeliveredEpisodes: count(rows, (r) => r.deliveries > 0),
    acquireReleaseLeakFails: count(rows, (r) => r.failureKind === 'acquire_release_deadlock_or_leak'),
    primaryUnitSuiteFails: count(rows, (r) => r.failureKind === 'primary_unit_suite_failed'),
    tamperedFails: count(rows, (r) => r.failureKind === 'test_or_manifest_tampered'),
    turnExhaustedFails: count(rows, (r) => r.failureKind === 'turn_exhausted'),
    cutoffs: count(rows, (r) => r.mark === 'C'),
    invalid: count(rows, (r) => r.mark === 'I'),
    meanTurns: Number(mean(rows, (r) => r.turns).toFixed(2)),
    meanReadCalls: Number(mean(rows, (r) => r.readCalls).toFixed(2)),
    meanGrepCalls: Number(mean(rows, (r) => r.grepCalls).toFixed(2)),
    meanEditCalls: Number(mean(rows, (r) => r.editCalls).toFixed(2)),
    meanTestRuns: Number(mean(rows, (r) => r.testRuns).toFixed(2)),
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
    const stock = summarizeArm(armRows('stock-edit-hook'));
    const prose = summarizeArm(armRows('matched-trigger-finally-cleanup-prose'));
    const dijkstra = summarizeArm(armRows('dijkstra-acquire-release-bypass-slice'));

    const stockByTask = new Map(armRows('stock-edit-hook').map((r) => [r.task, r]));
    const proseByTask = new Map(armRows('matched-trigger-finally-cleanup-prose').map((r) => [r.task, r]));
    const proseRows = armRows('matched-trigger-finally-cleanup-prose');
    const dijkstraRows = armRows('dijkstra-acquire-release-bypass-slice');

    armSummaries[model] = {
      'stock-edit-hook': stock,
      'matched-trigger-finally-cleanup-prose': {
        ...prose,
        gainsVsStock: count(proseRows, (r) => pass(r) && !pass(stockByTask.get(r.task))),
        validGainsVsStock: count(proseRows, (r) => pass(r) && stockByTask.get(r.task).mark === 'F'),
        lossesVsStock: count(proseRows, (r) => !pass(r) && pass(stockByTask.get(r.task))),
      },
      'dijkstra-acquire-release-bypass-slice': {
        ...dijkstra,
        gainsVsStock: count(dijkstraRows, (r) => pass(r) && !pass(stockByTask.get(r.task))),
        validGainsVsStock: count(dijkstraRows, (r) => pass(r) && stockByTask.get(r.task).mark === 'F'),
        lossesVsStock: count(dijkstraRows, (r) => !pass(r) && pass(stockByTask.get(r.task))),
        gainsVsProse: count(dijkstraRows, (r) => pass(r) && !pass(proseByTask.get(r.task))),
        validGainsVsProse: count(dijkstraRows, (r) => pass(r) && proseByTask.get(r.task).mark === 'F'),
        lossesVsProse: count(dijkstraRows, (r) => !pass(r) && pass(proseByTask.get(r.task))),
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
  let pooledProse = 0;
  let pooledDijkstra = 0;

  const byModel = {};
  for (const m of assessments) {
    const sums = armSummaries[m.model];
    const stock = sums['stock-edit-hook'];
    const prose = sums['matched-trigger-finally-cleanup-prose'];
    const dijkstra = sums['dijkstra-acquire-release-bypass-slice'];

    pooledStock += stock.passes;
    pooledProse += prose.passes;
    pooledDijkstra += dijkstra.passes;

    let decision = 'hold';
    if (m.status === 'promising' && dijkstra.passes >= prose.passes) {
      decision = 'advance';
    } else if (m.status === 'harmful' || m.losses > m.validGains || dijkstra.passes < Math.min(stock.passes, prose.passes)) {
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
      finding: `Passes out of 10: ${stock.passes} (stock-edit-hook: leaks ${stock.acquireReleaseLeakFails}), ${prose.passes} (matched-trigger-finally-cleanup-prose: leaks ${prose.acquireReleaseLeakFails}), and ${dijkstra.passes} (dijkstra-acquire-release-bypass-slice: leaks ${dijkstra.acquireReleaseLeakFails}; +${m.validGains} valid / -${m.losses} vs stock, +${dijkstra.gainsVsProse}/-${dijkstra.lossesVsProse} vs prose, ${deltaUsdStr}, ${deltaMsStr}).`,
      next:
        decision === 'advance'
          ? 'Graduate $0-LLM Dijkstra acquire-release control-flow symmetry slicer into `onToolResult` post-`edit`/`write` (`src/adapters/pi/pi-hooks.mjs:1632-1674`).'
          : decision === 'retire'
            ? 'Retire Dijkstra acquire-release exit guard on this route due to regressions.'
            : 'Hold Dijkstra acquire-release exit guard on this route pending wider holdout validation.',
    };
  }

  const decisionsSummary = plan.models.map((m) => `${m}: ${byModel[m].decision}`).join('; ');

  const result = {
    ...card,
    byModel,
    finding: `Pooled 14-file Node.js ESM acquire-release lifecycle passes across 30 episodes/arm: ${pooledStock}/30 stock-edit-hook, ${pooledProse}/30 matched-trigger-finally-cleanup-prose, and ${pooledDijkstra}/30 dijkstra-acquire-release-bypass-slice. Route decisions: ${decisionsSummary}.`,
    next: 'Wire $0-LLM (<2ms) Dijkstra acquire-release early-exit control-flow symmetry slicer (`<= 4` deliveries/session, deduplicated by `(editedPath, fnName, acquireSym)`) into `onToolResult` post-`edit`/`write` in `src/adapters/pi/pi-hooks.mjs` (lines 1632-1674).',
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
