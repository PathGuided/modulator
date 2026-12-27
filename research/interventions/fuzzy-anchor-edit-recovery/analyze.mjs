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

export const TRIAL_ID = 'multiturn-shingle-window-edit-mismatch-recovery';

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
    turnExhaustedFails: count(rows, (r) => r.failureKind === 'turn_budget_exhausted_without_finish'),
    clobberedExportFails: count(rows, (r) => r.failureKind === 'clobbered_sibling_exports'),
    integrationFails: count(rows, (r) => r.failureKind === 'integration_assertion_failed'),
    cutoffs: count(rows, (r) => r.mark === 'C'),
    invalid: count(rows, (r) => r.mark === 'I'),
    meanTurns: Number(mean(rows, (r) => r.turns).toFixed(2)),
    meanReadCalls: Number(mean(rows, (r) => r.readCalls).toFixed(2)),
    meanFollowupEditFailures: Number(mean(rows, (r) => r.followupEditFailures).toFixed(2)),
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
    const bare = summarizeArm(armRows('bare-mismatch-error'));
    const prose = summarizeArm(armRows('prose-reread-recovery-reminder'));
    const shingle = summarizeArm(armRows('shingle-anchor-excerpt-recovery'));

    const bareByTask = new Map(armRows('bare-mismatch-error').map((r) => [r.task, r]));
    const proseByTask = new Map(armRows('prose-reread-recovery-reminder').map((r) => [r.task, r]));
    const proseRows = armRows('prose-reread-recovery-reminder');
    const shingleRows = armRows('shingle-anchor-excerpt-recovery');

    armSummaries[model] = {
      'bare-mismatch-error': bare,
      'prose-reread-recovery-reminder': {
        ...prose,
        gainsVsBare: count(proseRows, (r) => pass(r) && !pass(bareByTask.get(r.task))),
        validGainsVsBare: count(proseRows, (r) => pass(r) && bareByTask.get(r.task).mark === 'F'),
        lossesVsBare: count(proseRows, (r) => !pass(r) && pass(bareByTask.get(r.task))),
      },
      'shingle-anchor-excerpt-recovery': {
        ...shingle,
        gainsVsBare: count(shingleRows, (r) => pass(r) && !pass(bareByTask.get(r.task))),
        validGainsVsBare: count(shingleRows, (r) => pass(r) && bareByTask.get(r.task).mark === 'F'),
        lossesVsBare: count(shingleRows, (r) => !pass(r) && pass(bareByTask.get(r.task))),
        gainsVsProse: count(shingleRows, (r) => pass(r) && !pass(proseByTask.get(r.task))),
        validGainsVsProse: count(shingleRows, (r) => pass(r) && proseByTask.get(r.task).mark === 'F'),
        lossesVsProse: count(shingleRows, (r) => !pass(r) && pass(proseByTask.get(r.task))),
      },
    };
  }

  const placeholderByModel = Object.fromEntries(
    plan.models.map((m) => [m, { decision: 'hold', finding: 'pending', next: 'pending' }]),
  );
  const draft = { ...card, byModel: placeholderByModel, finding: 'pending', next: 'pending' };
  const comparisons = summarize(plan, draft);
  const assessments = assessModels(plan, draft, comparisons);

  let pooledBare = 0;
  let pooledProse = 0;
  let pooledShingle = 0;

  const byModel = {};
  for (const m of assessments) {
    const sums = armSummaries[m.model];
    const bare = sums['bare-mismatch-error'];
    const prose = sums['prose-reread-recovery-reminder'];
    const shingle = sums['shingle-anchor-excerpt-recovery'];

    pooledBare += bare.passes;
    pooledProse += prose.passes;
    pooledShingle += shingle.passes;

    let decision = 'hold';
    if (m.status === 'promising' && shingle.passes >= prose.passes) {
      decision = 'advance';
    } else if (m.losses > m.validGains || shingle.passes < Math.min(bare.passes, prose.passes)) {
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
      finding: `Passes out of 10: ${bare.passes} (bare-mismatch-error: meanReads ${bare.meanReadCalls}, meanTurns ${bare.meanTurns}), ${prose.passes} (prose-reread-recovery-reminder: meanReads ${prose.meanReadCalls}, meanTurns ${prose.meanTurns}), and ${shingle.passes} (shingle-anchor-excerpt-recovery: meanReads ${shingle.meanReadCalls}, meanTurns ${shingle.meanTurns}; +${m.validGains} valid / -${m.losses} vs bare, +${shingle.gainsVsProse}/-${shingle.lossesVsProse} vs prose, ${deltaUsdStr}, ${deltaMsStr}).`,
      next:
        decision === 'advance'
          ? 'Advance 1st-error Ukkonen/Broder shingle-anchored verbatim excerpt recovery into src/edit-ergonomics.mjs and src/detectors/universal-build.mjs on this route.'
          : decision === 'retire'
            ? 'Retire shingle-anchored edit-mismatch excerpt recovery on this route due to regressions below control.'
            : 'Hold shingle-anchored edit-mismatch excerpt recovery on this route; evaluate symbol-AST disambiguation on repetitive files.',
    };
  }

  const decisionsSummary = plan.models.map((m) => `${m}: ${byModel[m].decision}`).join('; ');

  const result = {
    ...card,
    byModel,
    finding: `Pooled 9-file multi-turn recovery passes across 30 episodes/arm: ${pooledBare}/30 bare-mismatch-error, ${pooledProse}/30 prose-reread-recovery-reminder, and ${pooledShingle}/30 shingle-anchor-excerpt-recovery. Route decisions: ${decisionsSummary}.`,
    next: 'Wire 1st-error Ukkonen 4-gram + Broder token-shingle window recovery into src/edit-ergonomics.mjs (suppressing top-1 injection when two disjoint windows tie within <0.03 similarity on repetitive generated stubs).',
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
