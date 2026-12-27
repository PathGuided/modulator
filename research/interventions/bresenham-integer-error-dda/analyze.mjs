import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { assessModels } from '../../trials/decisions.mjs';
import { score } from '../../trials/paired.mjs';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { TASK_BY_ID, TASK_IDS } from './tasks.mjs';

export const ROUTES = {
  'tencent/hy4.1-flash': ['tencent/hy4.1-flash', 'tencent/fp8', 'Tencent'],
  'deepseek/deepseek-v4.1-flash-1214': ['deepseek/deepseek-v4.1-flash-1214', 'pareto-inference/fp8', 'Pareto Inference'],
  'mistralai/mistral-5-nano': ['mistralai/mistral-5-nano', 'mistral/contributor', 'Mistral'],
};

export function readTrialJson(name, trialId = 'drift-free-integer-dda-and-grid-traversal') {
  return JSON.parse(readFileSync(new URL(`./trials/${trialId}/${name}.json`, import.meta.url), 'utf8'));
}

const pass = (r) => r.mark === 'P';
const count = (xs, fn) => xs.filter(fn).length;

function summarizeArm(rows) {
  const passes = count(rows, pass);
  const usd = sumUsd(rows);
  return {
    passes,
    basicExactOk: count(rows, (r) => r.basicExactOk),
    zeroDriftHorizonOk: count(rows, (r) => r.zeroDriftHorizonOk),
    boundaryPrecisionOk: count(rows, (r) => r.boundaryPrecisionOk),
    linearThroughputOk: count(rows, (r) => r.linearThroughputOk),
    functionalStepFails: count(rows, (r) => r.failureKind === 'functional_stepping_error'),
    floatDriftFails: count(rows, (r) => r.failureKind === 'float_cumulative_drift'),
    boundaryOrBigIntFails: count(rows, (r) => r.failureKind === 'corner_or_bigint_precision_error'),
    throughputFails: count(rows, (r) => r.failureKind === 'stepping_throughput_timeout'),
    cutoffs: count(rows, (r) => r.mark === 'C'),
    invalid: count(rows, (r) => r.mark === 'I'),
    usd,
    perPass: passes > 0 ? usd / passes : null,
  };
}

