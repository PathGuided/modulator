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

export const TRIAL_ID = 'logarithmic-subbucket-quantiles-and-coordinated-omission';

export function readTrialJson(name, trialId = TRIAL_ID) {
  return JSON.parse(readFileSync(new URL(`./trials/${trialId}/${name}.json`, import.meta.url), 'utf8'));
}

const pass = (r) => r.mark === 'P';
const count = (xs, fn) => xs.filter(fn).length;

function summarizeArm(rows) {
  const passes = count(rows, pass);
  const usd = sumUsd(rows);
  return {
    passes,
    quantilesOk: count(rows, (r) => r.quantilesOk),
    coordOmissionOk: count(rows, (r) => r.coordOmissionOk),
    mergeSubtractMemOk: count(rows, (r) => r.mergeSubtractMemOk),
    speedOk: count(rows, (r) => r.speedOk),
    quantileAccuracyFails: count(rows, (r) => r.failureKind === 'quantile_accuracy_error'),
    coordOmissionFails: count(rows, (r) => r.failureKind === 'coordinated_omission_error'),
    memOrMergeSubtractFails: count(rows, (r) => r.failureKind === 'memory_or_merge_subtract_error'),
    throughputFails: count(rows, (r) => r.failureKind === 'throughput_timeout'),
    cutoffs: count(rows, (r) => r.mark === 'C'),
    invalid: count(rows, (r) => r.mark === 'I'),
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
    const adv = summarizeArm(armRows('streaming-quantile-telemetry-advice'));
    const hdr = summarizeArm(armRows('tene-hdr-binary-subbucket'));

    const dirByTask = new Map(armRows('direct').map((r) => [r.task, r]));
    const advByTask = new Map(armRows('streaming-quantile-telemetry-advice').map((r) => [r.task, r]));
    const advRows = armRows('streaming-quantile-telemetry-advice');
    const hdrRows = armRows('tene-hdr-binary-subbucket');

    armSummaries[model] = {
      direct: dir,
      'streaming-quantile-telemetry-advice': {
        ...adv,
        gainsVsDirect: count(advRows, (r) => pass(r) && !pass(dirByTask.get(r.task))),
        validGainsVsDirect: count(advRows, (r) => pass(r) && dirByTask.get(r.task).mark === 'F'),
        lossesVsDirect: count(advRows, (r) => !pass(r) && pass(dirByTask.get(r.task))),
      },
      'tene-hdr-binary-subbucket': {
        ...hdr,
        gainsVsDirect: count(hdrRows, (r) => pass(r) && !pass(dirByTask.get(r.task))),
        validGainsVsDirect: count(hdrRows, (r) => pass(r) && dirByTask.get(r.task).mark === 'F'),
        lossesVsDirect: count(hdrRows, (r) => !pass(r) && pass(dirByTask.get(r.task))),
        gainsVsAdvice: count(hdrRows, (r) => pass(r) && !pass(advByTask.get(r.task))),
        validGainsVsAdvice: count(hdrRows, (r) => pass(r) && advByTask.get(r.task).mark === 'F'),
        lossesVsAdvice: count(hdrRows, (r) => !pass(r) && pass(advByTask.get(r.task))),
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
  let pooledHdr = 0;
  let pooledDirQ = 0;
  let pooledAdvQ = 0;
  let pooledHdrQ = 0;
  let pooledDirM = 0;
  let pooledAdvM = 0;
  let pooledHdrM = 0;

  const byModel = {};
  for (const m of assessments) {
    const sums = armSummaries[m.model];
    const dir = sums.direct;
    const adv = sums['streaming-quantile-telemetry-advice'];
    const hdr = sums['tene-hdr-binary-subbucket'];

    pooledDir += dir.passes;
    pooledAdv += adv.passes;
    pooledHdr += hdr.passes;
    pooledDirQ += dir.quantilesOk;
    pooledAdvQ += adv.quantilesOk;
    pooledHdrQ += hdr.quantilesOk;
    pooledDirM += dir.mergeSubtractMemOk;
    pooledAdvM += adv.mergeSubtractMemOk;
    pooledHdrM += hdr.mergeSubtractMemOk;

    let decision = 'hold';
    if (m.status === 'promising' && hdr.passes >= adv.passes) {
      decision = 'advance';
    } else if (m.losses > m.validGains || hdr.passes < Math.min(dir.passes, adv.passes)) {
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
      finding: `Passes out of 10: ${dir.passes} (direct: quantiles ${dir.quantilesOk}, co ${dir.coordOmissionOk}, merge/mem ${dir.mergeSubtractMemOk}, speed ${dir.speedOk}), ${adv.passes} (streaming-quantile-telemetry-advice: quantiles ${adv.quantilesOk}, co ${adv.coordOmissionOk}, merge/mem ${adv.mergeSubtractMemOk}, speed ${adv.speedOk}), and ${hdr.passes} (tene-hdr-binary-subbucket: quantiles ${hdr.quantilesOk}, co ${hdr.coordOmissionOk}, merge/mem ${hdr.mergeSubtractMemOk}, speed ${hdr.speedOk}; +${m.validGains} valid / -${m.losses} vs direct, +${hdr.gainsVsAdvice}/-${hdr.lossesVsAdvice} vs advice, cost/pass ratio ${ratioStr}).`,
      next:
        decision === 'advance'
          ? 'Advance Gil Tene P = 8 HdrHistogram binary sub-bucket bijection prompting to bounded-memory streaming tail-latency telemetry tasks on this route.'
          : decision === 'retire'
            ? 'Retire explicit HdrHistogram binary sub-bucket prompting on this route due to regressions below control.'
            : 'Hold HdrHistogram binary sub-bucket prompting on this route; evaluate multi-metric telemetry collectors.',
    };
  }

  const decisionsSummary = plan.models.map((m) => `${m}: ${byModel[m].decision}`).join('; ');

  const result = {
    ...card,
    byModel,
    finding: `Pooled four-gate streaming percentile passes across 30 cells/arm: ${pooledDir}/30 direct (quantiles ${pooledDirQ}/30, merge/mem ${pooledDirM}/30), ${pooledAdv}/30 streaming-quantile-telemetry-advice (quantiles ${pooledAdvQ}/30, merge/mem ${pooledAdvM}/30), and ${pooledHdr}/30 tene-hdr-binary-subbucket (quantiles ${pooledHdrQ}/30, merge/mem ${pooledHdrM}/30). Route decisions: ${decisionsSummary}.`,
    next: 'Scope HdrHistogram binary sub-bucket prompting to non-negative high-dynamic-range order statistics, shard merges/subtractions, and Coordinated Omission latency streams (excluding categorical heavy-hitter frequency sketches or tiny <20-sample exact medians).',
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
