// Offline paired scorecard & telemetry analyzer for Study BT-1:
//   kahneman-repair-workload-escalation / multifile-post-falsification-repair-thinking
import { existsSync, readFileSync } from 'node:fs';
import { assessModels } from '../../trials/decisions.mjs';
import { score } from '../../trials/paired.mjs';
import { digest, summarize } from '../../trials/registry.mjs';

const TRIAL_DIR = new URL('./trials/multifile-post-falsification-repair-thinking/', import.meta.url);
const plan = JSON.parse(readFileSync(new URL('plan.json', TRIAL_DIR), 'utf8'));
console.log(`Study: kahneman-repair-workload-escalation/${plan.id}`);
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
  const meanRtok = Math.round(sub.reduce((s, o) => s + (o.call?.reasoningTokens ?? 0), 0) / sub.length);
  const coReg = sub.filter(o => o.coInvariantRegressed).length;
  console.log(
    `  ${arm.padEnd(40)} ${String(passes).padStart(2)}/${sub.length} (${((passes / sub.length) * 100).toFixed(1)}%)` +
    ` | usd=$${usd.toFixed(4)} | turns=${meanTurns} | meanReasoningTok=${meanRtok} | coInvariantFails=${coReg} | cutoffs=${cutoffs}`,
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
    const meanRtok = Math.round(sub.reduce((s, o) => s + (o.call?.reasoningTokens ?? 0), 0) / sub.length);
    const coReg = sub.filter(o => o.coInvariantRegressed).length;
    console.log(
      `  ${arm.padEnd(40)} ${passes}/${sub.length} [${row.marks}] | $${row.usd.toFixed(4)} | turns=${meanTurns} | rTok=${meanRtok} | coInvFail=${coReg}`,
    );
  }
}

const resUrl = new URL('result.json', TRIAL_DIR);
if (existsSync(resUrl)) {
  const res = JSON.parse(readFileSync(resUrl, 'utf8'));
  const comps = summarize(plan, res);
  const assessed = assessModels(plan, res, comps);
  console.log('\n=== Primary Paired Assessment (kahneman-system2-repair-escalation vs stock-low-repair) ===');
  for (const a of assessed) {
    console.log(`  ${a.model}: status=${a.status}, decision=${a.decision}, reasons=${a.reasons.join(', ') || 'meets all criteria'}`);
  }
}

console.log('\n=== Active-Control Contrast (kahneman-system2-repair-escalation vs metacognitive-root-cause-repair-prose) ===');
for (const m of plan.models) {
  const ctrl = new Map(outcomes.filter(o => o.model === m && o.arm === 'metacognitive-root-cause-repair-prose').map(o => [o.task, o.mark]));
  const trt = new Map(outcomes.filter(o => o.model === m && o.arm === 'kahneman-system2-repair-escalation').map(o => [o.task, o.mark]));
  let gains = 0, losses = 0;
  for (const t of plan.tasks) {
    if (trt.get(t) === 'P' && ctrl.get(t) !== 'P') gains++;
    if (trt.get(t) !== 'P' && ctrl.get(t) === 'P') losses++;
  }
  console.log(`  ${m}: +${gains}/-${losses} (net ${gains - losses >= 0 ? '+' : ''}${gains - losses})`);
}
