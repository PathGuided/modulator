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

export const TRIAL_ID = 'multifile-sqlite-schema-query-slice';

export function readTrialJson(name, trialId = TRIAL_ID) {
  return JSON.parse(readFileSync(new URL(`./trials/${trialId}/${name}.json`, import.meta.url), 'utf8'));
}

const pass = (r) => r.mark === 'P';
const count = (xs, fn) => xs.filter(fn).length;
const mean = (xs, fn) => (xs.length ? xs.reduce((s, r) => s + fn(r), 0) / xs.length : 0);

function summarizeArm(rows) {
  const passes = count(rows, pass);
  const usd = sumUsd(rows);
  const modeARows = rows.filter((r) => r.couplingMode === 'mode_a_not_null_writer');
  const modeBRows = rows.filter((r) => r.couplingMode === 'mode_b_select_star_split');
  return {
    passes,
    modeANotNullWriterPasses: count(modeARows, pass),
    modeBSelectStarSplitPasses: count(modeBRows, pass),
    finishedEpisodes: count(rows, (r) => r.finished),
    notesDeliveredEpisodes: count(rows, (r) => r.deliveries > 0),
    coupledWriterOrQueryFails: count(rows, (r) => r.failureKind === 'coupled_writer_or_query_broken'),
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
    const prose = summarizeArm(armRows('shipped-schema-signal-prose'));
    const codd = summarizeArm(armRows('codd-schema-query-coupling-slice'));

    const stockByTask = new Map(armRows('stock-edit-hook').map((r) => [r.task, r]));
    const proseByTask = new Map(armRows('shipped-schema-signal-prose').map((r) => [r.task, r]));
    const proseRows = armRows('shipped-schema-signal-prose');
    const coddRows = armRows('codd-schema-query-coupling-slice');

    armSummaries[model] = {
      'stock-edit-hook': stock,
      'shipped-schema-signal-prose': {
        ...prose,
        gainsVsStock: count(proseRows, (r) => pass(r) && !pass(stockByTask.get(r.task))),
        validGainsVsStock: count(proseRows, (r) => pass(r) && stockByTask.get(r.task).mark === 'F'),
        lossesVsStock: count(proseRows, (r) => !pass(r) && pass(stockByTask.get(r.task))),
      },
      'codd-schema-query-coupling-slice': {
        ...codd,
        gainsVsStock: count(coddRows, (r) => pass(r) && !pass(stockByTask.get(r.task))),
        validGainsVsStock: count(coddRows, (r) => pass(r) && stockByTask.get(r.task).mark === 'F'),
        lossesVsStock: count(coddRows, (r) => !pass(r) && pass(stockByTask.get(r.task))),
        gainsVsProse: count(coddRows, (r) => pass(r) && !pass(proseByTask.get(r.task))),
        validGainsVsProse: count(coddRows, (r) => pass(r) && proseByTask.get(r.task).mark === 'F'),
        lossesVsProse: count(coddRows, (r) => !pass(r) && pass(proseByTask.get(r.task))),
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
  let pooledCodd = 0;

  const byModel = {};
  for (const m of assessments) {
    const sums = armSummaries[m.model];
    const stock = sums['stock-edit-hook'];
    const prose = sums['shipped-schema-signal-prose'];
    const codd = sums['codd-schema-query-coupling-slice'];

    pooledStock += stock.passes;
    pooledProse += prose.passes;
    pooledCodd += codd.passes;

    let decision = 'hold';
    if (m.status === 'promising' && codd.passes >= prose.passes) {
      decision = 'advance';
    } else if (m.status === 'harmful' || m.losses > m.validGains || codd.passes < Math.min(stock.passes, prose.passes)) {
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
      finding: `Passes out of 10: ${stock.passes} (stock-edit-hook: modeA ${stock.modeANotNullWriterPasses}/5, modeB ${stock.modeBSelectStarSplitPasses}/5, coupledBreaks ${stock.coupledWriterOrQueryFails}), ${prose.passes} (shipped-schema-signal-prose: modeA ${prose.modeANotNullWriterPasses}/5, modeB ${prose.modeBSelectStarSplitPasses}/5, coupledBreaks ${prose.coupledWriterOrQueryFails}), and ${codd.passes} (codd-schema-query-coupling-slice: modeA ${codd.modeANotNullWriterPasses}/5, modeB ${codd.modeBSelectStarSplitPasses}/5, coupledBreaks ${codd.coupledWriterOrQueryFails}; +${m.validGains} valid / -${m.losses} vs stock, +${codd.gainsVsProse}/-${codd.lossesVsProse} vs prose, ${deltaUsdStr}, ${deltaMsStr}).`,
      next:
        decision === 'advance'
          ? 'Graduate $0-LLM Codd SQL schema-query coupling slice into post-`edit`/`write` (`src/adapters/pi/pi-hooks.mjs:1596-1635`), generalizing `src/adapters/schema-signals.mjs:109-235` & `packs/stack/prisma/pack.json:11-36`.'
          : decision === 'retire'
            ? 'Retire Codd schema-query coupling slice on this route due to regressions.'
            : 'Hold Codd schema-query coupling slice on this route pending wider holdout validation.',
    };
  }

  const decisionsSummary = plan.models.map((m) => `${m}: ${byModel[m].decision}`).join('; ');

  const result = {
    ...card,
    byModel,
    finding: `Pooled 13-file node:sqlite multi-table schema-transition passes across 30 episodes/arm: ${pooledStock}/30 stock-edit-hook, ${pooledProse}/30 shipped-schema-signal-prose, and ${pooledCodd}/30 codd-schema-query-coupling-slice. Route decisions: ${decisionsSummary}.`,
    next: 'Generalize `src/adapters/schema-signals.mjs` (lines 109-235) and `packs/stack/prisma/pack.json` (lines 11-36) into a $0-LLM post-`edit`/`write` table-scoped DDL diff & coupled `INSERT` / `SELECT *` projector slice in `src/adapters/pi/pi-hooks.mjs` (lines 1596-1635).',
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
