// Offline paired scorecard & failure-mode analyzer for Study BI-1:
//   fagan-grounded-review-delivery / multifile-fagan-correction-strip-and-source-grounding
import { existsSync, readFileSync } from 'node:fs';
import { assessModels } from '../../trials/decisions.mjs';
import { score } from '../../trials/paired.mjs';
import { digest, summarize } from '../../trials/registry.mjs';

const TRIAL_DIR = new URL('./trials/multifile-fagan-correction-strip-and-source-grounding/', import.meta.url);
const plan = JSON.parse(readFileSync(new URL('plan.json', TRIAL_DIR), 'utf8'));
console.log(`Study: fagan-grounded-review-delivery/${plan.id}`);
console.log(`planHash: ${digest(plan)}`);

const obsUrl = new URL('observations.json', TRIAL_DIR);
if (!existsSync(obsUrl)) {
  console.log('No observations.json yet (pre-execution state).');
  process.exit(0);
}

const obs = JSON.parse(readFileSync(obsUrl, 'utf8'));
const { outcomes } = obs;
const scored = score(plan, obs);

console.log('\n=== Overall Arm Summary ===');
for (const arm of Object.keys(plan.arms)) {
  const subset = outcomes.filter(o => o.arm === arm);
  const passes = subset.filter(o => o.mark === 'P').length;
  const cutoffs = subset.filter(o => o.mark === 'C').length;
  const usd = subset.reduce((s, o) => s + (o.usd ?? 0), 0);
  const bandAids = subset.filter(o => o.failureMode === 'local_bandaid_only').length;
  const phantoms = subset.filter(o => o.failureMode === 'phantom_finding_corruption').length;
  const meanTurns = (subset.reduce((s, o) => s + (o.turnsUsed ?? 0), 0) / subset.length).toFixed(2);
  console.log(
    `  ${arm.padEnd(32)} ${String(passes).padStart(2)}/${subset.length} (${((passes / subset.length) * 100).toFixed(1)}%)` +
    ` | usd=$${usd.toFixed(4)} | meanTurns=${meanTurns} | bandAids=${bandAids} | phantomCorrupt=${phantoms} | cutoffs=${cutoffs}`,
  );
}

console.log('\n=== Per-Model Paired Scorecard ===');
for (const m of plan.models) {
  console.log(`\nModel: ${m}`);
  for (const arm of Object.keys(plan.arms)) {
    const sub = outcomes.filter(o => o.model === m && o.arm === arm);
    const row = scored.scores.find(r => r.model === m && r.arm === arm);
    const passes = sub.filter(o => o.mark === 'P').length;
    const bandAids = sub.filter(o => o.failureMode === 'local_bandaid_only').length;
    const phantoms = sub.filter(o => o.failureMode === 'phantom_finding_corruption').length;
    const meanTurns = (sub.reduce((s, o) => s + (o.turnsUsed ?? 0), 0) / sub.length).toFixed(2);
    console.log(
      `  ${arm.padEnd(32)} ${passes}/${sub.length} [${row.marks}] | $${row.usd.toFixed(4)} | turns=${meanTurns} | bandAids=${bandAids} | phantomCorrupt=${phantoms}`,
    );
  }
}

const resUrl = new URL('result.json', TRIAL_DIR);
if (existsSync(resUrl)) {
  const res = JSON.parse(readFileSync(resUrl, 'utf8'));
  const comps = summarize(plan, res);
  const assessed = assessModels(plan, res, comps);
  console.log('\n=== Primary Paired Assessment (fagan-grounded-diagnosis-only vs stock-full-review-delivery) ===');
  for (const a of assessed) {
    console.log(`  ${a.model}: status=${a.status}, decision=${a.decision}, reasons=${a.reasons.join(', ') || 'meets all criteria'}`);
  }
}

console.log('\n=== Active-Control Contrast (fagan-grounded-diagnosis-only vs skeptical-correction-warning) ===');
for (const m of plan.models) {
  const ctrl = new Map(outcomes.filter(o => o.model === m && o.arm === 'skeptical-correction-warning').map(o => [o.task, o.mark]));
  const trt = new Map(outcomes.filter(o => o.model === m && o.arm === 'fagan-grounded-diagnosis-only').map(o => [o.task, o.mark]));
  let gains = 0;
  let losses = 0;
  for (const t of plan.tasks) {
    if (trt.get(t) === 'P' && ctrl.get(t) !== 'P') gains++;
    if (trt.get(t) !== 'P' && ctrl.get(t) === 'P') losses++;
  }
  console.log(`  ${m}: +${gains}/-${losses} (net ${gains - losses >= 0 ? '+' : ''}${gains - losses})`);
}