export function analyze(log, trialId = 'drift-free-integer-dda-and-grid-traversal') {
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
    const dir = summarizeArm(armRows('direct'));
    const adv = summarizeArm(armRows('drift-free-stepping-advice'));
    const bre = summarizeArm(armRows('bresenham-integer-accumulator-dda'));

    const dirByTask = new Map(armRows('direct').map((r) => [r.task, r]));
    const advByTask = new Map(armRows('drift-free-stepping-advice').map((r) => [r.task, r]));
    const advRows = armRows('drift-free-stepping-advice');
    const breRows = armRows('bresenham-integer-accumulator-dda');

    armSummaries[model] = {
      direct: dir,
      'drift-free-stepping-advice': {
        ...adv,
        gainsVsDirect: count(advRows, (r) => pass(r) && !pass(dirByTask.get(r.task))),
        validGainsVsDirect: count(advRows, (r) => pass(r) && dirByTask.get(r.task).mark === 'F'),
        lossesVsDirect: count(advRows, (r) => !pass(r) && pass(dirByTask.get(r.task))),
      },
      'bresenham-integer-accumulator-dda': {
        ...bre,
        gainsVsDirect: count(breRows, (r) => pass(r) && !pass(dirByTask.get(r.task))),
        validGainsVsDirect: count(breRows, (r) => pass(r) && dirByTask.get(r.task).mark === 'F'),
        lossesVsDirect: count(breRows, (r) => !pass(r) && pass(dirByTask.get(r.task))),
        gainsVsAdvice: count(breRows, (r) => pass(r) && !pass(advByTask.get(r.task))),
        validGainsVsAdvice: count(breRows, (r) => pass(r) && advByTask.get(r.task).mark === 'F'),
        lossesVsAdvice: count(breRows, (r) => !pass(r) && pass(advByTask.get(r.task))),
      },
    };
  }

  const placeholderByModel = Object.fromEntries(
    plan.models.map((m) => [m, { decision: 'hold', finding: 'pending', next: 'pending' }]),
  );
  const draft = { ...card, byModel: placeholderByModel, finding: 'pending', next: 'pending' };
  const comparisons = summarize(plan, draft);
  const assessments = assessModels(plan, draft, comparisons);

  let pooledDir = 0;
  let pooledAdv = 0;
  let pooledBre = 0;
  let pooledDirDrift = 0;
  let pooledAdvDrift = 0;
  let pooledBreDrift = 0;
  let pooledDirBnd = 0;
  let pooledAdvBnd = 0;
  let pooledBreBnd = 0;

  const byModel = {};
  for (const m of assessments) {
    const sums = armSummaries[m.model];
    const dir = sums.direct;
    const adv = sums['drift-free-stepping-advice'];
    const bre = sums['bresenham-integer-accumulator-dda'];

    pooledDir += dir.passes;
    pooledAdv += adv.passes;
    pooledBre += bre.passes;
    pooledDirDrift += dir.zeroDriftHorizonOk;
    pooledAdvDrift += adv.zeroDriftHorizonOk;
    pooledBreDrift += bre.zeroDriftHorizonOk;
    pooledDirBnd += dir.boundaryPrecisionOk;
    pooledAdvBnd += adv.boundaryPrecisionOk;
    pooledBreBnd += bre.boundaryPrecisionOk;

    let decision = 'hold';
    if (m.status === 'promising' && bre.passes >= adv.passes) {
      decision = 'advance';
    } else if (m.losses > m.validGains || bre.passes < Math.min(dir.passes, adv.passes)) {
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
        costPerPassRatioVsDirect:
          m.costPerPass !== null && m.controlCost !== null ? m.costPerPass / m.controlCost : null,
        reasons: m.reasons,
      },
      decision,
      finding: `Passes out of 10: ${dir.passes} (direct: basic ${dir.basicExactOk}, zeroDrift ${dir.zeroDriftHorizonOk}, boundary ${dir.boundaryPrecisionOk}, speed ${dir.linearThroughputOk}), ${adv.passes} (drift-free-stepping-advice: basic ${adv.basicExactOk}, zeroDrift ${adv.zeroDriftHorizonOk}, boundary ${adv.boundaryPrecisionOk}, speed ${adv.linearThroughputOk}), and ${bre.passes} (bresenham-integer-accumulator-dda: basic ${bre.basicExactOk}, zeroDrift ${bre.zeroDriftHorizonOk}, boundary ${bre.boundaryPrecisionOk}, speed ${bre.linearThroughputOk}; +${m.validGains} valid / -${m.losses} vs direct, +${bre.gainsVsAdvice}/-${bre.lossesVsAdvice} vs advice, cost/pass ratio ${ratioStr}).`,
      next:
        decision === 'advance'
          ? 'Advance Bresenham / Amanatides-Woo exact BigInt DDA prompting to discrete pacing, rasterization, and grid-traversal tasks on this route.'
          : decision === 'retire'
            ? 'Retire explicit Bresenham BigInt DDA prompting on this route due to regressions below control.'
            : 'Hold Bresenham BigInt DDA prompting on this route; evaluate multi-dimensional spatial index builders.',
    };
  }

  const decisionsSummary = plan.models.map((m) => `${m}: ${byModel[m].decision}`).join('; ');

  const result = {
    ...card,
    byModel,
    finding: `Pooled four-gate integer DDA passes across 30 cells/arm: ${pooledDir}/30 direct (zeroDrift ${pooledDirDrift}/30, boundary ${pooledDirBnd}/30), ${pooledAdv}/30 drift-free-stepping-advice (zeroDrift ${pooledAdvDrift}/30, boundary ${pooledAdvBnd}/30), and ${pooledBre}/30 bresenham-integer-accumulator-dda (zeroDrift ${pooledBreDrift}/30, boundary ${pooledBreBnd}/30). Route decisions: ${decisionsSummary}.`,
    next: 'Scope constant-ratio Bresenham BigInt DDA prompting strictly to rational pacing, linear grid traversal, and quadratic lattice stepping (excluding nonlinear projective u/z perspective mapping and transcendental spline arc-length evaluation).',
  };

  summarize(plan, result);
  return result;
}

if (import.meta.main) {
  const trialId = 'drift-free-integer-dda-and-grid-traversal';
  const result = analyze(readTrialJson('observations', trialId), trialId);
  if (process.argv.includes('--write')) {
    const outPath = new URL(`./trials/${trialId}/result.json`, import.meta.url);
    writeFileSync(outPath, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
    console.log(`Wrote ${outPath.pathname}`);
  } else {
    assert.deepEqual(result, readTrialJson('result', trialId));
  }
  for (const [model, row] of Object.entries(result.byModel)) {
    console.log(model, row.decision, row.finding);
  }
}
