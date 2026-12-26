// Offline paired & mechanistic analysis for mealy-typestate-automaton.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { assessModels } from '../../trials/decisions.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const TRIAL_DIR = join(HERE, 'trials', 'multi-cycle-lifecycles');

const plan = JSON.parse(readFileSync(join(TRIAL_DIR, 'plan.json'), 'utf8'));
const obsPath = join(TRIAL_DIR, 'observations.json');
const resPath = join(TRIAL_DIR, 'result.json');

if (!existsSync(obsPath) || !existsSync(resPath)) {
  console.log(`mealy-typestate-automaton/multi-cycle-lifecycles: planned (planHash=${digest(plan)})`);
  process.exit(0);
}

const obs = JSON.parse(readFileSync(obsPath, 'utf8'));
const result = JSON.parse(readFileSync(resPath, 'utf8'));
const comparisons = summarize(plan, result);
const assessments = assessModels(plan, result, comparisons);

function pairStats(marksBase, marksTest) {
  let validGains = 0;
  let allGains = 0;
  let losses = 0;
  for (let i = 0; i < marksBase.length; i++) {
    if (marksBase[i] !== 'P' && marksTest[i] === 'P') allGains += 1;
    if (marksBase[i] === 'F' && marksTest[i] === 'P') validGains += 1;
    if (marksBase[i] === 'P' && marksTest[i] !== 'P') losses += 1;
  }
  return { validGains, allGains, losses, netValid: validGains - losses, netAll: allGains - losses };
}

console.log('=== mealy-typestate-automaton (multi-cycle-lifecycles) ===');
console.log(`planHash: ${result.planHash}`);
console.log(`date:     ${result.date}`);
console.log(`totalUsd: $${sumUsd(obs.outcomes).toFixed(4)} / budget $${plan.budgetUsd.toFixed(2)}\n`);

const summaryRows = [];
for (const model of plan.models) {
  const byArm = Object.fromEntries(
    Object.keys(plan.arms).map(arm => [arm, result.scores.find(s => s.model === model && s.arm === arm)]),
  );
  const vsDirect = pairStats(byArm.direct.marks, byArm['mealy-typestate-enum'].marks);
  const vsHygiene = pairStats(byArm['boolean-reset-hygiene'].marks, byArm['mealy-typestate-enum'].marks);

  const countFailKind = (arm, kind) =>
    obs.outcomes.filter(r => r.model === model && r.arm === arm && r.failureKind === kind).length;

  const assess = assessments.find(a => a.model === model);
  summaryRows.push({
    model,
    direct: `${byArm.direct.marks.split('P').length - 1}/10 ($${byArm.direct.usd.toFixed(4)})`,
    hygiene: `${byArm['boolean-reset-hygiene'].marks.split('P').length - 1}/10 ($${byArm['boolean-reset-hygiene'].usd.toFixed(4)})`,
    mealy: `${byArm['mealy-typestate-enum'].marks.split('P').length - 1}/10 ($${byArm['mealy-typestate-enum'].usd.toFixed(4)})`,
    vsHygieneF2P: `+${vsHygiene.validGains}/-${vsHygiene.losses} (net ${vsHygiene.netValid >= 0 ? '+' : ''}${vsHygiene.netValid})`,
    vsDirectF2P: `+${vsDirect.validGains}/-${vsDirect.losses} (net ${vsDirect.netValid >= 0 ? '+' : ''}${vsDirect.netValid})`,
    leaks_D_H_M: `${countFailKind('direct', 'timer_leak')}/${countFailKind('boolean-reset-hygiene', 'timer_leak')}/${countFailKind('mealy-typestate-enum', 'timer_leak')}`,
    viol_D_H_M: `${countFailKind('direct', 'moore_violation')}/${countFailKind('boolean-reset-hygiene', 'moore_violation')}/${countFailKind('mealy-typestate-enum', 'moore_violation')}`,
    status: assess.status,
    decision: result.byModel[model].decision,
  });
}
console.table(summaryRows);
