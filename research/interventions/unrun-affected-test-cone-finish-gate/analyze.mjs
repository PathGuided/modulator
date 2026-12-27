// Offline paired scorecard & RDEPS test-cone telemetry analyzer for Study BT-2:
//   unrun-affected-test-cone-finish-gate / multifile-rdeps-affected-test-cone-vs-full-suite
import { existsSync, readFileSync } from 'node:fs';
import { assessModels } from '../../trials/decisions.mjs';
import { score } from '../../trials/paired.mjs';
import { digest, summarize } from '../../trials/registry.mjs';

const TRIAL_DIR = new URL('./trials/multifile-rdeps-affected-test-cone-vs-full-suite/', import.meta.url);
const plan = JSON.parse(readFileSync(new URL('plan.json', TRIAL_DIR), 'utf8'));
console.log(`Study: unrun-affected-test-cone-finish-gate/${plan.id}`);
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
  const meanTurns = (sub.reduce((s, o) => s + (o.turnsUsed ?? 0), 0) / sub.length).toFixed(2);
  const finishHolds = sub.filter(o => o.finishRefused).length;
  const leafRows = sub.filter(o => o.taskKind === 'isolated-leaf');
  const leafFalseHolds = leafRows.filter(o => o.finishRefused).length;
  const zeroUnrunFalseHolds = sub.filter(o => o.leafFalseRefusal).length;
  const sharedRows = sub.filter(o => o.taskKind === 'shared-upstream');
  const sharedPasses = sharedRows.filter(o => o.mark === 'P').length;
  const unrunDownstreamFails = sub.filter(o => o.failureMode === 'unrun_downstream_suite_broken').length;
  console.log(
    `  ${arm.padEnd(38)} ${String(passes).padStart(2)}/${sub.length} (${((passes / sub.length) * 100).toFixed(1)}%)` +
    ` | shared=${sharedPasses}/${sharedRows.length} | usd=$${usd.toFixed(4)} | turns=${meanTurns} | holds=${finishHolds}` +
    ` | leafFalseHolds=${leafFalseHolds}/${leafRows.length} (totalZeroUnrunHolds=${zeroUnrunFalseHolds}) | downstreamBroken=${unrunDownstreamFails} | cutoffs=${cutoffs}`,
  );
}

console.log('\n=== Per-Model Paired Scorecard ===');
for (const m of plan.models) {
  console.log(`\nModel: ${m}`);
  for (const arm of Object.keys(plan.arms)) {
    const sub = outcomes.filter(o => o.model === m && o.arm === arm);
    const row = scored.scores.find(r => r.model === m && r.arm === arm);
    const passes = sub.filter(o => o.mark === 'P').length;
    const meanTurns = (sub.reduce((s, o) => s + (o.turnsUsed ?? 0), 0) / sub.length).toFixed(2);
    const leafFalseHolds = sub.filter(o => o.taskKind === 'isolated-leaf' && o.finishRefused).length;
    const unrunDownstreamFails = sub.filter(o => o.failureMode === 'unrun_downstream_suite_broken').length;
    console.log(
      `  ${arm.padEnd(38)} ${passes}/${sub.length} [${row.marks}] | $${row.usd.toFixed(4)} | turns=${meanTurns} | leafFalseHolds=${leafFalseHolds}/3 | downstreamBroken=${unrunDownstreamFails}`,
    );
  }
}

const resUrl = new URL('result.json', TRIAL_DIR);
if (existsSync(resUrl)) {
  const res = JSON.parse(readFileSync(resUrl, 'utf8'));
  const comps = summarize(plan, res);
  const assessed = assessModels(plan, res, comps);
  console.log('\n=== Primary Paired Assessment (rothermel-rdeps-unrun-test-cone-gate vs stock-any-green-check-finishes) ===');
  for (const a of assessed) {
    console.log(`  ${a.model}: status=${a.status}, decision=${a.decision}, reasons=${a.reasons.join(', ') || 'meets all criteria'}`);
  }
}

console.log('\n=== Active-Control Contrast (rothermel-rdeps-unrun-test-cone-gate vs unconditional-full-suite-prose-gate) ===');
for (const m of plan.models) {
  const ctrl = new Map(outcomes.filter(o => o.model === m && o.arm === 'unconditional-full-suite-prose-gate').map(o => [o.task, o.mark]));
  const trt = new Map(outcomes.filter(o => o.model === m && o.arm === 'rothermel-rdeps-unrun-test-cone-gate').map(o => [o.task, o.mark]));
  let gains = 0, losses = 0;
  for (const t of plan.tasks) {
    if (trt.get(t) === 'P' && ctrl.get(t) !== 'P') gains++;
    if (trt.get(t) !== 'P' && ctrl.get(t) === 'P') losses++;
  }
  const ctrlUsd = outcomes.filter(o => o.model === m && o.arm === 'unconditional-full-suite-prose-gate').reduce((s, o) => s + o.usd, 0);
  const trtUsd = outcomes.filter(o => o.model === m && o.arm === 'rothermel-rdeps-unrun-test-cone-gate').reduce((s, o) => s + o.usd, 0);
  console.log(`  ${m}: +${gains}/-${losses} (net ${gains - losses >= 0 ? '+' : ''}${gains - losses}) | spend $${ctrlUsd.toFixed(4)} -> $${trtUsd.toFixed(4)}`);
}
