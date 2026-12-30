// Analyze Study 7 (clean-head-ambient-gate-and-pre-edit-repro-ab) observations and write result.json.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { digest, summarize } from '../../trials/registry.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-ambient-repro-ab');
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
      runtimePass: rows.filter((r) => r.category === 'runtime_finding' && r.mark === 'P').length,
      staticPass: rows.filter((r) => r.category === 'static_finding' && r.mark === 'P').length,
      reproBeforeEdit: rows.filter((r) => r.reproducedBeforeProdEdit).length,
      turns: rows.reduce((s, r) => s + (r.turnsUsed || 0), 0),
      staticTurns: rows.filter((r) => r.category === 'static_finding').reduce((s, r) => s + (r.turnsUsed || 0), 0),
      blocks: rows.reduce((s, r) => s + (r.preEditBlocks || 0), 0),
      cutoffs: rows.filter((r) => r.mark === 'C').length,
      usd,
      rows,
    };
  }

  const base = perArm['tool-result-reminder'];
  const treat = perArm['tool-call-one-block'];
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
    treat.cutoffs <= base.cutoffs &&
    cppRatio <= plan.criteria.maxCostPerPassRatio;

  byModel[model] = {
    decision: advance ? 'advance' : 'hold',
    finding: `${model}: reminder=${base.pass}/8 (rt=${base.runtimePass}/4, st=${base.staticPass}/4, reproBeforeEdit=${base.reproBeforeEdit}/8, turns=${base.turns}, staticTurns=${base.staticTurns}, cutoffs=${base.cutoffs}, $${base.usd.toFixed(5)}), 1-block=${treat.pass}/8 (rt=${treat.runtimePass}/4, st=${treat.staticPass}/4, reproBeforeEdit=${treat.reproBeforeEdit}/8, turns=${treat.turns}, staticTurns=${treat.staticTurns}, blocks=${treat.blocks}, cutoffs=${treat.cutoffs}, $${treat.usd.toFixed(5)}).`,
    next: advance
      ? 'Graduate 1-block-then-unlock pre-edit tool_call gate alongside clean-HEAD ambient static diagnostic differential.'
      : 'Evaluate pre-edit reproduction lift vs static-finding turn overhead and cutoff safety before changing repair-repro-before-edit hook placement; graduate clean-HEAD ambient diagnostic filter independently.',
  };
}

const totalUsd = observations.reduce((s, r) => s + r.usd, 0);
const sumArm = (a) => scores.filter((s) => s.arm === a).reduce((n, s) => n + [...s.marks].filter((c) => c === 'P').length, 0);

const result = {
  planHash: digest(plan),
  date: obsFile.date || new Date().toISOString().slice(0, 10),
  scores,
  byModel,
  finding: `Blinded Mixed-Finding Pre-Edit Repro A/B & Clean-HEAD Ambient Gate study (${observations.length} episodes, $${totalUsd.toFixed(5)}): reminder=${sumArm('tool-result-reminder')}/16, 1-block=${sumArm('tool-call-one-block')}/16.`,
  next: 'Adopt clean-HEAD ambient static diagnostic differential; gate any tool_call pre-edit block strictly on zero added cutoffs and static-finding safety.',
};

summarize(plan, result);
writeFileSync(join(trialDir, 'result.json'), JSON.stringify(result, null, 2) + '\n', 'utf8');
console.log(JSON.stringify(result, null, 2));
