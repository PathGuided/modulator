import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { assessModels } from '../../trials/decisions.mjs';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'evident-casework-saved-builds');

const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const obsDoc = JSON.parse(readFileSync(join(trialDir, 'observations.json'), 'utf8'));
if (obsDoc.planHash !== digest(plan)) {
  throw new Error('observations.json planHash mismatch');
}

// Recompute interrupted outcomes without rewriting the original observations.
const rows = obsDoc.observations.map(row => ({
  ...row,
  mark: row.skipped === 'the time limit was reached' ? 'C' : row.skipped ? 'I' : row.mark,
}));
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
        if (!r) throw new Error(`Missing observation for ${model} / ${arm} / r${repeat} / ${task}`);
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
      filteredByEvident: cellRows.reduce((s, r) => s + (r.filteredByEvident || 0), 0),
      usedCasework: cellRows.filter((r) => r.usedCasework).length,
      usd,
      elapsedMs,
    });
  }
}

const provisional = {
  planHash: digest(plan),
  date: obsDoc.date || new Date().toISOString().slice(0, 10),
  scores,
  byModel: Object.fromEntries(
    plan.models.map((m) => [m, { decision: 'hold', finding: 'provisional', next: 'provisional' }]),
  ),
  finding: 'provisional',
  next: 'provisional',
};

const comparisons = summarize(plan, provisional);
const assessments = assessModels(plan, provisional, comparisons);

const byModel = {};
for (const model of plan.models) {
  const a = assessments.find((x) => x.model === model);
  const plainT = telemetry.get(`${model}::plain-witness`);
  const rawT = telemetry.get(`${model}::raw-casework-witness`);
  const evT = telemetry.get(`${model}::evident-casework-witness`);

  let decision = 'hold';
  if (a.status === 'promising' && evT.passes >= rawT.passes) {
    decision = 'advance';
  } else if (a.status === 'harmful' || evT.passes < plainT.passes) {
    decision = 'retire';
  }

  byModel[model] = {
    decision,
    finding: `${model}: plain-witness=${plainT.passes}/12 (specific fail ${plainT.specificFailCaught}/8, clean FP ${plainT.cleanFalseAlarms}/4, $${plainT.usd.toFixed(5)}), raw-casework=${rawT.passes}/12 (specific fail ${rawT.specificFailCaught}/8, clean FP ${rawT.cleanFalseAlarms}/4, cw used ${rawT.usedCasework}/12, $${rawT.usd.toFixed(5)}), evident-casework=${evT.passes}/12 (specific fail ${evT.specificFailCaught}/8, clean FP ${evT.cleanFalseAlarms}/4, cw used ${evT.usedCasework}/12, filtered ${evT.filteredByEvident} probes, $${evT.usd.toFixed(5)}).`,
    next: decision === 'advance'
      ? 'Graduate Evident 3-gate Casework validation into witness.mjs and test end-to-end build+repair lift.'
      : decision === 'retire'
        ? 'Keep Evident Casework validation off for this witness model.'
        : 'Investigate residual non-specific probes and test end-to-end build+repair with background crystallized recipes.',
  };
}

const pooled = (arm) => {
  const list = plan.models.map((m) => telemetry.get(`${m}::${arm}`));
  return {
    passes: list.reduce((s, x) => s + x.passes, 0),
    specificFail: list.reduce((s, x) => s + x.specificFailCaught, 0),
    cleanFp: list.reduce((s, x) => s + x.cleanFalseAlarms, 0),
    filtered: list.reduce((s, x) => s + x.filteredByEvident, 0),
    usedCw: list.reduce((s, x) => s + x.usedCasework, 0),
    usd: list.reduce((s, x) => s + x.usd, 0),
  };
};
const pPlain = pooled('plain-witness');
const pRaw = pooled('raw-casework-witness');
const pEv = pooled('evident-casework-witness');
const totalUsd = sumUsd(scores);

const result = {
  planHash: digest(plan),
  date: obsDoc.date || new Date().toISOString().slice(0, 10),
  scores,
  byModel,
  finding: `Pooled 12-item specificity-graded witness verdicts across 3 pinned models (108 episodes, $${totalUsd.toFixed(5)} total spend): plain-witness ${pPlain.passes}/36 (specific fail ${pPlain.specificFail}/24, clean FP ${pPlain.cleanFp}/12), raw-casework-witness ${pRaw.passes}/36 (specific fail ${pRaw.specificFail}/24, clean FP ${pRaw.cleanFp}/12, casework used ${pRaw.usedCw}/36), evident-casework-witness ${pEv.passes}/36 (specific fail ${pEv.specificFail}/24, clean FP ${pEv.cleanFp}/12, filtered ${pEv.filtered} ungrounded/unreached probes).`,
  next: 'Combine Evident-validated Casework witnessing with KNighter patch-validated background recipes in multi-session builds.',
};

summarize(plan, result);
writeFileSync(join(trialDir, 'result.json'), JSON.stringify(result, null, 2) + '\n', 'utf8');
console.log(JSON.stringify(result, null, 2));
