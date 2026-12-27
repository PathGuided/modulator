import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { assessModels } from '../../trials/decisions.mjs';
import { TASK_BY_ID } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'frozen-multiwitness-supervaluation-spoilage-gate');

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

    const mixedRows = cellRows.filter((r) => TASK_BY_ID.get(r.task)?.packetKind === 'mixed');
    const cleanRows = cellRows.filter((r) => TASK_BY_ID.get(r.task)?.packetKind === 'clean');
    telemetryByCell.set(`${model}::${arm}`, {
      passes: cellRows.filter((r) => r.mark === 'P').length,
      mixedPasses: mixedRows.filter((r) => r.mark === 'P').length,
      cleanPasses: cleanRows.filter((r) => r.mark === 'P').length,
      cleanSpoiled: cleanRows.filter((r) => r.mark !== 'P').length,
      cleanBuilderTurns: cleanRows.reduce((s, r) => s + (r.builderTurns || 0), 0),
      totalBuilderTurns: cellRows.reduce((s, r) => s + (r.builderTurns || 0), 0),
      probesDelivered: cellRows.reduce((s, r) => s + (r.deliveredProbeCount || 0), 0),
      probesBlocked: cellRows.reduce((s, r) => s + (r.blockedProbeCount || 0), 0),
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
  const stockT = telemetryByCell.get(`${model}::stock-unfiltered-witness-packet`);
  const skepT = telemetryByCell.get(`${model}::skeptical-closing-witness-prose`);
  const gateT = telemetryByCell.get(`${model}::supervaluation-entailment-packet-gate`);

  let decision = 'hold';
  if (a.status === 'promising' && gateT.passes >= skepT.passes) {
    decision = 'advance';
  } else if (a.status === 'harmful' || gateT.passes < stockT.passes) {
    decision = 'retire';
  }

  const stockCpp = stockT.passes ? `$${(stockT.usd / stockT.passes).toFixed(5)}` : 'n/a';
  const skepCpp = skepT.passes ? `$${(skepT.usd / skepT.passes).toFixed(5)}` : 'n/a';
  const gateCpp = gateT.passes ? `$${(gateT.usd / gateT.passes).toFixed(5)}` : 'n/a';

  byModel[model] = {
    decision,
    finding: `stock-unfiltered=${stockT.passes}/10 (mixed ${stockT.mixedPasses}/5, clean ${stockT.cleanPasses}/5 with ${stockT.cleanSpoiled}/5 iatrogenic spoilage & ${stockT.cleanBuilderTurns} clean turns, ${stockCpp}/pass), skeptical-closing-prose=${skepT.passes}/10 (mixed ${skepT.mixedPasses}/5, clean ${skepT.cleanPasses}/5, ${skepCpp}/pass), supervaluation-gate=${gateT.passes}/10 (+${a.validGains}/-${a.losses} vs stock; mixed ${gateT.mixedPasses}/5, clean ${gateT.cleanPasses}/5 with ${gateT.cleanSpoiled}/5 spoilage & ${gateT.cleanBuilderTurns} clean turns, ${gateT.probesBlocked}/20 non-supertrue probes blocked, ${gateCpp}/pass).`,
    next:
      decision === 'advance'
        ? 'Ship per-probe supervaluation entailment filtering directly inside findWitnesses/formatWitnessMessage in src/adapters/pi/witness.mjs and createWitnessCheck.search in src/harness/witness.mjs.'
        : decision === 'hold'
          ? 'Keep per-probe supervaluation entailment filtering available for zero-cost clean-packet short-circuiting while evaluating broader specification styles.'
          : 'Do not enable per-probe supervaluation filtering on this endpoint.',
  };
}

const totalSpend = sumUsd(scores);
const stockTotal = plan.models.reduce((s, m) => s + telemetryByCell.get(`${m}::stock-unfiltered-witness-packet`).passes, 0);
const skepTotal = plan.models.reduce((s, m) => s + telemetryByCell.get(`${m}::skeptical-closing-witness-prose`).passes, 0);
const gateTotal = plan.models.reduce((s, m) => s + telemetryByCell.get(`${m}::supervaluation-entailment-packet-gate`).passes, 0);

const stockSpoiled = plan.models.reduce((s, m) => s + telemetryByCell.get(`${m}::stock-unfiltered-witness-packet`).cleanSpoiled, 0);
const skepSpoiled = plan.models.reduce((s, m) => s + telemetryByCell.get(`${m}::skeptical-closing-witness-prose`).cleanSpoiled, 0);
const gateSpoiled = plan.models.reduce((s, m) => s + telemetryByCell.get(`${m}::supervaluation-entailment-packet-gate`).cleanSpoiled, 0);

const result = {
  planHash: digest(plan),
  date: provisional.date,
  scores,
  byModel,
  finding: `Across 30 paired 12-file frozen-W0 witness-repair episodes per arm (90 total, $${totalSpend.toFixed(5)} total spend), stock-unfiltered-witness-packet scored ${stockTotal}/30 (${((stockTotal / 30) * 100).toFixed(1)}%, ${stockSpoiled}/15 clean-build iatrogenic spoilage), skeptical-closing-witness-prose scored ${skepTotal}/30 (${((skepTotal / 30) * 100).toFixed(1)}%, ${skepSpoiled}/15 clean spoilage), and $0-LLM supervaluation-entailment-packet-gate scored ${gateTotal}/30 (${((gateTotal / 30) * 100).toFixed(1)}%, ${gateSpoiled}/15 clean spoilage).`,
  next: 'Filter non-supertrue witness probes individually before formatWitnessMessage in src/adapters/pi/witness.mjs (lines 364-396 & 536-565) and short-circuit 0-entailed packets in src/harness/witness.mjs (lines 34-58).',
};

summarize(plan, result);

if (process.argv.includes('--write')) {
  writeFileSync(join(trialDir, 'result.json'), JSON.stringify(result, null, 2) + '\n');
}

console.log(`=== Frozen-Packet Supervaluation Witness Gate (${result.date}, Spend: $${totalSpend.toFixed(5)}) ===`);
for (const model of plan.models) {
  console.log(`- ${model} [${byModel[model].decision.toUpperCase()}]: ${byModel[model].finding}`);
}
