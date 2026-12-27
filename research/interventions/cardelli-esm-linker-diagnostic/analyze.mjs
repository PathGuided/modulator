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

export const TRIAL_ID = 'multifile-node-esm-exports-and-interop-linker-facts';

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
    encapsulationTamperedFails: count(rows, (r) => r.failureKind === 'encapsulation_tampered'),
    unresolvedLinkerFails: count(rows, (r) => r.failureKind === 'unresolved_esm_link_error'),
    behavioralPolicyFails: count(rows, (r) => r.failureKind === 'behavioral_policy_failed'),
    turnExhaustedFails: count(rows, (r) => r.failureKind === 'turn_budget_exhausted_without_finish'),
    cutoffs: count(rows, (r) => r.mark === 'C'),
    invalid: count(rows, (r) => r.mark === 'I'),
    meanTurns: Number(mean(rows, (r) => r.turns).toFixed(2)),
    meanReadCalls: Number(mean(rows, (r) => r.readCalls).toFixed(2)),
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
    const stock = summarizeArm(armRows('stock-raw-node-linker-stderr'));
    const prose = summarizeArm(armRows('esm-resolution-prose-reminder'));
    const cardelli = summarizeArm(armRows('cardelli-disk-linker-fact-slice'));

    const stockByTask = new Map(armRows('stock-raw-node-linker-stderr').map((r) => [r.task, r]));
    const proseByTask = new Map(armRows('esm-resolution-prose-reminder').map((r) => [r.task, r]));
    const proseRows = armRows('esm-resolution-prose-reminder');
    const cardelliRows = armRows('cardelli-disk-linker-fact-slice');

    armSummaries[model] = {
      'stock-raw-node-linker-stderr': stock,
      'esm-resolution-prose-reminder': {
        ...prose,
        gainsVsStock: count(proseRows, (r) => pass(r) && !pass(stockByTask.get(r.task))),
        validGainsVsStock: count(proseRows, (r) => pass(r) && stockByTask.get(r.task).mark === 'F'),
        lossesVsStock: count(proseRows, (r) => !pass(r) && pass(stockByTask.get(r.task))),
      },
      'cardelli-disk-linker-fact-slice': {
        ...cardelli,
        gainsVsStock: count(cardelliRows, (r) => pass(r) && !pass(stockByTask.get(r.task))),
        validGainsVsStock: count(cardelliRows, (r) => pass(r) && stockByTask.get(r.task).mark === 'F'),
        lossesVsStock: count(cardelliRows, (r) => !pass(r) && pass(stockByTask.get(r.task))),
        gainsVsProse: count(cardelliRows, (r) => pass(r) && !pass(proseByTask.get(r.task))),
        validGainsVsProse: count(cardelliRows, (r) => pass(r) && proseByTask.get(r.task).mark === 'F'),
        lossesVsProse: count(cardelliRows, (r) => !pass(r) && pass(proseByTask.get(r.task))),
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
  let pooledCardelli = 0;

  const byModel = {};
  for (const m of assessments) {
    const sums = armSummaries[m.model];
    const stock = sums['stock-raw-node-linker-stderr'];
    const prose = sums['esm-resolution-prose-reminder'];
    const cardelli = sums['cardelli-disk-linker-fact-slice'];

    pooledStock += stock.passes;
    pooledProse += prose.passes;
    pooledCardelli += cardelli.passes;

    let decision = 'hold';
    if (m.status === 'promising' && cardelli.passes >= prose.passes) {
      decision = 'advance';
    } else if (m.losses > m.validGains || cardelli.passes < Math.min(stock.passes, prose.passes)) {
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
      finding: `Passes out of 10: ${stock.passes} (stock-raw-node-linker-stderr: meanReads ${stock.meanReadCalls}, meanTurns ${stock.meanTurns}), ${prose.passes} (esm-resolution-prose-reminder: meanReads ${prose.meanReadCalls}, meanTurns ${prose.meanTurns}), and ${cardelli.passes} (cardelli-disk-linker-fact-slice: meanReads ${cardelli.meanReadCalls}, meanTurns ${cardelli.meanTurns}; +${m.validGains} valid / -${m.losses} vs stock, +${cardelli.gainsVsProse}/-${cardelli.lossesVsProse} vs prose, ${deltaUsdStr}, ${deltaMsStr}).`,
      next:
        decision === 'advance'
          ? 'Advance $0-LLM Cardelli Node ESM disk + `package.json#exports` + CJS/ESM export-shape linker fact resolver into `src/detectors/language-diagnostics.mjs` and `src/detectors/stack-typescript.mjs`.'
          : decision === 'retire'
            ? 'Retire Cardelli Node ESM linker fact slice on this route due to regressions below stderr/prose controls.'
            : 'Hold Cardelli Node ESM linker fact slice on this route; evaluate bundler/Vite custom condition resolvers.',
    };
  }

  const decisionsSummary = plan.models.map((m) => `${m}: ${byModel[m].decision}`).join('; ');

  const result = {
    ...card,
    byModel,
    finding: `Pooled 13-file multi-package Node ESM + CommonJS linker passes across 30 episodes/arm: ${pooledStock}/30 stock-raw-node-linker-stderr, ${pooledProse}/30 esm-resolution-prose-reminder, and ${pooledCardelli}/30 cardelli-disk-linker-fact-slice. Route decisions: ${decisionsSummary}.`,
    next: 'Add `node-esm-linker-facts` to `src/detectors/language-diagnostics.mjs` and broaden `node_esm_ts_import_error` (`src/detectors/stack-typescript.mjs`) to cover `ERR_PACKAGE_PATH_NOT_EXPORTED`, `ERR_UNSUPPORTED_DIR_IMPORT`, and dynamic CommonJS `Named export ... not found` errors (skipping when `moduleResolution: \"bundler\"` is active).',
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
