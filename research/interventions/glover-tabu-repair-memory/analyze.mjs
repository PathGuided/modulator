// Deterministic offline analysis for glover-tabu-repair-memory:
// Verifies both Trial 1 (`coupled-constraint-anti-oscillation`, free-running Turn 1 + inline spec)
// and Trial 2 (`code-only-turn2-oscillation`, controlled Turn-2 post-trap repair without inline spec cheat-sheet).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { score } from '../../trials/paired.mjs';
import { assessModels } from '../../trials/decisions.mjs';

const trialsUrl = new URL('./trials/', import.meta.url);

function verifyTrial(trialId) {
  const dirUrl = new URL(`./${trialId}/`, trialsUrl);
  const plan = JSON.parse(readFileSync(new URL('./plan.json', dirUrl), 'utf8'));
  const observations = JSON.parse(readFileSync(new URL('./observations.json', dirUrl), 'utf8'));
  const result = JSON.parse(readFileSync(new URL('./result.json', dirUrl), 'utf8'));

  assert.equal(observations.planHash, digest(plan), `${trialId}: observations.json planHash mismatch`);
  assert.equal(result.planHash, digest(plan), `${trialId}: result.json planHash mismatch`);
  const rescored = score(plan, observations);
  assert.equal(isDeepStrictEqual(rescored.scores, result.scores), true, `${trialId}: rescored scores mismatch`);
  const comparisons = summarize(plan, result);
  const assessments = assessModels(plan, result, comparisons);
  return { plan, observations, result, comparisons, assessments, usd: sumUsd(result.scores) };
}

const t1 = verifyTrial('coupled-constraint-anti-oscillation');
const t2 = verifyTrial('code-only-turn2-oscillation');

console.log(`=== Trial 1 (coupled-constraint-anti-oscillation — Inline Spec Free-Running): $${t1.usd.toFixed(4)} / $${t1.plan.budgetUsd.toFixed(2)} ===`);
console.table(t1.comparisons);

console.log(`\n=== Trial 2 (code-only-turn2-oscillation — Controlled Post-Trap Turn-2): $${t2.usd.toFixed(4)} / $${t2.plan.budgetUsd.toFixed(2)} ===`);
console.table(t2.comparisons);

console.log('\n=== Trial 2 Per-Model Decision Assessment (vs memoryless-charnov-failfast) ===');
console.table(t2.assessments.map(r => ({
  model: r.model,
  controlPasses: `${r.controlPasses}/${r.pairs}`,
  passes: `${r.passes}/${r.pairs}`,
  validGains: r.validGains,
  losses: r.losses,
  improvedTasks: r.improvedTasks,
  cutoffs: r.cutoffs,
  costRatio: r.controlCost && r.costPerPass ? Number((r.costPerPass / r.controlCost).toFixed(2)) : null,
  status: r.status,
  decision: r.decision,
})));

const oscRows = [];
for (const arm of Object.keys(t2.plan.arms)) {
  const armObs = t2.observations.outcomes.filter(o => o.arm === arm);
  const nonCut = armObs.filter(o => o.mark !== 'C' && o.mark !== 'I');
  const meanIn = Math.round(armObs.reduce((a, o) => a + (o.call?.input ?? 0), 0) / armObs.length);
  oscRows.push({
    arm,
    passes: `${armObs.filter(o => o.mark === 'P').length}/${armObs.length}`,
    reBrokeProbeA: `${nonCut.filter(o => o.oscillated2Cycle).length}/${nonCut.length}`,
    pure2CycleFlip: `${nonCut.filter(o => o.pure2CycleFlip).length}/${nonCut.length}`,
    passedBothProbes: `${nonCut.filter(o => o.passProbeA && o.passProbeB1).length}/${nonCut.length}`,
    meanInputTok: meanIn,
    cutoffs: armObs.filter(o => o.mark === 'C').length,
    usd: Number(sumUsd(armObs).toFixed(4)),
  });
}
console.log(`\n=== Trial 2 Glover 2-Cycle Oscillation & Token Decomposition (Combined Study Spend: $${(t1.usd + t2.usd).toFixed(4)} <= $0.16) ===`);
console.table(oscRows);
