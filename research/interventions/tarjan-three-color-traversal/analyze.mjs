// Offline paired & failure-stage mechanistic breakdown for tarjan-three-color-traversal.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { assessModels } from '../../trials/decisions.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const TRIAL_DIR = join(HERE, 'trials', 'cyclic-diamond-dag-resolution');

const plan = JSON.parse(readFileSync(join(TRIAL_DIR, 'plan.json'), 'utf8'));
const obsPath = join(TRIAL_DIR, 'observations.json');
const resPath = join(TRIAL_DIR, 'result.json');

if (!existsSync(obsPath) || !existsSync(resPath)) {
  console.log(`tarjan-three-color-traversal/cyclic-diamond-dag-resolution: planned (planHash=${digest(plan)})`);
  process.exit(0);
}

const obs = JSON.parse(readFileSync(obsPath, 'utf8'));
const result = JSON.parse(readFileSync(resPath, 'utf8'));
const comparisons = summarize(plan, result);
const assessments = assessModels(plan, result, comparisons);

function pairStats(marksBase, marksTest) {
  let validGains = 0, losses = 0;
  for (let i = 0; i < marksBase.length; i++) {
    if (marksBase[i] === 'F' && marksTest[i] === 'P') validGains += 1;
    if (marksBase[i] === 'P' && marksTest[i] !== 'P') losses += 1;
  }
  return { validGains, losses, net: validGains - losses };
}

function stageSummary(rows) {
  const passes = rows.filter(r => r.mark === 'P').length;
  const diamondTimeouts = rows.filter(r => r.stage === 'timeout' && r.failedCase === 'diamond_scale_28').length;
  const otherRuntimeFailures = rows.filter(
    r => (r.stage === 'timeout' || r.stage === 'runtime') && r.failedCase !== 'diamond_scale_28',
  ).length;
  const funcFails = rows.filter(
    r => r.mark === 'F' && r.stage !== 'timeout' && r.stage !== 'runtime',
  ).length;
  return `${passes}/10 (dmTO:${diamondTimeouts} otherRT:${otherRuntimeFailures} fn:${funcFails})`;
}

console.log('=== tarjan-three-color-traversal (cyclic-diamond-dag-resolution) ===');
console.log(`planHash: ${result.planHash}`);
console.log(`date:     ${result.date}`);
console.log(`totalUsd: $${sumUsd(obs.outcomes).toFixed(4)} / budget $${plan.budgetUsd.toFixed(2)}\n`);

const rowsOut = [];
for (const model of plan.models) {
  const byArm = Object.fromEntries(
    Object.keys(plan.arms).map(arm => [arm, result.scores.find(s => s.model === model && s.arm === arm)]),
  );
  const vsDirect = pairStats(byArm['direct'].marks, byArm['tarjan-three-color-postorder'].marks);
  const vsAdvice = pairStats(byArm['cycle-safe-recursion-advice'].marks, byArm['tarjan-three-color-postorder'].marks);
  const assess = assessments.find(a => a.model === model);

  rowsOut.push({
    model,
    direct: `${stageSummary(obs.outcomes.filter(r => r.model === model && r.arm === 'direct'))} $${byArm['direct'].usd.toFixed(4)}`,
    advice: `${stageSummary(obs.outcomes.filter(r => r.model === model && r.arm === 'cycle-safe-recursion-advice'))} $${byArm['cycle-safe-recursion-advice'].usd.toFixed(4)}`,
    tarjan3Color: `${stageSummary(obs.outcomes.filter(r => r.model === model && r.arm === 'tarjan-three-color-postorder'))} $${byArm['tarjan-three-color-postorder'].usd.toFixed(4)}`,
    vsDirectF2P: `+${vsDirect.validGains}/-${vsDirect.losses}`,
    vsAdviceF2P: `+${vsAdvice.validGains}/-${vsAdvice.losses}`,
    status: assess.status,
    decision: result.byModel[model].decision,
  });
}
console.table(rowsOut);
