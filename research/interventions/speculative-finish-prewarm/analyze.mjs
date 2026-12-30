import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assessModels } from '../../trials/decisions.mjs';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'trio-prewarmed-coverage-cone-review');

const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const obsDoc = JSON.parse(readFileSync(join(trialDir, 'observations.json'), 'utf8'));
if (obsDoc.planHash !== digest(plan)) throw new Error('planHash mismatch');

const benchPath = join(trialDir, 'latency-benchmark.json');
const bench = existsSync(benchPath) ? JSON.parse(readFileSync(benchPath, 'utf8')) : null;

const rows = obsDoc.observations.map((r) => ({
  ...r,
  mark: r.detail === 'invalid_json' ? 'I' : r.mark,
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
        if (!r) throw new Error(`Missing ${model}/${arm}/r${repeat}/${task}`);
        marks += r.mark;
        cellRows.push(r);
      }
    }
    const usd = Number(sumUsd(cellRows).toFixed(6));
    const elapsedMs = Math.round(cellRows.reduce((s, r) => s + (r.elapsedMs || 0), 0));
    scores.push({ model, arm, marks, usd, elapsedMs });

    const failRows = cellRows.filter((r) => r.expectedVerdict === 'needs_fix');
    const cleanRows = cellRows.filter((r) => r.expectedVerdict === 'pass');
    telemetry.set(`${model}::${arm}`, {
      passes: cellRows.filter((r) => r.mark === 'P').length,
      defectsLocalized: failRows.filter((r) => r.mark === 'P').length,
      cleanFalseAlarms: cleanRows.filter((r) => r.mark === 'F').length,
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
  const sT = telemetry.get(`${model}::stock-diff-review`);
  const cT = telemetry.get(`${model}::prewarmed-coverage-cone-review`);

  // Unblinded initial trial (original run used non-neutral temp dir prefixes) + Node-only V8 cone:
  // never mark unblinded runs "advance".
  const decision = 'hold';

  byModel[model] = {
    decision,
    finding: `${model}: stock-diff-review=${sT.passes}/10 (bugs ${sT.defectsLocalized}/8, clean FP ${sT.cleanFalseAlarms}/2, $${sT.usd.toFixed(5)}), prewarmed-cone=${cT.passes}/10 (bugs ${cT.defectsLocalized}/8, clean FP ${cT.cleanFalseAlarms}/2, $${cT.usd.toFixed(5)}).`,
    next: decision === 'advance'
      ? 'Strong candidate for background pre-warm + coverage-cone handoff into isolated review.'
      : decision === 'retire'
        ? 'Keep 0%-coverage cone off for this reviewer route.'
        : 'Test on larger 15-30 file brownfield diffs where untargeted diff review loses attention.',
  };
}

const pool = (arm) => {
  const list = plan.models.map((m) => telemetry.get(`${m}::${arm}`));
  return {
    passes: list.reduce((s, x) => s + x.passes, 0),
    bugs: list.reduce((s, x) => s + x.defectsLocalized, 0),
    cleanFp: list.reduce((s, x) => s + x.cleanFalseAlarms, 0),
  };
};
const pS = pool('stock-diff-review');
const pC = pool('prewarmed-coverage-cone-review');
const totalUsd = sumUsd(scores);
const benchNote = bench
  ? ` Latency benchmark: ${bench.cacheHits}/${bench.total} warm diff_sha256 hits, avg cold ${bench.avgColdMs}ms -> warm ${bench.avgWarmMs}ms.`
  : '';

const result = {
  planHash: digest(plan),
  date: obsDoc.date || new Date().toISOString().slice(0, 10),
  scores,
  byModel,
  finding: `Pooled 60-episode Node-ESM isolated review pilot ($${totalUsd.toFixed(5)}, invalid JSON classified as I, all models held due to unblinded initial temp prefixes & ceiling baseline): stock-diff-review=${pS.passes}/30 (bugs ${pS.bugs}/24, clean FP ${pS.cleanFp}/6), prewarmed-coverage-cone-review=${pC.passes}/30 (bugs ${pC.bugs}/24, clean FP ${pC.cleanFp}/6).${benchNote}`,
  next: 'Evaluate on larger multi-module diffs where cold finish latency is 5-30s and reviewer attention is stretched.',
};

summarize(plan, result);
writeFileSync(join(trialDir, 'result.json'), JSON.stringify(result, null, 2) + '\n', 'utf8');
console.log(JSON.stringify(result, null, 2));
