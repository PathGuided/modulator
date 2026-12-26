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
    stepTstarBandaids: count(rows, r => r.failureKind === 'step_tstar_bandaid'),
    otherFailures: count(rows, r => r.mark === 'F' && r.failureKind !== 'step_tstar_bandaid'),
    cutoffs: count(rows, r => r.mark === 'C'),
    invalid: count(rows, r => r.mark === 'I'),
    inputTokens: rows.reduce((s, r) => s + r.call.input, 0),
    outputTokens: rows.reduce((s, r) => s + r.call.output, 0),
    reasoningTokens: rows.reduce((s, r) => s + (r.call.reasoningTokens ?? 0), 0),
  };
}

export function analyze(log, trialId = 'provenance-slice') {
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
    const terminal = summarizeArm(armRows('terminal-error'));
    const tstar = summarizeArm(armRows('step-tstar-residual'));
    const provenance = summarizeArm(armRows('compact-causal-provenance'));

    const termByTask = new Map(armRows('terminal-error').map(r => [r.task, r]));
    const tstarByTask = new Map(armRows('step-tstar-residual').map(r => [r.task, r]));

    const validGainsVsTerminal = count(armRows('compact-causal-provenance'), r => pass(r) && termByTask.get(r.task).mark === 'F');
    const lossesVsTerminal = count(armRows('compact-causal-provenance'), r => !pass(r) && pass(termByTask.get(r.task)));
    const validNetGainsVsTerminal = validGainsVsTerminal - lossesVsTerminal;

    const validGainsVsTstar = count(armRows('compact-causal-provenance'), r => pass(r) && tstarByTask.get(r.task).mark === 'F');
    const lossesVsTstar = count(armRows('compact-causal-provenance'), r => !pass(r) && pass(tstarByTask.get(r.task)));

    const costRatioVsTerminal = (terminal.perPass !== null && provenance.perPass !== null)
      ? (provenance.perPass / terminal.perPass)
      : null;
    const inputTokenRatio = terminal.inputTokens > 0 ? (provenance.inputTokens / terminal.inputTokens) : null;

    // Matches registered plan.criteria + active-control non-inferiority (provenance.passes >= tstar.passes)
    const meetsCriteria =
      validNetGainsVsTerminal >= c.minNetGains &&
      validGainsVsTerminal >= c.minImprovedTasks &&
      lossesVsTerminal <= c.maxLosses &&
      costRatioVsTerminal !== null &&
      costRatioVsTerminal <= c.maxCostPerPassRatio;

    let decision = 'hold';
    if (lossesVsTerminal > c.maxLosses || lossesVsTerminal > validGainsVsTerminal) {
      decision = 'retire';
    } else if (meetsCriteria && provenance.passes >= tstar.passes) {
      decision = 'advance';
    }

    const ratioTxt = costRatioVsTerminal !== null ? `${costRatioVsTerminal.toFixed(2)}x` : 'n/a';
    byModel[model] = {
      'terminal-error': terminal,
      'step-tstar-residual': tstar,
      'compact-causal-provenance': {
        ...provenance,
        validGainsVsTerminal,
        lossesVsTerminal,
        validNetGainsVsTerminal,
        validGainsVsTstar,
        lossesVsTstar,
        costRatioVsTerminal,
        inputTokenRatio,
      },
      decision,
      finding: `Passing invariant-only legacy repairs out of 10 were ${terminal.passes} (terminal-error), ${tstar.passes} (step-tstar-residual), and ${provenance.passes} (compact-causal-provenance), at ${ratioTxt} cost per pass vs terminal-error (step-t* band-aids: ${terminal.stepTstarBandaids} -> ${tstar.stepTstarBandaids} -> ${provenance.stepTstarBandaids}).`,
      next: decision === 'advance'
        ? 'Enable compact ES6 Proxy prior-write provenance on multi-step stateful integration test failures when method contracts are undocumented.'
        : decision === 'retire'
          ? 'Do not attach Proxy provenance slices on this route.'
          : 'Evaluate compact Proxy provenance on multi-file repositories with cross-module collection sharing.',
    };
  }

  const finalResult = {
    ...card,
    byModel,
    finding: 'Compact zero-LLM ES6 Proxy prior-write provenance tests whether ~180-token upstream write histories overcome delayed observability (nu >= 10) on ~210-line undocumented-helper legacy codebases.',
    next: 'Test selective Proxy provenance emission in multi-file integration test harnesses.',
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
