// Deterministic offline analysis for cauchy-metamorphic-witness/shared-c0-witnesses.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { score } from '../../trials/paired.mjs';
import { assessModels } from '../../trials/decisions.mjs';

const baseUrl = new URL('./trials/shared-c0-witnesses/', import.meta.url);
const plan = JSON.parse(readFileSync(new URL('./plan.json', baseUrl), 'utf8'));
const observations = JSON.parse(readFileSync(new URL('./observations.json', baseUrl), 'utf8'));
const result = JSON.parse(readFileSync(new URL('./result.json', baseUrl), 'utf8'));

assert.equal(observations.planHash, digest(plan), 'observations.json planHash mismatch');
assert.equal(result.planHash, digest(plan), 'result.json planHash mismatch');

const rescored = score(plan, observations);
assert.equal( isDeepStrictEqual(rescored.scores, result.scores), true, 'Rescored outcomes differ from result.scores');

const comparisons = summarize(plan, result);
const assessments = assessModels(plan, result, comparisons);

console.log('=== Cauchy Boundary-Anchored Metamorphic Witness: Paired Scorecard ===');
console.log(`Plan SHA-256: ${result.planHash}`);
console.log(`Total Trial Spend: $${sumUsd(result.scores).toFixed(4)} / $${plan.budgetUsd.toFixed(2)} budget`);
console.table(comparisons);

console.log('\n=== Per-Model Decision Threshold Assessment (vs pure-homogeneous-mr-witness) ===');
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

const strata = ['inductive-buggy', 'homogeneous-subspec-buggy', 'valid-control'];
const stratumRows = [];
for (const arm of Object.keys(plan.arms)) {
  const armObs = observations.outcomes.filter(o => o.arm === arm);
  const ind = armObs.filter(o => o.c0Category === 'inductive-buggy');
  const hom = armObs.filter(o => o.c0Category === 'homogeneous-subspec-buggy');
  const val = armObs.filter(o => o.c0Category === 'valid-control');
  stratumRows.push({
    arm,
    totalPasses: `${armObs.filter(o => o.mark === 'P').length}/${armObs.length}`,
    inductiveCatch: `${ind.filter(o => o.witnessTriggered).length}/${ind.length}`,
    inductiveRescued: `${ind.filter(o => o.rescued).length}/${ind.length}`,
    homogSubspecCatch: `${hom.filter(o => o.witnessTriggered).length}/${hom.length}`,
    homogSubspecRescued: `${hom.filter(o => o.rescued).length}/${hom.length}`,
    validFalseAlarms: `${val.filter(o => o.falseAlarm).length}/${val.length}`,
    validSpoiled: `${val.filter(o => o.spoiled).length}/${val.length}`,
    cutoffs: armObs.filter(o => o.mark === 'C').length,
    usd: Number(sumUsd(armObs).toFixed(4)),
  });
}
void strata;
console.log('\n=== Mechanism Decomposition Across Frozen C0 Fault Strata (Pooled Across 3 Models) ===');
console.table(stratumRows);
