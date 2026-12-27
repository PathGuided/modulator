// Offline paired scorecard & triage-telemetry analyzer for Study BZ-1:
//   tarjan-review-finding-dominator-triage / multifile-dominator-finding-collapse-vs-refusal
import { existsSync, readFileSync } from 'node:fs';
import { assessModels } from '../../trials/decisions.mjs';
import { score } from '../../trials/paired.mjs';
import { digest, summarize } from '../../trials/registry.mjs';

const TRIAL_DIR = new URL('./trials/multifile-dominator-finding-collapse-vs-refusal/', import.meta.url);
const plan = JSON.parse(readFileSync(new URL('plan.json', TRIAL_DIR), 'utf8'));
console.log(`Study: tarjan-review-finding-dominator-triage/${plan.id}`);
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
  const sub = outcomes.filter(o => o.arm === arm);
  const passes = sub.filter(o => o.mark === 'P').length;
  const cutoffs = sub.filter(o => o.mark === 'C').length;
  const usd = sub.reduce((s, o) => s + (o.usd ?? 0), 0);
  const triageUsd = sub.reduce((s, o) => s + (o.triageUsd ?? 0), 0);
  const rootsDropped = sub.filter(o => (o.independentRootsDroppedByTriage ?? 0) > 0).length;
  const callerShims = sub.filter(o => (o.downstreamBandAidShims ?? 0) > 0).length;
  const meanTurns = (sub.reduce((s, o) => s + (o.turnsUsed ?? 0), 0) / sub.length).toFixed(2);
  console.log(
    `  ${arm.padEnd(36)} ${String(passes).padStart(2)}/${sub.length} (${((passes / sub.length) * 100).toFixed(1)}%)` +
    ` | usd=$${usd.toFixed(4)} (triage=$${triageUsd.toFixed(4)}) | turns=${meanTurns} | rootsDropped=${rootsDropped} | callerShims=${callerShims} | cutoffs=${cutoffs}`,
  );
}

console.log('\n=== Stratified 3-Root (bz1-01..05) vs 4-Root > max:3 (bz1-06..10) Breakdown ===');
for (const [label, pred] of [['3-root (<= max:3)', t => /^bz1-0[1-5]/.test(t)], ['4-root (> max:3)', t => /^bz1-(0[6-9]|10)/.test(t)]]) {
  console.log(`  ${label}:`);
  for (const arm of Object.keys(plan.arms)) {
    const sub = outcomes.filter(o => o.arm === arm && pred(o.task));
    const passes = sub.filter(o => o.mark === 'P').length;
    const dropped = sub.filter(o => (o.independentRootsDroppedByTriage ?? 0) > 0).length;
    console.log(`    ${arm.padEnd(36)} ${passes}/${sub.length} | triageDroppedRoot=${dropped}/${sub.length}`);
  }
}

console.log('\n=== Per-Model Paired Scorecard ===');
for (const m of plan.models) {
  console.log(`\nModel: ${m}`);
  for (const arm of Object.keys(plan.arms)) {
    const sub = outcomes.filter(o => o.model === m && o.arm === arm);
    const row = scored.scores.find(r => r.model === m && r.arm === arm);
    const passes = sub.filter(o => o.mark === 'P').length;
    const triageUsd = sub.reduce((s, o) => s + (o.triageUsd ?? 0), 0);
    const rootsDropped = sub.filter(o => (o.independentRootsDroppedByTriage ?? 0) > 0).length;
    const callerShims = sub.filter(o => (o.downstreamBandAidShims ?? 0) > 0).length;
    const meanTurns = (sub.reduce((s, o) => s + (o.turnsUsed ?? 0), 0) / sub.length).toFixed(2);
    console.log(
      `  ${arm.padEnd(36)} ${passes}/${sub.length} [${row.marks}] | $${row.usd.toFixed(4)} (triage=$${triageUsd.toFixed(4)}) | turns=${meanTurns} | rootsDropped=${rootsDropped} | callerShims=${callerShims}`,
    );
  }
}

const resUrl = new URL('result.json', TRIAL_DIR);
if (existsSync(resUrl)) {
  const res = JSON.parse(readFileSync(resUrl, 'utf8'));
  const comps = summarize(plan, res);
  const assessed = assessModels(plan, res, comps);
  console.log('\n=== Primary Paired Assessment (tarjan-dominator-finding-collapse vs shipped-triage-findings-refusal) ===');
  for (const a of assessed) {
    console.log(`  ${a.model}: status=${a.status}, decision=${a.decision}, reasons=${a.reasons.join(', ') || 'meets all criteria'}`);
  }
}
