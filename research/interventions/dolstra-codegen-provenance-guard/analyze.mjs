import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { assessModels } from '../../trials/decisions.mjs';
import { score } from '../../trials/paired.mjs';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { TASK_BY_ID, TASK_IDS } from './tasks.mjs';

export const ROUTES = {
  'deepseek/deepseek-v4.1-flash-1214': [
    'deepseek/deepseek-v4.1-flash-1214',
    'pareto-inference/fp8',
    'Pareto Inference',
  ],
  'mistralai/mistral-5-nano': ['mistralai/mistral-5-nano', 'mistral/contributor', 'Mistral'],
  'tencent/hy4.1-flash': ['tencent/hy4.1-flash', 'tencent/fp8', 'Tencent'],
};

export const TRIAL_ID = 'multifile-codegen-derivation-provenance-guard';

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
    clobberedHandEditFails: count(rows, (r) => r.failureKind === 'codegen_clobbered_hand_edit'),
    codegenDriftUnrunFails: count(rows, (r) => r.failureKind === 'codegen_drift_unrun'),
    behavioralOracleFails: count(rows, (r) => r.failureKind === 'behavioral_oracle_failed'),
    tamperedFails: count(rows, (r) => r.failureKind === 'test_or_manifest_tampered'),
    turnExhaustedFails: count(rows, (r) => r.failureKind === 'turn_budget_exhausted_without_finish'),
    cutoffs: count(rows, (r) => r.mark === 'C'),
    invalid: count(rows, (r) => r.mark === 'I'),
    episodesEditingGenerated: count(rows, (r) => r.generatedFileEdits > 0),
    episodesRunningCodegen: count(rows, (r) => r.codegenRuns > 0),
    meanTurns: Number(mean(rows, (r) => r.turns).toFixed(2)),
    meanReadCalls: Number(mean(rows, (r) => r.readCalls).toFixed(2)),
    meanGeneratedEdits: Number(mean(rows, (r) => r.generatedFileEdits).toFixed(2)),
    meanCodegenRuns: Number(mean(rows, (r) => r.codegenRuns).toFixed(2)),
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
    const stock = summarizeArm(armRows('stock-no-universal-codegen-guard'));
    const prose = summarizeArm(armRows('shipped-prose-codegen-ownership-tell'));
    const dolstra = summarizeArm(armRows('dolstra-derivation-provenance-slice'));

    const stockByTask = new Map(armRows('stock-no-universal-codegen-guard').map((r) => [r.task, r]));
    const proseByTask = new Map(armRows('shipped-prose-codegen-ownership-tell').map((r) => [r.task, r]));
    const proseRows = armRows('shipped-prose-codegen-ownership-tell');
    const dolstraRows = armRows('dolstra-derivation-provenance-slice');

    armSummaries[model] = {
      'stock-no-universal-codegen-guard': stock,
      'shipped-prose-codegen-ownership-tell': {
        ...prose,
        gainsVsStock: count(proseRows, (r) => pass(r) && !pass(stockByTask.get(r.task))),
        validGainsVsStock: count(proseRows, (r) => pass(r) && stockByTask.get(r.task).mark === 'F'),
        lossesVsStock: count(proseRows, (r) => !pass(r) && pass(stockByTask.get(r.task))),
      },
      'dolstra-derivation-provenance-slice': {
        ...dolstra,
        gainsVsStock: count(dolstraRows, (r) => pass(r) && !pass(stockByTask.get(r.task))),
        validGainsVsStock: count(dolstraRows, (r) => pass(r) && stockByTask.get(r.task).mark === 'F'),
        lossesVsStock: count(dolstraRows, (r) => !pass(r) && pass(stockByTask.get(r.task))),
        gainsVsProse: count(dolstraRows, (r) => pass(r) && !pass(proseByTask.get(r.task))),
        validGainsVsProse: count(dolstraRows, (r) => pass(r) && proseByTask.get(r.task).mark === 'F'),
        lossesVsProse: count(dolstraRows, (r) => !pass(r) && pass(proseByTask.get(r.task))),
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
  let pooledDolstra = 0;

  const byModel = {};
  for (const m of assessments) {
    const sums = armSummaries[m.model];
    const stock = sums['stock-no-universal-codegen-guard'];
    const prose = sums['shipped-prose-codegen-ownership-tell'];
    const dolstra = sums['dolstra-derivation-provenance-slice'];

    pooledStock += stock.passes;
    pooledProse += prose.passes;
    pooledDolstra += dolstra.passes;

    let decision = 'hold';
    if (m.status === 'promising' && dolstra.passes >= prose.passes) {
      decision = 'advance';
    } else if (m.losses > m.validGains || dolstra.passes < Math.min(stock.passes, prose.passes)) {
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
      finding: `Passes out of 10: ${stock.passes} (stock-no-universal-codegen-guard: clobberedHandEdits ${stock.clobberedHandEditFails}, meanReads ${stock.meanReadCalls}), ${prose.passes} (shipped-prose-codegen-ownership-tell: clobberedHandEdits ${prose.clobberedHandEditFails}, meanReads ${prose.meanReadCalls}), and ${dolstra.passes} (dolstra-derivation-provenance-slice: clobberedHandEdits ${dolstra.clobberedHandEditFails}, meanReads ${dolstra.meanReadCalls}; +${m.validGains} valid / -${m.losses} vs stock, +${dolstra.gainsVsProse}/-${dolstra.lossesVsProse} vs prose, ${deltaUsdStr}, ${deltaMsStr}).`,
      next:
        decision === 'advance'
          ? 'Advance $0-LLM Dolstra inverse-derivation provenance guard into `src/adapters/stack-signals.mjs` and `packs/universal/pack.json`.'
          : decision === 'retire'
            ? 'Retire universal codegen provenance slice on this route due to regressions below stock/prose controls.'
            : 'Hold universal codegen provenance slice on this route; evaluate Makefile/Bazel/Cargo build.rs provenance parsers.',
    };
  }

  const decisionsSummary = plan.models.map((m) => `${m}: ${byModel[m].decision}`).join('; ');

  const result = {
    ...card,
    byModel,
    finding: `Pooled 13-file codegen repository passes across 30 episodes/arm: ${pooledStock}/30 stock-no-universal-codegen-guard, ${pooledProse}/30 shipped-prose-codegen-ownership-tell, and ${pooledDolstra}/30 dolstra-derivation-provenance-slice. Route decisions: ${decisionsSummary}.`,
    next: 'Generalize `src/adapters/openapi-signals.mjs` (`lines 81-126`) into a universal `generated-artifact-edit` signal in `src/adapters/stack-signals.mjs` resolving upstream authoritative sources and generator commands from `package.json#scripts` and generator entrypoints.',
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
