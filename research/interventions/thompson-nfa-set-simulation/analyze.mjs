import { readFileSync } from 'node:fs';
import { checkPlan, digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { assessModels } from '../../trials/decisions.mjs';

const origDir = new URL('./trials/linear-frontier-vs-catastrophic-backtracking/', import.meta.url);
const origPlan = JSON.parse(readFileSync(new URL('./plan.json', origDir), 'utf8'));
const origRes = JSON.parse(readFileSync(new URL('./result.json', origDir), 'utf8'));
checkPlan(origPlan);
summarize(origPlan, origRes);

console.log('=== Prospective Trial: thompson-nfa-set-simulation /', origPlan.id, '===');
console.log('Plan SHA-256:', digest(origPlan));
console.log(`Status: ${origRes.decision} (${origRes.completed}/90 completed, knownUsd=$${origRes.knownUsd.toFixed(6)}, retainedUsd=$${origRes.retainedUsd.toFixed(6)}, budget=$${origPlan.budgetUsd.toFixed(2)})`);

const retDir = new URL('./trials/hy41-deepseek-retained/', import.meta.url);
const plan = JSON.parse(readFileSync(new URL('./plan.json', retDir), 'utf8'));
const obs = JSON.parse(readFileSync(new URL('./observations.json', retDir), 'utf8'));
const result = JSON.parse(readFileSync(new URL('./result.json', retDir), 'utf8'));

const comparisons = summarize(plan, result);
const assessments = assessModels(plan, result, comparisons);

console.log('\n=== Retained Complete-Route Trial: thompson-nfa-set-simulation /', plan.id, '===');
console.log('Plan SHA-256:', digest(plan));
console.log(`Retained Block Charges: $${sumUsd(obs.outcomes).toFixed(6)} (newUsd=$${result.newUsd.toFixed(2)})`);
console.log('\n=== Paired Comparisons (vs primary[0] = ' + plan.primary[0] + ') ===');
console.table(comparisons);

// Also compute paired gains/losses against `direct`
const vsDirect = [];
for (const model of plan.models) {
  const dMarks = result.scores.find(s => s.model === model && s.arm === 'direct').marks;
  for (const arm of ['redos-backtracking-advice', 'thompson-nfa-frontier']) {
    const row = result.scores.find(s => s.model === model && s.arm === arm);
    let gains = 0, validGains = 0, losses = 0;
    for (let i = 0; i < dMarks.length; i++) {
      if (dMarks[i] !== 'P' && row.marks[i] === 'P') gains++;
      if (dMarks[i] === 'F' && row.marks[i] === 'P') validGains++;
      if (dMarks[i] === 'P' && row.marks[i] !== 'P') losses++;
    }
    vsDirect.push({
      model,
      arm,
      versus: 'direct',
      directPasses: dMarks.split('P').length - 1,
      passes: row.marks.split('P').length - 1,
      gains,
      validGains,
      losses,
      usd: Number(row.usd.toFixed(5)),
    });
  }
}
console.log('\n=== Secondary Contrast Against Unguided direct ===');
console.table(vsDirect);

console.log('\n=== Per-Model Advancement Assessment (primary: redos-backtracking-advice vs thompson-nfa-frontier) ===');
console.table(assessments.map(r => ({
  model: r.model,
  controlPasses: r.controlPasses,
  passes: r.passes,
  validGains: r.validGains,
  losses: r.losses,
  improvedTasks: r.improvedTasks,
  controlCost: r.controlCost ? Number(r.controlCost.toFixed(5)) : null,
  costPerPass: r.costPerPass ? Number(r.costPerPass.toFixed(5)) : null,
  status: r.status,
  decision: r.decision,
  reasons: r.reasons.join('; '),
})));

const taxonomy = [];
for (const model of plan.models) {
  for (const arm of Object.keys(plan.arms)) {
    const sub = obs.outcomes.filter(o => o.model === model && o.arm === arm);
    const counts = { pass: 0, redos_timeout: 0, semantic_mismatch: 0, runtime_throw: 0, cutoff: 0, invalid: 0 };
    for (const row of sub) {
      if (row.mark === 'P') counts.pass++;
      else if (row.mark === 'C') counts.cutoff++;
      else if (row.mark === 'I') counts.invalid++;
      else if (row.primaryFault === 'redos_timeout') counts.redos_timeout++;
      else if (row.primaryFault === 'semantic_mismatch') counts.semantic_mismatch++;
      else counts.runtime_throw++;
    }
    const gate2Completed = sub.filter(row => Number.isFinite(row.gate2Ms)).length;
    taxonomy.push({ model, arm, gate2Completed, ...counts, usd: Number(sumUsd(sub).toFixed(5)) });
  }
}
console.log('\n=== Gate & Fault Breakdown Across 60 Complete-Route Cells ===');
console.table(taxonomy);
