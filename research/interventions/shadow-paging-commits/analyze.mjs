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
    abortLeaks: count(rows, r => r.failureKind === 'partial_mutation_leak_on_abort'),
    otherFailures: count(rows, r => r.mark === 'F' && r.failureKind !== 'partial_mutation_leak_on_abort'),
    cutoffs: count(rows, r => r.mark === 'C'),
    invalid: count(rows, r => r.mark === 'I'),
    inputTokens: rows.reduce((s, r) => s + r.call.input, 0),
    outputTokens: rows.reduce((s, r) => s + r.call.output, 0),
    reasoningTokens: rows.reduce((s, r) => s + (r.call.reasoningTokens ?? 0), 0),
  };
}

export function analyze(log, trialId = 'shadow-commit') {
  const plan = readTrialJson('plan', trialId);
  assert.deepEqual(plan.tasks, TASKS.map(t => t.id));
  const card = score(plan, log);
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
    const direct = summarizeArm(armRows('direct'));
    const rollback = summarizeArm(armRows('manual-rollback-advice'));
    const shadow = summarizeArm(armRows('shadow-frame-commit'));

    const rbByTask = new Map(armRows('manual-rollback-advice').map(r => [r.task, r]));
    const dirByTask = new Map(armRows('direct').map(r => [r.task, r]));

    // Exclude control cutoffs from validGains so cutoff recovery is never miscounted as behavioral improvement
    const validGainsVsRollback = count(armRows('shadow-frame-commit'), r => pass(r) && rbByTask.get(r.task).mark === 'F');
    const totalGainsVsRollback = count(armRows('shadow-frame-commit'), r => pass(r) && !pass(rbByTask.get(r.task)));
    const lossesVsRollback = count(armRows('shadow-frame-commit'), r => !pass(r) && pass(rbByTask.get(r.task)));
    const validNetGainsVsRollback = validGainsVsRollback - lossesVsRollback;

    const gainsVsDirect = count(armRows('shadow-frame-commit'), r => pass(r) && !pass(dirByTask.get(r.task)));
    const lossesVsDirect = count(armRows('shadow-frame-commit'), r => !pass(r) && pass(dirByTask.get(r.task)));

    const savedVsRollback = (rollback.perPass && shadow.perPass) ? (1 - shadow.perPass / rollback.perPass) : null;
    const costRatioVsRollback = (rollback.perPass && shadow.perPass) ? (shadow.perPass / rollback.perPass) : null;

    // Pre-registered decision rule from plan.json:
    // Retire if shadow.passes < rollback.passes.
    // Advance if shadow.passes >= 6, shadow.passes >= direct.passes, lossesVsRollback <= 1, and either:
    //   (validNetGainsVsRollback >= 2 && costRatioVsRollback !== null && costRatioVsRollback <= 1.25)
    //   or (shadow.passes >= rollback.passes && lossesVsRollback === 0 && shadow.cutoffs === 0 && savedVsRollback !== null && savedVsRollback >= 0.25).
    // Otherwise hold.
    let decision = 'hold';
    if (shadow.passes < rollback.passes) {
      decision = 'retire';
    } else if (
      shadow.passes >= 6 &&
      shadow.passes >= direct.passes &&
      lossesVsRollback <= 1 &&
      (
        (validNetGainsVsRollback >= 2 && costRatioVsRollback !== null && costRatioVsRollback <= 1.25) ||
        (shadow.passes >= rollback.passes && lossesVsRollback === 0 && shadow.cutoffs === 0 && savedVsRollback !== null && savedVsRollback >= 0.25)
      )
    ) {
      decision = 'advance';
    }

    const ratioTxt = costRatioVsRollback !== null ? `${costRatioVsRollback.toFixed(2)}x` : 'n/a';
    byModel[model] = {
      direct,
      'manual-rollback-advice': rollback,
      'shadow-frame-commit': {
        ...shadow,
        validGainsVsRollback,
        totalGainsVsRollback,
        lossesVsRollback,
        validNetGainsVsRollback,
        gainsVsDirect,
        lossesVsDirect,
        savedVsRollback,
        costRatioVsRollback,
      },
      decision,
      finding: `Passing transactional modules out of 8 were ${direct.passes} (direct), ${rollback.passes} (manual-rollback-advice), and ${shadow.passes} (shadow-frame-commit), at ${ratioTxt} cost per pass vs manual-rollback-advice (abort leaks: ${direct.abortLeaks} -> ${rollback.abortLeaks} -> ${shadow.abortLeaks}).`,
      next: decision === 'advance'
        ? 'Test two-phase shadow-frame commit guidance in multi-file repository build tasks with stateful transactions.'
        : decision === 'retire'
          ? 'Do not inject shadow-frame commit instructions on this route; check overhead from cloning large structures.'
          : 'Replicate on larger stateful transactions with higher baseline abort-leak rates.',
    };
  }

  const finalResult = {
    ...card,
    byModel,
    finding: 'Two-phase shadow-frame commit (System R shadow paging / SSA compute-then-commit) compares multi-collection transactional atomicity against matched manual-rollback advice and direct coding.',
    next: 'Evaluate automatic static detection of non-invertible in-place mutations (Set.add, Math.max, queue shifts) before recommending shadow-frame staging.',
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
