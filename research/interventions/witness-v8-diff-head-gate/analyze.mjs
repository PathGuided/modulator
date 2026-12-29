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
    const cleanRows = cellRows.filter((r) => r.expectedStatus === 'pass');
    telemetry.set(`${model}::${arm}`, {
      passes: cellRows.filter((r) => r.mark === 'P').length,
      specificFailCaught: failRows.filter((r) => r.mark === 'P').length,
      cleanFalseAlarms: cleanRows.filter((r) => r.verdictDetail === 'false_alarm_on_clean').length,
      rawFlags: cellRows.reduce((s, r) => s + (r.rawFlags || 0), 0),
      droppedFlags: cellRows.reduce((s, r) => s + (r.droppedFlags || 0), 0),
      usd,
      elapsedMs,
    });
  }
}

// Counterfactual probe-level audit across ALL 108 live episodes (zero sampling noise!)
const allProbes = [];
for (const r of rows) {
  for (const a of r.gateAudits ?? []) {
    allProbes.push({ model: r.model, task: r.task, category: r.category, expectedStatus: r.expectedStatus, ...a });
  }
}
const cf = {
  totalProbes: allProbes.length,
  cleanFpRaw: allProbes.filter((p) => p.expectedStatus === 'pass').length,
  cleanFpAfterV8: allProbes.filter((p) => p.expectedStatus === 'pass' && p.keepV8ReachOnly).length,
  cleanFpAfterV8NaiveHead: allProbes.filter((p) => p.expectedStatus === 'pass' && p.keepV8PlusNaiveHead).length,
  cleanFpAfterV8SmartHead: allProbes.filter((p) => p.expectedStatus === 'pass' && p.keepV8PlusSmartHead).length,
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
  if (a.status === 'promising' || (hT.passes > sT.passes && hT.cleanFalseAlarms < sT.cleanFalseAlarms)) {
    decision = a.status === 'promising' ? 'advance' : 'hold';
  } else if (a.status === 'harmful' || hT.passes < sT.passes) {
    decision = 'retire';
  }

  byModel[model] = {
    decision,
    finding: `${model}: stock=${sT.passes}/12 (fail TP ${sT.specificFailCaught}/6, clean FP ${sT.cleanFalseAlarms}/6), v8-only=${vT.passes}/12 (fail TP ${vT.specificFailCaught}/6, clean FP ${vT.cleanFalseAlarms}/6, dropped ${vT.droppedFlags}), v8+smart-head=${hT.passes}/12 (fail TP ${hT.specificFailCaught}/6, clean FP ${hT.cleanFalseAlarms}/6, dropped ${hT.droppedFlags}).`,
    next: decision === 'advance'
      ? 'Strong candidate for future $0-LLM replay gating in witness.mjs.'
      : decision === 'retire'
        ? 'Do not apply differential HEAD gating for this model.'
        : 'Review counterfactual probe-level precision/recall before deciding on production rollout.',
  };
}

const pool = (arm) => {
  const list = plan.models.map((m) => telemetry.get(`${m}::${arm}`));
  return {
    passes: list.reduce((s, x) => s + x.passes, 0),
    failTp: list.reduce((s, x) => s + x.specificFailCaught, 0),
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
  finding: `Pooled 108-episode witness replay study ($${totalUsd.toFixed(5)}): stock=${pS.passes}/36 (TP ${pS.failTp}/18, clean FP ${pS.cleanFp}/18), v8-only=${pV.passes}/36 (TP ${pV.failTp}/18, clean FP ${pV.cleanFp}/18, dropped ${pV.dropped}), v8+smart-head=${pH.passes}/36 (TP ${pH.failTp}/18, clean FP ${pH.cleanFp}/18, dropped ${pH.dropped}). Counterfactual across all ${cf.totalProbes} emitted probes: clean FP ${cf.cleanFpRaw} -> ${cf.cleanFpAfterV8} (V8) -> ${cf.cleanFpAfterV8SmartHead} (V8+smartHead) [naiveHead=${cf.cleanFpAfterV8NaiveHead}]; specific TP ${cf.failSpecificTpRaw} -> ${cf.failSpecificTpAfterV8} (V8) -> ${cf.failSpecificTpAfterV8SmartHead} (V8+smartHead) [naiveHead=${cf.failSpecificTpAfterV8NaiveHead}].`,
  next: 'Use counterfactual precision/recall and DeepSeek/Ember per-model results to prioritize V8 reachability and smart HEAD gating.',
};

summarize(plan, result);
writeFileSync(join(trialDir, 'result.json'), JSON.stringify(result, null, 2) + '\n', 'utf8');
console.log(JSON.stringify({ result, counterfactual: cf }, null, 2));
