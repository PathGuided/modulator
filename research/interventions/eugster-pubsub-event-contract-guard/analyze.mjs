import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { assessModels } from '../../trials/decisions.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'multifile-pubsub-subscriber-contract-slice');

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
      unitOnlyTunnelVision: cellRows.filter((r) => r.gradeStage === 'integration').length,
      hookDeliveries: cellRows.reduce((s, r) => s + (r.hookDeliveries || 0), 0),
      subscriberEdits: cellRows.reduce((s, r) => s + (r.subscriberEdits || 0), 0),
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
  const proseT = telemetryByCell.get(`${model}::matched-trigger-pubsub-prose`);
  const sliceT = telemetryByCell.get(`${model}::eugster-pubsub-subscriber-slice`);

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
    finding: `stock-edit-hook=${stockT.passes}/10 (${stockT.unitOnlyTunnelVision} green-unit-test tunnel-vision misses, ${stockT.subscriberEdits} subscriber edits, ${stockCpp}/pass), matched-pubsub-prose=${proseT.passes}/10 (${proseT.unitOnlyTunnelVision} misses, ${proseT.subscriberEdits} subscriber edits, ${proseCpp}/pass), eugster-subscriber-slice=${sliceT.passes}/10 (+${a.validGains}/-${a.losses} vs stock; ${sliceT.unitOnlyTunnelVision} misses, ${sliceT.subscriberEdits} subscriber edits, ${sliceCpp}/pass).`,
    next:
      decision === 'advance'
        ? 'Integrate $0-LLM (< 2ms) topic-mediated pub/sub subscriber contract slicing into onToolResult post-edit/write in src/adapters/pi/pi-hooks.mjs (lines 1596-1675).'
        : decision === 'hold'
          ? 'Keep topic-mediated pub/sub subscriber slicing behind build-role post-edit gating while expanding dynamic event-map coverage.'
          : 'Do not enable post-edit pub/sub subscriber slicing for this model route.',
  };
}

const totalSpend = sumUsd(scores);
const stockTotal = plan.models.reduce((s, m) => s + telemetryByCell.get(`${m}::stock-edit-hook`).passes, 0);
const proseTotal = plan.models.reduce((s, m) => s + telemetryByCell.get(`${m}::matched-trigger-pubsub-prose`).passes, 0);
const sliceTotal = plan.models.reduce((s, m) => s + telemetryByCell.get(`${m}::eugster-pubsub-subscriber-slice`).passes, 0);

const result = {
  planHash: digest(plan),
  date: provisional.date,
  scores,
  byModel,
  finding: `Across 30 paired 14-file zero-import-edge pub/sub ESM repository builds per arm (90 total, $${totalSpend.toFixed(5)} total spend), stock-edit-hook scored ${stockTotal}/30 (${((stockTotal / 30) * 100).toFixed(1)}%), matched-trigger-pubsub-prose scored ${proseTotal}/30 (${((proseTotal / 30) * 100).toFixed(1)}%), and $0-LLM eugster-pubsub-subscriber-slice scored ${sliceTotal}/30 (${((sliceTotal / 30) * 100).toFixed(1)}%).`,
  next: 'Wire buildPubSubSubscriberContractNote into onToolResult post-edit/write in src/adapters/pi/pi-hooks.mjs (lines 1596-1675, <= 4 deliveries/session deduplicated by (editedPath, topicKey)).',
};

summarize(plan, result);

if (process.argv.includes('--write')) {
  writeFileSync(join(trialDir, 'result.json'), JSON.stringify(result, null, 2) + '\n');
}

console.log(`=== Eugster Pub/Sub Subscriber Contract Guard (${result.date}, Spend: $${totalSpend.toFixed(5)}) ===`);
for (const model of plan.models) {
  console.log(`- ${model} [${byModel[model].decision.toUpperCase()}]: ${byModel[model].finding}`);
}
