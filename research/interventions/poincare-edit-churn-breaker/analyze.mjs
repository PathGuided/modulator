import { existsSync, readFileSync } from 'node:fs';
import { checkPlan, digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { assessModels } from '../../trials/decisions.mjs';

const trialDir = new URL('./trials/multiturn-multifile-churn-limit-cycle-breaker/', import.meta.url);
const plan = JSON.parse(readFileSync(new URL('./plan.json', trialDir), 'utf8'));
checkPlan(plan);

console.log('Study: poincare-edit-churn-breaker /', plan.id);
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

const vsNudge = [];
for (const model of plan.models) {
  const ndRow = result.scores.find(s => s.model === model && s.arm === 'generic-step-back-prose-nudge');
  const rdRow = result.scores.find(s => s.model === model && s.arm === 'poincare-neighbor-delta-radar');
  let gains = 0, validGains = 0, losses = 0;
  for (let i = 0; i < ndRow.marks.length; i++) {
    if (ndRow.marks[i] !== 'P' && rdRow.marks[i] === 'P') gains++;
    if (ndRow.marks[i] === 'F' && rdRow.marks[i] === 'P') validGains++;
    if (ndRow.marks[i] === 'P' && rdRow.marks[i] !== 'P') losses++;
  }
  vsNudge.push({
    model,
    arm: 'poincare-neighbor-delta-radar',
    versus: 'generic-step-back-prose-nudge',
    proseNudgePasses: ndRow.marks.split('P').length - 1,
    passes: rdRow.marks.split('P').length - 1,
    gains,
    validGains,
    losses,
    proseUsd: Number(ndRow.usd.toFixed(5)),
    radarUsd: Number(rdRow.usd.toFixed(5)),
  });
}
console.log('\n=== Active-Control Contrast Against generic-step-back-prose-nudge ===');
console.table(vsNudge);

console.log('\n=== Per-Model Advancement Assessment (primary: silent-churn-continuation vs poincare-neighbor-delta-radar) ===');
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
    breakdown.push({
      model,
      arm,
      pass: sub.filter(o => o.mark === 'P').length,
      publicFail: sub.filter(o => o.mark === 'F' && o.primaryFault === 'public_test_still_failing').length,
      blindBandaid: sub.filter(o => o.mark === 'F' && o.primaryFault === 'symptom_bandaid_failed_blind_integration').length,
      cutoffs: sub.filter(o => o.mark === 'C').length,
      meanTurns: Number((sub.reduce((a, o) => a + (o.turnsUsed ?? 0), 0) / sub.length).toFixed(2)),
      detectorFires: sub.reduce((a, o) => a + (o.detectorFires ?? 0), 0),
      collabVisited: sub.filter(o => o.visitedTrueCollaborator === true).length,
      usd: Number(sumUsd(sub).toFixed(5)),
    });
  }
}
console.log('\n=== Multi-Turn Stall-Detector Firing, Collaborator Discovery & Turn Breakdown ===');
console.table(breakdown);
