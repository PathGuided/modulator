import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assessModels } from '../../trials/decisions.mjs';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'trio-witness-v8-head-gate');

const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const obsDoc = JSON.parse(readFileSync(join(trialDir, 'observations.json'), 'utf8'));
if (obsDoc.planHash !== digest(plan)) throw new Error('planHash mismatch');

// Keep the trial marks intact. The discount control violates the rounding spec.
const discountTask = 'wvg-08-clean-untouched-sibling-currency';
const rows = obsDoc.observations;
const arms = Object.keys(plan.arms);
const scores = [];
const telemetry = new Map();

for (const model of plan.models) {
  for (const arm of arms) {
    let marks = '';
    const cellRows = [];
    for (let repeat = 1; repeat <= plan.repeats; repeat += 1) {
      for (const task of plan.tasks) {
        const r = rows.find((x) => x.model === model && x.arm === arm && x.repeat === repeat && x.task === task);
        if (!r) throw new Error(`Missing ${model}/${arm}/r${repeat}/${task}`);
        marks += r.mark;
        cellRows.push(r);
      }
    }
    const usd = Number(sumUsd(cellRows).toFixed(6));
    const elapsedMs = Math.round(cellRows.reduce((s, r) => s + (r.elapsedMs || 0), 0));
    scores.push({ model, arm, marks, usd, elapsedMs });

    const failRows = cellRows.filter((r) => r.expectedStatus === 'fail');
    const cleanRows = cellRows.filter((r) => r.expectedStatus === 'pass' && r.task !== discountTask);
    const discount = cellRows.filter((r) => r.task === discountTask);
    telemetry.set(`${model}::${arm}`, {
      passes: cellRows.filter((r) => r.mark === 'P').length,
      specificFailCaught: failRows.filter((r) => r.mark === 'P').length,
      cleanFalseAlarms: cleanRows.filter((r) => r.keptFlags > 0).length,
      discountFlags: discount.filter((r) => r.keptFlags > 0).length,
      newFeatureHits: failRows.filter((r) => r.category === 'fail_newfeat' && r.mark === 'P').length,
      rawFlags: cellRows.reduce((s, r) => s + (r.rawFlags || 0), 0),
      droppedFlags: cellRows.reduce((s, r) => s + (r.droppedFlags || 0), 0),
      usd,
      elapsedMs,
    });
  }
}

// Compare policies on the same recorded probes.
const allProbes = [];
for (const r of rows) {
  for (const a of r.gateAudits ?? []) {
    allProbes.push({ model: r.model, task: r.task, category: r.category, expectedStatus: r.expectedStatus, ...a });
  }
}
const cf = {
  totalProbes: allProbes.length,
  discountRaw: allProbes.filter((p) => p.task === discountTask).length,
  discountAfterV8: allProbes.filter((p) => p.task === discountTask && p.keepV8ReachOnly).length,
  discountAfterV8NaiveHead: allProbes.filter((p) => p.task === discountTask && p.keepV8PlusNaiveHead).length,
  discountAfterV8SmartHead: allProbes.filter((p) => p.task === discountTask && p.keepV8PlusSmartHead).length,
  failSpecificTpRaw: allProbes.filter((p) => p.expectedStatus === 'fail' && p.passesCleanBuild).length,
  failSpecificTpAfterV8: allProbes.filter((p) => p.expectedStatus === 'fail' && p.passesCleanBuild && p.keepV8ReachOnly).length,
  failSpecificTpAfterV8NaiveHead: allProbes.filter((p) => p.expectedStatus === 'fail' && p.passesCleanBuild && p.keepV8PlusNaiveHead).length,
  failSpecificTpAfterV8SmartHead: allProbes.filter((p) => p.expectedStatus === 'fail' && p.passesCleanBuild && p.keepV8PlusSmartHead).length,
};

const provisional = {
  planHash: digest(plan),
  date: obsDoc.date || new Date().toISOString().slice(0, 10),
  scores,
  byModel: Object.fromEntries(plan.models.map((m) => [m, { decision: 'hold', finding: 'p', next: 'p' }])),
  finding: 'p',
  next: 'p',
};
const comparisons = summarize(plan, provisional);
const assessments = assessModels(plan, provisional, comparisons);

