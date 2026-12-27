import { existsSync, readFileSync } from 'node:fs';
import { checkPlan, digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { assessModels } from '../../trials/decisions.mjs';

const trialDir = new URL('./trials/multifile-supervaluation-witness-spoilage-guard/', import.meta.url);
const plan = JSON.parse(readFileSync(new URL('./plan.json', trialDir), 'utf8'));
checkPlan(plan);

console.log('Study: witness-textual-entailment-guard /', plan.id);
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

const vsSkeptical = [];
for (const model of plan.models) {
  const skRow = result.scores.find(s => s.model === model && s.arm === 'skeptical-builder-closing-prose');
  const gateRow = result.scores.find(s => s.model === model && s.arm === 'supervaluation-entailment-witness-gate');
  let gains = 0, validGains = 0, losses = 0;
  for (let i = 0; i < skRow.marks.length; i++) {
    if (skRow.marks[i] !== 'P' && gateRow.marks[i] === 'P') gains++;
    if (skRow.marks[i] === 'F' && gateRow.marks[i] === 'P') validGains++;
    if (skRow.marks[i] === 'P' && gateRow.marks[i] !== 'P') losses++;
  }
  vsSkeptical.push({
    model,
    arm: 'supervaluation-entailment-witness-gate',
    versus: 'skeptical-builder-closing-prose',
    skepticalPasses: skRow.marks.split('P').length - 1,
    passes: gateRow.marks.split('P').length - 1,
    gains,
    validGains,
    losses,
    skepticalUsd: Number(skRow.usd.toFixed(5)),
    gateUsd: Number(gateRow.usd.toFixed(5)),
  });
}
console.log('\n=== Active-Control Contrast Against skeptical-builder-closing-prose ===');
console.table(vsSkeptical);

console.log('\n=== Per-Model Advancement Assessment (primary: stock-witness-delivery vs supervaluation-entailment-witness-gate) ===');
console.table(assessments.map(r => ({
  model: r.model,
  controlPasses: r.controlPasses,
  passes: r.passes,
  validGains: r.validGains,
  losses: r.losses,
  improvedTasks: r.improvedTasks,
  extraUsdPerAttempt: Number((r.extraUsdPerAttempt ?? 0).toFixed(5)),
  extraMeanMs: Math.round(r.extraMeanMs ?? 0),
  status: r.status,
  decision: r.decision,
  reasons: r.reasons.join('; '),
})));

const breakdown = [];
for (const model of plan.models) {
  for (const arm of Object.keys(plan.arms)) {
    const sub = obs.outcomes.filter(o => o.model === model && o.arm === arm);
    const row = {
      model,
      arm,
      pass: sub.filter(o => o.mark === 'P').length,
      validKept4: sub.filter(o => o.taskKind === 'valid_control' && o.mark === 'P').length,
      validSpoiled: sub.filter(o => o.taskKind === 'valid_control' && o.mark === 'F').length,
      buggyFixed6: sub.filter(o => o.taskKind !== 'valid_control' && o.mark === 'P').length,
      probesFound: sub.reduce((a, o) => a + (o.rawWitnessCount ?? 0), 0),
      probesDelivered: sub.reduce((a, o) => a + (o.deliveredWitnessCount ?? 0), 0),
      probesFiltered: sub.reduce((a, o) => a + (o.filteredWitnessCount ?? 0), 0),
      repairTurns: sub.reduce((a, o) => a + (o.builderTurns ?? 0), 0),
      cutoffs: sub.filter(o => o.mark === 'C').length,
      usd: Number(sumUsd(sub).toFixed(5)),
    };
    breakdown.push(row);
  }
}
console.log('\n=== Witness Delivery, Filtering, Spoilage & Repair Breakdown ===');
console.table(breakdown);
