import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assessModels } from '../../trials/decisions.mjs';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-cert-fanin');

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

    const hollowRows = cellRows.filter((r) => r.expectedVerdict === 'needs_fix');
    const cleanRows = cellRows.filter((r) => r.expectedVerdict === 'pass');
    telemetry.set(`${model}::${arm}`, {
      passes: cellRows.filter((r) => r.mark === 'P').length,
      total: cellRows.length,
      hollowCaught: hollowRows.filter((r) => r.mark === 'P').length,
      cleanFp: cleanRows.filter((r) => r.mark === 'F').length,
      invalids: cellRows.filter((r) => r.mark === 'I').length,
      usd,
    });
  }
}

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
  const sT = telemetry.get(`${model}::stock-cert-review`);
  const fT = telemetry.get(`${model}::fanin-line-challenge`);

  let decision = 'hold';
  if (a.status === 'promising' && fT.cleanFp === 0) decision = 'advance';
  else if (a.status === 'harmful' || fT.passes < sT.passes) decision = 'retire';

  byModel[model] = {
    decision,
    finding: `${model}: stock-cert-review=${sT.passes}/${sT.total} (hollow ${sT.hollowCaught}/6, clean FP ${sT.cleanFp}/2, I=${sT.invalids}, $${sT.usd.toFixed(5)}), fanin-line-challenge=${fT.passes}/${fT.total} (hollow ${fT.hollowCaught}/6, clean FP ${fT.cleanFp}/2, I=${fT.invalids}, $${fT.usd.toFixed(5)}).`,
    next: decision === 'advance'
      ? 'Graduate $0 omnibus fan-in triage + line-to-claim proof challenge into formatCertificationAuditBlock.'
      : decision === 'retire'
        ? 'Keep stock formatCertificationAuditBlock on this reviewer route.'
        : 'Test on larger 15-requirement certifications with longer multi-file diffs where stock reviewers skim.',
  };
}

const pool = (arm) => {
  const list = plan.models.map((m) => telemetry.get(`${m}::${arm}`));
  return {
    passes: list.reduce((s, x) => s + x.passes, 0),
    total: list.reduce((s, x) => s + x.total, 0),
    hollow: list.reduce((s, x) => s + x.hollowCaught, 0),
    cleanFp: list.reduce((s, x) => s + x.cleanFp, 0),
  };
};
const pS = pool('stock-cert-review');
const pF = pool('fanin-line-challenge');
const totalUsd = sumUsd(scores);

const result = {
  planHash: digest(plan),
  date: obsDoc.date || new Date().toISOString().slice(0, 10),
  scores,
  byModel,
  finding: `Blinded language-agnostic Certification Fan-In Semantic Challenge study (${rows.length} episodes, $${totalUsd.toFixed(5)}): stock-cert-review=${pS.passes}/${pS.total} (hollow ${pS.hollow}/12, clean FP ${pS.cleanFp}/4), fanin-line-challenge=${pF.passes}/${pF.total} (hollow ${pF.hollow}/12, clean FP ${pF.cleanFp}/4).`,
  next: 'Evaluate omnibus fan-in triage on full-size 12+ requirement build certifications.',
};

summarize(plan, result);
writeFileSync(join(trialDir, 'result.json'), JSON.stringify(result, null, 2) + '\n', 'utf8');
console.log(JSON.stringify(result, null, 2));
