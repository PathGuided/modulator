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
    symptomaticFixes: count(rows, r => r.failureKind === 'symptomatic_or_partial_fix'),
    integrationFailures: count(rows, r => r.mark === 'F' && r.failureKind !== 'symptomatic_or_partial_fix'),
    cutoffs: count(rows, r => r.mark === 'C'),
    invalid: count(rows, r => r.mark === 'I'),
    inputTokens: rows.reduce((s, r) => s + r.call.input, 0),
    outputTokens: rows.reduce((s, r) => s + r.call.output, 0),
    reasoningTokens: rows.reduce((s, r) => s + (r.call.reasoningTokens ?? 0), 0),
  };
}

export function analyze(log, trialId = 'causal-slice') {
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
    const terminal = summarizeArm(armRows('terminal-error'));
    const naive = summarizeArm(armRows('naive-first-residual'));
    const causal = summarizeArm(armRows('causal-write-residual'));

    const termByTask = new Map(armRows('terminal-error').map(r => [r.task, r]));
    const naiveByTask = new Map(armRows('naive-first-residual').map(r => [r.task, r]));

    // Exclude control cutoffs from validGainsVsTerminal so cutoff recovery is tracked separately
    const validGainsVsTerminal = count(armRows('causal-write-residual'), r => pass(r) && termByTask.get(r.task).mark === 'F');
    const totalGainsVsTerminal = count(armRows('causal-write-residual'), r => pass(r) && !pass(termByTask.get(r.task)));
    const lossesVsTerminal = count(armRows('causal-write-residual'), r => !pass(r) && pass(termByTask.get(r.task)));
    const validNetGainsVsTerminal = validGainsVsTerminal - lossesVsTerminal;
    const totalNetGainsVsTerminal = totalGainsVsTerminal - lossesVsTerminal;

    const validGainsVsNaive = count(armRows('causal-write-residual'), r => pass(r) && naiveByTask.get(r.task).mark === 'F');
    const totalGainsVsNaive = count(armRows('causal-write-residual'), r => pass(r) && !pass(naiveByTask.get(r.task)));
    const lossesVsNaive = count(armRows('causal-write-residual'), r => !pass(r) && pass(naiveByTask.get(r.task)));

    const costRatioVsTerminal = (terminal.perPass && causal.perPass) ? (causal.perPass / terminal.perPass) : null;
    const savedVsTerminal = costRatioVsTerminal !== null ? (1 - costRatioVsTerminal) : null;
    const costRatioVsNaive = (naive.perPass && causal.perPass) ? (causal.perPass / naive.perPass) : null;

    // Pre-registered decision rule from plan.json:
    let decision = 'hold';
    if (causal.passes < terminal.passes || causal.passes < naive.passes - 1) {
      decision = 'retire';
    } else if (
      causal.passes >= 7 &&
      causal.passes >= naive.passes &&
      lossesVsTerminal <= 1 &&
      (
        (validNetGainsVsTerminal >= 2 && costRatioVsTerminal !== null && costRatioVsTerminal <= 1.25) ||
        (totalNetGainsVsTerminal >= 3 && causal.cutoffs <= 1 && costRatioVsTerminal !== null && costRatioVsTerminal <= 0.85) ||
        (causal.passes >= terminal.passes && lossesVsTerminal === 0 && causal.cutoffs === 0 && savedVsTerminal !== null && savedVsTerminal >= 0.25)
      )
    ) {
      decision = 'advance';
    }

    const ratioTxt = costRatioVsTerminal !== null ? `${costRatioVsTerminal.toFixed(2)}x` : 'n/a';
    byModel[model] = {
      'terminal-error': terminal,
      'naive-first-residual': naive,
      'causal-write-residual': {
        ...causal,
        validGainsVsTerminal,
        totalGainsVsTerminal,
        lossesVsTerminal,
        validNetGainsVsTerminal,
        totalNetGainsVsTerminal,
        validGainsVsNaive,
        totalGainsVsNaive,
        lossesVsNaive,
        costRatioVsTerminal,
        savedVsTerminal,
        costRatioVsNaive,
      },
      decision,
      finding: `Passing delayed-observability repairs out of 10 were ${terminal.passes} (terminal-error), ${naive.passes} (naive-first-residual), and ${causal.passes} (causal-write-residual), at ${ratioTxt} cost per pass vs terminal-error (symptomatic step-t* fixes: ${terminal.symptomaticFixes} -> ${naive.symptomaticFixes} -> ${causal.symptomaticFixes}; cutoffs: ${terminal.cutoffs} -> ${naive.cutoffs} -> ${causal.cutoffs}).`,
      next: decision === 'advance'
        ? 'Wrap stateful Map/Set fixtures in Proxy causal-write observers when test assertions fail with delayed observability (nu >= 2).'
        : decision === 'retire'
          ? 'Do not attach causal-write trace slices on this route; keep test failure payloads minimal.'
          : 'Replicate on multi-file stateful pipelines with deeper reference graphs.',
    };
  }

  const finalResult = {
    ...card,
    byModel,
    finding: 'Zero-LLM ES6 Proxy backward causal-write observers test whether augmenting step-t* public innovation residuals with upstream entity write histories overcomes observability-delay anchoring (nu >= 6).',
    next: 'Evaluate selective Proxy causal-write instrumentation inside Modulator test-runner wrappers when public invariant failures occur >=5 steps into integration scenarios.',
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
