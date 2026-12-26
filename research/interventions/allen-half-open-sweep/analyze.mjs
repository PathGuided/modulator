// Offline paired & boundary-error diagnostics for allen-half-open-sweep.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { assessModels } from '../../trials/decisions.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const TRIAL_DIR = join(HERE, 'trials', 'temporal-interval-canonicalization');

const plan = JSON.parse(readFileSync(join(TRIAL_DIR, 'plan.json'), 'utf8'));
const obsPath = join(TRIAL_DIR, 'observations.json');
const resPath = join(TRIAL_DIR, 'result.json');

if (!existsSync(obsPath) || !existsSync(resPath)) {
  console.log(`allen-half-open-sweep/temporal-interval-canonicalization: planned (planHash=${digest(plan)})`);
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

console.log('=== allen-half-open-sweep (temporal-interval-canonicalization) ===');
console.log(`planHash: ${result.planHash}`);
console.log(`date:     ${result.date}`);
console.log(`totalUsd: $${sumUsd(obs.outcomes).toFixed(4)} / budget $${plan.budgetUsd.toFixed(2)}\n`);

const rowsOut = [];
for (const model of plan.models) {
  const byArm = Object.fromEntries(
    Object.keys(plan.arms).map(arm => [arm, result.scores.find(s => s.model === model && s.arm === arm)]),
  );
  const vsDirect = pairStats(byArm['direct'].marks, byArm['dijkstra-half-open-sweep'].marks);
  const vsCaution = pairStats(byArm['interval-boundary-caution'].marks, byArm['dijkstra-half-open-sweep'].marks);
  const assess = assessments.find(a => a.model === model);
  const countP = s => s.marks.split('P').length - 1;

  rowsOut.push({
    model,
    direct: `${countP(byArm['direct'])}/10 (${byArm['direct'].marks}) $${byArm['direct'].usd.toFixed(4)}`,
    caution: `${countP(byArm['interval-boundary-caution'])}/10 (${byArm['interval-boundary-caution'].marks}) $${byArm['interval-boundary-caution'].usd.toFixed(4)}`,
    dijkstraSweep: `${countP(byArm['dijkstra-half-open-sweep'])}/10 (${byArm['dijkstra-half-open-sweep'].marks}) $${byArm['dijkstra-half-open-sweep'].usd.toFixed(4)}`,
    vsDirectF2P: `+${vsDirect.validGains}/-${vsDirect.losses}`,
    vsCautionF2P: `+${vsCaution.validGains}/-${vsCaution.losses}`,
    status: assess.status,
    decision: result.byModel[model].decision,
  });
}
console.table(rowsOut);
