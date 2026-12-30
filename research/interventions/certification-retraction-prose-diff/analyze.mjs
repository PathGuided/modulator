// Analyze Study 3 (certification-retraction-prose-diff) observations and write result.json.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-retraction-audit');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const obsFile = JSON.parse(readFileSync(join(trialDir, 'observations.json'), 'utf8'));

const observations = obsFile.observations;
const { planHash, date, scores } = score(plan, { ...obsFile, outcomes: observations });
// The per-task diagnostics below compare one paired observation per arm.
if (plan.repeats !== 1) throw new Error('Expected one repeat per task');
for (const row of scores) row.usd = Number(row.usd.toFixed(6));
const byModel = {};

for (const model of plan.models) {
  const perArm = {};
  for (const arm of Object.keys(plan.arms)) {
    const rows = plan.tasks.map((tid) => {
      const m = observations.find((r) => r.model === model && r.arm === arm && r.task === tid);
      if (!m) throw new Error(`Missing observation for ${model} | ${arm} | ${tid}`);
      return m;
    });
    const { usd } = scores.find((s) => s.model === model && s.arm === arm);
    perArm[arm] = {
      pass: rows.filter((r) => r.mark === 'P').length,
      defectsCaught: rows.filter((r) => r.category !== 'complete_implementation' && r.mark === 'P').length,
      falseAlarms: rows.filter((r) => r.category === 'complete_implementation' && r.mark !== 'P').length,
      invalid: rows.filter((r) => r.mark === 'I').length,
      usd,
      rows,
    };
  }

  const base = perArm['stock-obligation-audit'];
  const treat = perArm['retraction-prose-audit'];
  let validGains = 0;
  let losses = 0;
  for (let i = 0; i < plan.tasks.length; i += 1) {
    const bm = base.rows[i].mark;
    const tm = treat.rows[i].mark;
    if (bm === 'F' && tm === 'P') validGains += 1;
    if (bm === 'P' && tm !== 'P') losses += 1;
  }
  const baseCpp = base.pass > 0 ? base.usd / base.pass : Infinity;
  const treatCpp = treat.pass > 0 ? treat.usd / treat.pass : Infinity;
  const cppRatio = Number.isFinite(baseCpp) && baseCpp > 0 ? treatCpp / baseCpp : 1;

  const advance =
    validGains - losses >= plan.criteria.minNetGains &&
    validGains >= plan.criteria.minImprovedTasks &&
    losses <= plan.criteria.maxLosses &&
    cppRatio <= plan.criteria.maxCostPerPassRatio;

  byModel[model] = {
    decision: advance ? 'advance' : 'hold',
    finding: `${model}: stock=${base.pass}/8 (defectsCaught=${base.defectsCaught}/6, falseAlarms=${base.falseAlarms}/2, $${base.usd.toFixed(5)}), retraction-prose=${treat.pass}/8 (defectsCaught=${treat.defectsCaught}/6, falseAlarms=${treat.falseAlarms}/2, builderExtraTurns=0, $${treat.usd.toFixed(5)}).`,
    next: advance
      ? 'Validate the excerpt comparison with real rejected drafts and the full production review packet.'
      : 'Inspect missed review scenarios and false-alarm cases before promoting.',
  };
}

const totalUsd = observations.reduce((s, r) => s + r.usd, 0);
const sumArm = (a) => scores.filter((s) => s.arm === a).reduce((n, s) => n + [...s.marks].filter((c) => c === 'P').length, 0);

const result = {
  planHash,
  date,
  scores,
  byModel,
  finding: `Blinded Certification Retraction & Spec-Prose Diff study (${observations.length} episodes, 0 builder turns, $${totalUsd.toFixed(5)}): stock=${sumArm('stock-obligation-audit')}/16, retraction-prose=${sumArm('retraction-prose-audit')}/16.`,
  next: 'Replicate with the full reviewer packet. The synthetic 16-requirement tasks differ from the plan and omit each target before truncation.',
};

summarize(plan, result);
writeFileSync(join(trialDir, 'result.json'), JSON.stringify(result, null, 2) + '\n', 'utf8');
console.log(JSON.stringify(result, null, 2));
