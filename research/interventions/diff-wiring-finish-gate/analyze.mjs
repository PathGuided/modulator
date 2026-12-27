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

export const TRIAL_ID = 'multifile-unwired-export-and-swallowed-catch-gate';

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
    heldEpisodes: count(rows, (r) => r.finishHoldCount > 0),
    unwiredFails: count(rows, (r) => r.failureKind === 'unwired_module_or_export'),
    callerMismatchFails: count(rows, (r) => r.failureKind === 'cross_file_caller_mismatch'),
    swallowedCatchFails: count(rows, (r) => r.failureKind === 'swallowed_exception_catch'),
    turnExhaustedFails: count(rows, (r) => r.failureKind === 'turn_budget_exhausted_without_finish'),
    otherIntegrationFails: count(rows, (r) => r.failureKind === 'integration_assertion_failed'),
    cutoffs: count(rows, (r) => r.mark === 'C'),
    invalid: count(rows, (r) => r.mark === 'I'),
    meanTurns: Number(mean(rows, (r) => r.turns).toFixed(2)),
    meanHolds: Number(mean(rows, (r) => r.finishHoldCount).toFixed(2)),
    meanRemainingStaticFindings: Number(mean(rows, (r) => r.remainingStaticFindings).toFixed(2)),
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
    const stock = summarizeArm(armRows('stock-finish-attempt'));
    const prose = summarizeArm(armRows('prose-prefinish-wiring-checklist'));
    const gate = summarizeArm(armRows('deterministic-diff-wiring-gate'));

    const stockByTask = new Map(armRows('stock-finish-attempt').map((r) => [r.task, r]));
    const proseByTask = new Map(armRows('prose-prefinish-wiring-checklist').map((r) => [r.task, r]));
    const proseRows = armRows('prose-prefinish-wiring-checklist');
    const gateRows = armRows('deterministic-diff-wiring-gate');

    armSummaries[model] = {
      'stock-finish-attempt': stock,
      'prose-prefinish-wiring-checklist': {
        ...prose,
        gainsVsStock: count(proseRows, (r) => pass(r) && !pass(stockByTask.get(r.task))),
        validGainsVsStock: count(proseRows, (r) => pass(r) && stockByTask.get(r.task).mark === 'F'),
        lossesVsStock: count(proseRows, (r) => !pass(r) && pass(stockByTask.get(r.task))),
      },
      'deterministic-diff-wiring-gate': {
        ...gate,
        gainsVsStock: count(gateRows, (r) => pass(r) && !pass(stockByTask.get(r.task))),
        validGainsVsStock: count(gateRows, (r) => pass(r) && stockByTask.get(r.task).mark === 'F'),
        lossesVsStock: count(gateRows, (r) => !pass(r) && pass(stockByTask.get(r.task))),
        gainsVsProse: count(gateRows, (r) => pass(r) && !pass(proseByTask.get(r.task))),
        validGainsVsProse: count(gateRows, (r) => pass(r) && proseByTask.get(r.task).mark === 'F'),
        lossesVsProse: count(gateRows, (r) => !pass(r) && pass(proseByTask.get(r.task))),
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
  let pooledGate = 0;

  const byModel = {};
  for (const m of assessments) {
    const sums = armSummaries[m.model];
    const stock = sums['stock-finish-attempt'];
    const prose = sums['prose-prefinish-wiring-checklist'];
    const gate = sums['deterministic-diff-wiring-gate'];

    pooledStock += stock.passes;
    pooledProse += prose.passes;
    pooledGate += gate.passes;

    let decision = 'hold';
    if (m.status === 'promising' && gate.passes >= prose.passes) {
      decision = 'advance';
    } else if (m.losses > m.validGains || gate.passes < Math.min(stock.passes, prose.passes)) {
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
      finding: `Passes out of 10: ${stock.passes} (stock-finish-attempt: meanTurns ${stock.meanTurns}, callerFails ${stock.callerMismatchFails}, unwiredFails ${stock.unwiredFails}), ${prose.passes} (prose-prefinish-wiring-checklist: held ${prose.heldEpisodes}/10, meanTurns ${prose.meanTurns}), and ${gate.passes} (deterministic-diff-wiring-gate: held ${gate.heldEpisodes}/10, meanTurns ${gate.meanTurns}; +${m.validGains} valid / -${m.losses} vs stock, +${gate.gainsVsProse}/-${gate.lossesVsProse} vs prose, ${deltaUsdStr}, ${deltaMsStr}).`,
      next:
        decision === 'advance'
          ? 'Advance $0-LLM deterministic diff-wiring, caller-arity, and swallowed-catch finish gate into src/detectors/universal-build.mjs on this route.'
          : decision === 'retire'
            ? 'Retire deterministic diff-wiring finish gate on this route due to regressions below control.'
            : 'Hold deterministic diff-wiring finish gate on this route; evaluate dynamic DI/glob plugin whitelist rules.',
    };
  }

  const decisionsSummary = plan.models.map((m) => `${m}: ${byModel[m].decision}`).join('; ');

  const result = {
    ...card,
    byModel,
    finding: `Pooled 13-file multi-turn build passes across 30 episodes/arm: ${pooledStock}/30 stock-finish-attempt, ${pooledProse}/30 prose-prefinish-wiring-checklist, and ${pooledGate}/30 deterministic-diff-wiring-gate. Route decisions: ${decisionsSummary}.`,
    next: 'Integrate $0-LLM static diff-wiring and caller-arity verification at `finish_status === \"attempt\"` in `src/detectors/universal-build.mjs` (suppressing unwired-module holds when package/framework glob auto-loaders match the target directory).',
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
