// Offline paired scorecard & telemetry analyzer for Study BO-1:
//   parnas-posthoc-clause-coverage-gate / multifile-posthoc-clause-diff-vs-upfront-junior-protocol
import { existsSync, readFileSync } from 'node:fs';
import { assessModels } from '../../trials/decisions.mjs';
import { score } from '../../trials/paired.mjs';
import { digest, summarize } from '../../trials/registry.mjs';

const TRIAL_DIR = new URL('./trials/multifile-posthoc-clause-diff-vs-upfront-junior-protocol/', import.meta.url);
const plan = JSON.parse(readFileSync(new URL('plan.json', TRIAL_DIR), 'utf8'));
console.log(`Study: parnas-posthoc-clause-coverage-gate/${plan.id}`);
console.log(`planHash: ${digest(plan)}`);

const obsUrl = new URL('observations.json', TRIAL_DIR);
if (!existsSync(obsUrl)) {
  console.log('No observations.json yet (pre-execution state).');
  process.exit(0);
}

const obs = JSON.parse(readFileSync(obsUrl, 'utf8'));
const { outcomes } = obs;
const scored = score(plan, obs);

// The archived grader used this label for every failure after both public suites passed.
const failedBlind = o => ['omitted_secondary_clause', 'blind_tests_failed'].includes(o.failureMode);

console.log('\n=== Overall Arm Summary ===');
for (const arm of Object.keys(plan.arms)) {
  const sub = outcomes.filter(o => o.arm === arm);
  const passes = sub.filter(o => o.mark === 'P').length;
  const cutoffs = sub.filter(o => o.mark === 'C').length;
  const usd = sub.reduce((s, o) => s + (o.usd ?? 0), 0);
  const meanTurns = (sub.reduce((s, o) => s + (o.turnsUsed ?? 0), 0) / sub.length).toFixed(2);
  const meanCeremony = (sub.reduce((s, o) => s + (o.ceremonyTurns ?? 0), 0) / sub.length).toFixed(2);
  const blindFailures = sub.filter(failedBlind).length;
  const finishHolds = sub.filter(o => o.finishRefused).length;
  console.log(
    `  ${arm.padEnd(36)} ${String(passes).padStart(2)}/${sub.length} (${((passes / sub.length) * 100).toFixed(1)}%)` +
    ` | usd=$${usd.toFixed(4)} | turns=${meanTurns} | ceremonyTurns=${meanCeremony} | finishHolds=${finishHolds} | blindFailures=${blindFailures} | cutoffs=${cutoffs}`,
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
    const meanCeremony = (sub.reduce((s, o) => s + (o.ceremonyTurns ?? 0), 0) / sub.length).toFixed(2);
    const blindFailures = sub.filter(failedBlind).length;
    console.log(
      `  ${arm.padEnd(36)} ${passes}/${sub.length} [${row.marks}] | $${row.usd.toFixed(4)} | turns=${meanTurns} | ceremony=${meanCeremony} | blindFailures=${blindFailures}`,
    );
  }
}

const resUrl = new URL('result.json', TRIAL_DIR);
if (existsSync(resUrl)) {
  const res = JSON.parse(readFileSync(resUrl, 'utf8'));
  const comps = summarize(plan, res);
  const assessed = assessModels(plan, res, comps);
  console.log('\n=== Primary Paired Assessment (parnas-posthoc-clause-diff-gate vs stock-no-junior-protocol) ===');
  for (const a of assessed) {
    console.log(`  ${a.model}: status=${a.status}, decision=${a.decision}, reasons=${a.reasons.join(', ') || 'meets all criteria'}`);
  }
}

console.log('\n=== Shipped Mechanism Contrast (parnas-posthoc-clause-diff-gate vs shipped-upfront-junior-protocol) ===');
for (const m of plan.models) {
  const ctrl = new Map(outcomes.filter(o => o.model === m && o.arm === 'shipped-upfront-junior-protocol').map(o => [o.task, o.mark]));
  const trt = new Map(outcomes.filter(o => o.model === m && o.arm === 'parnas-posthoc-clause-diff-gate').map(o => [o.task, o.mark]));
  let gains = 0;
  let losses = 0;
  for (const t of plan.tasks) {
    if (trt.get(t) === 'P' && ctrl.get(t) !== 'P') gains++;
    if (trt.get(t) !== 'P' && ctrl.get(t) === 'P') losses++;
  }
  console.log(`  ${m}: +${gains}/-${losses} (net ${gains - losses >= 0 ? '+' : ''}${gains - losses})`);
}
