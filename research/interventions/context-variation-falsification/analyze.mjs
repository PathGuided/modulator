// Analyze Study 6A (context-variation-falsification) observations and write result.json.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-context-variation');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const obsFile = JSON.parse(readFileSync(join(trialDir, 'observations.json'), 'utf8'));

const observations = obsFile.observations;
const run = score(plan, { ...obsFile, outcomes: observations });
// Keep the six-decimal precision of the recorded charges.
const scores = run.scores.map((row) => ({ ...row, usd: Number(row.usd.toFixed(6)) }));
const byModel = {};

for (const model of plan.models) {
  const perArm = {};
  for (const { arm, marks, usd } of scores.filter((row) => row.model === model)) {
    const rows = observations.filter((r) => r.model === model && r.arm === arm);
    perArm[arm] = {
      pass: rows.filter((r) => r.mark === 'P').length,
      f0Pass: rows.filter((r) => r.f0Pass).length,
      turns: rows.reduce((s, r) => s + (r.turnsUsed || 0), 0),
      notes: rows.reduce((s, r) => s + (r.notesFired || 0), 0),
      flatNotes: rows.filter((r) => r.category === 'flat_baseline' && r.notesFired > 0).length,
      cutoffs: rows.filter((r) => r.mark === 'C').length,
      usd,
      marks,
    };
  }

  const base = perArm['stock-build'];
  const treat = perArm['arm-a-zero-hold-context-note'];
  let validGains = 0;
  let losses = 0;
  for (let i = 0; i < base.marks.length; i += 1) {
    const bm = base.marks[i];
    const tm = treat.marks[i];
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
    finding: `${model}: stock=${base.pass}/8 (f0=${base.f0Pass}/8, turns=${base.turns}, cutoffs=${base.cutoffs}, $${base.usd.toFixed(5)}), 0-hold-context=${treat.pass}/8 (f0=${treat.f0Pass}/8, turns=${treat.turns}, notes=${treat.notes}, flatNotes=${treat.flatNotes}, cutoffs=${treat.cutoffs}, $${treat.usd.toFixed(5)}).`,
    next: advance
      ? 'Graduate $0 context-variation falsification detector via 0-hold first-green tool_result guidance.'
      : 'Inspect missed outer-context cases and trigger precision before graduating.',
  };
}

const totalUsd = observations.reduce((s, r) => s + r.usd, 0);
const sumArm = (a) => scores.filter((s) => s.arm === a).reduce((n, s) => n + [...s.marks].filter((c) => c === 'P').length, 0);

const result = {
  planHash: run.planHash,
  date: run.date,
  scores,
  byModel,
  finding: `Blinded Context-Variation Falsification study (${observations.length} episodes, 0 holds, $${totalUsd.toFixed(5)}): stock=${sumArm('stock-build')}/16, 0-hold-context=${sumArm('arm-a-zero-hold-context-note')}/16.`,
  next: 'Promote tightly scoped $0 context-variation falsification guidance on first green test run.',
};

summarize(plan, result);
writeFileSync(join(trialDir, 'result.json'), JSON.stringify(result, null, 2) + '\n', 'utf8');
console.log(JSON.stringify(result, null, 2));
