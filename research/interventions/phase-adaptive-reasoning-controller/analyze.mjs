import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { assessModels } from '../../trials/decisions.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'multiturn-discovery-vs-synthesis-effort-control');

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
      elapsedMs,
      meanTurns: cellRows.reduce((s, r) => s + r.turns, 0) / cellRows.length,
      meanElevatedTurns: cellRows.reduce((s, r) => s + r.elevatedTurns, 0) / cellRows.length,
      meanReasoningTokens: cellRows.reduce((s, r) => s + (r.reasoningTokens || 0), 0) / cellRows.length,
    });
  }
}

// Build provisional result to compute exact registry comparisons & assessModels status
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
  const floorT = telemetryByCell.get(`${model}::static-floor-effort`);
  const elevT = telemetryByCell.get(`${model}::static-elevated-effort`);
  const schmittT = telemetryByCell.get(`${model}::schmitt-phase-adaptive-effort`);

  let decision = 'hold';
  if (a.status === 'promising' && schmittT.passes >= elevT.passes) {
    decision = 'advance';
  } else if (a.status === 'harmful' || schmittT.passes < floorT.passes) {
    decision = 'retire';
  }

  const floorCpp = floorT.passes ? `$${(floorT.usd / floorT.passes).toFixed(5)}` : 'n/a (0 passes)';
  const elevCpp = elevT.passes ? `$${(elevT.usd / elevT.passes).toFixed(5)}` : 'n/a (0 passes)';
  const schmittCpp = schmittT.passes ? `$${(schmittT.usd / schmittT.passes).toFixed(5)}` : 'n/a (0 passes)';

  const cotDeltaVsElev =
    elevT.meanReasoningTokens > 0
      ? `${(((schmittT.meanReasoningTokens - elevT.meanReasoningTokens) / elevT.meanReasoningTokens) * 100).toFixed(1)}%`
      : '0.0%';

  byModel[model] = {
    decision,
    finding: `static-floor=${floorT.passes}/8 (${floorCpp}/pass, ${Math.round(floorT.meanReasoningTokens)} CoT tok), static-elevated=${elevT.passes}/8 (${elevCpp}/pass, ${Math.round(elevT.meanReasoningTokens)} CoT tok), schmitt-adaptive=${schmittT.passes}/8 (+${a.validGains}/-${a.losses} vs floor, ${schmittCpp}/pass, ${Math.round(schmittT.meanReasoningTokens)} CoT tok [${cotDeltaVsElev} vs static-elevated], ${schmittT.meanElevatedTurns.toFixed(1)}/${schmittT.meanTurns.toFixed(1)} elevated turns).`,
    next:
      decision === 'advance'
        ? 'Wire createPhaseAdaptiveController into src/config/family-policy.mjs and src/harness/session.mjs for build turns.'
        : decision === 'hold'
          ? 'Retain static family-policy build effort or validate on larger >15-turn holdout builds before enabling dynamic phase switching.'
          : 'Do not enable phase-adaptive effort switching on this endpoint; keep static family-policy effort.',
  };
}

const totalSpend = sumUsd(scores);
const floorTotal = plan.models.reduce((s, m) => s + telemetryByCell.get(`${m}::static-floor-effort`).passes, 0);
const elevTotal = plan.models.reduce((s, m) => s + telemetryByCell.get(`${m}::static-elevated-effort`).passes, 0);
const schmittTotal = plan.models.reduce((s, m) => s + telemetryByCell.get(`${m}::schmitt-phase-adaptive-effort`).passes, 0);

const result = {
  planHash: digest(plan),
  date: provisional.date,
  scores,
  byModel,
  finding: `Across 24 paired multi-file multi-turn sessions per arm (72 total, $${totalSpend.toFixed(5)} total spend), static-floor-effort scored ${floorTotal}/24 (${((floorTotal / 24) * 100).toFixed(1)}%), static-elevated-effort scored ${elevTotal}/24 (${((elevTotal / 24) * 100).toFixed(1)}%), and $0-LLM schmitt-phase-adaptive-effort scored ${schmittTotal}/24 (${((schmittTotal / 24) * 100).toFixed(1)}%).`,
  next: 'Integrate Schmitt-trigger phase-adaptive effort gating into src/harness/session.mjs and src/config/family-policy.mjs for routes that advance or save discovery-turn reasoning tokens without accuracy loss.',
};

summarize(plan, result);

if (process.argv.includes('--write')) {
  writeFileSync(join(trialDir, 'result.json'), JSON.stringify(result, null, 2) + '\n');
}

console.log(`=== Phase-Adaptive Reasoning Controller (${result.date}, Spend: $${totalSpend.toFixed(5)}) ===`);
for (const model of plan.models) {
  console.log(`- ${model} [${byModel[model].decision.toUpperCase()}]: ${byModel[model].finding}`);
}
