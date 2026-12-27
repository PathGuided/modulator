import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { assessModels } from '../../trials/decisions.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'multifile-distinct-syndrome-runtime-output-compaction');

const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const obsDoc = JSON.parse(readFileSync(join(trialDir, 'observations.json'), 'utf8'));
if (obsDoc.planHash !== digest(plan)) {
  throw new Error(`observations.json planHash (${obsDoc.planHash}) !== digest(plan) (${digest(plan)})`);
}

const rows = obsDoc.observations;
const arms = Object.keys(plan.arms);
const scores = [];
const telemetryByCell = new Map();

for (const model of plan.models) {
  for (const arm of arms) {
    let marks = '';
    const cellRows = [];
    for (let repeat = 1; repeat <= plan.repeats; repeat++) {
      for (const task of plan.tasks) {
        const r = rows.find((x) => x.model === model && x.arm === arm && x.repeat === repeat && x.task === task);
        if (!r) throw new Error(`Missing observation for ${model} / ${arm} / r${repeat} / ${task}`);
        marks += r.mark;
        cellRows.push(r);
      }
    }
    const usd = Number(sumUsd(cellRows).toFixed(6));
    const elapsedMs = Math.round(cellRows.reduce((s, r) => s + r.elapsedMs, 0));
    scores.push({ model, arm, marks, usd, elapsedMs });

    telemetryByCell.set(`${model}::${arm}`, {
      passes: cellRows.filter((r) => r.mark === 'P').length,
      turn1MiddleRecall: cellRows.reduce((s, r) => s + (r.turn1MiddleRecall || 0), 0),
      turn1OutputLines: Math.round(
        cellRows.reduce((s, r) => s + (r.turn1CompactedLines || 0), 0) / Math.max(1, cellRows.length)
      ),
      testRuns: cellRows.reduce((s, r) => s + (r.testRuns || 0), 0),
      turnsUsed: cellRows.reduce((s, r) => s + (r.turnsUsed || 0), 0),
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
    plan.models.map((m) => [m, { decision: 'hold', finding: 'provisional', next: 'provisional' }])
  ),
  finding: 'provisional',
  next: 'provisional',
};
const comparisons = summarize(plan, provisional);
const assessments = assessModels(plan, provisional, comparisons);

const byModel = {};
for (const model of plan.models) {
  const a = assessments.find((x) => x.model === model);
  const stockT = telemetryByCell.get(`${model}::stock-outer-edge-compact-output`);
  const wideT = telemetryByCell.get(`${model}::wider-170line-unclustered-compact`);
  const shanT = telemetryByCell.get(`${model}::shannon-distinct-syndrome-compact-output`);

  let decision = 'hold';
  if (a.status === 'promising' && shanT.passes >= wideT.passes) {
    decision = 'advance';
  } else if (a.status === 'harmful' || shanT.passes < stockT.passes) {
    decision = 'retire';
  }

  const stockCpp = stockT.passes ? `$${(stockT.usd / stockT.passes).toFixed(5)}` : 'n/a';
  const wideCpp = wideT.passes ? `$${(wideT.usd / wideT.passes).toFixed(5)}` : 'n/a';
  const shanCpp = shanT.passes ? `$${(shanT.usd / shanT.passes).toFixed(5)}` : 'n/a';

  byModel[model] = {
    decision,
    finding: `stock-120-outer-edge=${stockT.passes}/10 (Turn-1 middle recall ${stockT.turn1MiddleRecall}/20, ~${stockT.turn1OutputLines} lines, ${stockT.testRuns} test runs, ${stockCpp}/pass), wider-170-unclustered=${wideT.passes}/10 (middle recall ${wideT.turn1MiddleRecall}/20, ~${wideT.turn1OutputLines} lines, ${wideCpp}/pass), shannon-syndrome-120=${shanT.passes}/10 (+${a.validGains}/-${a.losses} vs stock; Turn-1 middle recall ${shanT.turn1MiddleRecall}/20 in ~${shanT.turn1OutputLines} lines, ${shanT.testRuns} test runs, ${shanCpp}/pass).`,
    next:
      decision === 'advance'
        ? 'Replace the lo++, hi-- outer-edge runtime diagnostic loop in src/transforms/compact-output.mjs (lines 306-335) with $0-LLM (< 1ms) distinct-syndrome equivalence quota and duplicate-syndrome collapse inside max_lines=120.'
        : decision === 'hold'
          ? 'Retain distinct-syndrome runtime diagnostic compaction for verbose parameterized test logs while evaluating additional framework stack formats.'
          : 'Do not enable distinct-syndrome runtime compaction for this model route.',
  };
}

const totalSpend = sumUsd(scores);
const stockTotal = plan.models.reduce((s, m) => s + telemetryByCell.get(`${m}::stock-outer-edge-compact-output`).passes, 0);
const wideTotal = plan.models.reduce((s, m) => s + telemetryByCell.get(`${m}::wider-170line-unclustered-compact`).passes, 0);
const shanTotal = plan.models.reduce((s, m) => s + telemetryByCell.get(`${m}::shannon-distinct-syndrome-compact-output`).passes, 0);

const stockRecall = plan.models.reduce((s, m) => s + telemetryByCell.get(`${m}::stock-outer-edge-compact-output`).turn1MiddleRecall, 0);
const wideRecall = plan.models.reduce((s, m) => s + telemetryByCell.get(`${m}::wider-170line-unclustered-compact`).turn1MiddleRecall, 0);
const shanRecall = plan.models.reduce((s, m) => s + telemetryByCell.get(`${m}::shannon-distinct-syndrome-compact-output`).turn1MiddleRecall, 0);

const result = {
  planHash: digest(plan),
  date: provisional.date,
  scores,
  byModel,
  finding: `Across 30 paired 13-file multi-turn debugging episodes per arm (90 total, $${totalSpend.toFixed(5)} total spend), stock-outer-edge-compact-output (max_lines=120) scored ${stockTotal}/30 (${((stockTotal / 30) * 100).toFixed(1)}%, Turn-1 middle-syndrome recall ${stockRecall}/60), wider-170line-unclustered-compact (max_lines=170) scored ${wideTotal}/30 (${((wideTotal / 30) * 100).toFixed(1)}%, Turn-1 middle recall ${wideRecall}/60), and $0-LLM shannon-distinct-syndrome-compact-output (max_lines=120) scored ${shanTotal}/30 (${((shanTotal / 30) * 100).toFixed(1)}%, Turn-1 middle recall ${shanRecall}/60).`,
  next: 'Upgrade src/transforms/compact-output.mjs (lines 306-335) to allocate Pass-1 diagnostic quota across distinct runtime failure syndromes (errorClass + topFrame + normalizedAssertionTemplate) before filling remaining budget.',
};

summarize(plan, result);

if (process.argv.includes('--write')) {
  writeFileSync(join(trialDir, 'result.json'), JSON.stringify(result, null, 2) + '\n');
}

console.log(`=== Shannon Distinct-Syndrome Runtime Output Compaction (${result.date}, Spend: $${totalSpend.toFixed(5)}) ===`);
for (const model of plan.models) {
  console.log(`- ${model} [${byModel[model].decision.toUpperCase()}]: ${byModel[model].finding}`);
}
