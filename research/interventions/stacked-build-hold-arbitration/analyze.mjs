// Analyze Study K (stacked-build-hold-arbitration) observations and write result.json.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { digest, summarize } from '../../trials/registry.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-stacked-build-arbiter');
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
      caps: rows.filter((r) => r.mark === 'C').length,
      usd,
      holds: rows.reduce((s, r) => s + (r.holds || 0), 0),
      controlHolds: rows.filter((r) => r.category === 'clean_control').reduce((s, r) => s + (r.holds || 0), 0),
      controlRegressions: rows.filter((r) => r.category === 'clean_control' && r.mark !== 'P').length,
      rows,
    };
  }

  const base = perArm['stock-build'];
  const naive = perArm['naive-stacked-holds'];
  const unified = perArm['unified-arbiter-hold'];

  let gains = 0;
  let losses = 0;
  for (let i = 0; i < plan.tasks.length; i += 1) {
    const b = base.rows[i].mark === 'P';
    const t = unified.rows[i].mark === 'P';
    if (!b && t) gains += 1;
    if (b && !t) losses += 1;
  }
  const baseCpp = base.pass > 0 ? base.usd / base.pass : Infinity;
  const treatCpp = unified.pass > 0 ? unified.usd / unified.pass : Infinity;
  const cppRatio = Number.isFinite(baseCpp) && baseCpp > 0 ? treatCpp / baseCpp : 1;

  const advance =
    gains - losses >= plan.criteria.minNetGains &&
    gains >= plan.criteria.minImprovedTasks &&
    losses <= plan.criteria.maxLosses &&
    unified.controlRegressions === 0 &&
    cppRatio <= plan.criteria.maxCostPerPassRatio;

  byModel[model] = {
    decision: advance ? 'advance' : 'hold',
    finding: `${model}: stock=${base.pass}/8 ($${base.usd.toFixed(5)}), naive-stacked=${naive.pass}/8 (holds=${naive.holds}, caps=${naive.caps}, $${naive.usd.toFixed(5)}), unified-arbiter=${unified.pass}/8 (holds=${unified.holds}, caps=${unified.caps}, ctrlHolds=${unified.controlHolds}, ctrlReg=${unified.controlRegressions}, $${unified.usd.toFixed(5)}).`,
    next: advance
      ? 'Graduate single prioritized 1-hold / <=2-bullet $0 build-finish arbiter combining env-integrity, path-radar, lifecycle-gaps, and balanced-brace pairwise co-occurrence.'
      : 'Tune bullet budget and priority order.',
  };
}

const totalUsd = observations.reduce((s, r) => s + r.usd, 0);
const sumArm = (a) => scores.filter((s) => s.arm === a).reduce((n, s) => n + [...s.marks].filter((c) => c === 'P').length, 0);

const result = {
  planHash: digest(plan),
  date: obsFile.date || new Date().toISOString().slice(0, 10),
  scores,
  byModel,
  finding: `Stacked Build-Hold Arbitration study (${observations.length} episodes, $${totalUsd.toFixed(5)}): stock=${sumArm('stock-build')}/16, naive-stacked=${sumArm('naive-stacked-holds')}/16, unified-arbiter=${sumArm('unified-arbiter-hold')}/16.`,
  next: 'Use the unified prioritized 1-hold arbiter when graduating multiple build-phase $0 detectors together.',
};

summarize(plan, result);
writeFileSync(join(trialDir, 'result.json'), JSON.stringify(result, null, 2) + '\n', 'utf8');
console.log(JSON.stringify(result, null, 2));
