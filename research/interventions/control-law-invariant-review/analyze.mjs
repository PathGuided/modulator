import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { assessModels } from '../../trials/decisions.mjs';
import { score } from '../../trials/paired.mjs';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { CASES, CASE_BY_ID, CASE_IDS } from './cases.mjs';

export const TRIAL_ID = 'trace-localization-pair';

export const ROUTES = {
  'tencent/hy4.1-flash': ['tencent/hy4.1-flash', 'tencent/fp8', 'Tencent'],
  'deepseek/deepseek-v4.1-flash-1214': ['deepseek/deepseek-v4.1-flash-1214', 'pareto-inference/fp8', 'Pareto Inference'],
  'mistralai/mistral-5-nano': ['mistralai/mistral-5-nano', 'mistral/contributor', 'Mistral'],
};

export const ARMS = ['direct-trace', 'spec-trace-checklist', 'control-law-invariant-review'];

export function readTrialJson(name, trialId = TRIAL_ID) {
  return JSON.parse(readFileSync(new URL(`./trials/${trialId}/${name}.json`, import.meta.url), 'utf8'));
}

const pass = (r) => r.mark === 'P';
const count = (xs, fn) => xs.filter(fn).length;

function summarizeArm(rows) {
  const cleanRows = rows.filter((r) => CASE_BY_ID.get(r.task).kind === 'clean');
  const bugRows = rows.filter((r) => CASE_BY_ID.get(r.task).kind === 'bug');
  const passes = count(rows, pass);
  const usd = sumUsd(rows);
  return {
    passes,
    cleanPasses: count(cleanRows, pass),
    cleanCount: cleanRows.length,
    bugPasses: count(bugRows, pass),
    bugCount: bugRows.length,
    cutoffs: count(rows, (r) => r.mark === 'C'),
    invalid: count(rows, (r) => r.mark === 'I'),
    failures: count(rows, (r) => r.mark === 'F'),
    falseAlarms: count(rows, (r) => r.failureKind === 'false_alarm'),
    missedBugs: count(rows, (r) => r.failureKind === 'missed_bug'),
    wrongIndex: count(rows, (r) => r.failureKind === 'wrong_index'),
    usd,
    perPass: passes > 0 ? usd / passes : null,
  };
}

function paired(rows, arm, baseArm) {
  const baseByTask = new Map(rows.filter((r) => r.arm === baseArm).map((r) => [r.task, r]));
  const armRows = rows.filter((r) => r.arm === arm);
  const gainRows = armRows.filter((r) => pass(r) && !pass(baseByTask.get(r.task)));
  const lossRows = armRows.filter((r) => !pass(r) && pass(baseByTask.get(r.task)));
  return {
    gains: gainRows.length,
    validGains: count(armRows, (r) => pass(r) && baseByTask.get(r.task).mark === 'F'),
    losses: lossRows.length,
    cleanGains: gainRows.filter((r) => CASE_BY_ID.get(r.task).kind === 'clean').length,
    bugGains: gainRows.filter((r) => CASE_BY_ID.get(r.task).kind === 'bug').length,
  };
}

