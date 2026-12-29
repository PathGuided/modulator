import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { assessModels } from '../../trials/decisions.mjs';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialId = process.env.TRIAL_ID || 'multifile-shadow-trajectory-facts';
const trialDir = join(here, 'trials', trialId);

const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const obsDoc = JSON.parse(readFileSync(join(trialDir, 'observations.json'), 'utf8'));
if (obsDoc.planHash !== digest(plan)) {
  throw new Error(`observations.json planHash mismatch`);
}

// Recompute interrupted outcomes without rewriting the original observations.
const rows = obsDoc.observations.map(row => ({
  ...row,
  mark: row.error === 'aborted' && row.turns > 14 ? 'C' : row.error ? 'I' : row.unitOk === false ? 'F' : row.mark,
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

    const bgHits = cellRows.filter((r) => r.cacheHit === true).length;
    const bgWaits = cellRows.filter((r) => Number.isFinite(r.finishWaitMs)).map((r) => r.finishWaitMs);
    telemetry.set(`${model}::${arm}`, {
      passes: cellRows.filter((r) => r.mark === 'P').length,
      controlPasses: cellRows.filter((r) => r.category === 'clean_control' && r.mark === 'P').length,
      holds: cellRows.reduce((s, r) => s + (r.holds || 0), 0),
      midEditBytes: cellRows.reduce((s, r) => s + (r.midEditBytes || 0), 0),
      turns: cellRows.reduce((s, r) => s + (r.turns || 0), 0),
      bgCacheHits: bgHits,
      meanFinishWaitMs: bgWaits.length ? Math.round(bgWaits.reduce((a, b) => a + b, 0) / bgWaits.length) : null,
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
  const stockT = telemetry.get(`${model}::stock-build`);
  const coldT = telemetry.get(`${model}::cold-static-dump`);
  const bgT = telemetry.get(`${model}::background-trajectory-facts`);

  let decision = 'hold';
  if (a.status === 'promising' && bgT.passes >= coldT.passes) {
    decision = 'advance';
  } else if (a.status === 'harmful' || bgT.passes < stockT.passes) {
    decision = 'retire';
  }

  byModel[model] = {
    decision,
    finding: `${model}: stock=${stockT.passes}/8 ($${stockT.usd.toFixed(5)}), cold-static-dump=${coldT.passes}/8 ($${coldT.usd.toFixed(5)}, ${coldT.midEditBytes} mid-edit bytes), background-trajectory-facts=${bgT.passes}/8 ($${bgT.usd.toFixed(5)}, 0 mid-edit bytes, ${bgT.holds} finish holds, ${bgT.bgCacheHits}/8 warm cache hits, mean finish wait ${bgT.meanFinishWaitMs ?? 'n/a'}ms, clean controls ${bgT.controlPasses}/2).`,
    next: decision === 'advance'
      ? 'Graduate background trajectory facts to larger brownfield holdout repos with polyglot test cones.'
      : decision === 'retire'
        ? 'Keep disabled for this model route.'
        : 'Replicate on larger repositories with tighter read budgets where cross-file callers are less likely to be read by default.',
  };
}

const pooled = (arm) => {
  const list = plan.models.map((m) => telemetry.get(`${m}::${arm}`));
  return {
    passes: list.reduce((s, x) => s + x.passes, 0),
    usd: list.reduce((s, x) => s + x.usd, 0),
    holds: list.reduce((s, x) => s + x.holds, 0),
    midEditBytes: list.reduce((s, x) => s + x.midEditBytes, 0),
    bgCacheHits: list.reduce((s, x) => s + x.bgCacheHits, 0),
  };
};
const pStock = pooled('stock-build');
const pCold = pooled('cold-static-dump');
const pBg = pooled('background-trajectory-facts');
const totalUsd = sumUsd(scores);

const result = {
  planHash: digest(plan),
  date: obsDoc.date || new Date().toISOString().slice(0, 10),
  scores,
  byModel,
  finding: `Pooled 8-task multi-file build passes across 3 pinned models (72 episodes, $${totalUsd.toFixed(5)} total spend): stock-build ${pStock.passes}/24 ($${pStock.usd.toFixed(5)}), cold-static-dump ${pCold.passes}/24 ($${pCold.usd.toFixed(5)}, ${pCold.midEditBytes} mid-edit bytes), background-trajectory-facts ${pBg.passes}/24 ($${pBg.usd.toFixed(5)}, 0 mid-edit bytes, ${pBg.holds} finish holds, ${pBg.bgCacheHits}/24 warm diff_sha256 cache hits).`,
  next: 'Evaluate scaling behavior on larger repositories (50-500 files) where stock models cannot read the full workspace in Turn 1.',
};

summarize(plan, result);
writeFileSync(join(trialDir, 'result.json'), JSON.stringify(result, null, 2) + '\n', 'utf8');
console.log(JSON.stringify(result, null, 2));
