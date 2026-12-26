// Offline mechanistic analyzer for clean-room-oracle-fuzz.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { summarize } from '../../trials/registry.mjs';
import { assessModels } from '../../trials/decisions.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const trialDir = join(here, 'trials', 'post-build-witness');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const obsPath = join(trialDir, 'observations.json');
const resPath = join(trialDir, 'result.json');

if (!existsSync(obsPath) || !existsSync(resPath)) {
  console.log('No completed trial observations yet for clean-room-oracle-fuzz/post-build-witness.');
  process.exit(0);
}

const obs = JSON.parse(readFileSync(obsPath, 'utf8'));
const result = JSON.parse(readFileSync(resPath, 'utf8'));
const comparisons = summarize(plan, result);
const assessments = assessModels(plan, result, comparisons);

console.log('=== Clean-Room Reference-Oracle Differential Witness (post-build-witness) ===');
console.table(comparisons);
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

const armAgg = [];
for (const arm of Object.keys(plan.arms)) {
  const rows = obs.observations.filter(o => o.arm === arm);
  const buggy = rows.filter(o => o.isBuggyCandidate);
  const clean = rows.filter(o => !o.isBuggyCandidate);
  const validWit = rows.filter(o => o.validWitness).length;
  const bugTriggers = buggy.filter(o => o.validWitness && o.witnessTriggered).length;
  const rescues = buggy.filter(o => o.mark === 'P').length;
  const falseAlarms = clean.filter(o => o.validWitness && o.witnessTriggered).length;
  const spoils = clean.filter(o => o.mark !== 'P').length;
  const totalPasses = rows.filter(o => o.mark === 'P').length;
  const totalCalls = rows.reduce((a, r) => a + r.calls, 0);
  const totalUsd = rows.reduce((a, r) => a + r.usd, 0);
  armAgg.push({
    arm,
    passes: `${totalPasses}/${rows.length}`,
    callableWitnesses: `${validWit}/${rows.length}`,
    bugTriggers: `${bugTriggers}/${buggy.length}`,
    bugRescues: `${rescues}/${buggy.length}`,
    cleanFalseAlarms: `${falseAlarms}/${clean.length}`,
    cleanSpoils: `${spoils}/${clean.length}`,
    calls: totalCalls,
    usd: Number(totalUsd.toFixed(5)),
    usdPerPass: totalPasses ? Number((totalUsd / totalPasses).toFixed(5)) : null,
  });
}
console.log('\n=== Pooled Witness Diagnostics Across All 4 Models (48 jobs/arm: 36 buggy + 12 valid controls) ===');
console.table(armAgg);

const byModelArm = [];
for (const model of plan.models) {
  for (const arm of Object.keys(plan.arms)) {
    const rows = obs.observations.filter(o => o.model === model && o.arm === arm);
    const buggy = rows.filter(o => o.isBuggyCandidate);
    const clean = rows.filter(o => !o.isBuggyCandidate);
    const passes = rows.filter(o => o.mark === 'P').length;
    const usd = rows.reduce((a, r) => a + r.usd, 0);
    byModelArm.push({
      model,
      arm,
      passes: `${passes}/12`,
      bugTriggers: `${buggy.filter(o => o.validWitness && o.witnessTriggered).length}/9`,
      bugRescues: `${buggy.filter(o => o.mark === 'P').length}/9`,
      falseAlarms: `${clean.filter(o => o.validWitness && o.witnessTriggered).length}/3`,
      spoils: `${clean.filter(o => o.mark !== 'P').length}/3`,
      cutoffs: rows.filter(o => o.mark === 'C').length,
      calls: rows.reduce((a, r) => a + r.calls, 0),
      usd: Number(usd.toFixed(5)),
    });
  }
}
console.log('\n=== Per-Model x Arm Witness Breakdown ===');
console.table(byModelArm);
