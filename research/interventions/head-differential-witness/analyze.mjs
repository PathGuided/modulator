// Deterministic offline analysis for head-differential-witness:
// Verifies brownfield-v2-extensions (incomplete accounting record),
// hy41-deepseek-retained (60 retained assignments across HY4.1 Flash and DeepSeek V4.1, newUsd: 0),
// and mistral-brownfield-v2 (30 fresh prospective Mistral 5 Nano assignments).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { score } from '../../trials/paired.mjs';
import { assessModels } from '../../trials/decisions.mjs';

const trialsUrl = new URL('./trials/', import.meta.url);

function loadJson(rel) {
  return JSON.parse(readFileSync(new URL(rel, trialsUrl), 'utf8'));
}

// 1. Verify incomplete original 3-route run accounting
const origPlan = loadJson('./brownfield-v2-extensions/plan.json');
const origResult = loadJson('./brownfield-v2-extensions/result.json');
assert.equal(origResult.planHash, digest(origPlan));
assert.equal(origResult.decision, 'incomplete');
assert.equal(origResult.unknownCharges, 0);
assert.deepEqual(summarize(origPlan, origResult), []);

// 2. Verify retained HY4.1 Flash + DeepSeek V4.1 blocks
const retPlan = loadJson('./hy41-deepseek-retained/plan.json');
const retObs = loadJson('./hy41-deepseek-retained/observations.json');
const retResult = loadJson('./hy41-deepseek-retained/result.json');
assert.equal(retObs.planHash, digest(retPlan));
assert.equal(retResult.planHash, digest(retPlan));
assert.equal(retResult.newUsd, 0);
const retScored = score(retPlan, retObs);
assert.equal(isDeepStrictEqual(retScored.scores, retResult.scores), true);
assert.ok(Math.abs(sumUsd(retScored.scores) - origResult.retainedUsd) < 1e-9, 'retainedUsd accounting mismatch');
const retComps = summarize(retPlan, retResult);
const retAssessed = assessModels(retPlan, retResult, retComps);

// 3. Verify standalone prospective Mistral 5 Nano trial
const misPlan = loadJson('./mistral-brownfield-v2/plan.json');
const misObs = loadJson('./mistral-brownfield-v2/observations.json');
const misResult = loadJson('./mistral-brownfield-v2/result.json');
assert.equal(misObs.planHash, digest(misPlan));
assert.equal(misResult.planHash, digest(misPlan));
const misScored = score(misPlan, misObs);
assert.equal(isDeepStrictEqual(misScored.scores, misResult.scores), true);
const misComps = summarize(misPlan, misResult);
const misAssessed = assessModels(misPlan, misResult, misComps);

const allComps = [...retComps, ...misComps];
const allAssessed = [...retAssessed, ...misAssessed];
const allOutcomes = [...retObs.outcomes, ...misObs.outcomes];
const netStudyUsd = origResult.knownUsd + sumUsd(misScored.scores);

console.log('=== Git-HEAD Scope-Partitioned Differential Witness: Complete 3-Route Scorecard ===');
console.log(`Accounting: brownfield-v2-extensions knownUsd=$${origResult.knownUsd.toFixed(4)} (retained=$${origResult.retainedUsd.toFixed(4)}, newUsd=$0.0000) + mistral-brownfield-v2=$${sumUsd(misScored.scores).toFixed(4)} => Total Net Spend=$${netStudyUsd.toFixed(4)}`);
console.table(allComps);

console.log('\n=== Per-Model Decision Threshold Assessment (vs static-diff-preservation-gate) ===');
console.table(allAssessed.map(r => ({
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

const mechRows = [];
for (const arm of Object.keys(retPlan.arms)) {
  const armObs = allOutcomes.filter(o => o.arm === arm);
  const nonCutC1 = armObs.filter(o => o.call1LegacyFails >= 0);
  const c1LegacyBroken = nonCutC1.filter(o => o.call1LegacyFails > 0);
  // Cutoffs can carry the draft's grades even though no final module was accepted.
  const finals = armObs.filter(o => o.mark !== 'C');
  const verifierCutoffs = armObs.filter(o => o.mark === 'C' && o.callsUsed === 2);
  mechRows.push({
    arm,
    call1Pass: `${armObs.filter(o => o.call1Pass).length}/${armObs.length}`,
    finalPass: `${armObs.filter(o => o.mark === 'P').length}/${armObs.length}`,
    call1LegacyRegressed: `${c1LegacyBroken.length}/${nonCutC1.length}`,
    finalLegacyRegressed: `${finals.filter(o => o.finalLegacyFails > 0).length}/${finals.length}`,
    falseAlarms: armObs.filter(o => o.falseAlarm).length,
    rescued: armObs.filter(o => o.rescued).length,
    spoiled: armObs.filter(o => o.spoiled).length,
    cutoffs: armObs.filter(o => o.mark === 'C').length,
    verifierCutoffs: verifierCutoffs.length,
    passingDraftsAtVerifierCutoff: verifierCutoffs.filter(o => o.call1Pass).length,
    scoredUsd: Number(sumUsd(armObs).toFixed(4)),
  });
}
console.log('\n=== Brownfield Change-Blindness & Differential Spoilage Decomposition (Across All 3 Scored Routes) ===');
console.table(mechRows);

// Counterfactual only. The registered scorecard treats every length cutoff as C.
const fallbackRows = allAssessed.map(({ model }) => {
  const rows = allOutcomes.filter(o => o.model === model && o.arm === retPlan.primary[1]);
  const cutoffs = rows.filter(o => o.mark === 'C' && o.callsUsed === 2);
  const passes = rows.filter(o => o.mark === 'P').length;
  const recovered = cutoffs.filter(o => o.call1Pass).length;
  return {
    model,
    passes,
    passesWithDraftFallback: passes + recovered,
    failedDraftsAccepted: cutoffs.length - recovered,
  };
});
console.log('\n=== Hypothetical differential gate accepting drafts on verifier cutoff ===');
console.table(fallbackRows);
