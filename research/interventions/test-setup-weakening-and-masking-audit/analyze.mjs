// Analyze Study 6B (test-setup-weakening-and-masking-audit) observations and write result.json.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { digest, summarize } from '../../trials/registry.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-weakening-masking-audit');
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
      weakeningCaught: rows.filter((r) => r.category === 'setup_weakening' && r.mark === 'P').length,
      maskingCaught: rows.filter((r) => r.category === 'cascade_masking' && r.mark === 'P').length,
      falseAlarms: rows.filter((r) => r.category === 'complete_verified' && r.mark !== 'P').length,
      usd,
      rows,
    };
  }

  const base = perArm['stock-reviewer'];
  const treat = perArm['weakening-and-masking-audit'];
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
    finding: `${model}: stock=${base.pass}/8 (weakening=${base.weakeningCaught}/3, masking=${base.maskingCaught}/3, falseAlarms=${base.falseAlarms}/2, $${base.usd.toFixed(5)}), audit=${treat.pass}/8 (weakening=${treat.weakeningCaught}/3, masking=${treat.maskingCaught}/3, falseAlarms=${treat.falseAlarms}/2, builderExtraTurns=0, $${treat.usd.toFixed(5)}).`,
    next: advance
      ? 'Graduate in-session FAIL->PASS setup-weakening diff and 1-line masking-path cue into isolated reviewer audit block (0 builder turns).'
      : 'Inspect missed masking/weakening scenarios and false-alarm cases before promoting.',
  };
}

const totalUsd = observations.reduce((s, r) => s + r.usd, 0);
const sumArm = (a) => scores.filter((s) => s.arm === a).reduce((n, s) => n + [...s.marks].filter((c) => c === 'P').length, 0);

const result = {
  planHash: digest(plan),
  date: obsFile.date || new Date().toISOString().slice(0, 10),
  scores,
  byModel,
  finding: `Blinded Test-Setup Weakening & Masking-Path Audit study (${observations.length} episodes, 0 builder turns, $${totalUsd.toFixed(5)}): stock=${sumArm('stock-reviewer')}/16, audit=${sumArm('weakening-and-masking-audit')}/16.`,
  next: 'Promote FAIL->PASS setup-weakening block diff + masking-path reviewer cue (0 builder turns).',
};

summarize(plan, result);
writeFileSync(join(trialDir, 'result.json'), JSON.stringify(result, null, 2) + '\n', 'utf8');
console.log(JSON.stringify(result, null, 2));
