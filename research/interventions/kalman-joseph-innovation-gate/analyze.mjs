import { existsSync, readFileSync } from 'node:fs';
import { checkPlan, digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { assessModels } from '../../trials/decisions.mjs';

const trialDir = new URL('./trials/joseph-covariance-and-mahalanobis-outlier-fusion/', import.meta.url);
const plan = JSON.parse(readFileSync(new URL('./plan.json', trialDir), 'utf8'));
checkPlan(plan);

console.log('Study: kalman-joseph-innovation-gate /', plan.id);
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
  const advRow = result.scores.find(s => s.model === model && s.arm === 'kalman-numerical-stability-advice');
  const josRow = result.scores.find(s => s.model === model && s.arm === 'joseph-stabilized-mahalanobis-filter');
  let gains = 0, validGains = 0, losses = 0;
  for (let i = 0; i < advRow.marks.length; i++) {
    if (advRow.marks[i] !== 'P' && josRow.marks[i] === 'P') gains = gains + 1;
    if (advRow.marks[i] === 'F' && josRow.marks[i] === 'P') validGains = validGains + 1;
    if (advRow.marks[i] === 'P' && josRow.marks[i] !== 'P') losses = losses + 1;
  }
  vsAdvice.push({
    model,
    arm: 'joseph-stabilized-mahalanobis-filter',
    versus: 'kalman-numerical-stability-advice',
    advicePasses: advRow.marks.split('P').length - 1,
    passes: josRow.marks.split('P').length - 1,
    gains,
    validGains,
    losses,
    adviceUsd: Number(advRow.usd.toFixed(5)),
    josephUsd: Number(josRow.usd.toFixed(5)),
  });
}
console.log('\n=== Active-Control Contrast Against kalman-numerical-stability-advice ===');
console.table(vsAdvice);

console.log('\n=== Per-Model Advancement Assessment (primary: direct vs joseph-stabilized-mahalanobis-filter) ===');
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
      non_psd_or_asym: 0,
      outlier_or_dropout: 0,
      fusion_dynamics: 0,
      stream_or_throw: 0,
      cutoff: 0,
      invalid: 0,
    };
    for (const row of sub) {
      if (row.mark === 'P') counts.pass = counts.pass + 1;
      else if (row.mark === 'C') counts.cutoff = counts.cutoff + 1;
      else if (row.mark === 'I') counts.invalid = counts.invalid + 1;
      else if (row.primaryFault === 'non_psd_or_asymmetric_cov') counts.non_psd_or_asym = counts.non_psd_or_asym + 1;
      else if (row.primaryFault === 'outlier_or_dropout_gate_bug') counts.outlier_or_dropout = counts.outlier_or_dropout + 1;
      else if (row.primaryFault === 'fusion_dynamics_mismatch') counts.fusion_dynamics = counts.fusion_dynamics + 1;
      else counts.stream_or_throw = counts.stream_or_throw + 1;
    }
    taxonomy.push({ model, arm, ...counts, usd: Number(sumUsd(sub).toFixed(5)) });
  }
}
console.log('\n=== 4-Gate Kalman Joseph & Mahalanobis Fault Breakdown Across All 90 Cells ===');
console.table(taxonomy);
