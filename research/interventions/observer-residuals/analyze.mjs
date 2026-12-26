import assert from 'node:assert/strict';
import { assessModels } from '../../trials/decisions.mjs';
import { score } from '../../trials/paired.mjs';
import { summarize, sumUsd } from '../../trials/registry.mjs';
import { ROUTES, TASKS, readTrialJson } from './tasks.mjs';

const pass = r => r.mark === 'P';
const count = (xs, fn) => xs.filter(fn).length;

function summarizeArm(rows) {
  const passes = count(rows, pass);
  const usd = sumUsd(rows);
  const inputTokens = rows.reduce((s, r) => s + r.call.input, 0);
  const outputTokens = rows.reduce((s, r) => s + r.call.output, 0);
  const reasoningTokens = rows.reduce((s, r) => s + (r.call.reasoningTokens ?? 0), 0);
  return {
    passes,
    usd,
    perPass: passes > 0 ? usd / passes : null,
    failures: count(rows, r => r.mark === 'F'),
    cutoffs: count(rows, r => r.mark === 'C'),
    invalid: count(rows, r => r.mark === 'I'),
    inputTokens,
    outputTokens,
    reasoningTokens,
  };
}

export function analyze(log, trialId = 'first-innovation') {
  const plan = readTrialJson('plan', trialId);
  assert.deepEqual(plan.tasks, TASKS.map(t => t.id));
  const card = score(plan, log);

  // Validate all call receipts and mark integrity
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
  }

  // First build provisional comparisons so assessModels evaluates plan.criteria identically to registry.mjs
  const provisionalByModel = {};
  for (const model of plan.models) {
    provisionalByModel[model] = { decision: 'hold', finding: 'pending', next: 'pending' };
  }
  const provisionalResult = {
    ...card,
    byModel: provisionalByModel,
    finding: 'pending',
    next: 'pending',
  };
  const comparisons = summarize(plan, provisionalResult);
  const assessed = assessModels(plan, provisionalResult, comparisons);

  const byModel = {};
  for (const model of plan.models) {
    const rows = log.outcomes.filter(r => r.model === model);
    const armRows = name => rows.filter(r => r.arm === name);
    const term = summarizeArm(armRows('terminal-error'));
    const full = summarizeArm(armRows('full-trace-dump'));
    const res = summarizeArm(armRows('first-residual'));

    const modelAssessment = assessed.find(a => a.model === model);
    const fullByTask = new Map(armRows('full-trace-dump').map(r => [r.task, r]));
    const gainsVsFullTrace = count(armRows('first-residual'), r => pass(r) && !pass(fullByTask.get(r.task)));
    const lossesVsFullTrace = count(armRows('first-residual'), r => !pass(r) && pass(fullByTask.get(r.task)));

    let decision = 'hold';
    if (modelAssessment.status === 'promising') {
      decision = 'advance';
    } else if (modelAssessment.status === 'harmful') {
      decision = 'retire';
    }

    const costRatioStr = (term.perPass && res.perPass)
      ? `${(res.perPass / term.perPass).toFixed(2)}x`
      : 'n/a';

    byModel[model] = {
      'terminal-error': term,
      'full-trace-dump': full,
      'first-residual': {
        ...res,
        validGainsVsTerminal: modelAssessment.validGains,
        lossesVsTerminal: modelAssessment.losses,
        improvedTasksVsTerminal: modelAssessment.improvedTasks,
        gainsVsFullTrace,
        lossesVsFullTrace,
        status: modelAssessment.status,
        reasons: modelAssessment.reasons,
      },
      decision,
      finding: `Repairs passing all multi-sequence checks out of 8 were ${term.passes} (terminal-error), ${full.passes} (full-trace-dump), and ${res.passes} (first-residual), at ${costRatioStr} cost per pass vs terminal-error (${modelAssessment.status}).`,
      next: decision === 'advance'
        ? 'Advance zero-token first-innovation invariant observers to multi-turn test-runner tool_result transforms.'
        : decision === 'retire'
          ? 'Retire first-residual truncation on this route; check whether subsequent residuals are required.'
          : 'Replicate on larger multi-module stateful test suites where terminal errors hide invariant breaks.',
    };
  }

  const finalResult = {
    ...card,
    byModel,
    finding: 'Emitting only the First Non-Zero Innovation Residual (observer.mjs) from public contract invariants tests fault isolation against terminal step-24 errors and full 24-step state dumps.',
    next: 'Evaluate automatic public-invariant derivation and multi-residual reporting in Modulator tool_result transforms.',
  };

  // Verify registry acceptance including criteria gate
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
