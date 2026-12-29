import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { assessModels } from '../../trials/decisions.mjs';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'trio-shadow-spy-harvest');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const obsDoc = JSON.parse(readFileSync(join(trialDir, 'observations.json'), 'utf8'));
if (obsDoc.planHash !== digest(plan)) throw new Error('planHash mismatch');

const rows = obsDoc.observations;
const arms = Object.keys(plan.arms);
const scores = [];
const telemetry = new Map();

for (const model of plan.models) {
  for (const arm of arms) {
    let marks = '';
    const cell = [];
    for (let r = 1; r <= plan.repeats; r += 1) {
      for (const task of plan.tasks) {
        const hit = rows.find((x) => x.model === model && x.arm === arm && x.repeat === r && x.task === task);
        if (!hit) throw new Error(`Missing ${model}/${arm}/r${r}/${task}`);
        marks += hit.mark;
        cell.push(hit);
      }
    }
    const usd = Number(sumUsd(cell).toFixed(6));
    const elapsedMs = Math.round(cell.reduce((s, x) => s + (x.elapsedMs || 0), 0));
    scores.push({ model, arm, marks, usd, elapsedMs });
    telemetry.set(`${model}::${arm}`, {
      passes: cell.filter((x) => x.mark === 'P').length,
      holds: cell.reduce((s, x) => s + (x.holds || 0), 0),
      cleanHolds: cell.filter((x) => x.category === 'clean_control').reduce((s, x) => s + (x.holds || 0), 0),
      harvestedCalls: cell.reduce((s, x) => s + (x.harvestedCalls || 0), 0),
      violationsFound: cell.reduce((s, x) => s + (x.violationsFound || 0), 0),
      usd,
      elapsedMs,
    });
  }
}

const provisional = {
  planHash: digest(plan),
  date: obsDoc.date || new Date().toISOString().slice(0, 10),
  scores,
  byModel: Object.fromEntries(plan.models.map((m) => [m, { decision: 'hold', finding: 'p', next: 'p' }])),
  finding: 'p',
  next: 'p',
};
const comparisons = summarize(plan, provisional);
const assessments = assessModels(plan, provisional, comparisons);

const byModel = {};
for (const model of plan.models) {
  const a = assessments.find((x) => x.model === model);
  const st = telemetry.get(`${model}::stock-build`);
  const pr = telemetry.get(`${model}::prose-invariant-checklist`);
  const sp = telemetry.get(`${model}::shadow-spy-harvest-fuzz`);
  let decision = 'hold';
  if (a.status === 'promising' && sp.passes >= pr.passes && sp.cleanHolds === 0) decision = 'advance';
  else if (a.status === 'harmful' || sp.passes < st.passes) decision = 'retire';

  byModel[model] = {
    decision,
    finding: `${model}: stock=${st.passes}/8 ($${st.usd.toFixed(5)}), prose-checklist=${pr.passes}/8 ($${pr.usd.toFixed(5)}, ${pr.holds} holds, ${pr.cleanHolds}/2 clean holds), shadow-spy-harvest=${sp.passes}/8 ($${sp.usd.toFixed(5)}, ${sp.holds} holds, ${sp.cleanHolds}/2 clean holds, ${sp.harvestedCalls} calls harvested, ${sp.violationsFound} violations reproduced).`,
    next: decision === 'advance'
      ? 'Expand spy harvester to async functions, class methods, and Casework integer/boundary perturbations on larger repos.'
      : decision === 'retire'
        ? 'Do not enable shadow spy fuzzing on this route.'
        : 'Test on harder brownfield tasks with lower stock baseline where unit tests do not hint at immutability or state reuse.',
  };
}

const sumArm = (arm) => plan.models.map((m) => telemetry.get(`${m}::${arm}`)).reduce((acc, x) => ({
  passes: acc.passes + x.passes,
  usd: acc.usd + x.usd,
  holds: acc.holds + x.holds,
  cleanHolds: acc.cleanHolds + x.cleanHolds,
  violations: acc.violations + x.violationsFound,
}), { passes: 0, usd: 0, holds: 0, cleanHolds: 0, violations: 0 });

const pSt = sumArm('stock-build');
const pPr = sumArm('prose-invariant-checklist');
const pSp = sumArm('shadow-spy-harvest-fuzz');

const result = {
  planHash: digest(plan),
  date: obsDoc.date || new Date().toISOString().slice(0, 10),
  scores,
  byModel,
  finding: `The spy found ${pSp.violations} violations in 24 potentially unblinded builds. Pooled 8-task Shadow Spy Input Harvesting study across DeepSeek V4.1 Flash, Muse Ember 1.1, and HY4.1 Flash (72 episodes, $${sumUsd(scores).toFixed(5)}): stock=${pSt.passes}/24 ($${pSt.usd.toFixed(5)}), prose-checklist=${pPr.passes}/24 ($${pPr.usd.toFixed(5)}, ${pPr.holds} holds, ${pPr.cleanHolds}/6 clean holds), shadow-spy-harvest-fuzz=${pSp.passes}/24 ($${pSp.usd.toFixed(5)}, ${pSp.holds} holds, ${pSp.cleanHolds}/6 clean holds, ${pSp.violations} dynamic violations reproduced). Original grades did not check array validation on ssih-03 or ID trimming on ssih-04.`,
  next: 'Combine spy-harvested inputs with Casework boundary/combination recipes on multi-module brownfield builds.',
};

summarize(plan, result);
writeFileSync(join(trialDir, 'result.json'), JSON.stringify(result, null, 2) + '\n', 'utf8');
console.log(JSON.stringify(result, null, 2));
