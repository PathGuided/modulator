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

export function readTrialJson(name, trialId = 'skew-symmetric-residual-and-mincut-duality') {
  return JSON.parse(readFileSync(new URL(`./trials/${trialId}/${name}.json`, import.meta.url), 'utf8'));
}

const pass = (r) => r.mark === 'P';
const count = (xs, fn) => xs.filter(fn).length;

function summarizeArm(rows) {
  const passes = count(rows, pass);
  const usd = sumUsd(rows);
  return {
    passes,
    basicFlowOk: count(rows, (r) => r.basicFlowOk),
    residualZBridgeOk: count(rows, (r) => r.residualZBridgeOk),
    dualityCertificateOk: count(rows, (r) => r.dualityCertificateOk),
    scaleSpeedOk: count(rows, (r) => r.scaleSpeedOk),
    flowOrSchemaFails: count(rows, (r) => r.failureKind === 'flow_or_schema_error'),
    missingReverseResidualFails: count(rows, (r) => r.failureKind === 'greedy_missing_reverse_residual'),
    dualityViolationFails: count(rows, (r) => r.failureKind === 'mincut_or_lowerbound_duality_violation'),
    superlinearSpeedFails: count(rows, (r) => r.failureKind === 'superlinear_dfs_timeout'),
    cutoffs: count(rows, (r) => r.mark === 'C'),
    invalid: count(rows, (r) => r.mark === 'I'),
    usd,
    perPass: passes > 0 ? usd / passes : null,
  };
}

export function analyze(log, trialId = 'skew-symmetric-residual-and-mincut-duality') {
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
    const adv = summarizeArm(armRows('flow-conservation-mincut-advice'));
    const din = summarizeArm(armRows('dinic-xor-residual-mincut'));

    const dirByTask = new Map(armRows('direct').map((r) => [r.task, r]));
    const advByTask = new Map(armRows('flow-conservation-mincut-advice').map((r) => [r.task, r]));
    const advRows = armRows('flow-conservation-mincut-advice');
    const dinRows = armRows('dinic-xor-residual-mincut');

    armSummaries[model] = {
      direct: dir,
      'flow-conservation-mincut-advice': {
        ...adv,
        gainsVsDirect: count(advRows, (r) => pass(r) && !pass(dirByTask.get(r.task))),
        validGainsVsDirect: count(advRows, (r) => pass(r) && dirByTask.get(r.task).mark === 'F'),
        lossesVsDirect: count(advRows, (r) => !pass(r) && pass(dirByTask.get(r.task))),
      },
      'dinic-xor-residual-mincut': {
        ...din,
        gainsVsDirect: count(dinRows, (r) => pass(r) && !pass(dirByTask.get(r.task))),
        validGainsVsDirect: count(dinRows, (r) => pass(r) && dirByTask.get(r.task).mark === 'F'),
        lossesVsDirect: count(dinRows, (r) => !pass(r) && pass(dirByTask.get(r.task))),
        gainsVsAdvice: count(dinRows, (r) => pass(r) && !pass(advByTask.get(r.task))),
        validGainsVsAdvice: count(dinRows, (r) => pass(r) && advByTask.get(r.task).mark === 'F'),
        lossesVsAdvice: count(dinRows, (r) => !pass(r) && pass(advByTask.get(r.task))),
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
  let pooledDin = 0;
  let pooledDirZ = 0;
  let pooledAdvZ = 0;
  let pooledDinZ = 0;
  let pooledDirD = 0;
  let pooledAdvD = 0;
  let pooledDinD = 0;

  const byModel = {};
  for (const m of assessments) {
    const sums = armSummaries[m.model];
    const dir = sums.direct;
    const adv = sums['flow-conservation-mincut-advice'];
    const din = sums['dinic-xor-residual-mincut'];

    pooledDir += dir.passes;
    pooledAdv += adv.passes;
    pooledDin += din.passes;
    pooledDirZ += dir.residualZBridgeOk;
    pooledAdvZ += adv.residualZBridgeOk;
    pooledDinZ += din.residualZBridgeOk;
    pooledDirD += dir.dualityCertificateOk;
    pooledAdvD += adv.dualityCertificateOk;
    pooledDinD += din.dualityCertificateOk;

    let decision = 'hold';
    if (m.status === 'promising' && din.passes >= adv.passes) {
      decision = 'advance';
    } else if (m.losses > m.validGains || din.passes < Math.min(dir.passes, adv.passes)) {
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
      finding: `Passes out of 10: ${dir.passes} (direct: basic ${dir.basicFlowOk}, zBridge ${dir.residualZBridgeOk}, duality ${dir.dualityCertificateOk}, scale ${dir.scaleSpeedOk}), ${adv.passes} (flow-conservation-mincut-advice: basic ${adv.basicFlowOk}, zBridge ${adv.residualZBridgeOk}, duality ${adv.dualityCertificateOk}, scale ${adv.scaleSpeedOk}), and ${din.passes} (dinic-xor-residual-mincut: basic ${din.basicFlowOk}, zBridge ${din.residualZBridgeOk}, duality ${din.dualityCertificateOk}, scale ${din.scaleSpeedOk}; +${m.validGains} valid / -${m.losses} vs direct, +${din.gainsVsAdvice}/-${din.lossesVsAdvice} vs advice, cost/pass ratio ${ratioStr}).`,
      next:
        decision === 'advance'
          ? 'Advance Dinic paired id ^ 1 residual and min-cut duality prompting to constrained circulation and resource-allocation tasks on this route.'
          : decision === 'retire'
            ? 'Retire explicit Dinic residual and duality prompting on this route due to regressions below control.'
            : 'Hold Dinic paired residual and duality prompting on this route; evaluate parametric and min-cost flow extensions.',
    };
  }

  const decisionsSummary = plan.models.map((m) => `${m}: ${byModel[m].decision}`).join('; ');

  const result = {
    ...card,
    byModel,
    finding: `Pooled four-gate network-flow and duality passes across 30 cells/arm: ${pooledDir}/30 direct (zBridge ${pooledDirZ}/30, duality ${pooledDirD}/30), ${pooledAdv}/30 flow-conservation-mincut-advice (zBridge ${pooledAdvZ}/30, duality ${pooledAdvD}/30), and ${pooledDin}/30 dinic-xor-residual-mincut (zBridge ${pooledDinZ}/30, duality ${pooledDinD}/30). Route decisions: ${decisionsSummary}.`,
    next: 'Scope unweighted Dinic level-graph blocking flow strictly to max-flow, min-cut, closure, and [lo, hi] feasible circulation tasks (excluding Minimum-Cost Maximum Flow with edge unit prices, which requires Johnson potentials + successive shortest augmenting paths).',
  };

  summarize(plan, result);
  return result;
}

if (import.meta.main) {
  const trialId = 'skew-symmetric-residual-and-mincut-duality';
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
