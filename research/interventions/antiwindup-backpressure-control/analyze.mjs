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

export function readTrialJson(name, trialId = 'closed-loop-stability-and-shedding') {
  return JSON.parse(readFileSync(new URL(`./trials/${trialId}/${name}.json`, import.meta.url), 'utf8'));
}

const pass = (r) => r.mark === 'P';
const count = (xs, fn) => xs.filter(fn).length;

function summarizeArm(rows) {
  const passes = count(rows, pass);
  const usd = sumUsd(rows);
  return {
    passes,
    steadyTrackingOk: count(rows, (r) => r.steadyTrackingOk),
    antiWindupOk: count(rows, (r) => r.antiWindupOk),
    schmittHysteresisOk: count(rows, (r) => r.schmittHysteresisOk),
    deadlineSheddingOk: count(rows, (r) => r.deadlineSheddingOk),
    steadyTrackingFails: count(rows, (r) => r.failureKind === 'steady_tracking_error'),
    integratorWindupFails: count(rows, (r) => r.failureKind === 'integrator_windup'),
    thresholdChatteringFails: count(rows, (r) => r.failureKind === 'threshold_chattering'),
    staleDeadlineFails: count(rows, (r) => r.failureKind === 'stale_deadline_admission'),
    cutoffs: count(rows, (r) => r.mark === 'C'),
    invalid: count(rows, (r) => r.mark === 'I'),
    usd,
    perPass: passes > 0 ? usd / passes : null,
  };
}

export function analyze(log, trialId = 'closed-loop-stability-and-shedding') {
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
    const adv = summarizeArm(armRows('resilience-prose-advice'));
    const ast = summarizeArm(armRows('astrom-antiwindup-hysteresis'));

    const dirByTask = new Map(armRows('direct').map((r) => [r.task, r]));
    const advByTask = new Map(armRows('resilience-prose-advice').map((r) => [r.task, r]));
    const advRows = armRows('resilience-prose-advice');
    const astRows = armRows('astrom-antiwindup-hysteresis');

    armSummaries[model] = {
      direct: dir,
      'resilience-prose-advice': {
        ...adv,
        gainsVsDirect: count(advRows, (r) => pass(r) && !pass(dirByTask.get(r.task))),
        validGainsVsDirect: count(advRows, (r) => pass(r) && dirByTask.get(r.task).mark === 'F'),
        lossesVsDirect: count(advRows, (r) => !pass(r) && pass(dirByTask.get(r.task))),
      },
      'astrom-antiwindup-hysteresis': {
        ...ast,
        gainsVsDirect: count(astRows, (r) => pass(r) && !pass(dirByTask.get(r.task))),
        validGainsVsDirect: count(astRows, (r) => pass(r) && dirByTask.get(r.task).mark === 'F'),
        lossesVsDirect: count(astRows, (r) => !pass(r) && pass(dirByTask.get(r.task))),
        gainsVsAdvice: count(astRows, (r) => pass(r) && !pass(advByTask.get(r.task))),
        validGainsVsAdvice: count(astRows, (r) => pass(r) && advByTask.get(r.task).mark === 'F'),
        lossesVsAdvice: count(astRows, (r) => !pass(r) && pass(advByTask.get(r.task))),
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
  let pooledAst = 0;
  let pooledDirW = 0;
  let pooledAdvW = 0;
  let pooledAstW = 0;
  let pooledDirH = 0;
  let pooledAdvH = 0;
  let pooledAstH = 0;
  let pooledDirD = 0;
  let pooledAdvD = 0;
  let pooledAstD = 0;

  const byModel = {};
  for (const m of assessments) {
    const sums = armSummaries[m.model];
    const dir = sums.direct;
    const adv = sums['resilience-prose-advice'];
    const ast = sums['astrom-antiwindup-hysteresis'];

    pooledDir += dir.passes;
    pooledAdv += adv.passes;
    pooledAst += ast.passes;
    pooledDirW += dir.antiWindupOk;
    pooledAdvW += adv.antiWindupOk;
    pooledAstW += ast.antiWindupOk;
    pooledDirH += dir.schmittHysteresisOk;
    pooledAdvH += adv.schmittHysteresisOk;
    pooledAstH += ast.schmittHysteresisOk;
    pooledDirD += dir.deadlineSheddingOk;
    pooledAdvD += adv.deadlineSheddingOk;
    pooledAstD += ast.deadlineSheddingOk;

    let decision = 'hold';
    if (m.status === 'promising' && ast.passes >= adv.passes) {
      decision = 'advance';
    } else if (m.losses > m.validGains || ast.passes < Math.min(dir.passes, adv.passes)) {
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
      finding: `Passes out of 10: ${dir.passes} (direct: steady ${dir.steadyTrackingOk}, windup ${dir.antiWindupOk}, schmitt ${dir.schmittHysteresisOk}, deadline ${dir.deadlineSheddingOk}), ${adv.passes} (resilience-prose-advice: steady ${adv.steadyTrackingOk}, windup ${adv.antiWindupOk}, schmitt ${adv.schmittHysteresisOk}, deadline ${adv.deadlineSheddingOk}), and ${ast.passes} (astrom-antiwindup-hysteresis: steady ${ast.steadyTrackingOk}, windup ${ast.antiWindupOk}, schmitt ${ast.schmittHysteresisOk}, deadline ${ast.deadlineSheddingOk}; +${m.validGains} valid / -${m.losses} vs direct, +${ast.gainsVsAdvice}/-${ast.lossesVsAdvice} vs advice, cost/pass ratio ${ratioStr}).`,
      next:
        decision === 'advance'
          ? 'Advance Åström-Schmitt-Little closed-loop control prompting to multi-service backpressure governors on this route.'
          : decision === 'retire'
            ? 'Retire explicit closed-loop control prompting on this route due to regressions below control.'
            : 'Hold Åström-Schmitt-Little closed-loop control prompting on this route; evaluate multi-node feedback cascades.',
    };
  }

  const decisionsSummary = plan.models.map((m) => `${m}: ${byModel[m].decision}`).join('; ');

  const result = {
    ...card,
    byModel,
    finding: `Pooled four-probe controller passes across 30 cells/arm: ${pooledDir}/30 direct (windup ${pooledDirW}/30, schmitt ${pooledDirH}/30, deadline ${pooledDirD}/30), ${pooledAdv}/30 resilience-prose-advice (windup ${pooledAdvW}/30, schmitt ${pooledAdvH}/30, deadline ${pooledAdvD}/30), and ${pooledAst}/30 astrom-antiwindup-hysteresis (windup ${pooledAstW}/30, schmitt ${pooledAstH}/30, deadline ${pooledAstD}/30). Route decisions: ${decisionsSummary}.`,
    next: 'Scope closed-loop deadline-shedding rules strictly to latency-SLO feedback services (excluding lossless WAL/ledger batch replay where deadline shedding drops committed records) and test multi-tier cascade controllers.',
  };

  summarize(plan, result);
  return result;
}

if (import.meta.main) {
  const trialId = 'closed-loop-stability-and-shedding';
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
