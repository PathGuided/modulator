import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assessModels } from '../../trials/decisions.mjs';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-shadow-silence');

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

    const cleanRows = cellRows.filter((r) => r.category === 'clean_control');
    telemetry.set(`${model}::${arm}`, {
      passes: cellRows.filter((r) => r.mark === 'P').length,
      total: cellRows.length,
      holds: cellRows.reduce((s, r) => s + (r.holds || 0), 0),
      cleanHolds: cleanRows.reduce((s, r) => s + (r.holds || 0), 0),
      midEditBytes: cellRows.reduce((s, r) => s + (r.midEditBytes || 0), 0),
      cleanSuppressed: cleanRows.reduce((s, r) => s + r.suppressed, 0),
      suppressed: cellRows.reduce((s, r) => s + (r.suppressed || 0), 0),
      cacheHits: cellRows.filter((r) => r.cacheHit === true).length,
      usd,
      elapsedMs,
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
  const mT = telemetry.get(`${model}::mid-edit-static-guards`);
  const vT = telemetry.get(`${model}::shadow-verified-silence`);

  let decision = 'hold';
  if (a.status === 'promising' && vT.passes >= mT.passes && vT.cleanHolds === 0) {
    decision = 'advance';
  } else if (a.status === 'harmful' || vT.passes < sT.passes) {
    decision = 'retire';
  }

  byModel[model] = {
    decision,
    finding: `${model}: stock=${sT.passes}/${sT.total} ($${sT.usd.toFixed(5)}), mid-edit-static=${mT.passes}/${mT.total} ($${mT.usd.toFixed(5)}, ${mT.midEditBytes}B mid-edit), shadow-verified-silence=${vT.passes}/${vT.total} ($${vT.usd.toFixed(5)}, 0B mid-edit, ${vT.holds} holds, ${vT.cleanHolds}/3 clean holds, ${vT.suppressed} static alarms suppressed including ${vT.cleanSuppressed} on controls, ${vT.cacheHits}/${vT.total} warm cache hits).`,
    next: decision === 'advance'
      ? 'Validate affected-test discovery and execution in other language stacks.'
      : decision === 'retire'
        ? 'Do not replace synchronous guards on this route.'
        : 'Replicate with additional polyglot stack packs (Go, Python, Rust).',
  };
}

const pool = (arm) => {
  const list = plan.models.map((m) => telemetry.get(`${m}::${arm}`));
  return {
    passes: list.reduce((s, x) => s + x.passes, 0),
    total: list.reduce((s, x) => s + x.total, 0),
    holds: list.reduce((s, x) => s + x.holds, 0),
    cleanHolds: list.reduce((s, x) => s + x.cleanHolds, 0),
    midEditBytes: list.reduce((s, x) => s + x.midEditBytes, 0),
    cleanSuppressed: list.reduce((s, x) => s + x.cleanSuppressed, 0),
    suppressed: list.reduce((s, x) => s + x.suppressed, 0),
    usd: list.reduce((s, x) => s + x.usd, 0),
  };
};
const pS = pool('stock-build');
const pM = pool('mid-edit-static-guards');
const pV = pool('shadow-verified-silence');
const totalUsd = sumUsd(scores);

const result = {
  planHash: digest(plan),
  date: obsDoc.date || new Date().toISOString().slice(0, 10),
  scores,
  byModel,
  finding: `Blinded 12-file JavaScript brownfield Shadow-Verified Silence study on direct deepseek/deepseek-flash & pinned meta/muse-ember-1.1 (${rows.length} episodes, $${totalUsd.toFixed(5)}): stock=${pS.passes}/${pS.total} ($${pS.usd.toFixed(5)}), mid-edit-static-guards=${pM.passes}/${pM.total} ($${pM.usd.toFixed(5)}, ${pM.midEditBytes}B mid-edit), shadow-verified-silence=${pV.passes}/${pV.total} ($${pV.usd.toFixed(5)}, 0B mid-edit, ${pV.holds} holds, ${pV.cleanHolds}/6 clean holds, ${pV.suppressed} static alarms suppressed including ${pV.cleanSuppressed} on controls).`,
  next: 'Extend the same language-agnostic affected-test selector to Go, Python, and Rust stack packs.',
};

summarize(plan, result);
writeFileSync(join(trialDir, 'result.json'), JSON.stringify(result, null, 2) + '\n', 'utf8');
console.log(JSON.stringify(result, null, 2));