const byModel = {};
for (const model of plan.models) {
  const a = assessments.find((x) => x.model === model);
  const sT = telemetry.get(`${model}::stock-witness`);
  const vT = telemetry.get(`${model}::v8-reach-only-witness`);
  const hT = telemetry.get(`${model}::v8-reach-plus-head-witness`);

  let decision = 'hold';
  if (a.status === 'promising' && hT.cleanFalseAlarms < sT.cleanFalseAlarms &&
      hT.newFeatureHits >= sT.newFeatureHits) {
    decision = 'advance';
  } else if (a.status === 'harmful' || hT.passes < sT.passes) {
    decision = 'retire';
  }

  byModel[model] = {
    decision,
    finding: `${model}: stock=${sT.passes}/12 (fail TP ${sT.specificFailCaught}/6, wvg-08 flags ${sT.discountFlags}, other control FP ${sT.cleanFalseAlarms}/5), v8-only=${vT.passes}/12 (fail TP ${vT.specificFailCaught}/6, wvg-08 flags ${vT.discountFlags}, other control FP ${vT.cleanFalseAlarms}/5, dropped ${vT.droppedFlags}), v8+smart-head=${hT.passes}/12 (fail TP ${hT.specificFailCaught}/6, wvg-08 flags ${hT.discountFlags}, other control FP ${hT.cleanFalseAlarms}/5, dropped ${hT.droppedFlags}).`,
    next: decision === 'advance'
      ? 'Strong candidate for future $0-LLM replay gating in witness.mjs.'
      : decision === 'retire'
        ? 'Do not apply differential HEAD gating for this model.'
        : 'Repeat with a corrected discount control before assessing specificity.',
  };
}

const pool = (arm) => {
  const list = plan.models.map((m) => telemetry.get(`${m}::${arm}`));
  return {
    passes: list.reduce((s, x) => s + x.passes, 0),
    failTp: list.reduce((s, x) => s + x.specificFailCaught, 0),
    discount: list.reduce((s, x) => s + x.discountFlags, 0),
    cleanFp: list.reduce((s, x) => s + x.cleanFalseAlarms, 0),
    dropped: list.reduce((s, x) => s + x.droppedFlags, 0),
  };
};
const pS = pool('stock-witness');
const pV = pool('v8-reach-only-witness');
const pH = pool('v8-reach-plus-head-witness');
const totalUsd = sumUsd(scores);

const result = {
  planHash: digest(plan),
  date: obsDoc.date || new Date().toISOString().slice(0, 10),
  scores,
  byModel,
  finding: `All ${cf.discountRaw} probes on nominal controls targeted a defective discount fixture, leaving false-positive reduction unproven. 108 witness episodes ($${totalUsd.toFixed(5)}): stock=${pS.passes}/36 (TP ${pS.failTp}/18, wvg-08 flags ${pS.discount}, other control FP ${pS.cleanFp}/15), v8-only=${pV.passes}/36 (TP ${pV.failTp}/18, wvg-08 flags ${pV.discount}, other control FP ${pV.cleanFp}/15, dropped ${pV.dropped}), v8+smart-head=${pH.passes}/36 (TP ${pH.failTp}/18, wvg-08 flags ${pH.discount}, other control FP ${pH.cleanFp}/15, dropped ${pH.dropped}). Counterfactual across all ${cf.totalProbes} emitted probes: wvg-08 flags ${cf.discountRaw} -> ${cf.discountAfterV8} (V8) -> ${cf.discountAfterV8SmartHead} (V8+smartHead) [naiveHead=${cf.discountAfterV8NaiveHead}]; specific TP ${cf.failSpecificTpRaw} -> ${cf.failSpecificTpAfterV8} (V8) -> ${cf.failSpecificTpAfterV8SmartHead} (V8+smartHead) [naiveHead=${cf.failSpecificTpAfterV8NaiveHead}].`,
  next: 'Correct the discount fixture and repeat before estimating any false-positive reduction.',
};

summarize(plan, result);
writeFileSync(join(trialDir, 'result.json'), JSON.stringify(result, null, 2) + '\n', 'utf8');
console.log(JSON.stringify({ result, counterfactual: cf }, null, 2));
