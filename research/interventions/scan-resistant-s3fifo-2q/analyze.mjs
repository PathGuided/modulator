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

export function readTrialJson(name, trialId = 'scan-and-shift-resistant-cache-eviction') {
  return JSON.parse(readFileSync(new URL(`./trials/${trialId}/${name}.json`, import.meta.url), 'utf8'));
}

const pass = (r) => r.mark === 'P';
const count = (xs, fn) => xs.filter(fn).length;

function summarizeArm(rows) {
  const passes = count(rows, pass);
  const usd = sumUsd(rows);
  return {
    passes,
    functionalAndCapOk: count(rows, (r) => r.functionalAndCapOk),
    scanResistanceOk: count(rows, (r) => r.scanResistanceOk),
    phaseShiftOk: count(rows, (r) => r.phaseShiftOk),
    linearSpeedOk: count(rows, (r) => r.linearSpeedOk),
    functionalOrCapFails: count(rows, (r) => r.failureKind === 'functional_or_capacity_violation'),
    scanThrashingFails: count(rows, (r) => r.failureKind === 'sequential_scan_thrashing'),
    phaseShiftLfuFails: count(rows, (r) => r.failureKind === 'phase_shift_lfu_pollution'),
    superlinearSpeedFails: count(rows, (r) => r.failureKind === 'superlinear_eviction_timeout'),
    cutoffs: count(rows, (r) => r.mark === 'C'),
    invalid: count(rows, (r) => r.mark === 'I'),
    usd,
    perPass: passes > 0 ? usd / passes : null,
  };
}

export function analyze(log, trialId = 'scan-and-shift-resistant-cache-eviction') {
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
    const adv = summarizeArm(armRows('scan-shift-cache-advice'));
    const s3f = summarizeArm(armRows('yang-s3fifo-probation-ghost'));

    const dirByTask = new Map(armRows('direct').map((r) => [r.task, r]));
    const advByTask = new Map(armRows('scan-shift-cache-advice').map((r) => [r.task, r]));
    const advRows = armRows('scan-shift-cache-advice');
    const s3fRows = armRows('yang-s3fifo-probation-ghost');

    armSummaries[model] = {
      direct: dir,
      'scan-shift-cache-advice': {
        ...adv,
        gainsVsDirect: count(advRows, (r) => pass(r) && !pass(dirByTask.get(r.task))),
        validGainsVsDirect: count(advRows, (r) => pass(r) && dirByTask.get(r.task).mark === 'F'),
        lossesVsDirect: count(advRows, (r) => !pass(r) && pass(dirByTask.get(r.task))),
      },
      'yang-s3fifo-probation-ghost': {
        ...s3f,
        gainsVsDirect: count(s3fRows, (r) => pass(r) && !pass(dirByTask.get(r.task))),
        validGainsVsDirect: count(s3fRows, (r) => pass(r) && dirByTask.get(r.task).mark === 'F'),
        lossesVsDirect: count(s3fRows, (r) => !pass(r) && pass(dirByTask.get(r.task))),
        gainsVsAdvice: count(s3fRows, (r) => pass(r) && !pass(advByTask.get(r.task))),
        validGainsVsAdvice: count(s3fRows, (r) => pass(r) && advByTask.get(r.task).mark === 'F'),
        lossesVsAdvice: count(s3fRows, (r) => !pass(r) && pass(advByTask.get(r.task))),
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
  let pooledS3f = 0;
  let pooledDirScan = 0;
  let pooledAdvScan = 0;
  let pooledS3fScan = 0;
  let pooledDirShift = 0;
  let pooledAdvShift = 0;
  let pooledS3fShift = 0;

  const byModel = {};
  for (const m of assessments) {
    const sums = armSummaries[m.model];
    const dir = sums.direct;
    const adv = sums['scan-shift-cache-advice'];
    const s3f = sums['yang-s3fifo-probation-ghost'];

    pooledDir += dir.passes;
    pooledAdv += adv.passes;
    pooledS3f += s3f.passes;
    pooledDirScan += dir.scanResistanceOk;
    pooledAdvScan += adv.scanResistanceOk;
    pooledS3fScan += s3f.scanResistanceOk;
    pooledDirShift += dir.phaseShiftOk;
    pooledAdvShift += adv.phaseShiftOk;
    pooledS3fShift += s3f.phaseShiftOk;

    let decision = 'hold';
    if (m.status === 'promising' && s3f.passes >= adv.passes) {
      decision = 'advance';
    } else if (m.losses > m.validGains || s3f.passes < Math.min(dir.passes, adv.passes)) {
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
      finding: `Passes out of 10: ${dir.passes} (direct: func/cap ${dir.functionalAndCapOk}, scan ${dir.scanResistanceOk}, shift ${dir.phaseShiftOk}, speed ${dir.linearSpeedOk}), ${adv.passes} (scan-shift-cache-advice: func/cap ${adv.functionalAndCapOk}, scan ${adv.scanResistanceOk}, shift ${adv.phaseShiftOk}, speed ${adv.linearSpeedOk}), and ${s3f.passes} (yang-s3fifo-probation-ghost: func/cap ${s3f.functionalAndCapOk}, scan ${s3f.scanResistanceOk}, shift ${s3f.phaseShiftOk}, speed ${s3f.linearSpeedOk}; +${m.validGains} valid / -${m.losses} vs direct, +${s3f.gainsVsAdvice}/-${s3f.lossesVsAdvice} vs advice, cost/pass ratio ${ratioStr}).`,
      next:
        decision === 'advance'
          ? 'Advance Yang et al. S3-FIFO three-queue cache prompting to bounded-capacity storage and service caches on this route.'
          : decision === 'retire'
            ? 'Retire explicit S3-FIFO cache prompting on this route due to regressions below control.'
            : 'Hold Yang et al. S3-FIFO cache prompting on this route; evaluate variable-byte-cost S3-FIFO extensions.',
    };
  }

  const decisionsSummary = plan.models.map((m) => `${m}: ${byModel[m].decision}`).join('; ');

  const result = {
    ...card,
    byModel,
    finding: `Pooled four-gate bounded-cache passes across 30 cells/arm: ${pooledDir}/30 direct (scan ${pooledDirScan}/30, shift ${pooledDirShift}/30), ${pooledAdv}/30 scan-shift-cache-advice (scan ${pooledAdvScan}/30, shift ${pooledAdvShift}/30), and ${pooledS3f}/30 yang-s3fifo-probation-ghost (scan ${pooledS3fScan}/30, shift ${pooledS3fShift}/30). Route decisions: ${decisionsSummary}.`,
    next: 'Scope S3-FIFO probationary + key-only ghost eviction to skewed + scan/phase-shift workloads (excluding uniform cyclic loops of period C + 1 where MRU dominates FIFO/LRU families).',
  };

  summarize(plan, result);
  return result;
}

if (import.meta.main) {
  const trialId = 'scan-and-shift-resistant-cache-eviction';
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
