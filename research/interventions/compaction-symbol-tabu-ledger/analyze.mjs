import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { assessModels } from '../../trials/decisions.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'post-compaction-multifile-continuity-surgery');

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
      usd,
      noteUsd: cellRows.reduce((s, r) => s + (r.noteUsd || 0), 0),
      elapsedMs,
      meanTurns: cellRows.reduce((s, r) => s + r.turns, 0) / cellRows.length,
      meanSourceReads: cellRows.reduce((s, r) => s + (r.sourceReads || 0), 0) / cellRows.length,
      meanEvictedReReads: cellRows.reduce((s, r) => s + (r.evictedReReads || 0), 0) / cellRows.length,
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
  const stockT = telemetryByCell.get(`${model}::stock-steps-compaction`);
  const noteT = telemetryByCell.get(`${model}::billed-prose-note-compaction`);
  const ledgerT = telemetryByCell.get(`${model}::zero-llm-symbol-tabu-compaction`);

  let decision = 'hold';
  if (a.status === 'promising' && ledgerT.passes >= noteT.passes) {
    decision = 'advance';
  } else if (a.status === 'harmful' || ledgerT.passes < stockT.passes) {
    decision = 'retire';
  }

  const stockCpp = stockT.passes ? `$${(stockT.usd / stockT.passes).toFixed(5)}` : 'n/a (0 passes)';
  const noteCpp = noteT.passes ? `$${(noteT.usd / noteT.passes).toFixed(5)}` : 'n/a (0 passes)';
  const ledgerCpp = ledgerT.passes ? `$${(ledgerT.usd / ledgerT.passes).toFixed(5)}` : 'n/a (0 passes)';

  byModel[model] = {
    decision,
    finding: `stock-steps=${stockT.passes}/8 (${stockCpp}/pass, ${stockT.meanEvictedReReads.toFixed(1)} evicted re-reads), billed-prose-note=${noteT.passes}/8 (${noteCpp}/pass, note=$${noteT.noteUsd.toFixed(5)}, ${noteT.meanEvictedReReads.toFixed(1)} evicted re-reads), $0-LLM symbol-tabu=${ledgerT.passes}/8 (+${a.validGains}/-${a.losses} vs stock, ${ledgerCpp}/pass, $0 note cost, ${ledgerT.meanEvictedReReads.toFixed(1)} evicted re-reads).`,
    next:
      decision === 'advance'
        ? 'Embed extractSymbolTabuLedger directly into compact() in src/harness/compaction.mjs and bypass billed noteRequest turns in src/harness/session.mjs.'
        : decision === 'hold'
          ? 'Evaluate $0-LLM symbol-tabu ledger alongside or in place of billed noteRequest on longer >25-turn overflow compactions.'
          : 'Do not inject deterministic symbol-tabu headers on this route; keep stock compaction record.',
  };
}

const totalSpend = sumUsd(scores);
const stockTotal = plan.models.reduce((s, m) => s + telemetryByCell.get(`${m}::stock-steps-compaction`).passes, 0);
const noteTotal = plan.models.reduce((s, m) => s + telemetryByCell.get(`${m}::billed-prose-note-compaction`).passes, 0);
const ledgerTotal = plan.models.reduce((s, m) => s + telemetryByCell.get(`${m}::zero-llm-symbol-tabu-compaction`).passes, 0);

const result = {
  planHash: digest(plan),
  date: provisional.date,
  scores,
  byModel,
  finding: `Across 24 paired 10-file post-compaction continuation sessions per arm (72 total, $${totalSpend.toFixed(5)} total spend), stock-steps-compaction scored ${stockTotal}/24 (${((stockTotal / 24) * 100).toFixed(1)}%), billed-prose-note-compaction scored ${noteTotal}/24 (${((noteTotal / 24) * 100).toFixed(1)}%), and $0-LLM zero-llm-symbol-tabu-compaction scored ${ledgerTotal}/24 (${((ledgerTotal / 24) * 100).toFixed(1)}%).`,
  next: 'Wire deterministic symbol, unread-file, live-diff, and Tabu failure extraction into src/harness/compaction.mjs compact() so overflow and threshold compactions preserve surgical multi-file continuity at $0 extra LLM note cost.',
};

summarize(plan, result);

if (process.argv.includes('--write')) {
  writeFileSync(join(trialDir, 'result.json'), JSON.stringify(result, null, 2) + '\n');
}

console.log(`=== Compaction Symbol & Tabu Ledger (${result.date}, Spend: $${totalSpend.toFixed(5)}) ===`);
for (const model of plan.models) {
  console.log(`- ${model} [${byModel[model].decision.toUpperCase()}]: ${byModel[model].finding}`);
}
