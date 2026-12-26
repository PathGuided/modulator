import assert from 'node:assert/strict';
import { score } from '../../trials/paired.mjs';
import { summarize, sumUsd } from '../../trials/registry.mjs';
import { ROUTES, TASKS, readTrialJson } from './tasks.mjs';

const pass = r => r.mark === 'P';
const count = (xs, fn) => xs.filter(fn).length;

function summarizeArm(rows) {
  const passes = count(rows, pass);
  const usd = sumUsd(rows);
  return {
    passes,
    usd,
    perPass: passes > 0 ? usd / passes : null,
    keptDenormCaches: count(rows, r => r.keptCaches === true),
    summaryOrIndexDrift: count(rows, r => r.failureKind === 'codd_summary_or_index_drift'),
    constraintGuardDrift: count(rows, r => r.failureKind === 'codd_constraint_guard_drift'),
    runtimeErrors: count(rows, r => r.failureKind === 'runtime_error'),
    cutoffs: count(rows, r => r.mark === 'C'),
    invalid: count(rows, r => r.mark === 'I'),
    inputTokens: rows.reduce((s, r) => s + r.call.input, 0),
    outputTokens: rows.reduce((s, r) => s + r.call.output, 0),
    reasoningTokens: rows.reduce((s, r) => s + (r.call.reasoningTokens ?? 0), 0),
  };
}

export function analyze(log, trialId = 'codd-3nf') {
  const plan = readTrialJson('plan', trialId);
  assert.deepEqual(plan.tasks, TASKS.map(t => t.id));
  const card = score(plan, log);
  const c = plan.criteria;
  const byModel = {};

  for (const [model, pin, provider] of Object.values(ROUTES)) {
    const rows = log.outcomes.filter(r => r.model === model);
    for (const r of rows) {
      assert.equal(r.call.model, model);
      assert.equal(r.call.pin, pin);
      assert.equal(r.call.provider, provider);
      assert.ok(r.usd > 0 && r.usd === r.call.usd);
      assert.ok(['P', 'F', 'I', 'C'].includes(r.mark));
      if (r.mark === 'P') assert.equal(r.failureKind, null);
    }

    const armRows = name => rows.filter(r => r.arm === name);
    const cacheRate = name => {
      const assessed = armRows(name).filter(r => typeof r.keptCaches === 'boolean');
      return `${count(assessed, r => r.keptCaches)}/${assessed.length}`;
    };
    const direct = summarizeArm(armRows('direct'));
    const syncAdvice = summarizeArm(armRows('synchronize-caches-advice'));
    const codd3nf = summarizeArm(armRows('codd-3nf-projection'));

    const syncByTask = new Map(armRows('synchronize-caches-advice').map(r => [r.task, r]));
    const dirByTask = new Map(armRows('direct').map(r => [r.task, r]));

    const validGainsVsSync = count(armRows('codd-3nf-projection'), r => pass(r) && syncByTask.get(r.task).mark === 'F');
    const lossesVsSync = count(armRows('codd-3nf-projection'), r => !pass(r) && pass(syncByTask.get(r.task)));
    const validNetGainsVsSync = validGainsVsSync - lossesVsSync;

    const validGainsVsDirect = count(armRows('codd-3nf-projection'), r => pass(r) && dirByTask.get(r.task).mark === 'F');
    const lossesVsDirect = count(armRows('codd-3nf-projection'), r => !pass(r) && pass(dirByTask.get(r.task)));

    const costRatioVsSync = (syncAdvice.perPass !== null && codd3nf.perPass !== null)
      ? (codd3nf.perPass / syncAdvice.perPass)
      : null;

    const meetsCriteria =
      validNetGainsVsSync >= c.minNetGains &&
      validGainsVsSync >= c.minImprovedTasks &&
      lossesVsSync <= c.maxLosses &&
      costRatioVsSync !== null &&
      costRatioVsSync <= c.maxCostPerPassRatio;

    let decision = 'hold';
    if (lossesVsSync > c.maxLosses || lossesVsSync > validGainsVsSync) {
      decision = 'retire';
    } else if (meetsCriteria && codd3nf.passes >= direct.passes) {
      decision = 'advance';
    }

    const ratioTxt = costRatioVsSync !== null ? `${costRatioVsSync.toFixed(2)}x` : 'n/a';
    byModel[model] = {
      direct,
      'synchronize-caches-advice': syncAdvice,
      'codd-3nf-projection': {
        ...codd3nf,
        validGainsVsSync,
        lossesVsSync,
        validNetGainsVsSync,
        validGainsVsDirect,
        lossesVsDirect,
        costRatioVsSync,
      },
      decision,
      finding: `Passing stateful engines out of 10 were ${direct.passes} (direct), ${syncAdvice.passes} (synchronize-caches-advice), and ${codd3nf.passes} (codd-3nf-projection), at ${ratioTxt} cost per pass vs synchronize-caches-advice (v1 cache markers among assessed replies ${cacheRate('direct')} -> ${cacheRate('synchronize-caches-advice')} -> ${cacheRate('codd-3nf-projection')}).`,
      next: decision === 'advance'
        ? 'Recommend Codd 3NF single-source-of-truth projection when extending stateful in-memory engines with small-N collections and cascading invariants.'
        : decision === 'retire'
          ? 'Do not inject Codd 3NF state-normalization instructions on this route.'
          : 'Test Codd 3NF state-normalization guidance on multi-file repositories and larger stateful services.',
    };
  }

  const finalResult = {
    ...card,
    byModel,
    finding: 'E.F. Codd 3NF/BCNF single-source-of-truth state normalization tests whether eliminating redundant cached counters and deriving summaries via pure read-time queries reduces update and deletion anomalies against matched cache-synchronization advice.',
    next: 'Evaluate static detection of redundant summary counters on small-N collections before refactoring stateful modules.',
  };

  summarize(plan, finalResult);
  return finalResult;
}

if (import.meta.main) {
  const result = analyze(readTrialJson('observations'));
  assert.deepEqual(result, readTrialJson('result'));
  for (const [model, row] of Object.entries(result.byModel)) {
    console.log(model, row.decision, row.finding);
  }
}
