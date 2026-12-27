import { readFileSync } from 'node:fs';
import { checkPlan, digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { assessModels } from '../../trials/decisions.mjs';

const origDir = new URL('./trials/write-skew-and-phantom-serialization/', import.meta.url);
const origPlan = JSON.parse(readFileSync(new URL('./plan.json', origDir), 'utf8'));
const origRes = JSON.parse(readFileSync(new URL('./result.json', origDir), 'utf8'));
checkPlan(origPlan);
summarize(origPlan, origRes);

console.log('=== Prospective Trial: cahill-ssi-rw-antidependency /', origPlan.id, '===');
console.log('Plan SHA-256:', digest(origPlan));
console.log(`Status: ${origRes.decision} (${origRes.completed}/90 completed, knownUsd=$${origRes.knownUsd.toFixed(6)}, retainedUsd=$${origRes.retainedUsd.toFixed(6)}, budget=$${origPlan.budgetUsd.toFixed(2)})`);

const retDir = new URL('./trials/hy41-deepseek-retained/', import.meta.url);
const plan = JSON.parse(readFileSync(new URL('./plan.json', retDir), 'utf8'));
const obs = JSON.parse(readFileSync(new URL('./observations.json', retDir), 'utf8'));
const result = JSON.parse(readFileSync(new URL('./result.json', retDir), 'utf8'));

const comparisons = summarize(plan, result);
const assessments = assessModels(plan, result, comparisons);

console.log('\n=== Retained Complete-Route Trial: cahill-ssi-rw-antidependency /', plan.id, '===');
console.log('Plan SHA-256:', digest(plan));
console.log(`Retained Block Charges: $${sumUsd(obs.outcomes).toFixed(6)} (newUsd=$${result.newUsd.toFixed(2)})`);
console.log('\n=== Paired Comparisons (vs primary[0] = ' + plan.primary[0] + ') ===');
console.table(comparisons);

// Secondary active-control contrast: kung-cahill-rw-ssi-validator vs serializable-isolation-advice
const vsAdvice = [];
for (const model of plan.models) {
  const advRow = result.scores.find(s => s.model === model && s.arm === 'serializable-isolation-advice');
  const cahRow = result.scores.find(s => s.model === model && s.arm === 'kung-cahill-rw-ssi-validator');
  let gains = 0, validGains = 0, losses = 0;
  for (let i = 0; i < advRow.marks.length; i++) {
    if (advRow.marks[i] !== 'P' && cahRow.marks[i] === 'P') gains++;
    if (advRow.marks[i] === 'F' && cahRow.marks[i] === 'P') validGains++;
    if (advRow.marks[i] === 'P' && cahRow.marks[i] !== 'P') losses++;
  }
  vsAdvice.push({
    model,
    arm: 'kung-cahill-rw-ssi-validator',
    versus: 'serializable-isolation-advice',
    advicePasses: advRow.marks.split('P').length - 1,
    passes: cahRow.marks.split('P').length - 1,
    gains,
    validGains,
    losses,
    adviceUsd: Number(advRow.usd.toFixed(5)),
    cahillUsd: Number(cahRow.usd.toFixed(5)),
    costRatio: Number((cahRow.usd / advRow.usd).toFixed(3)),
  });
}
console.log('\n=== Active-Control Contrast Against serializable-isolation-advice ===');
console.table(vsAdvice);

console.log('\n=== Per-Model Advancement Assessment (primary: direct vs kung-cahill-rw-ssi-validator) ===');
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
    const counts = {
      pass: 0,
      write_skew: 0,
      phantom_skew: 0,
      coarse_lock_abort: 0,
      snapshot_bug: 0,
      runtime_throw: 0,
      cutoff: 0,
      invalid: 0,
    };
    for (const row of sub) {
      if (row.mark === 'P') counts.pass++;
      else if (row.mark === 'C') counts.cutoff++;
      else if (row.mark === 'I') counts.invalid++;
      else if (row.primaryFault === 'write_skew_escaped') counts.write_skew++;
      else if (row.primaryFault === 'phantom_skew_escaped') counts.phantom_skew++;
      else if (row.primaryFault === 'false_abort_coarse_lock') counts.coarse_lock_abort++;
      else if (row.primaryFault === 'snapshot_or_forwarding') counts.snapshot_bug++;
      else counts.runtime_throw++;
    }
    taxonomy.push({ model, arm, ...counts, usd: Number(sumUsd(sub).toFixed(5)) });
  }
}
console.log('\n=== 4-Gate Isolation & Concurrency Fault Breakdown Across 60 Complete-Route Cells ===');
console.table(taxonomy);
