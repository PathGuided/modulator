import { existsSync, readFileSync } from 'node:fs';
import { checkPlan, digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { assessModels } from '../../trials/decisions.mjs';

const trialDir = new URL('./trials/gf2-cyclic-and-quasigroup-error-detection/', import.meta.url);
const plan = JSON.parse(readFileSync(new URL('./plan.json', trialDir), 'utf8'));
checkPlan(plan);

console.log('Study: peterson-gf2-crc-polynomials /', plan.id);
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

// Secondary contrast vs error-detection-integrity-advice
const vsAdvice = [];
for (const model of plan.models) {
  const advRow = result.scores.find(s => s.model === model && s.arm === 'error-detection-integrity-advice');
  const petRow = result.scores.find(s => s.model === model && s.arm === 'peterson-gf2-unsigned-division');
  let gains = 0, validGains = 0, losses = 0;
  for (let i = 0; i < advRow.marks.length; i++) {
    if (advRow.marks[i] !== 'P' && petRow.marks[i] === 'P') gains++;
    if (advRow.marks[i] === 'F' && petRow.marks[i] === 'P') validGains++;
    if (advRow.marks[i] === 'P' && petRow.marks[i] !== 'P') losses++;
  }
  vsAdvice.push({
    model,
    arm: 'peterson-gf2-unsigned-division',
    versus: 'error-detection-integrity-advice',
    advicePasses: advRow.marks.split('P').length - 1,
    passes: petRow.marks.split('P').length - 1,
    gains,
    validGains,
    losses,
    adviceUsd: Number(advRow.usd.toFixed(5)),
    petersonUsd: Number(petRow.usd.toFixed(5)),
  });
}
console.log('\n=== Active-Control Contrast Against error-detection-integrity-advice ===');
console.table(vsAdvice);

console.log('\n=== Per-Model Advancement Assessment (primary: direct vs peterson-gf2-unsigned-division) ===');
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
      check_or_unsigned_fail: 0,
      algebraic_or_detection_fail: 0,
      runtime_throw: 0,
      vm_timeout: 0,
      cutoff: 0,
      invalid: 0,
    };
    for (const row of sub) {
      if (row.mark === 'P') counts.pass++;
      else if (row.mark === 'C') counts.cutoff++;
      else if (row.mark === 'I') counts.invalid++;
      else if (row.primaryFault === 'check_vector_or_unsigned_mismatch') counts.check_or_unsigned_fail++;
      else if (row.primaryFault === 'algebraic_or_error_detection_failure') counts.algebraic_or_detection_fail++;
      else if (row.primaryFault === 'vm_timeout') counts.vm_timeout++;
      else counts.runtime_throw++;
    }
    taxonomy.push({ model, arm, ...counts, usd: Number(sumUsd(sub).toFixed(5)) });
  }
}
console.log('\n=== 2-Gate Coding-Theory Fault Breakdown Across All 90 Cells ===');
console.table(taxonomy);
