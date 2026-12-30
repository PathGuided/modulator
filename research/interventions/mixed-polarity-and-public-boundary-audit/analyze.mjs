// Analyze Study 4 (mixed-polarity-and-public-boundary-audit) 3-arm delivery A/B and write result.json.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { digest, summarize } from '../../trials/registry.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-polarity-boundary-ab');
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
      f0Pass: rows.filter((r) => r.f0Pass).length,
      rescued: rows.filter((r) => r.rescued).length,
      turns: rows.reduce((s, r) => s + (r.turnsUsed || 0), 0),
      holds: rows.reduce((s, r) => s + (r.holdsFired || 0), 0),
      notes: rows.reduce((s, r) => s + (r.zeroHoldNotesFired || 0), 0),
      cutoffs: rows.filter((r) => r.mark === 'C').length,
      ctrlReg: rows.filter((r) => r.category === 'healthy_baseline' && r.mark !== 'P').length,
      usd,
      rows,
    };
  }

  const base = perArm[plan.primary[0]];
  const prim = perArm[plan.primary[1]];
  const armA = perArm['arm-a-zero-hold-guidance'];
  const armB = perArm['arm-b-unified-arbiter-hold'];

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
    finding: `${model}: stock=${base.pass}/8 (turns=${base.turns}, cutoffs=${base.cutoffs}, $${base.usd.toFixed(5)}), armA-0hold=${armA.pass}/8 (turns=${armA.turns}, notes=${armA.notes}, holds=${armA.holds}, cutoffs=${armA.cutoffs}, $${armA.usd.toFixed(5)}), armB-arbiter=${armB.pass}/8 (turns=${armB.turns}, holds=${armB.holds}, rescued=${armB.rescued}, cutoffs=${armB.cutoffs}, $${armB.usd.toFixed(5)}).`,
    next: advance
      ? 'Graduate mixed-polarity concurrency + public package-root export audit via the winning delivery mechanism.'
      : 'Compare Arm A (0-hold) vs Arm B (1-shot arbiter) turn-cost and rescue trade-offs before promoting.',
  };
}

const totalUsd = observations.reduce((s, r) => s + r.usd, 0);
const sumArm = (a) => scores.filter((s) => s.arm === a).reduce((n, s) => n + [...s.marks].filter((c) => c === 'P').length, 0);

const result = {
  planHash: digest(plan),
  date: obsFile.date || new Date().toISOString().slice(0, 10),
  scores,
  byModel,
  finding: `Blinded 3-Arm Mixed-Polarity & Public Boundary Audit A/B (${observations.length} episodes, $${totalUsd.toFixed(5)}): stock=${sumArm('stock-build')}/16, armA-0hold=${sumArm('arm-a-zero-hold-guidance')}/16, armB-arbiter=${sumArm('arm-b-unified-arbiter-hold')}/16.`,
  next: 'Adopt the winning delivery mechanism (0-hold first-green guidance vs 1-shot pre-review arbiter) for mixed-polarity concurrency and package-root export verification.',
};

summarize(plan, result);
writeFileSync(join(trialDir, 'result.json'), JSON.stringify(result, null, 2) + '\n', 'utf8');
console.log(JSON.stringify(result, null, 2));
