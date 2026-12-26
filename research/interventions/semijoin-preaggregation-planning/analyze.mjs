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

export function readTrialJson(name, trialId = 'fanout-safe-linear-relational-joins') {
  return JSON.parse(readFileSync(new URL(`./trials/${trialId}/${name}.json`, import.meta.url), 'utf8'));
}

const pass = (r) => r.mark === 'P';
const count = (xs, fn) => xs.filter(fn).length;

function summarizeArm(rows) {
  const passes = count(rows, pass);
  const usd = sumUsd(rows);
  return {
    passes,
    fanOutExactnessOk: count(rows, (r) => r.fanOutExactnessOk),
    linearScaleOk: count(rows, (r) => r.linearScaleOk),
    relationalFanOutFails: count(rows, (r) => r.failureKind === 'relational_fanout_or_semijoin_error'),
    quadraticTimeoutFails: count(rows, (r) => r.failureKind === 'quadratic_scale_timeout'),
    nestedScanHeuristicCount: count(rows, (r) => r.usesNestedArrayScanHeuristic),
    cutoffs: count(rows, (r) => r.mark === 'C'),
    invalid: count(rows, (r) => r.mark === 'I'),
    usd,
    perPass: passes > 0 ? usd / passes : null,
  };
}

export function analyze(log, trialId = 'fanout-safe-linear-relational-joins') {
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
    const adv = summarizeArm(armRows('query-correctness-scale-advice'));
    const sj = summarizeArm(armRows('eager-preagg-hash-semijoin'));

    const dirByTask = new Map(armRows('direct').map((r) => [r.task, r]));
    const advByTask = new Map(armRows('query-correctness-scale-advice').map((r) => [r.task, r]));
    const advRows = armRows('query-correctness-scale-advice');
    const sjRows = armRows('eager-preagg-hash-semijoin');

    armSummaries[model] = {
      direct: dir,
      'query-correctness-scale-advice': {
        ...adv,
        gainsVsDirect: count(advRows, (r) => pass(r) && !pass(dirByTask.get(r.task))),
        validGainsVsDirect: count(advRows, (r) => pass(r) && dirByTask.get(r.task).mark === 'F'),
        lossesVsDirect: count(advRows, (r) => !pass(r) && pass(dirByTask.get(r.task))),
      },
      'eager-preagg-hash-semijoin': {
        ...sj,
        gainsVsDirect: count(sjRows, (r) => pass(r) && !pass(dirByTask.get(r.task))),
        validGainsVsDirect: count(sjRows, (r) => pass(r) && dirByTask.get(r.task).mark === 'F'),
        lossesVsDirect: count(sjRows, (r) => !pass(r) && pass(dirByTask.get(r.task))),
        gainsVsAdvice: count(sjRows, (r) => pass(r) && !pass(advByTask.get(r.task))),
        validGainsVsAdvice: count(sjRows, (r) => pass(r) && advByTask.get(r.task).mark === 'F'),
        lossesVsAdvice: count(sjRows, (r) => !pass(r) && pass(advByTask.get(r.task))),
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
  let pooledSj = 0;
  let pooledDirExact = 0;
  let pooledAdvExact = 0;
  let pooledSjExact = 0;
  let pooledDirScale = 0;
  let pooledAdvScale = 0;
  let pooledSjScale = 0;

  const byModel = {};
  for (const m of assessments) {
    const sums = armSummaries[m.model];
    const dir = sums.direct;
    const adv = sums['query-correctness-scale-advice'];
    const sj = sums['eager-preagg-hash-semijoin'];

    pooledDir += dir.passes;
    pooledAdv += adv.passes;
    pooledSj += sj.passes;
    pooledDirExact += dir.fanOutExactnessOk;
    pooledAdvExact += adv.fanOutExactnessOk;
    pooledSjExact += sj.fanOutExactnessOk;
    pooledDirScale += dir.linearScaleOk;
    pooledAdvScale += adv.linearScaleOk;
    pooledSjScale += sj.linearScaleOk;

    let decision = 'hold';
    if (m.status === 'promising' && sj.passes >= adv.passes) {
      decision = 'advance';
    } else if (m.losses > m.validGains || sj.passes < Math.min(dir.passes, adv.passes)) {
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
      finding: `Passes out of 10: ${dir.passes} (direct: exact ${dir.fanOutExactnessOk}/10, scale ${dir.linearScaleOk}/10), ${adv.passes} (query-correctness-scale-advice: exact ${adv.fanOutExactnessOk}/10, scale ${adv.linearScaleOk}/10), and ${sj.passes} (eager-preagg-hash-semijoin: exact ${sj.fanOutExactnessOk}/10, scale ${sj.linearScaleOk}/10; +${m.validGains} valid / -${m.losses} vs direct, +${sj.gainsVsAdvice}/-${sj.lossesVsAdvice} vs advice, cost/pass ratio ${ratioStr}).`,
      next:
        decision === 'advance'
          ? 'Advance Bernstein-Chiu semijoin and Yan-Larson eager pre-aggregation prompting to multi-file analytics and reconciliation services on this route.'
          : decision === 'retire'
            ? 'Retire explicit semijoin pre-aggregation prompting on this route due to regressions below control.'
            : 'Hold Bernstein-Chiu semijoin and Yan-Larson eager pre-aggregation prompting on this route; evaluate SQL/ORM query-builder tasks.',
    };
  }

  const decisionsSummary = plan.models.map((m) => `${m}: ${byModel[m].decision}`).join('; ');

  const result = {
    ...card,
    byModel,
    finding: `Pooled dual-gate relational passes across 30 cells/arm: ${pooledDir}/30 direct (exact ${pooledDirExact}/30, scale ${pooledDirScale}/30), ${pooledAdv}/30 query-correctness-scale-advice (exact ${pooledAdvExact}/30, scale ${pooledAdvScale}/30), and ${pooledSj}/30 eager-preagg-hash-semijoin (exact ${pooledSjExact}/30, scale ${pooledSjScale}/30). Route decisions: ${decisionsSummary}.`,
    next: 'Gate eager pre-aggregation strictly on decomposable per-relation aggregates (excluding cross-child correlated predicates where independent pre-aggregation drops tuple-pair coupling) and evaluate SQL/ORM analytics repositories.',
  };

  summarize(plan, result);
  return result;
}

if (import.meta.main) {
  const trialId = 'fanout-safe-linear-relational-joins';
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
