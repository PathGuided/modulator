import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assessModels } from '../../trials/decisions.mjs';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-smart-head-witness');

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

    const valid = cellRows.filter((r) => r.mark === 'P' || r.mark === 'F');
    const failRows = valid.filter((r) => r.expectedStatus === 'fail');
    const cleanRows = valid.filter((r) => r.expectedStatus === 'pass');
    telemetry.set(`${model}::${arm}`, {
      passes: cellRows.filter((r) => r.mark === 'P').length,
      total: cellRows.length,
      valid: valid.length,
      clean: cleanRows.length,
      defective: failRows.length,
      invalid: cellRows.filter((r) => r.mark === 'I').length,
      specificFailCaught: failRows.filter((r) => r.mark === 'P').length,
      cleanFalseAlarms: cleanRows.filter((r) => r.verdictDetail === 'false_alarm_on_clean').length,
      droppedFlags: cellRows.reduce((s, r) => s + (r.droppedFlags || 0), 0),
      usd,
      elapsedMs,
    });
  }
}

const allProbes = [];
for (const r of rows) {
  for (const a of r.gateAudits ?? []) {
    allProbes.push({ model: r.model, task: r.task, category: r.category, expectedStatus: r.expectedStatus, ...a });
  }
}
const cf = {
  totalProbes: allProbes.length,
  cleanFpRaw: allProbes.filter((p) => p.expectedStatus === 'pass').length,
  cleanFpAfterNaiveHead: allProbes.filter((p) => p.expectedStatus === 'pass' && p.keepNaiveHead).length,
  cleanFpAfterSmartHead: allProbes.filter((p) => p.expectedStatus === 'pass' && p.keepSmartHead).length,
  failSpecificTpRaw: allProbes.filter((p) => p.expectedStatus === 'fail' && p.passesCleanBuild).length,
  failSpecificTpAfterNaiveHead: allProbes.filter((p) => p.expectedStatus === 'fail' && p.passesCleanBuild && p.keepNaiveHead).length,
  failSpecificTpAfterSmartHead: allProbes.filter((p) => p.expectedStatus === 'fail' && p.passesCleanBuild && p.keepSmartHead).length,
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

// Registry scores retain every assignment. Use only behavioral verdicts for rates.
function report(t) {
  return `${t.passes}/${t.valid} valid (${t.invalid} invalid of ${t.total} assigned, TP ${t.specificFailCaught}/${t.defective}, clean FP ${t.cleanFalseAlarms}/${t.clean}, dropped ${t.droppedFlags})`;
}

const byModel = {};
for (const model of plan.models) {
  const a = assessments.find((x) => x.model === model);
  const sT = telemetry.get(`${model}::stock-witness`);
  const nT = telemetry.get(`${model}::naive-head-witness`);
  const hT = telemetry.get(`${model}::smart-head-witness`);

  let decision = 'hold';
  if (a.status === 'promising' && hT.specificFailCaught >= nT.specificFailCaught) decision = 'advance';
  else if (a.status === 'harmful' || hT.passes < sT.passes) decision = 'retire';

  byModel[model] = {
    decision,
    finding: `${model}: stock=${report(sT)}, naive-head=${report(nT)}, smart-head=${report(hT)}.`,
    next: decision === 'advance'
      ? 'Graduate language-agnostic Smart Clean-HEAD differential replay gate into witness.mjs.'
      : decision === 'retire'
        ? 'Do not apply differential HEAD gating for this model.'
        : 'Evaluate Smart Clean-HEAD gate on dirtier multi-language holdout builds with higher raw witness FP rates.',
  };
}

const pool = (arm) => {
  const list = plan.models.map((m) => telemetry.get(`${m}::${arm}`));
  const fields = ['passes', 'valid', 'invalid', 'total', 'defective', 'clean', 'specificFailCaught', 'cleanFalseAlarms', 'droppedFlags'];
  return Object.fromEntries(fields.map((key) => [key, list.reduce((sum, row) => sum + row[key], 0)]));
};
const pS = pool('stock-witness');
const pN = pool('naive-head-witness');
const pH = pool('smart-head-witness');
const totalUsd = sumUsd(scores);

const result = {
  planHash: digest(plan),
  date: obsDoc.date || new Date().toISOString().slice(0, 10),
  scores,
  byModel,
  finding: `Blinded JavaScript Smart Clean-HEAD witness study on direct deepseek/deepseek-flash & pinned meta/muse-ember-1.1 (${rows.length} episodes, $${totalUsd.toFixed(5)}): stock=${report(pS)}, naive-head=${report(pN)}, smart-head=${report(pH)}. Counterfactual across all ${cf.totalProbes} live probes: clean FP ${cf.cleanFpRaw} -> ${cf.cleanFpAfterNaiveHead} (naiveHead) / ${cf.cleanFpAfterSmartHead} (smartHead); specific TP ${cf.failSpecificTpRaw} -> ${cf.failSpecificTpAfterNaiveHead} (naiveHead) / ${cf.failSpecificTpAfterSmartHead} (smartHead).`,
  next: 'Validate the new-identifier exemption with other languages and probe runners.',
};

summarize(plan, result);
writeFileSync(join(trialDir, 'result.json'), JSON.stringify(result, null, 2) + '\n', 'utf8');
console.log(JSON.stringify({ result, counterfactual: cf }, null, 2));
