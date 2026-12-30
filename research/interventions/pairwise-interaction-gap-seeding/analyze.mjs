import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sessionMark } from './scoring.mjs';
import { fileURLToPath } from 'node:url';
import { assessModels } from '../../trials/decisions.mjs';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-pairwise-gaps');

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
        // Replay the original stage and termination metadata without rewriting observations.
        const mark = sessionMark(r);
        marks += mark;
        cellRows.push({ ...r, mark });
      }
    }
    const usd = Number(sumUsd(cellRows).toFixed(6));
    const elapsedMs = Math.round(cellRows.reduce((s, r) => s + (r.elapsedMs || 0), 0));
    scores.push({ model, arm, marks, usd, elapsedMs });

    telemetry.set(`${model}::${arm}`, {
      passes: cellRows.filter((r) => r.mark === 'P').length,
      total: cellRows.length,
      holds: cellRows.reduce((s, r) => s + (r.holds || 0), 0),
      pairsBefore: cellRows.reduce((s, r) => s + (r.untestedPairsBeforeHold || 0), 0),
      pairsAfter: cellRows.reduce((s, r) => s + (r.untestedPairsAtEnd || 0), 0),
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
  const sT = telemetry.get(`${model}::stock-build`);
  const pT = telemetry.get(`${model}::prose-interaction-reminder`);
  const gT = telemetry.get(`${model}::cooccurrence-gap-hold`);

  let decision = 'hold';
  if (a.status === 'promising' && gT.passes > pT.passes) decision = 'advance';
  else if (a.status === 'harmful' || gT.passes < sT.passes) decision = 'retire';

  byModel[model] = {
    decision,
    finding: `${model}: stock=${sT.passes}/${sT.total} (untested pairs left ${sT.pairsAfter}, $${sT.usd.toFixed(5)}), prose-reminder=${pT.passes}/${pT.total} (holds ${pT.holds}, pairs left ${pT.pairsAfter}, $${pT.usd.toFixed(5)}), cooccurrence-gap-hold=${gT.passes}/${gT.total} (holds ${gT.holds}, pairs ${gT.pairsBefore}->${gT.pairsAfter}, $${gT.usd.toFixed(5)}).`,
    next: decision === 'advance'
      ? 'Graduate $0 pairwise co-occurrence gap seeding into build finish / witness seeding.'
      : decision === 'retire'
        ? 'Keep pairwise interaction gap hold off for this route.'
        : 'Test on larger 15-file brownfield multi-feature tickets where stock misses more interactions.',
  };
}

const pool = (arm) => {
  const list = plan.models.map((m) => telemetry.get(`${m}::${arm}`));
  return {
    passes: list.reduce((s, x) => s + x.passes, 0),
    total: list.reduce((s, x) => s + x.total, 0),
    pairsAfter: list.reduce((s, x) => s + x.pairsAfter, 0),
    usd: list.reduce((s, x) => s + x.usd, 0),
  };
};
const pS = pool('stock-build');
const pP = pool('prose-interaction-reminder');
const pG = pool('cooccurrence-gap-hold');
const totalUsd = sumUsd(scores);

const result = {
  planHash: digest(plan),
  date: obsDoc.date || new Date().toISOString().slice(0, 10),
  scores,
  byModel,
  finding: `Blinded language-agnostic Pairwise Feature Co-Occurrence Gap Seeding study (${rows.length} episodes, $${totalUsd.toFixed(5)}): stock=${pS.passes}/${pS.total} (untested pairs left ${pS.pairsAfter}), prose-reminder=${pP.passes}/${pP.total} (pairs left ${pP.pairsAfter}), cooccurrence-gap-hold=${pG.passes}/${pG.total} (pairs left ${pG.pairsAfter}).`,
  next: 'Measure the turn cost of finish holds before testing further interaction reminders.',
};

summarize(plan, result);
writeFileSync(join(trialDir, 'result.json'), JSON.stringify(result, null, 2) + '\n', 'utf8');
console.log(JSON.stringify(result, null, 2));
