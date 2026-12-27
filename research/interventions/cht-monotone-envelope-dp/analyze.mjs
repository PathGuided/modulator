import { existsSync, readFileSync } from 'node:fs';
import { checkPlan, digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { assessModels } from '../../trials/decisions.mjs';

const trialDir = new URL('./trials/linear-convex-envelope-dynamic-programming/', import.meta.url);
const plan = JSON.parse(readFileSync(new URL('./plan.json', trialDir), 'utf8'));
checkPlan(plan);

console.log('Study: cht-monotone-envelope-dp /', plan.id);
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
  const advRow = result.scores.find(s => s.model === model && s.arm === 'global-dp-linear-scale-advice');
  const chtRow = result.scores.find(s => s.model === model && s.arm === 'cht-crossmul-lower-envelope');
  let gains = 0, validGains = 0, losses = 0;
  for (let i = 0; i < advRow.marks.length; i++) {
    if (advRow.marks[i] !== 'P' && chtRow.marks[i] === 'P') gains++;
    if (advRow.marks[i] === 'F' && chtRow.marks[i] === 'P') validGains++;
    if (advRow.marks[i] === 'P' && chtRow.marks[i] !== 'P') losses++;
  }
  vsAdvice.push({
    model,
    arm: 'cht-crossmul-lower-envelope',
    versus: 'global-dp-linear-scale-advice',
    advicePasses: advRow.marks.split('P').length - 1,
    passes: chtRow.marks.split('P').length - 1,
    gains,
    validGains,
    losses,
    adviceUsd: Number(advRow.usd.toFixed(5)),
    chtUsd: Number(chtRow.usd.toFixed(5)),
  });
}
console.log('\n=== Active-Control Contrast Against global-dp-linear-scale-advice ===');
console.table(vsAdvice);

console.log('\n=== Per-Model Advancement Assessment (primary: direct vs cht-crossmul-lower-envelope) ===');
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
      quadratic_timeout: 0,
      suboptimal_or_formula: 0,
      precision_or_colinear: 0,
      runtime_throw: 0,
      cutoff: 0,
      invalid: 0,
    };
    for (const row of sub) {
      if (row.mark === 'P') counts.pass++;
      else if (row.mark === 'C') counts.cutoff++;
      else if (row.mark === 'I') counts.invalid++;
      else if (row.primaryFault === 'quadratic_scale_timeout') counts.quadratic_timeout++;
      else if (row.primaryFault === 'suboptimal_or_formula_mismatch') counts.suboptimal_or_formula++;
      else if (row.primaryFault === 'precision_or_colinear_hull_bug') counts.precision_or_colinear++;
      else counts.runtime_throw++;
    }
    taxonomy.push({ model, arm, ...counts, usd: Number(sumUsd(sub).toFixed(5)) });
  }
}
console.log('\n=== 2-Gate Monotone CHT Fault Breakdown Across All 90 Cells ===');
console.table(taxonomy);
