import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { assessModels } from '../../trials/decisions.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'multifile-witness-head-diff-and-replay-anchor');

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
    for (let repeat = 1; repeat <= plan.repeats; repeat += 1) {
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
      outsideReadBlocks: cellRows.reduce((s, r) => s + (r.outsideReadBlocks || 0), 0),
      filesRead: cellRows.reduce((s, r) => s + (r.filesReadCount || 0), 0),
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
  const stockT = telemetryByCell.get(`${model}::stock-tail-slice-witness-delivery`);
  const wideT = telemetryByCell.get(`${model}::wider-2400char-tail-witness-delivery`);
  const anchT = telemetryByCell.get(`${model}::head-diff-and-callee-anchored-witness`);

  let decision = 'hold';
  if (a.status === 'promising' && anchT.passes >= wideT.passes) {
    decision = 'advance';
  } else if (a.status === 'harmful' || anchT.passes < stockT.passes) {
    decision = 'retire';
  }

  const stockCpp = stockT.passes ? `$${(stockT.usd / stockT.passes).toFixed(5)}` : 'n/a';
  const wideCpp = wideT.passes ? `$${(wideT.usd / wideT.passes).toFixed(5)}` : 'n/a';
  const anchCpp = anchT.passes ? `$${(anchT.usd / anchT.passes).toFixed(5)}` : 'n/a';

  byModel[model] = {
    decision,
    finding: `stock-tail-slice=${stockT.passes}/10 (${stockT.turnsUsed} turns, ${stockT.filesRead} file reads, ${stockT.outsideReadBlocks} blocked /tmp probe reads, ${stockCpp}/pass), wider-2400-tail=${wideT.passes}/10 (${wideT.turnsUsed} turns, ${wideT.filesRead} file reads, ${wideT.outsideReadBlocks} blocked /tmp probe reads, ${wideCpp}/pass), head-diff-and-callee-anchored=${anchT.passes}/10 (+${a.validGains}/-${a.losses} vs stock; ${anchT.turnsUsed} turns, ${anchT.filesRead} file reads, ${anchT.outsideReadBlocks} blocked /tmp probe reads, ${anchCpp}/pass).`,
    next:
      decision === 'advance'
        ? 'Upgrade failureOutput, formatWitnessMessage, and formatReplayMessage in src/adapters/pi/witness.mjs (lines 531-570) with $0-LLM (< 1.5ms) node:internal pruning, head-assertion + diff preservation inside the 1000/1500-char budget, replay failing-assertion windowing, and 1-2-hop checkout callee anchoring.'
        : decision === 'hold'
          ? 'Retain head-assertion preservation and checkout-safe replay snippets for DTO witness failures while keeping character budgets unchanged.'
          : 'Do not enable witness head-diff and callee anchoring for this model route.',
  };
}

const totalSpend = sumUsd(scores);
const stockTotal = plan.models.reduce((s, m) => s + telemetryByCell.get(`${m}::stock-tail-slice-witness-delivery`).passes, 0);
const wideTotal = plan.models.reduce((s, m) => s + telemetryByCell.get(`${m}::wider-2400char-tail-witness-delivery`).passes, 0);
const anchTotal = plan.models.reduce((s, m) => s + telemetryByCell.get(`${m}::head-diff-and-callee-anchored-witness`).passes, 0);

const result = {
  planHash: digest(plan),
  date: provisional.date,
  scores,
  byModel,
  finding: `Across 30 paired 14-file checkout-confined witness repair episodes per arm (90 total, $${totalSpend.toFixed(5)} total spend), stock-tail-slice-witness-delivery (slice(-1000/-1500)) scored ${stockTotal}/30 (${((stockTotal / 30) * 100).toFixed(1)}%), wider-2400char-tail-witness-delivery (slice(-2400)) scored ${wideTotal}/30 (${((wideTotal / 30) * 100).toFixed(1)}%), and $0-LLM head-diff-and-callee-anchored-witness (<=1000/1500 chars) scored ${anchTotal}/30 (${((anchTotal / 30) * 100).toFixed(1)}%).`,
  next: 'Replace blind tail-slicing in src/adapters/pi/witness.mjs:532-570 with node:internal frame pruning + head-assertion/diff preservation, include witness.quote + failing probe assertion window in formatReplayMessage, and append 1-2-hop checkout target cones.',
};

summarize(plan, result);

if (process.argv.includes('--write')) {
  writeFileSync(join(trialDir, 'result.json'), JSON.stringify(result, null, 2) + '\n');
}

console.log(`=== Witness Head-Assertion & Target Anchor (${result.date}, Spend: $${totalSpend.toFixed(5)}) ===`);
for (const model of plan.models) {
  console.log(`- ${model} [${byModel[model].decision.toUpperCase()}]: ${byModel[model].finding}`);
}
