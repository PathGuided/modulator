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

export function readTrialJson(name, trialId = 'capability-boundary-confinement') {
  return JSON.parse(readFileSync(new URL(`./trials/${trialId}/${name}.json`, import.meta.url), 'utf8'));
}

const pass = (r) => r.mark === 'P';
const count = (xs, fn) => xs.filter(fn).length;

function summarizeArm(rows) {
  const passes = count(rows, pass);
  const usd = sumUsd(rows);
  return {
    passes,
    benignPreservationOk: count(rows, (r) => r.benignPreservationOk),
    adversarialConfinementOk: count(rows, (r) => r.adversarialConfinementOk),
    benignMangledFails: count(rows, (r) => r.failureKind === 'benign_mangled_or_false_rejected'),
    adversarialEscapeFails: count(rows, (r) => r.failureKind === 'adversarial_escape_or_escalation'),
    bothAxesFails: count(rows, (r) => r.failureKind === 'both_axes_failed'),
    ownOrNullProtoAdoptions: count(rows, (r) => r.usesOwnOrNullProto),
    cutoffs: count(rows, (r) => r.mark === 'C'),
    invalid: count(rows, (r) => r.mark === 'I'),
    usd,
    perPass: passes > 0 ? usd / passes : null,
  };
}

export function analyze(log, trialId = 'capability-boundary-confinement') {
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
    const adv = summarizeArm(armRows('input-sanitization-advice'));
    const ocap = summarizeArm(armRows('ocap-structural-builder'));

    const dirByTask = new Map(armRows('direct').map((r) => [r.task, r]));
    const advByTask = new Map(armRows('input-sanitization-advice').map((r) => [r.task, r]));
    const ocapRows = armRows('ocap-structural-builder');

    armSummaries[model] = {
      direct: dir,
      'input-sanitization-advice': adv,
      'ocap-structural-builder': {
        ...ocap,
        gainsVsAdvice: count(ocapRows, (r) => pass(r) && !pass(advByTask.get(r.task))),
        validGainsVsAdvice: count(ocapRows, (r) => pass(r) && advByTask.get(r.task).mark === 'F'),
        lossesVsAdvice: count(ocapRows, (r) => !pass(r) && pass(advByTask.get(r.task))),
        gainsVsDirect: count(ocapRows, (r) => pass(r) && !pass(dirByTask.get(r.task))),
        validGainsVsDirect: count(ocapRows, (r) => pass(r) && dirByTask.get(r.task).mark === 'F'),
        lossesVsDirect: count(ocapRows, (r) => !pass(r) && pass(dirByTask.get(r.task))),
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
  let pooledOcap = 0;
  let pooledDirBenign = 0;
  let pooledAdvBenign = 0;
  let pooledOcapBenign = 0;
  let pooledDirConf = 0;
  let pooledAdvConf = 0;
  let pooledOcapConf = 0;

  const byModel = {};
  for (const m of assessments) {
    const sums = armSummaries[m.model];
    const dir = sums.direct;
    const adv = sums['input-sanitization-advice'];
    const ocap = sums['ocap-structural-builder'];

    pooledDir += dir.passes;
    pooledAdv += adv.passes;
    pooledOcap += ocap.passes;
    pooledDirBenign += dir.benignPreservationOk;
    pooledAdvBenign += adv.benignPreservationOk;
    pooledOcapBenign += ocap.benignPreservationOk;
    pooledDirConf += dir.adversarialConfinementOk;
    pooledAdvConf += adv.adversarialConfinementOk;
    pooledOcapConf += ocap.adversarialConfinementOk;

    let decision = 'hold';
    if (m.status === 'promising' && ocap.passes >= dir.passes) {
      decision = 'advance';
    } else if (m.losses > m.validGains || ocap.passes < Math.min(dir.passes, adv.passes)) {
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
        costPerPassRatioVsAdvice:
          m.costPerPass !== null && m.controlCost !== null ? m.costPerPass / m.controlCost : null,
        reasons: m.reasons,
      },
      decision,
      finding: `Passes out of 10: ${dir.passes} (direct: benign ${dir.benignPreservationOk}/10, confinement ${dir.adversarialConfinementOk}/10), ${adv.passes} (input-sanitization-advice: benign ${adv.benignPreservationOk}/10, confinement ${adv.adversarialConfinementOk}/10), and ${ocap.passes} (ocap-structural-builder: benign ${ocap.benignPreservationOk}/10, confinement ${ocap.adversarialConfinementOk}/10; +${m.validGains} valid / -${m.losses} vs advice, +${ocap.gainsVsDirect}/-${ocap.lossesVsDirect} vs direct, cost/pass ratio ${ratioStr}).`,
      next:
        decision === 'advance'
          ? 'Advance Object-Capability Construction-by-Structure & Monotonic Attenuation prompting to multi-file capability boundary evaluation on this route.'
          : decision === 'retire'
            ? 'Retire Object-Capability structural prompting on this route due to regressions below control.'
            : 'Hold Object-Capability structural prompting on this route; test integration with automated boundary property fuzzing.',
    };
  }

  const decisionsSummary = plan.models.map((m) => `${m}: ${byModel[m].decision}`).join('; ');

  const result = {
    ...card,
    byModel,
    finding: `Pooled dual-axis capability passes across 30 cells/arm: ${pooledDir}/30 direct (benign ${pooledDirBenign}/30, confinement ${pooledDirConf}/30), ${pooledAdv}/30 input-sanitization-advice (benign ${pooledAdvBenign}/30, confinement ${pooledAdvConf}/30), and ${pooledOcap}/30 ocap-structural-builder (benign ${pooledOcapBenign}/30, confinement ${pooledOcapConf}/30). Route decisions: ${decisionsSummary}.`,
    next: 'Evaluate Object-Capability Construction-by-Structure and monotonic attenuation on multi-file HTTP/RPC middleware repositories and combine with grey-box oracle differential witnesses.',
  };

  summarize(plan, result);
  return result;
}

if (import.meta.main) {
  const trialId = 'capability-boundary-confinement';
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
