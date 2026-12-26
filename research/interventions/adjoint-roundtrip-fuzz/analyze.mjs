// Offline mechanistic analyzer for adjoint-roundtrip-fuzz.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { summarize } from '../../trials/registry.mjs';
import { assessModels } from '../../trials/decisions.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const trialDir = join(here, 'trials', 'dual-codecs');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const obsPath = join(trialDir, 'observations.json');
const resPath = join(trialDir, 'result.json');

if (!existsSync(obsPath) || !existsSync(resPath)) {
  console.log('No completed trial observations yet for adjoint-roundtrip-fuzz/dual-codecs.');
  process.exit(0);
}

const obs = JSON.parse(readFileSync(obsPath, 'utf8'));
const result = JSON.parse(readFileSync(resPath, 'utf8'));
const comparisons = summarize(plan, result);
const assessments = assessModels(plan, result, comparisons);

console.log('=== Oracle-Free Adjoint Round-Trip & Canonical Idempotence Fuzzing (dual-codecs) ===');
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
  const turn1Pass = rows.filter(o => o.turn1Ok).length;
  const finalPass = rows.filter(o => o.mark === 'P').length;
  const triggered = rows.filter(o => o.gateTriggered).length;
  const trueCatches = rows.filter(o => !o.turn1Ok && o.gateTriggered).length;
  const falseAlarms = rows.filter(o => o.turn1Ok && o.gateTriggered).length;
  const rescues = rows.filter(o => !o.turn1Ok && o.mark === 'P').length;
  const spoils = rows.filter(o => o.turn1Ok && o.mark !== 'P').length;
  const cutoffs = rows.filter(o => o.mark === 'C').length;
  const calls = rows.reduce((a, r) => a + r.calls, 0);
  const usd = rows.reduce((a, r) => a + r.usd, 0);
  armAgg.push({
    arm,
    turn1Passes: `${turn1Pass}/${rows.length}`,
    finalPasses: `${finalPass}/${rows.length}`,
    gateTriggers: triggered,
    trueCatches,
    falseAlarms,
    falseAlarmRate: triggered ? `${((100 * falseAlarms) / triggered).toFixed(1)}%` : '0.0%',
    rescues,
    spoils,
    cutoffs,
    calls,
    usd: Number(usd.toFixed(5)),
    usdPerPass: finalPass ? Number((usd / finalPass).toFixed(5)) : null,
  });
}
console.log('\n=== Pooled Finish-Gate Diagnostics Across All 4 Models (40 jobs/arm) ===');
console.table(armAgg);

const byModelArm = [];
for (const model of plan.models) {
  for (const arm of Object.keys(plan.arms)) {
    const rows = obs.observations.filter(o => o.model === model && o.arm === arm);
    const turn1Pass = rows.filter(o => o.turn1Ok).length;
    const finalPass = rows.filter(o => o.mark === 'P').length;
    const triggered = rows.filter(o => o.gateTriggered).length;
    const trueCatches = rows.filter(o => !o.turn1Ok && o.gateTriggered).length;
    const falseAlarms = rows.filter(o => o.turn1Ok && o.gateTriggered).length;
    const rescues = rows.filter(o => !o.turn1Ok && o.mark === 'P').length;
    const spoils = rows.filter(o => o.turn1Ok && o.mark !== 'P').length;
    const usd = rows.reduce((a, r) => a + r.usd, 0);
    byModelArm.push({
      model,
      arm,
      turn1: `${turn1Pass}/10`,
      final: `${finalPass}/10`,
      triggers: triggered,
      trueCatches,
      falseAlarms,
      rescues,
      spoils,
      cutoffs: rows.filter(o => o.mark === 'C').length,
      calls: rows.reduce((a, r) => a + r.calls, 0),
      usd: Number(usd.toFixed(5)),
    });
  }
}
console.log('\n=== Per-Model x Arm Finish-Gate Breakdown ===');
console.table(byModelArm);
