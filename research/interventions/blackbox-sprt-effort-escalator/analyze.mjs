import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { assessModels } from '../../trials/decisions.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'blackbox-multifile-surprise-effort-escalation');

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
      meanEscalatedTurns: cellRows.reduce((s, r) => s + (r.escalatedTurns || 0), 0) / cellRows.length,
      meanReasoningTokens: cellRows.reduce((s, r) => s + (r.reasoningTokens || 0), 0) / cellRows.length,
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
  const lowT = telemetryByCell.get(`${model}::shipped-static-build-effort`);
  const elevT = telemetryByCell.get(`${model}::static-elevated-all-turns`);
  const waldT = telemetryByCell.get(`${model}::wald-surprise-effort-escalator`);

  let decision = 'hold';
  if (a.status === 'promising' && waldT.passes >= elevT.passes) {
    decision = 'advance';
  } else if (a.status === 'harmful' || waldT.passes < lowT.passes) {
    decision = 'retire';
  }

  const lowCpp = lowT.passes ? `$${(lowT.usd / lowT.passes).toFixed(5)}` : 'n/a';
  const elevCpp = elevT.passes ? `$${(elevT.usd / elevT.passes).toFixed(5)}` : 'n/a';
  const waldCpp = waldT.passes ? `$${(waldT.usd / waldT.passes).toFixed(5)}` : 'n/a';

  const cotVsElev =
    elevT.meanReasoningTokens > 0
      ? `${(((waldT.meanReasoningTokens - elevT.meanReasoningTokens) / elevT.meanReasoningTokens) * 100).toFixed(1)}%`
      : '0.0%';

  byModel[model] = {
    decision,
    finding: `shipped-static-low=${lowT.passes}/8 (${lowCpp}/pass, ${Math.round(lowT.meanReasoningTokens)} CoT tok), static-elevated=${elevT.passes}/8 (${elevCpp}/pass, ${Math.round(elevT.meanReasoningTokens)} CoT tok), wald-sprt-escalator=${waldT.passes}/8 (+${a.validGains}/-${a.losses} vs static-low, ${waldCpp}/pass, ${Math.round(waldT.meanReasoningTokens)} CoT tok [${cotVsElev} vs static-elevated], ${waldT.meanEscalatedTurns.toFixed(1)}/${waldT.meanTurns.toFixed(1)} escalated turns).`,
    next:
      decision === 'advance'
        ? 'Wire createWaldSurpriseEscalator into src/config/family-policy.mjs and src/harness/session.mjs for multi-file build turns.'
        : decision === 'hold'
          ? 'Retain static family-policy build effort or test on larger >20-file holdout repositories before enabling dynamic SPRT escalation.'
          : 'Do not escalate reasoning effort above low on this endpoint; preserve static family-policy ceiling (e.g. mistral-build-max-low #499).',
  };
}

const totalSpend = sumUsd(scores);
const lowTotal = plan.models.reduce((s, m) => s + telemetryByCell.get(`${m}::shipped-static-build-effort`).passes, 0);
const elevTotal = plan.models.reduce((s, m) => s + telemetryByCell.get(`${m}::static-elevated-all-turns`).passes, 0);
const waldTotal = plan.models.reduce((s, m) => s + telemetryByCell.get(`${m}::wald-surprise-effort-escalator`).passes, 0);

const result = {
  planHash: digest(plan),
  date: provisional.date,
  scores,
  byModel,
  finding: `Across 24 paired 13-file black-box multi-turn sessions per arm (72 total, $${totalSpend.toFixed(5)} spend), shipped-static-build-effort scored ${lowTotal}/24 (${((lowTotal / 24) * 100).toFixed(1)}%), static-elevated-all-turns scored ${elevTotal}/24 (${((elevTotal / 24) * 100).toFixed(1)}%), and $0-LLM wald-surprise-effort-escalator scored ${waldTotal}/24 (${((waldTotal / 24) * 100).toFixed(1)}%).`,
  next: 'Adopt per-family Wald diagnostic-surprise effort escalation in src/harness/session.mjs only on model families whose higher effort gear avoids reasoning-bloat degradation.',
};

summarize(plan, result);

if (process.argv.includes('--write')) {
  writeFileSync(join(trialDir, 'result.json'), JSON.stringify(result, null, 2) + '\n');
}

console.log(`=== Black-Box Wald SPRT Effort Escalator (${result.date}, Spend: $${totalSpend.toFixed(5)}) ===`);
for (const model of plan.models) {
  console.log(`- ${model} [${byModel[model].decision.toUpperCase()}]: ${byModel[model].finding}`);
}
