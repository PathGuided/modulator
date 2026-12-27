// Deterministic offline analysis for petri-place-invariants/multi-token-workflow-conservation.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { score } from '../../trials/paired.mjs';
import { assessModels } from '../../trials/decisions.mjs';

const baseUrl = new URL('./trials/multi-token-workflow-conservation/', import.meta.url);
const plan = JSON.parse(readFileSync(new URL('./plan.json', baseUrl), 'utf8'));
const observations = JSON.parse(readFileSync(new URL('./observations.json', baseUrl), 'utf8'));
const result = JSON.parse(readFileSync(new URL('./result.json', baseUrl), 'utf8'));

assert.equal(observations.planHash, digest(plan), 'observations.json planHash mismatch');
assert.equal(result.planHash, digest(plan), 'result.json planHash mismatch');

const rescored = score(plan, observations);
assert.equal(isDeepStrictEqual(rescored.scores, result.scores), true, 'Rescored outcomes differ from result.scores');

const comparisons = summarize(plan, result);
const assessments = assessModels(plan, result, comparisons);

console.log('=== Petri Net Place Invariants: Paired Scorecard ===');
console.log(`Plan SHA-256: ${result.planHash}`);
console.log(`Total Trial Spend: $${sumUsd(result.scores).toFixed(4)} / $${plan.budgetUsd.toFixed(2)} budget`);
console.table(comparisons);

console.log('\n=== Per-Model Decision Threshold Assessment (vs workflow-consistency-advice) ===');
console.table(assessments.map(r => ({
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

const faultRows = [];
for (const arm of Object.keys(plan.arms)) {
  const armObs = observations.outcomes.filter(o => o.arm === arm);
  faultRows.push({
    arm,
    passes: `${armObs.filter(o => o.mark === 'P').length}/${armObs.length}`,
    pInvariantViolations: armObs.filter(o => o.primaryFault === 'p_invariant_violation').length,
    negativePlaces: armObs.filter(o => o.primaryFault === 'negative_place').length,
    runtimeThrows: armObs.filter(o => o.primaryFault === 'runtime_throw').length,
    transitionMismatches: armObs.filter(o => o.primaryFault === 'transition_mismatch').length,
    cutoffs: armObs.filter(o => o.mark === 'C').length,
    usd: Number(sumUsd(armObs).toFixed(4)),
  });
}
console.log('\n=== First failure per submission (800 traces per model per arm, 2,400 evaluations per pooled arm) ===');
console.table(faultRows);
