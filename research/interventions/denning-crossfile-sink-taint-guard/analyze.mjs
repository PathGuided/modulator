import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { assessModels } from '../../trials/decisions.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'multifile-crossfile-sink-taint-slice');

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
      unitOnlyFails: cellRows.filter((r) => r.stage === 'security_boundary').length,
      deliveries: cellRows.reduce((s, r) => s + (r.deliveries || 0), 0),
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
  const stockT = telemetryByCell.get(`${model}::stock-edit-hook`);
  const proseT = telemetryByCell.get(`${model}::matched-trigger-sink-sanitization-prose`);
  const sliceT = telemetryByCell.get(`${model}::denning-crossfile-sink-taint-slice`);

  let decision = 'hold';
  if (a.status === 'promising' && sliceT.passes >= proseT.passes) {
    decision = 'advance';
  } else if (a.status === 'harmful' || sliceT.passes < stockT.passes) {
    decision = 'retire';
  }

  const stockCpp = stockT.passes ? `$${(stockT.usd / stockT.passes).toFixed(5)}` : 'n/a';
  const proseCpp = proseT.passes ? `$${(proseT.usd / proseT.passes).toFixed(5)}` : 'n/a';
  const sliceCpp = sliceT.passes ? `$${(sliceT.usd / sliceT.passes).toFixed(5)}` : 'n/a';

  byModel[model] = {
    decision,
    finding: `stock-edit-hook=${stockT.passes}/10 (${stockT.unitOnlyFails} unguarded-sink ships, ${stockT.turnsUsed} turns, ${stockCpp}/pass), matched-trigger-prose=${proseT.passes}/10 (${proseT.unitOnlyFails} unguarded-sink ships, ${proseT.deliveries} deliveries, ${proseT.turnsUsed} turns, ${proseCpp}/pass), denning-crossfile-sink-taint-slice=${sliceT.passes}/10 (+${a.validGains}/-${a.losses} vs stock; ${sliceT.unitOnlyFails} unguarded-sink ships, ${sliceT.deliveries} deliveries, ${sliceT.turnsUsed} turns, ${sliceCpp}/pass).`,
    next:
      decision === 'advance'
        ? 'Ship $0-LLM (< 2ms) 1-2-hop cross-file parameter-to-sink taint slicing in onToolResult post-edit/write inside src/adapters/pi/pi-hooks.mjs (lines 1596-1680) across SQL identifier interpolation, filesystem path traversal, shell command interpolation, and recursive object-merge prototype pollution.'
        : decision === 'hold'
          ? 'Keep 1-2-hop cross-file sink taint slicing available for dynamic parameter-forwarding edits while monitoring false-positive suppression on pre-sanitized wrappers.'
          : 'Do not enable cross-file sink taint slicing for this model route.',
  };
}

const totalSpend = sumUsd(scores);
const stockTotal = plan.models.reduce((s, m) => s + telemetryByCell.get(`${m}::stock-edit-hook`).passes, 0);
const proseTotal = plan.models.reduce((s, m) => s + telemetryByCell.get(`${m}::matched-trigger-sink-sanitization-prose`).passes, 0);
const sliceTotal = plan.models.reduce((s, m) => s + telemetryByCell.get(`${m}::denning-crossfile-sink-taint-slice`).passes, 0);

const stockVulns = plan.models.reduce((s, m) => s + telemetryByCell.get(`${m}::stock-edit-hook`).unitOnlyFails, 0);
const proseVulns = plan.models.reduce((s, m) => s + telemetryByCell.get(`${m}::matched-trigger-sink-sanitization-prose`).unitOnlyFails, 0);
const sliceVulns = plan.models.reduce((s, m) => s + telemetryByCell.get(`${m}::denning-crossfile-sink-taint-slice`).unitOnlyFails, 0);

const result = {
  planHash: digest(plan),
  date: provisional.date,
  scores,
  byModel,
  finding: `Across 30 paired 14-file multi-turn feature build episodes per arm (90 total, $${totalSpend.toFixed(5)} total spend), stock-edit-hook scored ${stockTotal}/30 (${((stockTotal / 30) * 100).toFixed(1)}%, shipping ${stockVulns}/30 exploitable 2-hop sink vulnerabilities), matched-trigger-sink-sanitization-prose scored ${proseTotal}/30 (${((proseTotal / 30) * 100).toFixed(1)}%, ${proseVulns}/30 exploitable sinks), and $0-LLM denning-crossfile-sink-taint-slice scored ${sliceTotal}/30 (${((sliceTotal / 30) * 100).toFixed(1)}%, ${sliceVulns}/30 exploitable sinks).`,
  next: 'Integrate analyzeCrossFileSinkTaint into onToolResult post-edit/write in src/adapters/pi/pi-hooks.mjs (lines 1596-1680) with per-(editedPath, sinkPath, sinkKind) session deduplication and <=4 deliveries/session.',
};

summarize(plan, result);

if (process.argv.includes('--write')) {
  writeFileSync(join(trialDir, 'result.json'), JSON.stringify(result, null, 2) + '\n');
}

console.log(`=== Denning Cross-File Source-to-Sink Taint Guard (${result.date}, Spend: $${totalSpend.toFixed(5)}) ===`);
for (const model of plan.models) {
  console.log(`- ${model} [${byModel[model].decision.toUpperCase()}]: ${byModel[model].finding}`);
}
