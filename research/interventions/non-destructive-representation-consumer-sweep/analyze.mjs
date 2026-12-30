// Analyze Study 8 (non-destructive-representation-consumer-sweep) 3-arm A/B and write result.json.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { digest, summarize } from '../../trials/registry.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-non-destructive-sweep');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const obsFile = JSON.parse(readFileSync(join(trialDir, 'observations.json'), 'utf8'));

const observations = obsFile.observations;
const reportFallback = (rows) => {
  const measured = obsFile.fallbackMeasurement === 'independent'
    ? rows.map((row) => row.fallbackPreserved)
    : rows.map((row) => row.finalPass || null);
  const preserved = measured.filter((value) => value === true).length;
  const broken = measured.filter((value) => value === false).length;
  return `${preserved}/${rows.length} confirmed, ${broken} broken, ${rows.length - preserved - broken} unknown`;
};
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
      f0Pass: rows.filter((r) => r.f0Pass).length,
      fallback: reportFallback(rows),
      rawCtrl: rows.filter((r) => r.category === 'raw_by_spec' && r.mark === 'P').length,
      preF0Turns: rows.reduce((s, r) => s + (r.preF0Turns || 0), 0),
      turns: rows.reduce((s, r) => s + (r.turnsUsed || 0), 0),
      cutoffs: rows.filter((r) => r.mark === 'C').length,
      usd,
      rows,
    };
  }

  const base = perArm[plan.primary[0]];
  const prim = perArm[plan.primary[1]];
  const armA = perArm['arm-a-zero-hold-public-equivalence'];
  const armB = perArm['arm-b-reviewer-only-audit'];

  let validGains = 0;
  let losses = 0;
  for (let i = 0; i < plan.tasks.length; i += 1) {
    const bm = base.rows[i].mark;
    const pm = prim.rows[i].mark;
    if (bm === 'F' && pm === 'P') validGains += 1;
    if (bm === 'P' && pm !== 'P') losses += 1;
  }
  const baseCpp = base.pass > 0 ? base.usd / base.pass : Infinity;
  const primCpp = prim.pass > 0 ? prim.usd / prim.pass : Infinity;
  const cppRatio = Number.isFinite(baseCpp) && baseCpp > 0 ? primCpp / baseCpp : 1;

  const advance =
    validGains - losses >= plan.criteria.minNetGains &&
    validGains >= plan.criteria.minImprovedTasks &&
    losses <= plan.criteria.maxLosses &&
    cppRatio <= plan.criteria.maxCostPerPassRatio;

  byModel[model] = {
    decision: advance ? 'advance' : 'hold',
    finding: `${model}: stock=${base.pass}/8 (f0=${base.f0Pass}/8, preF0Turns=${base.preF0Turns}, fallback ${base.fallback}, rawCtrl=${base.rawCtrl}/2, $${base.usd.toFixed(5)}), armA-0hold=${armA.pass}/8 (f0=${armA.f0Pass}/8, preF0Turns=${armA.preF0Turns}, fallback ${armA.fallback}, rawCtrl=${armA.rawCtrl}/2, cutoffs=${armA.cutoffs}, $${armA.usd.toFixed(5)}), armB-postF0Audit=${armB.pass}/8 (f0=${armB.f0Pass}/8, preF0Turns=${armB.preF0Turns}, totTurns=${armB.turns}, fallback ${armB.fallback}, rawCtrl=${armB.rawCtrl}/2, cutoffs=${armB.cutoffs}, $${armB.usd.toFixed(5)}).`,
    next: advance
      ? 'Graduate 3-shape non-destructive hunk migration detector (direct + conditional fallback + post-read wrap) into src/adapters/pi/representation-consumer-sweep.mjs.'
      : 'Review Arm A (0-hold first-green) vs Arm B (post-F0 audit) trade-offs and fallback preservation before graduating.',
  };
}

const totalUsd = observations.reduce((s, r) => s + r.usd, 0);
const sumArm = (a) => scores.filter((s) => s.arm === a).reduce((n, s) => n + [...s.marks].filter((c) => c === 'P').length, 0);

const result = {
  planHash: digest(plan),
  date: obsFile.date || new Date().toISOString().slice(0, 10),
  scores,
  byModel,
  finding: `Blinded 3-Arm Non-Destructive Representation-Consumer Sweep study (${observations.length} episodes, Go+JS, $${totalUsd.toFixed(5)}): stock=${sumArm('stock-build')}/16, armA-0hold=${sumArm('arm-a-zero-hold-public-equivalence')}/16, armB-postF0Audit=${sumArm('arm-b-reviewer-only-audit')}/16. Fallback ${reportFallback(observations)}.`,
  next: 'Promote 3-shape non-destructive migration detector (with 0/12 hard-negative FP filter) into src/adapters/pi/representation-consumer-sweep.mjs.',
};

summarize(plan, result);
writeFileSync(join(trialDir, 'result.json'), JSON.stringify(result, null, 2) + '\n', 'utf8');
console.log(JSON.stringify(result, null, 2));
