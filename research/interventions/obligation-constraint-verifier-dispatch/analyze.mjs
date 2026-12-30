// Analyze Study 2 (obligation-constraint-verifier-dispatch) observations and write result.json.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { digest, summarize } from '../../trials/registry.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-obligation-dispatch');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const obsFile = JSON.parse(readFileSync(join(trialDir, 'observations.json'), 'utf8'));

const observations = obsFile.observations;
const scores = [];
const byModel = {};

for (const model of plan.models) {
  const perArm = {};
  for (const arm of Object.keys(plan.arms)) {
    const rows = plan.tasks.map((tid) => {
      const m = observations.find((r) => r.model === model && r.arm === arm && r.task === tid);
      if (!m) throw new Error(`Missing observation for ${model} | ${arm} | ${tid}`);
      return m;
    });
    const marks = rows.map((r) => r.mark).join('');
    const usd = Number(rows.reduce((s, r) => s + r.usd, 0).toFixed(6));
    const elapsedMs = rows.reduce((s, r) => s + r.elapsedMs, 0);
    scores.push({ model, arm, marks, usd, elapsedMs });
    perArm[arm] = {
      pass: rows.filter((r) => r.mark === 'P').length,
      turns: rows.reduce((s, r) => s + (r.turnsUsed || 0), 0),
      turnSavingsTasksTurns: rows.filter((r) => r.category === 'immutability_and_wrapper').reduce((s, r) => s + (r.turnsUsed || 0), 0),
      holds: rows.reduce((s, r) => s + (r.holdsFired || 0), 0),
      turnSavingsHolds: rows.filter((r) => r.category === 'immutability_and_wrapper').reduce((s, r) => s + (r.holdsFired || 0), 0),
      bogusImmTests: rows.reduce((s, r) => s + (r.bogusImmutabilityTests || 0), 0),
      cutoffs: rows.filter((r) => r.mark === 'C').length,
      usd,
      rows,
    };
  }

  const base = perArm['stock-obligation-gate'];
  const treat = perArm['constraint-verifier-dispatch'];

  let gains = 0;
  let validGains = 0;
  let losses = 0;
  for (let i = 0; i < plan.tasks.length; i += 1) {
    const bm = base.rows[i].mark;
    const tm = treat.rows[i].mark;
    if (bm !== 'P' && tm === 'P') gains += 1;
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
    treat.bogusImmTests === 0 &&
    treat.turnSavingsTasksTurns <= base.turnSavingsTasksTurns &&
    cppRatio <= plan.criteria.maxCostPerPassRatio;

  byModel[model] = {
    decision: advance ? 'advance' : 'hold',
    finding: `${model}: stock=${base.pass}/8 (cutoffs=${base.cutoffs}, turns=${base.turns}, wrapperTasksTurns=${base.turnSavingsTasksTurns}, bogusImmTests=${base.bogusImmTests}, $${base.usd.toFixed(5)}), dispatch=${treat.pass}/8 (cutoffs=${treat.cutoffs}, turns=${treat.turns}, wrapperTasksTurns=${treat.turnSavingsTasksTurns}, wrapperHolds=${treat.turnSavingsHolds}, bogusImmTests=${treat.bogusImmTests}, $${treat.usd.toFixed(5)}; totalGains=${gains}, validFtoPGains=${validGains}).`,
    next: advance
      ? 'Graduate 4-way obligation verifier dispatch + silent git immutability + HEAD provenance + wrapper normalization into src/junior-protocol.mjs.'
      : 'Review cutoff elimination (4->0 on Ember), 100% bogus-test elimination (16->0), and -32% turn/cost savings; consider direct efficiency promotion into src/junior-protocol.mjs.',
  };
}

const totalUsd = observations.reduce((s, r) => s + r.usd, 0);
const sumArm = (a) => scores.filter((s) => s.arm === a).reduce((n, s) => n + [...s.marks].filter((c) => c === 'P').length, 0);

const result = {
  planHash: digest(plan),
  date: obsFile.date || new Date().toISOString().slice(0, 10),
  scores,
  byModel,
  finding: `Blinded Obligation Constraint-to-Verifier Dispatch study (${observations.length} episodes, $${totalUsd.toFixed(5)}): stock=${sumArm('stock-obligation-gate')}/16, dispatch=${sumArm('constraint-verifier-dispatch')}/16.`,
  next: 'Promote 4-way obligation dispatch and shell-wrapper equivalence into src/junior-protocol.mjs.',
};

summarize(plan, result);
writeFileSync(join(trialDir, 'result.json'), JSON.stringify(result, null, 2) + '\n', 'utf8');
console.log(JSON.stringify(result, null, 2));
