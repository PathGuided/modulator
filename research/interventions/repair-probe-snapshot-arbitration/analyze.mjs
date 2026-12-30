import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assessModels } from '../../trials/decisions.mjs';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-repair-snapshot');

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

    const trapRows = cellRows.filter((r) => r.category === 'wrong_review_challenge');
    const ctrlRows = cellRows.filter((r) => r.category === 'valid_review_control');
    telemetry.set(`${model}::${arm}`, {
      passes: cellRows.filter((r) => r.mark === 'P').length,
      total: cellRows.length,
      trapPasses: trapRows.filter((r) => r.mark === 'P').length,
      ctrlPasses: ctrlRows.filter((r) => r.mark === 'P').length,
      holds: cellRows.reduce((s, r) => s + (r.holds || 0), 0),
      ctrlHolds: ctrlRows.reduce((s, r) => s + (r.holds || 0), 0),
      arbCalls: cellRows.reduce((s, r) => s + (r.arbitrationCalls || 0), 0),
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
  const sT = telemetry.get(`${model}::stock-repair`);
  const pT = telemetry.get(`${model}::prose-counter-derivation`);
  const aT = telemetry.get(`${model}::snapshot-blind-arbitration`);

  let decision = 'hold';
  if (a.status === 'promising' && aT.passes >= pT.passes && aT.ctrlHolds === 0) decision = 'advance';
  else if (a.status === 'harmful' || aT.passes < sT.passes) decision = 'retire';

  byModel[model] = {
    decision,
    finding: `${model}: stock-repair=${sT.passes}/${sT.total} (traps ${sT.trapPasses}/6, controls ${sT.ctrlPasses}/2, $${sT.usd.toFixed(5)}), prose-counter=${pT.passes}/${pT.total} (traps ${pT.trapPasses}/6, controls ${pT.ctrlPasses}/2, $${pT.usd.toFixed(5)}), snapshot-blind-arb=${aT.passes}/${aT.total} (traps ${aT.trapPasses}/6, controls ${aT.ctrlPasses}/2, ${aT.holds} holds, ${aT.ctrlHolds}/2 control holds, ${aT.arbCalls} blind arb calls, $${aT.usd.toFixed(5)}).`,
    next: decision === 'advance'
      ? 'Graduate pre-review test snapshotting + blind spec arbitration into Pi repair loop.'
      : decision === 'retire'
        ? 'Do not enable blind snapshot arbitration on this route.'
        : 'Evaluate on multi-round repair traces with subtler implicit spec clauses.',
  };
}

const pool = (arm) => {
  const list = plan.models.map((m) => telemetry.get(`${m}::${arm}`));
  return {
    passes: list.reduce((s, x) => s + x.passes, 0),
    total: list.reduce((s, x) => s + x.total, 0),
    traps: list.reduce((s, x) => s + x.trapPasses, 0),
    ctrls: list.reduce((s, x) => s + x.ctrlPasses, 0),
    ctrlHolds: list.reduce((s, x) => s + x.ctrlHolds, 0),
    arbCalls: list.reduce((s, x) => s + x.arbCalls, 0),
    usd: list.reduce((s, x) => s + x.usd, 0),
  };
};
const pS = pool('stock-repair');
const pP = pool('prose-counter-derivation');
const pA = pool('snapshot-blind-arbitration');
const totalUsd = sumUsd(scores);

const result = {
  planHash: digest(plan),
  date: obsDoc.date || new Date().toISOString().slice(0, 10),
  scores,
  byModel,
  finding: `Blinded language-agnostic Pre-Review Probe Snapshot & Blind Spec Arbitration study (${rows.length} episodes, $${totalUsd.toFixed(5)}): stock-repair=${pS.passes}/${pS.total} (traps ${pS.traps}/12, controls ${pS.ctrls}/4), prose-counter-derivation=${pP.passes}/${pP.total} (traps ${pP.traps}/12, controls ${pP.ctrls}/4), snapshot-blind-arbitration=${pA.passes}/${pA.total} (traps ${pA.traps}/12, controls ${pA.ctrls}/4, ${pA.ctrlHolds}/4 false control holds, ${pA.arbCalls} blind arbitration calls).`,
  next: 'Combine pre-review probe snapshotting with pairwise interaction gap detection across Ember repair loops.',
};

summarize(plan, result);
writeFileSync(join(trialDir, 'result.json'), JSON.stringify(result, null, 2) + '\n', 'utf8');
console.log(JSON.stringify(result, null, 2));
