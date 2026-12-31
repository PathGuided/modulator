// Analyzer for Study 24 (`repair-boundary-purity-and-stdout-contract-audit`)
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-boundary-purity-audit');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const episodes = readFileSync(join(trialDir, 'episodes.jsonl'), 'utf8')
  .trim()
  .split(/\r?\n/)
  .filter(Boolean)
  .map((l) => JSON.parse(l));

const { planHash, date } = episodes[0] ?? {};
if (episodes.some((row) => row.planHash !== planHash || row.date !== date)) {
  throw new Error('Study 24 episodes must share one plan hash and UTC start date');
}
if (plan.repeats !== 1) throw new Error('Study 24 expects one repeat per task');
const run = score(plan, {
  planHash,
  date,
  outcomes: episodes.map((row) => ({ ...row, mark: row.status, usd: row.costUsd, elapsedMs: row.durationMs })),
});
// Keep the runner's six-decimal charge precision in the published scorecard.
const scores = run.scores.map((row) => ({ ...row, usd: Number(row.usd.toFixed(6)) }));
const byModel = {};
const breakdown = {};

for (const model of plan.models) {
  const perArm = {};
  breakdown[model] = {};
  for (const { arm, marks, usd } of scores.filter((row) => row.model === model)) {
    const rows = episodes.filter((row) => row.model === model && row.arm === arm);
    const totalTurns = rows.reduce((s, r) => s + (r.turnsUsed || 0), 0);

    const pass = rows.filter((r) => r.status === 'P').length;
    const subARows = rows.filter((r) => r.kind === 'sub_a');
    const subBRows = rows.filter((r) => r.kind === 'sub_b');
    const targetRows = [...subARows, ...subBRows];
    const ctrlRows = rows.filter((r) => r.kind === 'control');
    const ctrlPass = ctrlRows.filter((r) => r.status === 'P').length;
    const staticFP = ctrlRows.filter((r) => r.auditTriggered).length;
    const discCount = targetRows.filter((r) => r.discriminatingTest).length;

    perArm[arm] = {
      pass,
      subAPass: subARows.filter((r) => r.status === 'P').length,
      subBPass: subBRows.filter((r) => r.status === 'P').length,
      ctrlPass,
      ctrlReg: ctrlRows.length - ctrlPass,
      staticFP,
      discCount,
      usd,
      totalTurns,
      marks,
    };
    breakdown[model][arm] = {
      pass: `${pass}/${rows.length}`,
      subAFixed: `${perArm[arm].subAPass}/${subARows.length}`,
      subBFixed: `${perArm[arm].subBPass}/${subBRows.length}`,
      discriminatingTestsAuthored: `${discCount}/${targetRows.length}`,
      controlsPreserved: `${ctrlPass}/${ctrlRows.length}`,
      controlFalsePrompts: `${staticFP}/${ctrlRows.length}`,
      totalTurns,
      usd,
    };
  }

  const base = perArm[plan.primary[0]];
  const prim = perArm[plan.primary[1]];
  let validGains = 0;
  let losses = 0;
  for (let i = 0; i < plan.tasks.length; i += 1) {
    if (base.marks[i] === 'F' && prim.marks[i] === 'P') validGains += 1;
    if (base.marks[i] === 'P' && prim.marks[i] !== 'P') losses += 1;
  }
  const baseCpp = base.pass > 0 ? base.usd / base.pass : Infinity;
  const primCpp = prim.pass > 0 ? prim.usd / prim.pass : Infinity;
  const withinCostLimit = base.pass > 0 && prim.pass > 0 && primCpp <= baseCpp * plan.criteria.maxCostPerPassRatio;
  const advance =
    validGains - losses >= plan.criteria.minNetGains &&
    validGains >= plan.criteria.minImprovedTasks &&
    losses <= plan.criteria.maxLosses &&
    withinCostLimit &&
    prim.ctrlReg === 0 &&
    prim.staticFP === 0;

  byModel[model] = {
    decision: advance ? 'advance' : losses > 0 || prim.ctrlReg > 0 || prim.staticFP > 0 ? 'retire' : 'hold',
    finding: `${model}: stock=${base.pass}/8 (subA=${base.subAPass}/3, subB=${base.subBPass}/3, disc=${base.discCount}/6, $${base.usd.toFixed(5)}, ${base.totalTurns}t) vs audit=${prim.pass}/8 (subA=${prim.subAPass}/3, subB=${prim.subBPass}/3, disc=${prim.discCount}/6, gains=${validGains}, losses=${losses}, staticFP=${prim.staticFP}, $${prim.usd.toFixed(5)}, ${prim.totalTurns}t).`,
    next: advance
      ? 'Graduate `[boundary-purity-audit]` as a pre-F0 / post-repair 1-bullet green-test advisory / reviewer block (0 finish holds, 0% control FP).'
      : 'Hold before graduation on this profile; review remaining failures.',
  };
}

const totalUsd = Number(episodes.reduce((s, r) => s + r.costUsd, 0).toFixed(5));
const sumArm = (a) => scores.filter((s) => s.arm === a).reduce((n, s) => n + [...s.marks].filter((c) => c === 'P').length, 0);
const result = {
  planHash,
  date,
  scores,
  byModel,
  breakdown,
  finding: `Study 24 Repair-Boundary Purity & Stdout Contract Audit (32 episodes, $${totalUsd.toFixed(5)}): stock=${sumArm('stock')}/16 vs boundaryPurityAudit=${sumArm('repair-boundary-purity-and-stdout-contract-audit')}/16.`,
  next: 'Graduate `[boundary-purity-audit]` for profiles clearing the advance gate with 0% control FP.',
};

summarize(plan, result);
writeFileSync(join(trialDir, 'result.json'), `${JSON.stringify(result, null, 2)}\n`, 'utf8');
console.log(JSON.stringify(result, null, 2));
