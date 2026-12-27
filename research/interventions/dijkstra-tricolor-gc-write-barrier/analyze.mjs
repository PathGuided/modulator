import { existsSync, readFileSync } from 'node:fs';
import { checkPlan, digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { assessModels } from '../../trials/decisions.mjs';

const trialDir = new URL('./trials/incremental-write-barrier-and-ephemeron-liveness/', import.meta.url);
const plan = JSON.parse(readFileSync(new URL('./plan.json', trialDir), 'utf8'));
checkPlan(plan);

console.log('Study: dijkstra-tricolor-gc-write-barrier /', plan.id);
console.log('Plan SHA-256:', digest(plan));

const obsUrl = new URL('./observations.json', trialDir);
const resUrl = new URL('./result.json', trialDir);

if (!existsSync(obsUrl) || !existsSync(resUrl)) {
  console.log('Status: planned (no observations/result recorded yet).');
  process.exit(0);
}

const obs = JSON.parse(readFileSync(obsUrl, 'utf8'));
const result = JSON.parse(readFileSync(resUrl, 'utf8'));
const comparisons = summarize(plan, result);
const assessments = assessModels(plan, result, comparisons);

console.log(`Total Spend: $${sumUsd(obs.outcomes).toFixed(6)} / budget $${plan.budgetUsd.toFixed(2)}`);
console.log('\n=== Paired Comparisons (vs primary[0] = ' + plan.primary[0] + ') ===');
console.table(comparisons);

const vsAdvice = [];
for (const model of plan.models) {
  const advRow = result.scores.find(s => s.model === model && s.arm === 'incremental-liveness-safety-advice');
  const dijRow = result.scores.find(s => s.model === model && s.arm === 'dijkstra-tricolor-ephemeron-barrier');
  let gains = 0, validGains = 0, losses = 0;
  for (let i = 0; i < advRow.marks.length; i++) {
    if (advRow.marks[i] !== 'P' && dijRow.marks[i] === 'P') gains++;
    if (advRow.marks[i] === 'F' && dijRow.marks[i] === 'P') validGains++;
    if (advRow.marks[i] === 'P' && dijRow.marks[i] !== 'P') losses++;
  }
  vsAdvice.push({
    model,
    arm: 'dijkstra-tricolor-ephemeron-barrier',
    versus: 'incremental-liveness-safety-advice',
    advicePasses: advRow.marks.split('P').length - 1,
    passes: dijRow.marks.split('P').length - 1,
    gains,
    validGains,
    losses,
    adviceUsd: Number(advRow.usd.toFixed(5)),
    dijkstraUsd: Number(dijRow.usd.toFixed(5)),
  });
}
console.log('\n=== Active-Control Contrast Against incremental-liveness-safety-advice ===');
console.table(vsAdvice);

console.log('\n=== Per-Model Advancement Assessment (primary: direct vs dijkstra-tricolor-ephemeron-barrier) ===');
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
      black_to_white_lost: 0,
      mid_alloc_swept: 0,
      ephemeron_bug: 0,
      cycle_or_inc_fail: 0,
      gc_loop_or_throw: 0,
      cutoff: 0,
      invalid: 0,
    };
    for (const row of sub) {
      if (row.mark === 'P') counts.pass++;
      else if (row.mark === 'C') counts.cutoff++;
      else if (row.mark === 'I') counts.invalid++;
      else if (row.primaryFault === 'black_to_white_lost_object') counts.black_to_white_lost++;
      else if (row.primaryFault === 'mid_cycle_alloc_premature_sweep') counts.mid_alloc_swept++;
      else if (row.primaryFault === 'ephemeron_liveness_or_leak') counts.ephemeron_bug++;
      else if (row.primaryFault === 'cycle_or_incremental_failure') counts.cycle_or_inc_fail++;
      else counts.gc_loop_or_throw++;
    }
    taxonomy.push({ model, arm, ...counts, usd: Number(sumUsd(sub).toFixed(5)) });
  }
}
console.log('\n=== 4-Gate Incremental GC & Ephemeron Fault Breakdown Across All 90 Cells ===');
console.table(taxonomy);