export function analyze(log, trialId = TRIAL_ID) {
  const plan = readTrialJson('plan', trialId);
  assert.equal(log.planHash, digest(plan), 'observations.json planHash mismatch');
  assert.deepEqual(plan.tasks, CASE_IDS);

  const card = score(plan, log);
  const armSummaries = {};

  for (const model of plan.models) {
    const [, pin, provider] = ROUTES[model];
    const rows = log.outcomes.filter((r) => r.model === model);
    assert.equal(rows.length, plan.tasks.length * Object.keys(plan.arms).length * plan.repeats);

    for (const r of rows) {
      assert.ok(CASE_BY_ID.has(r.task), `Unknown case ${r.task}`);
      assert.ok(r.call && typeof r.call === 'object');
      assert.equal(r.call.model, model);
      assert.equal(r.call.pin, pin);
      assert.equal(r.call.provider, provider);
      assert.ok(r.call.usd > 0);
      assert.ok(Number.isInteger(r.call.input) && r.call.input > 0);
      assert.ok(Number.isInteger(r.call.output) && r.call.output >= 0);
      assert.ok(Math.abs(r.usd - r.call.usd) < 1e-12);
    }

    const armRows = (name) => rows.filter((r) => r.arm === name);
    const direct = summarizeArm(armRows('direct-trace'));
    const checklist = {
      ...summarizeArm(armRows('spec-trace-checklist')),
      ...paired(rows, 'spec-trace-checklist', 'direct-trace'),
    };
    const control = {
      ...summarizeArm(armRows('control-law-invariant-review')),
      ...paired(rows, 'control-law-invariant-review', 'spec-trace-checklist'),
      gainsVsDirect: paired(rows, 'control-law-invariant-review', 'direct-trace').gains,
      validGainsVsDirect: paired(rows, 'control-law-invariant-review', 'direct-trace').validGains,
      lossesVsDirect: paired(rows, 'control-law-invariant-review', 'direct-trace').losses,
    };

    armSummaries[model] = {
      'direct-trace': direct,
      'spec-trace-checklist': checklist,
      'control-law-invariant-review': control,
    };
  }

  const placeholderByModel = Object.fromEntries(
    plan.models.map((m) => [m, { decision: 'hold', finding: 'pending', next: 'pending' }]),
  );
  const draft = { ...card, byModel: placeholderByModel, finding: 'pending', next: 'pending' };
  const comparisons = summarize(plan, draft);
  const assessments = assessModels(plan, draft, comparisons);

  const byModel = {};
  for (const m of assessments) {
    const sums = armSummaries[m.model];
    const direct = sums['direct-trace'];
    const checklist = sums['spec-trace-checklist'];
    const control = sums['control-law-invariant-review'];

    let decision = 'hold';
    if (m.status === 'promising' && control.passes >= direct.passes) {
      decision = 'advance';
    } else if (m.losses > m.validGains || control.passes < Math.min(direct.passes, checklist.passes)) {
      decision = 'retire';
    }

    const ratioStr =
      m.costPerPass !== null && m.controlCost !== null
        ? `${(m.costPerPass / m.controlCost).toFixed(2)}x`
        : 'n/a';

    byModel[m.model] = {
      ...sums,
      assessment: {
        status: m.status,
        validGains: m.validGains,
        losses: m.losses,
        improvedTasks: m.improvedTasks,
        costPerPassRatioVsChecklist:
          m.costPerPass !== null && m.controlCost !== null ? m.costPerPass / m.controlCost : null,
        reasons: m.reasons,
      },
      decision,
      finding: `Passes out of 20: direct-trace ${direct.passes} (${direct.cleanPasses}/${direct.cleanCount} clean, ${direct.bugPasses}/${direct.bugCount} bug, ${direct.cutoffs} C, ${direct.invalid} I), spec-trace-checklist ${checklist.passes} (${checklist.cleanPasses}/${checklist.cleanCount} clean, ${checklist.bugPasses}/${checklist.bugCount} bug, ${checklist.cutoffs} C, ${checklist.invalid} I), control-law-invariant-review ${control.passes} (${control.cleanPasses}/${control.cleanCount} clean, ${control.bugPasses}/${control.bugCount} bug; +${control.validGains} valid / -${control.losses} vs checklist, +${control.gainsVsDirect}/-${control.lossesVsDirect} vs direct, cost/pass ratio ${ratioStr}).`,
      next:
        decision === 'advance'
          ? 'Carry the control-law invariant review block into a build-stage multi-file controller review replication across the lower-cost routes.'
          : decision === 'retire'
            ? 'Retire the control-law invariant review block on this route because it lost passes below the length-matched checklist or direct baseline.'
            : 'Hold the control-law invariant review block on this route; inspect per-case failure kinds before another prompted review replication.',
    };
  }

  const pooled = ARMS.map((arm) => {
    const rows = log.outcomes.filter((r) => r.arm === arm);
    return `${arm} ${count(rows, pass)}/${rows.length}`;
  });

  const result = {
    ...card,
    byModel,
    finding: `Pooled passes across models: ${pooled.join(', ')}. Scored against deterministic reference-vs-implementation truth over 20 review cases (10 clean, 10 single-mutation).`,
    next: 'Use the per-model verdicts to decide whether to carry the control-law invariant review block to a build-stage replication.',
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
