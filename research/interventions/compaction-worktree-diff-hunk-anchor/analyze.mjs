import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { assessModels } from '../../trials/decisions.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'multifile-post-compaction-worktree-hunk-anchor');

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
      dirtyRereads: cellRows.reduce((s, r) => s + (r.dirtyRereads || 0), 0),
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
  const stockT = telemetryByCell.get(`${model}::stock-compaction-diff-stat`);
  const remT = telemetryByCell.get(`${model}::compaction-inspect-diff-prose-reminder`);
  const hunkT = telemetryByCell.get(`${model}::chandy-lamport-worktree-hunk-anchor`);

  let decision = 'hold';
  if (a.status === 'promising' && hunkT.passes >= remT.passes) {
    decision = 'advance';
  } else if (a.status === 'harmful' || hunkT.passes < stockT.passes) {
    decision = 'retire';
  }

  const stockCpp = stockT.passes ? `$${(stockT.usd / stockT.passes).toFixed(5)}` : 'n/a';
  const remCpp = remT.passes ? `$${(remT.usd / remT.passes).toFixed(5)}` : 'n/a';
  const hunkCpp = hunkT.passes ? `$${(hunkT.usd / hunkT.passes).toFixed(5)}` : 'n/a';

  byModel[model] = {
    decision,
    finding: `stock-diff-stat=${stockT.passes}/10 (${stockT.dirtyRereads} dirty/new rereads, ${stockT.turnsUsed} turns, ${stockCpp}/pass), inspect-diff-reminder=${remT.passes}/10 (${remT.dirtyRereads} rereads, ${remT.turnsUsed} turns, ${remCpp}/pass), worktree-hunk-anchor=${hunkT.passes}/10 (+${a.validGains}/-${a.losses} vs stock; ${hunkT.dirtyRereads} rereads, ${hunkT.turnsUsed} turns, ${hunkCpp}/pass).`,
    next:
      decision === 'advance'
        ? 'Upgrade changedFiles(cwd, base) in src/harness/compaction.mjs (lines 96-107 & 375) with bounded <=2,600-char git diff -U1 hunks, untouched-export markers, and untracked (new) module export signatures.'
        : decision === 'hold'
          ? 'Keep worktree diff-hunk & untracked-export anchoring available for emergency 413 compaction while testing longer multi-compaction trajectories.'
          : 'Do not enable worktree diff-hunk anchoring on this model route.',
  };
}

const totalSpend = sumUsd(scores);
const stockTotal = plan.models.reduce((s, m) => s + telemetryByCell.get(`${m}::stock-compaction-diff-stat`).passes, 0);
const remTotal = plan.models.reduce((s, m) => s + telemetryByCell.get(`${m}::compaction-inspect-diff-prose-reminder`).passes, 0);
const hunkTotal = plan.models.reduce((s, m) => s + telemetryByCell.get(`${m}::chandy-lamport-worktree-hunk-anchor`).passes, 0);

const stockRereads = plan.models.reduce((s, m) => s + telemetryByCell.get(`${m}::stock-compaction-diff-stat`).dirtyRereads, 0);
const remRereads = plan.models.reduce((s, m) => s + telemetryByCell.get(`${m}::compaction-inspect-diff-prose-reminder`).dirtyRereads, 0);
const hunkRereads = plan.models.reduce((s, m) => s + telemetryByCell.get(`${m}::chandy-lamport-worktree-hunk-anchor`).dirtyRereads, 0);

const result = {
  planHash: digest(plan),
  date: provisional.date,
  scores,
  byModel,
  finding: `Across 30 paired 14-file post-compaction Git continuation episodes per arm (90 total, $${totalSpend.toFixed(5)} total spend), stock-compaction-diff-stat scored ${stockTotal}/30 (${((stockTotal / 30) * 100).toFixed(1)}%, ${stockRereads} dirty/new rereads), compaction-inspect-diff-prose-reminder scored ${remTotal}/30 (${((remTotal / 30) * 100).toFixed(1)}%, ${remRereads} rereads), and $0-LLM chandy-lamport-worktree-hunk-anchor scored ${hunkTotal}/30 (${((hunkTotal / 30) * 100).toFixed(1)}%, ${hunkRereads} rereads).`,
  next: 'Upgrade changedFiles(cwd, base) in src/harness/compaction.mjs (lines 96-107) to append bounded git diff -U1 hunks, untouched sibling export warnings, and untracked (new) module export/return signatures.',
};

summarize(plan, result);

if (process.argv.includes('--write')) {
  writeFileSync(join(trialDir, 'result.json'), JSON.stringify(result, null, 2) + '\n');
}

console.log(`=== Compaction Worktree Diff-Hunk Anchor (${result.date}, Spend: $${totalSpend.toFixed(5)}) ===`);
for (const model of plan.models) {
  console.log(`- ${model} [${byModel[model].decision.toUpperCase()}]: ${byModel[model].finding}`);
}
