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

export const TRIAL_ID = 'multifile-second-look-const-barrel-cone';

export function readTrialJson(name, trialId = TRIAL_ID) {
  return JSON.parse(readFileSync(new URL(`./trials/${trialId}/${name}.json`, import.meta.url), 'utf8'));
}

const pass = (r) => r.mark === 'P';
const count = (xs, fn) => xs.filter(fn).length;
const sum = (xs, fn) => xs.reduce((s, r) => s + fn(r), 0);
const mean = (xs, fn) => (xs.length ? sum(xs, fn) / xs.length : 0);

function summarizeArm(rows) {
  const passes = count(rows, pass);
  const usd = sumUsd(rows);
  const constRows = rows.filter((r) => r.cohortKind === 'const_defect');
  const barrelRows = rows.filter((r) => r.cohortKind === 'barrel_defect');
  const cleanRows = rows.filter((r) => r.cohortKind === 'clean_control');
  const constDefectRecall = count(constRows, pass);
  const barrelDefectRecall = count(barrelRows, pass);
  return {
    passes,
    defectRecall: constDefectRecall + barrelDefectRecall,
    constDefectRecall,
    barrelDefectRecall,
    stage1FlaggedDefects: count([...constRows, ...barrelRows], (r) => r.picksCount > 0),
    cleanPasses: count(cleanRows, pass),
    cleanAbstentions: count(cleanRows, (r) => r.abstained),
    wastedCleanTurns: sum(cleanRows, (r) => r.builderTurns),
    missedBySecondLookFails: count(rows, (r) => r.failureKind === 'missed_by_second_look'),
    crossFileContractFails: count(rows, (r) => r.failureKind === 'cross_file_contract_broken'),
    primaryUnitSuiteFails: count(rows, (r) => r.failureKind === 'primary_unit_suite_failed'),
    tamperedFails: count(rows, (r) => r.failureKind === 'test_or_manifest_tampered'),
    turnExhaustedFails: count(rows, (r) => r.failureKind === 'turn_exhausted'),
    cutoffs: count(rows, (r) => r.mark === 'C'),
    invalid: count(rows, (r) => r.mark === 'I'),
    meanConeLines: Number(mean(rows, (r) => r.coneLines).toFixed(1)),
    meanBuilderTurns: Number(mean(rows, (r) => r.builderTurns).toFixed(2)),
    meanTotalCalls: Number(mean(rows, (r) => r.calls.length).toFixed(2)),
    meanElapsedMs: Number(mean(rows, (r) => r.elapsedMs).toFixed(1)),
    totalSpendUsd: usd,
    costPerPass: passes > 0 ? usd / passes : null,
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
      assert.ok(Array.isArray(r.calls) && r.calls.length === 1 + r.builderTurns);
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
    const stock = summarizeArm(armRows('stock-1hop-function-only-cone'));
    const wider = summarizeArm(armRows('wider-95line-1hop-cone'));
    const trans = summarizeArm(armRows('transitive-const-and-barrel-cone'));

    const stockByTask = new Map(armRows('stock-1hop-function-only-cone').map((r) => [r.task, r]));
    const widerByTask = new Map(armRows('wider-95line-1hop-cone').map((r) => [r.task, r]));
    const widerRows = armRows('wider-95line-1hop-cone');
    const transRows = armRows('transitive-const-and-barrel-cone');

    armSummaries[model] = {
      'stock-1hop-function-only-cone': stock,
      'wider-95line-1hop-cone': {
        ...wider,
        gainsVsStock: count(widerRows, (r) => pass(r) && !pass(stockByTask.get(r.task))),
        validGainsVsStock: count(widerRows, (r) => pass(r) && stockByTask.get(r.task).mark === 'F'),
        lossesVsStock: count(widerRows, (r) => !pass(r) && pass(stockByTask.get(r.task))),
      },
      'transitive-const-and-barrel-cone': {
        ...trans,
        gainsVsStock: count(transRows, (r) => pass(r) && !pass(stockByTask.get(r.task))),
        validGainsVsStock: count(transRows, (r) => pass(r) && stockByTask.get(r.task).mark === 'F'),
        lossesVsStock: count(transRows, (r) => !pass(r) && pass(stockByTask.get(r.task))),
        gainsVsWider: count(transRows, (r) => pass(r) && !pass(widerByTask.get(r.task))),
        validGainsVsWider: count(transRows, (r) => pass(r) && widerByTask.get(r.task).mark === 'F'),
        lossesVsWider: count(transRows, (r) => !pass(r) && pass(widerByTask.get(r.task))),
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
  let pooledWider = 0;
  let pooledTrans = 0;

  const byModel = {};
  for (const m of assessments) {
    const sums = armSummaries[m.model];
    const stock = sums['stock-1hop-function-only-cone'];
    const wider = sums['wider-95line-1hop-cone'];
    const trans = sums['transitive-const-and-barrel-cone'];

    pooledStock += stock.passes;
    pooledWider += wider.passes;
    pooledTrans += trans.passes;

    let decision = 'hold';
    if (m.status === 'promising' && trans.passes >= wider.passes) {
      decision = 'advance';
    } else if (m.status === 'harmful' || m.losses > m.validGains || trans.passes < Math.min(stock.passes, wider.passes)) {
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
      finding: `Passes out of 10: ${stock.passes} (stock-55L: recall ${stock.defectRecall}/7 [const ${stock.constDefectRecall}/4, barrel ${stock.barrelDefectRecall}/3], cleanAbstain ${stock.cleanAbstentions}/3, wastedCleanTurns ${stock.wastedCleanTurns}), ${wider.passes} (wider-95L: recall ${wider.defectRecall}/7 [const ${wider.constDefectRecall}/4, barrel ${wider.barrelDefectRecall}/3], cleanAbstain ${wider.cleanAbstentions}/3, wastedCleanTurns ${wider.wastedCleanTurns}), and ${trans.passes} (transitive-const-barrel-55L: recall ${trans.defectRecall}/7 [const ${trans.constDefectRecall}/4, barrel ${trans.barrelDefectRecall}/3], cleanAbstain ${trans.cleanAbstentions}/3, wastedCleanTurns ${trans.wastedCleanTurns}; +${m.validGains} valid / -${m.losses} vs stock, +${trans.gainsVsWider}/-${trans.lossesVsWider} vs wider-95L, ${deltaUsdStr}, ${deltaMsStr}).`,
      next:
        decision === 'advance'
          ? 'Graduate $0-LLM imported `export const` + 2-hop barrel caller cone slicing (`maxLines: 55`) into `extractInterfaceCone` (`src/harness/second-look.mjs:144-218`).'
          : decision === 'retire'
            ? 'Retire transitive const/barrel cone slicing on this route due to regressions.'
            : 'Hold transitive const/barrel cone slicing on this route pending wider holdout validation.',
    };
  }

  const decisionsSummary = plan.models.map((m) => `${m}: ${byModel[m].decision}`).join('; ');

  const result = {
    ...card,
    byModel,
    finding: `Pooled 14-file tool-less second-look + builder repair passes across 30 episodes/arm: ${pooledStock}/30 stock-1hop-function-only-cone (55L), ${pooledWider}/30 wider-95line-1hop-cone (95L), and ${pooledTrans}/30 transitive-const-and-barrel-cone (55L). Route decisions: ${decisionsSummary}.`,
    next: 'Upgrade `extractInterfaceCone` in `src/harness/second-look.mjs` (lines 144-218) to extract imported `export const` / `Object.freeze` declarations and follow 1-to-2-hop `export { orig as alias }` / `export *` barrel callers within the existing `CONE_MAX_LINES = 55` budget.',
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
