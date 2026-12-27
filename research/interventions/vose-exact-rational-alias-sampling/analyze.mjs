import { existsSync, readFileSync } from 'node:fs';
import { checkPlan, digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { assessModels } from '../../trials/decisions.mjs';

const trialDir = new URL('./trials/scaled-integer-vose-walker-alias-tables/', import.meta.url);
const plan = JSON.parse(readFileSync(new URL('./plan.json', trialDir), 'utf8'));
checkPlan(plan);

console.log('Study: vose-exact-rational-alias-sampling /', plan.id);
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
  const advRow = result.scores.find(s => s.model === model && s.arm === 'constant-time-alias-sampling-advice');
  const vosRow = result.scores.find(s => s.model === model && s.arm === 'vose-scaled-integer-conservation');
  let gains = 0, validGains = 0, losses = 0;
  for (let i = 0; i < advRow.marks.length; i++) {
    if (advRow.marks[i] !== 'P' && vosRow.marks[i] === 'P') gains = gains + 1;
    if (advRow.marks[i] === 'F' && vosRow.marks[i] === 'P') validGains = validGains + 1;
    if (advRow.marks[i] === 'P' && vosRow.marks[i] !== 'P') losses = losses + 1;
  }
  vsAdvice.push({
    model,
    arm: 'vose-scaled-integer-conservation',
    versus: 'constant-time-alias-sampling-advice',
    advicePasses: advRow.marks.split('P').length - 1,
    passes: vosRow.marks.split('P').length - 1,
    gains,
    validGains,
    losses,
    adviceUsd: Number(advRow.usd.toFixed(5)),
    voseUsd: Number(vosRow.usd.toFixed(5)),
  });
}
console.log('\n=== Active-Control Contrast Against constant-time-alias-sampling-advice ===');
console.table(vsAdvice);

console.log('\n=== Per-Model Advancement Assessment (primary: direct vs vose-scaled-integer-conservation) ===');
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
      float_skew_drift: 0,
      zero_or_walker_drain: 0,
      slot_or_egress_type: 0,
      timeout_or_throw: 0,
      cutoff: 0,
      invalid: 0,
    };
    for (const row of sub) {
      if (row.mark === 'P') counts.pass = counts.pass + 1;
      else if (row.mark === 'C') counts.cutoff = counts.cutoff + 1;
      else if (row.mark === 'I') counts.invalid = counts.invalid + 1;
      else if (row.primaryFault === 'float_skew_conservation_drift') counts.float_skew_drift = counts.float_skew_drift + 1;
      else if (row.primaryFault === 'zero_weight_or_walker_drain_bug') counts.zero_or_walker_drain = counts.zero_or_walker_drain + 1;
      else if (row.primaryFault === 'slot_draw_or_egress_type_bug') counts.slot_or_egress_type = counts.slot_or_egress_type + 1;
      else counts.timeout_or_throw = counts.timeout_or_throw + 1;
    }
    taxonomy.push({ model, arm, ...counts, usd: Number(sumUsd(sub).toFixed(5)) });
  }
}
console.log('\n=== 4-Gate Scaled-Integer Vose Fault Breakdown Across All 90 Cells ===');
console.table(taxonomy);
