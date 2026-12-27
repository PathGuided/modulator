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

export const TRIAL_ID = 'multifile-shared-export-aliasing-guard';

export function readTrialJson(name, trialId = TRIAL_ID) {
  return JSON.parse(readFileSync(new URL(`./trials/${trialId}/${name}.json`, import.meta.url), 'utf8'));
}

const pass = (r) => r.mark === 'P';
const count = (xs, fn) => xs.filter(fn).length;
const mean = (xs, fn) => (xs.length ? xs.reduce((s, r) => s + fn(r), 0) / xs.length : 0);

function summarizeArm(rows) {
  const passes = count(rows, pass);
  const usd = sumUsd(rows);
  const spreadRows = rows.filter((r) => r.aliasingPattern === 'shallow_spread_nested_mutation');
  const nullishRows = rows.filter((r) => r.aliasingPattern === 'fallback_nullish_direct_alias');
  return {
    passes,
    shallowSpreadPasses: count(spreadRows, pass),
    nullishFallbackPasses: count(nullishRows, pass),
    finishedEpisodes: count(rows, (r) => r.finished),
    notesDeliveredEpisodes: count(rows, (r) => r.deliveries > 0),
    sharedStateLeakFails: count(rows, (r) => r.failureKind === 'cross_request_shared_state_leak'),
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
    const prose = summarizeArm(armRows('matched-trigger-shared-immutability-prose'));
    const hoare = summarizeArm(armRows('hoare-shared-export-alias-slice'));

    const stockByTask = new Map(armRows('stock-edit-hook').map((r) => [r.task, r]));
    const proseByTask = new Map(armRows('matched-trigger-shared-immutability-prose').map((r) => [r.task, r]));
    const proseRows = armRows('matched-trigger-shared-immutability-prose');
    const hoareRows = armRows('hoare-shared-export-alias-slice');

    armSummaries[model] = {
      'stock-edit-hook': stock,
      'matched-trigger-shared-immutability-prose': {
        ...prose,
        gainsVsStock: count(proseRows, (r) => pass(r) && !pass(stockByTask.get(r.task))),
        validGainsVsStock: count(proseRows, (r) => pass(r) && stockByTask.get(r.task).mark === 'F'),
        lossesVsStock: count(proseRows, (r) => !pass(r) && pass(stockByTask.get(r.task))),
      },
      'hoare-shared-export-alias-slice': {
        ...hoare,
        gainsVsStock: count(hoareRows, (r) => pass(r) && !pass(stockByTask.get(r.task))),
        validGainsVsStock: count(hoareRows, (r) => pass(r) && stockByTask.get(r.task).mark === 'F'),
        lossesVsStock: count(hoareRows, (r) => !pass(r) && pass(stockByTask.get(r.task))),
        gainsVsProse: count(hoareRows, (r) => pass(r) && !pass(proseByTask.get(r.task))),
        validGainsVsProse: count(hoareRows, (r) => pass(r) && proseByTask.get(r.task).mark === 'F'),
        lossesVsProse: count(hoareRows, (r) => !pass(r) && pass(proseByTask.get(r.task))),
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
  let pooledHoare = 0;

  const byModel = {};
  for (const m of assessments) {
    const sums = armSummaries[m.model];
    const stock = sums['stock-edit-hook'];
    const prose = sums['matched-trigger-shared-immutability-prose'];
    const hoare = sums['hoare-shared-export-alias-slice'];

    pooledStock += stock.passes;
    pooledProse += prose.passes;
    pooledHoare += hoare.passes;

    let decision = 'hold';
    if (m.status === 'promising' && hoare.passes >= prose.passes) {
      decision = 'advance';
    } else if (m.status === 'harmful' || m.losses > m.validGains || hoare.passes < Math.min(stock.passes, prose.passes)) {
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
      finding: `Passes out of 10: ${stock.passes} (stock-edit-hook: spread ${stock.shallowSpreadPasses}/5, nullish ${stock.nullishFallbackPasses}/5, leaks ${stock.sharedStateLeakFails}), ${prose.passes} (matched-trigger-shared-immutability-prose: spread ${prose.shallowSpreadPasses}/5, nullish ${prose.nullishFallbackPasses}/5, leaks ${prose.sharedStateLeakFails}), and ${hoare.passes} (hoare-shared-export-alias-slice: spread ${hoare.shallowSpreadPasses}/5, nullish ${hoare.nullishFallbackPasses}/5, leaks ${hoare.sharedStateLeakFails}; +${m.validGains} valid / -${m.losses} vs stock, +${hoare.gainsVsProse}/-${hoare.lossesVsProse} vs prose, ${deltaUsdStr}, ${deltaMsStr}).`,
      next:
        decision === 'advance'
          ? 'Graduate $0-LLM Hoare shared-mutable-export representation-exposure taint slice into post-`edit`/`write` `onToolResult` (`src/adapters/pi/pi-hooks.mjs:1596-1635`).'
          : decision === 'retire'
            ? 'Retire Hoare shared-export alias slice on this route due to regressions.'
            : 'Hold Hoare shared-export alias slice on this route pending wider holdout validation.',
    };
  }

  const decisionsSummary = plan.models.map((m) => `${m}: ${byModel[m].decision}`).join('; ');

  const result = {
    ...card,
    byModel,
    finding: `Pooled 13-file Node.js ESM shared-export aliasing passes across 30 episodes/arm: ${pooledStock}/30 stock-edit-hook, ${pooledProse}/30 matched-trigger-shared-immutability-prose, and ${pooledHoare}/30 hoare-shared-export-alias-slice. Route decisions: ${decisionsSummary}.`,
    next: 'Wire $0-LLM (<2ms) Hoare shared-mutable-export representation-exposure taint slice (`<= 4` deliveries/session, deduplicated by `(editedPath, sharedSym)`) into `onToolResult` post-`edit`/`write` in `src/adapters/pi/pi-hooks.mjs` (lines 1596-1635).',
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
